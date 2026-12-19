/**
 * Sit Rep for CloudTAK - the area outline and report places on the map, and
 * drawing an area.
 *
 * Nothing here is a CoT: the outline, the dots and the drawing exist only in this
 * browser and are never saved or sent to TAK Server. CloudTAK's own draw tool is
 * not used because it saves what is drawn, and shares it if a Data Sync is active.
 */
import { toRaw } from 'vue';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { FeatureCollection, Feature, Polygon } from 'geojson';
import { hostApi } from './host.ts';
import { state } from './state.ts';
import type { Area, Place } from './state.ts';

const AREA = 'area-report-area';
const PLACES = 'area-report-places';
const SHAPES = 'area-report-shapes';
const DRAW = 'area-report-draw';
const COLOR = '#ffb020';

const none = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });

function ensure(map: MapLibreMap): void {
    for (const id of [AREA, SHAPES, PLACES, DRAW]) {
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: none() });
    }
    if (!map.getLayer(`${AREA}-fill`)) map.addLayer({ id: `${AREA}-fill`, type: 'fill', source: AREA, paint: { 'fill-color': COLOR, 'fill-opacity': 0.06 } });
    if (!map.getLayer(`${AREA}-line`)) map.addLayer({ id: `${AREA}-line`, type: 'line', source: AREA, paint: { 'line-color': COLOR, 'line-width': 2.5 } });
    if (!map.getLayer(`${SHAPES}-fill`)) map.addLayer({ id: `${SHAPES}-fill`, type: 'fill', source: SHAPES, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.12 } });
    if (!map.getLayer(`${SHAPES}-line`)) map.addLayer({ id: `${SHAPES}-line`, type: 'line', source: SHAPES, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] } });
    if (!map.getLayer(`${DRAW}-fill`)) map.addLayer({ id: `${DRAW}-fill`, type: 'fill', source: DRAW, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': COLOR, 'fill-opacity': 0.15 } });
    if (!map.getLayer(`${DRAW}-line`)) map.addLayer({ id: `${DRAW}-line`, type: 'line', source: DRAW, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': COLOR, 'line-width': 2.5, 'line-dasharray': [2, 1] } });
    if (!map.getLayer(`${DRAW}-dot`)) map.addLayer({ id: `${DRAW}-dot`, type: 'circle', source: DRAW, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': COLOR, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
    if (!map.getLayer(`${PLACES}-dot`)) map.addLayer({ id: `${PLACES}-dot`, type: 'circle', source: PLACES, paint: { 'circle-radius': 6, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 } });
}

function put(id: string, data: FeatureCollection): void {
    try {
        const map = hostApi().map;
        ensure(map);
        map.getSource<GeoJSONSource>(id)?.setData(data);
    } catch { /* map not ready: drawn again on the next change */ }
}

const COLORS: Record<string, string> = {
    Hospital: '#e03131', Ambulance: '#e8590c', 'Fire/EMS station': '#e8590c', 'Police station': '#1971c2', 'Prison or jail': '#495057',
    School: '#2f9e44', College: '#2f9e44', Dam: '#0c8599', 'Power plant': '#f08c00', Wildfire: '#c92a2a', 'Prescribed burn': '#a61e4d',
    'Nursing home': '#d6336c', Dialysis: '#d6336c', 'Urgent care': '#e03131', Pharmacy: '#ae3ec9', Fuel: '#5c940d', Grocery: '#5c940d',
    'Animal shelter': '#9c36b5', Fairgrounds: '#9c36b5', Equestrian: '#9c36b5', 'Cooling center': '#1c7ed6', 'Warming center': '#f76707',
    'Road closure': '#c92a2a', Crash: '#c92a2a', Hazard: '#e8590c', 'Lane closure': '#f59f00', Roadwork: '#f59f00', 'Road information': '#868e96', Call: '#1971c2',
    Detour: '#2f9e44', Shelter: '#2f9e44', 'Supply point': '#1c7ed6', 'Outdoor siren': '#f59f00', 'Storm pump': '#0c8599',
};

const SHAPE_COLORS: Record<string, string> = {
    'Road closure': '#c92a2a', 'Lane closure': '#f59f00', Detour: '#2f9e44', 'Fire district': '#e8590c', Levee: '#0c8599',
    'Power line': '#7048e8', 'Evacuation order or warning': '#e03131', 'Evacuation zone': '#868e96',
    'Military operations area': '#ae3ec9', 'Restricted area': '#c92a2a', 'Prohibited area': '#c92a2a', 'Warning area': '#e8590c', 'Alert area': '#e8590c',
    'Class B airspace': '#1971c2', 'Class C airspace': '#ae3ec9', 'Class D airspace': '#1c7ed6',
};

/** Drawn thicker, so they show on top of the road */
const ROAD_LINES = new Set(['Road closure', 'Lane closure', 'Detour']);

export function placeColor(p: Place): string {
    return COLORS[p.kind] || '#7048e8';
}

/** Put the current area and the chosen sections' places on the map */
export function redraw(): void {
    put(AREA, state.area ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: toRaw(state.area) }] } : none());
    const shown = (state.report?.sections || []).filter((s) => state.shown.includes(s.id));
    put(SHAPES, {
        type: 'FeatureCollection',
        features: shown.flatMap((s) => s.shapes || []).map((sh) => ({
            type: 'Feature',
            properties: { color: SHAPE_COLORS[sh.kind] || '#7048e8', width: sh.kind === 'Power line' ? 1.5 : sh.kind === 'Levee' || ROAD_LINES.has(sh.kind) ? 4 : 2 },
            geometry: sh.closed ? { type: 'Polygon', coordinates: [sh.coords] } : { type: 'LineString', coordinates: sh.coords },
        })),
    });
    const places = shown.flatMap((s) => s.places);
    put(PLACES, {
        type: 'FeatureCollection',
        features: places.map((p) => ({ type: 'Feature', properties: { color: placeColor(p) }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
    });
}

export function removeLayers(): void {
    try {
        const map = hostApi().map;
        for (const id of [AREA, SHAPES, PLACES, DRAW]) {
            for (const part of ['fill', 'line', 'dot']) if (map.getLayer(`${id}-${part}`)) map.removeLayer(`${id}-${part}`);
            if (map.getSource(id)) map.removeSource(id);
        }
    } catch { /* map gone */ }
}

/** How much of the map's right side the open panel covers (nothing if it would leave no room) */
function panelWidth(): number {
    const panel = document.querySelector('.sitrep-panel')?.getBoundingClientRect();
    const map = hostApi().map.getContainer().getBoundingClientRect();
    if (!panel || panel.left <= map.left || map.right <= panel.left) return 0;
    const covered = map.right - panel.left;
    return map.width - covered > 240 ? covered : 0;
}

export function zoomToArea(area: Area): void {
    const points = (area.type === 'Polygon' ? area.coordinates : area.coordinates.flat()).flat();
    const lon = points.map((p) => p[0]);
    const lat = points.map((p) => p[1]);
    hostApi().map.fitBounds([[Math.min(...lon), Math.min(...lat)], [Math.max(...lon), Math.max(...lat)]], { padding: { top: 60, bottom: 60, left: 60, right: 60 + panelWidth() }, duration: 800 });
}

export function zoomToPlace(p: Place): void {
    const map = hostApi().map;
    map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 14) });
}

/** What the map shows now, as an area */
export function viewArea(): Polygon {
    const b = hostApi().map.getBounds();
    const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
    return { type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
}

let stop: (() => void) | null = null;

export function cancelDrawing(): void {
    stop?.();
}

/**
 * Tap the corners of an area. A clear sheet over the map takes the taps, so
 * CloudTAK never sees them and no menu opens on what is underneath. Resolves
 * with the area, or null if cancelled.
 */
export function drawArea(): Promise<Polygon | null> {
    cancelDrawing();
    const map = hostApi().map;
    const corners: [number, number][] = [];
    const sheet = document.createElement('div');
    sheet.style.cssText = 'position:absolute;inset:0;z-index:3;cursor:crosshair;touch-action:none;';
    const bar = document.createElement('div');
    bar.className = 'd-flex align-items-center gap-2 rounded px-3 py-2 bg-dark text-white';
    bar.style.cssText = 'position:absolute;bottom:90px;left:50%;transform:translateX(-50%);max-width:94%;box-shadow:0 2px 10px rgba(0,0,0,.5);cursor:default;';
    const hint = document.createElement('span');
    const button = (label: string, kind: string) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `btn btn-sm ${kind}`;
        b.textContent = label;
        return b;
    };
    const undo = button('Undo', 'btn-outline-light');
    const finish = button('Finish', 'btn-primary');
    const cancel = button('Cancel', 'btn-outline-light');
    bar.append(hint, undo, finish, cancel);
    sheet.append(bar);

    return new Promise((resolve) => {
        const show = (pointer?: [number, number]) => {
            const line = pointer ? [...corners, pointer] : corners;
            const features: Feature[] = corners.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } }));
            if (line.length > 1) features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.length > 2 ? [...line, line[0]] : line } });
            if (line.length > 2) features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...line, line[0]]] } });
            put(DRAW, { type: 'FeatureCollection', features });
            hint.textContent = corners.length < 3 ? 'Tap the corners of the area' : `${corners.length} corners`;
            undo.disabled = !corners.length;
            finish.disabled = corners.length < 3;
        };
        const end = (area: Polygon | null) => {
            stop = null;
            state.drawing = false;
            window.removeEventListener('keydown', onKey, true);
            sheet.remove();
            put(DRAW, none());
            resolve(area);
        };
        const done = () => {
            if (corners.length > 2) end({ type: 'Polygon', coordinates: [[...corners, corners[0]]] });
        };
        const at = (e: MouseEvent): [number, number] => {
            const box = sheet.getBoundingClientRect();
            const p = map.unproject([e.clientX - box.left, e.clientY - box.top]);
            return [p.lng, p.lat];
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') end(null);
            else if (e.key === 'Enter') done();
            else return;
            e.preventDefault();
            e.stopPropagation();
        };
        sheet.addEventListener('click', (e) => {
            // The second click of a double-click finishes instead of adding a corner
            if (e.detail > 1) { done(); return; }
            corners.push(at(e));
            show();
        });
        sheet.addEventListener('mousemove', (e) => { if (corners.length) show(at(e)); });
        // Zooming still works while drawing
        sheet.addEventListener('wheel', (e) => {
            e.preventDefault();
            map.getCanvas().dispatchEvent(new WheelEvent('wheel', e));
        }, { passive: false });
        for (const type of ['click', 'mousemove', 'dblclick', 'wheel']) bar.addEventListener(type, (e) => { e.stopPropagation(); });
        sheet.addEventListener('contextmenu', (e) => { e.preventDefault(); });
        undo.addEventListener('click', () => { corners.pop(); show(); });
        finish.addEventListener('click', done);
        cancel.addEventListener('click', () => { end(null); });
        window.addEventListener('keydown', onKey, true);
        stop = () => { end(null); };
        state.drawing = true;
        map.getContainer().append(sheet);
        show();
    });
}
