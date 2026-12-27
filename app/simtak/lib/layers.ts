/**
 * SimTAK's own map layers. Nothing here enters CloudTAK's features, so simulated
 * units cannot mix with real ones or be saved or shared.
 */
import type { Map as MLMap, GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import { onMapPicture } from './pictures.ts';
import { state } from './store.ts';
import type { Exercise, PreviewItem } from './store.ts';

const AREAS = 'simtak-areas', POINTS = 'simtak-points', TAG = 'simtak-tag';
const M = 111320, RAD = Math.PI / 180;
export const COLORS: Record<string, string> = { unit: '#35a6ff', fire: '#ff7a38', flood: '#2b83ff', zone: '#b86bff', incident: '#ffd23f' };

const ALERT_TAGS: Record<string, string> = { 911: '911 ALERT', bell: 'BELL', contact: 'IN CONTACT' };

const LAYERS: LayerSpecification[] = [
    {
        id: 'simtak-fill', type: 'fill', source: AREAS, filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['==', ['get', 'kind'], 'zone'], 0.06, 0.22] },
    },
    {
        id: 'simtak-line', type: 'line', source: AREAS,
        paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [3, 2] },
    },
    {
        id: 'simtak-dot', type: 'circle', source: POINTS,
        paint: {
            // Under a picture it is only there to be grabbed, or as a ring around what is in trouble or being moved
            'circle-radius': ['case', ['boolean', ['get', 'close'], false], 22, ['boolean', ['get', 'moving'], false], ['case', ['has', 'icon'], 22, 12], ['has', 'icon'], 14, 7],
            'circle-opacity': ['case', ['boolean', ['get', 'close'], false], 0.55, ['has', 'icon'], ['case', ['boolean', ['get', 'moving'], false], 0.35, 0], 1],
            'circle-stroke-opacity': ['case', ['any', ['!', ['has', 'icon']], ['boolean', ['get', 'close'], false], ['boolean', ['get', 'moving'], false]], 1, 0],
            'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': ['case', ['boolean', ['get', 'moving'], false], 3, 1.5] },
    },
    {
        id: 'simtak-icon', type: 'symbol', source: POINTS, filter: ['has', 'icon'],
        layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    },
    {
        id: 'simtak-label', type: 'symbol', source: POINTS, minzoom: 9,
        layout: {
            'text-field': ['get', 'label'], 'symbol-sort-key': ['coalesce', ['get', 'order'], 1], 'text-size': 12, 'text-offset': [1.9, 0], 'text-anchor': 'left', 'text-max-width': 14,
            'icon-image': TAG, 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 5, 2, 5],
        },
        paint: { 'text-color': '#ffffff' },
    },
];

/** The middle of the scenario, where the things in it have their place in the list */
export const MIDDLE = -1;

export type Place = { lat: number; lon: number };
/** Something on the map of a scenario being made */
export type DraftSpot = Place & { item: number; label: string; color: string; moving: boolean; /** A unit or marker, not the place of an order */ look?: Look };
type Feature = GeoJSON.Feature<GeoJSON.Geometry>;
type Look = Pick<PreviewItem, 'kind' | 'type' | 'side' | 'icon'>;

/** The picture and color of something before it plays */
export function lookOf(i: Look): { icon: string; color: string } {
    if (i.kind !== 'unit') return { icon: i.icon || (state.marks[i.kind] ?? ''), color: COLORS[i.kind] ?? COLORS.unit };
    const type = state.types.find((t) => t.id === i.type);
    return { icon: i.icon || (type?.icon ?? ''), color: type?.color || (SIDES[i.side] ?? SIDES.friend).color };
}
/** As in the engine: the digit of the military symbol, and the color */
const SIDES: Record<string, { digit: string; color: string }> = {
    friend: { digit: '3', color: '#35a6ff' }, hostile: { digit: '6', color: '#ff5a5a' }, neutral: { digit: '4', color: '#35d68b' }, unknown: { digit: '1', color: '#ffb400' },
};

/** A place on the map as metres from the middle of the scenario before it was turned */
export function toScenario(p: Place, place: Place, turn: number): { east: number; north: number } {
    const cos = Math.cos(turn * RAD), sin = Math.sin(turn * RAD);
    const n = (p.lat - place.lat) * M, e = (((p.lon - place.lon + 540) % 360) - 180) * M * Math.cos(place.lat * RAD);
    return { east: e * cos - n * sin, north: n * cos + e * sin };
}

const feature = (geometry: GeoJSON.Geometry, properties: Record<string, unknown>): Feature => ({ type: 'Feature', properties, geometry });
const point = (lat: number, lon: number): GeoJSON.Point => ({ type: 'Point', coordinates: [lon, lat] });

