/**
 * Sending an exercise to one TAK channel. Everything goes out as the person who started it,
 * addressed to that channel only: TAK Server gives it to nobody outside the channel, and
 * refuses it when the person is not in the channel themselves.
 *
 * Every item says EXERCISE, has its own id so it can never replace something real, and is
 * deleted when the exercise ends. If CloudTAK itself stops, items run out after STALE_MS.
 */
import { MARKS, known, tak } from './icons.js';
import type { Ground } from './ground.js';
import type { ExerciseState } from './exercises.js';

export const STALE_MS = 120_000;
/** Sent again this often when nothing changed, so it does not run out */
export const REPEAT_MS = 30_000;
const UNIT_MS = 2000;
const AREA_MS = 5000;
const RETRY_MS = 5000;
const CHECK_MS = 60_000;
const END_TRIES = 4;
const ANSWER_MS = 15_000;

export type Feature = {
    id: string; type: 'Feature';
    properties: Record<string, unknown>;
    geometry: { type: 'Point'; coordinates: number[] } | { type: 'Polygon'; coordinates: number[][][] };
};
/** What goes to the channel: things to show, and ids to delete */
export type Send = (show: Feature[], remove: string[]) => Promise<void>;
export type LiveState = { channel: string; sent: number; error: string };

/** Only channels that say what they are for, so an exercise cannot go to a working channel by mistake */
export const isTraining = (channel: string) => /simulat|simtak|training|exercise/i.test(channel);

/** A connection that hangs must not stop the clearing up at the end */
async function inTime<T>(asked: Promise<T>, ms: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
        return await Promise.race([asked, new Promise<never>((_, no) => { timer = setTimeout(() => { no(new Error('no answer from TAK Server')); }, ms); })]);
    } finally {
        clearTimeout(timer);
    }
}

type Sent = { at: number; key: string };
type Item = { id: string; key: string; every: number; feature: () => Feature };

export class Live {
    state: LiveState;
    #exercise: string;
    #send: Send;
    #allowed: () => Promise<boolean>;
    #ground: Pick<Ground, 'hae' | 'ready'>;
    #now: () => number;
    #wait: (ms: number) => Promise<void>;
    #sent = new Map<string, Sent>();
    #busy: Promise<void> | null = null;
    #notBefore = 0;
    #checked: number;
    #ended = false;

    constructor(opts: {
        exercise: string; channel: string; send: Send;
        /** Is the person still in the channel, with it switched on? */
        allowed: () => Promise<boolean>;
        ground: Pick<Ground, 'hae' | 'ready'>; now?: () => number; answerMs?: number; wait?: (ms: number) => Promise<void>;
    }) {
        this.state = { channel: opts.channel, sent: 0, error: '' };
        this.#exercise = opts.exercise;
        const ms = opts.answerMs ?? ANSWER_MS;
        this.#send = (show, remove) => inTime(opts.send(show, remove), ms);
        this.#allowed = () => inTime(opts.allowed(), ms);
        this.#ground = opts.ground;
        this.#now = opts.now ?? Date.now;
        this.#wait = opts.wait ?? ((ms) => new Promise((r) => { setTimeout(r, ms).unref(); }));
        this.#checked = this.#now();
    }

