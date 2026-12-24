/**
 * Sit Rep for CloudTAK - server routes
 *
 * Made in collaboration with TAKWERX, based on the idea of their Sit Rep for ATAK.
 * Data from the Sit Rep catalogs is used with TAKWERX's permission.
 *
 * - GET  /area-report/search?q=Salina   Counties and cities by name (logged-in users)
 * - GET  /area-report/area/:id          Outline of a county or city (logged-in users)
 * - POST /area-report                   Build a report for an area (logged-in users)
 *
 * The browser only ever talks to CloudTAK, so no Content-Security-Policy changes
 * are needed, and the addresses of the Sit Rep catalogs never reach the browser.
 * The report itself is built in ../lib/area-report.ts.
 */
import { createHash } from 'node:crypto';
import { Type } from '@sinclair/typebox';
import Schema from '@openaddresses/batch-schema';
import Err from '@openaddresses/batch-error';
import Auth from '../../common/auth.js';
import type ConfigStateless from '../config.js';
import { AreaError, areaOutline, buildReport, searchAreas } from '../lib/area-report.js';
import type { Area, Report } from '../lib/area-report.js';

/** The same area asked for again this soon gets the same report */
const KEEP_MS = 2 * 60 * 1000;
/** Reports being built at once, for the whole server */
const MAX_BUILDING = 4;

const reports = new Map<string, { at: number; report: Promise<Report> }>();
let building = 0;

const AreaJson = Type.Object({
    type: Type.Union([Type.Literal('Polygon'), Type.Literal('MultiPolygon')]),
    coordinates: Type.Array(Type.Any()),
});

const ReportJson = Type.Object({
    generated: Type.String(),
    area: Type.Object({
        sqmi: Type.Number(),
        center: Type.Object({ lat: Type.Number(), lon: Type.Number() }),
        counties: Type.Array(Type.String()),
        states: Type.Array(Type.String()),
    }),
    sections: Type.Array(Type.Object({
        id: Type.String(),
        title: Type.String(),
        status: Type.Union([Type.Literal('ok'), Type.Literal('none'), Type.Literal('error')]),
        note: Type.String(),
        source: Type.String(),
        lines: Type.Array(Type.Object({ label: Type.String(), value: Type.String() })),
        places: Type.Array(Type.Object({
            kind: Type.String(),
            name: Type.String(),
            detail: Type.String(),
            lat: Type.Number(),
            lon: Type.Number(),
            inside: Type.Boolean(),
        })),
        shapes: Type.Array(Type.Object({
            kind: Type.String(),
            name: Type.String(),
            detail: Type.String(),
            closed: Type.Boolean(),
            coords: Type.Array(Type.Array(Type.Number())),
        })),
    })),
});

function report(area: Area): Promise<Report> {
    for (const [key, r] of reports) if (Date.now() - r.at > KEEP_MS) reports.delete(key);
    const key = createHash('sha256').update(JSON.stringify(area)).digest('hex');
    const kept = reports.get(key);
    if (kept) return kept.report;
    if (building >= MAX_BUILDING) throw new Err(429, null, 'The server is busy building other reports. Try again in a minute.');
    building++;
    const pending = buildReport(area).finally(() => { building--; });
    reports.set(key, { at: Date.now(), report: pending });
    pending.catch(() => reports.delete(key));
    return pending;
}

function readable(err: unknown): unknown {
    if (err instanceof AreaError) return new Err(400, null, err.message);
    if (err instanceof Err) return err;
    return new Err(502, err instanceof Error ? err : new Error(String(err)), 'The map service for counties and cities is not available right now');
}

export default async function router(schema: Schema, config: ConfigStateless) {
    await schema.get('/area-report/search', {
        name: 'Area Report Search',
        group: 'AreaReport',
        security: Auth.security({}),
        description: 'Find a county or city by name',
        query: Type.Object({
            q: Type.String({ minLength: 2, maxLength: 60 }),
        }),
        res: Type.Object({
            items: Type.Array(Type.Object({
                id: Type.String(),
                name: Type.String(),
                state: Type.String(),
                kind: Type.Union([Type.Literal('county'), Type.Literal('city')]),
            })),
        }),
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            res.json({ items: await searchAreas(req.query.q).catch((err) => { throw readable(err); }) });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.get('/area-report/area/:id', {
        name: 'Area Report Outline',
        group: 'AreaReport',
        security: Auth.security({}),
        description: 'Outline of a county or city from the search',
        params: Type.Object({
            id: Type.String({ pattern: '^(county-[0-9]{5}|city-[0-9]{7})$' }),
        }),
        res: AreaJson,
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            const area = await areaOutline(req.params.id).catch((err) => { throw readable(err); });
            res.json({ type: area.type, coordinates: area.coordinates as unknown[] });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.post('/area-report', {
        name: 'Area Report',
        group: 'AreaReport',
        security: Auth.security({}),
        description: 'Build a situation report for an area from public agency data and the Sit Rep catalogs',
        body: Type.Object({
            area: AreaJson,
        }),
        res: ReportJson,
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            res.json(await report(req.body.area).catch((err) => { throw readable(err); }));
        } catch (err) {
            Err.respond(err, res);
        }
    });
}
