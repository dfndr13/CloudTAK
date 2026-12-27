/**
 * What happens when in a scenario, and the changes a trainer makes to its units. Also
 * used by scripts/build.mjs, so it only uses TypeScript that Node itself can leave out.
 */
export type Types = Record<string, { label: string; air: boolean; /** A building */ fixed?: boolean; /** Normal speed in metres a second */ speed: number; /** A usual height in feet */ alt: number;
    /** Its picture, or its military symbol for a friend, and its color if that does not follow its side */ icon: string; sidc: string; color: string }>;
export type Action = {
    /** behavior: what a drone does when it loses link */
    behavior?: string;
    /** The picture chosen for it, by its name in icons.ts */
    icon?: string;
    t: number; action: string; uid?: string; callsign?: string; type?: string; alt?: number; mode?: string;
    lat?: number; lon?: number; label?: string; /** Who says it, or where a line starts */ from?: string | number[]; text?: string; state?: string; kind?: string; affiliation?: string;
    id?: string; startRadius?: number; endRadius?: number; growMs?: number; durationMs?: number; color?: string; dashed?: boolean; to?: number[]; params?: Record<string, unknown>;
};
/**
 * A part of the story: from `t` until the next scene. For the trainer only: it does not change
 * what happens and is never sent. `focus` are units and other things to look at, by uid or id
 * in a scenario; in a timeline units go by name, as the engine gives them other uids. Empty is
 * everything.
 */
export type Scene = { t: number; title: string; note: string; focus: string[] };
export type Timeline = {
    lanes: Array<{ label: string; from: number; air: boolean; heights: number[][]; orders: number[]; circling: number[][]; alerts: number[][]; type: string; /** What each of the alerts is */ kinds: string[] }>;
    events: Array<{ t: number; label: string }>;
    messages: Array<{ t: number; from: string; text: string }>;
    scenes: Scene[];
};
/** A unit that can be changed. `heights` are its [time, feet]: at the start, then every order to climb or descend */
export type UnitPlan = { item: number; callsign: string; type: string; heights: number[][]; alerts: PlannedAlert[]; /** The picture chosen for it, or nothing for the one of its type */ icon: string };
/** An emergency button pressed at `from` and let go at `to`, or never */
export type PlannedAlert = { kind: AlertKind; from: number; to: number | null };
export type AlertKind = '911' | 'bell' | 'contact' | LinkKind;
/** Lost link: a drone flies home, holds a minute and then flies home, or goes silent. Anything else can only go silent (lost contact) */
export type LinkKind = 'link-home' | 'link-hold' | 'link-silent';
export const LINK_KINDS: readonly string[] = ['link-home', 'link-hold', 'link-silent'];
export const isLink = (kind: string): boolean => LINK_KINDS.includes(kind);
/** Only drones can fly home on their own */
export const isDrone = (type: string): boolean => type.startsWith('uas_');
/** Changes to the unit at this place in the list. `heights` in feet, one for each in its UnitPlan. Anything else on the map only gets another name: the rest is ignored */
export type Edit = { item: number; callsign: string; type: string; heights: number[]; /** Instead of those in the scenario */ alerts?: PlannedAlert[]; /** Empty is the one of its type. Left out: as it was, unless it became another type */ icon?: string };

export const MAX_HEIGHT = 60_000;
export const MAX_NAME = 30;
export const MAX_LABEL = 60;
const SPEEDS = ['inboundSpeed', 'patternSpeed', 'driveSpeed', 'dispSpeed'];
const AREAS = ['fire', 'flood', 'zone', 'fault'];

/** Thrown for a change that cannot be made; the message is for the person */
export class EditError extends Error {}

const heightOrders = (actions: Action[], uid: string | undefined) => actions.map((a, i) => ({ a, i })).filter(({ a }) => a.action === 'altitude' && a.uid === uid).sort((x, y) => x.a.t - y.a.t);

