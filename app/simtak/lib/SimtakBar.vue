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
            <SimtakScene v-if='wide && ex.status !== "waiting"' />
            <div
                v-if='wide && state.timelineOpen && ex.status !== "waiting"'
                class='st-drawer'
            >
                <SimtakTimeline :view='view' />
            </div>
        </div>
        <div :class='wide ? "st-wide" : "d-flex align-items-center gap-2"'>
            <button
                v-if='ex.status === "waiting"'
                type='button'
                :disabled='state.busy'
                @click='startNow'
            >
                Start now
            </button>
            <button
                v-else-if='ex.status === "paused"'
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
            <span
                v-if='ex.status === "waiting"'
                class='st-clock'
            >{{ ex.startsIn === 0 ? 'Waiting for room on the server' : `Starts ${timeIn(ex.startsIn ?? 0)}, in ${countdown(ex.startsIn ?? 0)}` }}</span>
            <span
                v-else-if='ex.startsIn !== null'
                class='st-clock'
            >Starts again in {{ countdown(ex.startsIn) }}</span>
            <span
                v-else
                class='st-clock'
            >{{ state.jumpTo !== null ? `Jumping to ${clock(state.jumpTo)}…` : clock(ex.elapsed) }} / {{ clock(ex.duration) }}</span>
            <select
                v-if='wide && ex.status !== "waiting"'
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
                v-else-if='ex.speed > 1 && ex.status !== "waiting"'
                class='st-count'
            >{{ ex.speed }}×</span>
            <template v-if='wide && ex.status !== "waiting"'>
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
import SimtakScene from './SimtakScene.vue';
import SimtakTimeline from './SimtakTimeline.vue';
import { clock, countdown, pause, resume, setSpeed, startNow, state, stop, timeIn } from './store.ts';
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
