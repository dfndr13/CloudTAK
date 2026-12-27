/**
 * The running SimTAK exercises. Each one is the SimTAK engine in its own small Node
 * process with its own memory limit (a worker thread will not do: CloudTAK's
 * --max-old-space-size overrides a thread's limit). If an exercise crashes, runs out of memory or hangs,
 * that exercise stops with a message and CloudTAK carries on.
 *
 * Dry run unless it is started with a channel to send to (live.ts).
 */
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { CLIMB, TYPES, WORKER_SOURCE } from './bundle.js';
import { Ground } from './ground.js';
import { Live } from './live.js';
import type { LiveState, Send } from './live.js';
import { chosen } from './own.js';
import type { Chosen, Played } from './own.js';
import { applyEdits, EditError, isDrone, renameScenes, timelineOf } from './timeline.js';
import type { Action, AlertKind, Edit, Timeline } from './timeline.js';

export type Unit = {
    uid: string; callsign: string; type: string; label: string; affiliation: string; color: string; glyph: string; sidc: string; /** Its picture, by its name in icons.ts */ icon: string;
    /** What TAK calls it, like a-f-A-M-H */
    cot: string;
    lat: number; lon: number; air: boolean; alt: number;
    /** Climbing or descending to this height */
    altTarget: number | null;
    moving: boolean; course: number; speed: number;
    /** The emergency button it pressed, or nothing */
    alert: string;
    /** Lost link or contact: what it was told to do (home, hold, silent) and what it does now */
    link: { behavior: string; phase: string; drone: boolean } | null;
    /** The heading it was told to fly, in degrees */
    heading: number | null;
};
/** Given while it plays. Heights in feet, speed in metres a second, headings in degrees */
export type Order =
    | { kind: 'fly'; heading?: number; by?: number; turn?: 'left' | 'right'; speed?: number; alt?: number }
    | { kind: 'link'; behavior: 'home' | 'hold' | 'silent' }
    | { kind: 'restore' };
type Answer = { id: string; note: string; error: string };
export type Alert = { unit: string; name: string; kind: string; from: number; to: number; now: boolean };
export type Hazard = { id: string; kind: string; label: string; lat: number; lon: number; color: string; /** The picture chosen for it */ icon: string; ring: number[][] };
export type Line = { id: string; label: string; color: string; from: number[]; to: number[] };
/** One thing moved before the start, in metres before the scenario is turned */
export type Move = { item: number; east: number; north: number; alone?: boolean };
/** Aircraft closer than this, both sideways and in height, are too close. Feet */
export type Limits = { distance: number; height: number };
export type Conflict = { a: string; b: string; names: string[]; from: number; to: number; now: boolean; distance: number; height: number; closest: number };
export type Comm = { from: string; text: string; kind: string; t: number };

type Report = { status: 'playing' | 'paused' | 'finished'; elapsed: number; jumping: number | null; messages: number; units: Unit[]; hazards: Hazard[]; lines: Line[]; comms: Comm[]; alerts: Alert[]; conflicts: Conflict[] };

export type ExerciseState = Omit<Report, 'status'> & {
    id: string; scenario: string; title: string; duration: number;
    lat: number; lon: number; turn: number;
    limits: Limits;
    /** Times as fast as real */
    speed: number;
    status: 'waiting' | 'starting' | 'playing' | 'paused' | 'finished' | 'failed';
    /** Why it failed */
    error: string;
    /** The channel it is sent to, or nothing in a dry run */
    live: LiveState | null;
    /** Starts again when it ends, and how many times it has started */
    loop: boolean; round: number;
    /** Milliseconds until it starts, or starts again */
    startsIn: number | null;
};