export function unitPlans(actions: Action[]): UnitPlan[] {
    return actions.flatMap((a, item) => (a.action === 'spawn' ? [{
        item, callsign: String(a.callsign || a.uid), type: String(a.type),
        heights: [[a.t, a.alt || 0], ...heightOrders(actions, a.uid).map((o) => [o.a.t, o.a.alt || 0])],
        alerts: alertsOf(actions, a.uid), icon: a.icon ?? '',
    }] : []));
}

/** Its alerts and lost links, in time order */
export function alertsOf(actions: Action[], uid: string | undefined): PlannedAlert[] {
    const out: PlannedAlert[] = [];
    const open = (link: boolean) => [...out].reverse().find((p) => p.to === null && isLink(p.kind) === link);
    for (const a of actions.filter((x) => (x.action === 'alert' || x.action === 'link') && x.uid === uid).sort((x, y) => x.t - y.t)) {
        const link = a.action === 'link', last = open(link);
        if (last) last.to = a.t;
        if (link && a.state === 'lost') out.push({ kind: a.kind === 'hold' || a.kind === 'silent' ? `link-${a.kind}` : 'link-home', from: a.t, to: null });
        else if (!link && a.state !== 'cancel') out.push({ kind: a.kind === 'bell' || a.kind === 'contact' ? a.kind : '911', from: a.t, to: null });
    }
    return out.sort((x, y) => x.from - y.from);
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Puts the new names in a text, all in one go so two units can swap names */
function renamer(names: Map<string, string>, all: string[]): (text: string) => string {
    if (!names.size) return (text) => text;
    const words = new Map(names);
    for (const [old, name] of names) {
        // "Fire UAS" for "Fire UAS 1", if there is no other one
        const stem = old.replace(/ \d+$/, '');
        if (stem !== old && stem.includes(' ') && all.filter((n) => n.replace(/ \d+$/, '') === stem).length === 1) words.set(stem, name);
    }
    const find = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...words.keys()].sort((a, b) => b.length - a.length).map((w) => literal(w) + (/\d$/.test(w) ? '' : '(?! \\d)')).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
    return (text) => text.replace(find, (w) => words.get(w) ?? w);
}

/** Scenes with the names units have now */
export function renameScenes(scenes: Scene[], was: Action[], now: Action[]): Scene[] {
    const before = was.filter((a) => a.action === 'spawn'), after = new Map(now.filter((a) => a.action === 'spawn').map((a) => [a.uid, String(a.callsign || a.uid)]));
    const all = before.map((a) => String(a.callsign || a.uid));
    const rename = renamer(new Map(before.flatMap((a, i): Array<[string, string]> => {
        const name = after.get(a.uid);
        return name !== undefined && name !== all[i] ? [[all[i], name]] : [];
    })), all);
    return scenes.map((s) => ({ ...s, title: rename(s.title), note: rename(s.note) }));
}

