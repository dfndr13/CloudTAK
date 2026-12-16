<template>
    <div
        class='simtak simtak-panel'
        :class='{ "st-peek": !ex && state.step > 1 }'
    >
        <div class='st-head'>
            <h1 :title='ex?.title'>
                <span>SimTAK</span>{{ ex ? short(ex.title) : 'Training' }}
            </h1>
            <span
                class='st-badge'
                title='Only you see this exercise. Nothing is sent to TAK.'
            >DRY RUN</span>
            <button
                type='button'
                class='st-second st-icon'
                title='Close'
                @click='close'
            >
                <IconX :size='18' />
            </button>
        </div>

        <template v-if='ex'>
            <div
                v-if='ex.status === "failed"'
                class='st-body'
            >
                <div
                    class='st-error'
                    role='alert'
                    v-text='ex.error'
                />
                <button
                    type='button'
                    class='st-second'
                    :disabled='state.busy'
                    @click='stop'
                >
                    Close
                </button>
            </div>
            <template v-else>
                <div class='st-play'>
                    <button
                        v-if='ex.status === "paused"'
                        type='button'
                        class='st-icon'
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
                    <span class='st-clock'>{{ STATUS[ex.status] ?? ex.status }} {{ clock(ex.elapsed) }}</span>
                    <button
                        type='button'
                        class='st-second'
                        @click='zoomTo'
                    >
                        Zoom
                    </button>
                    <button
                        type='button'
                        class='st-stop'
                        :disabled='state.busy'
                        @click='stop'
                    >
                        Stop
                    </button>
                </div>
                <div
                    class='st-tabs'
                    role='tablist'
                >
                    <button
                        v-for='t in tabs'
                        :key='t'
                        type='button'
                        role='tab'
                        :aria-selected='tab === t'
                        @click='chosen = t'
                    >
                        {{ t }}
                        <span
                            v-if='t !== "Timeline"'
                            class='st-count'
                        >{{ t === 'Units' ? ex.units.length : ex.comms.length }}</span>
                    </button>
                </div>
                <div
                    v-if='tab === "Timeline"'
                    class='st-body p-0 gap-0 overflow-hidden'
                >
                    <div class='st-segmented m-2'>
                        <button
                            type='button'
                            :aria-pressed='view === "lanes"'
                            @click='view = "lanes"'
                        >
                            Lanes
                        </button>
                        <button
                            type='button'
                            :aria-pressed='view === "list"'
                            @click='view = "list"'
                        >
                            List
                        </button>
                    </div>
                    <SimtakTimeline
                        class='flex-grow-1'
                        :view='view'
                    />
                </div>
                <div
                    v-else
                    class='st-body'
                >
                    <div
                        v-if='state.error'
                        class='st-error'
                        role='alert'
                        v-text='state.error'
                    />
                    <template v-if='tab === "Messages"'>
                        <p
                            v-if='!ex.comms.length'
                            class='st-muted'
                        >
                            None yet
                        </p>
                        <div
                            v-for='(m, i) in [...ex.comms].reverse()'
                            :key='ex.comms.length - i'
                            class='st-message'
                        >
                            <time>{{ clock(m.t) }}</time><b>{{ m.from }}:</b> {{ m.text }}
                        </div>
                    </template>
                    <ul
                        v-else
                        class='st-list'
                    >
                        <li
                            v-for='u in ex.units'
                            :key='u.uid'
                        >
                            <span
                                class='st-dot'
                                :style='{ background: u.color }'
                            />
                            <span class='st-name'>{{ u.callsign }} <span class='st-muted'>{{ u.label }}</span></span>
                            <span class='st-muted text-nowrap'>{{ u.moving ? `${Math.round(u.speed * 2.237)} mph` : 'still' }}</span>
                        </li>
                    </ul>
                    <p class='st-muted mt-auto'>
                        Only you see this. {{ ex.messages.toLocaleString() }} updates would have gone to TAK.
                    </p>
                </div>
            </template>
        </template>

        <template v-else>
            <div class='st-steps-head'>
                <h2>New exercise · {{ STEPS[state.step - 1] }}</h2>
                <ol class='st-steps'>
                    <li
                        v-for='(name, i) in STEPS'
                        :key='name'
                        :class='{ done: i + 1 < state.step, now: i + 1 === state.step }'
                        v-text='name'
                    />
                </ol>
            </div>
            <div
                ref='body'
                class='st-body'
            >
                <div
                    v-if='state.error'
                    class='st-error'
                    role='alert'
                    v-text='state.error'
                />
                <template v-if='state.step === 1'>
                    <p class='st-muted'>
                        What kind of exercise? Pick one, then put it anywhere on the map. Only you see it, and nothing is sent to TAK.
                    </p>
                    <div class='st-segmented flex-shrink-0'>
                        <button
                            v-for='g in groups'
                            :key='g'
                            type='button'
                            :aria-pressed='g === group'
                            @click='group = g'
                            v-text='g'
                        />
                    </div>
                    <button
                        v-for='s in shown'
                        :key='s.id'
                        type='button'
                        class='st-card'
                        :aria-pressed='s.id === state.picked'
                        @click='pick(s.id)'
                    >
                        <b v-text='short(s.title)' />
                        <span v-text='s.about' />
                        <span>{{ s.units }} units · {{ minutes(s) }} min</span>
                    </button>
                </template>
                <template v-else-if='state.step === 2'>
                    <div
                        class='st-tap'
                        :class='{ done: !state.placing && state.place }'
                    >
                        {{ state.placing ? 'Click the map where the middle of the exercise should be.' : 'Placed. The map shows where everything starts.' }}
                    </div>
                    <button
                        v-if='!state.placing'
                        type='button'
                        class='st-second'
                        @click='startPlacing'
                    >
                        Move it
                    </button>
                    <button
                        v-if='state.place'
                        type='button'
                        class='st-second'
                        @click='zoomTo'
                    >
                        Zoom to it
                    </button>
                </template>
                <template v-else>
                    <label class='st-field'>
                        Turn it to fit the ground: <b>{{ state.turn }}°</b>
                        <input
                            type='range'
                            min='0'
                            max='355'
                            step='5'
                            :value='state.turn'
                            @input='setTurn(Number(($event.target as HTMLInputElement).value))'
                        >
                    </label>
                    <button
                        type='button'
                        class='st-second'
                        @click='zoomTo'
                    >
                        Zoom to it
                    </button>
                    <p
                        v-if='picked'
                        class='st-muted'
                    >
                        <b>{{ picked.title }}</b><br>{{ picked.about }} {{ picked.units }} units, {{ minutes(picked) }} min.
                    </p>
                </template>
                <p
                    v-if='state.version && state.step === 1'
                    class='st-muted'
                >
                    SimTAK {{ state.version }}
                </p>
            </div>
            <div class='st-foot'>
                <button
                    type='button'
                    class='st-second'
                    @click='cancel'
                >
                    Cancel
                </button>
                <button
                    type='button'
                    class='st-second'
                    :disabled='state.step === 1'
                    @click='goTo(state.step - 1)'
                >
                    Back
                </button>
                <button
                    v-if='state.step < 3'
                    type='button'
                    :disabled='state.step === 1 ? !picked : !state.place'
                    @click='goTo(state.step + 1)'
                >
                    Next
                </button>
                <button
                    v-else
                    type='button'
                    :disabled='!picked || !state.place || state.busy'
                    @click='play'
                >
                    <IconPlayerPlayFilled :size='16' /> Play
                </button>
            </div>
        </template>
    </div>
