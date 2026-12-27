/**
 * Making a scenario: what is on the map and in the panel while doing it, and the
 * scenarios someone made, which are kept in their own browser.
 */
import { computed, reactive, watch } from 'vue';
import type { Map as MLMap } from 'maplibre-gl';
import { call } from './host.ts';
import { COLORS } from './layers.ts';
import type { Place, SimtakLayers } from './layers.ts';
import { copyChoice, zoomAround, goTo, pickOwn, redraw, setPainter, state } from './store.ts';
import type { Detail, PlannedAlert, Scene, UnitType } from './store.ts';

export type Order = {
    t: number; do: string; lat?: number; lon?: number; radius?: number; speed?: number; straight?: boolean; alt?: number; side?: string;
    points?: number[][];
    /** Fly this heading in degrees until the next order, turning left, right or the shortest way */
    heading?: number; turn?: 'left' | 'right';
};
export type OwnUnit = { callsign: string; type: string; side: string; lat: number; lon: number; alt: number; t: number; orders: Order[]; alerts: PlannedAlert[]; /** Empty or left out is the usual one */ icon?: string };
export type OwnArea = { id: string; kind: string; label: string; lat: number; lon: number; t: number; until: number | null; radius: number; grown: number; growMs: number; urgent: boolean; icon?: string };
export type OwnMessage = { t: number; from: string; text: string; urgent: boolean };
export type Own = { title: string; duration: number; units: OwnUnit[]; areas: OwnArea[]; messages: OwnMessage[]; lines: Array<{ id: string; t: number; from: number[]; to: number[]; label: string; color: string; dashed: boolean; until: number | null }>;
    /** Scenarios from before 0.12.0 have none. A unit to look at is U1 for the first one, anything else is its id */
    scenes?: Scene[];
};
export type Saved = { id: string; own: Own };

const LIST = 'simtak-own', DRAFT = 'simtak-draft';
const M = 111320, RAD = Math.PI / 180;
export const AREA_NAMES: Record<string, string> = { fire: 'Fire', flood: 'Flood', zone: 'Restricted area', incident: 'Incident' };
const PLACED = ['go', 'drive', 'circle', 'search', 'patrol'];
export const needsPlace = (o: Order) => PLACED.includes(o.do);

export const build = reactive({
    /** The one being made */
    own: null as Own | null,
    /** Which saved one it is; empty for a new one */
    id: '',
    changed: false,
    /** "unit 3", "area 0" or "message 2": open in the panel */
    open: '',
    /** The next click on the map is for this */
    asking: '',
    busy: false,
    error: '',
    mine: [] as Saved[],
});

const text = (err: unknown) => err instanceof Error ? err.message : String(err);
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------- kept in the browser ----------
function keep(key: string, value: unknown): void {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
    } catch {
        throw new Error('This browser has no room to keep the scenario. Download it as a file instead.');
    }
}
function kept<T>(key: string): T | null {
    try {
        return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
    } catch { return null; }
}
let looked = false;
/** The saved scenarios, and what someone was making when the page closed */
export function loadMine(): void {
    if (looked) return;
    looked = true;
    const list = kept<Saved[]>(LIST);
    build.mine = Array.isArray(list) ? list.filter((s) => Boolean(s?.own?.title && Array.isArray(s.own.units))) : [];
    const draft = kept<Saved>(DRAFT);
    if (draft?.own && Array.isArray(draft.own.units)) open(draft.own, draft.id, true);
}
let later: ReturnType<typeof setTimeout> | undefined;
watch(() => build.own, (own, was) => {
    if (!own || own !== was) return;        // opened or closed, not changed
    build.changed = true;
    build.error = '';
    redraw();
    clearTimeout(later);
    later = setTimeout(() => { try { if (build.own) keep(DRAFT, { id: build.id, own: build.own }); } catch { /* said when saving */ } }, 400);
}, { deep: true });