export function applyEdits(actions: Action[], edits: Edit[], types: Types): Action[] {
    if (!edits.length) return actions;
    const out = actions.map((a) => ({ ...a }));
    const plans = unitPlans(actions);
    const names = new Map<string, string>();
    const labels = new Map<number, string>();
    for (const e of edits) {
        if (AREAS.includes(actions[e.item]?.action)) {
            const label = e.callsign.trim().replace(/\s+/g, ' ');
            if (!label || label.length > MAX_LABEL) throw new EditError(`A name on the map needs 1 to ${String(MAX_LABEL)} characters.`);
            labels.set(e.item, label);
            if (e.icon !== undefined) out[e.item].icon = e.icon || undefined;
            continue;
        }
        const plan = plans.find((p) => p.item === e.item);
        if (!plan) throw new EditError('That unit is not in this scenario.');
        const name = e.callsign.trim().replace(/\s+/g, ' ');
        if (!name || name.length > MAX_NAME) throw new EditError(`A unit needs a name of 1 to ${String(MAX_NAME)} characters.`);
        const was = types[plan.type], now = Object.hasOwn(types, e.type) ? types[e.type] : undefined;
        if (!now || now.air !== was.air) throw new EditError(`${name} cannot become that type.`);
        if (e.heights.length !== plan.heights.length || !e.heights.every((h) => Number.isFinite(h) && h >= 0 && h <= MAX_HEIGHT)) throw new EditError(`The heights of ${name} are not right.`);
        const unit = out[e.item];
        unit.callsign = name;
        unit.type = e.type;
        if (e.icon !== undefined) unit.icon = e.icon || undefined;
        else if (e.type !== plan.type) delete unit.icon;
        if (name !== plan.callsign) names.set(plan.callsign, name);
        if (now.air) {
            unit.alt = e.heights[0];
            heightOrders(actions, unit.uid).forEach(({ i }, n) => { out[i].alt = e.heights[n + 1]; });
        }
        if (e.type !== plan.type) {
            for (const a of out) {
                if (a.uid !== unit.uid || !a.params) continue;
                a.params = { ...a.params };
                for (const k of SPEEDS) if (k in a.params) a.params[k] = now.speed;
            }
        }
    }
    const final = unitPlans(out).map((p) => p.callsign.toLowerCase());
    const twice = final.find((n, i) => final.indexOf(n) !== i);
    if (twice) throw new EditError(`Two units are called ${unitPlans(out).find((p) => p.callsign.toLowerCase() === twice)?.callsign ?? twice}. Give one another name.`);
    const rename = renamer(names, plans.map((p) => p.callsign));
    for (const a of out) {
        if (a.action === 'spawn') continue;
        if (a.label) a.label = rename(a.label);
        if (a.action === 'message') {
            if (typeof a.from === 'string') a.from = rename(a.from);
            if (a.text) a.text = rename(a.text);
        }
    }
    for (const [item, label] of labels) out[item].label = label;
    const last = Math.max(...actions.map((a) => a.t));
    const planned = edits.flatMap((e) => (e.alerts && plans.some((p) => p.item === e.item) ? [{ unit: out[e.item], alerts: e.alerts }] : []));
    const uids = planned.map((p) => p.unit.uid);
    return [
        ...out.filter((a) => !['alert', 'link'].includes(a.action) || !uids.includes(a.uid)),
        ...planned.flatMap(({ unit, alerts }) => [...alerts].sort((a, b) => a.from - b.from).flatMap((a, i, all): Action[] => {
            const until = a.to ?? last, next = all[i + 1]?.from ?? Infinity, name = String(unit.callsign);
            if (a.from <= unit.t || a.from > last || until <= a.from || until > last) throw new EditError(`An alert or lost link of ${name} is not between when it appears and the end of the scenario.`);
            if (until > next) throw new EditError(`Two alerts or lost links of ${name} are at the same time.`);
            if (isLink(a.kind)) {
                if (a.kind !== 'link-silent' && !isDrone(String(unit.type))) throw new EditError(`${name} is not a drone, so it cannot fly home by itself. Let it lose contact instead.`);
                return [{ t: a.from, action: 'link', uid: unit.uid, state: 'lost', kind: a.kind.slice(5), behavior: a.kind.slice(5) }, ...(a.to === null ? [] : [{ t: a.to, action: 'link', uid: unit.uid, state: 'restored' }])];
            }
            return [{ t: a.from, action: 'alert', uid: unit.uid, state: 'on', kind: a.kind }, ...(a.to === null ? [] : [{ t: a.to, action: 'alert', uid: unit.uid, state: 'cancel' }])];
        })),
    ];
}