</template>

<script setup lang='ts'>
import { computed, onMounted, onUnmounted, ref, useTemplateRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { IconPlayerPauseFilled, IconPlayerPlayFilled, IconX } from '@tabler/icons-vue';
import SimtakTimeline from './SimtakTimeline.vue';
import { cancelPlacing, clock, goTo, loadScenarios, pause, pick, play, reset, resume, setTurn, startPlacing, state, stop, zoomTo } from './store.ts';
import type { Scenario } from './store.ts';
import { wide } from './wide.ts';

const STATUS: Record<string, string> = { starting: 'Starting', playing: 'Playing', paused: 'Paused', finished: 'Finished' };
const STEPS = ['Scenario', 'Place', 'Turn'];

const router = useRouter();
const body = useTemplateRef<HTMLElement>('body');
const ex = computed(() => state.exercise);
const picked = computed(() => state.scenarios.find((s) => s.id === state.picked));
const groups = computed(() => [...new Set(state.scenarios.map((s) => s.group))]);
const wanted = ref(picked.value?.group ?? '');
const group = computed({ get: () => wanted.value || groups.value[0], set: (g: string) => { wanted.value = g; } });
const shown = computed(() => state.scenarios.filter((s) => s.group === group.value));
/** "Flood rescue 4 — Priority rescue" without its group and number */
const short = (title: string) => title.split(' — ').pop() ?? title;
const minutes = (s: Scenario) => Math.round(s.duration / 60000);

// The timeline is at the bottom of the map when there is room for it
const tabs = computed(() => wide.value ? ['Messages', 'Units'] : ['Messages', 'Units', 'Timeline']);
const chosen = ref('Messages');
const tab = computed(() => tabs.value.includes(chosen.value) ? chosen.value : 'Messages');
const view = ref<'lanes' | 'list'>('lanes');

watch(() => state.step, () => { body.value?.scrollTo(0, 0); });

function close(): void {
    void router.push('/');
}
function cancel(): void {
    reset();
    close();
}

onMounted(() => {
    void loadScenarios();
    // Back to the step they were on, still waiting for a click if that is what it needs
    if (!state.exercise && state.step === 2 && !state.place) startPlacing();
});
onUnmounted(cancelPlacing);
</script>
