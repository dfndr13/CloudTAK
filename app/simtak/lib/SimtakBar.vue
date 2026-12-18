<template>
    <div
        v-if='ex'
        class='simtak simtak-bar'
    >
        <div class='st-above'>
            <div
                v-if='latest'
                class='st-feed'
                :class='{ "st-red": latest.kind === "alert" && alarmed.has(latest.from) }'
            >
                <time>{{ clock(latest.t) }}</time><b>{{ latest.from }}:</b> {{ latest.text }}
            </div>
            <div
                v-if='wide && state.timelineOpen'
                class='st-drawer'
            >
                <SimtakTimeline :view='view' />
            </div>
        </div>
        <div :class='wide ? "st-wide" : "d-flex align-items-center gap-2"'>
            <button
                v-if='ex.status === "paused"'
                type='button'
                class='st-second st-icon'
                title='Resume'
                :disabled='state.busy'
                @click='resume'
            >
                <IconPlayerPlayFilled :size='18' />
            </button>
            <button
                v-else
                type='button'
                class='st-second st-icon'
                title='Pause'
                :disabled='state.busy || ex.status !== "playing"'
                @click='pause'
            >
                <IconPlayerPauseFilled :size='18' />
            </button>
            <span
                class='st-badge'
                :class='{ "st-on": ex.live }'
                :title='ex.live ? ex.live.error || `Everyone in ${ex.live.channel} sees this` : "Only you see this"'
                v-text='ex.live ? ex.live.error ? "NOT SENDING" : `LIVE: ${ex.live.channel}` : "DRY RUN"'
            />
            <span class='st-clock'>{{ state.jumpTo !== null ? `Jumping to ${clock(state.jumpTo)}…` : clock(ex.elapsed) }} / {{ clock(ex.duration) }}</span>
            <select
                v-if='wide'
                class='st-select'
                title='Speed'
                :value='ex.speed'
                :disabled='state.busy || ex.status === "finished"'
                @change='setSpeed(Number(($event.target as HTMLSelectElement).value))'
            >
                <option
                    v-for='n in [1, 2, 5, 10]'
                    :key='n'
                    :value='n'
                >
                    {{ n }}×
                </option>
            </select>
            <span
                v-else-if='ex.speed > 1'
                class='st-count'
            >{{ ex.speed }}×</span>
            <template v-if='wide'>
                <div
                    v-if='state.timelineOpen'
                    class='st-segmented'
                >
                    <button
                        type='button'
                        :aria-pressed='view === "lanes"'
                        @click='view = "lanes"'
                    >
                        Lanes
                    </button>
                    <button
                        type='button'
                        :aria-pressed='view === "heights"'
                        @click='view = "heights"'
                    >
                        Heights
                    </button>
                    <button
                        type='button'
                        :aria-pressed='view === "list"'
                        @click='view = "list"'
                    >
                        List
                    </button>
                </div>
                <button
                    type='button'
                    class='st-second st-icon'
                    :title='state.timelineOpen ? "Hide the timeline" : "Show the timeline"'
                    @click='state.timelineOpen = !state.timelineOpen'
                >
                    <IconChevronDown
                        v-if='state.timelineOpen'
                        :size='18'
                    />
                    <IconChevronUp
                        v-else
                        :size='18'
                    />
                </button>
            </template>
            <button
                type='button'
                class='st-stop'
                :disabled='state.busy'
                @click='stop'
            >
                Stop
            </button>
        </div>
    </div>
</template>

<script setup lang='ts'>
import { computed, ref } from 'vue';
import { IconChevronDown, IconChevronUp, IconPlayerPauseFilled, IconPlayerPlayFilled } from '@tabler/icons-vue';
import SimtakTimeline from './SimtakTimeline.vue';
import { clock, pause, resume, setSpeed, state, stop } from './store.ts';
import { wide } from './wide.ts';

const view = ref<'lanes' | 'heights' | 'list'>('lanes');
const ex = computed(() => state.exercise);
/** The newest message, for ten seconds */
const latest = computed(() => {
    const m = ex.value?.comms.at(-1);
    return m && ex.value && ex.value.elapsed - m.t < 10_000 * ex.value.speed ? m : undefined;
});
const alarmed = computed(() => new Set((ex.value?.units ?? []).filter((u) => u.alert).map((u) => u.callsign)));
</script>
