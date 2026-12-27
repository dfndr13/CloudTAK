<template>
    <div
        v-if='unit'
        ref='box'
        class='st-edit'
    >
        <label><span>Name</span><input
            v-model='unit.callsign'
            type='text'
            maxlength='30'
            autocomplete='off'
        ></label>
        <label><span>Type</span><select
            v-model='unit.type'
            @change='unit.icon = ""'
        >
            <option
                v-for='t in types'
                :key='t.id'
                :value='t.id'
                v-text='t.label'
            />
        </select></label>
        <SimtakIcons
            v-model='unit.icon'
            :usual='lookOf({ ...ownLook(unit), icon: "" })'
        />
        <label><span>Side</span><select v-model='unit.side'>
            <option
                v-for='(name, id) in SIDES'
                :key='id'
                :value='id'
                v-text='name'
            />
        </select></label>
        <label><span>Appears at</span><SimtakTime v-model='unit.t' /></label>
        <label v-if='type?.air'><span>Height</span><input
            :value='unit.alt'
            type='number'
            min='0'
            max='60000'
            step='50'
            @change='number($event, 0, 60000, (n) => { if (unit) unit.alt = n; })'
        > ft</label>
        <h3>Orders</h3>
        <p
            v-if='!unit.orders.length'
            class='st-muted'
        >
            None: it stays where it is.
        </p>
        <div
            v-for='(o, i) in unit.orders'
            :key='i'
            class='st-group st-order-row'
        >
            <div class='st-line'>
                <b class='flex-grow-1'>{{ i + 1 }}. {{ WHAT[o.do] }}</b>
                <label>at <SimtakTime v-model='o.t' /></label>
                <button
                    type='button'
                    class='st-second st-icon'
                    title='Remove this order'
                    @click='drop(i)'
                >
                    <IconX :size='16' />
                </button>
            </div>
            <div
                v-if='needsPlace(o)'
                class='st-line'
            >
                <button
                    type='button'
                    :class='{ "st-second": o.lat !== undefined }'
                    :aria-pressed='build.asking === `order ${index} ${i}`'
                    @click='ask(`order ${index} ${i}`)'
                >
                    {{ o.lat === undefined ? 'Pick the place' : 'Another place' }}
                </button>
                <label v-if='o.do === "circle" || o.do === "search"'>{{ o.do === 'circle' ? 'radius' : 'half width' }} <input
                    :value='Math.round((o.radius ?? 800) * FT)'
                    type='number'
                    min='100'
                    step='100'
                    @change='number($event, 100, 160000, (n) => { o.radius = n / FT; delete o.points; })'
                > ft</label>
                <label v-if='o.do !== "circle"'>speed <input
                    :value='o.speed === undefined && o.do === "drive" ? "" : Math.round((o.speed ?? type?.speed ?? 0) * MPH)'
                    :placeholder='o.do === "drive" ? "normal" : ""'
                    type='number'
                    min='2'
                    step='5'
                    @change='speed($event, o)'
                > mph</label>
            </div>
            <label
                v-if='o.do === "drive"'
                class='st-check'
            ><input
                type='checkbox'
                :checked='o.straight'
                @change='o.straight = ($event.target as HTMLInputElement).checked'
            > Straight there, not by road</label>
            <label v-if='o.do === "height"'><span>Height</span><input
                :value='o.alt'
                type='number'
                min='0'
                max='60000'
                step='50'
                @change='number($event, 0, 60000, (n) => { o.alt = n; })'
            > ft</label>
            <div
                v-if='o.do === "heading"'
                class='st-line'
            >
                <label>heading <input
                    :value='o.heading'
                    type='number'
                    min='0'
                    max='360'
                    step='5'
                    aria-label='Heading in degrees'
                    @change='number($event, 0, 360, (n) => { o.heading = n % 360; })'
                >°</label>
                <select
                    :value='o.turn ?? ""'
                    aria-label='Which way it turns'
                    @change='turn($event, o)'
                >
                    <option value=''>shortest way</option>
                    <option value='left'>turning left</option>
                    <option value='right'>turning right</option>
                </select>
                <label>speed <input
                    :value='Math.round((o.speed ?? type?.speed ?? 0) * MPH)'
                    type='number'
                    min='2'
                    step='5'
                    @change='speed($event, o)'
                > mph</label>
            </div>
            <p
                v-if='o.do === "heading"'
                class='st-muted'
            >
                It flies that way until its next order.
            </p>
            <label v-if='o.do === "side"'><span>Becomes</span><select v-model='o.side'>
                <option
                    v-for='(name, id) in SIDES'
                    :key='id'
                    :value='id'
                    v-text='name'
                />
            </select></label>
            <p
                v-if='arrives(unit, i) !== null'
                class='st-muted'
            >
                Gets there about {{ clock(arrives(unit, i) ?? 0) }}{{ late(i) ? ', after its next order' : '' }}
            </p>
        </div>
        <select
            aria-label='Add an order'
            value=''
            @change='order'
        >
            <option
                value=''
                disabled
            >
                Add an order…
            </option>
            <option
                v-for='id in orders'
                :key='id'
                :value='id'
                v-text='WHAT[id]'
            />
        </select>
        <h3>Alerts and lost link</h3>
        <SimtakAlerts
            :type='unit.type'
            v-model='unit.alerts'
            :from='unit.t'
        />
        <div class='d-flex gap-2'>
            <button
                type='button'
                class='st-stop flex-fill'
                @click='take("units", index)'
            >
                Remove
            </button>
            <button
                type='button'
                class='st-done flex-fill'
                @click='toggle(build.open)'
            >
                Done
            </button>
        </div>
    </div>
    <div
        v-else-if='area'
        ref='box'
        class='st-edit'
    >
        <label><span>Name</span><input
            v-model='area.label'
            type='text'
            maxlength='60'
            autocomplete='off'
        ></label>
        <SimtakIcons
            v-model='area.icon'
            :usual='lookOf({ ...ownLook(undefined, area), icon: "" })'
        />
        <label><span>Appears at</span><SimtakTime v-model='area.t' /></label>
        <label><span>Gone at</span><SimtakTime
            v-model='area.until'
            optional
            placeholder='stays'
        /></label>
        <label
            v-if='area.kind === "incident"'
            class='st-check'
        ><input
            v-model='area.urgent'
            type='checkbox'
        > Someone's life is in danger (red)</label>
        <template v-else>
            <label><span>Across</span><input
                :value='Math.round(area.radius * 2 * FT)'
                type='number'
                min='10'
                step='100'
                @change='number($event, 10, 600000, (n) => { if (!area) return; const same = area.grown === area.radius; area.radius = n / 2 / FT; if (same || area.grown < area.radius) area.grown = area.radius; })'
            > ft</label>
            <template v-if='area.kind !== "zone"'>
                <label><span>Grows to</span><input
                    :value='Math.round(area.grown * 2 * FT)'
                    type='number'
                    min='10'
                    step='100'
                    @change='number($event, 10, 600000, (n) => { if (!area) return; area.grown = Math.max(area.radius, n / 2 / FT); if (area.grown > area.radius && area.growMs < 1000) area.growMs = 120000; })'
                > ft</label>
                <label v-if='area.grown > area.radius'><span>In</span><SimtakTime v-model='area.growMs' /></label>
            </template>
        </template>
        <div class='d-flex gap-2'>
            <button
                type='button'
                class='st-stop flex-fill'
                @click='take("areas", index)'
            >
                Remove
            </button>
            <button
                type='button'
                class='st-done flex-fill'
                @click='toggle(build.open)'
            >
                Done
            </button>
        </div>
    </div>
    <div
        v-else-if='message'
        ref='box'
        class='st-edit'
    >
        <label><span>At</span><SimtakTime v-model='message.t' /></label>
        <label><span>From</span><input
            v-model='message.from'
            type='text'
            maxlength='60'
            list='simtak-names'
            autocomplete='off'
        ></label>
        <datalist id='simtak-names'>
            <option
                v-for='u in build.own?.units ?? []'
                :key='u.callsign'
                :value='u.callsign'
            />
        </datalist>
        <textarea
            v-model='message.text'
            rows='3'
            maxlength='500'
            aria-label='What is said'
            placeholder='What is said'
        />
        <div class='d-flex gap-2'>
            <button
                type='button'
                class='st-stop flex-fill'
                @click='take("messages", index)'
            >
                Remove
            </button>
            <button
                type='button'
                class='st-done flex-fill'
                @click='toggle(build.open)'
            >
                Done
            </button>
        </div>
    </div>
    <div
        v-else-if='scene'
        ref='box'
        class='st-edit'
    >
        <label><span>Starts at</span><SimtakTime v-model='scene.t' /></label>
        <label><span>Title</span><input
            v-model='scene.title'
            type='text'
            maxlength='60'
            autocomplete='off'
        ></label>
        <textarea
            v-model='scene.note'
            rows='3'
            maxlength='300'
            aria-label='What to watch for'
            placeholder='What to watch for, or a question to ask'
        />
        <h3>The map shows</h3>
        <p class='st-muted'>
            {{ scene.focus.length ? 'Only these, wherever they are then:' : 'Everything. Tick something to go closer.' }}
        </p>
        <div class='st-focus'>
            <label
                v-for='f in targets'
                :key='f.id'
                class='st-check'
            ><input
                v-model='scene.focus'
                type='checkbox'
                :value='f.id'
                :disabled='scene.focus.length >= 30 && !scene.focus.includes(f.id)'
            > {{ f.name }}</label>
        </div>
        <div class='d-flex gap-2'>
            <button
                type='button'
                class='st-stop flex-fill'
                @click='take("scenes", index)'
            >
                Remove
            </button>
            <button
                type='button'
                class='st-done flex-fill'
                @click='toggle(build.open)'
            >
                Done
            </button>
        </div>
    </div>
