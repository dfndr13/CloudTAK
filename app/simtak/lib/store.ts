import type { Order } from './orders.ts';
import { reactive } from 'vue';
import type { PluginAPI } from '@tak-ps/cloudtak';
import type { Map as MLMap } from 'maplibre-gl';
import type { Own } from './build.ts';
import { call } from './host.ts';
import { MIDDLE, onMap, SimtakLayers, toScenario } from './layers.ts';
import type { Place } from './layers.ts';

export type Scenario = { id: string; title: string; group: string; about: string; duration: number; units: number; scenes: number; /** The real place it is about */ place?: Place & { name: string } };
export type Spot = { name: string; what: string; metres: number; lat: number; lon: number };
export type PreviewItem = { item: number; thing: string; kind: string; label: string; east: number; north: number; radius: number; type: string; side: string; /** The picture chosen for it */ icon: string };
/** A part of the story, until the next one. `focus`: units by name and other things by id; empty is everything */
export type Scene = { t: number; title: string; note: string; focus: string[] };
export type Timeline = {
    lanes: Array<{ label: string; from: number; air: boolean; heights: number[][]; orders: number[]; circling: number[][]; alerts: number[][]; type: string; kinds: string[] }>;
    events: Array<{ t: number; label: string }>;
    messages: Array<{ t: number; from: string; text: string }>;
    scenes: Scene[];
};
export type Sheet = { title: string; about: string; duration: number; timeline: Timeline };
export type Unit = {
    uid: string; callsign: string; type: string; label: string; affiliation: string; color: string; glyph: string; sidc: string; icon: string;
    lat: number; lon: number; air: boolean; alt: number; altTarget: number | null; moving: boolean; course: number; speed: number; alert: string;
    /** Lost link or contact: what it was told to do (home, hold, silent), and what it does now */
    link: { behavior: string; phase: string; drone: boolean } | null;
    /** The heading it was told to fly */
    heading: number | null;
};
/** An emergency button pressed at `from` and let go at `to`, or never */
export type PlannedAlert = { kind: string; from: number; to: number | null };
export const ALERTS: Record<string, string> = { 911: '911 alert', bell: 'Ring the bell', contact: 'In contact' };
export const isDrone = (type: string) => type.startsWith('uas_');
/** What a unit can do when it loses link: a drone flies home on its own, anything else can only go quiet */
export function linkKinds(type: string): Record<string, string> {
    return isDrone(type)
        ? { 'link-home': 'Lost link, flies home', 'link-hold': 'Lost link, holds 1 min, then home', 'link-silent': 'Lost link, goes silent' }
        : { 'link-silent': 'Lost contact' };
}
/** The name of a planned alert or lost link */
export const plannedName = (kind: string, type: string) => ALERTS[kind] ?? linkKinds(type)[kind] ?? (kind.startsWith('link-') ? 'Lost link' : kind);
/** A lost link while it plays, in words */
export function linkText(u: Unit): string {
    if (!u.link) return '';
    if (!u.link.drone) return 'Lost contact';
    return u.link.phase === 'hold' ? 'Lost link, holding' : u.link.phase === 'home' ? 'Lost link, flying home' : u.link.phase === 'arrived' ? 'Lost link, home' : 'Lost link, silent';
}
export type Limits = { distance: number; height: number };
export type Conflict = { a: string; b: string; names: string[]; from: number; to: number; now: boolean; distance: number; height: number; closest: number };
export type Hazard = { id: string; kind: string; label: string; lat: number; lon: number; color: string; icon: string; ring: number[][] };
export type Line = { id: string; label: string; color: string; from: number[]; to: number[] };
export type Exercise = {
    /** The channel it is sent to, or nothing in a dry run */
    live: { channel: string; sent: number; error: string } | null;
    id: string; scenario: string; title: string; status: string; error: string;
    lat: number; lon: number; turn: number; elapsed: number; duration: number; messages: number;
    /** Where a jump is going while it runs */
    jumping: number | null;
    /** Starts again when it ends, how many times it has started, and milliseconds until it does */
    loop: boolean; round: number; startsIn: number | null;
    units: Unit[]; hazards: Hazard[]; lines: Line[]; limits: Limits; conflicts: Conflict[]; speed: number;
    alerts: Array<{ unit: string; name: string; kind: string; from: number; to: number; now: boolean }>;
    comms: Array<{ from: string; text: string; kind: string; t: number }>;
};
/** A unit that can be changed: [time, feet] at the start, then at every order to climb or descend */
export type UnitPlan = { item: number; callsign: string; type: string; heights: number[][]; alerts: PlannedAlert[]; icon: string };
export type Edit = { item: number; callsign: string; type: string; heights: number[]; alerts?: PlannedAlert[]; /** Empty is the usual one */ icon?: string };
export type UnitType = { id: string; label: string; air: boolean; fixed: boolean; speed: number; alt: number; icon: string; sidc: string; color: string };
export type Icon = { id: string; label: string; path: string; whole: boolean };
export type Detail = { origin: number[]; duration: number; preview: PreviewItem[]; timeline: Timeline; units: UnitPlan[] };
type Answer = { exercise: Exercise | null };

