import { reactive } from 'vue';
import type { PluginAPI } from '@tak-ps/cloudtak';
import { call } from './host.ts';
import { SimtakLayers } from './layers.ts';

export type Scenario = { id: string; title: string; group: string; about: string; duration: number; units: number };
export type PreviewItem = { kind: string; label: string; east: number; north: number; radius: number };
export type Timeline = {
    lanes: Array<{ label: string; from: number; orders: number[]; circling: number[][] }>;
    events: Array<{ t: number; label: string }>;
    messages: Array<{ t: number; from: string; text: string }>;
};
export type Unit = {
    uid: string; callsign: string; type: string; label: string; affiliation: string; color: string; glyph: string; sidc: string;
    lat: number; lon: number; alt: number; moving: boolean; course: number; speed: number;
};
export type Hazard = { id: string; kind: string; label: string; lat: number; lon: number; color: string; ring: number[][] };
export type Line = { id: string; label: string; color: string; from: number[]; to: number[] };
export type Exercise = {
    id: string; scenario: string; title: string; status: string; error: string;
    lat: number; lon: number; turn: number; elapsed: number; duration: number; messages: number;
    units: Unit[]; hazards: Hazard[]; lines: Line[];
    comms: Array<{ from: string; text: string; kind: string; t: number }>;
};
type Detail = { preview: PreviewItem[]; timeline: Timeline };
type Answer = { exercise: Exercise | null };

const POLL_MS = 1000;

export const state = reactive({
    version: '',
    scenarios: [] as Scenario[],
    picked: '',
    preview: [] as PreviewItem[],
    /** What happens when, for the scenario named in timelineOf */
    timeline: null as Timeline | null,
    timelineOf: '',
    /** The bottom timeline is showing */
    timelineOpen: true,
    /** The wizard: 1 scenario, 2 place, 3 turn */
    step: 1,
    place: null as { lat: number; lon: number } | null,
    turn: 0,
    placing: false,
    busy: false,
    error: '',
    exercise: null as Exercise | null,
});

let api: PluginAPI | undefined;
let layers: SimtakLayers | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let stopPlacing: (() => void) | undefined;
// An answer to an older question must not undo a newer button press.
let turnstile = 0;

const text = (err: unknown) => err instanceof Error ? err.message : String(err);

export function attach(host: PluginAPI): void {
    api = host;
    void poll();
}

export function detach(): void {
    clearTimeout(timer);
    cancelPlacing();
    turnstile++;
    try { layers?.remove(); } catch { /* map gone */ }
    layers = undefined;
    api = undefined;
    state.exercise = null;
}

function draw(): void {
    if (!api) return;
    try {
        layers ??= new SimtakLayers(api.map);
        if (state.exercise) layers.exercise(state.exercise);
        else if (state.place) layers.preview(state.preview, state.place, state.turn);
        else layers.clear();
    } catch { /* the map is loading or changing its basemap: drawn on the next go */ }
}

function show(exercise: Exercise | null): void {
    state.exercise = exercise;
    if (exercise && state.timelineOf !== exercise.scenario) void loadTimeline(exercise.scenario);
    draw();
    clearTimeout(timer);
    if (exercise && exercise.status !== 'failed') timer = setTimeout(() => { void poll(); }, POLL_MS);
}

/** After a page reload the exercise is there but its timeline is not */
async function loadTimeline(id: string): Promise<void> {
    state.timelineOf = id;
    state.timeline = null;
    try {
        const { timeline } = await call<Detail>(`scenarios/${encodeURIComponent(id)}`);
        if (state.timelineOf === id) state.timeline = timeline;
    } catch {
        if (state.timelineOf === id) state.timelineOf = '';     // tried again at the next report
    }
}

