<template>
    <div class='st-timeline'>
        <div
            v-if='!state.timeline'
            class='st-muted p-2'
        >
            Loading the timeline…
        </div>
        <div
            v-else-if='view === "lanes"'
            class='st-lanes'
        >
            <div class='st-lane st-ruler'>
                <div class='st-lane-label st-muted'>
                    <span>Jump</span>
                </div>
                <div
                    class='st-track'
                    title='Click a time to jump there. Going back starts it over.'
                    @click='jumpAt'
                >
                    <div
                        v-for='t in ticks'
                        :key='t'
                        class='st-tick'
                        :style='{ left: at(t) }'
                        v-text='clock(t)'
                    />
                </div>
            </div>
            <div
                v-if='scenes.length'
                class='st-lane'
            >
                <div class='st-lane-label st-muted'>
                    <span>Scenes</span>
                </div>
                <div class='st-track'>
                    <button
                        v-for='(s, i) in scenes'
                        :key='s.t'
                        type='button'
                        class='st-scene-block'
                        :class='{ now: i === scene }'
                        :style='{ left: at(s.t), width: at((scenes[i + 1]?.t ?? duration) - s.t) }'
                        :title='`${clock(s.t)} ${s.title}. Click to jump there`'
                        :disabled='state.busy'
                        @click='jump(s.t)'
                    >
                        {{ s.title }}
                    </button>
                </div>
            </div>
            <div
                v-if='flags.length'
                class='st-lane st-flags'
            >
                <div class='st-lane-label st-muted'>
                    <span>Events</span>
                </div>
                <div class='st-track'>
                    <div
                        v-for='(f, i) in flags'
                        :key='i'
                        class='st-flag'
                        :style='{ left: at(f.t), maxWidth: at(f.room) }'
                        :title='`${clock(f.t)} ${f.label}`'
                        v-text='f.label'
                    />
                </div>
            </div>
            <div class='st-lane'>
                <div class='st-lane-label st-muted'>
                    <span>Messages</span>
                </div>
                <div class='st-track'>
                    <div
                        v-for='(m, i) in state.timeline.messages'
                        :key='i'
                        class='st-chat'
                        :class='{ sent: m.t <= elapsed }'
                        :style='{ left: at(m.t) }'
                        :title='`${clock(m.t)} ${m.from}: ${m.text}`'
                    />
                </div>
            </div>
            <div
                v-for='(lane, i) in state.timeline.lanes'
                :key='i'
                class='st-lane'
            >
                <div
                    class='st-lane-label'
                    :title='lane.label'
                >
                    <span
                        class='st-dot'
                        :style='{ background: colors.get(lane.label) }'
                    />
                    <span v-text='lane.label' />
                </div>
                <div class='st-track'>
                    <div
                        class='st-bar'
                        :style='{ left: at(lane.from), right: 0 }'
                    />
                    <div
                        v-for='c in lane.circling'
                        :key='`c${c[0]}`'
                        class='st-circling'
                        :style='{ left: at(c[0]), width: at(c[1] - c[0]) }'
                        title='Circling or flying a pattern'
                    />
                    <div
                        v-for='t in lane.orders'
                        :key='t'
                        class='st-order'
                        :style='{ left: at(t) }'
                        :title='`${clock(t)} New order`'
                    />
                    <div
                        v-for='a in alerts(lane)'
                        :key='`a${a.from}${a.kind}`'
                        class='st-alert'
                        :class='{ planned: a.planned, link: a.link }'
                        :style='{ left: at(a.from), width: at(a.to - a.from) }'
                        :title='`${clock(a.from)} ${a.kind}`'
                    />
                    <div
                        v-for='c in conflicts(lane.label)'
                        :key='`x${c.from}${c.a}${c.b}`'
                        class='st-close'
                        :style='{ left: at(c.from), width: at(c.to - c.from) }'
                        :title='`${clock(c.from)} Too close: ${c.names.join(" and ")}, ${feet(c.closest)} apart at the closest`'
                    />
                </div>
            </div>
            <div class='st-playhead'>
                <i :style='{ left: at(elapsed) }' />
                <i
                    v-if='state.jumpTo !== null'
                    class='st-going'
                    :style='{ left: at(state.jumpTo) }'
                />
            </div>
        </div>
        <SimtakHeights v-else-if='view === "heights"' />
        <ul
            v-else
            ref='events'
            class='st-events'
        >
            <li class='st-muted st-jump-hint'>
                Press a time to jump there. Going back starts it over, so orders given by hand are gone.
            </li>
            <li
                v-for='(e, i) in list'
                :key='i'
                :class='{ past: e.t <= elapsed, scene: e.scene }'
            >
                <button
                    type='button'
                    class='st-jump'
                    :disabled='state.busy'
                    :aria-label='`Jump to ${clock(e.t)}`'
                    @click='jump(e.t)'
                >
                    {{ clock(e.t) }}
                </button>
                <span><b>{{ e.who }}</b> {{ e.what }}</span>
            </li>
        </ul>
    </div>
