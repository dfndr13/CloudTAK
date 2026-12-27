import type { Scene, Timeline } from './store.ts';

/** One line of the trainer sheet */
export type Row = { t: number; who: string; what: string; said: boolean };
/** A scene with all that happens in it. Without scenes there is one part, with no scene */
export type Part = { scene: Scene | null; number: number; from: number; to: number; rows: Row[] };

/** What is there this early is there from the start */
export const START = 5000;

/** Everything in a scenario, scene by scene and in time order. `named` gives the words for a planned alert */
export function partsOf(timeline: Timeline, duration: number, named: (kind: string, type: string) => string): Part[] {
    // What appears at the same time is one line. A marker that was there already has moved or changed
    const shown = new Map<string, Row & { all: Set<string> }>(), known = new Set<string>();
    for (const { t, label } of [...timeline.lanes.map((l) => ({ t: l.from, label: l.label })), ...timeline.events].sort((a, b) => a.t - b.t)) {
        const what = known.has(label) ? 'Moves or changes on the map' : 'Appears on the map', key = `${String(t)} ${what}`;
        known.add(label);
        if (t <= START) continue;
        const row = shown.get(key) ?? { t, who: '', what, said: false, all: new Set<string>() };
        row.all.add(label);
        shown.set(key, row);
    }
    const rows: Row[] = [
        ...[...shown.values()].map(({ all, ...row }) => ({ ...row, who: [...all].join(', ') })),
        ...timeline.lanes.flatMap((l) => l.alerts.map(([t], i) => ({ t, who: l.label, what: named(l.kinds[i], l.type), said: false }))),
        ...timeline.messages.map((m) => ({ t: m.t, who: m.from, what: m.text, said: true })),
    ].sort((a, b) => a.t - b.t);
    const { scenes } = timeline;
    const parts = scenes.map((scene, i): Part => ({ scene, number: i + 1, from: scene.t, to: scenes[i + 1]?.t ?? duration, rows: [] }));
    // What happens before the first scene still has to be on the sheet
    if (!parts.length || parts[0].from > 0) parts.unshift({ scene: null, number: 0, from: 0, to: parts[0]?.from ?? duration, rows: [] });
    for (const row of rows) (parts.findLast((p) => p.from <= row.t) ?? parts[0]).rows.push(row);
    return parts.filter((p) => p.scene || p.rows.length);
}