type StartOpts = Chosen & { lat: number; lon: number; turn: number; moves?: Move[]; limits?: Limits; edits?: Edit[]; /** Start again when it ends */ loop?: boolean; /** Start after this many milliseconds */ wait?: number };
/** Send it to this channel */
export type Channel = { channel: string; send: Send; allowed: () => Promise<boolean> };
type Exercise = { live: Live | null; state: ExerciseState; timeline: Timeline; /** None yet while it waits for its time */ worker: ChildProcess | null; /** When it starts, or starts again */ due: number | null; timer?: NodeJS.Timeout; started: number; heard: number; asked: number; waiting: Map<string, (a: Answer) => void>; opts: StartOpts; jump: number | null };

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
    /** A jump waits for road routes, about one a second */
    jumpMs: 120 * 1000,
    /** The end stays on the map this long before a loop starts again */
    againMs: 10 * 1000,
    /** How far ahead a start can be set, and how many can wait for theirs */
    aheadMs: 24 * 60 * 60 * 1000,
    waiting: 20,
};

/** A message for the person, not a server fault */
export class ExerciseError extends Error {}

/** What is wrong with someone's scenario or changes is for them to read */
export function told<T>(work: () => T): T {
    try {
        return work();
    } catch (err) {
        throw err instanceof EditError ? new ExerciseError(err.message) : err;
    }
}

/** The chosen scenario, and its actions with the trainer's changes */
export function edited(choice: Chosen, edits: Edit[]): { scenario: Played; actions: Action[] } {
    const scenario = told(() => chosen(choice));
    if (!scenario) throw new ExerciseError('That scenario does not exist.');
    return { scenario, actions: told(() => applyEdits(scenario.actions, edits, TYPES)) };
}

export class Exercises {
    #running = new Map<string, Exercise>();
    #source: string;
    #timer: NodeJS.Timeout;
    #ground: Pick<Ground, 'hae' | 'ready'>;

    constructor(opts: { source?: string; checkMs?: number; ground?: Pick<Ground, 'hae' | 'ready'> } = {}) {
        this.#ground = opts.ground ?? new Ground();
        this.#source = opts.source ?? WORKER_SOURCE;
        this.#timer = setInterval(() => { this.#check(); }, opts.checkMs ?? 5000);
        this.#timer.unref();
    }

    #active(): Exercise[] {
        return [...this.#running.values()].filter((e) => !['failed', 'waiting'].includes(e.state.status));
    }

    get(owner: string): ExerciseState | null {
        const found = this.#running.get(owner);
        if (!found) return null;
        found.asked = Date.now();
        return Exercises.#shown(found);
    }

