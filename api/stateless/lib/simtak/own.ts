/**
 * Scenarios people make themselves. They keep them in their own browser and send them
 * along; here they become the same list of actions the ready-made ones are, so moving,
 * staging spots, heights and spacing work the same for both.
 */
import vm from 'node:vm';
import { CLIMB, PLACING_SOURCE, SCENARIOS, TYPES } from './bundle.js';
import { known } from './icons.js';
import { EditError, alertsOf, applyEdits, previewOf, renameScenes, timelineOf, unitPlans } from './timeline.js';
import type { Action, Edit, PlannedAlert, PreviewItem, Scene, Timeline, UnitPlan } from './timeline.js';

/** Times in milliseconds from the start, distances in metres, heights in feet, speeds in metres a second */
export type Order = {
    t: number;
    /** go there, drive there by road (or straight), circle there, search an area, climb or descend, stay, change side, go away */
    do: 'go' | 'drive' | 'circle' | 'search' | 'patrol' | 'height' | 'heading' | 'stay' | 'side' | 'leave';
    lat?: number; lon?: number;
    /** Fly this heading, in degrees, until the next order; turning left or right, or the shortest way */
    heading?: number;
    turn?: 'left' | 'right';
    /** Of the circle, or half the width of the searched area */
    radius?: number;
    speed?: number;
    straight?: boolean;
    alt?: number;
    side?: Side;
    /** The route of a search copied from a ready-made scenario */
    points?: number[][];
};
export type Side = 'friend' | 'neutral' | 'unknown' | 'hostile';
export type OwnUnit = { callsign: string; type: string; side: Side; lat: number; lon: number; alt: number; t: number; orders: Order[]; alerts: PlannedAlert[]; /** Not in those from before 0.13.0 */ icon?: string };
export type OwnArea = {
    /** The same for what is one thing at different times */
    id: string;
    kind: 'fire' | 'flood' | 'zone' | 'incident'; label: string; lat: number; lon: number; t: number;
    /** It is gone from here on, or it stays */
    until: number | null;
    radius: number;
    /** Its size when it has grown for `growMs` */
    grown: number; growMs: number;
    /** Someone's life is in danger */
    urgent: boolean;
    icon?: string;
};
export type OwnMessage = { t: number; from: string; text: string; urgent: boolean };
export type OwnLine = { id: string; t: number; from: number[]; to: number[]; label: string; color: string; dashed: boolean; until: number | null };
export type Own = { title: string; duration: number; units: OwnUnit[]; areas: OwnArea[]; messages: OwnMessage[]; lines: OwnLine[];
    /** A unit to look at is U1 for the first in the list, anything else is its id. Not in scenarios from before 0.12.0 */
    scenes?: Scene[];
};

/** What is needed of a scenario, ready-made or not */
export type Played = { id: string; title: string; origin: number[]; duration: number; actions: Action[]; preview: PreviewItem[]; scenes: Scene[] };
export type Chosen = { scenario?: string; own?: Own };

const M = 111320, RAD = Math.PI / 180;
const LANE = 400;               // between the passes of a search

const place = (p: { lat?: number; lon?: number }, who: string): [number, number] => {
    if (p.lat === undefined || p.lon === undefined) throw new EditError(`Pick a place on the map for every order of ${who}.`);
    return [p.lat, p.lon];
};

/** Up and down over a square, to be flown again and again */
function passes([lat, lon]: [number, number], half: number): number[][] {
    const K = Math.cos(lat * RAD), n = Math.max(2, Math.min(12, Math.round(2 * half / LANE) + 1));
    return Array.from({ length: n }, (_, i) => {
        const east = -half + 2 * half * i / (n - 1), ends = [-half, half];
        return (i % 2 ? ends.reverse() : ends).map((north) => [lat + north / M, lon + east / (M * K)]);
    }).flat();
}