function open(own: Own, id: string, changed = false): void {
    own.scenes ??= [];
    build.own = own;
    build.id = id;
    build.changed = changed;
    build.open = '';
    build.error = '';
    state.error = '';
    setPainter(paint, hold);
}
export function startNew(): void {
    open({ title: '', duration: 10 * 60_000, units: [], areas: [], messages: [], lines: [], scenes: [] }, '');
}
export function editMine(id: string): void {
    const found = build.mine.find((s) => s.id === id);
    if (!found) return;
    open(plain(found.own), id);
    zoomToAll();
}
export function closeBuild(): void {
    clearTimeout(later);
    ask('');
    build.own = null;
    try { keep(DRAFT, null); } catch { /* nothing to lose */ }
    setPainter(undefined);
}
/** The scenario on the map, with everything that was changed, to go on with */
export async function editChosen(): Promise<void> {
    if (build.busy) return;
    build.busy = true;
    try {
        const { own } = await call<{ own: Own }>('own/copy', 'POST', copyChoice());
        open(own, '', true);
        zoomToAll();
    } catch (err) {
        state.error = text(err);
    } finally { build.busy = false; }
}

/** What has to be filled in first, and where that is */
function missing(own: Own): { what: string; open: string } | null {
    if (!own.title.trim()) return { what: 'Give the scenario a name.', open: build.open };
    for (const [i, u] of own.units.entries()) {
        const open = `unit ${String(i)}`;
        if (!u.callsign.trim()) return { what: 'This unit needs a name.', open };
        const n = u.orders.findIndex((o) => needsPlace(o) && o.lat === undefined);
        if (n >= 0) return { what: `Order ${String(n + 1)} of ${u.callsign} has no place yet. Press Pick the place and click the map.`, open };
    }
    const nameless = (own.scenes ?? []).findIndex((s) => !s.title.trim());
    if (nameless >= 0) return { what: 'A scene needs a title.', open: `scene ${String(nameless)}` };
    const empty = own.messages.findIndex((m) => !m.text.trim());
    return empty < 0 ? null : { what: 'A message is empty. Write what is said, or remove it.', open: `message ${String(empty)}` };
}

/** True if it was saved; otherwise build.error says what is wrong */
export async function save(): Promise<boolean> {
    if (!build.own || build.busy) return false;
    const gap = missing(build.own);
    if (gap) {
        build.error = gap.what;
        build.open = gap.open;
        redraw();
        return false;
    }
    build.busy = true;
    build.error = '';
    try {
        const own = plain(build.own);
        await call<Detail>('own/check', 'POST', { own });
        const id = build.id || newId(), next = build.mine.filter((s) => s.id !== id);
        next.push({ id, own });
        keep(LIST, next);
        build.mine = next;
        build.id = id;
        build.changed = false;
        clearTimeout(later);
        keep(DRAFT, null);
        return true;
    } catch (err) {
        build.error = text(err);
        return false;
    } finally { build.busy = false; }
}
export async function saveAndPlace(): Promise<void> {
    if (!await save()) return;
    const id = build.id;
    closeBuild();
    await choose(id);
    if (state.place) goTo(4);
}
export async function choose(id: string): Promise<void> {
    const found = build.mine.find((s) => s.id === id);
    if (found) await pickOwn(id, plain(found.own));
}
export function remove(id: string): void {
    const next = build.mine.filter((s) => s.id !== id);
    try { keep(LIST, next); } catch { return; }
    build.mine = next;
}
export function download(id: string): void {
    const found = build.mine.find((s) => s.id === id);
    if (!found) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ simtak: 1, ...found.own }, null, 1)], { type: 'application/json' }));
    a.download = `${found.own.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'scenario'}.simtak.json`;
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); }, 10_000);
}
export async function openFile(file: File): Promise<void> {
    state.error = '';
    try {
        if (file.size > 2_000_000) throw new Error('too big');
        const { simtak, ...own } = JSON.parse(await file.text()) as Own & { simtak?: number };
        if (simtak !== 1) throw new Error('something else');
        await call<Detail>('own/check', 'POST', { own });
        const next = [...build.mine, { id: newId(), own }];
        keep(LIST, next);
        build.mine = next;
    } catch (err) {
        state.error = err instanceof Error && err.message.startsWith('This browser') ? err.message : `${file.name} is not a SimTAK scenario that can be opened here.`;
    }
}

