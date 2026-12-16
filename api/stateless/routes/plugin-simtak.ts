/**
 * SimTAK for CloudTAK - server routes. Dry run: nothing is sent to a TAK Server.
 * An exercise belongs to the person who started it, and only they can see it.
 *
 * - GET    /simtak/scenarios              The ready-made scenarios
 * - GET    /simtak/scenarios/:scenario    Where things start and what happens when
 * - POST   /simtak/staging               Places for units to start from
 * - GET    /simtak/exercise               My exercise and everything on its map
 * - POST   /simtak/exercise               Start one
 * - POST   /simtak/exercise/:command      pause or resume
 * - GET    /simtak/timeline              What happens when in my exercise
 * - POST   /simtak/limits                What counts as too close
 * - DELETE /simtak/exercise               Stop it
 */
import { Type } from '@sinclair/typebox';
import Schema from '@openaddresses/batch-schema';
import Err from '@openaddresses/batch-error';
import Auth from '../../common/auth.js';
import type ConfigStateless from '../config.js';
import { SCENARIOS, TYPES, VERSION } from '../lib/simtak/bundle.js';
import { Exercises, ExerciseError } from '../lib/simtak/exercises.js';
import { Staging } from '../lib/simtak/staging.js';
import { unitPlans } from '../lib/simtak/timeline.js';
import type { Action } from '../lib/simtak/timeline.js';

const exercises = new Exercises();
const staging = new Staging();

const ScenarioJson = {
    id: Type.String(),
    title: Type.String(),
    group: Type.String(),
    about: Type.String(),
    duration: Type.Integer(),
    units: Type.Integer(),
};

const MovesJson = Type.Array(Type.Object({
    item: Type.Integer({ minimum: 0 }),
    east: Type.Number({ minimum: -200000, maximum: 200000 }),
    north: Type.Number({ minimum: -200000, maximum: 200000 }),
    alone: Type.Optional(Type.Boolean({ description: 'What is aimed at it stays where it is' })),
}), { maxItems: 200, default: [], description: 'Things moved from where the scenario has them, in metres before it is turned' });

const LimitsJson = Type.Object({
    distance: Type.Number({ minimum: 0, maximum: 100000 }),
    height: Type.Number({ minimum: 0, maximum: 50000 }),
}, { default: { distance: 500, height: 100 }, description: 'Aircraft within both of these, in feet, are too close' });

const TimelineJson = Type.Object({
    lanes: Type.Array(Type.Object({
        label: Type.String(),
        from: Type.Integer(),
        air: Type.Boolean(),
        heights: Type.Array(Type.Array(Type.Number())),
        orders: Type.Array(Type.Integer()),
        circling: Type.Array(Type.Array(Type.Integer())),
    })),
    events: Type.Array(Type.Object({ t: Type.Integer(), label: Type.String() })),
    messages: Type.Array(Type.Object({ t: Type.Integer(), from: Type.String(), text: Type.String() })),
});

const EditsJson = Type.Array(Type.Object({
    item: Type.Integer({ minimum: 0 }),
    callsign: Type.String({ minLength: 1, maxLength: 100 }),
    type: Type.String({ maxLength: 50 }),
    heights: Type.Array(Type.Number({ minimum: 0, maximum: 60000 }), { maxItems: 100 }),
}), { maxItems: 200, default: [], description: 'Units with another name, type or heights in feet (at the start, then one for each order to climb or descend), and other things on the map with another name (type empty, no heights)' });

const ExerciseJson = Type.Object({
    exercise: Type.Union([Type.Null(), Type.Object({
        id: Type.String(),
        scenario: Type.String(),
        title: Type.String(),
        status: Type.String(),
        error: Type.String(),
        lat: Type.Number(),
        lon: Type.Number(),
        turn: Type.Number(),
        limits: LimitsJson,
        conflicts: Type.Array(Type.Object({
            a: Type.String(),
            b: Type.String(),
            names: Type.Array(Type.String()),
            from: Type.Integer(),
            to: Type.Integer(),
            now: Type.Boolean(),
            distance: Type.Integer(),
            height: Type.Integer(),
            closest: Type.Integer(),
        })),
        elapsed: Type.Integer(),
        duration: Type.Integer(),
        messages: Type.Integer(),
        units: Type.Array(Type.Object({
            uid: Type.String(),
            callsign: Type.String(),
            type: Type.String(),
            label: Type.String(),
            affiliation: Type.String(),
            color: Type.String(),
            glyph: Type.String(),
            sidc: Type.String(),
            lat: Type.Number(),
            lon: Type.Number(),
            air: Type.Boolean(),
            alt: Type.Number(),
            altTarget: Type.Union([Type.Null(), Type.Number()]),
            moving: Type.Boolean(),
            course: Type.Number(),
            speed: Type.Number(),
        })),
        hazards: Type.Array(Type.Object({
            id: Type.String(),
            kind: Type.String(),
            label: Type.String(),
            lat: Type.Number(),
            lon: Type.Number(),
            color: Type.String(),
            ring: Type.Array(Type.Array(Type.Number())),
        })),
        lines: Type.Array(Type.Object({
            id: Type.String(),
            label: Type.String(),
            color: Type.String(),
            from: Type.Array(Type.Number()),
            to: Type.Array(Type.Number()),
        })),
        comms: Type.Array(Type.Object({
            from: Type.String(),
            text: Type.String(),
            kind: Type.String(),
            t: Type.Integer(),
        })),
    })]),
});

