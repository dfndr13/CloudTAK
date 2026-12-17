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
                <optgroup label='Emergency button'>
                    <option
                        v-for='(name, kind) in ALERTS'
                        :key='kind'
                        :value='String(kind)'
                        v-text='name'
                    />
                </optgroup>
                <optgroup :label='isDrone(props.type) ? "Lost link" : "Lost contact"'>
                    <option
                        v-for='(name, kind) in linkKinds(props.type)'
                        :key='kind'
                        :value='String(kind)'
                        v-text='name'
                    />
                </optgroup>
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
            Add an alert or lost link
        </button>
        <p
            v-if='alerts.some((a) => a.kind.startsWith("link-"))'
            class='st-muted'
        >
            With lost link it sends nothing{{ isDrone(props.type) ? ' and cannot be steered' : '' }} until the end time, or the end of the scenario.
        </p>
    </div>
</template>

<script setup lang='ts'>
import { IconX } from '@tabler/icons-vue';
import SimtakTime from './SimtakTime.vue';
import { ALERTS, isDrone, linkKinds } from './store.ts';
import type { PlannedAlert } from './store.ts';

const props = defineProps<{ from: number; type: string }>();
const alerts = defineModel<PlannedAlert[]>({ required: true });

function add(): void {
    const last = alerts.value.at(-1);
    if (last?.to === null) last.to = last.from + 60_000;
    alerts.value.push({ kind: '911', from: (last?.to ?? props.from) + 60_000, to: null });
}
</script>