</template>

<script setup lang='ts'>
import { computed, onMounted, useTemplateRef } from 'vue';
import { IconX } from '@tabler/icons-vue';
import SimtakAlerts from './SimtakAlerts.vue';
import SimtakIcons from './SimtakIcons.vue';
import SimtakTime from './SimtakTime.vue';
import { AREA_NAMES, addOrder, arrives, ask, build, needsPlace, ownLook, take, toggle, typeOf } from './build.ts';
import { lookOf } from './layers.ts';
import type { Order } from './build.ts';
import { clock, state } from './store.ts';

const FT = 3.28084, MPH = 2.23694;
const SIDES: Record<string, string> = { friend: 'Friendly', neutral: 'Neutral', unknown: 'Unknown', hostile: 'Hostile' };
const WHAT: Record<string, string> = { go: 'Fly to', drive: 'Drive to', circle: 'Circle around', search: 'Search an area', patrol: 'Go back and forth to', height: 'Climb or descend', heading: 'Fly a heading', stay: 'Stop where it is', side: 'Change side', leave: 'Leave the map' };

const props = defineProps<{ kind: string; index: number }>();
const unit = computed(() => props.kind === 'unit' ? build.own?.units[props.index] : undefined);
const area = computed(() => props.kind === 'area' ? build.own?.areas[props.index] : undefined);
const message = computed(() => props.kind === 'message' ? build.own?.messages[props.index] : undefined);
const scene = computed(() => props.kind === 'scene' ? build.own?.scenes?.[props.index] : undefined);
/** What a scene can look at. Markers that are one thing at different times count once */
const targets = computed(() => {
    const areas = new Map((build.own?.areas ?? []).map((a) => [a.id, a.label || AREA_NAMES[a.kind]]));
    return [...(build.own?.units ?? []).map((u, i) => ({ id: `U${String(i + 1)}`, name: u.callsign || 'No name' })), ...[...areas].map(([id, name]) => ({ id, name }))];
});
const type = computed(() => typeOf(unit.value?.type ?? ''));
// Aircraft stay aircraft: the orders of one make no sense for the other
const types = computed(() => state.types.filter((t) => t.air === type.value?.air && t.fixed === type.value.fixed));
const orders = computed(() => type.value?.air ? ['go', 'circle', 'search', 'patrol', 'height', 'heading', 'stay', 'side', 'leave'] : type.value?.fixed ? ['side', 'leave'] : ['drive', 'patrol', 'stay', 'side', 'leave']);
const box = useTemplateRef<HTMLElement>('box');
// In the small panel on a phone it would open out of sight
onMounted(() => { box.value?.scrollIntoView({ block: 'nearest' }); });

/** Numbers outside the limits, or no number, go back to what it was */
function number(e: Event, low: number, high: number, use: (n: number) => void): void {
    const field = e.target as HTMLInputElement, n = field.valueAsNumber;
    if (n >= low && n <= high) use(n);
    else field.value = field.defaultValue;
}
function speed(e: Event, o: Order): void {
    if (!(e.target as HTMLInputElement).value) delete o.speed;
    else number(e, 2, 1500, (n) => { o.speed = n / MPH; });
}
function turn(e: Event, o: Order): void {
    const way = (e.target as HTMLSelectElement).value;
    if (way === 'left' || way === 'right') o.turn = way;
    else delete o.turn;
}
function drop(i: number): void {
    unit.value?.orders.splice(i, 1);
    if (build.asking) ask(build.asking);
}
function order(e: Event): void {
    const list = e.target as HTMLSelectElement;
    addOrder(props.index, list.value);
    list.value = '';
}
const late = (i: number) => {
    const u = unit.value, next = u?.orders.slice(i + 1).find((o) => needsPlace(o) || o.do === 'stay' || o.do === 'leave');
    return u && next ? (arrives(u, i) ?? 0) > next.t + 1000 : false;
};
</script>
