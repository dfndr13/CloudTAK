/**
 * The running SimTAK exercises. Each one is the SimTAK engine in its own small Node
 * process with its own memory limit (a worker thread will not do: CloudTAK's
 * --max-old-space-size overrides a thread's limit). If an exercise crashes, runs out of memory or hangs,
 * that exercise stops with a message and CloudTAK carries on.
 *
 * Dry run: nothing in this plugin can send to a TAK Server.
 */
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { CLIMB, SCENARIOS, TYPES, WORKER_SOURCE } from './bundle.js';
import { applyEdits, EditError, timelineOf } from './timeline.js';
import type { Action, Edit, Timeline } from './timeline.js';

export type Unit = {
    uid: string; callsign: string; type: string; label: string; affiliation: string; color: string; glyph: string; sidc: string;
    lat: number; lon: number; air: boolean; alt: number;
    /** Climbing or descending to this height */
    altTarget: number | null;
    moving: boolean; course: number; speed: number;
};
export type Hazard = { id: string; kind: string; label: string; lat: number; lon: number; color: string; ring: number[][] };
export type Line = { id: string; label: string; color: string; from: number[]; to: number[] };
/** One thing moved before the start, in metres before the scenario is turned */
export type Move = { item: number; east: number; north: number; alone?: boolean };
/** Aircraft closer than this, both sideways and in height, are too close. Feet */
export type Limits = { distance: number; height: number };
export type Conflict = { a: string; b: string; names: string[]; from: number; to: number; now: boolean; distance: number; height: number; closest: number };
export type Comm = { from: string; text: string; kind: string; t: number };

type Report = { status: 'playing' | 'paused' | 'finished'; elapsed: number; messages: number; units: Unit[]; hazards: Hazard[]; lines: Line[]; comms: Comm[]; conflicts: Conflict[] };

export type ExerciseState = Omit<Report, 'status'> & {
    id: string; scenario: string; title: string; duration: number;
    lat: number; lon: number; turn: number;
    limits: Limits;
    status: 'starting' | 'playing' | 'paused' | 'finished' | 'failed';
    /** Why it failed */
    error: string;
};

type Exercise = { state: ExerciseState; timeline: Timeline; worker: ChildProcess; started: number; heard: number; asked: number };

export const LIMITS = {
    /** Exercises running at once on this server (one per person) */
    exercises: 5,
    /** Memory for one exercise; they normally use a small part of this */
    memoryMb: 96,
    /** An exercise that reports nothing for this long is stuck */
    silentMs: 20 * 1000,
    /** Nobody has CloudTAK open on it any more */
    unwatchedMs: 10 * 60 * 1000,
    longestMs: 4 * 60 * 60 * 1000,
};

/** A message for the person, not a server fault */
export class ExerciseError extends Error {}

/** The scenario's actions with the trainer's changes */
export function edited(actions: string, edits: Edit[]): Action[] {
    try {
        return applyEdits(JSON.parse(actions) as Action[], edits, TYPES);
    } catch (err) {
        throw err instanceof EditError ? new ExerciseError(err.message) : err;
    }
}

export class Exercises {
    #running = new Map<string, Exercise>();
    #source: string;
    #timer: NodeJS.Timeout;

    constructor(opts: { source?: string; checkMs?: number } = {}) {
        this.#source = opts.source ?? WORKER_SOURCE;
        this.#timer = setInterval(() => { this.#check(); }, opts.checkMs ?? 5000);
        this.#timer.unref();
    }

    #active(): Exercise[] {
        return [...this.#running.values()].filter((e) => e.state.status !== 'failed');
    }

    get(owner: string): ExerciseState | null {
        const found = this.#running.get(owner);
        if (!found) return null;
        found.asked = Date.now();
        return found.state;
    }

    /** What happens when in the exercise this person has running */
    timeline(owner: string): Timeline | null {
        return this.#running.get(owner)?.timeline ?? null;
    }