function unitActions(u: OwnUnit, n: number): Action[] {
    const uid = `U${String(n + 1)}`, type = Object.hasOwn(TYPES, u.type) ? TYPES[u.type] : undefined, name = u.callsign.trim();
    if (!type) throw new EditError(`${name} has a type this version does not know.`);
    /** Where it is, if everything before was done */
    let here = [u.lat, u.lon];
    const out: Action[] = [
        { t: u.t, action: 'spawn', uid, type: u.type, affiliation: u.side, callsign: name, alt: type.air ? u.alt : 0, lat: u.lat, lon: u.lon, ...(known(u.icon) ? { icon: u.icon } : {}) },
        { t: u.t, action: 'start', uid },
    ];
    for (const o of [...u.orders].sort((a, b) => a.t - b.t)) {
        const t = Math.max(o.t, u.t), speed = o.speed ?? type.speed;
        const mode = (m: string, params: Record<string, unknown>) => { out.push({ t, action: 'mode', uid, mode: m, params }); };
        if (['go', 'circle', 'height', 'heading'].includes(o.do) && !type.air) throw new EditError(`${name} cannot fly. Let it drive there.`);
        if (type.fixed && ['drive', 'search', 'patrol'].includes(o.do)) throw new EditError(`${name} is a building and stays where it is.`);
        if (o.do === 'drive' && type.air) throw new EditError(`${name} cannot drive. Let it fly there.`);
        if (o.do === 'go') mode('inbound', { inboundStart: [u.lat, u.lon], inboundEnd: place(o, name), inboundT: 0, inboundSpeed: speed });
        else if (o.do === 'drive') mode('drive', { driveTo: place(o, name), ...(o.speed ? { driveSpeed: o.speed } : {}), ...(o.straight ? { driveOffroad: true } : {}) });
        else if (o.do === 'circle') mode('orbit', { orbitCenter: place(o, name), orbitRadius: o.radius ?? 1000, orbitAngle: 0, rejoin: true });
        else if (o.do === 'search') mode('pattern', { patternPoints: o.points ?? passes(place(o, name), o.radius ?? 800), patternIdx: 0, patternSpeed: speed });
        else if (o.do === 'patrol') mode('pattern', { patternPoints: [place(o, name), here], patternIdx: 0, patternSpeed: speed });
        else if (o.do === 'stay') mode('manual', {});
        else if (o.do === 'height') out.push({ t, action: 'altitude', uid, alt: o.alt ?? 0 });
        else if (o.do === 'heading') mode('heading', { headingTo: ((o.heading ?? 0) % 360 + 360) % 360, ...(o.turn ? { headingTurn: o.turn } : {}), headingSpeed: speed });
        else if (o.do === 'side') out.push({ t, action: 'affiliation', uid, affiliation: o.side ?? 'friend' });
        else out.push({ t, action: 'remove', uid });
        if (o.lat !== undefined && o.lon !== undefined) here = [o.lat, o.lon];
    }
    return out;
}

