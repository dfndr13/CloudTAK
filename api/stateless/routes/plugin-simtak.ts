/**
 * SimTAK for CloudTAK - server routes. A dry run unless it is started with a training channel:
 * then it is sent there as the person who started it, and only they control it.
 *
 * - GET    /simtak/scenarios              The ready-made scenarios
 * - GET    /simtak/scenarios/:scenario    Where things start and what happens when
 * - POST   /simtak/staging               Places for units to start from
 * - GET    /simtak/channels              Training channels I can send to
 * - GET    /simtak/exercise               My exercise and everything on its map
 * - POST   /simtak/exercise               Start one
 * - POST   /simtak/exercise/:command      pause, resume, or start one that waits for its time
 * - POST   /simtak/loop                 Start again when it ends
 * - POST   /simtak/own/check            Look at a scenario someone made themselves
 * - POST   /simtak/own/copy             Make one out of any scenario
 * - POST   /simtak/speed                Play my exercise faster
 * - POST   /simtak/jump                 Go to a time in my exercise
 * - POST   /simtak/alert                A unit presses its emergency button
 * - GET    /simtak/timeline              What happens when in my exercise
 * - POST   /simtak/limits                What counts as too close
 * - DELETE /simtak/exercise               Stop it
 */
import { Type } from '@sinclair/typebox';
import Schema from '@openaddresses/batch-schema';
import Err from '@openaddresses/batch-error';
import { CoTParser, ForceDelete } from '@tak-ps/node-cot';
import Auth from '../../common/auth.js';
import TAKServerControl from '../../common/control/takserver.js';
import type ConfigStateless from '../config.js';
import { SCENARIOS, TYPES, VERSION } from '../lib/simtak/bundle.js';
import { ICONS, MARKS } from '../lib/simtak/icons.js';
import { Exercises, ExerciseError, edited, told } from '../lib/simtak/exercises.js';
import type { Channel, Order } from '../lib/simtak/exercises.js';
import { isTraining } from '../lib/simtak/live.js';
import { asOwn, chosen, detail, ownScenario } from '../lib/simtak/own.js';
import { Staging } from '../lib/simtak/staging.js';

const exercises = new Exercises();
const staging = new Staging();

