import { describe, expect, it } from 'vitest';
import { FeatureHistorySource, type DBBreadcrumb, type DBFeatureHistory } from '../../database.ts';
import { historyCollection, historyPointFeature, defaultPopup, aircraftPopup, markerPopup, isAircraftType, HISTORY_DEFAULT_COLOR } from './history.ts';

function row(uid: string, time: string, coordinates: number[], props: Record<string, unknown> = {}): DBFeatureHistory {
    return {
        id: `${uid}@${time}`,
        uid,
        time: Date.parse(time),
        callsign: uid.toUpperCase(),
        type: 'a-f-G',
        path: '/',
        source: FeatureHistorySource.History,
        properties: { id: uid, type: 'a-f-G', callsign: uid.toUpperCase(), time, ...props } as DBFeatureHistory['properties'],
        geometry: { type: 'Point', coordinates },
    };
}

function trail(uid: string, extra: Partial<DBBreadcrumb> = {}): DBBreadcrumb {
    return { id: `${uid}.track`, uid, path: '/', callsign: uid.toUpperCase(), live: false, ...extra };
}

describe('historyCollection', () => {
    it('emits a point per report and one chronological trail per uid in the trail colour', () => {
        const collection = historyCollection([
            row('alpha', '2026-10-26T10:02:00.000Z', [3, 3, 100]),
            row('bravo', '2026-10-26T10:00:00.000Z', [7, 7]),
            row('alpha', '2026-10-26T10:00:00.000Z', [1, 1]),
            row('alpha', '2026-10-26T10:01:00.000Z', [2, 2]),
        ], [trail('alpha', { color: '#123456' })]);

        const points = collection.features.filter((f) => f.geometry.type === 'Point');
        const lines = collection.features.filter((f) => f.geometry.type === 'LineString');

        expect(points).toHaveLength(4);
        expect(points.map((f) => f.properties.id)).toEqual([
            'alpha@2026-10-26T10:00:00.000Z',
            'alpha@2026-10-26T10:01:00.000Z',
            'alpha@2026-10-26T10:02:00.000Z',
            'bravo@2026-10-26T10:00:00.000Z',
        ]);
        expect(points[2].geometry).toEqual({ type: 'Point', coordinates: [3, 3] });
        expect(points[0].properties.color).toBe('#123456');
        expect(points[3].properties.color).toBe(HISTORY_DEFAULT_COLOR);

        expect(lines).toHaveLength(1);
        expect(lines[0].properties).toMatchObject({ uid: 'alpha', color: '#123456', trail: true });
        expect(lines[0].geometry).toEqual({ type: 'LineString', coordinates: [[1, 1], [2, 2], [3, 3]] });
    });

    it('draws legacy coordinates only for trails without history points', () => {
        const collection = historyCollection(
            [row('alpha', '2026-10-26T10:00:00.000Z', [1, 1])],
            [
                trail('alpha', { coordinates: [[0, 0], [1, 1]] }),
                trail('legacy', { coordinates: [[5, 5], [6, 6]], color: '#abcdef' }),
                trail('empty', { coordinates: [[5, 5]] }),
            ]
        );

        const lines = collection.features.filter((f) => f.geometry.type === 'LineString');
        expect(lines).toHaveLength(1);
        expect(lines[0].properties).toMatchObject({ uid: 'legacy', legacy: true, color: '#abcdef' });
        expect(lines[0].geometry).toEqual({ type: 'LineString', coordinates: [[5, 5], [6, 6]] });
    });

    it('skips non-point reports for points and trails', () => {
        const polygon = row('alpha', '2026-10-26T10:00:00.000Z', [0, 0]);
        polygon.geometry = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };

        const collection = historyCollection([polygon, row('alpha', '2026-10-26T10:01:00.000Z', [1, 1])], []);
        expect(collection.features).toHaveLength(1);
        expect(collection.features[0].geometry.type).toBe('Point');
    });
});

describe('historyPointFeature', () => {
    it('exposes the properties the CoT carried at that time under the point id', () => {
        const feature = historyPointFeature(row('alpha', '2026-10-26T10:00:00.000Z', [1, 1], { speed: 3, remarks: 'then' }));

        expect(feature.id).toBe('alpha@2026-10-26T10:00:00.000Z');
        expect(feature.properties).toMatchObject({
            id: 'alpha@2026-10-26T10:00:00.000Z',
            callsign: 'ALPHA',
            time: '2026-10-26T10:00:00.000Z',
            speed: 3,
            remarks: 'then',
        });
        expect(feature.geometry).toEqual({ type: 'Point', coordinates: [1, 1] });
    });
});

