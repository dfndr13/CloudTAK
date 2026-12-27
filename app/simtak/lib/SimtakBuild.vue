<template>
    <div class='st-steps-head'>
        <h2>{{ build.id ? 'Change my scenario' : 'New scenario' }}</h2>
        <div class='st-line'>
            <input
                v-model='own.title'
                type='text'
                class='flex-grow-1'
                maxlength='80'
                placeholder='Name of the scenario'
                aria-label='Name of the scenario'
                autocomplete='off'
            >
            <label>lasts <SimtakTime v-model='length' /></label>
        </div>
    </div>
    <div
        ref='body'
        class='st-body'
    >
        <div
            v-if='build.error || state.error'
            class='st-error'
            role='alert'
            v-text='build.error || state.error'
        />
        <div
            v-if='hint'
            class='st-tap st-sticky'
        >
            {{ hint }}
            <button
                type='button'
                class='st-second'
                @click='ask(build.asking)'
            >
                Never mind
            </button>
        </div>
        <p
            v-else
            class='st-muted'
        >
            Add something, then click the map where it goes. Drag things to move them. Times are minutes:seconds from the start.
        </p>
        <div class='st-line'>
            <select
                v-model='type'
                class='flex-grow-1'
                aria-label='Kind of unit'
            >
                <optgroup label='Aircraft'>
                    <option
                        v-for='t in state.types.filter((x) => x.air)'
                        :key='t.id'
                        :value='t.id'
                        v-text='t.label'
                    />
                </optgroup>
                <optgroup label='On the ground'>
                    <option
                        v-for='t in ground'
                        :key='t.id'
                        :value='t.id'
                        v-text='t.label'
                    />
                </optgroup>
            </select>
            <button
                type='button'
                :disabled='own.units.length >= 60'
                @click='add(type)'
            >
                Add unit
            </button>
        </div>
        <div class='st-adds'>
            <button
                v-for='(name, kind) in AREA_NAMES'
                :key='kind'
                type='button'
                class='st-second'
                :aria-pressed='build.asking === `add ${kind}`'
                :disabled='own.areas.length >= 60'
                @click='add(String(kind))'
            >
                <SimtakPicture
                    v-bind='lookOf({ kind, type: "", side: "", icon: "" })'
                />{{ name }}
            </button>
        </div>

        <h2 class='mt-2 mb-0'>
            On the map ({{ own.units.length + own.areas.length }})
        </h2>
        <div class='st-pick'>
            <div
                v-for='row in rows'
                :key='row.key'
                class='st-row'
            >
                <button
                    type='button'
                    :aria-expanded='build.open === row.key'
                    :aria-pressed='build.open === row.key'
                    @click='toggle(row.key)'
                >
                    <SimtakPicture
                        v-bind='row.look'
                    />
                    <span class='st-name'>{{ row.name }}<small>{{ row.about }}</small></span>
                    <span
                        v-if='row.facts.length'
                        class='st-facts'
                    ><b
                        v-for='f in row.facts'
                        :key='f'
                        :class='{ "st-alert-text": /alert|bell|contact|link/i.test(f) }'
                    >{{ f }}</b></span>
                </button>
                <SimtakThing
                    v-if='build.open === row.key'
                    :kind='row.kind'
                    :index='row.index'
                />
            </div>
        </div>

        <h2 class='mt-2 mb-0'>
            Messages ({{ own.messages.length }})
        </h2>
        <div class='st-pick'>
            <div
                v-for='m in messages'
                :key='m.key'
                class='st-row'
            >
                <button
                    type='button'
                    :aria-expanded='build.open === m.key'
                    :aria-pressed='build.open === m.key'
                    @click='toggle(m.key)'
                >
                    <time class='st-muted'>{{ clock(m.t) }}</time>
                    <span class='st-name'>{{ m.from }}<small>{{ m.text || 'Nothing written yet' }}</small></span>
                </button>
                <SimtakThing
                    v-if='build.open === m.key'
                    kind='message'
                    :index='m.index'
                />
            </div>
        </div>
        <button
            type='button'
            class='st-second'
            :disabled='own.messages.length >= 200'
            @click='addMessage'
        >
            Add a message
        </button>

        <h2 class='mt-2 mb-0'>
            Scenes ({{ scenes.length }})
        </h2>
        <p class='st-muted'>
            Parts of the story. The map goes to each one, with a note only you see.
        </p>
        <div class='st-pick'>
            <div
                v-for='s in scenes'
                :key='s.key'
                class='st-row'
            >
                <button
                    type='button'
                    :aria-expanded='build.open === s.key'
                    :aria-pressed='build.open === s.key'
                    @click='toggle(s.key)'
                >
                    <time class='st-muted'>{{ clock(s.t) }}</time>
                    <span class='st-name'>{{ s.title || 'No title yet' }}<small>{{ s.note || 'No note' }}</small></span>
                </button>
                <SimtakThing
                    v-if='build.open === s.key'
                    kind='scene'
                    :index='s.index'
                />
            </div>
        </div>
        <button
            type='button'
            class='st-second'
            :disabled='scenes.length >= 40'
            @click='addScene'
        >
            Add a scene
        </button>
        <div
            v-if='own.lines.length'
            class='st-line'
        >
            <span class='st-muted flex-grow-1'>{{ own.lines.length }} planned-route and conflict lines came along. They stay where they are.</span>
            <button
                type='button'
                class='st-second'
                @click='own.lines = []'
            >
                Remove them
            </button>
        </div>
    </div>
    <div class='st-foot'>
        <button
            type='button'
            class='st-second'
            @click='leave'
        >
            {{ sure ? 'Throw away?' : 'Cancel' }}
        </button>
        <button
            type='button'
            class='st-second'
            :disabled='build.busy'
            @click='done'
        >
            Save
        </button>
        <button
            type='button'
            class='st-wider'
            :disabled='build.busy'
            @click='saveAndPlace'
        >
            Save and play
        </button>
    </div>