    static #shown(e: Exercise): ExerciseState {
        e.state.startsIn = e.due === null ? null : Math.max(0, e.due - Date.now());
        return e.state;
    }

    /** What happens when in the exercise this person has running */
    timeline(owner: string): Timeline | null {
        return this.#running.get(owner)?.timeline ?? null;
    }

    start(owner: string, opts: StartOpts, to?: Channel): ExerciseState {
        const built = edited(opts, opts.edits ?? []);
        // Nobody may be watching then, so nothing goes to a channel by itself
        if (to && (opts.loop || opts.wait)) throw new ExerciseError('A loop or a start time is only for an exercise that only you see.');
        const mine = this.#running.get(owner);
        if (mine && mine.state.status !== 'failed') throw new ExerciseError('You already have an exercise running. Stop it first.');
        if (opts.wait) return this.#schedule(owner, opts, built);
        if (this.#active().length >= LIMITS.exercises) throw new ExerciseError(`This server already runs ${LIMITS.exercises} exercises. Try again when one has stopped.`);
        return this.#launch(owner, opts, undefined, built, to).state;
    }

    /** It waits for its time without a process, also when nobody has CloudTAK open */
    #schedule(owner: string, opts: StartOpts, { scenario, actions }: ReturnType<typeof edited>): ExerciseState {
        const now = Date.now(), wait = Math.min(opts.wait ?? 0, LIMITS.aheadMs);
        if ([...this.#running.values()].filter((e) => e.state.status === 'waiting').length >= LIMITS.waiting) throw new ExerciseError('Too many exercises are waiting for their start on this server. Try again later.');
        const exercise: Exercise = {
            live: null, worker: null, due: now + wait, started: now, heard: now, asked: now, waiting: new Map(), opts, jump: null,
            timeline: timelineOf(actions, TYPES, CLIMB, renameScenes(scenario.scenes, scenario.actions, actions)),
            state: { ...Exercises.#blank(randomUUID(), scenario, opts), status: 'waiting' },
        };
        this.#running.set(owner, exercise);
        this.#later(owner, exercise, wait, () => { this.#begin(owner, exercise); });
        return Exercises.#shown(exercise);
    }

    /** Its time has come. When the server is full it starts as soon as there is room */
    #begin(owner: string, exercise: Exercise): void {
        if (this.#active().length >= LIMITS.exercises) this.#later(owner, exercise, 2000, () => { this.#begin(owner, exercise); });
        else this.#launch(owner, exercise.opts, exercise);
    }

    /** Does something with this exercise later, if it is still the one that runs */
    #later(owner: string, exercise: Exercise, ms: number, what: () => void): void {
        clearTimeout(exercise.timer);
        exercise.timer = setTimeout(() => {
            if (this.#running.get(owner) !== exercise) return;
            try { what(); } catch (err) { this.#fail(exercise, String(err)); }
        }, ms);
        exercise.timer.unref();
    }

    /** At the end: again from the start, in a new process, if it loops */
    #ended(owner: string, exercise: Exercise): void {
        if (!exercise.state.loop || exercise.due !== null || exercise.state.status !== 'finished' || this.#running.get(owner) !== exercise) return;
        exercise.due = Date.now() + LIMITS.againMs;
        this.#later(owner, exercise, LIMITS.againMs, () => {
            const next = this.#launch(owner, exercise.opts, exercise);
            next.state.round = exercise.state.round + 1;
            // Someone has to have it open, so it may go on all day
            Object.assign(next, { started: Date.now(), asked: exercise.asked });
        });
    }

    static #blank(id: string, scenario: Played, opts: StartOpts): ExerciseState {
        return {
            id, scenario: scenario.id, title: scenario.title, duration: scenario.duration,
            lat: opts.lat, lon: opts.lon, turn: opts.turn, limits: opts.limits ?? { distance: 500, height: 100 }, speed: 1, status: 'starting', error: '',
            elapsed: 0, jumping: null, messages: 0, units: [], hazards: [], lines: [], comms: [], alerts: [], conflicts: [], live: null,
            loop: opts.loop ?? false, round: 1, startsIn: null,
        };
    }

    /** A new process for this exercise; given the one before, it keeps its id, speed, spacing and loop */
    #launch(owner: string, opts: StartOpts, before?: Exercise, built = edited(opts, opts.edits ?? []), to?: Channel): Exercise {
        const { scenario, actions } = built;

        const worker = spawn(process.execPath, [`--max-old-space-size=${LIMITS.memoryMb}`, '--input-type=module', '-'], {
            stdio: ['pipe', 'ignore', 'pipe', 'ipc'],
            // Only the settings it needs: never CloudTAK's own secrets
            env: Object.fromEntries(['SIM_ROUTE_DRIVING_URL', 'SIM_ROUTE_WALKING_URL'].flatMap((k) => process.env[k] ? [[k, process.env[k]]] : [])),
        });
        const now = Date.now(), name = before?.state.id ?? randomUUID();
        // Going back in time is a new process, but the same exercise on the trainees' maps
        const live = before?.live ?? (to ? new Live({ exercise: name, ...to, ground: this.#ground }) : null);
        const exercise: Exercise = {
            live, worker, due: null, timeline: timelineOf(actions, TYPES, CLIMB, renameScenes(scenario.scenes, scenario.actions, actions)), started: before?.worker ? before.started : now, heard: now, asked: now, waiting: new Map(), opts, jump: null,
            state: {
                ...Exercises.#blank(name, scenario, opts), live: live?.state ?? null,
                ...(before ? { limits: before.state.limits, speed: before.state.speed, loop: before.state.loop, round: before.state.round } : {}),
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
        worker.on('message', ({ answer, ...report }: Report & { answer?: Answer }) => {
            exercise.heard = Date.now();
            if (exercise.state.status !== 'failed') Object.assign(exercise.state, report, exercise.jump === null ? {} : { jumping: exercise.jump });
            if (this.#running.get(owner) === exercise) live?.update(exercise.state);
            this.#ended(owner, exercise);
            if (answer) {
                exercise.waiting.get(answer.id)?.(answer);
                exercise.waiting.delete(answer.id);
            }
        });
        // The one before is let go first, so its end is not taken for a failure
        this.#running.set(owner, exercise);
        clearTimeout(before?.timer);
        before?.worker?.kill('SIGKILL');
        worker.stdin?.end(this.#source);
        this.#tell(exercise, { actions, origin: scenario.origin, place: [opts.lat, opts.lon], turn: opts.turn, moves: opts.moves ?? [], limits: exercise.state.limits });
        if (exercise.state.speed !== 1) this.#tell(exercise, { speed: exercise.state.speed });
        return exercise;
    }

    /**
     * Go to a time in the exercise. Ahead, it plays the part in between at once. Back, it starts
     * over and jumps from the start: what was changed by hand while it played is gone.
     */
    async jump(owner: string, to: number): Promise<ExerciseState> {
        let found = this.#running.get(owner);
        if (!found || found.state.status === 'failed') throw new ExerciseError('You have no exercise running.');
        if (found.state.status === 'waiting') throw new ExerciseError('It has not started yet.');
        if (found.state.status === 'starting' || found.jump !== null) throw new ExerciseError('Wait a moment: it is still getting there.');
        to = Math.round(Math.max(0, Math.min(to, found.state.duration - 1000)));
        const pause = found.state.status === 'paused';
        if (to < found.state.elapsed || found.state.status === 'finished') found = this.#launch(owner, found.opts, found);
        if (to <= found.state.elapsed && found.state.status !== 'starting') return found.state;
        const exercise = found, id = randomUUID();
        exercise.jump = exercise.state.jumping = to;
        const answer = await new Promise<Answer | null>((resolve) => {
            const timer = setTimeout(() => { exercise.waiting.delete(id); resolve(null); }, LIMITS.jumpMs);
            exercise.waiting.set(id, (a) => { clearTimeout(timer); resolve(a); });
            this.#tell(exercise, { jump: { id, to, pause } });
        });
        exercise.jump = exercise.state.jumping = null;
        if (this.#running.get(owner) !== exercise) throw new ExerciseError('The exercise was stopped.');
        if (!answer) {
            this.#fail(exercise, 'the jump took too long');
            throw new ExerciseError('The jump took too long, so the exercise was stopped. Start it again.');
        }
        if (answer.error) throw new ExerciseError(answer.error);
        return exercise.state;
    }

    /** start: now, for one that waits for its time */
    command(owner: string, cmd: 'pause' | 'resume' | 'start'): ExerciseState {
        const found = this.#ready(owner);
        if (cmd === 'start') {
            if (found.state.status !== 'waiting') return Exercises.#shown(found);
            if (this.#active().length >= LIMITS.exercises) throw new ExerciseError(`This server already runs ${LIMITS.exercises} exercises. It starts at its time, or when one has stopped.`);
            return this.#launch(owner, found.opts, found).state;
        }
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

    /** Start again when it ends, or not any more */
    setLoop(owner: string, on: boolean): ExerciseState {
        const found = this.#ready(owner);
        if (on && found.live) throw new ExerciseError('Only an exercise that only you see can loop.');
        found.state.loop = on;
        if (on) this.#ended(owner, found);
        else if (found.state.status === 'finished') {
            clearTimeout(found.timer);
            found.due = null;
        }
        return Exercises.#shown(found);
    }

    setSpeed(owner: string, speed: number): ExerciseState {
        const found = this.#ready(owner);
        found.state.speed = speed;
        this.#tell(found, { speed });
        return found.state;
    }

    /** A unit presses its emergency button, or without a kind lets it go */
    alert(owner: string, unit: string, kind: AlertKind | null): ExerciseState {
        const found = this.#ready(owner);
        const who = found.state.units.find((u) => u.uid === unit);
        if (!who) throw new ExerciseError('That unit is not on the map any more.');
        this.#tell(found, { alert: { unit, kind } });
        who.alert = kind ?? '';
        return found.state;
    }

    /** An order to a unit while it plays. Says what the unit does, or why it cannot */
    async order(owner: string, unit: string, order: Order): Promise<{ note: string; state: ExerciseState }> {
        const found = this.#ready(owner);
        if (found.state.status !== 'playing' && found.state.status !== 'paused') throw new ExerciseError('The exercise is not playing.');
        const who = found.state.units.find((u) => u.uid === unit);
        if (!who) throw new ExerciseError('That unit is not on the map any more.');
        if (order.kind === 'fly' && [order.heading, order.by, order.speed, order.alt].every((v) => v === undefined)) throw new ExerciseError('Say what it should do: a heading, a turn, a height or a speed.');
        if (order.kind === 'fly' && order.by !== undefined && !order.turn) throw new ExerciseError('Say which way to turn: left or right.');
        if (order.kind === 'fly' && !who.air) throw new ExerciseError(`${who.callsign} is on the ground. Headings and heights are for aircraft.`);
        if (order.kind === 'link' && order.behavior !== 'silent' && !isDrone(who.type)) throw new ExerciseError(`${who.callsign} is not a drone, so it can only lose contact.`);
        const id = randomUUID();
        const answer = await new Promise<Answer | null>((resolve) => {
            const timer = setTimeout(() => { found.waiting.delete(id); resolve(null); }, 3000);
            found.waiting.set(id, (a) => { clearTimeout(timer); resolve(a); });
            this.#tell(found, { order: { id, unit, ...order } });
        });
        if (!answer) throw new ExerciseError('The exercise did not answer. Try again.');
        if (answer.error) throw new ExerciseError(answer.error);
        return { note: answer.note, state: found.state };
    }

    stop(owner: string): void {
        const found = this.#running.get(owner);
        if (!found) return;
        this.#running.delete(owner);
        clearTimeout(found.timer);
        found.worker?.kill('SIGKILL');
        void found.live?.end();
        Exercises.#letGo(found);
    }

    /** Whoever waits for an answer from it gets one now */
    static #letGo(exercise: Exercise): void {
        for (const done of exercise.waiting.values()) done({ id: '', note: '', error: 'The exercise was stopped.' });
        exercise.waiting.clear();
    }

    #ready(owner: string): Exercise {
        const found = this.#running.get(owner);
        if (!found) throw new ExerciseError('You have no exercise running.');
        if (found.jump !== null) throw new ExerciseError('Wait until the jump is done.');
        return found;
    }

    /** Stop everything, e.g. when the tests end */
    close(): void {
        clearInterval(this.#timer);
        for (const owner of [...this.#running.keys()]) this.stop(owner);
    }

    #tell(exercise: Exercise, message: object | string): void {
        // A process that has just ended cannot be told anything; 'close' deals with it
        if (exercise.worker?.connected) exercise.worker.send(message, () => {});
    }

    #fail(exercise: Exercise, why: string): void {
        // Stopped on purpose, or already failed
        if (exercise.state.status === 'failed' || ![...this.#running.values()].includes(exercise)) return;
        console.error(`[simtak] exercise ${exercise.state.id} (${exercise.state.scenario}) stopped: ${why}`);
        Object.assign(exercise.state, {
            status: 'failed', error: 'The exercise stopped because of a problem. CloudTAK is not affected. Start it again to retry.',
            units: [], hazards: [], lines: [],
        });
        clearTimeout(exercise.timer);
        exercise.due = null;
        exercise.worker?.kill('SIGKILL');
        void exercise.live?.end();
        Exercises.#letGo(exercise);
    }

    #check(): void {
        const now = Date.now();
        for (const [owner, e] of this.#running) {
            if (e.state.status === 'waiting') continue;
            if (now - e.asked > LIMITS.unwatchedMs || now - e.started > LIMITS.longestMs) this.stop(owner);
            else if (e.state.status !== 'failed' && now - e.heard > LIMITS.silentMs) this.#fail(e, 'no answer from the exercise');
        }
    }
}
