/**
 * Sit Rep for CloudTAK - the current area and report. Kept outside the panel so
 * a report is still there when the panel is closed and opened again.
 */
import { reactive } from 'vue';
import type { Polygon, MultiPolygon } from 'geojson';
import { std } from './host.ts';

export type Area = Polygon | MultiPolygon;
export type AreaMatch = { id: string; name: string; state: string; kind: 'county' | 'city' };
export type Place = { kind: string; name: string; detail: string; lat: number; lon: number; inside: boolean };
export type Shape = { kind: string; name: string; detail: string; closed: boolean; coords: [number, number][] };
export type Section = {
    id: string;
    title: string;
    status: 'ok' | 'none' | 'error';
    note: string;
    source: string;
    lines: { label: string; value: string }[];
    places: Place[];
    shapes: Shape[];
};
export type Report = {
    generated: string;
    area: { sqmi: number; center: { lat: number; lon: number }; counties: string[]; states: string[] };
    sections: Section[];
};

export const state = reactive<{
    name: string;
    area: Area | null;
    report: Report | null;
    loading: boolean;
    error: string;
    /** Sections whose places are on the map */
    shown: string[];
    drawing: boolean;
}>({ name: '', area: null, report: null, loading: false, error: '', shown: [], drawing: false });

let asked = 0;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export async function search(text: string): Promise<AreaMatch[]> {
    const res = await std(`/api/area-report/search?q=${encodeURIComponent(text)}`) as { items: AreaMatch[] };
    return res.items;
}

/** Build the report for an area. A newer request always wins over an older one. */
export async function report(name: string, area: Area): Promise<void> {
    const mine = ++asked;
    const same = state.area === area;
    Object.assign(state, { name, area, loading: true, error: '' });
    if (!same) Object.assign(state, { report: null, shown: [] });
    try {
        const res = await std('/api/area-report', {
            method: 'POST',
            body: { area: { type: area.type, coordinates: area.coordinates } },
            timeout: 90_000,
        }) as Report;
        if (mine === asked) state.report = res;
    } catch (err) {
        if (mine === asked) state.error = message(err);
    } finally {
        if (mine === asked) state.loading = false;
    }
}

export async function reportMatch(match: AreaMatch): Promise<void> {
    const mine = ++asked;
    Object.assign(state, { name: matchName(match), area: null, report: null, shown: [], loading: true, error: '' });
    try {
        const area = await std(`/api/area-report/area/${match.id}`) as Area;
        if (mine === asked) await report(state.name, area);
    } catch (err) {
        if (mine === asked) Object.assign(state, { loading: false, error: message(err) });
    }
}

export function matchName(m: AreaMatch): string {
    return `${m.name}, ${m.state}`;
}

export function clear(): void {
    asked++;
    Object.assign(state, { name: '', area: null, report: null, loading: false, error: '', shown: [] });
}

export function reportText(): string {
    const r = state.report;
    if (!r) return '';
    const out = [`SITUATION REPORT: ${state.name}`, `Made ${new Date(r.generated).toLocaleString()}`, ''];
    for (const s of r.sections) {
        out.push(s.title.toUpperCase());
        for (const l of s.lines) out.push(`${l.label}: ${l.value}`);
        if (s.note) out.push(s.lines.length ? `(${s.note})` : s.note);
        out.push(`Source: ${s.source}`, '');
    }
    if (r.sections.some((s) => s.source.includes('TAKWERX'))) out.push('Data: Sit Rep catalogs (TAKWERX), and each section\'s source above.');
    return out.join('\n');
}
