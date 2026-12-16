<template>
    <form
        v-if='plan'
        ref='box'
        class='st-edit'
        novalidate
        @input='wrong = ""'
        @submit.prevent='save'
    >
        <label><span>Name</span><input
            v-model='form.callsign'
            type='text'
            maxlength='30'
            autocomplete='off'
        ></label>
        <label><span>Type</span><select v-model='form.type'>
            <option
                v-for='t in types'
                :key='t.id'
                :value='t.id'
                v-text='t.label'
            />
        </select></label>
        <template v-if='air'>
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
import { computed, onMounted, reactive, ref, useTemplateRef } from 'vue';
import { clock, editUnit, state } from './store.ts';

const props = defineProps<{ item: number }>();
const emit = defineEmits<{ done: [] }>();

const plan = state.units.find((u) => u.item === props.item);
const now = state.edits[props.item];
const wrong = ref('');
const box = useTemplateRef<HTMLElement>('box');
// In the small panel on a phone it would open out of sight
onMounted(() => { box.value?.scrollIntoView({ block: 'nearest' }); });
// An emptied number field gives '', which is refused when saving
const form = reactive({
    callsign: now?.callsign ?? plan?.callsign ?? '',
    type: now?.type ?? plan?.type ?? '',
    heights: [...(now?.heights ?? plan?.heights.map((h) => h[1]) ?? [])],
});
const air = state.types.find((t) => t.id === plan?.type)?.air ?? false;
// Aircraft stay aircraft: the orders of one make no sense for the other
const types = computed(() => state.types.filter((t) => t.air === air));

function save(): void {
    wrong.value = editUnit({ item: props.item, callsign: form.callsign, type: form.type, heights: [...form.heights] });
    if (!wrong.value) emit('done');
}
function original(): void {
    if (!plan) return;
    form.callsign = plan.callsign;
    form.type = plan.type;
    form.heights = plan.heights.map((h) => h[1]);
}
</script>