function forPerson(err: unknown): unknown {
    return err instanceof ExerciseError ? new Err(400, null, err.message) : err;
}

export default async function router(schema: Schema, config: ConfigStateless) {
    await schema.get('/simtak/scenarios', {
        name: 'SimTAK Scenarios',
        group: 'SimTAK',
        description: 'Ready-made training scenarios',
        res: Type.Object({
            version: Type.String(),
            types: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), air: Type.Boolean() })),
            items: Type.Array(Type.Object(ScenarioJson)),
        }),
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            res.json({
                version: VERSION,
                types: Object.entries(TYPES).map(([id, type]) => ({ id, label: type.label, air: type.air })),
                items: SCENARIOS.map((s) => ({ id: s.id, title: s.title, group: s.group, about: s.about, duration: s.duration, units: s.units })),
            });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.get('/simtak/scenarios/:scenario', {
        name: 'SimTAK Scenario Preview',
        group: 'SimTAK',
        description: 'Where everything in a scenario starts, in metres from its middle, and its timeline in milliseconds',
        params: Type.Object({ scenario: Type.String({ maxLength: 100 }) }),
        res: Type.Object({
            preview: Type.Array(Type.Object({
                item: Type.Integer(),
                thing: Type.String(),
                kind: Type.String(),
                label: Type.String(),
                east: Type.Number(),
                north: Type.Number(),
                radius: Type.Number(),
            })),
            timeline: TimelineJson,
            units: Type.Array(Type.Object({
                item: Type.Integer(),
                callsign: Type.String(),
                type: Type.String(),
                heights: Type.Array(Type.Array(Type.Number())),
            })),
        }),
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            const found = SCENARIOS.find((s) => s.id === req.params.scenario);
            if (!found) throw new Err(404, null, 'That scenario does not exist.');
            res.json({ preview: found.preview, timeline: found.timeline, units: unitPlans(JSON.parse(found.actions) as Action[]) });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.post('/simtak/staging', {
        name: 'SimTAK Staging Spots',
        group: 'SimTAK',
        description: 'Airports, helipads, stations and parking lots units could start from, and rivers for floods, best first',
        body: Type.Object({
            scenario: Type.String({ maxLength: 100 }),
            lat: Type.Number({ minimum: -80, maximum: 80 }),
            lon: Type.Number({ minimum: -180, maximum: 180 }),
            turn: Type.Number({ minimum: 0, maximum: 360, default: 0 }),
            moves: MovesJson,
            edits: EditsJson,
        }),
        res: Type.Object({
            missing: Type.String(),
            items: Type.Array(Type.Object({
                item: Type.Integer(),
                spots: Type.Array(Type.Object({
                    name: Type.String(),
                    what: Type.String(),
                    metres: Type.Number(),
                    lat: Type.Number(),
                    lon: Type.Number(),
                })),
            })),
        }),
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json(await staging.find(user.email, req.body));
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.get('/simtak/exercise', {
        name: 'SimTAK Exercise',
        group: 'SimTAK',
        description: 'The exercise this person has running, if any',
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ exercise: exercises.get(user.email) });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.post('/simtak/exercise', {
        name: 'Start SimTAK Exercise',
        group: 'SimTAK',
        description: 'Start a scenario at a place. Dry run: nothing is sent to a TAK Server',
        body: Type.Object({
            scenario: Type.String({ maxLength: 100 }),
            lat: Type.Number({ minimum: -80, maximum: 80 }),
            lon: Type.Number({ minimum: -180, maximum: 180 }),
            turn: Type.Number({ minimum: 0, maximum: 360, default: 0 }),
            moves: MovesJson,
            edits: EditsJson,
            limits: LimitsJson,
        }),
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ exercise: exercises.start(user.email, req.body) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.get('/simtak/timeline', {
        name: 'SimTAK Timeline',
        group: 'SimTAK',
        description: 'What happens when in the exercise this person has running, with their changes',
        res: Type.Object({ timeline: Type.Union([Type.Null(), TimelineJson]) }),
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ timeline: exercises.timeline(user.email) });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.post('/simtak/limits', {
        name: 'Set SimTAK Spacing',
        group: 'SimTAK',
        description: 'Change what counts as too close in the exercise this person has running',
        body: LimitsJson,
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ exercise: exercises.setLimits(user.email, req.body) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.post('/simtak/exercise/:command', {
        name: 'Control SimTAK Exercise',
        group: 'SimTAK',
        description: 'Pause or resume the exercise this person has running',
        params: Type.Object({ command: Type.Union([Type.Literal('pause'), Type.Literal('resume')]) }),
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ exercise: exercises.command(user.email, req.params.command) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.delete('/simtak/exercise', {
        name: 'Stop SimTAK Exercise',
        group: 'SimTAK',
        description: 'Stop the exercise this person has running',
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            exercises.stop(user.email);
            res.json({ exercise: null });
        } catch (err) {
            Err.respond(err, res);
        }
    });
}