export function ownScenario(own: Own): Played {
    const title = own.title.trim();
    if (!title) throw new EditError('Give the scenario a name.');
    if (!own.units.length && !own.areas.length) throw new EditError('Put something on the map first.');
    const times = [...own.units.flatMap((u) => [u.t, ...u.orders.map((o) => o.t)]), ...own.areas.map((a) => a.t), ...own.messages.map((m) => m.t), ...(own.scenes ?? []).map((s) => s.t)];
    if (times.some((t) => t >= own.duration)) throw new EditError('Something happens after the end. Make the scenario longer, or let it happen earlier.');
    const names = own.units.map((u) => u.callsign.trim().toLowerCase()), twice = names.findIndex((n, i) => names.indexOf(n) !== i);
    if (names.some((n) => !n)) throw new EditError('Every unit needs a name.');
    if (twice >= 0) throw new EditError(`Two units are called ${own.units[twice].callsign.trim()}. Give one another name.`);

    const scenes = (own.scenes ?? []).map((s) => ({ ...s, title: s.title.trim(), note: s.note.trim() })).sort((a, b) => a.t - b.t);
    if (scenes.some((s) => !s.title)) throw new EditError('Every scene needs a title.');
    const same = scenes.findIndex((s, i) => i > 0 && s.t === scenes[i - 1].t);
    if (same > 0) throw new EditError(`${scenes[same].title} starts at the same time as another scene.`);

    const actions: Action[] = [
        ...own.units.flatMap(unitActions),
        ...own.areas.map((a): Action => {
            const at = { t: a.t, id: a.id, lat: a.lat, lon: a.lon, label: a.label.trim(), ...(known(a.icon) ? { icon: a.icon } : {}), ...(a.until === null ? {} : { durationMs: Math.max(1, a.until - a.t) }) };
            if (a.kind === 'incident') return { ...at, action: 'fault', ...(a.urgent ? { kind: 'life-safety' } : {}) };
            return { ...at, action: a.kind, startRadius: a.radius, endRadius: Math.max(a.radius, a.grown), growMs: Math.max(1, a.growMs), ...(a.kind === 'flood' ? { color: '#2b83ff' } : {}) };
        }),
        ...own.lines.map((l): Action => ({ t: l.t, action: 'line', id: l.id, from: l.from, to: l.to, ...(l.label ? { label: l.label } : {}), ...(l.color ? { color: l.color } : {}), dashed: l.dashed, ...(l.until === null ? {} : { durationMs: Math.max(1, l.until - l.t) }) })),
        ...own.messages.map((m): Action => ({ t: m.t, action: 'message', from: m.from.trim(), text: m.text.trim(), ...(m.urgent ? { kind: 'alert' } : {}) })),
        { t: own.duration, action: 'end' },
    ];
    const alerts = unitPlans(actions).flatMap((p, i): Edit[] => (own.units[i].alerts.length ? [{ item: p.item, callsign: p.callsign, type: p.type, heights: p.heights.map((h) => h[1]), alerts: own.units[i].alerts }] : []));
    const all = applyEdits(actions, alerts, TYPES);

    // The middle of everything; across the date line too
    const at = [...own.units, ...own.areas], first = at[0].lon;
    const lats = at.map((p) => p.lat), lons = at.map((p) => ((p.lon - first + 540) % 360) - 180);
    const middle = (n: number[]) => (Math.min(...n) + Math.max(...n)) / 2;
    const origin = [middle(lats), ((first + middle(lons) + 540) % 360) - 180];
    return { id: 'own', title, origin, duration: own.duration, actions: all, preview: previewOf(all, origin), scenes };
}

/** The scenario someone chose; undefined if there is no such one */
export function chosen({ scenario, own }: Chosen): Played | undefined {
    if (own) return ownScenario(own);
    const found = SCENARIOS.find((s) => s.id === scenario);
    return found && { ...found, actions: JSON.parse(found.actions) as Action[], scenes: found.scenes };
}

export function detail(s: Played): { origin: number[]; duration: number; preview: PreviewItem[]; timeline: Timeline; units: UnitPlan[] } {
    return { origin: s.origin, duration: s.duration, preview: s.preview, timeline: timelineOf(s.actions, TYPES, CLIMB, s.scenes), units: unitPlans(s.actions) };
}

type Placing = {
    adjustScenario: (actions: Action[], origin: number[], moves: object[]) => Action[];
    moveScenario: (actions: Action[], from: number[], to: number[], turn: number) => Action[];
};
let placing: Placing | undefined;

/** A scenario as it is on the map now, with everything that was changed, as one to go on with */
export function asOwn(s: Played, opts: { lat: number; lon: number; turn: number; moves: object[]; edits: Edit[] }): Own {
    if (!placing) {
        // The same code the exercises use, so a copy plays like what it was made from
        const context = vm.createContext({});
        vm.runInContext(PLACING_SOURCE, context, { timeout: 2000 });
        placing = context as unknown as Placing;
    }
    const changed = applyEdits(s.actions, opts.edits, TYPES);
    const adjusted = placing.adjustScenario(changed, s.origin, opts.moves);
    return toOwn(s.title.split(' — ').pop() ?? s.title, placing.moveScenario(adjusted, s.origin, [opts.lat, opts.lon], opts.turn), s.duration, renameScenes(s.scenes, s.actions, changed));
}

const none = (a: Action) => a.lat === 0 && a.lon === 0;        // "clear this one"
const sideOf = (a: Action): Side => (['neutral', 'unknown', 'hostile'] as const).find((s) => s === a.affiliation) ?? 'friend';
const num = (v: unknown, or: number) => (typeof v === 'number' && Number.isFinite(v) ? v : or);