const ScenarioJson = {
    id: Type.String(),
    title: Type.String(),
    group: Type.String(),
    about: Type.String(),
    duration: Type.Integer(),
    units: Type.Integer(),
    scenes: Type.Integer(),
    place: Type.Optional(Type.Object({ name: Type.String(), lat: Type.Number(), lon: Type.Number() }, { description: 'The real place it is about' })),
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

const SceneJson = Type.Object({
    t: Type.Integer({ minimum: 0, maximum: 4 * 60 * 60 * 1000 }),
    title: Type.String({ minLength: 1, maxLength: 60 }),
    note: Type.String({ maxLength: 300 }),
    focus: Type.Array(Type.String({ minLength: 1, maxLength: 100 }), { maxItems: 30, description: 'Units and other things to look at; empty is everything' }),
}, { description: 'A part of the story, until the next one. For the trainer only: never sent to a TAK Server' });

const TimelineJson = Type.Object({
    lanes: Type.Array(Type.Object({
        label: Type.String(),
        from: Type.Integer(),
        air: Type.Boolean(),
        heights: Type.Array(Type.Array(Type.Number())),
        orders: Type.Array(Type.Integer()),
        circling: Type.Array(Type.Array(Type.Integer())),
        alerts: Type.Array(Type.Array(Type.Integer())),
        type: Type.String(),
        kinds: Type.Array(Type.String(), { description: 'What each of the alerts is' }),
    })),
    events: Type.Array(Type.Object({ t: Type.Integer(), label: Type.String() })),
    messages: Type.Array(Type.Object({ t: Type.Integer(), from: Type.String(), text: Type.String() })),
    scenes: Type.Array(SceneJson),
});

const AlertKindJson = Type.Union([Type.Literal('911'), Type.Literal('bell'), Type.Literal('contact')]);
const PlannedAlertsJson = Type.Array(Type.Object({
    kind: Type.Union([AlertKindJson, Type.Literal('link-home'), Type.Literal('link-hold'), Type.Literal('link-silent')], { description: 'An emergency button, or lost link: fly home, hold a minute then fly home, or go silent' }),
    from: Type.Integer({ minimum: 0 }),
    to: Type.Union([Type.Null(), Type.Integer({ minimum: 0 })]),
}), { maxItems: 20, description: 'When it presses its emergency button or loses link, and when that ends, in milliseconds from the start' });

const IconJson = Type.Optional(Type.String({ maxLength: 40, description: 'One of the icons of the scenarios route; empty for the usual one' }));

const EditsJson = Type.Array(Type.Object({
    item: Type.Integer({ minimum: 0 }),
    callsign: Type.String({ minLength: 1, maxLength: 100 }),
    type: Type.String({ maxLength: 50 }),
    heights: Type.Array(Type.Number({ minimum: 0, maximum: 60000 }), { maxItems: 100 }),
    alerts: Type.Optional(PlannedAlertsJson),
    icon: IconJson,
}), { maxItems: 200, default: [], description: 'Units with another name, type or heights in feet (at the start, then one for each order to climb or descend), and other things on the map with another name (type empty, no heights)' });

const DetailJson = Type.Object({
    origin: Type.Array(Type.Number()),
    duration: Type.Integer(),
    preview: Type.Array(Type.Object({
        item: Type.Integer(),
        thing: Type.String(),
        kind: Type.String(),
        label: Type.String(),
        east: Type.Number(),
        north: Type.Number(),
        radius: Type.Number(),
        type: Type.String(),
        side: Type.String(),
        icon: Type.String(),
    })),
    timeline: TimelineJson,
    units: Type.Array(Type.Object({
        item: Type.Integer(),
        callsign: Type.String(),
        type: Type.String(),
        heights: Type.Array(Type.Array(Type.Number())),
        alerts: PlannedAlertsJson,
        icon: Type.String(),
    })),
});

const Lat = Type.Number({ minimum: -80, maximum: 80 }), Lon = Type.Number({ minimum: -180, maximum: 180 });
const Time = Type.Integer({ minimum: 0, maximum: 4 * 60 * 60 * 1000 });
/**
 * A number or null in an answer. Not a Union: CloudTAK's checker converts values, and with
 * null listed first it turns 0 into null (heading 000, landing at 0 ft). With both in one
 * list nothing is converted.
 */
const NumberOrNull = (description: string) => Type.Unsafe<number | null>({ type: ['number', 'null'], description });
const Metres = Type.Number({ minimum: 0, maximum: 100_000 });
const Point = Type.Array(Type.Number(), { minItems: 2, maxItems: 2 });
const Side = Type.Union([Type.Literal('friend'), Type.Literal('neutral'), Type.Literal('unknown'), Type.Literal('hostile')]);
const OwnJson = Type.Object({
    title: Type.String({ minLength: 1, maxLength: 80 }),
    duration: Type.Integer({ minimum: 60_000, maximum: 4 * 60 * 60 * 1000 }),
    units: Type.Array(Type.Object({
        callsign: Type.String({ minLength: 1, maxLength: 30 }),
        type: Type.String({ maxLength: 50 }),
        side: Side,
        lat: Lat,
        lon: Lon,
        alt: Type.Number({ minimum: 0, maximum: 60000 }),
        t: Time,
        orders: Type.Array(Type.Object({
            t: Time,
            do: Type.Union([Type.Literal('go'), Type.Literal('drive'), Type.Literal('circle'), Type.Literal('search'), Type.Literal('patrol'), Type.Literal('height'), Type.Literal('heading'), Type.Literal('stay'), Type.Literal('side'), Type.Literal('leave')]),
            heading: Type.Optional(Type.Number({ minimum: 0, maximum: 360 })),
            turn: Type.Optional(Type.Union([Type.Literal('left'), Type.Literal('right')])),
            lat: Type.Optional(Lat),
            lon: Type.Optional(Lon),
            radius: Type.Optional(Type.Number({ minimum: 20, maximum: 50_000 })),
            speed: Type.Optional(Type.Number({ minimum: 0.5, maximum: 700 })),
            straight: Type.Optional(Type.Boolean()),
            alt: Type.Optional(Type.Number({ minimum: 0, maximum: 60000 })),
            side: Type.Optional(Side),
            points: Type.Optional(Type.Array(Point, { minItems: 2, maxItems: 100 })),
        }), { maxItems: 30 }),
        alerts: PlannedAlertsJson,
        icon: IconJson,
    }), { maxItems: 60 }),
    areas: Type.Array(Type.Object({
        id: Type.String({ minLength: 1, maxLength: 60 }),
        kind: Type.Union([Type.Literal('fire'), Type.Literal('flood'), Type.Literal('zone'), Type.Literal('incident')]),
        label: Type.String({ maxLength: 100 }),
        lat: Lat,
        lon: Lon,
        t: Time,
        until: Type.Union([Type.Null(), Time]),
        radius: Metres,
        grown: Metres,
        growMs: Time,
        urgent: Type.Boolean(),
        icon: IconJson,
    }), { maxItems: 60 }),
    lines: Type.Array(Type.Object({
        id: Type.String({ maxLength: 60 }),
        t: Time,
        from: Point,
        to: Point,
        label: Type.String({ maxLength: 100 }),
        color: Type.String({ maxLength: 20 }),
        dashed: Type.Boolean(),
        until: Type.Union([Type.Null(), Time]),
    }), { maxItems: 60 }),
    messages: Type.Array(Type.Object({
        t: Time,
        from: Type.String({ maxLength: 60 }),
        text: Type.String({ minLength: 1, maxLength: 500 }),
        urgent: Type.Boolean(),
    }), { maxItems: 200 }),
    scenes: Type.Optional(Type.Array(SceneJson, { maxItems: 40 })),
}, { description: 'A scenario someone made themselves. Times in milliseconds, distances in metres, heights in feet, speeds in metres a second' });
/** A ready-made scenario by its name, or one's own */
const ChoiceJson = {
    scenario: Type.Optional(Type.String({ maxLength: 100 })),
    own: Type.Optional(OwnJson),
};

const ExerciseStateJson = Type.Object({
        id: Type.String(),
        scenario: Type.String(),
        title: Type.String(),
        status: Type.String(),
        error: Type.String(),
        live: Type.Union([Type.Null(), Type.Object({
            channel: Type.String(),
            sent: Type.Integer({ description: 'Updates sent to the channel' }),
            error: Type.String(),
        })], { description: 'The TAK channel it is sent to, or nothing in a dry run' }),
        lat: Type.Number(),
        lon: Type.Number(),
        turn: Type.Number(),
        limits: LimitsJson,
        speed: Type.Number(),
        alerts: Type.Array(Type.Object({
            unit: Type.String(),
            name: Type.String(),
            kind: Type.String(),
            from: Type.Integer(),
            to: Type.Integer(),
            now: Type.Boolean(),
        })),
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
        loop: Type.Boolean({ description: 'Starts again when it ends' }),
        round: Type.Integer({ description: 'How many times it has started' }),
        startsIn: NumberOrNull('Milliseconds until it starts, or starts again'),
        elapsed: Type.Integer(),
        jumping: NumberOrNull('Where a jump is going while it runs'),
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
            icon: Type.String({ description: 'Its picture, one of the icons of the scenarios route' }),
            cot: Type.String({ description: 'The CoT type' }),
            lat: Type.Number(),
            lon: Type.Number(),
            air: Type.Boolean(),
            alt: Type.Number(),
            altTarget: NumberOrNull('The height it climbs or descends to, in feet'),
            moving: Type.Boolean(),
            alert: Type.String(),
            link: Type.Union([Type.Null(), Type.Object({ behavior: Type.String(), phase: Type.String(), drone: Type.Boolean() })]),
            heading: NumberOrNull('The heading it was told to fly, in degrees'),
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
            icon: Type.String(),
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
    });

const ExerciseJson = Type.Object({
    exercise: Type.Union([Type.Null(), ExerciseStateJson]),
});

/** The channels this person is in, may send to and has switched on, as TAK Server sees it now */
async function trainingChannels(config: ConfigStateless, email: string): Promise<string[]> {
    const api = await new TAKServerControl(config).asUser(email);
    const groups = (await api.Group.list({ useCache: true })).data;
    return [...new Set(groups.filter((g) => g.active && g.direction === 'IN' && isTraining(g.name)).map((g) => g.name))].sort();
}

function sendTo(config: ConfigStateless, email: string, channel: string): Channel {
    return {
        channel,
        allowed: async () => (await trainingChannels(config, email)).includes(channel),
        send: async (show, remove) => {
            const cots = [
                ...await Promise.all(show.map((f) => CoTParser.from_geojson(f as Parameters<typeof CoTParser.from_geojson>[0]))),
                ...remove.map((id) => new ForceDelete(id)),
            ];
            // TAK Server gives it to this channel only, and refuses it if the person is not in there
            for (const cot of cots) cot.addDest({ group: channel });
            await config.hub.submitCots({ connection: email, cots, ensureProfile: true, confirm: true });
        },
    };
}

function forPerson(err: unknown): unknown {
    return err instanceof ExerciseError ? new Err(400, null, err.message) : err;
}

export default async function router(schema: Schema, config: ConfigStateless) {
    await schema.get('/simtak/scenarios', {
        name: 'SimTAK Scenarios',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'Ready-made training scenarios',
        res: Type.Object({
            version: Type.String(),
            types: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), air: Type.Boolean(), fixed: Type.Boolean(), speed: Type.Number(), alt: Type.Number(), icon: Type.String(), sidc: Type.String(), color: Type.String() })),
            icons: Type.Array(Type.Object({ id: Type.String(), label: Type.String(), path: Type.String(), whole: Type.Boolean({ description: 'Has colors of its own' }) })),
            marks: Type.Record(Type.String(), Type.String(), { description: 'The icon of what is not a unit' }),
            items: Type.Array(Type.Object(ScenarioJson)),
        }),
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            res.json({
                version: VERSION,
                types: Object.entries(TYPES).map(([id, type]) => ({ id, label: type.label, air: type.air, fixed: type.fixed ?? false, speed: type.speed, alt: type.alt, icon: type.icon, sidc: type.sidc, color: type.color })),
                icons: Object.entries(ICONS).map(([id, i]) => ({ id, label: i.label, path: i.path, whole: i.whole ?? false })),
                marks: MARKS,
                items: SCENARIOS.map((s) => ({ id: s.id, title: s.title, group: s.group, about: s.about, duration: s.duration, units: s.units, scenes: s.timeline.scenes.length, ...(s.place ? { place: s.place } : {}) })),
            });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.get('/simtak/scenarios/:scenario', {
        name: 'SimTAK Scenario Preview',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'Where everything in a scenario starts, in metres from its middle, and its timeline in milliseconds',
        params: Type.Object({ scenario: Type.String({ maxLength: 100 }) }),
        res: DetailJson,
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            const found = chosen(req.params);
            if (!found) throw new Err(404, null, 'That scenario does not exist.');
            res.json(detail(found));
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.post('/simtak/own/check', {
        name: 'Check Own SimTAK Scenario',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'Whether a scenario someone made can be played, and the same about it as for a ready-made one. It is not kept on the server',
        body: Type.Object({ own: OwnJson }),
        res: DetailJson,
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            res.json(told(() => detail(ownScenario(req.body.own))));
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.post('/simtak/own/copy', {
        name: 'Copy SimTAK Scenario',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'A scenario at a place, with its changes, as one that can be edited',
        body: Type.Object({
            ...ChoiceJson,
            lat: Type.Number({ minimum: -80, maximum: 80 }),
            lon: Type.Number({ minimum: -180, maximum: 180 }),
            turn: Type.Number({ minimum: 0, maximum: 360, default: 0 }),
            moves: MovesJson,
            edits: EditsJson,
        }),
        res: Type.Object({ own: OwnJson }),
    }, async (req, res) => {
        try {
            await Auth.as_user(config, req);
            res.json({ own: told(() => asOwn(edited(req.body, []).scenario, req.body)) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.post('/simtak/staging', {
        name: 'SimTAK Staging Spots',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'Airports, helipads, stations and parking lots units could start from, and rivers for floods, best first',
        body: Type.Object({
            ...ChoiceJson,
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

    await schema.get('/simtak/channels', {
        name: 'SimTAK Channels',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'The training channels this person is in and has switched on: an exercise can be sent to one of them',
        res: Type.Object({ channels: Type.Array(Type.String()) }),
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ channels: await trainingChannels(config, user.email) });
        } catch (err) {
            Err.respond(err, res);
        }
    });

    await schema.get('/simtak/exercise', {
        name: 'SimTAK Exercise',
        group: 'SimTAK',
        security: Auth.security({}),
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
        security: Auth.security({}),
        description: 'Start a scenario at a place. Without a channel it is a dry run: nothing is sent to a TAK Server',
        body: Type.Object({
            ...ChoiceJson,
            lat: Type.Number({ minimum: -80, maximum: 80 }),
            lon: Type.Number({ minimum: -180, maximum: 180 }),
            turn: Type.Number({ minimum: 0, maximum: 360, default: 0 }),
            moves: MovesJson,
            edits: EditsJson,
            limits: LimitsJson,
            loop: Type.Optional(Type.Boolean({ description: 'Start again when it ends. Only in a dry run' })),
            wait: Type.Optional(Type.Integer({ minimum: 0, maximum: 24 * 60 * 60 * 1000, description: 'Start after this many milliseconds. Only in a dry run' })),
            live: Type.Optional(Type.Object({
                channel: Type.String({ minLength: 1, maxLength: 200 }),
                confirm: Type.String({ maxLength: 200, description: 'The name of the channel again, typed by the person' }),
            }, { description: 'Send it to this training channel' })),
        }),
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            const { live, ...opts } = req.body;
            if (live) {
                if (live.confirm !== live.channel) throw new ExerciseError(`Type ${live.channel} to confirm.`);
                if (!(await trainingChannels(config, user.email)).includes(live.channel)) throw new ExerciseError(`${live.channel} is not a training channel you are in and have switched on.`);
            }
            res.json({ exercise: exercises.start(user.email, opts, live && sendTo(config, user.email, live.channel)) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.get('/simtak/timeline', {
        name: 'SimTAK Timeline',
        group: 'SimTAK',
        security: Auth.security({}),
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
        security: Auth.security({}),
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

    await schema.post('/simtak/speed', {
        name: 'Set SimTAK Speed',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'Play the exercise this person has running faster, up to 10 times',
        body: Type.Object({ speed: Type.Number({ minimum: 1, maximum: 10 }) }),
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ exercise: exercises.setSpeed(user.email, req.body.speed) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.post('/simtak/loop', {
        name: 'SimTAK Loop',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'Start the exercise this person has running again each time it ends, or not any more. Only in a dry run',
        body: Type.Object({ on: Type.Boolean() }),
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ exercise: exercises.setLoop(user.email, req.body.on) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.post('/simtak/jump', {
        name: 'SimTAK Jump',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'Go to a time in the exercise this person has running. Back in time it starts over, so changes made while it played are gone',
        body: Type.Object({ to: Type.Integer({ minimum: 0, maximum: 4 * 60 * 60 * 1000, description: 'Milliseconds from the start' }) }),
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ exercise: await exercises.jump(user.email, req.body.to) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.post('/simtak/alert', {
        name: 'SimTAK Alert',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'A simulated unit presses its emergency button, or without a kind lets it go. Not sent to a TAK Server',
        body: Type.Object({ unit: Type.String({ maxLength: 100 }), kind: Type.Union([Type.Null(), AlertKindJson]) }),
        res: ExerciseJson,
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            res.json({ exercise: exercises.alert(user.email, req.body.unit, req.body.kind) });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.post('/simtak/order', {
        name: 'SimTAK Order',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'An order to a simulated unit while it plays: fly a heading, climb or descend, change speed, lose link or get it back. Dry run: nothing is sent to a TAK Server',
        body: Type.Object({
            unit: Type.String({ maxLength: 100 }),
            // One object, not a choice of objects: the validator drops fields of the other choices
            order: Type.Object({
                kind: Type.Union([Type.Literal('fly'), Type.Literal('link'), Type.Literal('restore')]),
                heading: Type.Optional(Type.Number({ minimum: 0, maximum: 360 })),
                by: Type.Optional(Type.Number({ minimum: 1, maximum: 359 })),
                turn: Type.Optional(Type.Union([Type.Literal('left'), Type.Literal('right')])),
                speed: Type.Optional(Type.Number({ minimum: 0.5, maximum: 700, description: 'Metres a second' })),
                alt: Type.Optional(Type.Number({ minimum: 0, maximum: 60000, description: 'Feet' })),
                behavior: Type.Optional(Type.Union([Type.Literal('home'), Type.Literal('hold'), Type.Literal('silent')], { description: 'For lost link' })),
            }),
        }),
        res: Type.Object({ note: Type.String(), exercise: ExerciseStateJson }),
    }, async (req, res) => {
        try {
            const user = await Auth.as_user(config, req);
            const o = req.body.order;
            const order: Order = o.kind === 'restore' ? { kind: 'restore' }
                : o.kind === 'link' ? { kind: 'link', behavior: o.behavior ?? 'home' }
                    : { kind: 'fly', heading: o.heading, by: o.by, turn: o.turn, speed: o.speed, alt: o.alt };
            const { note, state } = await exercises.order(user.email, req.body.unit, order);
            res.json({ note, exercise: state });
        } catch (err) {
            Err.respond(forPerson(err), res);
        }
    });

    await schema.post('/simtak/exercise/:command', {
        name: 'Control SimTAK Exercise',
        group: 'SimTAK',
        security: Auth.security({}),
        description: 'Pause or resume the exercise this person has running, or start one now that waits for its time',
        params: Type.Object({ command: Type.Union([Type.Literal('pause'), Type.Literal('resume'), Type.Literal('start')]) }),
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
        security: Auth.security({}),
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
