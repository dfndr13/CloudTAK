/**
 * Fire and police stations, hospitals, parking lots and rivers from OpenStreetMap, read
 * out of ready-made vector map tiles. Needs no packages: the few parts of the tile format
 * that are used are read here.
 */
import zlib from 'node:zlib';

export type Point = { lat: number; lon: number };
export type MapPlace = Point & { kind: 'fire' | 'police' | 'hospital' | 'parking'; name: string };
export type Water = { name: string; river: boolean; points: Point[] };
export type Tile = { places: MapPlace[]; water: Water[] };
export type Fetch = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

const ZOOM = 14, SIDE = 2 ** ZOOM;
const KEEP = 400;                       // tiles remembered
const MAX_BYTES = 8 * 1024 * 1024;
const ADDRESS_MS = 6 * 3600_000;        // the service moves to new map data now and then
const KINDS: Record<string, MapPlace['kind']> = { fire_station: 'fire', police: 'police', hospital: 'hospital', parking: 'parking' };

/** The parts of a protocol buffer message: field number, then a number or bytes */
function* parts(b: Uint8Array): Generator<[number, number | Uint8Array]> {
    let p = 0;
    const number = () => {
        let sum = 0, scale = 1, byte: number;
        do { byte = b[p++] ?? 0; sum += (byte & 127) * scale; scale *= 128; } while (byte > 127);
        return sum;
    };
    while (p < b.length) {
        const key = number(), wire = key % 8, field = Math.floor(key / 8);
        if (wire === 0) yield [field, number()];
        else if (wire === 2) { const size = number(); yield [field, b.subarray(p, p += size)]; }
        else if (wire === 5) yield [field, b.subarray(p, p += 4)];
        else if (wire === 1) yield [field, b.subarray(p, p += 8)];
        else throw new Error('not a map tile');
    }
}

function numbers(b: Uint8Array): number[] {
    const out: number[] = [];
    let sum = 0, scale = 1;
    for (const byte of b) {
        sum += (byte & 127) * scale;
        if (byte > 127) scale *= 128;
        else { out.push(sum); sum = 0; scale = 1; }
    }
    return out;
}

const utf8 = new TextDecoder();
const bytes = (v: number | Uint8Array) => (typeof v === 'number' ? new Uint8Array() : v);

/** The lines (or the point) of a feature, as places on the map */
function shape(geometry: number[], extent: number, x: number, y: number): Point[][] {
    const lines: Point[][] = [];
    let px = 0, py = 0;
    for (let i = 0; i < geometry.length;) {
        const order = geometry[i] % 8, count = Math.floor(geometry[i] / 8);
        i++;
        if (order === 7) continue;
        for (let n = 0; n < count && i + 1 < geometry.length; n++, i += 2) {
            px += (geometry[i] >>> 1) ^ -(geometry[i] & 1);
            py += (geometry[i + 1] >>> 1) ^ -(geometry[i + 1] & 1);
            if (order === 1) lines.push([]);
            lines.at(-1)?.push({
                lon: (x + px / extent) / SIDE * 360 - 180,
                lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + py / extent) / SIDE))) * 180 / Math.PI,
            });
        }
    }
    return lines;
}

export function readTile(data: Uint8Array, x: number, y: number): Tile {
    const tile: Tile = { places: [], water: [] };
    for (const [field, layer] of parts(data)) {
        if (field !== 3) continue;
        let name = '', extent = 4096;
        const keys: string[] = [], values: unknown[] = [], features: Uint8Array[] = [];
        for (const [f, v] of parts(bytes(layer))) {
            if (f === 1) name = utf8.decode(bytes(v));
            else if (f === 2) features.push(bytes(v));
            else if (f === 3) keys.push(utf8.decode(bytes(v)));
            else if (f === 4) { for (const [kind, w] of parts(bytes(v))) values.push(kind === 1 ? utf8.decode(bytes(w)) : w); }
            else if (f === 5 && typeof v === 'number') extent = v || 4096;
        }
        if (name !== 'poi' && name !== 'waterway') continue;
        for (const feature of features) {
            let tags: number[] = [], geometry: number[] = [];
            for (const [f, v] of parts(feature)) {
                if (f === 2) tags = numbers(bytes(v));
                else if (f === 4) geometry = numbers(bytes(v));
            }
            const tag: Record<string, unknown> = {};
            for (let i = 0; i + 1 < tags.length; i += 2) tag[keys[tags[i]]] = values[tags[i + 1]];
            const called = typeof tag.name === 'string' ? tag.name.slice(0, 100) : '';
            if (name === 'poi') {
                const kind = KINDS[String(tag.subclass)];
                const at = kind ? shape(geometry, extent, x, y)[0]?.[0] : undefined;
                // Not garages: underground, or on an upper floor
                if (at && !tag.indoor && !tag.level && !(Number(tag.layer) < 0)) tile.places.push({ ...at, kind, name: called });
            } else if ((tag.class === 'river' || tag.class === 'stream') && tag.brunnel !== 'tunnel') {
                for (const points of shape(geometry, extent, x, y)) tile.water.push({ name: called, river: tag.class === 'river', points });
            }
        }
    }
    return tile;
}