const circle = (p: Place, radius: number, properties: Record<string, unknown>): Feature => feature({
    type: 'Polygon', coordinates: [Array.from({ length: 37 }, (_, i) => {
        const a = (i % 36) * 10 * RAD;
        return [p.lon + radius * Math.sin(a) / (M * Math.cos(p.lat * RAD)), p.lat + radius * Math.cos(a) / M];
    })],
}, properties);

/** The same move and turn the server does when it plays the scenario */
export function onMap(item: PreviewItem, place: Place, turn: number): Place {
    const cos = Math.cos(turn * RAD), sin = Math.sin(turn * RAD);
    return {
        lat: place.lat + (item.north * cos - item.east * sin) / M,
        lon: place.lon + (item.east * cos + item.north * sin) / (M * Math.cos(place.lat * RAD)),
    };
}

export class SimtakLayers {
    map: MLMap;

    constructor(map: MLMap) {
        this.map = map;
    }

    exercise(ex: Exercise, close: Set<string>): void {
        const areas = [
            ...ex.hazards.filter((h) => h.ring.length > 2).map((h) => feature(
                { type: 'Polygon', coordinates: [[...h.ring, h.ring[0]].map(([lat, lon]) => [lon, lat])] }, { kind: h.kind, color: h.color })),
            ...ex.lines.map((l) => feature(
                { type: 'LineString', coordinates: [l.from, l.to].map(([lat, lon]) => [lon, lat]) }, { kind: 'line', color: l.color })),
        ];
        const points = [
            ...ex.hazards.map((h) => feature(point(h.lat, h.lon), { label: h.label, color: h.color, order: 2, ...this.picture(h.icon || state.marks[h.kind], h.color) })),
            ...ex.units.map((u) => feature(point(u.lat, u.lon), {
                label: `${u.alert ? `${ALERT_TAGS[u.alert] ?? 'ALERT'} · ` : ''}${u.link ? `${u.link.drone ? 'LOST LINK' : 'LOST CONTACT'} · ` : ''}${u.callsign}${u.air && u.alt > 0 ? ` · ${u.alt.toLocaleString()} ft` : ''}`,
                color: close.has(u.uid) || u.alert ? '#ff3b3b' : u.color, close: close.has(u.uid) || Boolean(u.alert), order: close.has(u.uid) || u.alert ? 0 : 1,
                icon: onMapPicture(this.map, u.icon, u.color) || (u.glyph ? this.badge(u.glyph, u.color) : `2525D:${u.sidc}`),
            })),
        ];
        this.set(areas, points);
    }

    preview(items: PreviewItem[], place: Place, turn: number, moving: number | null, adjusting: boolean): void {
        const areas: Feature[] = [];
        const points: Feature[] = [feature(point(place.lat, place.lon), adjusting
            ? { label: 'Whole scenario', color: '#ffffff', item: MIDDLE, moving: moving === MIDDLE, order: 0 } : { label: 'Middle', color: '#ffffff' })];
        for (const item of items) {
            const p = onMap(item, place, turn), color = COLORS[item.kind] ?? COLORS.unit;
            points.push(feature(point(p.lat, p.lon), { label: item.label, color, item: item.item, moving: item.item === moving, ...this.look(item) }));
            if (item.radius > 0) {
                areas.push(circle(p, item.radius, { kind: item.kind, color }));
            }
        }
        this.set(areas, points);
    }

    draft(spots: DraftSpot[], rings: Array<Place & { radius: number; kind: string; color: string }>, lines: Array<{ points: Place[]; color: string }>): void {
        this.set([
            ...rings.filter((r) => r.radius > 0).map((r) => circle(r, r.radius, { kind: r.kind, color: r.color })),
            ...lines.map((l) => feature({ type: 'LineString', coordinates: l.points.map((p) => [p.lon, p.lat]) }, { kind: 'line', color: l.color })),
        ], spots.map((s) => feature(point(s.lat, s.lon), { label: s.label, color: s.color, item: s.item, moving: s.moving, order: s.moving ? 0 : 1, ...(s.look ? this.look(s.look) : {}) })));
    }

    zoom(ex: Exercise | null, items: PreviewItem[], place: Place | null, turn: number): void {
        this.fit(ex
            ? [...ex.units, ...ex.hazards.flatMap((h) => h.ring.length ? h.ring.map(([lat, lon]) => ({ lat, lon })) : [h])]
            : place ? [place, ...items.map((i) => ({ ...onMap(i, place, turn), radius: i.radius }))] : [], Boolean(ex));
    }

