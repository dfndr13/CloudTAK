/**
 * Sit Rep for CloudTAK - report engine
 *
 * Made in collaboration with TAKWERX, based on the idea of their Sit Rep for ATAK.
 * Public agency services, plus the Sit Rep catalogs TAKWERX publishes, used
 * with their permission (see "Sit Rep catalogs" below), and layers a county or
 * city publishes itself (see "Local sources" below).
 *
 * Takes an area (polygon) and returns a read-only report. Each section is
 * fetched on its own: one that fails says so and the others still work.
 * No CloudTAK imports, so it can be run and tested by itself.
 */

import { gunzipSync } from 'node:zlib';

type Pt = [number, number]; // lon, lat
type Ring = Pt[];
export type Area = { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown };
export type Line = { label: string; value: string };
export type Place = { kind: string; name: string; detail: string; lat: number; lon: number; inside: boolean };
/** A line or outline for the map (power lines, airspace, evacuation zones) */
export type Shape = { kind: string; name: string; detail: string; closed: boolean; coords: Pt[] };
export type Section = {
    id: string;
    title: string;
    /** ok = has content, none = source answered with nothing here, error = source not available */
    status: 'ok' | 'none' | 'error';
    note: string;
    source: string;
    lines: Line[];
    places: Place[];
    shapes: Shape[];
};
export type Report = {
    generated: string;
    area: { sqmi: number; center: { lat: number; lon: number }; counties: string[]; states: string[] };
    sections: Section[];
};
/** A problem with what the user asked for; the message is safe to show */
export class AreaError extends Error {}

export type AreaMatch = { id: string; name: string; state: string; kind: 'county' | 'city' };

type Attrs = Record<string, string | number | null | undefined>;
type Feature = { attributes: Attrs; geometry?: { rings?: Ring[]; paths?: Pt[][]; x?: number; y?: number } };
type County = { name: string; geoid: string; state: string };
type Ctx = {
    rings: Ring[];
    bbox: [number, number, number, number];
    center: Pt;
    sqmi: number;
    counties: County[];
};

const USER_AGENT = 'SitRep-for-CloudTAK';
const TIMEOUT_MS = 12 * 1000;
/** A slow section is reported as not available instead of holding up the report */
const SECTION_MS = 30 * 1000;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_VERTICES = 5000;
export const MAX_SQMI = 10000;
/** Dots per kind on the map, so a city's hundreds of fuel stations don't crowd out the rest (and the report stays small) */
const PLACES_PER_KIND = 300;

const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb';
const COUNTIES = `${TIGER}/State_County/MapServer/1`;
const CITIES = `${TIGER}/Places_CouSub_ConCity_SubMCD/MapServer/4`;
const STRUCTURES = 'https://carto.nationalmap.gov/arcgis/rest/services/structures/MapServer';
const BLOCKS = `${TIGER}/Tracts_Blocks/MapServer/2`;
const SVI_TRACTS = 'https://onemap.cdc.gov/OneMapServices/rest/services/SVI/CDC_ATSDR_Social_Vulnerability_Index_2022_USA/FeatureServer/2';
const NRI_COUNTIES = 'https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Counties/FeatureServer/0';
const FLOOD = 'https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services/USA_Flood_Hazard_Reduced_Set_gdb/FeatureServer/0';
const DAMS = 'https://geospatial.sec.usace.army.mil/dls/rest/services/NID/National_Inventory_of_Dams_Public_Service/FeatureServer/0';
const NTAD = 'https://services.arcgis.com/xOi1kZaI0eWDREZv/arcgis/rest/services';
const POWER = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/Power_Plants_in_the_US/FeatureServer/0';
const NIFC = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services';
const ELEVATION = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer';
const TFRS = 'https://tfr.faa.gov/geoserver/TFR/ows?service=WFS&version=1.1.0&request=GetFeature&typeName=TFR:V_TFR_LOC&outputFormat=application/json&srsname=EPSG:4326';

const STATES: Record<string, string> = {
    '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', '10': 'DE', '11': 'DC',
    '12': 'FL', '13': 'GA', '15': 'HI', '16': 'ID', '17': 'IL', '18': 'IN', '19': 'IA', '20': 'KS', '21': 'KY',
    '22': 'LA', '23': 'ME', '24': 'MD', '25': 'MA', '26': 'MI', '27': 'MN', '28': 'MS', '29': 'MO', '30': 'MT',
    '31': 'NE', '32': 'NV', '33': 'NH', '34': 'NJ', '35': 'NM', '36': 'NY', '37': 'NC', '38': 'ND', '39': 'OH',
    '40': 'OK', '41': 'OR', '42': 'PA', '44': 'RI', '45': 'SC', '46': 'SD', '47': 'TN', '48': 'TX', '49': 'UT',
    '50': 'VT', '51': 'VA', '53': 'WA', '54': 'WV', '55': 'WI', '56': 'WY', '60': 'AS', '66': 'GU', '69': 'MP',
    '72': 'PR', '78': 'VI',
};

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

function inRings(pt: Pt, rings: Ring[]): boolean {
    let inside = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i];
            const [xj, yj] = ring[j];
            if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
        }
    }
    return inside;
}

function bounds(rings: Ring[]): [number, number, number, number] {
    const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of rings.flat()) {
        b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y);
        b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
    }
    return b;
}

/** Evenly spaced points that fall inside the rings */
function samplePoints(rings: Ring[], n: number): Pt[] {
    const [w, s, e, t] = bounds(rings);
    const out: Pt[] = [];
    for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
            const p: Pt = [w + ((i + 0.5) / n) * (e - w), s + ((j + 0.5) / n) * (t - s)];
            if (inRings(p, rings)) out.push(p);
        }
    }
    return out;
}

function miles(a: Pt, b: Pt): number {
    const r = Math.PI / 180;
    const h = Math.sin(((b[1] - a[1]) * r) / 2) ** 2
        + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(((b[0] - a[0]) * r) / 2) ** 2;
    return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

/** Positive for a clockwise ring, negative for a counter-clockwise one */
function squareMiles(ring: Ring): number {
    const r = Math.PI / 180;
    let sum = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        sum += (ring[i][0] - ring[j][0]) * r * (2 + Math.sin(ring[j][1] * r) + Math.sin(ring[i][1] * r));
    }
    return (sum * 3958.8 ** 2) / 2;
}

function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
    const o = (p: Pt, q: Pt, s: Pt) => Math.sign((q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]));
    return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

function ringsTouch(a: Ring[], b: Ring[]): boolean {
    const [aw, as, ae, an] = bounds(a);
    const [bw, bs, be, bn] = bounds(b);
    if (aw > be || bw > ae || as > bn || bs > an) return false;
    if (a.some((r) => r.some((p) => inRings(p, b))) || b.some((r) => r.some((p) => inRings(p, a)))) return true;
    for (const r of a) for (let i = 1; i < r.length; i++) {
        for (const q of b) for (let j = 1; j < q.length; j++) {
            if (segmentsCross(r[i - 1], r[i], q[j - 1], q[j])) return true;
        }
    }
    return false;
}

/** All rings of a GeoJSON polygon, checked. Throws a plain message the user can read. */
export function areaRings(area: Area): Ring[] {
    const polys = area && area.type === 'Polygon' ? [area.coordinates] : area && area.type === 'MultiPolygon' ? area.coordinates : null;
    if (!Array.isArray(polys) || !polys.length) throw new AreaError('The area must be a polygon');
    const rings: Ring[] = [];
    let count = 0;
    for (const poly of polys) {
        if (!Array.isArray(poly)) throw new AreaError('The area is not a valid polygon');
        for (const ring of poly) {
            if (!Array.isArray(ring) || ring.length < 4) throw new AreaError('The area needs at least 3 corners');
            count += ring.length;
            if (count > MAX_VERTICES) throw new AreaError('The area has too many points');
            rings.push(ring.map((p) => {
                const [x, y] = Array.isArray(p) ? p : [];
                if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) {
                    throw new AreaError('The area has an invalid coordinate');
                }
                return [x, y] as Pt;
            }));
        }
    }
    return rings;
}

function esriGeometry(rings: Ring[]): string {
    return JSON.stringify({ rings, spatialReference: { wkid: 4326 } });
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

async function getJson(url: string, form?: Record<string, string>): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    let last: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const res = await fetch(url, {
                method: form ? 'POST' : 'GET',
                body: form ? new URLSearchParams(form) : undefined,
                headers: { 'User-Agent': USER_AGENT, Accept: 'application/geo+json, application/json' },
                redirect: 'error',
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new Error('Answer too large');
            const text = await res.text();
            if (text.length > MAX_BYTES) throw new Error('Answer too large');
            const json = JSON.parse(text);
            if (json && json.error) throw new Error(`Source error ${json.error.code || ''}`.trim());
            return json;
        } catch (err) {
            last = err;
        }
    }
    throw last;
}

async function query(layer: string, params: Record<string, string>): Promise<{ features: Feature[]; more: boolean }> {
    const json = await getJson(`${layer}/query`, { f: 'json', outSR: '4326', returnGeometry: 'false', where: '1=1', ...params });
    if (!Array.isArray(json.features)) throw new Error('Unexpected answer');
    return { features: json.features, more: !!json.exceededTransferLimit };
}

/** Every page of a query, up to a limit of pages */
async function queryAll(layer: string, params: Record<string, string>, pages = 6): Promise<{ features: Feature[]; more: boolean }> {
    const features: Feature[] = [];
    for (let i = 0; i < pages; i++) {
        const page = await query(layer, { ...params, resultOffset: String(features.length) });
        features.push(...page.features);
        if (!page.more || !page.features.length) return { features, more: false };
    }
    return { features, more: true };
}

function within(rings: Ring[]): Record<string, string> {
    return {
        geometry: esriGeometry(rings),
        geometryType: 'esriGeometryPolygon',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
    };
}

function around(center: Pt, mi: number): Record<string, string> {
    const dy = mi / 69;
    const dx = dy / Math.cos((center[1] * Math.PI) / 180);
    return {
        geometry: [center[0] - dx, center[1] - dy, center[0] + dx, center[1] + dy].join(','),
        geometryType: 'esriGeometryEnvelope',
        inSR: '4326',
        spatialRel: 'esriSpatialRelIntersects',
    };
}

const num = (n: number, digits = 0) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const pos = (v: unknown) => (Number(v) > 0 ? Number(v) : 0);
const day = (v: unknown) => {
    const d = new Date(v as string | number);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

/** none: what to say instead of the usual 'nothing here' when there are no lines */
type Body = { lines?: Line[]; places?: Place[]; shapes?: Shape[]; note?: string; none?: string; source?: string };

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

async function jurisdiction(ctx: Ctx): Promise<Body> {
    const cities = await query(CITIES, { ...within(ctx.rings), outFields: 'NAME,BASENAME,GEOID' });
    const names = cities.features.map((f) => str(f.attributes.BASENAME)).sort();
    const lines = [
        { label: 'Area', value: `${num(ctx.sqmi, ctx.sqmi < 10 ? 1 : 0)} sq mi` },
        { label: ctx.counties.length === 1 ? 'County' : 'Counties', value: ctx.counties.map((c) => `${c.name}, ${c.state}`).join('; ') },
    ];
    if (names.length) lines.push({ label: 'Cities', value: names.slice(0, 40).join(', ') + (names.length > 40 ? ` and ${names.length - 40} more` : '') });
    return { lines };
}

function clock(iso: unknown, zone: string): string {
    const d = new Date(str(iso));
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-US', { timeZone: zone, weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}

/** Sunrise and sunset (NOAA's published solar equations) for the local day at a place */
export function sunTimes(now: Date, [lon, lat]: Pt): { rise: Date; set: Date } | null {
    const r = Math.PI / 180;
    // The local solar day, so an evening report still shows today
    const days = Math.floor((now.getTime() + lon * 240000) / 86400000);
    const noonGuess = days * 86400000 + 43200000 - lon * 240000;
    const t = (noonGuess / 86400000 + 2440587.5 - 2451545) / 36525;
    const l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
    const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
    const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
    const c = Math.sin(m * r) * (1.914602 - t * 0.004817) + Math.sin(2 * m * r) * 0.019993 + Math.sin(3 * m * r) * 0.000289;
    const lambda = l0 + c - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * t) * r);
    const eps = 23.43929 - 0.0130042 * t + 0.00256 * Math.cos((125.04 - 1934.136 * t) * r);
    const decl = Math.asin(Math.sin(eps * r) * Math.sin(lambda * r));
    const y = Math.tan((eps * r) / 2) ** 2;
    const eot = (4 / r) * (y * Math.sin(2 * l0 * r) - 2 * e * Math.sin(m * r) + 4 * e * y * Math.sin(m * r) * Math.cos(2 * l0 * r)
        - 0.5 * y * y * Math.sin(4 * l0 * r) - 1.25 * e * e * Math.sin(2 * m * r));
    const cosH = Math.cos(90.833 * r) / (Math.cos(lat * r) * Math.cos(decl)) - Math.tan(lat * r) * Math.tan(decl);
    if (Math.abs(cosH) > 1) return null;
    const noon = noonGuess - eot * 60000;
    const half = (Math.acos(cosH) / r) * 240000;
    return { rise: new Date(noon - half), set: new Date(noon + half) };
}

