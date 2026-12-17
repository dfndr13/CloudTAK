<template>
    <div class='st-group'>
        <div
            v-for='(a, i) in alerts'
            :key='i'
            class='st-line st-alert-row'
        >
            <select
                v-model='a.kind'
                aria-label='Kind of alert'
            >
                <option
                    v-for='(name, kind) in ALERTS'
                    :key='kind'
                    :value='String(kind)'
                    v-text='name'
                />
            </select>
            <button
                type='button'
                class='st-second st-icon'
                title='Remove this alert'
                @click='alerts.splice(i, 1)'
            >
                <IconX :size='16' />
            </button>
            <label>at <SimtakTime v-model='a.from as number' /></label>
            <label>until <SimtakTime
                v-model='a.to'
                optional
                placeholder='the end'
            /></label>
        </div>
        <button
            type='button'
            class='st-second'
            @click='add'
        >
            Add a 911 alert
        </button>
    </div>
</template>

<script setup lang='ts'>
import { IconX } from '@tabler/icons-vue';
import SimtakTime from './SimtakTime.vue';
import { ALERTS } from './store.ts';
import type { PlannedAlert } from './store.ts';

const props = defineProps<{ from: number }>();
const alerts = defineModel<PlannedAlert[]>({ required: true });

function add(): void {
    const last = alerts.value.at(-1);
    if (last?.to === null) last.to = last.from + 60_000;
    alerts.value.push({ kind: '911', from: (last?.to ?? props.from) + 60_000, to: null });
}
</script>