    start(owner: string, opts: { scenario: string; lat: number; lon: number; turn: number; moves?: Move[]; limits?: Limits; edits?: Edit[] }): ExerciseState {
        const scenario = SCENARIOS.find((s) => s.id === opts.scenario);
        if (!scenario) throw new ExerciseError('That scenario does not exist.');
        const mine = this.#running.get(owner);
        if (mine && mine.state.status !== 'failed') throw new ExerciseError('You already have an exercise running. Stop it first.');
        if (this.#active().length >= LIMITS.exercises) throw new ExerciseError(`This server already runs ${LIMITS.exercises} exercises. Try again when one has stopped.`);

        const actions = edited(scenario.actions, opts.edits ?? []);
        const worker = spawn(process.execPath, [`--max-old-space-size=${LIMITS.memoryMb}`, '--input-type=module', '-'], {
            stdio: ['pipe', 'ignore', 'pipe', 'ipc'],
            // Only the settings it needs: never CloudTAK's own secrets
            env: Object.fromEntries(['SIM_ROUTE_DRIVING_URL', 'SIM_ROUTE_WALKING_URL'].flatMap((k) => process.env[k] ? [[k, process.env[k]]] : [])),
        });
        const now = Date.now();
        const exercise: Exercise = {
            worker, timeline: timelineOf(actions, TYPES, CLIMB), started: now, heard: now, asked: now,
            state: {
                id: randomUUID(), scenario: scenario.id, title: scenario.title, duration: scenario.duration,
                lat: opts.lat, lon: opts.lon, turn: opts.turn, limits: opts.limits ?? { distance: 500, height: 100 }, status: 'starting', error: '',
                elapsed: 0, messages: 0, units: [], hazards: [], lines: [], comms: [], conflicts: [],
            },
        };
        // Every error is listened for: one nobody listens for would stop CloudTAK.
        let why = '';
        const onError = (err: Error) => { this.#fail(exercise, err.message); };
        worker.on('error', onError);
        worker.stdin?.on('error', onError);
        worker.stderr?.on('error', onError);
        worker.stderr?.on('data', (text: Buffer) => { if (why.length < 2000) why += String(text); });
        worker.on('close', (code, signal) => {
            const line = why.split('\n').find((l) => /^\w*Error\b|^FATAL/.test(l));
            this.#fail(exercise, line?.trim() || `the exercise ended unexpectedly (${signal ?? String(code)})`);
        });
        worker.on('message', (report: Report) => {
            exercise.heard = Date.now();
            if (exercise.state.status !== 'failed') Object.assign(exercise.state, report);
        });
        this.#running.set(owner, exercise);
        worker.stdin?.end(this.#source);
        this.#tell(exercise, { actions, origin: scenario.origin, place: [opts.lat, opts.lon], turn: opts.turn, moves: opts.moves ?? [], limits: exercise.state.limits });
        return exercise.state;
    }

    command(owner: string, cmd: 'pause' | 'resume'): ExerciseState {
        const found = this.#running.get(owner);
        if (!found) throw new ExerciseError('You have no exercise running.');
        const wanted = cmd === 'pause' ? 'playing' : 'paused';
        if (found.state.status === wanted) {
            this.#tell(found, cmd);
            found.state.status = cmd === 'pause' ? 'paused' : 'playing';
        }
        return found.state;
    }

    setLimits(owner: string, limits: Limits): ExerciseState {
        const found = this.#running.get(owner);
        if (!found) throw new ExerciseError('You have no exercise running.');
        found.state.limits = limits;
        this.#tell(found, { limits });
        return found.state;
    }

    stop(owner: string): void {
        const found = this.#running.get(owner);
        if (!found) return;
        this.#running.delete(owner);
        found.worker.kill('SIGKILL');
    }

    /** Stop everything, e.g. when the tests end */
    close(): void {
        clearInterval(this.#timer);
        for (const owner of [...this.#running.keys()]) this.stop(owner);
    }

    #tell(exercise: Exercise, message: object | string): void {
        // A process that has just ended cannot be told anything; 'close' deals with it
        if (exercise.worker.connected) exercise.worker.send(message, () => {});
    }

    #fail(exercise: Exercise, why: string): void {
        // Stopped on purpose, or already failed
        if (exercise.state.status === 'failed' || ![...this.#running.values()].includes(exercise)) return;
        console.error(`[simtak] exercise ${exercise.state.id} (${exercise.state.scenario}) stopped: ${why}`);
        Object.assign(exercise.state, {
            status: 'failed', error: 'The exercise stopped because of a problem. CloudTAK is not affected. Start it again to retry.',
            units: [], hazards: [], lines: [],
        });
        exercise.worker.kill('SIGKILL');
    }

    #check(): void {
        const now = Date.now();
        for (const [owner, e] of this.#running) {
            if (now - e.asked > LIMITS.unwatchedMs || now - e.started > LIMITS.longestMs) this.stop(owner);
            else if (e.state.status !== 'failed' && now - e.heard > LIMITS.silentMs) this.#fail(e, 'no answer from the exercise');
        }
    }
}