    /** Called with every report. One round at a time: what changes meanwhile goes with the next */
    update(ex: ExerciseState): void {
        // While it starts or jumps, half of it is not there yet
        if (this.#ended || this.#busy || ex.status === 'starting' || ex.status === 'failed' || ex.jumping !== null || this.#now() < this.#notBefore) return;
        this.#busy = this.#round(ex).catch((err: unknown) => {
            console.error(`[simtak] sending to TAK: ${err instanceof Error ? err.message : String(err)}`);
            this.state.error = 'Not reaching TAK Server. Trying again.';
            this.#notBefore = this.#now() + RETRY_MS;
        }).finally(() => { this.#busy = null; });
    }

    /** Delete everything that was sent. Never throws */
    async end(): Promise<void> {
        if (this.#ended) return;
        this.#ended = true;
        await this.#busy;
        for (let i = 0; i < END_TRIES && this.#sent.size; i++) {
            if (i) await this.#wait(RETRY_MS);
            try {
                await this.#send([], [...this.#sent.keys()]);
                this.#sent.clear();
            } catch (err) {
                console.error(`[simtak] clearing the exercise from TAK: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
    }

    async #round(ex: ExerciseState): Promise<void> {
        if (!this.#sent.size) await this.#ground.ready(ex.lat, ex.lon);
        if (this.#now() - this.#checked >= CHECK_MS || this.state.error) {
            this.#checked = this.#now();
            if (!await this.#allowed()) {
                this.state.error = `You are not in ${this.state.channel}, or it is switched off. Trainees see nothing new until it is on.`;
                this.#notBefore = this.#now() + RETRY_MS;
                return;
            }
        }
        const now = this.#now(), items = this.#items(ex, now), here = new Set(items.map((i) => i.id));
        // Out of contact: nothing new, as with a real one, so it runs out on the map by itself
        for (const u of ex.units) if (u.link?.behavior === 'silent') here.add(this.#id(u.uid));
        const due = items.filter(({ id, key, every }) => {
            const last = this.#sent.get(id);
            return !last || now - last.at >= REPEAT_MS || (last.key !== key && now - last.at >= every);
        });
        const gone = [...this.#sent.keys()].filter((id) => !here.has(id));
        if (due.length || gone.length) {
            // Noted first: what may have arrived has to be deleted at the end, even if the answer says it failed
            const before = new Map(due.map(({ id }) => [id, this.#sent.get(id)]));
            for (const { id, key } of due) this.#sent.set(id, { at: now, key });
            try {
                await this.#send(due.map((i) => i.feature()), gone);
            } catch (err) {
                for (const [id, last] of before) this.#sent.set(id, last ?? { at: 0, key: '' });
                throw err;
            }
            for (const id of gone) this.#sent.delete(id);
            this.state.sent += due.length;
        }
        this.state.error = '';
    }

    #id(thing: string): string {
        return `SimTAK-${this.#exercise}-${thing}`;
    }

    #items(ex: ExerciseState, now: number): Item[] {
        const iso = (ms: number) => new Date(ms).toISOString();
        const times = { time: iso(now), start: iso(now), stale: iso(now + STALE_MS) };
        const name = (label: string) => `EX ${label}`.slice(0, 80);
        const items: Item[] = [];
        for (const u of ex.units) {
            if (u.link?.behavior === 'silent') continue;
            const id = this.#id(u.uid);
            items.push({
                id, every: UNIT_MS, key: JSON.stringify([u.lat, u.lon, u.alt, u.callsign, u.cot, u.icon, u.moving, u.course, u.speed]),
                feature: () => ({
                    id, type: 'Feature',
                    properties: {
                        ...times, type: u.cot, ...tak(u.icon, u.color), how: 'm-g', callsign: name(u.callsign), remarks: `EXERCISE, not real: ${u.label} (SimTAK training)`,
                        ...(u.moving ? { course: u.course, speed: u.speed } : {}),
                    },
                    geometry: { type: 'Point', coordinates: [u.lon, u.lat, this.#ground.hae(u.lat, u.lon, u.alt)] },
                }),
            });
        }
        for (const h of ex.hazards) {
            const id = this.#id(h.id), mark = known(h.icon) || (MARKS[h.kind] ?? ''), key = JSON.stringify([h.lat, h.lon, h.label, h.color, mark, h.ring]);
            const common = { ...times, how: 'h-g-i-g-o', remarks: `EXERCISE, not real: ${h.label} (SimTAK training)` };
            items.push({
                id, key, every: AREA_MS,
                feature: () => ({
                    id, type: 'Feature',
                    // A TAK app only looks for a picture on a normal marker; without one it is a colored dot
                    properties: { ...common, type: mark ? 'a-u-G' : 'b-m-p-s-m', callsign: name(h.label), 'marker-color': h.color, 'marker-opacity': 1, ...tak(mark, h.color) },
                    geometry: { type: 'Point', coordinates: [h.lon, h.lat, this.#ground.hae(h.lat, h.lon)] },
                }),
            });
            if (h.ring.length < 3) continue;
            const ring = h.ring.map(([lat, lon]) => [lon, lat]);
            items.push({
                id: `${id}-area`, key, every: AREA_MS,
                feature: () => ({
                    id: `${id}-area`, type: 'Feature',
                    properties: {
                        ...common, type: 'u-d-f', callsign: name(`${h.label} area`), center: [h.lon, h.lat],
                        stroke: h.color, 'stroke-opacity': 1, 'stroke-width': 3, fill: h.color, 'fill-opacity': h.kind === 'zone' ? 0.05 : 0.25,
                    },
                    geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
                }),
            });
        }
        return items;
    }
}