    fit(all: Array<Place & { radius?: number }>, ex = false): void {
        if (!all.length) return;
        const spots = all.flatMap(({ lat: y, lon: x, radius = 0 }) => {
            const lat = radius / M, lon = radius / (M * Math.cos(y * RAD));
            return [{ lat: y - lat, lon: x - lon }, { lat: y + lat, lon: x + lon }];
        });
        const lats = spots.map((s) => s.lat), lons = spots.map((s) => s.lon);
        this.map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: this.room(ex), maxZoom: 16 });
    }

    /** Room for CloudTAK's bars and this panel: below on a phone, on the right otherwise */
    private room(ex: boolean): { top: number; bottom: number; left: number; right: number } {
        const box = this.map.getContainer(), { clientWidth: wide, clientHeight: high } = box;
        if (wide <= 600) return { top: 90, bottom: Math.round(high * 0.58), left: 70, right: 100 };
        // What is above the bar at the bottom is as high as what it has to say
        const above = ex ? document.querySelector('.simtak-bar .st-above')?.getBoundingClientRect() : undefined;
        const covered = above?.height ? box.getBoundingClientRect().bottom - above.top + 20 : 0;
        return { top: 90, bottom: Math.round(Math.min(high * 0.65, Math.max(80, covered))), left: 80, right: Math.min(500, Math.round(wide * 0.4)) };
    }

    /** All of these can be seen, or the map is on its way somewhere */
    inView(all: Place[]): boolean {
        if (this.map.isMoving()) return true;
        const { clientWidth: wide, clientHeight: high } = this.map.getContainer(), room = this.room(true);
        // Not at the very edge of that room, or it would move for every message
        return all.every((p) => {
            const { x, y } = this.map.project([p.lon, p.lat]);
            return x >= room.left - 40 && y >= room.top - 40 && x <= wide - room.right + 40 && y <= high - room.bottom + 40;
        });
    }

    /** The item of the preview at this point of the screen, if any: the nearest dot, or else the name tag on top */
    itemAt(x: number, y: number, slack: number): number | undefined {
        const hits = (id: string) => this.map.getLayer(id)
            ? this.map.queryRenderedFeatures([[x - slack, y - slack], [x + slack, y + slack]], { layers: [id] }).filter((f) => typeof f.properties.item === 'number')
            : [];
        const far = (f: { geometry: GeoJSON.Geometry }) => {
            if (f.geometry.type !== 'Point') return Infinity;
            const p = this.map.project(f.geometry.coordinates as [number, number]);
            return Math.hypot(p.x - x, p.y - y);
        };
        const found = hits('simtak-dot').sort((a, b) => far(a) - far(b))[0] ?? hits('simtak-label')[0];
        return found?.properties.item as number | undefined;
    }

    clear(): void {
        if (this.map.getSource(POINTS)) this.set([], []);
    }

    remove(): void {
        for (const layer of LAYERS) if (this.map.getLayer(layer.id)) this.map.removeLayer(layer.id);
        for (const id of [AREAS, POINTS]) if (this.map.getSource(id)) this.map.removeSource(id);
    }

    /** Sources and layers are added again if a basemap change wiped them. */
    private set(areas: Feature[], points: Feature[]): void {
        for (const [id, features] of [[AREAS, areas], [POINTS, points]] as Array<[string, Feature[]]>) {
            const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
            const source = this.map.getSource(id) as GeoJSONSource | undefined;
            if (source) source.setData(data);
            else this.map.addSource(id, { type: 'geojson', data });
        }
        this.tag();
        for (const layer of LAYERS) if (!this.map.getLayer(layer.id)) this.map.addLayer(layer);
    }

    /** The dark box behind a name: its middle stretches to fit the text */
    private tag(): void {
        if (this.map.hasImage(TAG)) return;
        const size = 24, canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = 'rgba(15, 20, 24, 0.85)';
        ctx.beginPath();
        ctx.roundRect(0, 0, size, size, 6);
        ctx.fill();
        this.map.addImage(TAG, ctx.getImageData(0, 0, size, size), { pixelRatio: 2, stretchX: [[8, 16]], stretchY: [[8, 16]], content: [2, 2, 22, 22] });
    }

    private picture(icon: string, color: string): { icon?: string } {
        const name = onMapPicture(this.map, icon, color);
        return name ? { icon: name } : {};
    }

    private look(i: Look): { icon?: string; color?: string } {
        const { icon, color } = lookOf(i), sidc = icon || i.kind !== 'unit' ? '' : state.types.find((t) => t.id === i.type)?.sidc;
        if (sidc) return { icon: `2525D:${sidc.slice(0, 3)}${(SIDES[i.side] ?? SIDES.friend).digit}${sidc.slice(4)}`, color };
        return { ...this.picture(icon, color), ...(i.kind === 'unit' ? { color } : {}) };
    }

    /** A round badge with the service's letters, as on SimTAK's own map */
    private badge(glyph: string, color: string): string {
        const id = `simtak-${glyph}-${color.slice(1)}`;
        if (this.map.hasImage(id)) return id;
        const size = 48, canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return id;
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2 - 3, 0, 2 * Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.fillStyle = '#10151c';
        ctx.font = `bold ${glyph.length > 1 ? 19 : 26}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(glyph, size / 2, size / 2 + 1);
        this.map.addImage(id, ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
        return id;
    }
}