const POLL_MS = 1000;

export const state = reactive({
    version: '',
    /** Where the jump asked for here is going, until it is there */
    jumpTo: null as number | null,
    scenarios: [] as Scenario[],
    picked: '',
    /** The picked one, if someone made it themselves */
    own: null as Own | null,
    preview: [] as PreviewItem[],
    types: [] as UnitType[],
    icons: [] as Icon[],
    /** The picture of what is not a unit, by its kind */
    marks: {} as Record<string, string>,
    /** The units of the picked scenario as written, and what was changed */
    units: [] as UnitPlan[],
    edits: {} as Record<number, Edit>,
    /** What happens when, for the exercise with the id in timelineOf */
    timeline: null as Timeline | null,
    timelineOf: '',
    /** The trainer sheet that is open */
    sheet: null as Sheet | null,
    /** The map goes to each scene */
    follow: true,
    /** The bottom timeline is showing */
    timelineOpen: true,
    /** Things moved from where the scenario has them, by item, in metres before turning */
    /** Where the scenario was before it was moved as a whole */
    placedAt: null as Place | null,
    moves: {} as Record<number, { east: number; north: number; alone?: boolean }>,
    /** Staging spots found for things, and which one each is at */
    staged: {} as Record<number, { spots: Spot[]; at: number }>,
    /** Everything the staging spots moved, also what went along */
    stagedMoves: [] as number[],
    finding: false,
    /** What could not be looked up */
    missing: '',
    /** Aircraft within both of these are too close, in feet */
    limits: { distance: 500, height: 100 } as Limits,
    /** The item being moved */
    moving: null as number | null,
    /** The wizard: 1 scenario, 2 place, 3 turn, 4 adjust */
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
let stopAdjusting: (() => void) | undefined;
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
    endAdjusting();
    letGo?.();
    letGo = undefined;
    unwatchMap?.();
    unwatchMap = undefined;
    turnstile++;
    try { layers?.remove(); } catch { /* map gone */ }
    layers = undefined;
    api = undefined;
    state.exercise = null;
}

/** The setup is only on the map while the panel is open; an exercise stays until it is stopped */
let panel = false;
let painter: ((layers: SimtakLayers) => void) | undefined;
let holder: ((map: MLMap, layers: () => SimtakLayers | undefined) => () => void) | undefined;
let letGo: (() => void) | undefined;

/** While a scenario is being made, the map is for that */
export function setPainter(paint?: typeof painter, hold?: typeof holder): void {
    letGo?.();
    letGo = undefined;
    painter = paint;
    holder = hold;
    if (paint) { cancelPlacing(); endAdjusting(); }
    if (hold && panel && api && !state.exercise) letGo = hold(api.map, () => layers);
    draw();
}
let frame = 0;
export function redraw(): void {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
}

function draw(): void {
    if (!api) return;
    try {
        layers ??= new SimtakLayers(api.map);
        // Until its time, where everything will start
        if (state.exercise?.status === 'waiting' && state.place) layers.preview(placedItems(), state.place, state.turn, null, false);
        else if (state.exercise) layers.exercise(state.exercise, tooClose());
        else if (painter) { if (panel) painter(layers); else layers.clear(); }
        else if (panel && state.place) layers.preview(placedItems(), state.place, state.turn, state.moving, state.step === 4);
        else layers.clear();
    } catch { /* the map is loading or changing its basemap: drawn on the next go */ }
}

function show(exercise: Exercise | null): void {
    state.exercise = exercise;
    if (exercise) state.limits = exercise.limits;
    // The pictures are in it, also when the panel was not opened yet
    if (exercise) void loadScenarios();
    if (exercise && state.timelineOf !== exercise.id) void loadTimeline(exercise.id);
    draw();
    if (exercise) followScene(); else shownScene = '';
    clearTimeout(timer);
    if (exercise && exercise.status !== 'failed') timer = setTimeout(() => { void poll(); }, exercise.speed > 1 ? POLL_MS / 2 : POLL_MS);
}

/** The scene at a time, or -1 before the first one */
export const sceneAt = (t: number) => (state.timeline?.scenes ?? []).findLastIndex((s) => s.t <= t);
/** Where the things of a scene are now. Those that are not there yet, or gone, are left out */
function sceneSpots(scene: Scene): Array<Place & { radius?: number }> {
    const ex = state.exercise;
    if (!ex) return [];
    // Some ground around a unit, or the map would be too close to see where it is
    const units = ex.units.map((u) => ({ id: u.callsign, at: [{ lat: u.lat, lon: u.lon, radius: 400 }] }));
    const others = ex.hazards.map((h) => ({ id: h.id.replace(/^(area|point)-/, ''), at: h.ring.length ? h.ring.map(([lat, lon]) => ({ lat, lon })) : [{ lat: h.lat, lon: h.lon, radius: 400 }] }));
    return [...units, ...others].filter((x) => !scene.focus.length || scene.focus.includes(x.id)).flatMap((x) => x.at);
}
/** The scene the map went to last, with its exercise */
let shownScene = '';
let unwatchMap: (() => void) | undefined;
/** The map goes to a scene when it starts, and again when what it is about leaves the picture */
function followScene(): void {
    const ex = state.exercise;
    if (!ex || ex.status === 'waiting' || !api || !state.follow || !state.timeline || state.timelineOf !== ex.id || state.jumpTo !== null || ex.jumping !== null) return;
    const now = sceneAt(ex.elapsed);
    if (now < 0) return;
    const scene = state.timeline.scenes[now], spots = sceneSpots(scene), key = `${ex.id} ${String(now)}`;
    if (!spots.length) return;      // its units are still on their way: tried again at the next report
    try {
        layers ??= new SimtakLayers(api.map);
        if (!unwatchMap) {
            const map = api.map;
            // Only a person's own hand on the map has an original event
            const taken = (e: { originalEvent?: unknown }) => { if (e.originalEvent && state.exercise && state.timeline?.scenes.length) state.follow = false; };
            map.on('dragstart', taken);
            map.on('zoomstart', taken);
            unwatchMap = () => { map.off('dragstart', taken); map.off('zoomstart', taken); };
        }
        if (shownScene === key && (!scene.focus.length || layers.inView(spots))) return;
        layers.fit(spots, true);
        shownScene = key;
    } catch { /* map not ready */ }
}
export function follow(on: boolean): void {
    state.follow = on;
    shownScene = '';
    followScene();
}

/** After a page reload the exercise is there but its timeline is not */
async function loadTimeline(id: string): Promise<void> {
    state.timelineOf = id;
    state.timeline = null;
    try {
        const { timeline } = await call<{ timeline: Timeline | null }>('timeline');
        if (state.timelineOf !== id) return;
        state.timeline = timeline;
        if (!timeline) state.timelineOf = '';
        else followScene();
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

let listing = false;
export async function loadScenarios(): Promise<void> {
    if (state.scenarios.length || listing) return;
    listing = true;
    try {
        const list = await call<{ version: string; types: UnitType[]; icons: Icon[]; marks: Record<string, string>; items: Scenario[] }>('scenarios');
        state.types = list.types;
        state.icons = list.icons;
        state.marks = list.marks;
        state.version = list.version;
        state.scenarios = list.items;
    } catch (err) {
        state.error = text(err);
    } finally { listing = false; }
}

export async function pick(id: string): Promise<void> {
    if (id !== state.picked) { forgetMoves(); state.edits = {}; }
    state.picked = id;
    state.own = null;
    state.preview = [];
    state.units = [];
    state.error = '';
    draw();
    if (!id) return;
    try {
        const { preview, units } = await call<Detail>(`scenarios/${encodeURIComponent(id)}`);
        if (state.picked !== id) return;
        state.preview = preview;
        state.units = units;
        draw();
    } catch (err) {
        state.error = text(err);
    }
}

/** One someone made: it goes where they made it, until it is put somewhere else */
export async function pickOwn(id: string, own: Own): Promise<void> {
    cancelPlacing();
    forgetMoves();
    Object.assign(state, { edits: {}, picked: `own ${id}`, own, preview: [], units: [], place: null, turn: 0, error: '' });
    draw();
    try {
        const { origin, preview, units } = await call<Detail>('own/check', 'POST', { own });
        if (state.own !== null && state.picked === `own ${id}`) {
            state.place = state.placedAt = { lat: origin[0], lon: origin[1] };
            state.preview = preview;
            state.units = units;
            draw();
            zoomTo();
        }
    } catch (err) {
        state.error = text(err);
    }
}
const choice = () => (state.own ? { own: state.own } : { scenario: state.picked });
/** The picked scenario with everything that was changed */
export const copyChoice = () => ({ ...choice(), lat: state.place?.lat, lon: state.place?.lon, turn: state.turn, moves: asMoves(), edits: Object.values(state.edits) });

export function setTurn(turn: number): void {
    if (!state.place) return;
    // Units that were put somewhere stay there
    holdUnits({ place: state.place, turn: state.turn, moves: state.moves }, { place: state.place, turn }, (item) => Boolean(state.moves[item]));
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
        state.place = state.placedAt = { lat: at.lat, lon: at.lng };
        forgetMoves();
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

/** Put it in the real place it is about */
export function placeAt({ lat, lon }: Place): void {
    cancelPlacing();
    state.place = state.placedAt = { lat, lon };
    state.turn = 0;
    forgetMoves();
    draw();
    zoomTo();
}

export function cancelPlacing(): void {
    stopPlacing?.();
    stopPlacing = undefined;
    state.placing = false;
}

export function goTo(step: number): void {
    cancelPlacing();
    endAdjusting();
    state.step = step;
    if (step === 4) startAdjusting();
    if (step === 2 && !state.place) startPlacing();
    draw();        // the middle can only be moved in step 4
}

/** Forget the choices made so far */
export function reset(): void {
    cancelPlacing();
    endAdjusting();
    state.place = null;
    state.turn = 0;
    state.step = 1;
    void pick('');
}

/** The plan on paper: of what is playing, or of the picked scenario with what was changed */
export async function openSheet(): Promise<void> {
    state.error = '';
    const ex = state.exercise;
    if (ex) {
        if (state.timeline && state.timelineOf === ex.id) state.sheet = { title: ex.title, about: state.scenarios.find((s) => s.id === ex.scenario)?.about ?? '', duration: ex.duration, timeline: state.timeline };
        return;
    }
    const { picked } = state, ready = state.scenarios.find((s) => s.id === picked);
    const title = state.own?.title ?? ready?.title ?? '';
    try {
        // Changed names, types and alerts are in a copy, as when it is played
        const own = state.place && Object.keys(state.edits).length ? (await call<{ own: Own }>('own/copy', 'POST', copyChoice())).own : state.own;
        const { duration, timeline } = own ? await call<Detail>('own/check', 'POST', { own }) : await call<Detail>(`scenarios/${encodeURIComponent(picked)}`);
        if (state.picked === picked && !state.exercise) state.sheet = { title, about: ready?.about ?? '', duration, timeline };
    } catch (err) {
        state.error = text(err);
    }
}
export function closeSheet(): void { state.sheet = null; }

/** Everything in the scenario, where it has been moved to */
export function placedItems(): PreviewItem[] {
    return state.preview.map((i) => ({ ...i, label: state.edits[i.item]?.callsign ?? i.label, type: state.edits[i.item]?.type || i.type, icon: state.edits[i.item]?.icon ?? i.icon, east: i.east + (state.moves[i.item]?.east ?? 0), north: i.north + (state.moves[i.item]?.north ?? 0) }));
}

/** The furthest a thing may be from where the scenario has it, in metres; the server has the same limit */
const FAR = 190000;

const near = (a: PreviewItem, b: PreviewItem, metres: number) => Math.hypot(a.east - b.east, a.north - b.north) <= metres;

/** Everything moves by itself, but markers that are one thing at different times stay together */
function same(item: number): number[] {
    const thing = state.preview.find((i) => i.item === item)?.thing;
    return state.preview.filter((i) => i.thing === thing).map((i) => i.item);
}

/** What else is in this spot and so hidden under it, or over it */
export function underneath(item: number): string[] {
    const all = placedItems(), me = all.find((i) => i.item === item);
    return me ? all.filter((i) => i.thing !== me.thing && near(i, me, 30)).map((i) => i.label || i.kind) : [];
}

/** Water put on a river takes along what is in it, except what was moved by hand */
function inWater(item: number): number[] {
    const all = placedItems(), water = all.find((i) => i.item === item);
    if (!water) return [item];
    const inIt = all.filter((i) => ['incident', 'fire'].includes(i.kind) && near(i, water, water.radius) && (!state.moves[i.item] || state.stagedMoves.includes(i.item)));
    return [...new Set([item, ...inIt.flatMap((i) => same(i.item))])];
}

/** Units are in real places: they stay there when the scenario goes somewhere else under them */
function holdUnits(from: { place: Place; turn: number; moves: typeof state.moves }, to: { place: Place; turn: number }, which: (item: number) => boolean): void {
    const next = { ...from.moves };
    const held: number[] = [];
    for (const i of state.preview) {
        if (i.kind !== 'unit' || !which(i.item)) continue;
        const m = from.moves[i.item];
        const at = onMap({ ...i, east: i.east + (m?.east ?? 0), north: i.north + (m?.north ?? 0) }, from.place, from.turn);
        const local = toScenario(at, to.place, to.turn);
        // On the ground it goes to work in the new place; in the air it keeps circling where it is
        const ground = !state.units.find((u) => u.item === i.item)?.heights[0][1];
        next[i.item] = { east: local.east - i.east, north: local.north - i.north, ...(ground || m?.alone ? { alone: true } : {}) };
        if (!m) held.push(i.item);
    }
    if (Object.values(next).some((m) => Math.hypot(m.east, m.north) > FAR)) {
        state.error = 'That is too far from the units. Go back to Place to use the scenario there.';
        return;
    }
    state.error = '';
    state.place = to.place;
    state.turn = to.turn;
    state.moves = next;
    // Nobody placed these yet, so staging spots can still be found for them
    state.stagedMoves = [...new Set([...state.stagedMoves, ...held])];
    // Water that was put on a river is not on it any more
    const isUnit = (item: number) => state.preview.some((i) => i.item === item && i.kind === 'unit');
    state.staged = Object.fromEntries(Object.entries(state.staged).filter(([k]) => isUnit(Number(k))));
}

function startAdjusting(): void {
    if (!api || stopAdjusting) return;
    const map = api.map;
    const box = map.getCanvasContainer();
    type Drag = { item: number; from: typeof state.moves; place: Place | null; grab: Place; x: number; y: number; far: boolean };
    let drag: Drag | undefined;
    let pressed = { x: 0, y: 0 };
    let swallow = false;        // the click that ends a press on something of ours
    let frame = 0;

    const local = (e: MouseEvent) => {
        const edge = box.getBoundingClientRect();
        const at = map.unproject([e.clientX - edge.left, e.clientY - edge.top]).wrap();
        return { lat: at.lat, lon: at.lng };
    };
    /** Moves one thing, or the scenario, as far as from one place to another */
    const shift = (item: number, moves: typeof state.moves, place: Place | null, from: Place, to: Place) => {
        if (!place) return;
        if (item === MIDDLE) {
            holdUnits({ place, moves, turn: state.turn }, { place: { lat: place.lat + to.lat - from.lat, lon: place.lon + to.lon - from.lon }, turn: state.turn }, () => true);
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(draw);
            return;
        }
        const a = toScenario(from, place, state.turn), b = toScenario(to, place, state.turn);
        const group = same(item);
        const next = { ...moves };
        for (const i of group) next[i] = { ...moves[i], east: (moves[i]?.east ?? 0) + b.east - a.east, north: (moves[i]?.north ?? 0) + b.north - a.north };
        state.moves = next;
        // Moved by hand now
        for (const i of group) if (state.staged[i]) state.staged = Object.fromEntries(Object.entries(state.staged).filter(([k]) => Number(k) !== i));
        if (state.stagedMoves.some((i) => group.includes(i))) state.stagedMoves = state.stagedMoves.filter((i) => !group.includes(i));
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(draw);
    };
    const down = (e: PointerEvent) => {
        swallow = false;
        pressed = { x: e.clientX, y: e.clientY };
        if (!e.isPrimary) { drag = undefined; return; }         // a second finger: zooming the map
        if (e.button !== 0) return;
        const edge = box.getBoundingClientRect();
        const item = layers?.itemAt(e.clientX - edge.left, e.clientY - edge.top, e.pointerType === 'mouse' ? 4 : 14);
        if (item === undefined) return;
        drag = { item, from: state.moves, place: state.place, grab: local(e), x: e.clientX, y: e.clientY, far: false };
    };
    const move = (e: PointerEvent) => {
        if (!drag || !e.isPrimary) return;
        if (!drag.far && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) <= 6) return;
        drag.far = true;
        state.moving = drag.item;
        shift(drag.item, drag.from, drag.place, drag.grab, local(e));
    };
    const up = (e: PointerEvent) => {
        if (!drag || !e.isPrimary) return;
        // Something else is waiting for its place, and this is it: the click puts it there
        if (!drag.far && state.moving !== null && state.moving !== drag.item) { drag = undefined; return; }
        // Only clicked: it waits for a click where it should go
        state.moving = drag.far || state.moving === drag.item ? null : drag.item;
        drag = undefined;
        swallow = true;
        draw();
    };
    const lost = () => { drag = undefined; };
    // The map must not move along with what is being dragged
    const hold = (e: Event) => { if (drag) e.stopImmediatePropagation(); };
    const click = (e: MouseEvent) => {
        const still = Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) <= 6;
        if (swallow) { swallow = false; e.stopImmediatePropagation(); return; }
        if (state.moving === null || !still) return;
        e.stopImmediatePropagation();
        const item = placedItems().find((i) => i.item === state.moving);
        const from = state.moving === MIDDLE ? state.place : item && state.place ? onMap(item, state.place, state.turn) : null;
        if (from) shift(state.moving, state.moves, state.place, from, local(e));
        state.moving = null;
    };
    box.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', lost);
    box.addEventListener('mousedown', hold, true);
    box.addEventListener('touchstart', hold, true);
    box.addEventListener('click', click, true);
    stopAdjusting = () => {
        cancelAnimationFrame(frame);
        box.removeEventListener('pointerdown', down, true);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', lost);
        box.removeEventListener('mousedown', hold, true);
        box.removeEventListener('touchstart', hold, true);
        box.removeEventListener('click', click, true);
    };
}

function endAdjusting(): void {
    stopAdjusting?.();
    stopAdjusting = undefined;
    state.moving = null;
}

/** Choose what to move from the list; again to leave it */
export function choose(item: number): void {
    state.moving = state.moving === item ? null : item;
    draw();
}

const asMoves = () => Object.entries(state.moves).map(([item, m]) => ({ item: Number(item), ...m }));

function forgetMoves(): void {
    state.moves = {};
    state.staged = {};
    state.stagedMoves = [];
    state.missing = '';
}

/** Undo the staging spots, but not what was moved by hand */
function unstage(): void {
    state.moves = Object.fromEntries(Object.entries(state.moves).filter(([i]) => !state.stagedMoves.includes(Number(i))));
    state.staged = {};
    state.stagedMoves = [];
    state.missing = '';
}

/** Put a thing at one of the spots found for it */
function putAt(item: number, spot: Spot): void {
    const thing = placedItems().find((i) => i.item === item);
    if (!thing || !state.place) return;
    const to = toScenario(spot, state.place, state.turn);
    const unit = thing.kind === 'unit';
    const group = unit ? [item] : inWater(item);
    const next = { ...state.moves };
    for (const i of group) {
        next[i] = { east: (next[i]?.east ?? 0) + to.east - thing.east, north: (next[i]?.north ?? 0) + to.north - thing.north };
        // A unit that starts somewhere else still works where the scenario sends it
        if (unit) next[i].alone = true;
    }
    state.moves = next;
    state.stagedMoves = [...new Set([...state.stagedMoves, ...group])];
}

/** Airports, stations, lots and rivers for everything not moved by hand */
export async function findSpots(): Promise<void> {
    if (!state.place || !state.picked || state.finding) return;
    const asked = { id: state.picked, place: state.place, turn: state.turn };
    const before = state.moves, staged = state.stagedMoves;
    unstage();
    state.moving = null;
    state.finding = true;
    state.error = '';
    draw();
    try {
        const found = await call<{ items: Array<{ item: number; spots: Spot[] }>; missing: string }>('staging', 'POST',
            { ...choice(), lat: asked.place.lat, lon: asked.place.lon, turn: asked.turn, moves: asMoves(), edits: Object.values(state.edits) });
        // They may have gone on to something else by now
        if (state.exercise || state.picked !== asked.id || state.place !== asked.place || state.turn !== asked.turn) return;
        state.missing = found.missing;
        for (const { item, spots } of found.items) {
            if (state.moves[item] && !state.stagedMoves.includes(item)) continue;       // moved by hand meanwhile
            state.staged = { ...state.staged, [item]: { spots, at: 0 } };
            if (spots.length) putAt(item, spots[0]);
        }
        draw();
    } catch (err) {
        state.error = text(err);
    } finally {
        state.finding = false;
        // A unit with no spot stays where it was
        if (state.picked === asked.id && state.place === asked.place && state.turn === asked.turn) {
            const kept = state.preview.filter((i) => i.kind === 'unit' && staged.includes(i.item) && !state.moves[i.item]).map((i) => i.item);
            state.moves = { ...state.moves, ...Object.fromEntries(kept.map((i) => [i, before[i]])) };
            state.stagedMoves = [...new Set([...state.stagedMoves, ...kept])];
            draw();
        }
    }
}

/** Give something on the map that is not a unit another name or picture */
export function rename(item: number, name: string, icon = ''): string {
    const was = state.preview.find((i) => i.item === item);
    if (!was) return '';
    const callsign = name.trim().replace(/\s+/g, ' ');
    if (!callsign) return 'It needs a name.';
    const rest = Object.fromEntries(Object.entries(state.edits).filter(([k]) => Number(k) !== item));
    state.edits = callsign === was.label && icon === was.icon ? rest : { ...rest, [item]: { item, callsign, type: '', heights: [], icon } };
    draw();
    return '';
}

/** Change a unit; what is wrong with it, or nothing if it is fine */
export function editUnit(edit: Edit): string {
    const plan = state.units.find((u) => u.item === edit.item);
    if (!plan) return '';
    const callsign = edit.callsign.trim().replace(/\s+/g, ' ');
    if (!callsign) return 'It needs a name.';
    const taken = state.units.some((u) => u.item !== edit.item && (state.edits[u.item]?.callsign ?? u.callsign).toLowerCase() === callsign.toLowerCase());
    if (taken) return 'Another unit has that name.';
    const last = (a: PlannedAlert, i: number, all: PlannedAlert[]) => a.to === null ? i === all.length - 1 : a.to > a.from && (i === all.length - 1 || a.to <= all[i + 1].from);
    const alerts = [...(edit.alerts ?? plan.alerts)].sort((a, b) => a.from - b.from);
    if (!alerts.every((a, i) => a.from > plan.heights[0][0] && last(a, i, alerts))) return `An alert has to start after ${clock(plan.heights[0][0])}, end after it starts, and not be on at the same time as another one.`;
    if (!edit.heights.every((h) => typeof h === 'number' && h >= 0 && h <= 60_000)) return 'Heights go from 0 to 60,000 ft.';
    const before = state.edits[edit.item]?.type ?? plan.type;
    const same = callsign === plan.callsign && edit.type === plan.type && (edit.icon ?? plan.icon) === plan.icon && edit.heights.every((h, i) => h === plan.heights[i][1]) && JSON.stringify(alerts) === JSON.stringify(plan.alerts);
    const rest = Object.fromEntries(Object.entries(state.edits).filter(([k]) => Number(k) !== edit.item));
    state.edits = same ? rest : { ...rest, [edit.item]: { ...edit, callsign, alerts } };
    // Another type needs another place to start from
    if (edit.type !== before && state.staged[edit.item]) {
        state.staged = Object.fromEntries(Object.entries(state.staged).filter(([k]) => Number(k) !== edit.item));
        state.moves = Object.fromEntries(Object.entries(state.moves).filter(([k]) => Number(k) !== edit.item));
        state.stagedMoves = state.stagedMoves.filter((i) => i !== edit.item);
    }
    draw();
    return '';
}

export function nextSpot(item: number): void {
    const had = state.staged[item];
    if (!had || had.spots.length < 2) return;
    // The next one where nobody else stands, if there is one
    const others = placedItems().filter((i) => i.kind === 'unit' && i.item !== item);
    const free = (spot: Spot) => {
        if (!state.place) return true;
        const p = toScenario(spot, state.place, state.turn);
        return !others.some((o) => Math.hypot(o.east - p.east, o.north - p.north) < 30);
    };
    const order = had.spots.map((_, i) => (had.at + 1 + i) % had.spots.length);
    const at = order.find((i) => i !== had.at && free(had.spots[i])) ?? order[0];
    state.staged = { ...state.staged, [item]: { ...had, at } };
    putAt(item, had.spots[at]);
    draw();
}

export function putBack(): void {
    state.place = state.placedAt ?? state.place;
    forgetMoves();
    state.moving = null;
    draw();
}

/** The panel is closed, or open again: the map is for other things in between */
export function panelOpen(open: boolean): void {
    panel = open;
    if (!open) { cancelPlacing(); endAdjusting(); letGo?.(); letGo = undefined; }
    draw();
    if (!open || state.exercise) return;
    if (painter) { if (holder && api && !letGo) letGo = holder(api.map, () => layers); return; }
    if (state.step === 2 && !state.place) startPlacing();
    if (state.step === 4) startAdjusting();
}

/** Show the whole scenario on the map. */
export function zoomTo(): void {
    if (!api) return;
    try {
        layers ??= new SimtakLayers(api.map);
        layers.zoom(state.exercise, placedItems(), state.place, state.turn);
    } catch { /* map not ready */ }
}

/** Show all of these on the map */
export function zoomAround(spots: Array<Place & { radius?: number }>): void {
    if (!api || !spots.length) return;
    try {
        layers ??= new SimtakLayers(api.map);
        layers.fit(spots);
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

export async function setLimits(limits: Limits): Promise<void> {
    if (!(limits.distance >= 0 && limits.distance <= 100_000 && limits.height >= 0 && limits.height <= 50_000)) return;
    state.limits = limits;
    if (state.exercise) await act('limits', 'POST', limits);
}

export const feet = (n: number) => `${Math.round(n).toLocaleString()} ft`;
/** Units that are too close to another one now */
export const tooClose = () => new Set((state.exercise?.conflicts ?? []).filter((c) => c.now).flatMap((c) => [c.a, c.b]));

/** Height of a unit in words */
export function heightText(u: Unit): string {
    if (!u.air) return '';
    const going = u.altTarget !== null && u.altTarget !== u.alt ? ` ${u.altTarget > u.alt ? '↑' : '↓'} ${feet(u.altTarget)}` : '';
    if (u.alt > 0 || going) return `${feet(u.alt)}${going}`;
    return u.moving ? 'At ground level' : 'On the ground';
}

/** Sending the next exercise to a training channel. Off again for the one after */
export const live = reactive({ on: false, loading: false, error: '', channels: [] as string[], channel: '', typed: '' });
export async function loadChannels(): Promise<void> {
    if (live.loading) return;
    Object.assign(live, { loading: true, error: '', typed: '' });
    try {
        live.channels = (await call<{ channels: string[] }>('channels')).channels;
        if (!live.channels.includes(live.channel)) live.channel = live.channels[0] ?? '';
    } catch (err) {
        live.error = `Your channels could not be looked up: ${text(err)}`;
    } finally {
        live.loading = false;
    }
}
/** Only me, or a channel that was confirmed */
export const liveReady = () => !live.on || (!live.loading && !live.error && live.channel !== '' && live.typed.trim() === live.channel);

/** When it starts, and whether it starts again: only for an exercise nobody else sees */
export const when = reactive({ later: false, at: '', loop: false });
/** Until the time that was filled in: today, or tomorrow if that has passed */
function startsIn(): number | null {
    const [h, m] = when.at.split(':').map(Number);
    if (!when.at || !Number.isInteger(h) || !Number.isInteger(m)) return null;
    const now = new Date(), at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
    // Never over a day, also when the clocks change
    return Math.min(at.getTime() - now.getTime(), 24 * 60 * 60 * 1000);
}
/** The time this many milliseconds from now, in words */
export function timeIn(ms: number): string {
    const at = new Date(Date.now() + ms);
    return `${at.getDate() === new Date().getDate() ? '' : 'tomorrow '}${at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}
export function startText(): string {
    const ms = startsIn();
    return ms === null ? '' : `Starts ${timeIn(ms)}.`;
}
/** A countdown like 12:03, or 1:12:03 */
export function countdown(ms: number): string {
    const s = Math.ceil(ms / 1000), two = (n: number) => String(n).padStart(2, '0');
    return s < 3600 ? `${String(Math.floor(s / 60))}:${two(s % 60)}` : `${String(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
export const playReady = () => liveReady() && (live.on || !when.later || when.at !== '');

export async function play(): Promise<void> {
    if (!state.place || !state.picked || !playReady()) return;
    cancelPlacing();
    endAdjusting();
    state.follow = true;
    const moves = asMoves();
    await act('exercise', 'POST', { ...choice(), lat: state.place.lat, lon: state.place.lon, turn: state.turn, moves, edits: Object.values(state.edits), limits: state.limits, ...(live.on ? { live: { channel: live.channel, confirm: live.typed.trim() } } : { loop: when.loop, ...(when.later ? { wait: startsIn() ?? 0 } : {}) }) });
    if (state.exercise) {
        Object.assign(live, { on: false, typed: '' });
        Object.assign(when, { later: false, at: '', loop: false });
    }
    if (!state.exercise && state.step === 4) startAdjusting();      // it did not start
}
export const startNow = () => act('exercise/start', 'POST');
export const setLoop = (on: boolean) => act('loop', 'POST', { on });
export const setSpeed = (speed: number) => act('speed', 'POST', { speed });
/** Go to a time. Back in time it starts over */
export async function jump(to: number): Promise<void> {
    if (state.busy || !state.exercise || state.exercise.status === 'waiting') return;
    state.jumpTo = Math.round(Math.max(0, Math.min(to, state.exercise.duration - 1000)));
    try {
        await act('jump', 'POST', { to: state.jumpTo });
    } finally {
        state.jumpTo = null;
        followScene();
    }
}
/** A unit presses its emergency button, or without a kind lets it go */
export const alert = (unit: string, kind: string | null) => act('alert', 'POST', { unit, kind });
/** An order to a unit while it plays. What it does, or why it cannot */
export async function order(unit: string, what: Order): Promise<{ note: string; error: string }> {
    if (state.busy) return { note: '', error: '' };
    state.busy = true;
    try {
        const { note, exercise } = await call<Answer & { note: string }>('order', 'POST', { unit, order: what });
        show(exercise);
        return { note, error: '' };
    } catch (err) {
        return { note: '', error: text(err) };
    } finally {
        state.busy = false;
    }
}
export const pause = () => act('exercise/pause', 'POST');
export const resume = () => act('exercise/resume', 'POST');
export async function stop(): Promise<void> {
    await act('exercise', 'DELETE');
    // Ready to play again in the same place, unless the page was reloaded in between
    if (!state.exercise) goTo(state.picked && state.place ? 4 : 1);
}

export function clock(ms: number): string {
    const s = Math.floor(ms / 1000);
    return `+${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