describe('altitude and aircraft popups', () => {
    it('shows altitude in feet and leaves an unknown altitude out', () => {
        expect(defaultPopup(row('alpha', '2026-10-26T10:00:00.000Z', [1, 1, 1000]))).toContain('Alt: 3,281 ft');
        expect(defaultPopup(row('alpha', '2026-10-26T10:00:00.000Z', [1, 1, 9999999]))).not.toContain('Alt:');
        expect(defaultPopup(row('alpha', '2026-10-26T10:00:00.000Z', [1, 1]))).not.toContain('Alt:');
    });

    it('only treats air tracks as aircraft', () => {
        for (const type of ['a-n-A-C-F', 'a-f-A-M-H-Q', 'a-n-A-C-F-q', 'a-u-A']) expect(isAircraftType(type)).toBe(true);
        for (const type of ['a-f-G-U-C', 'a-f-G-E-V-A', 'u-d-f', 'b-m-p-s-m', undefined, '10031000001211000000', '1004010000']) expect(isAircraftType(type)).toBe(false);
        // The live stream carries 2525D/E SIDCs: symbol set 01 = Air
        expect(isAircraftType('10040100001201000000')).toBe(true);
    });

    it('adds escaped remarks to the aircraft popup', () => {
        const feat = {
            id: 'ADSB-A',
            type: 'Feature',
            properties: { callsign: 'N1', type: 'a-n-A-C-F', time: '2026-10-26T10:00:00.000Z', speed: 50, course: 90, remarks: 'A & B <x>' },
            geometry: { type: 'Point', coordinates: [1, 1, 1000] },
        } as never;

        const html = aircraftPopup(feat, 'Civil Fixed Wing');
        expect(html).toContain('N1');
        expect(html).toContain('Civil Fixed Wing');
        expect(html).toContain('Alt: 3,281 ft');
        expect(html).toContain('A &amp; B &lt;x&gt;');
    });
});

describe('markerPopup', () => {
    const marker = (properties: object) => ({
        id: 'M',
        type: 'Feature',
        properties: { callsign: 'Test Tower', type: 'a-u-G', time: '2026-10-26T10:00:00.000Z', ...properties },
        geometry: { type: 'Point', coordinates: [1, 1, 9999999] },
    }) as never;

    it('shows name and escaped remarks, without type or time, for a fixed marker', () => {
        const html = markerPopup(marker({ remarks: '1 Main St <x>' }), 'Ground');
        expect(html).toContain('Test Tower');
        expect(html).toContain('1 Main St &lt;x&gt;');
        expect(html).not.toContain('Ground');
        expect(html).not.toContain('cloudtak-history-popup-time');
    });

    it('shows speed for a vehicle', () => {
        expect(markerPopup(marker({ speed: 10 }), 'Vehicle', 'mi/h')).toContain('Speed: 22 mph');
    });

    it('cuts long remarks and stays empty without any text', () => {
        expect(markerPopup(marker({ remarks: 'a'.repeat(900) })).length).toBeLessThan(600);
        expect(markerPopup(marker({ callsign: ' ' }))).toBe('');
    });

    it('leaves handmade markers and people alone', () => {
        expect(markerPopup(marker({ how: 'm-g' }))).toContain('Test Tower');
        expect(markerPopup(marker({ how: 'h-g-i-g-o' }))).toBe('');
        expect(markerPopup(marker({ how: 'm-g', group: { name: 'Cyan', role: 'Team Member' } }))).toBe('');
    });
});

describe('defaultPopup', () => {
    it('escapes the callsign and includes motion when present', () => {
        const html = defaultPopup(row('alpha', '2026-10-26T10:00:00.000Z', [1, 1], { speed: 2.345, course: 90.4 }));

        expect(html).toContain('ALPHA');
        expect(html).toContain('Speed: 2.3 m/s');
        expect(defaultPopup(row('alpha', '2026-10-26T10:00:00.000Z', [1, 1], { speed: 100 }), undefined, 'mi/h')).toContain('Speed: 224 mph');
        expect(defaultPopup(row('alpha', '2026-10-26T10:00:00.000Z', [1, 1], { speed: 100 }), undefined, 'km/h')).toContain('Speed: 360 km/h');
        expect(html).toContain('Course: 90°');
        expect(html).toContain('a-f-G');
        expect(html.indexOf('ALPHA')).toBeLessThan(html.indexOf('a-f-G'));
        expect(html.indexOf('a-f-G')).toBeLessThan(html.indexOf('cloudtak-history-popup-time'));

        const named = defaultPopup(row('alpha', '2026-10-26T10:00:00.000Z', [1, 1]), 'Ground');
        expect(named).toContain('Ground');
        expect(named).not.toContain('a-f-G');

        const hostile = row('alpha', '2026-10-26T10:00:00.000Z', [1, 1]);
        hostile.callsign = '<img src=x onerror=alert(1)>';
        expect(defaultPopup(hostile)).not.toContain('<img');
        expect(defaultPopup(hostile)).toContain('&lt;img');
    });
});