async function weather(ctx: Ctx): Promise<Body> {
    const point = (await getJson(`https://api.weather.gov/points/${ctx.center[1].toFixed(4)},${ctx.center[0].toFixed(4)}`)).properties;
    const zone = str(point.timeZone) || 'UTC';
    const safe = (u: unknown) => {
        const url = new URL(str(u));
        if (url.protocol !== 'https:' || url.hostname !== 'api.weather.gov') throw new Error('Unexpected address');
        return url.toString();
    };
    const [hourly, daily] = await Promise.all([getJson(safe(point.forecastHourly)), getJson(safe(point.forecast))]);
    const lines: Line[] = [];
    const now = hourly.properties.periods[0];
    if (now) {
        const rh = now.relativeHumidity?.value;
        lines.push({
            label: 'This hour (forecast)',
            value: `${now.temperature}°${now.temperatureUnit}, ${now.shortForecast}, wind ${now.windDirection} ${now.windSpeed}`
                + (rh === null || rh === undefined ? '' : `, humidity ${Math.round(rh)}%`),
        });
    }
    for (const p of daily.properties.periods.slice(0, 4)) lines.push({ label: str(p.name), value: str(p.detailedForecast) });
    const sun = sunTimes(new Date(), ctx.center);
    if (sun) {
        lines.push({ label: 'Sunrise', value: clock(sun.rise.toISOString(), zone) });
        lines.push({ label: 'Sunset', value: clock(sun.set.toISOString(), zone) });
    }
    return { lines, note: 'Weather is for the center of the area.' };
}

async function alerts(ctx: Ctx): Promise<Body> {
    const states = [...new Set(ctx.counties.map((c) => c.state))];
    const same = new Set(ctx.counties.map((c) => `0${c.geoid}`));
    const json = await getJson(`https://api.weather.gov/alerts/active?area=${states.join(',')}`);
    const lines: Line[] = [];
    for (const f of json.features) {
        const p = f.properties;
        if (p.status !== 'Actual') continue;
        // An alert with its own outline counts only if the outline touches the area
        const hit = f.geometry
            ? ringsTouch(areaRings(f.geometry), ctx.rings)
            : (p.geocode?.SAME || []).some((code: string) => same.has(code));
        if (!hit) continue;
        const end = p.ends || p.expires;
        lines.push({ label: str(p.event), value: [str(p.headline) || str(p.areaDesc), end ? `until ${clock(end, 'UTC')}` : ''].filter(Boolean).join(', ') });
    }
    return { lines };
}

async function tfrs(ctx: Ctx): Promise<Body> {
    const json = await getJson(TFRS);
    const lines: Line[] = [];
    const seen = new Set<string>();
    for (const f of json.features) {
        if (!f.geometry || !ringsTouch(areaRings(f.geometry), ctx.rings)) continue;
        const id = str(f.properties.NOTAM_KEY).split('-')[0];
        if (seen.has(id)) continue;
        seen.add(id);
        lines.push({ label: `NOTAM ${id}`, value: [str(f.properties.LEGAL), str(f.properties.TITLE)].filter(Boolean).join(': ') });
    }
    return { lines, note: 'Check tfr.faa.gov for times and altitudes before flying.' };
}

async function wildfires(ctx: Ctx): Promise<Body> {
    const [now, past] = await Promise.all([
        query(`${NIFC}/WFIGS_Incident_Locations_Current/FeatureServer/0`, {
            ...within(ctx.rings), returnGeometry: 'true',
            outFields: 'IncidentName,IncidentTypeCategory,IncidentSize,PercentContained,FireDiscoveryDateTime',
        }),
        query(`${NIFC}/InterAgencyFirePerimeterHistory_All_Years_View/FeatureServer/0`, {
            ...within(ctx.rings), outFields: 'INCIDENT,FIRE_YEAR,GIS_ACRES', orderByFields: 'GIS_ACRES DESC',
        }),
    ]);
    const places: Place[] = [];
    const lines: Line[] = now.features.map(({ attributes: a, geometry: g }) => {
        const rx = str(a.IncidentTypeCategory) === 'RX';
        const detail = [
            rx ? 'prescribed burn' : 'wildfire',
            pos(a.IncidentSize) ? `${num(pos(a.IncidentSize))} acres` : 'size not reported',
            a.PercentContained === null || a.PercentContained === undefined ? '' : `${a.PercentContained}% contained`,
            a.FireDiscoveryDateTime ? `found ${day(a.FireDiscoveryDateTime)}` : '',
        ].filter(Boolean).join(', ');
        if (g && g.x !== undefined && g.y !== undefined) {
            places.push({ kind: rx ? 'Prescribed burn' : 'Wildfire', name: str(a.IncidentName), detail, lat: g.y, lon: g.x, inside: true });
        }
        return { label: str(a.IncidentName) || 'Unnamed fire', value: detail };
    });
    // The history has the same fire from more than one agency: keep the largest of each name and year
    const fires = new Map<string, Attrs>();
    past.features.forEach(({ attributes: a }, i) => {
        const name = str(a.INCIDENT).toUpperCase();
        const key = name ? `${name}|${str(a.FIRE_YEAR)}` : `unnamed ${i}`;
        if (!fires.has(key)) fires.set(key, a);
    });
    if (fires.size) {
        lines.push({ label: 'Past fires on record', value: `${num(fires.size)}${past.more ? ' or more' : ''}` });
        for (const a of [...fires.values()].slice(0, 3)) {
            lines.push({ label: `Largest: ${str(a.INCIDENT) || 'unnamed'}`, value: `${str(a.FIRE_YEAR)}, ${num(pos(a.GIS_ACRES))} acres` });
        }
    }
    return { lines, places };
}

async function disasters(ctx: Ctx): Promise<Body> {
    const byId = new Map<number, { title: string; type: string; date: string; counties: Set<string> }>();
    await Promise.all(ctx.counties.map(async (c) => {
        const filter = `fipsStateCode eq '${c.geoid.slice(0, 2)}' and fipsCountyCode eq '${c.geoid.slice(2)}'`;
        const json = await getJson('https://www.fema.gov/api/open/v2/DisasterDeclarationsSummaries?$orderby=declarationDate%20desc&$top=10&$filter=' + encodeURIComponent(filter));
        for (const d of json.DisasterDeclarationsSummaries) {
            const item = byId.get(d.disasterNumber) || { title: str(d.declarationTitle), type: str(d.declarationType), date: day(d.declarationDate), counties: new Set<string>() };
            item.counties.add(c.name);
            byId.set(d.disasterNumber, item);
        }
    }));
    const items = [...byId.entries()].sort((a, b) => b[1].date.localeCompare(a[1].date)).slice(0, 8);
    return { lines: items.map(([id, d]) => ({ label: `${d.date} ${d.type}-${id}`, value: d.title + (ctx.counties.length > 1 ? ` (${[...d.counties].join(', ')})` : '') })), note: 'Most recent declarations that include these counties.' };
}

/**
 * Share of each census tract's residents living inside the area. People are not
 * spread evenly: along a city limit most of a tract's residents are on the city
 * side, so tracts partly inside are split by their 2020 census blocks.
 */
async function tractShares(tracts: Feature[], rings: Ring[]): Promise<Map<string, number>> {
    const shares = new Map<string, number>();
    const split = new Map<string, string[]>();
    for (const { attributes: a, geometry: g } of tracts) {
        const id = str(a.FIPS);
        const pts = g?.rings ? samplePoints(g.rings, 24) : [];
        const share = pts.length ? pts.filter((p) => inRings(p, rings)).length / pts.length : 0;
        shares.set(id, share);
        // The outlines are simplified, so a sliver either way is not a real split
        if (share < 0.995 && /^\d{11}$/.test(id)) split.set(id.slice(0, 5), [...(split.get(id.slice(0, 5)) || []), id.slice(5)]);
    }
    await Promise.all([...split].map(async ([county, ids]) => {
        const blocks = await query(BLOCKS, {
            where: `STATE = '${county.slice(0, 2)}' AND COUNTY = '${county.slice(2)}' AND TRACT IN (${ids.map((i) => `'${i}'`).join(',')}) AND POP100 > 0`,
            outFields: 'TRACT,POP100,INTPTLAT,INTPTLON',
        });
        const count = new Map<string, [number, number]>();
        for (const { attributes: b } of blocks.features) {
            const c = count.get(str(b.TRACT)) || [0, 0];
            c[1] += pos(b.POP100);
            if (inRings([Number(b.INTPTLON), Number(b.INTPTLAT)], rings)) c[0] += pos(b.POP100);
            count.set(str(b.TRACT), c);
        }
        for (const [tract, [inside, all]] of count) if (all) shares.set(county + tract, inside / all);
    }));
    return shares;
}

async function people(ctx: Ctx): Promise<Body> {
    const fields = ['E_TOTPOP', 'E_DAYPOP', 'E_HU', 'E_HH', 'E_AGE65', 'E_AGE17', 'E_DISABL', 'E_NOVEH', 'E_LIMENG', 'E_MOBILE', 'E_POV150', 'E_NOINT'];
    const found = await queryAll(SVI_TRACTS, { ...within(ctx.rings), outFields: ['FIPS', ...fields, 'RPL_THEMES'].join(','), returnGeometry: 'true', maxAllowableOffset: '0.0005' });
    const shares = await tractShares(found.features, ctx.rings);
    const sum: Record<string, number> = {};
    let svi = 0;
    let sviPop = 0;
    for (const { attributes: a } of found.features) {
        const share = shares.get(str(a.FIPS)) || 0;
        for (const f of fields) sum[f] = (sum[f] || 0) + pos(a[f]) * share;
        if (Number(a.RPL_THEMES) >= 0) {
            svi += Number(a.RPL_THEMES) * pos(a.E_TOTPOP) * share;
            sviPop += pos(a.E_TOTPOP) * share;
        }
    }
    if (!sum.E_TOTPOP) return {};
    const about = (n: number) => (n >= 1000 ? num(Math.round(n / 100) * 100) : n >= 100 ? num(Math.round(n / 10) * 10) : num(Math.round(n)));
    const of = (f: string, base: string) => `${about(sum[f])} (${Math.round((100 * sum[f]) / (sum[base] || 1))}%)`;
    const lines = [
        { label: 'Residents', value: `about ${about(sum.E_TOTPOP)}` },
        { label: 'Daytime population', value: `about ${about(sum.E_DAYPOP)}` },
        { label: 'Homes', value: `about ${about(sum.E_HU)}` },
        { label: 'Age 65 and over', value: of('E_AGE65', 'E_TOTPOP') },
        { label: 'Age 17 and under', value: of('E_AGE17', 'E_TOTPOP') },
        { label: 'With a disability', value: of('E_DISABL', 'E_TOTPOP') },
        { label: 'Limited English', value: of('E_LIMENG', 'E_TOTPOP') },
        { label: 'Households with no vehicle', value: of('E_NOVEH', 'E_HH') },
        { label: 'Mobile homes', value: of('E_MOBILE', 'E_HU') },
    ];
    if (sviPop) lines.push({ label: 'CDC social vulnerability', value: `${Math.round((100 * svi) / sviPop)} out of 100 (higher = more vulnerable)` });
    return { lines, note: `Estimates from 2022 census data. Tracts partly inside the area are split by where people lived in the 2020 census.${found.more ? ' The area is too large: some tracts are missing, so the true numbers are higher.' : ''}` };
}

const HAZARDS: Record<string, string> = {
    TRND: 'Tornado', HAIL: 'Hail', SWND: 'Strong wind', LTNG: 'Lightning', ISTM: 'Ice storm', WNTW: 'Winter weather',
    CWAV: 'Cold wave', HWAV: 'Heat wave', IFLD: 'Inland flooding', CFLD: 'Coastal flooding', DRGT: 'Drought', WFIR: 'Wildfire',
    ERQK: 'Earthquake', HRCN: 'Hurricane', LNDS: 'Landslide', TSUN: 'Tsunami', VLCN: 'Volcano', AVLN: 'Avalanche',
};
const RATINGS = ['Very High', 'Relatively High', 'Relatively Moderate', 'Relatively Low', 'Very Low'];

async function risk(ctx: Ctx): Promise<Body> {
    const ids = ctx.counties.map((c) => `'${c.geoid}'`).join(',');
    const found = await query(NRI_COUNTIES, { where: `STCOFIPS IN (${ids})`, outFields: ['STCOFIPS', 'RISK_RATNG', ...Object.keys(HAZARDS).map((h) => `${h}_RISKR`)].join(',') });
    const lines: Line[] = [];
    for (const { attributes: a } of found.features) {
        const county = ctx.counties.find((c) => c.geoid === str(a.STCOFIPS));
        const prefix = ctx.counties.length > 1 && county ? `${county.name}: ` : '';
        lines.push({ label: `${prefix}Overall`, value: str(a.RISK_RATNG) });
        for (const rating of RATINGS.slice(0, 3)) {
            const list = Object.keys(HAZARDS).filter((h) => str(a[`${h}_RISKR`]) === rating).map((h) => HAZARDS[h]);
            if (list.length) lines.push({ label: `${prefix}${rating}`, value: list.join(', ') });
        }
    }
    return { lines, note: 'FEMA rating for the whole county.' };
}

/** Points asked about one by one: about 5% either way, and the same time whatever the size of the area */
const FLOOD_POINTS = 100;