// ---------- what is in it ----------
export const typeOf = (id: string): UnitType | undefined => state.types.find((t) => t.id === id);
const freeName = (label: string) => {
    const names = new Set((build.own?.units ?? []).map((u) => u.callsign.toLowerCase()));
    const base = label.replace(/ \(.*\)/, '').slice(0, 24);
    let n = 1;
    while (names.has(`${base} ${String(n)}`.toLowerCase())) n++;
    return `${base} ${String(n)}`;
};

/** Put a new unit (by its type), or a fire, flood, area or incident, where the map is clicked next */
export function add(what: string): void {
    ask(`add ${what}`);
}
export function ask(what: string): void {
    build.asking = build.asking === what ? '' : what;
    redraw();
}
/** What the next click on the map does, in words */
export const hint = computed(() => {
    const [verb, what, n] = build.asking.split(' ');
    if (verb === 'add') return `Click the map where the ${(AREA_NAMES[what] ?? typeOf(what)?.label ?? 'unit').toLowerCase()} goes.`;
    const unit = build.own?.units[Number(what)], order = unit?.orders[Number(n)];
    if (verb !== 'order' || !unit || !order) return '';
    return { circle: `Click the middle of the circle ${unit.callsign} flies.`, search: `Click the middle of the area ${unit.callsign} searches.`, patrol: `Click the other end: ${unit.callsign} goes there and back, again and again.` }[order.do] ?? `Click where ${unit.callsign} goes.`;
});

function clicked(p: Place): void {
    const own = build.own;
    if (!own) return;
    const [verb, what, n] = build.asking.split(' ');
    const at = { lat: Number(p.lat.toFixed(6)), lon: Number(p.lon.toFixed(6)) };
    build.asking = '';
    if (verb === 'add') {
        const type = typeOf(what);
        if (type) {
            own.units.push({ callsign: freeName(type.label), type: what, side: 'friend', ...at, alt: type.alt, t: 0, orders: [], alerts: [] });
            build.open = `unit ${String(own.units.length - 1)}`;
        } else {
            const size = { fire: 50, flood: 300, zone: 1000 }[what] ?? 0;
            own.areas.push({ id: newId(), kind: what, label: AREA_NAMES[what], ...at, t: 0, until: null, radius: size, grown: size, growMs: 1, urgent: false });
            build.open = `area ${String(own.areas.length - 1)}`;
        }
    } else if (verb === 'order') {
        const order = own.units[Number(what)]?.orders[Number(n)];
        if (order) { Object.assign(order, at); delete order.points; }
    }
}

