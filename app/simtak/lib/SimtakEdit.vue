<template>
    <form
        v-if='plan || marker'
        ref='box'
        class='st-edit'
        novalidate
        @input='wrong = ""'
        @submit.prevent='save'
    >
        <label><span>Name</span><input
            v-model='form.callsign'
            type='text'
            :maxlength='plan ? 30 : 60'
            autocomplete='off'
        ></label>
        <label v-if='plan'><span>Type</span><select v-model='form.type'>
            <option
                v-for='t in types'
                :key='t.id'
                :value='t.id'
                v-text='t.label'
            />
        </select></label>
        <p
            v-if='marker'
            class='st-muted'
        >
            The name on the map and in the timeline. Messages stay as written.
        </p>
        <SimtakIcons
            v-model='form.icon'
            :usual='usual'
        />
        <template v-if='plan && air'>
            <label
                v-for='(h, i) in plan.heights'
                :key='i'
            ><span>{{ i ? `From ${clock(h[0])}` : 'Starts at' }}</span><input
                v-model='form.heights[i]'
                type='number'
                min='0'
                max='60000'
                step='50'
                required
            > ft</label>
            <p class='st-muted'>
                Above the ground. Messages that mention a height keep the old one.
            </p>
        </template>
        <template v-if='plan'>
            <h3>Alerts and lost link</h3>
            <SimtakAlerts
                v-model='form.alerts'
                :type='form.type'
                :from='plan.heights[0][0]'
            />
        </template>
        <div
            v-if='wrong'
            class='st-error'
            role='alert'
            v-text='wrong'
        />
        <div class='d-flex gap-2'>
            <button
                type='button'
                class='st-second flex-fill'
                @click='original'
            >
                As written
            </button>
            <button
                type='submit'
                class='flex-fill'
            >
                Save
            </button>
        </div>
    </form>
</template>

<script setup lang='ts'>
import { computed, onMounted, reactive, ref, useTemplateRef, watch } from 'vue';
import SimtakAlerts from './SimtakAlerts.vue';
import SimtakIcons from './SimtakIcons.vue';
import { lookOf } from './layers.ts';
import { clock, editUnit, rename, state } from './store.ts';

const props = defineProps<{ item: number }>();
const emit = defineEmits<{ done: [] }>();

const plan = state.units.find((u) => u.item === props.item);
const marker = plan ? undefined : state.preview.find((i) => i.item === props.item);
const now = state.edits[props.item];
const wrong = ref('');
const box = useTemplateRef<HTMLElement>('box');
// In the small panel on a phone it would open out of sight
onMounted(() => { box.value?.scrollIntoView({ block: 'nearest' }); });
// An emptied number field gives '', which is refused when saving
const form = reactive({
    callsign: now?.callsign ?? plan?.callsign ?? marker?.label ?? '',
    type: now?.type ?? plan?.type ?? '',
    icon: now?.icon ?? plan?.icon ?? marker?.icon ?? '',
    heights: [...(now?.heights ?? plan?.heights.map((h) => h[1]) ?? [])],
    alerts: (now?.alerts ?? plan?.alerts ?? []).map((a) => ({ ...a })),
});
const air = state.types.find((t) => t.id === plan?.type)?.air ?? false;
// Aircraft stay aircraft: the orders of one make no sense for the other
const types = computed(() => state.types.filter((t) => t.air === air));

const item = state.preview.find((i) => i.item === props.item);
const usual = computed(() => lookOf({ kind: item?.kind ?? '', type: form.type, side: item?.side ?? '', icon: '' }));
// A donkey that becomes an ambulance should look like one
watch(() => form.type, (type) => { form.icon = type === plan?.type ? plan.icon : ''; }, { flush: 'sync' });

function save(): void {
    wrong.value = marker ? rename(props.item, form.callsign, form.icon) : editUnit({ item: props.item, callsign: form.callsign, type: form.type, icon: form.icon, heights: [...form.heights], alerts: form.alerts.map((a) => ({ ...a })) });
    if (!wrong.value) emit('done');
}
function original(): void {
    if (marker) { form.callsign = marker.label; form.icon = marker.icon; }
    if (!plan) return;
    form.callsign = plan.callsign;
    form.type = plan.type;
    form.icon = plan.icon;
    form.heights = plan.heights.map((h) => h[1]);
    form.alerts = plan.alerts.map((a) => ({ ...a }));
}
</script>