/** Planned height of a unit as [time, feet] corners. `climb` is in feet a millisecond */
function heights(unit: Action, orders: Action[], end: number, climb: number): number[][] {
    const out = [[unit.t, unit.alt || 0]];
    let t = unit.t, alt = unit.alt || 0, goal = alt;
    const until = (next: number) => {
        if (goal !== alt) {
            const need = Math.abs(goal - alt) / climb, part = Math.min(1, (next - t) / need);
            alt += (goal - alt) * part;
            out.push([Math.round(t + need * part), Math.round(alt)]);
        }
        t = next;
    };
    for (const o of orders.filter((a) => a.action === 'altitude')) { until(o.t); out.push([o.t, Math.round(alt)]); goal = o.alt || 0; }
    until(end);
    if (out[out.length - 1][0] < end) out.push([end, Math.round(alt)]);
    return out;
}

/** When units appear and get orders, how high they are, when messages go out and what the scenes are */
export function timelineOf(actions: Action[], types: Types, climb: number, scenes: Scene[] = []): Timeline {
    const names = new Map(actions.filter((a) => a.action === 'spawn').map((a) => [String(a.uid), String(a.callsign || a.uid)]));
    const duration = Math.max(...actions.map((a) => a.t));
    return {
        lanes: actions.filter((a) => a.action === 'spawn').map((unit) => {
            const orders = actions.filter((a) => a.uid === unit.uid && ['mode', 'altitude', 'affiliation', 'stop'].includes(a.action)).sort((a, b) => a.t - b.t);
            const modes = orders.filter((a) => a.action === 'mode');
            return {
                label: String(unit.callsign || unit.uid), from: unit.t,
                air: types[String(unit.type)]?.air ?? false, heights: heights(unit, orders, duration, climb),
                orders: [...new Set(orders.map((a) => a.t).filter((t) => t > unit.t + 1000))],
                circling: modes.flatMap((a, i) => (['orbit', 'pattern'].includes(a.mode ?? '') ? [[a.t, modes[i + 1] ? modes[i + 1].t : duration]] : [])),
                // A third number 1 marks a lost link
                alerts: alertsOf(actions, unit.uid).map((a) => [a.from, a.to ?? duration, ...(isLink(a.kind) ? [1] : [])]),
                type: String(unit.type), kinds: alertsOf(actions, unit.uid).map((a) => a.kind),
            };
        }),
        events: actions.filter((a) => AREAS.includes(a.action) && a.label && !(a.lat === 0 && a.lon === 0)).map((a) => ({ t: a.t, label: String(a.label) })),
        messages: actions.filter((a) => a.action === 'message').map((a) => ({ t: a.t, from: typeof a.from === 'string' ? a.from : '', text: String(a.text || '') })),
        scenes: scenes.map((s) => ({ ...s, focus: s.focus.map((f) => names.get(f) ?? f) })).sort((a, b) => a.t - b.t),
    };
}

/** Where things start, in metres east and north of the middle */
export type PreviewItem = { item: number; thing: string; kind: string; label: string; east: number; north: number; radius: number; /** Of a unit */ type: string; side: string; /** The picture chosen for it */ icon: string };

export function previewOf(actions: Action[], origin: number[]): PreviewItem[] {
    const M = 111320, wrap = (lon: number) => ((lon + 180) % 360 + 360) % 360 - 180;
    return actions.flatMap((a, item) => {
        const { lat = 0, lon = 0 } = a;
        if (a.action !== 'spawn' && !AREAS.includes(a.action) || lat === 0 && lon === 0) return [];
        return [{
            item,
            // The same for markers that are one thing at different times, like a downed line that starts arcing
            thing: `${a.action} ${a.id ?? a.uid ?? String(item)}`,
            kind: a.action === 'spawn' ? 'unit' : a.action === 'fault' ? 'incident' : a.action,
            label: String(a.callsign || a.label || ''),
            east: Math.round(wrap(lon - origin[1]) * M * Math.cos(origin[0] * Math.PI / 180)),
            north: Math.round((lat - origin[0]) * M),
            radius: Math.round(a.endRadius || a.startRadius || 0),
            type: a.action === 'spawn' ? String(a.type) : '', side: a.action === 'spawn' ? a.affiliation ?? 'friend' : '', icon: a.icon ?? '',
        }];
    });
}
