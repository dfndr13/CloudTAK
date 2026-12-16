/**
 * Likely places for units to start from, and water for a flood to rise out of: airports
 * and helipads from a list kept here, the rest from OpenStreetMap.
 */
import zlib from 'node:zlib';
import { AIRPORTS } from './airports.js';
import { SCENARIOS } from './bundle.js';
import type { Move } from './exercises.js';
import { edited, ExerciseError } from './exercises.js';
import type { Edit } from './timeline.js';
import { MapTiles } from './tiles.js';
import type { Point, Tile } from './tiles.js';

export type Spot = Point & { name: string; what: string; metres: number };
export type Staged = { item: number; spots: Spot[] };
type Airfield = Point & { heli: boolean; name: string };

const M = 111320, RAD = Math.PI / 180;
const CHOICES = 5;
const MAX_TILES = 150;
const LOOKUP_MS = 12_000;
const SURGE = 6000;             // a flood this wide comes from the sea, not from a river
const APART = 60;               // units at the same place stand this far from each other
const WHAT = { fire: 'Fire station', police: 'Police station', hospital: 'Hospital', parking: 'Parking lot' };

/** What a unit can start from, best first, and how far to look for it */
type Wish = { from: Array<keyof typeof WHAT | 'airport' | 'helipad'>; metres: number };
const LOT: Wish = { from: ['parking', 'fire', 'police'], metres: 4000 };
const HELOS = ['helicopter', 'utility_helo', 'medevac_helo', 'attack_helo'];
const PLANES = ['fixed_wing', 'fighter', 'attack_air', 'bomber', 'cargo_air', 'tanker', 'isr_air', 'patrol_air'];
function wishes(type: string): Wish[] {
    if (PLANES.includes(type)) return [{ from: ['airport'], metres: 80_000 }];
    if (HELOS.includes(type)) return [{ from: ['airport', 'helipad'], metres: 40_000 }, { from: ['hospital'], metres: 4000 }];
    if (['fire_engine', 'fire_truck', 'water_tender'].includes(type)) return [{ from: ['fire'], metres: 6000 }, LOT];
    if (type === 'police') return [{ from: ['police'], metres: 6000 }, LOT];
    if (type.startsWith('uas_')) return [LOT];
    return [];
}

let airfields: Airfield[] | undefined;
function airports(): Airfield[] {
    airfields ??= zlib.inflateRawSync(Buffer.from(AIRPORTS, 'base64')).toString('utf8').split('\n').map((line) => {
        const [kind, lat, lon, name] = line.split('\t');
        return { heli: kind === 'h', lat: Number(lat), lon: Number(lon), name };
    });
    return airfields;
}

const gap = (a: number, b: number) => (((a - b + 540) % 360 + 360) % 360) - 180;
const apart = (a: Point, b: Point) => Math.hypot((a.lat - b.lat) * M, gap(a.lon, b.lon) * M * Math.cos(a.lat * RAD));
const step = (p: Point, east: number, north: number): Point => ({ lat: p.lat + north / M, lon: gap(p.lon + east / (M * Math.cos(p.lat * RAD)), 0) });

/** The place on this line closest to p */
function onLine(p: Point, line: Point[]): Point {
    let best = line[0], far = Infinity;
    const K = Math.cos(p.lat * RAD);
    line.forEach((a, i) => {
        const b = line[i + 1] ?? a;
        const ax = gap(a.lon, p.lon) * K, ay = a.lat - p.lat, dx = gap(b.lon, a.lon) * K, dy = b.lat - a.lat;
        const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
        const at = { lat: a.lat + dy * along, lon: a.lon + gap(b.lon, a.lon) * along };
        const d = apart(p, at);
        if (d < far) { best = at; far = d; }
    });
    return best;
}

function nearest(spots: Spot[], metres: number): Spot[] {
    const out: Spot[] = [];
    for (const s of spots.filter((x) => x.metres <= metres).sort((a, b) => a.metres - b.metres)) {
        if (!out.some((o) => apart(o, s) < APART || (o.what === 'River' && o.name === s.name))) out.push(s);
        if (out.length >= CHOICES) break;
    }
    return out;
}

function waterNear(p: Point, map: Tile, metres: number): Spot[] {
    const spots = (river: boolean) => nearest(map.water.filter((w) => w.river === river && w.points.length > 1).map((w) => {
        const at = onLine(p, w.points);
        return { ...at, name: w.name || (river ? 'River' : 'Stream'), what: 'River', metres: apart(p, at) };
    }), metres);
    // A named stream is better than one nobody can point at
    const all = [...spots(true), ...spots(false)];
    return [...all.filter((s) => s.name !== 'Stream'), ...all.filter((s) => s.name === 'Stream')].slice(0, CHOICES);
}

function unitSpots(p: Point, type: string, map: Tile, safe: (at: Point) => boolean): Spot[] {
    for (const wish of wishes(type)) {
        const found: Spot[] = [];
        for (const a of airports()) {
            if (!wish.from.includes(a.heli ? 'helipad' : 'airport') || Math.abs(a.lat - p.lat) * M > wish.metres) continue;
            found.push({ lat: a.lat, lon: a.lon, name: a.name, what: a.heli ? 'Helipad' : 'Airport', metres: apart(p, a) });
        }
        for (const a of map.places) {
            if (wish.from.includes(a.kind)) found.push({ lat: a.lat, lon: a.lon, name: a.name || WHAT[a.kind], what: WHAT[a.kind], metres: apart(p, a) });
        }
        const spots = nearest(found.filter(safe), wish.metres);
        if (spots.length) return spots;
    }
    return [];
}