const metres = (a: Place, b: Place) => Math.hypot(a.lat - b.lat, (((a.lon - b.lon + 540) % 360) - 180) * Math.cos(a.lat * RAD)) * M;
/** Where a unit is before this order, if everything before it was done */
function before(u: OwnUnit, n: number): Place {
    const last = u.orders.slice(0, n).filter((o) => needsPlace(o) && o.lat !== undefined).pop();
    return last ? { lat: last.lat ?? 0, lon: last.lon ?? 0 } : u;
}
/** When it gets there, for a unit that goes in a straight line */
export function arrives(u: OwnUnit, n: number): number | null {
    const o = u.orders[n];
    if (o.do !== 'go' || o.lat === undefined || o.lon === undefined) return null;
    return Math.round(o.t + 1000 * metres(before(u, n), { lat: o.lat, lon: o.lon }) / (o.speed ?? typeOf(u.type)?.speed ?? 60));
}
export function addOrder(n: number, what: string): void {
    const u = build.own?.units[n];
    if (!u) return;
    const last = u.orders.length - 1;
    const t = last < 0 ? u.t + 5000 : arrives(u, last) ?? u.orders[last].t + 60_000;
    const order: Order = { t: Math.min(Math.ceil(t / 1000) * 1000, (build.own?.duration ?? 0) - 1000), do: what };
    if (what === 'circle') order.radius = 800;
    if (what === 'search') order.radius = 800;
    if (what === 'height') order.alt = u.alt || 500;
    if (what === 'heading') order.heading = 0;
    if (what === 'side') order.side = 'unknown';
    u.orders.push(order);
    build.asking = '';
    if (needsPlace(order)) ask(`order ${String(n)} ${String(u.orders.length - 1)}`);
}
export function addMessage(): void {
    if (!build.own) return;
    const last = Math.max(0, ...build.own.messages.map((m) => m.t));
    build.own.messages.push({ t: Math.min(build.own.messages.length ? last + 30_000 : 0, build.own.duration - 1000), from: 'DISPATCH', text: '', urgent: false });
    build.open = `message ${String(build.own.messages.length - 1)}`;
}
export function addScene(): void {
    const own = build.own;
    if (!own) return;
    const scenes = own.scenes ??= [], last = Math.max(0, ...scenes.map((s) => s.t));
    scenes.push({ t: scenes.length ? Math.min(last + 60_000, own.duration - 1000) : 0, title: '', note: '', focus: [] });
    build.open = `scene ${String(scenes.length - 1)}`;
}
export function take(kind: 'units' | 'areas' | 'messages' | 'scenes', n: number): void {
    const own = build.own;
    if (!own) return;
    // Scenes do not look at what is gone, and the units after it move up one
    if (kind === 'units') {
        for (const s of own.scenes ?? []) {
            s.focus = s.focus.filter((f) => f !== `U${String(n + 1)}`).map((f) => {
                const unit = /^U(\d+)$/.exec(f), at = Number(unit?.[1]);
                return unit && at <= own.units.length && at > n + 1 ? `U${String(at - 1)}` : f;
            });
        }
    }
    if (kind === 'areas') {
        const { id } = own.areas[n];
        if (own.areas.filter((a) => a.id === id).length === 1) for (const s of own.scenes ?? []) s.focus = s.focus.filter((f) => f !== id);
    }
    own[kind]?.splice(n, 1);
    build.open = '';
    build.asking = '';
}
export const toggle = (what: string) => {
    build.open = build.open === what ? '' : what;
    build.asking = '';
    redraw();
};

// ---------- the map ----------
type Spot = Place & { label: string; color: string; open: string; order?: Order; unit?: OwnUnit; area?: OwnArea };
/** Everything that can be grabbed, in the order of their numbers on the map */
let spots: Spot[] = [];

/** What a unit or marker of one's own looks like */
export const ownLook = (u?: OwnUnit, a?: OwnArea) => ({ kind: u ? 'unit' : a?.kind ?? '', type: u?.type ?? '', side: u?.side ?? '', icon: u?.icon ?? a?.icon ?? '' });

function paint(layers: SimtakLayers): void {
    const own = build.own;
    if (!own) return;
    const rings: Array<Place & { radius: number; kind: string; color: string }> = [];
    const lines: Array<{ points: Place[]; color: string }> = [];
    spots = own.areas.map((a, i): Spot => ({ lat: a.lat, lon: a.lon, label: a.label || AREA_NAMES[a.kind], color: COLORS[a.kind], open: `area ${String(i)}`, area: a }));
    own.areas.forEach((a) => { if (a.kind !== 'incident') rings.push({ lat: a.lat, lon: a.lon, radius: Math.max(a.radius, a.grown), kind: a.kind, color: COLORS[a.kind] }); });
    own.units.forEach((u, i) => {
        const name = `unit ${String(i)}`, mine = build.open === name, way: Place[] = [u];
        spots.push({ lat: u.lat, lon: u.lon, label: u.callsign, color: COLORS.unit, open: name, unit: u });
        u.orders.forEach((o, n) => {
            if (!needsPlace(o) || o.lat === undefined || o.lon === undefined) return;
            const at = { lat: o.lat, lon: o.lon };
            way.push(at);
            if (o.do === 'circle' || o.do === 'search') rings.push({ ...at, radius: o.radius ?? 800, kind: 'zone', color: COLORS.unit });
            // Only for the one that is open, or the map would be full of them
            if (mine) spots.push({ ...at, label: `${String(n + 1)}. ${orderName(o)}`, color: '#8fd0ff', open: name, order: o });
        });
        if (way.length > 1) lines.push({ points: way, color: mine ? '#ffffff' : COLORS.unit });
    });
    layers.draft(spots.map((s, item) => ({
        lat: s.lat, lon: s.lon, label: s.label, color: s.color, item, ...(s.order ? {} : { look: ownLook(s.unit, s.area) }), moving: s.open === build.open && !s.order,
    })), rings, lines);
}
export const orderName = (o: Order) => ({ go: 'Fly here', drive: 'Drive here', circle: 'Circle', search: 'Search', patrol: 'There and back', height: 'Height', stay: 'Stay', side: 'Change side', leave: 'Leave' }[o.do] ?? o.do);

