/**
 * What happens when in a scenario, and the changes a trainer makes to its units. Also
 * used by scripts/build.mjs, so it only uses TypeScript that Node itself can leave out.
 */
export type Types = Record<string, { label: string; air: boolean; /** Normal speed in metres a second */ speed: number }>;
export type Action = {
    t: number; action: string; uid?: string; callsign?: string; type?: string; alt?: number; mode?: string;
    lat?: number; lon?: number; label?: string; from?: string; text?: string; params?: Record<string, unknown>;
};
export type Timeline = {
    lanes: Array<{ label: string; from: number; air: boolean; heights: number[][]; orders: number[]; circling: number[][] }>;
    events: Array<{ t: number; label: string }>;
    messages: Array<{ t: number; from: string; text: string }>;
};
/** A unit that can be changed. `heights` are its [time, feet]: at the start, then every order to climb or descend */
export type UnitPlan = { item: number; callsign: string; type: string; heights: number[][] };
/** Changes to the unit at this place in the list. `heights` in feet, one for each in its UnitPlan. Anything else on the map only gets another name: the rest is ignored */
export type Edit = { item: number; callsign: string; type: string; heights: number[] };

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
    }] : []));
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
            if (a.from) a.from = rename(a.from);
            if (a.text) a.text = rename(a.text);
        }
    }
    for (const [item, label] of labels) out[item].label = label;
    return out;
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

/** When units appear and get orders, how high they are, and when messages go out */
export function timelineOf(actions: Action[], types: Types, climb: number): Timeline {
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
            };
        }),
        events: actions.filter((a) => AREAS.includes(a.action) && a.label && !(a.lat === 0 && a.lon === 0)).map((a) => ({ t: a.t, label: String(a.label) })),
        messages: actions.filter((a) => a.action === 'message').map((a) => ({ t: a.t, from: String(a.from || ''), text: String(a.text || '') })),
    };
}
