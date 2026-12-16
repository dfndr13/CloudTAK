/**
 * SimTAK's own map layers. Nothing here enters CloudTAK's features, so simulated
 * units cannot mix with real ones or be saved or shared.
 */
import type { Map as MLMap, GeoJSONSource, LayerSpecification } from 'maplibre-gl';
import type { Exercise, PreviewItem } from './store.ts';

const AREAS = 'simtak-areas', POINTS = 'simtak-points', TAG = 'simtak-tag';
const M = 111320, RAD = Math.PI / 180;
const COLORS: Record<string, string> = { unit: '#35a6ff', fire: '#ff7a38', flood: '#2b83ff', zone: '#b86bff', incident: '#ffd23f' };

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
        paint: { 'circle-radius': 7, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 },
    },
    {
        id: 'simtak-icon', type: 'symbol', source: POINTS, filter: ['has', 'icon'],
        layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true },
    },
    {
        id: 'simtak-label', type: 'symbol', source: POINTS, minzoom: 9,
        layout: {
            'text-field': ['get', 'label'], 'text-size': 12, 'text-offset': [1.9, 0], 'text-anchor': 'left', 'text-max-width': 14,
            'icon-image': TAG, 'icon-text-fit': 'both', 'icon-text-fit-padding': [2, 5, 2, 5],
        },
        paint: { 'text-color': '#ffffff' },
    },
];

type Place = { lat: number; lon: number };
type Feature = GeoJSON.Feature<GeoJSON.Geometry>;

const feature = (geometry: GeoJSON.Geometry, properties: Record<string, unknown>): Feature => ({ type: 'Feature', properties, geometry });
const point = (lat: number, lon: number): GeoJSON.Point => ({ type: 'Point', coordinates: [lon, lat] });

/** The same move and turn the server does when it plays the scenario */
function at(item: PreviewItem, place: Place, turn: number): Place {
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

    exercise(ex: Exercise): void {
        const areas = [
            ...ex.hazards.filter((h) => h.ring.length > 2).map((h) => feature(
                { type: 'Polygon', coordinates: [[...h.ring, h.ring[0]].map(([lat, lon]) => [lon, lat])] }, { kind: h.kind, color: h.color })),
            ...ex.lines.map((l) => feature(
                { type: 'LineString', coordinates: [l.from, l.to].map(([lat, lon]) => [lon, lat]) }, { kind: 'line', color: l.color })),
        ];
        const points = [
            ...ex.hazards.map((h) => feature(point(h.lat, h.lon), { label: h.label, color: h.color })),
            ...ex.units.map((u) => feature(point(u.lat, u.lon), {
                label: u.callsign, color: u.color,
                icon: u.glyph ? this.badge(u.glyph, u.color) : `2525D:${u.sidc}`,
            })),
        ];
        this.set(areas, points);
    }

    preview(items: PreviewItem[], place: Place, turn: number): void {
        const areas: Feature[] = [];
        const points: Feature[] = [feature(point(place.lat, place.lon), { label: 'Middle', color: '#ffffff' })];
        for (const item of items) {
            const p = at(item, place, turn), color = COLORS[item.kind] ?? COLORS.unit;
            points.push(feature(point(p.lat, p.lon), { label: item.label, color }));
            if (item.radius > 0) {
                const ring = Array.from({ length: 37 }, (_, i) => {
                    const a = (i % 36) * 10 * RAD;
                    return [p.lon + item.radius * Math.sin(a) / (M * Math.cos(p.lat * RAD)), p.lat + item.radius * Math.cos(a) / M];
                });
                areas.push(feature({ type: 'Polygon', coordinates: [ring] }, { kind: item.kind, color }));
            }
        }
        this.set(areas, points);
    }

    zoom(ex: Exercise | null, items: PreviewItem[], place: Place | null, turn: number): void {
        const around = (p: Place, radius: number): Place[] => {
            const lat = radius / M, lon = radius / (M * Math.cos(p.lat * RAD));
            return [{ lat: p.lat - lat, lon: p.lon - lon }, { lat: p.lat + lat, lon: p.lon + lon }];
        };
        const spots: Place[] = ex
            ? [...ex.units, ...ex.hazards.flatMap((h) => h.ring.length ? h.ring.map(([lat, lon]) => ({ lat, lon })) : [h])]
            : place ? [place, ...items.flatMap((i) => around(at(i, place, turn), i.radius))] : [];
        if (!spots.length) return;
        const lats = spots.map((s) => s.lat), lons = spots.map((s) => s.lon);
        // Leave room for CloudTAK's bars and this panel: below on a phone, on the right otherwise
        const { clientWidth: wide, clientHeight: high } = this.map.getContainer();
        const padding = wide <= 600
            ? { top: 90, bottom: Math.round(high * 0.58), left: 70, right: 100 }
            : { top: 90, bottom: ex && wide >= 1200 ? Math.min(320, Math.round(high * 0.35)) : 80, left: 80, right: Math.min(440, Math.round(wide * 0.4)) };
        this.map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding, maxZoom: 16 });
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