/** Clicks and drags on the map while a scenario is being made; gives back how to stop */
function hold(map: MLMap, layers: () => SimtakLayers | undefined): () => void {
    const box = map.getCanvasContainer();
    let drag: { spot: Spot; off: Place; x: number; y: number; far: boolean } | undefined;
    let pressed = { x: 0, y: 0 }, swallow = false;
    const local = (e: MouseEvent): Place => {
        const edge = box.getBoundingClientRect(), at = map.unproject([e.clientX - edge.left, e.clientY - edge.top]).wrap();
        return { lat: at.lat, lon: at.lng };
    };
    const down = (e: PointerEvent) => {
        swallow = false;
        pressed = { x: e.clientX, y: e.clientY };
        if (!e.isPrimary) { drag = undefined; return; }
        if (e.button !== 0 || build.asking) return;
        const edge = box.getBoundingClientRect();
        const spot = spots[layers()?.itemAt(e.clientX - edge.left, e.clientY - edge.top, e.pointerType === 'mouse' ? 4 : 14) ?? -1] as Spot | undefined;
        if (!spot) return;
        const at = local(e);
        drag = { spot, off: { lat: spot.lat - at.lat, lon: spot.lon - at.lon }, x: e.clientX, y: e.clientY, far: false };
    };
    const move = (e: PointerEvent) => {
        if (!drag || !e.isPrimary) return;
        if (!drag.far && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) <= 6) return;
        drag.far = true;
        const at = local(e), thing = drag.spot.order ?? drag.spot.unit ?? drag.spot.area;
        if (!thing) return;
        thing.lat = Number((at.lat + drag.off.lat).toFixed(6));
        thing.lon = Number((at.lon + drag.off.lon).toFixed(6));
        if (drag.spot.order) delete drag.spot.order.points;
    };
    const up = (e: PointerEvent) => {
        if (!drag || !e.isPrimary) return;
        if (!drag.far && build.open !== drag.spot.open) toggle(drag.spot.open);
        drag = undefined;
        swallow = true;
    };
    const lost = () => { drag = undefined; };
    const still = (e: Event) => { if (drag) e.stopImmediatePropagation(); };
    const click = (e: MouseEvent) => {
        if (swallow) { swallow = false; e.stopImmediatePropagation(); return; }
        if (!build.asking || Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 6) return;
        e.stopImmediatePropagation();
        clicked(local(e));
    };
    const stopCursor = watch(() => build.asking, (a) => { box.style.cursor = a ? 'crosshair' : ''; }, { immediate: true });
    box.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', lost);
    box.addEventListener('mousedown', still, true);
    box.addEventListener('touchstart', still, true);
    box.addEventListener('click', click, true);
    return () => {
        stopCursor();
        box.style.cursor = '';
        box.removeEventListener('pointerdown', down, true);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', lost);
        box.removeEventListener('mousedown', still, true);
        box.removeEventListener('touchstart', still, true);
        box.removeEventListener('click', click, true);
    };
}
export function zoomToAll(): void {
    const own = build.own;
    if (!own) return;
    zoomAround([...own.units, ...own.units.flatMap((u) => u.orders.filter((o) => o.lat !== undefined).map((o) => ({ lat: o.lat ?? 0, lon: o.lon ?? 0, radius: o.radius }))), ...own.areas.map((a) => ({ lat: a.lat, lon: a.lon, radius: Math.max(a.radius, a.grown) }))]);
}