async function flood(ctx: Ctx): Promise<Body> {
    // Downloading the zone shapes of a large county took over 30 seconds; a yes/no
    // question per point takes under a second each, a dozen at a time
    let grid = 10;
    let pts = samplePoints(ctx.rings, grid);
    while (pts.length < FLOOD_POINTS * 0.7 && grid < 40) pts = samplePoints(ctx.rings, (grid += 2));
    if (!pts.length) pts = [ctx.center];
    const multipoint = { geometry: JSON.stringify({ points: pts, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryMultipoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects' };
    const [answers, zones] = await Promise.all([
        inTurn(pts, 12, (p) => getJson(`${FLOOD}/query`, { f: 'json', geometry: `${p[0]},${p[1]}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects', where: "SFHA_TF = 'T'", returnCountOnly: 'true' })
            .then((j) => (Number.isFinite(j.count) ? (j.count > 0 ? 1 : 0) : null)).catch(() => null)),
        query(FLOOD, { ...multipoint, where: "SFHA_TF = 'T'", outFields: 'FLD_ZONE', returnDistinctValues: 'true' }).then((r) => r.features.map((f) => str(f.attributes.FLD_ZONE)).filter(Boolean).sort()).catch(() => [] as string[]),
    ]);
    const known = answers.filter((a): a is 0 | 1 => a !== null);
    if (known.length < pts.length / 2) throw new Error('Too few flood answers');
    const wet = known.filter((a) => a === 1).length;
    if (!wet) {
        const any = await query(FLOOD, { ...within(ctx.rings), outFields: 'FLD_ZONE', resultRecordCount: '1' });
        if (!any.features.length) return {};
    }
    const pct = (100 * wet) / known.length;
    return {
        lines: [
            { label: 'High-risk flood zone', value: !wet ? 'None found at the sample points' : pct < 3 ? 'A small part of the area' : `About ${Math.round(pct)}% of the area` },
            ...(zones.length ? [{ label: 'Zones', value: zones.join(', ') }] : []),
        ],
        note: `High risk = at least a 1% chance of flooding in any year. Checked at ${known.length} evenly spaced points, so small zones can be missed.`,
    };
}

const STRUCTURE_KINDS: { layer: number; kind: string; plural: string }[] = [
    { layer: 50, kind: 'Ambulance', plural: 'Ambulance services' },
    { layer: 51, kind: 'Fire/EMS station', plural: 'Fire and EMS stations' },
    { layer: 53, kind: 'Police station', plural: 'Police stations' },
    { layer: 54, kind: 'Prison or jail', plural: 'Prisons and jails' },
    { layer: 58, kind: 'School', plural: 'Schools' },
    { layer: 56, kind: 'College', plural: 'Colleges' },
];

function structurePlace(f: Feature, kind: string, inside: boolean): Place | null {
    if (f.geometry?.x === undefined || f.geometry.y === undefined) return null;
    const a = f.attributes;
    return { kind, name: str(a.name) || kind, detail: [str(a.address), str(a.city)].filter(Boolean).join(', '), lat: f.geometry.y, lon: f.geometry.x, inside };
}

async function facilities(ctx: Ctx): Promise<Body> {
    const lines: Line[] = [];
    const places: Place[] = [];
    const missing: string[] = [];
    let capped = false;
    const results = await Promise.allSettled(STRUCTURE_KINDS.map((k) => query(`${STRUCTURES}/${k.layer}`, { ...within(ctx.rings), outFields: 'name,address,city', returnGeometry: 'true' })));
    if (results.every((r) => r.status === 'rejected')) throw new Error('Source not available');
    results.forEach((r, i) => {
        const k = STRUCTURE_KINDS[i];
        if (r.status === 'rejected') { missing.push(k.plural.toLowerCase()); return; }
        const found = r.value.features.map((f) => structurePlace(f, k.kind, true)).filter((p): p is Place => !!p);
        places.push(...found.slice(0, PLACES_PER_KIND));
        if (found.length > PLACES_PER_KIND) capped = true;
        if (found.length) lines.push({ label: k.plural, value: `${num(found.length)}${r.value.more ? ' or more' : ''}${found.length <= 6 ? `: ${found.map((p) => p.name).join('; ')}` : ''}` });
    });
    return { lines, places, note: [capped ? `The map shows up to ${PLACES_PER_KIND} of each kind.` : '', missing.length ? `Not available: ${missing.join(', ')}.` : ''].filter(Boolean).join(' ') };
}

async function dams(ctx: Ctx): Promise<Body> {
    const found = await query(DAMS, { ...within(ctx.rings), outFields: 'NAME,OTHER_NAMES,NIDID,HAZARD_POTENTIAL,RIVER_OR_STREAM,NID_HEIGHT,NID_STORAGE', returnGeometry: 'true' });
    if (!found.features.length) return {};
    const count: Record<string, number> = {};
    const places: Place[] = [];
    for (const { attributes: a, geometry: g } of found.features) {
        const hazard = str(a.HAZARD_POTENTIAL) || 'Undetermined';
        count[hazard] = (count[hazard] || 0) + 1;
        if (g?.x === undefined || g.y === undefined) continue;
        places.push({
            kind: 'Dam', name: str(a.NAME) || str(a.OTHER_NAMES) || str(a.NIDID),
            detail: [`${hazard} hazard`, str(a.RIVER_OR_STREAM), pos(a.NID_HEIGHT) ? `${a.NID_HEIGHT} ft high` : '', pos(a.NID_STORAGE) ? `${num(pos(a.NID_STORAGE))} acre-ft` : ''].filter(Boolean).join(', '),
            lat: g.y, lon: g.x, inside: true,
        });
    }
    const high = places.filter((p) => p.detail.startsWith('High hazard'));
    return {
        lines: [
            { label: 'Dams', value: `${num(found.features.length)}${found.more ? ' or more' : ''} (${Object.entries(count).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(', ')})` },
            ...high.slice(0, 10).map((p) => ({ label: p.name, value: p.detail })),
        ],
        places,
        note: 'Hazard is what a failure could cause downstream, not the condition of the dam.',
    };
}

const SITE_TYPES: Record<string, string> = { A: 'Airport', H: 'Heliport', C: 'Seaplane base', G: 'Gliderport', U: 'Ultralight field', B: 'Balloonport' };

async function aviation(ctx: Ctx): Promise<Body> {
    const found = await query(`${NTAD}/NTAD_Aviation_Facilities/FeatureServer/0`, { ...within(ctx.rings), outFields: 'ARPT_ID,ARPT_NAME,SITE_TYPE_CODE,FACILITY_USE_CODE,CITY,ELEV,LAT_DECIMAL,LONG_DECIMAL,ARPT_STATUS' });
    const open = found.features.filter((f) => !str(f.attributes.ARPT_STATUS).startsWith('C'));
    const places = open.map(({ attributes: a }) => ({
        kind: SITE_TYPES[str(a.SITE_TYPE_CODE)] || 'Airfield', name: `${str(a.ARPT_NAME)} (${str(a.ARPT_ID)})`,
        detail: [a.FACILITY_USE_CODE === 'PU' ? 'public use' : 'private use', str(a.CITY), `${num(Number(a.ELEV))} ft`].filter(Boolean).join(', '),
        lat: Number(a.LAT_DECIMAL), lon: Number(a.LONG_DECIMAL), inside: true,
    }));
    const pub = places.filter((p) => p.detail.startsWith('public'));
    const priv = places.filter((p) => !p.detail.startsWith('public'));
    const lines = pub.slice(0, 15).map((p) => ({ label: p.kind, value: `${p.name}, ${p.detail}` }));
    if (priv.length) {
        const heli = priv.filter((p) => p.kind === 'Heliport').length;
        lines.push({ label: 'Private', value: [heli ? `${heli} heliport${heli > 1 ? 's' : ''}` : '', priv.length - heli ? `${priv.length - heli} airfield${priv.length - heli > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ') });
    }
    return { lines, places };
}

async function military(ctx: Ctx): Promise<Body> {
    const found = await query(`${NTAD}/NTAD_Military_Bases/FeatureServer/0`, { ...within(ctx.rings), outFields: 'siteName,siteReportingComponent,siteOperationalStatus' });
    return { lines: found.features.map(({ attributes: a }) => ({ label: str(a.siteName), value: str(a.siteReportingComponent).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() })) };
}

async function power(ctx: Ctx): Promise<Body> {
    const found = await query(POWER, { ...within(ctx.rings), outFields: '*', returnGeometry: 'true' });
    const places: Place[] = found.features.filter((f) => f.geometry?.x !== undefined).map(({ attributes: a, geometry: g }) => ({
        kind: 'Power plant', name: str(a.Plant_Name),
        detail: [str(a.PrimSource), pos(a.Total_MW) ? `${num(pos(a.Total_MW), 1)} MW` : '', str(a.Utility_Na)].filter(Boolean).join(', '),
        lat: g!.y!, lon: g!.x!, inside: true,
    }));
    return { lines: places.slice(0, 20).map((p) => ({ label: p.name, value: p.detail })), places };
}

/** About 300 m: plenty for a range, and answers in under a second instead of 20 */
const ELEVATION_PIXEL = JSON.stringify({ x: 0.003, y: 0.003, spatialReference: { wkid: 4326 } });

async function terrain(ctx: Ctx): Promise<Body> {
    const pts = samplePoints(ctx.rings, 22);
    if (!pts.length) pts.push(ctx.center);
    const json = await getJson(`${ELEVATION}/getSamples`, { f: 'json', geometryType: 'esriGeometryMultipoint', geometry: JSON.stringify({ points: pts, spatialReference: { wkid: 4326 } }), returnFirstValueOnly: 'true', pixelSize: ELEVATION_PIXEL });
    const ft = (json.samples || []).map((s: { value: string }) => parseFloat(s.value) * 3.28084).filter((v: number) => Number.isFinite(v) && v > -2000);
    if (!ft.length) return {};
    ft.sort((a: number, b: number) => a - b);
    return {
        lines: [
            { label: 'Elevation', value: `${num(Math.round(ft[0]))} to ${num(Math.round(ft[ft.length - 1]))} ft` },
            { label: 'Typical', value: `${num(Math.round(ft[Math.floor(ft.length / 2)]))} ft` },
        ],
        note: `From ${ft.length} sample points, so a sharp peak or gully can be missed.`,
    };
}

async function earthquakes(ctx: Ctx): Promise<Body> {
    const start = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const json = await getJson(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${ctx.center[1].toFixed(4)}&longitude=${ctx.center[0].toFixed(4)}&maxradiuskm=100&starttime=${start}&minmagnitude=2&orderby=magnitude&limit=5`);
    return { lines: json.features.map((f: any) => ({ label: `Magnitude ${f.properties.mag.toFixed(1)}`, value: `${f.properties.place}, ${day(f.properties.time)}` })), note: 'Last 30 days, magnitude 2 and up, within 60 miles.' }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

// ---------------------------------------------------------------------------
// Sit Rep catalogs (TAKWERX)
//
// Hospitals, care homes, places, power lines, airspace, road incidents,
// evacuation zones, 911 call feeds and cooling/warming centers come from the
// catalogs TAKWERX publishes for Sit Rep, used with their permission. Their
// rules, which this code keeps:
// - fetch only while a report is being made, never ahead of time
// - check each catalog at most once a day, with its ETag
// - take addresses from the catalogs; only the entry points below are fixed
// - check the format, and fail quietly (section "Not available") if it changed
// - 911 feeds come from the agency itself, at most every 5 minutes
// - the browser never sees these addresses: only this server fetches them
// ---------------------------------------------------------------------------

const MAPDEPOT = 'https://mapdepot.takwerx.org';
const CATALOG = {
    hospitals: `${MAPDEPOT}/iwi/hospitals/hospitals.json.gz`,
    places: `${MAPDEPOT}/sitrep/places/places.json`,
    care: `${MAPDEPOT}/sitrep/care/care.json`,
    power: `${MAPDEPOT}/sitrep/power/power.json`,
    centers: `${MAPDEPOT}/sitrep/centers/catalog.json`,
    calls: `${MAPDEPOT}/sitrep/calls/catalog.json`,
    evac: `${MAPDEPOT}/evaczone/catalog.json`,
    airspace: `${MAPDEPOT}/airaware/airspace/tiles/`,
    roads: 'https://cams.takwerx.org/traffic511/index.json',
};
const RELAY_HOST = 'cams.takwerx.org';
const VIA = 'through Sit Rep catalogs (TAKWERX)';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** Answers kept in memory, oldest dropped first */
const KEPT_MAX = 500;
const MAX_SHAPES = 3000;
/** Points in all power lines together: the report goes to phones too */
const MAX_LINE_POINTS = 6000;

type Kept = { url: string; at: number; etag: string; modified: string; data: unknown };
const kept = new Map<string, Kept>();
const fetching = new Map<string, Promise<unknown>>();
/** When a source with a `wait` last failed */
const failed = new Map<string, number>();

/** For the checks: start again as if nothing had been fetched */
export function forgetKept(): void {
    kept.clear();
    failed.clear();
}

/** Only plain https addresses with a name: a changed catalog can't point this server at itself */
function safeUrl(u: unknown, base?: string): string {
    const url = new URL(str(u), base);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('Unexpected address in a catalog');
    const host = url.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')
        || /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[') || !host.includes('.')) {
        throw new Error('Unexpected address in a catalog');
    }
    return url.toString();
}

/**
 * Fetch JSON (or gzipped JSON) and keep it. Within `fresh` the kept copy is used
 * without asking; after that the source is asked with its ETag / date, so an
 * unchanged file costs a 304. A missing file is kept as null when allowed.
 * `key` keeps answers under one name when the address itself changes with the time.
 * With `wait`, a source that failed is left alone for that long.
 */
async function fetchKept(url: string, opts: { fresh: number; gzip?: boolean; missingOk?: boolean; key?: string; wait?: number }): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const key = opts.key || url;
    const have = kept.get(key);
    if (have && Date.now() - have.at < opts.fresh) {
        kept.delete(key);
        kept.set(key, have);
        return have.data;
    }
    const busy = fetching.get(key);
    if (busy) return busy;
    if (opts.wait && Date.now() - (failed.get(key) ?? -Infinity) < opts.wait) throw new Error('Failed a moment ago, not asked again yet');
    // A kept answer to another address must not be confirmed by its ETag
    const same = have?.url === url ? have : undefined;
    const job = (async () => {
        const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: 'application/json, application/geo+json, application/gzip' };
        if (same?.etag) headers['If-None-Match'] = same.etag;
        if (same?.modified) headers['If-Modified-Since'] = same.modified;
        const res = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
        let data: unknown;
        if (res.status === 304 && same) {
            data = same.data;
        } else if (res.status === 404 && opts.missingOk) {
            data = null;
        } else {
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            if (Number(res.headers.get('content-length') || 0) > MAX_BYTES) throw new Error('Answer too large');
            const raw = Buffer.from(await res.arrayBuffer());
            if (raw.length > MAX_BYTES) throw new Error('Answer too large');
            // A .gz file is gzipped bytes, unless the server already undid it
            const text = opts.gzip && raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw, { maxOutputLength: 4 * MAX_BYTES }).toString('utf8') : raw.toString('utf8');
            data = JSON.parse(text);
        }
        kept.delete(key);
        failed.delete(key);
        kept.set(key, { url, at: Date.now(), etag: res.headers.get('etag') || same?.etag || '', modified: res.headers.get('last-modified') || same?.modified || '', data });
        while (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value as string);
        return data;
    })().catch((err) => {
        if (opts.wait) failed.set(key, Date.now());
        throw err;
    }).finally(() => fetching.delete(key));
    fetching.set(key, job);
    return job;
}

/** The catalog is not laid out the way this version expects */
function expect(ok: unknown, what: string): asserts ok {
    if (!ok) throw new Error(`Unexpected format: ${what}`);
}

const floorTo = (v: number, step: number) => Math.floor(v / step) * step;

/** Tile keys "lat_lon" covering a box, padded by miles */
function tileKeys(bbox: [number, number, number, number], step: number, padMiles = 0): string[] {
    const padLat = padMiles / 69;
    const padLon = padLat / Math.max(0.2, Math.cos((((bbox[1] + bbox[3]) / 2) * Math.PI) / 180));
    const keys: string[] = [];
    for (let lat = floorTo(bbox[1] - padLat, step); lat <= floorTo(bbox[3] + padLat, step); lat += step) {
        for (let lon = floorTo(bbox[0] - padLon, step); lon <= floorTo(bbox[2] + padLon, step); lon += step) keys.push(`${lat}_${lon}`);
    }
    return keys.slice(0, 200);
}

/** Run jobs a few at a time */
async function inTurn<T, R>(items: T[], n: number, job: (item: T) => Promise<R>): Promise<R[]> {
    const out: R[] = Array.from({ length: items.length });
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
        while (next < items.length) {
            const i = next++;
            out[i] = await job(items[i]);
        }
    }));
    return out;
}

/** Rows of the tiles of a manifest-and-tiles pack (places, care, power) that cover the box */
async function packRows(manifestUrl: string, bbox: [number, number, number, number], defaultStep: number): Promise<{ manifest: any; rows: unknown[][] }> { // eslint-disable-line @typescript-eslint/no-explicit-any
    const manifest = await fetchKept(manifestUrl, { fresh: DAY });
    expect(manifest && manifest.format === 1 && manifest.tiles && typeof manifest.tiles === 'object', 'pack manifest');
    const step = Math.max(1, Math.min(10, Number(manifest.tile_degrees) || defaultStep));
    const keys = tileKeys(bbox, step).filter((k) => manifest.tiles[k]);
    const tiles = await inTurn(keys, 6, (k) => {
        // The tile's checksum is part of what is kept, so a new tile is fetched once and an old one never again
        const sha = str(manifest.tiles[k]?.sha256);
        return fetchKept(safeUrl(`tiles/${k}.json.gz`, manifestUrl) + (sha ? `#${sha}` : ''), { fresh: sha ? Infinity : DAY, gzip: true });
    });
    const rows: unknown[][] = [];
    for (const t of tiles) {
        expect(Array.isArray(t), 'pack tile');
        for (const r of t) if (Array.isArray(r)) rows.push(r);
    }
    return { manifest, rows };
}

const inBox = (p: Pt, b: [number, number, number, number]) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
const insideArea = (ctx: Ctx, p: Pt) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && inBox(p, ctx.bbox) && inRings(p, ctx.rings);
const boxesTouch = (a: [number, number, number, number], b: [number, number, number, number]) => !(a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]);

/** Does a line (lon,lat pairs) cross or sit in the area */
function lineTouches(line: Pt[], ctx: Ctx): boolean {
    if (!line.length || !boxesTouch(bounds([line]), ctx.bbox)) return false;
    if (line.some((p) => insideArea(ctx, p))) return true;
    for (const r of ctx.rings) for (let i = 1; i < r.length; i++) {
        for (let j = 1; j < line.length; j++) if (segmentsCross(r[i - 1], r[i], line[j - 1], line[j])) return true;
    }
    return false;
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;
const shapeOf = (kind: string, name: string, detail: string, coords: Pt[], closed: boolean): Shape => ({ kind, name, detail, closed, coords: coords.map(([x, y]) => [round5(x), round5(y)]) });

/** Nearest few places to the center, with miles */
function nearest<T extends { lat: number; lon: number }>(ctx: Ctx, items: T[], n: number, maxMiles: number): { item: T; mi: number }[] {
    return items.map((item) => ({ item, mi: miles(ctx.center, [item.lon, item.lat]) })).filter((x) => x.mi <= maxMiles).sort((a, b) => a.mi - b.mi).slice(0, n);
}

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V'];
const ER: Record<string, string> = { yes: 'ER', basic: 'basic ER', comprehensive: 'comprehensive ER', standby: 'standby ER' };

type Hospital = { name: string; city: string; state: string; lat: number; lon: number; er?: string; trauma?: number; ped?: number; burn?: { name?: string; adult?: boolean; ped?: boolean }; pad?: { charted?: boolean; id?: string } };

function hospitalDetail(h: Hospital): string {
    return [
        ER[str(h.er)] || 'no ER on record',
        ROMAN[Number(h.trauma)] ? `Level ${ROMAN[Number(h.trauma)]} trauma` : '',
        ROMAN[Number(h.ped)] ? `Level ${ROMAN[Number(h.ped)]} pediatric trauma` : '',
        h.burn ? `burn center${h.burn.adult === false ? ' (children)' : h.burn.ped === false ? ' (adults)' : ''}` : '',
        h.pad ? (h.pad.charted && h.pad.id ? `helipad ${str(h.pad.id)}` : 'helipad') : '',
    ].filter(Boolean).join(', ');
}

async function hospitalsUsgs(ctx: Ctx): Promise<Body> {
    const found = await query(`${STRUCTURES}/49`, { ...within(ctx.rings), outFields: 'name,address,city', returnGeometry: 'true' });
    const places = found.features.map((f) => structurePlace(f, 'Hospital', true)).filter((p): p is Place => !!p);
    const lines = places.slice(0, 15).map((p) => ({ label: p.name, value: p.detail }));
    if (!places.length) {
        const near = await query(`${STRUCTURES}/49`, { ...around(ctx.center, 75), outFields: 'name,address,city', returnGeometry: 'true' }).catch(() => null);
        const list = nearest(ctx, (near?.features || []).map((f) => structurePlace(f, 'Hospital', false)).filter((p): p is Place => !!p), 3, 75);
        places.push(...list.map((x) => x.item));
        lines.push({ label: 'Hospitals', value: `None in the area.${list.length ? ` Nearest: ${list.map((x) => `${x.item.name} (${num(x.mi)} mi)`).join('; ')}` : ''}` });
    }
    return { lines, places, source: 'USGS National Map', note: 'The hospital catalog was not available, so this is the shorter USGS list. Call ahead to confirm services.' };
}

async function hospitals(ctx: Ctx): Promise<Body> {
    let data;
    try {
        data = await fetchKept(CATALOG.hospitals, { fresh: DAY, gzip: true });
        expect(data && data.version === 2 && Array.isArray(data.hospitals), 'hospitals');
    } catch (err) {
        console.error('area-report: hospitals catalog:', err instanceof Error ? err.message : err);
        return hospitalsUsgs(ctx);
    }
    const all = (data.hospitals as Hospital[]).filter((h) => h && Number.isFinite(h.lat) && Number.isFinite(h.lon) && h.name);
    const inside = all.filter((h) => insideArea(ctx, [h.lon, h.lat]))
        .sort((a, b) => (Number(a.trauma) || 9) - (Number(b.trauma) || 9) || a.name.localeCompare(b.name));
    const place = (h: Hospital, isIn: boolean): Place => ({ kind: 'Hospital', name: str(h.name), detail: [hospitalDetail(h), str(h.city)].filter(Boolean).join(', '), lat: h.lat, lon: h.lon, inside: isIn });
    const lines: Line[] = inside.slice(0, 15).map((h) => ({ label: str(h.name), value: `${str(h.city)}: ${hospitalDetail(h)}` }));
    if (inside.length > 15) lines.push({ label: 'And', value: `${inside.length - 15} more (Show on map lists them all)` });
    const places = inside.map((h) => place(h, true));
    if (!inside.some((h) => h.er)) {
        const near = nearest(ctx, all.filter((h) => h.er && !inside.includes(h)), 3, 150);
        lines.unshift({ label: inside.length ? 'No ER in the area. Nearest with an ER' : 'None in the area. Nearest with an ER', value: near.length ? near.map((x) => `${x.item.name}, ${x.item.city} (${num(x.mi)} mi)`).join('; ') : 'none within 150 mi' });
        places.push(...near.map((x) => place(x.item, false)));
    }
    if (!inside.some((h) => Number(h.trauma) === 1 || Number(h.trauma) === 2)) {
        const near = nearest(ctx, all.filter((h) => Number(h.trauma) === 1 || Number(h.trauma) === 2), 1, 250)[0];
        if (near) {
            lines.push({ label: 'Nearest Level I or II trauma center', value: `${near.item.name}, ${near.item.city} (${num(near.mi)} mi)` });
            if (!places.some((p) => p.name === near.item.name && p.lat === near.item.lat)) places.push(place(near.item, false));
        }
    }
    return {
        lines, places,
        source: `CMS, HHS, HIFLD and state agencies, ${VIA}`,
        note: ['Straight-line distances from the center of the area. Call ahead to confirm services.', str(data.credit)].filter(Boolean).join(' '),
    };
}

async function care(ctx: Ctx): Promise<Body> {
    const { manifest, rows } = await packRows(CATALOG.care, ctx.bbox, 2);
    const kinds: Record<string, { label: string; kind: string; places: Place[] }> = {
        care: { label: 'Nursing homes', kind: 'Nursing home', places: [] },
        dialysis: { label: 'Dialysis centers', kind: 'Dialysis', places: [] },
    };
    for (const r of rows) {
        const [kind, name, lat, lon, address, city, , phone, detail] = r;
        const k = kinds[str(kind)];
        if (!k || !insideArea(ctx, [Number(lon), Number(lat)])) continue;
        k.places.push({ kind: k.kind, name: str(name), detail: [str(detail), str(address), str(city), str(phone)].filter(Boolean).join(', '), lat: Number(lat), lon: Number(lon), inside: true });
    }
    const lines: Line[] = [];
    for (const k of Object.values(kinds)) {
        if (!k.places.length) continue;
        k.places.sort((a, b) => a.name.localeCompare(b.name));
        lines.push({ label: k.label, value: `${num(k.places.length)}${k.places.length <= 8 ? `: ${k.places.map((p) => p.name).join('; ')}` : ''}` });
    }
    return {
        lines, places: Object.values(kinds).flatMap((k) => k.places),
        source: `CMS Care Compare, ${VIA}`,
        note: ['People here may need help to leave and power for equipment.', str(manifest.credit)].filter(Boolean).join(' '),
    };
}

const PLACE_KINDS: Record<string, [string, string]> = {
    urgent: ['Urgent care', 'Urgent care'], pharmacy: ['Pharmacies', 'Pharmacy'], fuel: ['Fuel stations', 'Fuel'],
    grocery: ['Grocery stores', 'Grocery'], animal: ['Animal shelters', 'Animal shelter'], fair: ['Fairgrounds and rodeo grounds', 'Fairgrounds'],
    equestrian: ['Equestrian facilities', 'Equestrian'],
};

async function supplies(ctx: Ctx): Promise<Body> {
    const { manifest, rows } = await packRows(CATALOG.places, ctx.bbox, 2);
    const kinds = new Map<string, Place[]>();
    for (const r of rows) {
        const [cat, name, lat, lon, address, city, , phone] = r;
        if (!insideArea(ctx, [Number(lon), Number(lat)])) continue;
        const key = str(cat);
        const list = kinds.get(key) || [];
        list.push({ kind: (PLACE_KINDS[key] || [key, key])[1], name: str(name), detail: [str(address), str(city), str(phone)].filter(Boolean).join(', '), lat: Number(lat), lon: Number(lon), inside: true });
        kinds.set(key, list);
    }
    const order = [...Object.keys(PLACE_KINDS), ...[...kinds.keys()].filter((k) => !PLACE_KINDS[k]).sort()];
    const lines: Line[] = [];
    const places: Place[] = [];
    for (const key of order) {
        const list = (kinds.get(key) || []).sort((a, b) => a.name.localeCompare(b.name));
        if (!list.length) continue;
        lines.push({ label: (PLACE_KINDS[key] || [key])[0], value: `${num(list.length)}${list.length <= 6 ? `: ${list.map((p) => p.name).join('; ')}` : ''}` });
        places.push(...list.slice(0, PLACES_PER_KIND));
    }
    const capped = order.some((k) => (kinds.get(k)?.length || 0) > PLACES_PER_KIND);
    return {
        lines, places,
        source: `Overture Maps places, ${VIA}`,
        note: ['From a business listing, so some may have closed. Call ahead.', capped ? `The map shows up to ${PLACES_PER_KIND} of each kind.` : '', str(manifest.credit)].filter(Boolean).join(' '),
    };
}

async function powerLines(ctx: Ctx): Promise<Body> {
    const { manifest, rows } = await packRows(CATALOG.power, ctx.bbox, 1);
    const seen = new Set<string>();
    const kv = new Map<string, number>();
    const operators = new Map<string, number>();
    const found: { kv: number; shape: Shape }[] = [];
    let count = 0;
    for (const r of rows) {
        const [id, volts, operator, , flat] = r;
        if (!Array.isArray(flat) || flat.length < 4 || seen.has(str(id))) continue;
        const line: Pt[] = [];
        for (let i = 0; i + 1 < flat.length; i += 2) line.push([Number(flat[i]), Number(flat[i + 1])]);
        if (!lineTouches(line, ctx)) continue;
        seen.add(str(id));
        count++;
        const v = str(volts).split(/[;,]/)[0].trim();
        const label = parseFloat(v) > 0 ? `${v} kV` : 'voltage not recorded';
        kv.set(label, (kv.get(label) || 0) + 1);
        if (str(operator)) operators.set(str(operator), (operators.get(str(operator)) || 0) + 1);
        // Drawn more simply: a point only every ~50 m along the line, ends kept
        const simple = line.filter((p, i) => i === 0 || i === line.length - 1 || Math.abs(p[0] - line[i - 1][0]) + Math.abs(p[1] - line[i - 1][1]) > 0.0005);
        found.push({ kv: parseFloat(v) || 0, shape: shapeOf('Power line', label, str(operator), simple, false) });
    }
    // Highest voltage first, so if the map can't show them all it shows the big ones
    found.sort((a, b) => b.kv - a.kv);
    const shapes: Shape[] = [];
    let points = 0;
    for (const f of found) {
        if (shapes.length >= MAX_SHAPES || points + f.shape.coords.length > MAX_LINE_POINTS) break;
        shapes.push(f.shape);
        points += f.shape.coords.length;
    }
    if (!count) return {};
    const volts = [...kv.entries()].sort((a, b) => (parseFloat(b[0]) || -1) - (parseFloat(a[0]) || -1));
    return {
        lines: [
            { label: 'Line segments', value: num(count) },
            { label: 'By voltage', value: volts.map(([k, n]) => `${k}: ${n}`).join(', ') },
            ...(operators.size ? [{ label: 'Operators on record', value: [...operators.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => k).join(', ') }] : []),
        ],
        shapes,
        source: `OpenStreetMap through Overture Maps, ${VIA}`,
        note: ['Transmission and distribution lines as mapped; small local lines are often missing.', count > shapes.length ? `The map shows ${num(shapes.length)} of them.` : '', str(manifest.credit) || '© OpenStreetMap contributors (ODbL).'].filter(Boolean).join(' '),
    };
}

const AIRSPACE_KINDS: Record<string, string> = {
    CLASS_B: 'Class B airspace', CLASS_C: 'Class C airspace', CLASS_D: 'Class D airspace', MOA: 'Military operations area',
    RESTRICTED: 'Restricted area', PROHIBITED: 'Prohibited area', WARNING: 'Warning area', ALERT: 'Alert area',
};

function altitude(val: unknown, uom: unknown, code: unknown): string {
    const v = Number(val);
    if (val === null || val === undefined || !Number.isFinite(v)) return '';
    if (str(uom) === 'FL') return `FL${v}`;
    if (v === 0 || str(code) === 'SFC') return 'surface';
    return `${num(v)} ft ${str(code) === 'HEI' ? 'AGL' : str(code) || 'MSL'}`;
}

async function airspace(ctx: Ctx): Promise<Body> {
    const tiles = await inTurn(tileKeys(ctx.bbox, 1), 6, (k) => fetchKept(safeUrl(`${k}.json.gz`, CATALOG.airspace), { fresh: DAY, gzip: true, missingOk: true }));
    const found = new Map<string, { kind: string; name: string; alt: string; rings: Ring[] }>();
    for (const t of tiles) {
        if (t === null) continue;
        expect(t && Array.isArray(t.features), 'airspace tile');
        for (const f of t.features as Feature[]) {
            const a = f.attributes || {};
            const kind = AIRSPACE_KINDS[str(a.LOCALTYPE_TXT)];
            const rings = f.geometry?.rings;
            if (!kind || !rings?.length) continue;
            const name = str(a.NAME_TXT) || str(a.IDENT_TXT) || kind;
            const alt = [altitude(a.DISTVERTLOWER_VAL, a.DISTVERTLOWER_UOM, a.DISTVERTLOWER_CODE), altitude(a.DISTVERTUPPER_VAL, a.DISTVERTUPPER_UOM, a.DISTVERTUPPER_CODE)].filter(Boolean).join(' to ');
            // The same airspace can be in more than one tile
            const key = `${kind}|${name}|${alt}`;
            const item = found.get(key) || { kind, name, alt, rings: [] };
            item.rings.push(...rings);
            found.set(key, item);
        }
    }
    const hits = [...found.values()].filter((x) => ringsTouch(x.rings, ctx.rings)).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
    const shapes: Shape[] = [];
    for (const h of hits) for (const r of h.rings) if (shapes.length < MAX_SHAPES) shapes.push(shapeOf(h.kind, h.name, h.alt, r, true));
    return {
        lines: hits.slice(0, 25).map((h) => ({ label: h.kind, value: [h.name, h.alt].filter(Boolean).join(', ') })),
        shapes,
        source: `FAA data, ${VIA}`,
        note: 'Class E airspace is left out. FAA data; this plugin is not endorsed by the FAA. Check current charts and NOTAMs before flying.',
    };
}

// ---------------------------------------------------------------------------
// Local sources: layers a county or city publishes itself
//
// Read straight from the agency, only when a report covers that county. Many
// agencies use Esri's standard emergency layers (RoadClosures_public,
// NoticesAndEvacuations_public, Resources_public). For those, adding a county
// means adding an entry here with the addresses; the field names are the same.
//
// Only add layers the agency publishes for the public, and never one with names
// of private people or with home addresses. Only the fields named below are asked for.
// ---------------------------------------------------------------------------

type Reference = {
    /** What one is called on the map, and several in the report */
    kind: string; plural: string;
    agency: string;
    /** Layer address, with the layer number */
    url: string;
    /** Field that names it, with text to put in front ("Siren 10") */
    name: string; prefix?: string;
    /** More fields to show */
    detail?: string[];
    /** List the names in the report, not only the number */
    list?: boolean;
};
type Local = {
    /** Census county code (state + county) */
    county: string; st: string;
    agency: string;
    zone: string;
    /** Service addresses (Esri's standard emergency layers), without a layer number */
    roads?: string;
    evac?: string;
    resources?: string;
    reference?: Reference[];
};

const SALINE_KS = 'https://services2.arcgis.com/cuBVqVP04yYSBGZ9/arcgis/rest/services';
const LOCAL: Local[] = [
    {
        county: '20169', st: 'KS', agency: 'Saline County, KS', zone: 'America/Chicago',
        roads: `${SALINE_KS}/RoadClosures_public_18ffb62fec7a4d2c83525b948f032a22/FeatureServer`,
        evac: `${SALINE_KS}/NoticesAndEvacuations_public_ef27687337404921a7c3fa1d89c5cd02/FeatureServer`,
        resources: `${SALINE_KS}/Resources_public_ef27687337404921a7c3fa1d89c5cd02/FeatureServer`,
        reference: [
            { kind: 'Fire district', plural: 'Fire districts', agency: 'Saline County, KS', url: `${SALINE_KS}/Rural_Fire_Districts/FeatureServer/0`, name: 'LABEL', list: true },
            { kind: 'Outdoor siren', plural: 'Outdoor warning sirens', agency: 'Saline County, KS', url: `${SALINE_KS}/SIRENS/FeatureServer/0`, name: 'SITE_NUM', prefix: 'Siren', detail: ['ADDRESS', 'LOCATION', 'SITE_CITY'] },
            { kind: 'Levee', plural: 'Levee sections', agency: 'City of Salina, KS', url: 'https://services.arcgis.com/a2nS8siweXHvPShD/arcgis/rest/services/LeveeSystem/FeatureServer/0', name: 'Type' },
            { kind: 'Storm pump', plural: 'Storm water pumps', agency: 'City of Salina, KS', url: 'https://gis.salina.org/arcgis/rest/services/Utilities/MapServer/12', name: 'ID', detail: ['NAME'] },
        ],
    },
];
const LOCAL_MS = 5 * MINUTE;
/** Work announced this far ahead is listed too */
const SOON = 7 * DAY;

const localSources = (ctx: Ctx) => LOCAL.filter((l) => ctx.counties.some((c) => c.geoid === l.county));

/** What a layer has in the area's box; throws if the agency does not answer or not in full */
async function localLayer(ctx: Ctx, layer: string, fields: string, fresh = LOCAL_MS): Promise<Feature[]> {
    const params = new URLSearchParams({
        f: 'json', where: '1=1', outFields: fields, returnGeometry: 'true', outSR: '4326', geometryPrecision: '5',
        geometry: ctx.bbox.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    });
    const json = await fetchKept(`${safeUrl(`${layer}/query`)}?${params}`, { fresh });
    expect(json && Array.isArray(json.features) && json.exceededTransferLimit !== true, 'local layer');
    return json.features;
}

const localDay = (v: unknown, zone: string) => (Number(v) > 0 ? new Date(Number(v)).toLocaleDateString('en-US', { timeZone: zone, month: 'short', day: 'numeric', year: 'numeric' }) : '');

/** Not started (and not soon), ended, or switched off by the agency */
function notNow(a: Attrs, start: string, end: string): boolean {
    const now = Date.now();
    return str(a.activeincid) === 'No' || pos(a[start]) > now + SOON || (pos(a[end]) > 0 && pos(a[end]) < now);
}

/** Agencies try a new layer with an entry called "test" and leave it there */
const isTest = (name: unknown) => /^test(ing)?[\s\d.!-]*$/i.test(str(name));

/** A place to tap on a line: its middle, or a corner that is inside the area */
function tapPoint(ctx: Ctx, line: Pt[]): Pt {
    const mid: Pt = line.length === 2 ? [(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2] : line[Math.floor(line.length / 2)];
    return insideArea(ctx, mid) ? mid : line.find((p) => insideArea(ctx, p)) || mid;
}

type LocalRoads = { places: Place[]; shapes: Shape[]; agencies: string[]; missing: string[] };

async function localRoads(ctx: Ctx): Promise<LocalRoads> {
    const out: LocalRoads = { places: [], shapes: [], agencies: [], missing: [] };
    await Promise.all(localSources(ctx).map(async (l) => {
        if (!l.roads) return;
        const common = 'street,description,starttime,endtime,activeincid';
        const answers = await Promise.allSettled([
            localLayer(ctx, `${l.roads}/0`, `${common},reason,accessallowed`),
            localLayer(ctx, `${l.roads}/1`, `${common},reason,accessallowed,laneimpact,direction,altroute`),
            localLayer(ctx, `${l.roads}/2`, common),
        ]);
        if (answers.some((a) => a.status === 'rejected')) out.missing.push(l.agency);
        if (answers.every((a) => a.status === 'rejected')) return;
        out.agencies.push(l.agency);
        answers.forEach((answer, layer) => {
            if (answer.status === 'rejected') return;
            for (const { attributes: a, geometry } of answer.value) {
                if (notNow(a, 'starttime', 'endtime') || isTest(a.street) || isTest(a.description)) continue;
                const lines = geometry?.paths?.filter((line) => line.length > 1 && lineTouches(line, ctx)) || [];
                const at: Pt | null = layer === 0 ? [Number(geometry?.x), Number(geometry?.y)] : lines[0] ? tapPoint(ctx, lines[0]) : null;
                if (!at || (layer === 0 && !insideArea(ctx, at))) continue;
                const impact = str(a.laneimpact);
                const about = str(a.description).replace(/\s+/g, ' ').replace(/\.$/, '').slice(0, 300);
                // The form can say "one lane" while the description says the road is closed: believe the worse one
                const shut = /^(the )?(road|street|bridge)?\s*(is |will be )?closed\b/i.test(about);
                const kind = layer === 2 ? 'Detour' : impact && impact !== 'All Lanes' && !shut ? 'Lane closure' : 'Road closure';
                const name = str(a.street) || (layer === 0 ? 'Road block' : kind);
                const [from, to] = [localDay(a.starttime, l.zone), localDay(a.endtime, l.zone)];
                const detail = [
                    shut ? '' : impact === 'Alternating One Way' ? 'one lane, alternating traffic' : impact.toLowerCase(), str(a.direction).toLowerCase(), str(a.reason).toLowerCase(),
                    str(a.accessallowed) ? `access: ${str(a.accessallowed).toLowerCase()}` : '', about,
                    str(a.altroute) ? `alternate route: ${str(a.altroute).slice(0, 200)}` : '',
                    pos(a.starttime) > Date.now() ? `starts ${from}${to ? `, until ${to}` : ''}` : to ? `until ${to}` : from ? `since ${from}` : '', l.agency,
                ].filter(Boolean).join(', ');
                out.places.push({ kind, name, detail, lat: at[1], lon: at[0], inside: true });
                for (const line of lines) if (out.shapes.length < MAX_SHAPES) out.shapes.push(shapeOf(kind, name, detail, line, false));
            }
        });
    }));
    return out;
}

/** Names for the codes in Esri's standard evacuation layer */
const EVAC_TYPES: Record<string, string> = {
    'Level 3': 'Mandatory evacuation order', 'Level 2': 'Evacuation warning', 'Level 1': 'Advisory notice',
    'Voluntary Evacuation': 'Voluntary evacuation', 'Shelter in Place': 'Shelter in place', Clear: 'Lifted', 'No Evacuation Order': 'None',
};

const GOODS: [string, string][] = [['water', 'water'], ['ice', 'ice'], ['food', 'food'], ['tarps', 'tarps'], ['sandbags', 'sandbags'], ['hygiene', 'hygiene items'], ['medical', 'medical items'], ['comfortkits', 'comfort kits'], ['supportservices', 'support services'], ['petcollection', 'pet collection']];
const SHELTER_FACTS: [string, string][] = [['allowpets', 'pets allowed'], ['largeanimal', 'large animals'], ['handicap', 'wheelchair accessible'], ['functionalneeds', 'functional needs'], ['backpower', 'generator'], ['warmingcenter', 'warming center'], ['coolingcenter', 'cooling center']];

/** Open shelters and supply points. Contact names and numbers in the layer are not asked for. */
async function shelters(ctx: Ctx): Promise<Body> {
    const places: Place[] = [];
    const agencies: string[] = [];
    const missing: string[] = [];
    const open = (a: Attrs) => str(a.status) === 'Open' && str(a.publicview) !== 'No';
    const yes = (a: Attrs, list: [string, string][]) => list.filter(([k]) => str(a[k]) === 'Yes').map(([, text]) => text).join(', ');
    await Promise.all(localSources(ctx).map(async (l) => {
        if (!l.resources) return;
        const [points, homes] = await Promise.allSettled([
            localLayer(ctx, `${l.resources}/0`, `name,fulladdr,status,publicview,notes,operhours,${GOODS.map(([k]) => k).join(',')}`),
            localLayer(ctx, `${l.resources}/1`, `facname,fulladdr,agency,status,publicview,capacity,numbeds,occupancy,operhours,accessres,opendate,closedate,${SHELTER_FACTS.map(([k]) => k).join(',')}`),
        ]);
        if (points.status === 'rejected' || homes.status === 'rejected') missing.push(l.agency);
        agencies.push(l.agency);
        const add = (f: Feature, kind: string, name: string, facts: string[]) => {
            const at: Pt = [Number(f.geometry?.x), Number(f.geometry?.y)];
            if (!open(f.attributes) || isTest(name) || !insideArea(ctx, at)) return;
            places.push({ kind, name: name || kind, detail: [str(f.attributes.fulladdr), ...facts, str(f.attributes.operhours) ? `hours: ${str(f.attributes.operhours)}` : '', l.agency].filter(Boolean).join(', '), lat: at[1], lon: at[0], inside: true });
        };
        if (homes.status === 'fulfilled') for (const f of homes.value) {
            const a = f.attributes;
            if (notNow(a, 'opendate', 'closedate') || pos(a.opendate) > Date.now()) continue;
            add(f, 'Shelter', str(a.facname), [str(a.agency) ? `run by ${str(a.agency)}` : '', pos(a.capacity) ? `capacity ${num(pos(a.capacity))}` : '', pos(a.numbeds) ? `${num(pos(a.numbeds))} beds available` : '', pos(a.occupancy) ? `${num(pos(a.occupancy))} people there now` : '', yes(a, SHELTER_FACTS), str(a.accessres) ? `restrictions: ${str(a.accessres)}` : '']);
        }
        if (points.status === 'fulfilled') for (const f of points.value) add(f, 'Supply point', str(f.attributes.name), [yes(f.attributes, GOODS), str(f.attributes.notes).slice(0, 200)]);
    }));
    const who = agencies.sort().join('; ');
    return {
        lines: [
            ...places.slice(0, 20).map((p) => ({ label: p.kind, value: `${p.name} (${p.detail})` })),
            ...(places.length > 20 ? [{ label: 'More', value: `${num(places.length - 20)} more on the map` }] : []),
            ...(missing.length ? [{ label: 'Incomplete', value: `${missing.join(', ')} did not answer in full, so places may be missing here` }] : []),
        ],
        places,
        none: `None listed as open by ${who}`,
        source: who,
        note: 'From the list the agency publishes. Confirm with them before sending people.',
    };
}

/** Sirens, fire districts, levees and the like from the county's and cities' own maps */
async function localResources(ctx: Ctx): Promise<Body> {
    const refs = localSources(ctx).flatMap((l) => l.reference || []);
    const answers = await Promise.allSettled(refs.map((ref) => localLayer(ctx, ref.url, [...new Set([ref.name, ...(ref.detail || [])])].join(','), DAY)));
    if (answers.every((a) => a.status === 'rejected')) throw new Error('No local source answered');
    const lines: Line[] = [];
    const places: Place[] = [];
    const shapes: Shape[] = [];
    const agencies = new Set<string>();
    answers.forEach((answer, i) => {
        const ref = refs[i];
        if (answer.status === 'rejected') {
            lines.push({ label: ref.plural, value: 'not available right now' });
            return;
        }
        const names: string[] = [];
        let count = 0;
        for (const { attributes: a, geometry } of answer.value) {
            const own = str(a[ref.name]);
            const name = own ? [ref.prefix, own].filter(Boolean).join(' ') : ref.kind;
            const detail = [...(ref.detail || []).map((k) => str(a[k])), ref.agency].filter(Boolean).join(', ');
            const at: Pt = [Number(geometry?.x), Number(geometry?.y)];
            const paths = geometry?.paths?.filter((line) => lineTouches(line, ctx)) || [];
            const rings = geometry?.rings && ringsTouch(geometry.rings, ctx.rings) ? geometry.rings : [];
            if (geometry && 'x' in geometry && insideArea(ctx, at)) places.push({ kind: ref.kind, name, detail, lat: at[1], lon: at[0], inside: true });
            else if (!paths.length && !rings.length) continue;
            for (const line of paths) if (shapes.length < MAX_SHAPES) shapes.push(shapeOf(ref.kind, name, detail, line, false));
            for (const ring of rings) if (shapes.length < MAX_SHAPES) shapes.push(shapeOf(ref.kind, name, detail, ring, true));
            count++;
            if (own) names.push(own);
        }
        if (!count) return;
        agencies.add(ref.agency);
        const uniq = [...new Set(names)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
        lines.push({ label: ref.plural, value: ref.list ? `${uniq.slice(0, 40).join(', ')}${uniq.length > 40 ? ` and ${uniq.length - 40} more` : ''}` : num(count) });
    });
    return { lines, places, shapes, source: [...agencies].sort().join('; ') || [...new Set(refs.map((r) => r.agency))].join('; '), note: 'Names are as the agency publishes them.' };
}

const ROAD_KINDS: Record<string, string> = { closure: 'Road closure', crash: 'Crash', hazard: 'Hazard', lanes: 'Lane closure', roadwork: 'Roadwork', detour: 'Detour', info: 'Road information' };
const ROAD_ORDER = ['closure', 'crash', 'hazard', 'lanes', 'roadwork', 'detour', 'info'];

/** The state's own incidents. null = this state has no feed */
async function stateRoads(ctx: Ctx): Promise<{ places: Place[]; agencies: Set<string> } | null> {
    const index = await fetchKept(CATALOG.roads, { fresh: MINUTE });
    expect(index && index.states && typeof index.states === 'object', 'road index');
    const states = [...new Set(ctx.counties.map((c) => c.state))].filter((s) => index.states[s]?.file);
    if (!states.length) return null;
    const files = await Promise.all(states.map((s) => fetchKept(safeUrl(index.states[s].file, CATALOG.roads), { fresh: MINUTE })));
    const places: Place[] = [];
    const agencies = new Set<string>();
    for (const f of files) {
        expect(f && Array.isArray(f.features), 'road file');
        for (const ft of f.features) {
            const c = ft?.geometry?.type === 'Point' ? ft.geometry.coordinates : null;
            if (!Array.isArray(c) || !insideArea(ctx, [Number(c[0]), Number(c[1])])) continue;
            const p = ft.properties || {};
            const agency = str(p.agency);
            if (agency) agencies.add(agency);
            places.push({
                kind: ROAD_KINDS[str(p.kind)] || 'Road information',
                name: [str(p.where), str(p.headline)].filter(Boolean).join(': ') || 'Road incident',
                detail: [str(p.details) !== str(p.headline) ? str(p.details) : '', agency, p.reported ? `reported ${day(p.reported)}` : ''].filter(Boolean).join(', '),
                lat: Number(c[1]), lon: Number(c[0]), inside: true,
            });
        }
    }
    return { places, agencies };
}

async function roads(ctx: Ctx): Promise<Body> {
    const [answer, local] = await Promise.all([stateRoads(ctx).then((value) => ({ value, error: null }), (error: unknown) => ({ value: null, error })), localRoads(ctx)]);
    // With a local list, a state feed that fails costs only the state's part
    if (answer.error && !local.agencies.length) throw answer.error;
    if (!answer.value && !answer.error && !local.agencies.length && !local.missing.length) return { none: 'No traveler information feed for this state' };
    const places = [...local.places, ...(answer.value?.places || [])];
    const agencies = new Set([...(answer.value?.agencies || []), ...local.agencies]);
    const missing = [...local.missing, ...(answer.error ? ['State traveler information'] : [])];
    const gaps = missing.length ? [{ label: 'Incomplete', value: `${missing.join(', ')} did not answer in full, so closures may be missing here` }] : [];
    const rank = (p: Place) => ROAD_ORDER.indexOf(Object.keys(ROAD_KINDS).find((k) => ROAD_KINDS[k] === p.kind) || 'info');
    places.sort((a, b) => rank(a) - rank(b));
    const counts = ROAD_ORDER.map((k) => [ROAD_KINDS[k], places.filter((p) => p.kind === ROAD_KINDS[k]).length] as const).filter(([, n]) => n);
    const listed = places.filter((p) => rank(p) < 6).slice(0, 12);
    return {
        lines: places.length ? [
            { label: 'Incidents', value: counts.map(([k, n]) => `${k.toLowerCase()} ${n}`).join(', ') },
            ...listed.map((p) => ({ label: p.kind, value: local.places.includes(p) ? `${p.name} (${p.detail})` : `${p.name} (${p.detail.split(', ').filter((x) => agencies.has(x)).join(', ') || 'state agency'})` })),
            ...gaps,
        ] : gaps,
        places,
        shapes: local.shapes,
        source: [...local.agencies.sort(), `${answer.value?.agencies.size ? [...answer.value.agencies].sort().join(', ') : 'State traveler information'}, ${VIA}`].join('; '),
        note: `From ${local.agencies.length ? "the county's own closure list and " : ''}each state's traveler information system. Check it before sending people.${local.agencies.length ? ' Closures past their listed end date are left out.' : ''}`,
    };
}

// --- Evacuation zones -------------------------------------------------------

type EvacFeed = { publisher: string; url: string; layer: number; where: string; status_field: string; name_field: string; /** Read from the agency (LOCAL), not from a catalog */ local?: Local };
/** "also" lists more feeds for the same state: they carry orders the first one may not have */
type EvacSource = EvacFeed & { id: string; title: string; st: string; kind: string; refresh_min?: number; bounds?: number[]; also?: EvacFeed[] };

/** Is this the TAKWERX relay for Genasys Protect, which may only be filtered by state */
const isRelay = (f: EvacFeed) => new URL(f.url).hostname === RELAY_HOST;

/** The name to credit next to the zones */
const evacCredit = (f: EvacFeed, src: EvacSource) => (f.publisher === 'Genasys' ? 'Genasys Protect' : str(f.publisher) || str(src.title));

/** One zone has a long name in one feed and a short one in another: US-CA-XTU-PVL-E044 is PVL-E044 */
const shortZone = (id: string) => id.replace(/^US-[A-Z]{2}-(?:[A-Z]{3}-(?=.))?/, '');

const OREGON_LEVELS = ['', 'Level 1 (Be ready)', 'Level 2 (Be set)', 'Level 3 (Go now)'];
const OLD_ZONE = 7 * DAY;

/** When a zone was last changed, if the feed says */
function zoneTime(a: Record<string, unknown>): number {
    for (const k of ['last_updated', 'last_update', 'last_edited_date', 'EditDate']) {
        const v = a[k];
        const t = typeof v === 'number' ? v : Date.parse(str(v).replace(' ', 'T'));
        if (t > 0) return t;
    }
    return NaN;
}

async function evacZones(ctx: Ctx): Promise<Body> {
    const locals = localSources(ctx).filter((l) => l.evac);
    let cat: { format?: number; sources?: unknown } | null = null;
    let noCatalog = false;
    try {
        cat = await fetchKept(CATALOG.evac, { fresh: DAY });
        expect(cat && cat.format === 1 && Array.isArray(cat.sources), 'evacuation catalog');
    } catch (err) {
        // With a local feed, a missing catalog costs only the catalog's part
        if (!locals.length) throw err;
        noCatalog = true;
    }
    const sources = (noCatalog ? [] : cat!.sources as EvacSource[]).filter((s) => s && s.url && s.st);
    const states = [...new Set(ctx.counties.map((c) => c.state))];
    const jobs: { src: EvacSource; feed: EvacFeed; where: string }[] = [];
    for (const l of locals) {
        const feed: EvacFeed = { publisher: l.agency, url: l.evac!, layer: 0, where: "publicview = 'Yes' AND activeincid = 'Yes'", status_field: 'evactype', name_field: 'incidentnm', local: l };
        jobs.push({ src: { ...feed, id: l.county, title: l.agency, st: l.st, kind: 'live' }, feed, where: feed.where });
    }
    for (const st of states) {
        const own = sources.filter((s) => s.st === st && (!Array.isArray(s.bounds) || s.bounds.length !== 4
            // Catalog bounds are [south, west, north, east]
            || boxesTouch([Number(s.bounds[1]), Number(s.bounds[0]), Number(s.bounds[3]), Number(s.bounds[2])], ctx.bbox)));
        if (own.length) {
            for (const s of own) for (const f of [s, ...(Array.isArray(s.also) ? s.also : [])]) if (f && f.url) jobs.push({ src: s, feed: f, where: str(f.where) || '1=1' });
        } else {
            // States without their own entry: the relay's "other states" entry, asked for this state only
            const other = sources.find((s) => s.st === 'US' && isRelay(s));
            if (other && /^[A-Z]{2}$/.test(st)) jobs.push({ src: other, feed: other, where: `state_abbr = '${st}'` });
        }
    }
    if (!jobs.length) return {};
    const answers = await Promise.allSettled(jobs.map(async ({ src, feed, where }) => {
        const relay = isRelay(feed);
        const params = new URLSearchParams({ f: 'json', where, outFields: feed.local ? 'incidentnm,zonename,evactype,startdate,enddate,activeincid,EditDate' : '*', returnGeometry: 'true', outSR: '4326' });
        // Only public agency services get the area: the relay takes nothing but the state
        if (!relay) for (const [k, v] of Object.entries({ geometry: ctx.bbox.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects' })) params.set(k, v);
        const live = src.kind === 'live';
        const json = await fetchKept(`${safeUrl(`${feed.url.replace(/\/+$/, '')}/${Number(feed.layer) || 0}/query`)}?${params}`, { fresh: relay ? MINUTE : live ? Math.max(1, Number(src.refresh_min) || 5) * MINUTE : DAY });
        expect(json && Array.isArray(json.features), 'evacuation zones');
        return { features: json.features as Feature[], cut: json.exceededTransferLimit === true };
    }));
    if (answers.every((a) => a.status === 'rejected')) throw new Error('No evacuation source answered');
    const direct = new Set(locals.map((l) => l.agency));
    const orders: Line[] = [];
    const quiet: Line[] = [];
    const missing: string[] = noCatalog ? ['The Sit Rep catalog'] : [];
    const shapes: Shape[] = [];
    const publishers = new Set<string>();
    /** Zones already listed from an earlier feed, and whether that one had them under an order */
    const seen = new Map<string, boolean>();
    let old = false;
    answers.forEach((answer, i) => {
        const { src, feed } = jobs[i];
        const live = src.kind === 'live';
        const credit = evacCredit(feed, src);
        if (answer.status === 'rejected' || answer.value.cut) missing.push(credit);
        if (answer.status === 'rejected') {
            console.error(`area-report: evacuation feed ${credit}:`, answer.reason instanceof Error ? answer.reason.message : answer.reason);
            return;
        }
        const byStatus = new Map<string, { active: boolean; names: Set<string>; reasons: Set<string>; newest: number }>();
        const here = new Map<string, boolean>();
        for (const f of answer.value.features) {
            if (!f.geometry?.rings?.length || !ringsTouch(f.geometry.rings, ctx.rings)) continue;
            const a = f.attributes;
            if (feed.local && (notNow(a, 'startdate', 'enddate') || pos(a.startdate) > Date.now() || isTest(a.incidentnm))) continue;
            const id = feed.local ? [str(a.incidentnm), str(a.zonename)].filter(Boolean).join(' ') : str(a[feed.name_field]);
            const given = feed.status_field ? str(a[feed.status_field]) : '';
            const raw = feed.local ? EVAC_TYPES[given] || given : given;
            const status = /^[123]$/.test(raw) ? (src.st === 'OR' ? OREGON_LEVELS[Number(raw)] : `Level ${raw}`) : raw || 'Status not given';
            const active = live && !/^normal|^none$|^lifted|^clear|^all clear/i.test(status);
            const key = shortZone(id);
            if (live && id) {
                // Already listed, unless only this feed has it under an order: then show it
                const before = seen.get(key);
                if (before !== undefined && (before || !active)) continue;
                here.set(key, active || here.get(key) === true);
            }
            const label = live ? (active ? status : 'No order') : 'Planning zones';
            const item = byStatus.get(label) || { active, names: new Set<string>(), reasons: new Set<string>(), newest: NaN };
            const name = [id || 'zone without a name', str(a.known_as)].filter(Boolean).join(' ');
            item.names.add(name);
            const reason = str(a.zone_status_reason).split(/[.\n]/)[0].trim().slice(0, 80);
            if (active && reason) item.reasons.add(reason);
            const t = zoneTime(a);
            if (!Number.isNaN(t) && !(t <= item.newest)) item.newest = t;
            byStatus.set(label, item);
            if (!live || active) for (const r of f.geometry.rings) if (shapes.length < MAX_SHAPES) shapes.push(shapeOf(active ? 'Evacuation order or warning' : 'Evacuation zone', name, [label, reason, credit].filter(Boolean).join(': '), r, true));
        }
        for (const [key, active] of here) seen.set(key, active || seen.get(key) === true);
        if (byStatus.size) publishers.add(credit);
        for (const [status, { active, names, reasons, newest }] of byStatus) {
            const uniq = [...names].sort();
            const label = `${status}, ${live ? credit : str(src.title) || credit}`;
            if (live && !active) {
                quiet.push({ label, value: `${uniq.length} zone${uniq.length > 1 ? 's' : ''} on record, none of them under orders` });
                continue;
            }
            const why = reasons.size && reasons.size <= 2 ? ` (${[...reasons].join('; ')})` : '';
            const stale = active && Date.now() - newest > OLD_ZONE;
            if (stale) old = true;
            (active ? orders : quiet).push({ label, value: `${uniq.slice(0, 30).join(', ')}${uniq.length > 30 ? ` and ${uniq.length - 30} more` : ''}${why}${stale ? `. Last changed ${day(new Date(newest).toISOString())}` : ''}` });
        }
    });
    const gaps = [...new Set(missing)];
    const lines = [...orders, ...quiet, ...(gaps.length ? [{ label: 'Incomplete', value: `${gaps.join(', ')} did not answer in full, so orders may be missing here` }] : [])];
    return {
        lines, shapes,
        none: jobs.some((j) => j.src.st !== 'US' && j.src.kind === 'live') ? 'No evacuation orders or zones in the feeds for this area' : '',
        source: [...direct, `${[...publishers].filter((p) => !direct.has(p)).join(', ') || 'Agency evacuation zones'}, ${VIA}`].join('; '),
        note: ['Orders come from the issuing agency. Confirm with them before acting.', old ? 'An order that has not changed for a long time may be over.' : ''].filter(Boolean).join(' '),
    };
}

// --- 911 call feeds and cooling/warming centers ------------------------------

type Feed = Record<string, unknown> & { id: string; agency: string; kind: string; bbox: number[]; adapter: string; url: string };

const feedBox = (f: Feed): [number, number, number, number] | null => (Array.isArray(f.bbox) && f.bbox.length === 4 && f.bbox.every((n) => Number.isFinite(Number(n))) ? f.bbox.map(Number) as [number, number, number, number] : null);

function zoneParts(t: number, zone: string): Record<string, number> {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
    return Object.fromEntries(parts.filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
}

/** A wall-clock time in a time zone, as a real time */
function fromZone(y: number, mo: number, d: number, h: number, mi: number, s: number, zone: string): number {
    const guess = Date.UTC(y, mo - 1, d, h, mi, s);
    const offset = (t: number) => { const p = zoneParts(t, zone); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t; };
    return guess - offset(guess - offset(guess));
}

/** Socrata "floating" time text (no zone) for a moment, in the feed's zone */
function floating(t: number, zone: string): string {
    const p = zoneParts(t, zone);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${p.year}-${two(p.month)}-${two(p.day)}T${two(p.hour)}:${two(p.minute)}:${two(p.second)}`;
}

function callTime(row: Record<string, unknown>, f: Feed, zone: string): number {
    const v = row[str(f.time)];
    const kind = str(f.time_kind);
    if (kind === 'epoch') return Number(v);
    if (kind === 'epoch_date_hhmm') {
        const d = new Date(Number(v));
        const hhmm = str(row[str(f.time_hhmm)]).replace(':', '').padStart(4, '0');
        return fromZone(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), Number(hhmm.slice(0, 2)), Number(hhmm.slice(2, 4)), 0, zone);
    }
    const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):?(\d\d)?/.exec(str(v));
    if (!m) return NaN;
    const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x || 0));
    return kind === 'utc' ? Date.UTC(y, mo - 1, d, h, mi, s) : fromZone(y, mo, d, h, mi, s, zone);
}

function pointOf(v: unknown): Pt | null {
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.coordinates)) return [Number(o.coordinates[0]), Number(o.coordinates[1])];
    if (o.longitude !== undefined && o.latitude !== undefined) return [Number(o.longitude), Number(o.latitude)];
    return null;
}

/** A feed is read from its agency no more often than this, however many reports ask and even if it failed */
const CALL_FEED_MS = 5 * MINUTE;

async function feedCalls(ctx: Ctx, f: Feed): Promise<Place[]> {
    const zone = str(f.tz) || 'UTC';
    zoneParts(Date.now(), zone); // a zone this server doesn't know fails here
    const hours = Math.max(1, Math.min(72, Number(f.window_hours) || 2));
    const since = Date.now() - hours * 3600 * 1000;
    const keep = { fresh: CALL_FEED_MS, wait: CALL_FEED_MS, key: `calls:${str(f.id) || f.url}` };
    let rows: { row: Record<string, unknown>; at: Pt | null }[];
    if (f.adapter === 'socrata') {
        const t = str(f.time);
        expect(/^\w+$/.test(t), 'call feed time field');
        const where = `${t} > '${str(f.time_kind) === 'utc' ? new Date(since).toISOString().slice(0, 19) : floating(since, zone)}'${str(f.where) ? ` AND (${str(f.where)})` : ''}`;
        const json = await fetchKept(`${safeUrl(f.url)}?${new URLSearchParams({ $where: where, $order: `${t} DESC`, $limit: '1000' })}`, keep);
        expect(Array.isArray(json), 'call feed');
        rows = json.map((row: Record<string, unknown>) => ({ row, at: pointOf(row[str(f.point)]) }));
    } else if (f.adapter === 'arcgis') {
        const box = feedBox(f)!;
        const params = new URLSearchParams({
            f: 'json', where: str(f.where) || '1=1', outFields: '*', returnGeometry: 'true', outSR: '4326', resultRecordCount: '1000',
            orderByFields: `${str(f.time)} DESC`, geometry: box.join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
        });
        const json = await fetchKept(`${safeUrl(f.url).replace(/\/+$/, '')}/query?${params}`, keep);
        expect(json && Array.isArray(json.features), 'call feed');
        rows = (json.features as Feature[]).map((ft) => ({ row: ft.attributes as Record<string, unknown>, at: ft.geometry?.x !== undefined ? [Number(ft.geometry.x), Number(ft.geometry.y)] as Pt : pointOf(ft.attributes[str(f.point)]) }));
    } else {
        throw new Error(`Unknown call feed kind ${f.adapter}`);
    }
    const out: Place[] = [];
    for (const { row, at } of rows) {
        const when = callTime(row, f, zone);
        if (!at || !insideArea(ctx, at) || !(when >= since) || when > Date.now() + 3600 * 1000) continue;
        out.push({
            kind: 'Call', name: str(row[str(f.type)]) || 'Call',
            detail: [clock(new Date(when).toISOString(), zone), str(row[str(f.address)]), str(row[str(f.place)]), str(f.agency)].filter(Boolean).join(', '),
            lat: at[1], lon: at[0], inside: true,
        });
    }
    return out;
}

async function calls(ctx: Ctx): Promise<Body> {
    const cat = await fetchKept(CATALOG.calls, { fresh: DAY });
    expect(cat && cat.v === 1 && Array.isArray(cat.feeds), 'call feed catalog');
    const feeds = (cat.feeds as Feed[]).filter((f) => f && f.url && feedBox(f) && boxesTouch(feedBox(f)!, ctx.bbox));
    if (!feeds.length) return { none: 'No public call feed covers this area' };
    const lines: Line[] = [];
    const places: Place[] = [];
    const terms: string[] = [];
    const answers = await Promise.allSettled(feeds.map((f) => feedCalls(ctx, f)));
    answers.forEach((a, i) => {
        const f = feeds[i];
        const hours = Math.max(1, Math.min(72, Number(f.window_hours) || 2));
        if (a.status === 'rejected') {
            console.error(`area-report: call feed ${f.id}:`, a.reason instanceof Error ? a.reason.message : a.reason);
            lines.push({ label: str(f.agency), value: 'feed not available right now' });
            return;
        }
        const types = new Map<string, number>();
        for (const p of a.value) types.set(p.name, (types.get(p.name) || 0) + 1);
        lines.push({
            label: str(f.agency),
            value: `${str(f.kind) ? `${str(f.kind)}: ` : ''}${num(a.value.length)} in the last ${hours} hours${types.size ? `: ${[...types.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, n]) => `${k} ${n}`).join(', ')}` : ''}`,
        });
        places.push(...a.value.slice(0, 300));
        if (str(f.terms)) terms.push(`${str(f.agency)}: ${str(f.terms)}`);
    });
    return {
        lines, places,
        source: `${feeds.map((f) => str(f.agency)).join(', ')} (feeds listed by Sit Rep catalogs (TAKWERX))`,
        note: ['Read from each agency\'s own public feed, which may leave out or delay calls.', ...terms].join(' '),
    };
}

async function centers(ctx: Ctx): Promise<Body> {
    const cat = await fetchKept(CATALOG.centers, { fresh: DAY });
    expect(cat && cat.v === 1 && Array.isArray(cat.feeds), 'center catalog');
    const feeds = (cat.feeds as Feed[]).filter((f) => f && f.url && f.adapter === 'list' && feedBox(f) && boxesTouch(feedBox(f)!, ctx.bbox));
    if (!feeds.length) return { none: 'No published cooling or warming center list covers this area' };
    const lines: Line[] = [];
    const places: Place[] = [];
    const notes: string[] = [];
    const answers = await Promise.allSettled(feeds.map((f) => fetchKept(safeUrl(f.url), { fresh: DAY })));
    answers.forEach((a, i) => {
        const f = feeds[i];
        const label = `${str(f.kind).replace(/^./, (c) => c.toUpperCase())} centers (${str(f.agency)})`;
        if (a.status === 'rejected' || !Array.isArray(a.value) || a.value.length < (Number(f.min_rows) || 0)) {
            lines.push({ label, value: 'list not available right now' });
            return;
        }
        const found: Place[] = [];
        for (const row of a.value as Record<string, unknown>[]) {
            const at = pointOf(row[str(f.point)]);
            if (!at || !insideArea(ctx, at)) continue;
            found.push({
                kind: str(f.kind) === 'warming' ? 'Warming center' : 'Cooling center', name: str(row[str(f.name)]) || 'Center',
                detail: [str(row[str(f.type)]), str(row[str(f.address)]), str(row[str(f.city_field)]), str(row[str(f.phone)]), str(row[str(f.hours)]) ? `hours: ${str(row[str(f.hours)])}` : ''].filter(Boolean).join(', '),
                lat: at[1], lon: at[0], inside: true,
            });
        }
        lines.push({ label, value: `${num(found.length)}${found.length && found.length <= 6 ? `: ${found.map((p) => p.name).join('; ')}` : ''}` });
        places.push(...found);
        notes.push(...[str(f.note), str(f.terms)].filter(Boolean));
    });
    return { lines, places, source: `${[...new Set(feeds.map((f) => str(f.agency)))].join(', ')}, ${VIA}`, note: [...new Set(notes)].join(' ') };
}

type Def = { id: string; title: string; source: string; none: string; run: (ctx: Ctx) => Promise<Body>; /** Leave the section out where this is false */ when?: (ctx: Ctx) => boolean };

const SECTIONS: Def[] = [
    { id: 'jurisdiction', title: 'Jurisdiction', source: 'US Census Bureau', none: 'No county found here', run: jurisdiction },
    { id: 'alerts', title: 'Weather alerts', source: 'National Weather Service', none: 'No active alerts', run: alerts },
    { id: 'weather', title: 'Weather and daylight', source: 'National Weather Service', none: 'No forecast here', run: weather },
    { id: 'evac', title: 'Evacuation zones', source: `Agency evacuation zones, ${VIA}`, none: 'No evacuation zones published here', run: evacZones },
    { id: 'roads', title: 'Road incidents', source: `State traveler information, ${VIA}`, none: 'No road incidents reported here', run: roads },
    { id: 'shelters', title: 'Shelters and supply points', source: 'County or city emergency management', none: 'None listed as open', run: shelters, when: (ctx) => localSources(ctx).some((l) => l.resources) },
    { id: 'calls', title: 'Calls for service', source: 'Agency call feeds listed by Sit Rep catalogs (TAKWERX)', none: 'No calls in the feed here', run: calls },
    { id: 'tfrs', title: 'Flight restrictions', source: 'FAA', none: 'No temporary flight restrictions here', run: tfrs },
    { id: 'airspace', title: 'Airspace', source: `FAA data, ${VIA}`, none: 'No special airspace here', run: airspace },
    { id: 'wildfires', title: 'Wildfires', source: 'National Interagency Fire Center', none: 'No current or past wildfires on record here', run: wildfires },
    { id: 'people', title: 'People', source: 'CDC and US Census Bureau', none: 'No residents on record here', run: people },
    { id: 'hospitals', title: 'Hospitals', source: `CMS, HHS, HIFLD and state agencies, ${VIA}`, none: 'None on record here', run: hospitals },
    { id: 'care', title: 'Nursing homes and dialysis', source: `CMS Care Compare, ${VIA}`, none: 'None on record here', run: care },
    { id: 'facilities', title: 'Stations, jails and schools', source: 'USGS National Map', none: 'None on record here', run: facilities },
    { id: 'supplies', title: 'Supplies and services', source: `Overture Maps places, ${VIA}`, none: 'None on record here', run: supplies },
    { id: 'centers', title: 'Cooling and warming centers', source: `City center lists, ${VIA}`, none: 'No center lists published here', run: centers },
    { id: 'local', title: 'Local resources', source: 'County and city maps', none: 'None on record here', run: localResources, when: (ctx) => localSources(ctx).some((l) => l.reference?.length) },
    { id: 'flood', title: 'Flood zones', source: 'FEMA, through Esri', none: 'Not mapped here', run: flood },
    { id: 'dams', title: 'Dams', source: 'US Army Corps of Engineers', none: 'No dams on record here', run: dams },
    { id: 'power', title: 'Power plants', source: 'US Energy Information Administration', none: 'No power plants on record here', run: power },
    { id: 'powerlines', title: 'Power lines', source: `OpenStreetMap through Overture Maps, ${VIA}`, none: 'No power lines on record here', run: powerLines },
    { id: 'aviation', title: 'Airports and heliports', source: 'FAA, through US DOT', none: 'None on record here', run: aviation },
    { id: 'military', title: 'Military sites', source: 'US DOT', none: 'None on record here', run: military },
    { id: 'terrain', title: 'Terrain', source: 'USGS', none: 'No elevation data here', run: terrain },
    { id: 'risk', title: 'Hazard ratings', source: 'FEMA National Risk Index', none: 'Not rated', run: risk },
    { id: 'disasters', title: 'Disaster declarations', source: 'FEMA', none: 'None on record', run: disasters },
    { id: 'earthquakes', title: 'Recent earthquakes', source: 'USGS', none: 'None in the last 30 days', run: earthquakes },
];

// ---------------------------------------------------------------------------
// Public functions
// ---------------------------------------------------------------------------

/** Counties and cities whose name starts with the text */
export async function searchAreas(text: string): Promise<AreaMatch[]> {
    // Letters, digits, spaces, dots, hyphens and apostrophes only: this goes into a where clause
    const clean = text.normalize('NFC').replace(/[^\p{L}\p{N} .'-]/gu, '').replace(/\s+county$/i, '').trim().toUpperCase().replace(/'/g, "''");
    if (clean.length < 2) return [];
    const ask = async (layer: string, kind: 'county' | 'city') => (await query(layer, { where: `UPPER(BASENAME) LIKE '${clean}%'`, outFields: 'NAME,BASENAME,GEOID,STATE' })).features.map(({ attributes: a }) => ({
        id: `${kind}-${str(a.GEOID)}`,
        name: kind === 'county' ? str(a.NAME) : str(a.BASENAME),
        state: STATES[str(a.STATE)] || '',
        kind,
    }));
    const all = (await Promise.all([ask(COUNTIES, 'county'), ask(CITIES, 'city')])).flat();
    return all.sort((a, b) => a.name.length - b.name.length || a.name.localeCompare(b.name) || a.state.localeCompare(b.state)).slice(0, 100);
}

/** Outline of a county or city from searchAreas */
export async function areaOutline(id: string): Promise<Area> {
    const m = /^(county|city)-(\d{5}|\d{7})$/.exec(id);
    if (!m) throw new AreaError('Unknown area');
    let rings: Ring[] | undefined;
    // A big city's outline is drawn more coarsely, to stay under the point limit
    for (const offset of ['0.0005', '0.002', '0.005']) {
        const found = await query(m[1] === 'county' ? COUNTIES : CITIES, { where: `GEOID = '${m[2]}'`, outFields: 'GEOID', returnGeometry: 'true', maxAllowableOffset: offset, geometryPrecision: '5' });
        rings = found.features[0]?.geometry?.rings;
        if (!rings || rings.reduce((n, r) => n + r.length, 0) <= MAX_VERTICES) break;
    }
    if (!rings) throw new AreaError('No outline found for this area');
    // Esri outer rings run clockwise (positive area); holes go with the outer ring that contains them
    const outer = rings.filter((r) => squareMiles(r) > 0).map((r) => [r]);
    const polys = outer.length ? outer : rings.map((r) => [r]);
    if (outer.length) for (const hole of rings.filter((r) => squareMiles(r) <= 0)) polys.find((p) => inRings(hole[0], [p[0]]))?.push(hole);
    return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
}

export async function buildReport(area: Area, onTiming?: (id: string, ms: number) => void): Promise<Report> {
    const rings = areaRings(area);
    const pts = samplePoints(rings, 60);
    const bbox = bounds(rings);
    // Share of the bounding box covered, so holes and separate parts are counted right
    const box: Ring = [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]], [bbox[0], bbox[1]]];
    const sqmi = rings.length === 1 ? Math.abs(squareMiles(rings[0])) : (Math.abs(squareMiles(box)) * pts.length) / 3600;
    if (sqmi > MAX_SQMI) throw new AreaError(`The area is too large (${num(sqmi)} sq mi). The limit is ${num(MAX_SQMI)} sq mi.`);

    const mid: Pt = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    // The middle, or the nearest point that is really inside an odd shape
    const center = inRings(mid, rings) || !pts.length ? mid : pts.reduce((a, b) => (miles(b, mid) < miles(a, mid) ? b : a));
    const found = await query(COUNTIES, { ...within(rings), outFields: 'NAME,GEOID,STATE', returnGeometry: 'true', maxAllowableOffset: '0.0005' });
    const counties = found.features
        // Neighbors that only share a border do not count
        .filter((f) => !f.geometry?.rings || (pts.length ? pts : [center]).some((p) => inRings(p, f.geometry!.rings!)))
        .map((f) => ({ name: str(f.attributes.NAME), geoid: str(f.attributes.GEOID), state: STATES[str(f.attributes.STATE)] || '' }))
        .sort((a, b) => a.name.localeCompare(b.name));
    if (!counties.length) throw new AreaError('This area is outside the United States');

    const ctx: Ctx = { rings, bbox, center, sqmi, counties };
    const sections = await Promise.all(SECTIONS.filter((def) => !def.when || def.when(ctx)).map(async (def): Promise<Section> => {
        const base = { id: def.id, title: def.title, source: def.source, lines: [], places: [], shapes: [] };
        try {
            const start = Date.now();
            let timer: NodeJS.Timeout | undefined;
            const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Took too long')), SECTION_MS); });
            const body = await Promise.race([def.run(ctx), late]).finally(() => clearTimeout(timer));
            onTiming?.(def.id, Date.now() - start);
            const lines = body.lines || [];
            return { ...base, source: body.source || def.source, status: lines.length ? 'ok' : 'none', note: lines.length ? body.note || '' : body.none || def.none, lines, places: body.places || [], shapes: body.shapes || [] };
        } catch (err) {
            console.error(`area-report: ${def.id}:`, err instanceof Error ? err.message : err, err instanceof Error && err.cause instanceof Error ? err.cause.message : '');
            return { ...base, status: 'error', note: 'Not available right now' };
        }
    }));
    return {
        generated: new Date().toISOString(),
        area: { sqmi: Math.round(sqmi * 10) / 10, center: { lat: center[1], lon: center[0] }, counties: counties.map((c) => c.name), states: [...new Set(counties.map((c) => c.state))] },
        sections,
    };
}
