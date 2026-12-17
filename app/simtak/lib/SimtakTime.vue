<template>
    <input
        v-model='typed'
        type='text'
        inputmode='numeric'
        class='st-time'
        :placeholder='placeholder'
        autocomplete='off'
        maxlength='7'
        @change='read'
    >
</template>

<script setup lang='ts'>
/** A time from the start, as minutes:seconds. Plain "5" means 5 minutes. Empty is only for a time that may be missing */
import { ref, watch } from 'vue';

const props = withDefaults(defineProps<{ optional?: boolean; placeholder?: string }>(), { optional: false, placeholder: 'min:sec' });
const time = defineModel<number | null>({ required: true });
const show = (ms: number | null) => (ms === null ? '' : `${String(Math.floor(ms / 60000))}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`);
const typed = ref(show(time.value));
watch(time, (ms) => { typed.value = show(ms); });

function read(): void {
    const found = /^\s*(\d{1,3})(?:[:.](\d{1,2}))?\s*$/.exec(typed.value);
    if (found && Number(found[2] ?? 0) < 60) time.value = (Number(found[1]) * 60 + Number(found[2] ?? 0)) * 1000;
    else if (props.optional && !typed.value.trim()) time.value = null;
    typed.value = show(time.value);
}
</script>
