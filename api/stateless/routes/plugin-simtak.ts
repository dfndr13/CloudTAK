/**
 * SimTAK for CloudTAK - server routes. Dry run: nothing is sent to a TAK Server.
 * An exercise belongs to the person who started it, and only they can see it.
 *
 * - GET    /simtak/scenarios              The ready-made scenarios
 * - GET    /simtak/scenarios/:scenario    Where things start and what happens when
 * - GET    /simtak/exercise               My exercise and everything on its map
 * - POST   /simtak/exercise               Start one
 * - POST   /simtak/exercise/:command      pause or resume
 * - DELETE /simtak/exercise               Stop it
 */
import { Type } from '@sinclair/typebox';
import Schema from '@openaddresses/batch-schema';
import Err from '@openaddresses/batch-error';
import Auth from '../../common/auth.js';
import type ConfigStateless from '../config.js';
import { SCENARIOS, VERSION } from '../lib/simtak/bundle.js';
import { Exercises, ExerciseError } from '../lib/simtak/exercises.js';

const exercises = new Exercises();

const ScenarioJson = {
    id: Type.String(),
    title: Type.String(),
    group: Type.String(),
    about: Type.String(),
    duration: Type.Integer(),
    units: Type.Integer(),
};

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
            alt: Type.Number(),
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
            items: Type.Array(Type.Object(ScenarioJson)),
        }),
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            res.json({
                version: VERSION,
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
                kind: Type.String(),
                label: Type.String(),
                east: Type.Number(),
                north: Type.Number(),
                radius: Type.Number(),
            })),
            timeline: Type.Object({
                lanes: Type.Array(Type.Object({
                    label: Type.String(),
                    from: Type.Integer(),
                    orders: Type.Array(Type.Integer()),
                    circling: Type.Array(Type.Array(Type.Integer())),
                })),
                events: Type.Array(Type.Object({ t: Type.Integer(), label: Type.String() })),
                messages: Type.Array(Type.Object({ t: Type.Integer(), from: Type.String(), text: Type.String() })),
            }),
        }),
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            const found = SCENARIOS.find((s) => s.id === req.params.scenario);
            if (!found) throw new Err(404, null, 'That scenario does not exist.');
            res.json({ preview: found.preview, timeline: found.timeline });
        } catch (err) {
            Err.respond(err, res);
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