</template>

<script setup lang='ts'>
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import SimtakHeights from './SimtakHeights.vue';
import { ALERTS, clock, feet, jump, sceneAt, state } from './store.ts';
import type { Timeline } from './store.ts';

defineProps<{ view: 'lanes' | 'heights' | 'list' }>();

const duration = computed(() => Math.max(1, state.exercise?.duration ?? 1));
const elapsed = computed(() => state.exercise?.elapsed ?? 0);
const at = (t: number) => `${String(Math.min(100, 100 * t / duration.value))}%`;
/** Clicked on the time ruler: the nearest 5 seconds there */
function jumpAt(e: MouseEvent): void {
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const share = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    void jump(Math.round(share * duration.value / 5000) * 5000);
}

const scenes = computed(() => state.timeline?.scenes ?? []);
const scene = computed(() => sceneAt(elapsed.value));

const ticks = computed(() => {
    const gap = [15, 30, 60, 120, 300, 600].map((s) => s * 1000).find((s) => duration.value / s <= 5) ?? 1_200_000;
    const out: number[] = [];
    // None right at the end: its time would not fit
    for (let t = 0; t < duration.value * 0.93; t += gap) out.push(t);
    return out;
});
// Things that are there from the start are not events
const flags = computed(() => {
    const found = (state.timeline?.events ?? []).filter((e) => e.t > 5000).sort((a, b) => a.t - b.t);
    // Each has the room up to the next one
    return found.map((e, i) => ({ ...e, room: (found[i + 1]?.t ?? duration.value) - e.t }));
});
const colors = computed(() => new Map((state.exercise?.units ?? []).map((u) => [u.callsign, u.color])));
const conflicts = (name: string) => (state.exercise?.conflicts ?? []).filter((c) => c.names.includes(name));
/** The alerts that were, then the ones still to come */
const alerts = (lane: Timeline['lanes'][number]) => [
    ...(state.exercise?.alerts ?? []).filter((a) => a.name === lane.label).map((a) => ({ from: a.from, to: a.to, kind: ALERTS[a.kind] ?? (a.kind === 'link-silent' && !isDroneNamed(lane.label) ? 'Lost contact' : 'Lost link'), planned: false, link: a.kind.startsWith('link-') })),
    ...lane.alerts.filter(([from]) => from > elapsed.value).map(([from, to, link]) => ({ from, to, kind: link ? 'Lost link to come' : 'Alert to come', planned: true, link: Boolean(link) })),
];
const isDroneNamed = (name: string) => (state.exercise?.units ?? []).some((u) => u.callsign === name && u.type.startsWith('uas_'));
const list = computed(() => {
    if (!state.timeline) return [];
    type Row = { t: number; who: string; what: string; scene?: boolean };
    const rows: Row[] = [
        ...scenes.value.map((s) => ({ t: s.t, who: s.title, what: s.note, scene: true })),
        ...state.timeline.lanes.map((l) => ({ t: l.from, who: l.label, what: 'appears' })),
        ...state.timeline.events.map((e) => ({ t: e.t, who: e.label, what: 'on the map' })),
        ...(state.exercise?.conflicts ?? []).map((c) => ({ t: c.from, who: 'Too close:', what: `${c.names.join(' and ')}, ${feet(c.closest)} apart at the closest` })),
        ...state.timeline.lanes.flatMap((l) => alerts(l).map((a) => ({ t: a.from, who: `${l.label}:`, what: a.kind }))),
        ...state.timeline.messages.map((m) => ({ t: m.t, who: `${m.from}:`, what: m.text })),
    ];
    return rows.sort((a, b) => a.t - b.t);
});

// The list follows the clock: what comes next stays in view
const events = useTemplateRef<HTMLElement>('events');
const past = computed(() => list.value.filter((e) => e.t <= elapsed.value).length);
watch([past, events], async () => {
    await nextTick();
    const row = events.value?.children[Math.max(0, past.value - 2)] as HTMLElement | undefined;
    if (row && events.value) events.value.scrollTop = row.offsetTop;
});
</script>
