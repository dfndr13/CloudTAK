/**
 * The height a TAK message needs, anywhere in the world. SimTAK's heights are above the
 * ground; TAK wants metres above the GPS ellipsoid:
 *
 *   ground above sea level + sea level above the ellipsoid + height above the ground
 *
 * Ground heights come from Open-Meteo, kept for cells of about 1 km. Until one is known
 * the nearest known cell stands in, and without one the height is sent as unknown: a guess
 * would put aircraft under the ground.
 */
import { GEOID } from './geoid.js';

const CELL = 0.01;                  // degrees
const TIMEOUT_MS = 4000;
const RETRY_MS = 30_000;            // leave the service alone this long after a failure
const NEARBY = 25;                  // cells
const KEPT = 20_000;
/** How TAK writes a height nobody knows */
export const UNKNOWN = 9999999;

type Answer = { ok: boolean; status: number; json(): Promise<unknown> };
export type Fetch = (url: string, opts: { signal: AbortSignal }) => Promise<Answer>;

const geoid = new Int8Array(Buffer.from(GEOID, 'base64'));

/** Sea level above (or below) the ellipsoid, in metres */
export function seaLevel(lat: number, lon: number): number {
    const y = Math.max(0, Math.min(90, (90 - lat) / 2)), x = ((lon + 180) % 360 + 360) % 360 / 2;
    const row = Math.min(89, Math.floor(y)), col = Math.floor(x) % 180, dy = y - row, dx = x - Math.floor(x);
    const at = (r: number, c: number) => geoid[r * 180 + c % 180];
    return (at(row, col) * (1 - dx) + at(row, col + 1) * dx) * (1 - dy) + (at(row + 1, col) * (1 - dx) + at(row + 1, col + 1) * dx) * dy;
}

export class Ground {
    #url: string;
    #get: Fetch;
    #known = new Map<string, number>();
    #asking = new Map<string, Promise<void>>();
    #quietUntil = 0;

    constructor(url = process.env.SIM_ELEVATION_URL || 'https://api.open-meteo.com/v1/elevation', get: Fetch = fetch) {
        this.#url = url;
        this.#get = get;
    }

    /** Metres above the ellipsoid, or UNKNOWN. Never waits: a height not known yet is asked for, and right the next time */
    hae(lat: number, lon: number, feetUp = 0): number {
        const row = Math.round(lat / CELL), col = Math.round(lon / CELL), key = `${row},${col}`;
        let ground = this.#known.get(key);
        if (ground === undefined) {
            if (!this.#asking.has(key) && Date.now() >= this.#quietUntil) this.#asking.set(key, this.#ask(row, col, key));
            ground = this.#nearby(row, col);
            if (ground === undefined) return UNKNOWN;
        }
        return Math.round((ground + seaLevel(lat, lon) + feetUp * 0.3048) * 10) / 10;
    }

    /** Give a new area a moment to answer, so nothing starts out underground */
    async ready(lat: number, lon: number, ms = 3000): Promise<void> {
        this.hae(lat, lon);
        const asked = this.#asking.get(`${Math.round(lat / CELL)},${Math.round(lon / CELL)}`);
        if (!asked) return;
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([asked, new Promise<void>((r) => { timer = setTimeout(r, ms); })]);
        clearTimeout(timer);
    }

    async #ask(row: number, col: number, key: string): Promise<void> {
        try {
            const res = await this.#get(`${this.#url}?latitude=${(row * CELL).toFixed(2)}&longitude=${(col * CELL).toFixed(2)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
            if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
            const body = await res.json() as { elevation?: number | number[] };
            const metres = Array.isArray(body.elevation) ? body.elevation[0] : body.elevation;
            if (typeof metres !== 'number' || !Number.isFinite(metres)) throw new Error('no height in the answer');
            if (this.#known.size >= KEPT) this.#known.delete([...this.#known.keys()][0]);
            this.#known.set(key, metres);
        } catch (err) {
            this.#quietUntil = Date.now() + RETRY_MS;
            console.error(`[simtak] ground height: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            this.#asking.delete(key);
        }
    }

    #nearby(row: number, col: number): number | undefined {
        let best: number | undefined, nearest = NEARBY + 1;
        for (const [key, metres] of this.#known) {
            const [r, c] = key.split(',').map(Number), far = Math.max(Math.abs(r - row), Math.abs(c - col));
            if (far < nearest) { nearest = far; best = metres; }
        }
        return best;
    }
}