</template>

<script setup lang='ts'>
import { computed, ref, useTemplateRef, watch } from 'vue';
import SimtakThing from './SimtakThing.vue';
import SimtakTime from './SimtakTime.vue';
import { AREA_NAMES, add, addMessage, addScene, ask, build, closeBuild, hint, ownLook, save, saveAndPlace, toggle, typeOf } from './build.ts';
import type { Own, OwnUnit } from './build.ts';
import { lookOf } from './layers.ts';
import SimtakPicture from './SimtakPicture.vue';
import { clock, feet, plannedName, state } from './store.ts';

const MOVING = ['go', 'drive', 'circle', 'search', 'patrol', 'heading'];

const emit = defineEmits<{ saved: [] }>();
const body = useTemplateRef<HTMLElement>('body');
const type = ref('helicopter');
const EMPTY: Own = { title: '', duration: 0, units: [], areas: [], messages: [], lines: [] };
const own = computed(() => build.own ?? EMPTY);
const length = computed({ get: () => own.value.duration, set: (ms: number) => { own.value.duration = Math.max(60_000, Math.min(4 * 3600_000, ms)); } });
const ground = computed(() => {
    // The services first, then what armies use
    const service = ['fire_engine', 'fire_truck', 'water_tender', 'brush_truck', 'ambulance', 'le_ground', 'sar_ground', 'fire_station', 'eoc', 'ground_vehicle', 'utility_vehicle'];
    const rank = (id: string) => service.includes(id) ? service.indexOf(id) : 99;
    return state.types.filter((t) => !t.air).sort((a, b) => rank(a.id) - rank(b.id));
});
const rows = computed(() => [
    ...own.value.areas.map((a, index) => ({ key: `area ${String(index)}`, kind: 'area', index, name: a.label || AREA_NAMES[a.kind], look: lookOf(ownLook(undefined, a)), about: `${AREA_NAMES[a.kind]}, from ${clock(a.t)}${a.until === null ? '' : ` to ${clock(a.until)}`}`, facts: [] as string[] })),
    // Highest aircraft first, as in the Units list while it plays
    ...own.value.units.map((u, index) => ({ u, index, top: topOf(u) })).sort((a, b) => b.top - a.top).map(({ u, index }) => ({
        key: `unit ${String(index)}`, kind: 'unit', index, name: u.callsign || 'No name', look: lookOf(ownLook(u)),
        about: [typeOf(u.type)?.label, u.t ? `from ${clock(u.t)}` : '', u.orders.length ? `${String(u.orders.length)} order${u.orders.length > 1 ? 's' : ''}` : 'stays there'].filter(Boolean).join(', '),
        facts: [heightOf(u), speedOf(u), ...u.alerts.map((a) => `${plannedName(a.kind, u.type)} at ${clock(a.from)}`)].filter(Boolean),
    })),
]);

/** The highest it goes; vehicles below every aircraft */
function topOf(u: OwnUnit): number {
    if (!typeOf(u.type)?.air) return -1;
    return Math.max(u.alt, ...u.orders.filter((o) => o.do === 'height').map((o) => o.alt ?? 0));
}
/** Where it starts and every climb or descent after, like 500 ft ↑ 1,000 ft */
function heightOf(u: OwnUnit): string {
    if (!typeOf(u.type)?.air) return 'On the ground';
    let now = u.alt, text = now > 0 ? feet(now) : 'On the ground';
    for (const o of [...u.orders].sort((a, b) => a.t - b.t)) {
        if (o.do !== 'height' || o.alt === undefined || o.alt === now) continue;
        text += ` ${o.alt > now ? '↑' : '↓'} ${feet(o.alt)}`;
        now = o.alt;
    }
    // Shorter when it takes off: Ground ↑ 400 ft
    return text.replace(/^On the ground (?=[↑↓])/, 'Ground ');
}
/** The speeds it moves at, from its orders or the normal speed of its type */
function speedOf(u: OwnUnit): string {
    const type = typeOf(u.type);
    const moving = u.orders.filter((o) => MOVING.includes(o.do));
    if (!moving.length) return 'still';
    const mph = (ms: number) => Math.round(ms * 2.23694);
    const road = moving.some((o) => o.do === 'drive' && !o.straight && o.speed === undefined);
    const set = [...new Set(moving.filter((o) => !(o.do === 'drive' && o.speed === undefined && !o.straight)).map((o) => mph(o.speed ?? type?.speed ?? 0)))].sort((a, b) => a - b);
    const text = set.length > 1 ? `${String(set[0])}–${String(set[set.length - 1])} mph` : set.length ? `${String(set[0])} mph` : '';
    return [text, road ? 'road speed' : ''].filter(Boolean).join(', ');
}
const messages = computed(() => own.value.messages.map((m, index) => ({ ...m, index, key: `message ${String(index)}` })).sort((a, b) => a.t - b.t));

const scenes = computed(() => (own.value.scenes ?? []).map((s, index) => ({ ...s, index, key: `scene ${String(index)}` })).sort((a, b) => a.t - b.t));

const sure = ref(false);
watch(() => build.changed, () => { sure.value = false; });
function leave(): void {
    if (build.changed && !sure.value) { sure.value = true; return; }
    closeBuild();
}
async function done(): Promise<void> {
    if (!await save()) return;
    closeBuild();
    emit('saved');
}
// What is wrong is at the top
watch(() => build.error, (wrong) => { if (wrong) body.value?.scrollTo(0, 0); });
</script>