function toOwn(title: string, actions: Action[], duration: number, scenes: Scene[]): Own {
    const last = duration - 1, when = (t: number) => Math.min(Math.round(t), last);
    const until = (a: Action) => (a.durationMs ? Math.min(duration, a.t + a.durationMs) : null);
    const areas = actions.filter((a) => ['fire', 'flood', 'zone', 'fault'].includes(a.action));
    const numbers = new Map(actions.filter((a) => a.action === 'spawn').map((a, i) => [String(a.uid), `U${String(i + 1)}`]));
    return {
        title, duration,
        scenes: scenes.map((s) => ({ ...s, t: when(s.t), focus: s.focus.map((f) => numbers.get(f) ?? f) })),
        units: actions.filter((a) => a.action === 'spawn').map((u) => ({
            callsign: String(u.callsign || u.uid), type: String(u.type), side: sideOf(u), lat: num(u.lat, 0), lon: num(u.lon, 0), alt: u.alt ?? 0, t: when(u.t), icon: known(u.icon),
            orders: actions.filter((a) => a.uid === u.uid).sort((a, b) => a.t - b.t).flatMap((a): Order[] => {
                const p = a.params ?? {}, t = when(a.t);
                const to = (k: string) => { const [lat, lon] = p[k] as number[]; return { lat, lon }; };
                if (a.action === 'altitude') return [{ t, do: 'height', alt: a.alt ?? 0 }];
                if (a.action === 'affiliation') return [{ t, do: 'side', side: sideOf(a) }];
                if (a.action === 'stop') return [{ t, do: 'stay' }];
                if (a.action === 'remove') return [{ t, do: 'leave' }];
                if (a.action !== 'mode') return [];
                if (a.mode === 'heading') return [{ t, do: 'heading', heading: num(p.headingTo, 0), ...(p.headingTurn === 'left' || p.headingTurn === 'right' ? { turn: p.headingTurn } : {}), ...(typeof p.headingSpeed === 'number' ? { speed: p.headingSpeed } : {}) }];
                if (a.mode === 'orbit') return [{ t, do: 'circle', ...to('orbitCenter'), radius: num(p.orbitRadius, 1000) }];
                if (a.mode === 'inbound') return [{ t, do: 'go', ...to('inboundEnd'), speed: num(p.inboundSpeed, 60) }];
                if (a.mode === 'drive') return [{ t, do: 'drive', ...to('driveTo'), ...(p.driveSpeed ? { speed: num(p.driveSpeed, 15) } : {}), ...(p.driveOffroad ? { straight: true } : {}) }];
                if (a.mode === 'pattern') {
                    const points = p.patternPoints as number[][];
                    if (points.length === 2) return [{ t, do: 'patrol', lat: points[0][0], lon: points[0][1], speed: num(p.patternSpeed, 60) }];
                    const mid = (i: number) => (Math.min(...points.map((q) => q[i])) + Math.max(...points.map((q) => q[i]))) / 2;
                    return [{ t, do: 'search', lat: mid(0), lon: mid(1), radius: Math.round(Math.max(...points.map((q) => Math.abs(q[0] - mid(0)) * M)) / 10) * 10, points, speed: num(p.patternSpeed, 60) }];
                }
                return a.t > u.t + 1000 ? [{ t, do: 'stay' }] : [];
            }),
            alerts: alertsOf(actions, u.uid),
        })),
        areas: areas.filter((a) => !none(a)).map((a, i) => {
            const next = areas.filter((b) => none(b) && b.id === a.id && b.t > a.t).map((b) => b.t);
            return {
                id: String(a.id ?? `a${String(i)}`), kind: a.action === 'fault' ? 'incident' : a.action as OwnArea['kind'], label: a.label ?? '', lat: num(a.lat, 0), lon: num(a.lon, 0),
                t: when(a.t), until: next.length ? Math.min(...next) : until(a), radius: num(a.startRadius, 0), grown: num(a.endRadius, 0), growMs: num(a.growMs, 1), urgent: a.kind === 'life-safety', icon: known(a.icon),
            };
        }),
        lines: actions.filter((a) => a.action === 'line').map((a) => ({ id: String(a.id ?? ''), t: when(a.t), from: a.from as unknown as number[], to: a.to as number[], label: a.label ?? '', color: a.color ?? '', dashed: Boolean(a.dashed), until: until(a) })),
        messages: actions.filter((a) => a.action === 'message').map((a) => ({ t: when(a.t), from: String(a.from || ''), text: a.text ?? '', urgent: a.kind === 'alert' })),
    };
}
