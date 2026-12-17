/**
 * Orders typed while it plays, like "turn left 270, climb 1500" or "lost link, hold".
 * Headings in degrees, heights in feet, speeds in metres a second.
 */
export type Order =
    | { kind: 'fly'; heading?: number; by?: number; turn?: 'left' | 'right'; speed?: number; alt?: number }
    | { kind: 'link'; behavior: 'home' | 'hold' | 'silent' }
    | { kind: 'restore' };

export const EXAMPLES = 'heading 270 · turn left 30 degrees · turn right 090 · climb 1500 · speed 120 mph · lost link · restore';

const SPEED: Record<string, number> = { mph: 0.44704, kn: 0.514444, kt: 0.514444, kts: 0.514444, knot: 0.514444, knots: 0.514444, 'km/h': 1 / 3.6, kph: 1 / 3.6 };

/** The order, or what was not understood */
export function parseOrder(typed: string): Order | { error: string } {
    const text = typed.toLowerCase().replace(/[°º]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return { error: `Type an order, like: ${EXAMPLES}` };
    if (/^(restore( link| contact)?|link (is )?(back|restored)|back in contact|contact restored)$/.test(text)) return { kind: 'restore' };
    if (/\b(lost|lose|loses) (link|contact)\b|^go(es)? silent$|^(fly|return|go) home$|^rtb$/.test(text)) {
        if (/hold/.test(text)) return { kind: 'link', behavior: 'hold' };
        if (/silent|contact/.test(text)) return { kind: 'link', behavior: 'silent' };
        return { kind: 'link', behavior: 'home' };
    }
    const order: Extract<Order, { kind: 'fly' }> = { kind: 'fly' };
    // "heading 270 at 120 mph" is two orders in one
    const parts = text.replace(/ at (?=[\d.]+ ?(mph|knots?|kts?|kn|km\/h|kph)\b)/g, ', ').split(/,(?!\d{3}(?!\d))|;| and | then /).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
        let m: RegExpMatchArray | null;
        if ((m = /^(?:turn )?(left|right) (?:by )?(\d{1,3}) degrees$/.exec(part)) ?? (m = /^(?:turn )?(left|right) by (\d{1,3})(?: degrees)?$/.exec(part))) {
            const by = Number(m[2]);
            if (by < 1 || by > 359) return { error: `Turn by 1 to 359 degrees, not ${m[2]}.` };
            Object.assign(order, { by, turn: m[1] as 'left' | 'right', heading: undefined });
        } else if ((m = /^(?:(?:turn|fly) )?(?:(left|right) )?(?:(?:to|onto) )?(?:(?:fly )?(?:heading|hdg) )?(\d{1,3})(?: degrees)?$/.exec(part))) {
            const heading = Number(m[2]);
            if (heading > 360) return { error: `A heading is 0 to 360, not ${m[2]}.` };
            Object.assign(order, { heading: heading % 360, by: undefined, ...(m[1] ? { turn: m[1] } : {}) });
        } else if ((m = /^(?:climb|descend|altitude|alt|maintain|go)(?: and maintain)?(?: to)? ([\d,]+)(?: ?(?:ft|feet))?$/.exec(part))) {
            const alt = Number(m[1].replace(/,/g, ''));
            if (!(alt >= 0 && alt <= 60000)) return { error: 'A height is 0 to 60,000 ft.' };
            order.alt = alt;
        } else if ((m = /^(?:speed |at )?([\d.]+) ?(mph|knots?|kts?|kn|km\/h|kph)$/.exec(part)) ?? (m = /^speed ([\d.]+)$/.exec(part))) {
            const speed = Number(m[1]) * SPEED[m[2] ?? 'mph'];
            if (!(speed >= 0.5 && speed <= 700)) return { error: 'That speed is out of range.' };
            order.speed = Math.round(speed * 100) / 100;
        } else {
            return { error: `"${part}" is not an order I know. Try: ${EXAMPLES}` };
        }
    }
    for (const k of ['heading', 'by'] as const) if (order[k] === undefined) delete order[k];
    return order;
}