async function poll(): Promise<void> {
    const mine = turnstile;
    const had = state.exercise;
    try {
        const { exercise } = await call<Answer>('exercise');
        if (mine !== turnstile || !api) return;
        if (had && !exercise) state.error = 'The exercise is no longer running on the server.';
        else if (had) state.error = '';
        show(exercise);
    } catch (err) {
        if (mine !== turnstile || !api) return;
        if (had) {
            state.error = `Lost touch with the server, trying again: ${text(err)}`;
            timer = setTimeout(() => { void poll(); }, 5 * POLL_MS);
        }
    }
}

export async function loadScenarios(): Promise<void> {
    if (state.scenarios.length) return;
    try {
        const list = await call<{ version: string; items: Scenario[] }>('scenarios');
        state.version = list.version;
        state.scenarios = list.items;
    } catch (err) {
        state.error = text(err);
    }
}

export async function pick(id: string): Promise<void> {
    state.picked = id;
    state.preview = [];
    state.error = '';
    draw();
    if (!id) return;
    try {
        const { preview, timeline } = await call<Detail>(`scenarios/${encodeURIComponent(id)}`);
        if (state.picked !== id) return;
        state.preview = preview;
        state.timeline = timeline;
        state.timelineOf = id;
        draw();
    } catch (err) {
        state.error = text(err);
    }
}

export function setTurn(turn: number): void {
    state.turn = turn;
    draw();
}

/** The next click on the map is the middle of the scenario. */
export function startPlacing(): void {
    if (!api || state.placing) return;
    const map = api.map;
    const box = map.getCanvasContainer();
    let down = { x: 0, y: 0 };
    const press = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
    const click = (e: MouseEvent) => {
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;     // dragging the map
        e.stopImmediatePropagation();       // this click is for SimTAK, not for what is under it
        const edge = box.getBoundingClientRect();
        const at = map.unproject([e.clientX - edge.left, e.clientY - edge.top]).wrap();
        state.place = { lat: at.lat, lon: at.lng };
        cancelPlacing();
        draw();
    };
    box.addEventListener('pointerdown', press, true);
    box.addEventListener('click', click, true);
    box.style.cursor = 'crosshair';
    state.placing = true;
    stopPlacing = () => {
        box.removeEventListener('pointerdown', press, true);
        box.removeEventListener('click', click, true);
        box.style.cursor = '';
    };
}

export function cancelPlacing(): void {
    stopPlacing?.();
    stopPlacing = undefined;
    state.placing = false;
}

export function goTo(step: number): void {
    cancelPlacing();
    state.step = step;
    if (step === 2 && !state.place) startPlacing();
}

/** Forget the choices made so far */
export function reset(): void {
    cancelPlacing();
    state.place = null;
    state.turn = 0;
    state.step = 1;
    void pick('');
}

/** Show the whole scenario on the map. */
export function zoomTo(): void {
    if (!api) return;
    try {
        layers ??= new SimtakLayers(api.map);
        layers.zoom(state.exercise, state.preview, state.place, state.turn);
    } catch { /* map not ready */ }
}

async function act(path: string, method: string, body?: unknown): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    state.error = '';
    turnstile++;
    clearTimeout(timer);
    try {
        const { exercise } = await call<Answer>(path, method, body);
        show(exercise);
    } catch (err) {
        state.error = text(err);
        if (state.exercise) timer = setTimeout(() => { void poll(); }, POLL_MS);
    } finally {
        state.busy = false;
    }
}

export async function play(): Promise<void> {
    if (!state.place || !state.picked) return;
    cancelPlacing();
    await act('exercise', 'POST', { scenario: state.picked, lat: state.place.lat, lon: state.place.lon, turn: state.turn });
}
export const pause = () => act('exercise/pause', 'POST');
export const resume = () => act('exercise/resume', 'POST');
export async function stop(): Promise<void> {
    await act('exercise', 'DELETE');
    // Ready to play again in the same place, unless the page was reloaded in between
    if (!state.exercise) state.step = state.picked && state.place ? 3 : 1;
}

export function clock(ms: number): string {
    const s = Math.floor(ms / 1000);
    return `+${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