export class MapTiles {
    private seen = new Map<string, Tile>();
    private address: { template: string; at: number } | undefined;

    private source: string;
    private get: Fetch;

    constructor(source = process.env.SIMTAK_TILES_URL || 'https://tiles.openfreemap.org/planet', get: Fetch = fetch) {
        this.source = source;
        this.get = get;
    }

    private async load(url: string, signal: AbortSignal): Promise<Uint8Array | null> {
        const res = await this.get(url, { signal, headers: { 'User-Agent': 'SimTAK' } });
        if (res.status === 404 || res.status === 204) return null;      // open sea
        if (!res.ok) throw new Error(`the map service answered ${String(res.status)}`);
        const data = new Uint8Array(await res.arrayBuffer());
        if (data.length > MAX_BYTES) throw new Error('the map service sent too much');
        return data[0] === 31 && data[1] === 139 ? zlib.gunzipSync(data, { maxOutputLength: MAX_BYTES }) : data;
    }

    private async template(signal: AbortSignal): Promise<string> {
        if (this.source.includes('{z}')) return this.source;
        if (!this.address || Date.now() - this.address.at > ADDRESS_MS) {
            const about = JSON.parse(utf8.decode(await this.load(this.source, signal) ?? new Uint8Array())) as { tiles?: string[] };
            if (!about.tiles?.[0]) throw new Error('the map service did not say where its map is');
            this.address = { template: about.tiles[0], at: Date.now() };
        }
        return this.address.template;
    }

    /** Everything within `metres` of these places, a tile or so more. At most `most` tiles */
    async around(near: Array<Point & { metres: number }>, most: number, signal: AbortSignal): Promise<Tile> {
        const want = new Map<string, { x: number; y: number; far: number }>();
        for (const p of near) {
            const size = 40_075_017 * Math.cos(p.lat * Math.PI / 180) / SIDE;
            const x = (p.lon + 180) / 360 * SIDE, y = (1 - Math.asinh(Math.tan(p.lat * Math.PI / 180)) / Math.PI) / 2 * SIDE;
            const reach = Math.ceil(p.metres / size);
            for (let i = -reach; i <= reach; i++) {
                for (let j = -reach; j <= reach; j++) {
                    const tx = ((Math.floor(x) + i) % SIDE + SIDE) % SIDE, ty = Math.floor(y) + j;
                    const far = Math.hypot(i, j), key = `${String(tx)}/${String(ty)}`;
                    if (ty < 0 || ty >= SIDE || far > reach + 0.5) continue;
                    const had = want.get(key);
                    if (!had || had.far > far) want.set(key, { x: tx, y: ty, far });
                }
            }
        }
        // The closest ones first, in case there are too many
        const jobs = [...want.entries()].sort((a, b) => a[1].far - b[1].far).slice(0, most);
        const template = await this.template(signal);
        const all: Tile = { places: [], water: [] };
        const work = async () => {
            for (let job = jobs.shift(); job; job = jobs.shift()) {
                const [key, { x, y }] = job;
                let tile = this.seen.get(key);
                if (!tile) {
                    const data = await this.load(template.replace('{z}', String(ZOOM)).replace('{x}', String(x)).replace('{y}', String(y)), signal);
                    tile = data ? readTile(data, x, y) : { places: [], water: [] };
                }
                this.seen.delete(key);
                this.seen.set(key, tile);
                if (this.seen.size > KEEP) this.seen.delete(this.seen.keys().next().value as string);
                for (const p of tile.places) all.places.push(p);
                for (const w of tile.water) all.water.push(w);
            }
        };
        await Promise.all(Array.from({ length: 8 }, work));
        return all;
    }
}