export class Staging {
    private busy = new Set<string>();

    private tiles: MapTiles;

    constructor(tiles = new MapTiles()) { this.tiles = tiles; }

    /**
     * Spots for every unit that starts on the ground and every flood from a river, best first.
     * What the person moved themselves (`moves`) is left out. `missing` says what could not be looked up.
     */
    async find(owner: string, opts: { scenario: string; lat: number; lon: number; turn: number; moves: Move[]; edits?: Edit[] }): Promise<{ items: Staged[]; missing: string }> {
        const scenario = SCENARIOS.find((s) => s.id === opts.scenario);
        if (!scenario) throw new ExerciseError('That scenario does not exist.');
        if (this.busy.has(owner)) throw new ExerciseError('Still looking for places. Try again in a few seconds.');
        this.busy.add(owner);
        try {
            const actions = edited(scenario.actions, opts.edits ?? []);
            const cos = Math.cos(opts.turn * RAD), sin = Math.sin(opts.turn * RAD);
            const turned = (east: number, north: number): [number, number] => [east * cos + north * sin, north * cos - east * sin];
            const moved = new Map(opts.moves.map((m) => [m.item, m]));
            const at = (item: number): Point => {
                const start = scenario.preview.find((i) => i.item === item);
                const move = moved.get(item);
                return step(opts, ...turned((start?.east ?? 0) + (move?.east ?? 0), (start?.north ?? 0) + (move?.north ?? 0)));
            };
            // Where nobody should wait: in the water or the fire, at its biggest
            const danger: Array<{ at: Point; radius: number }> = [];
            const floods = scenario.preview.filter((i) => i.kind === 'flood' && i.radius <= SURGE);
            const units = scenario.preview.filter((i) => i.kind === 'unit' && !moved.has(i.item) && !(actions[i.item].alt ?? 0) && wishes(actions[i.item].type ?? '').length);

            const near = [
                ...floods.filter((f) => !moved.has(f.item)).map((f) => ({ ...at(f.item), metres: 5000 })),
                ...units.flatMap((u) => {
                    // Airports are in the list kept here
                    const reach = wishes(actions[u.item].type ?? '').filter((w) => !w.from.includes('airport')).map((w) => w.metres);
                    return reach.length ? [{ ...at(u.item), metres: Math.max(...reach) }] : [];
                }),
            ];
            let map: Tile = { places: [], water: [] }, missing = '';
            try {
                if (near.length) map = await this.tiles.around(near, MAX_TILES, AbortSignal.timeout(LOOKUP_MS));
            } catch (err) {
                console.error(`[simtak] looking for places: ${err instanceof Error ? err.message : String(err)}`);
                missing = 'The map service did not answer, so only airports and helipads were looked for. Try again later for the rest.';
            }

            const items: Staged[] = [];
            const shifts: Array<{ from: Point; to: Point; radius: number }> = [];
            for (const f of floods) {
                if (moved.has(f.item)) continue;
                const from = at(f.item), spots = waterNear(from, map, 5000);
                items.push({ item: f.item, spots });
                if (spots.length) shifts.push({ from, to: spots[0], radius: f.radius });
            }
            for (const i of scenario.preview) {
                if (i.kind !== 'flood' && i.kind !== 'fire') continue;
                const here = at(i.item), found = items.find((x) => x.item === i.item)?.spots[0];
                danger.push({ at: found ?? here, radius: i.radius });
            }
            const safe = (p: Point) => !danger.some((d) => apart(d.at, p) <= d.radius);
            const taken: Point[] = [];
            for (const u of units) {
                let p = at(u.item);
                // A unit at the flood is looked for where the flood goes
                const flood = shifts.find((s) => apart(s.from, p) <= s.radius);
                if (flood) p = { lat: p.lat + flood.to.lat - flood.from.lat, lon: gap(p.lon + gap(flood.to.lon, flood.from.lon), 0) };
                let spots = unitSpots(p, actions[u.item].type ?? '', map, safe);
                const free = spots.filter((s) => !taken.some((t) => apart(t, s) < APART / 2));
                // Airports and stations are shared: stand next to each other
                if (['Parking lot'].includes(spots[0]?.what)) spots = [...free, ...spots.filter((s) => !free.includes(s))];
                spots = spots.map((s) => {
                    let place: Point = s;
                    for (let n = 0; n < 24 && taken.some((t) => apart(t, place) < APART - 1); n++) {
                        const ring = Math.floor(n / 6) + 1, angle = n * 60 * RAD + ring;
                        place = step(s, Math.cos(angle) * APART * ring, Math.sin(angle) * APART * ring);
                    }
                    return { ...s, lat: place.lat, lon: place.lon };
                });
                if (spots.length) taken.push(spots[0]);
                items.push({ item: u.item, spots });
            }
            return { items, missing };
        } finally {
            this.busy.delete(owner);
        }
    }
}
