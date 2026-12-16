<template>
    <div
        ref='box'
        class='st-heights'
        @pointermove='look'
        @pointerdown='look'
        @pointerleave='hover = undefined'
    >
        <p
            v-if='!lines.length'
            class='st-muted p-2'
        >
            No aircraft gets off the ground in this scenario.
        </p>
        <svg
            v-else-if='width'
            role='img'
            aria-label='Height of each aircraft over time, in feet above the ground'
        >
            <g
                v-for='h in rungs'
                :key='h'
            >
                <line
                    :x1='LEFT'
                    :x2='right'
                    :y1='y(h)'
                    :y2='y(h)'
                    stroke='#2a3540'
                />
                <text
                    :x='LEFT - 6'
                    :y='y(h) + 4'
                    text-anchor='end'
                >{{ h.toLocaleString() }}{{ h === top ? ' ft' : '' }}</text>
            </g>
            <text
                v-for='t in ticks'
                :key='`t${t}`'
                :x='x(t)'
                :y='height - 5'
                :text-anchor='t ? "middle" : "start"'
            >{{ clock(t) }}</text>
            <g
                v-for='l in lines'
                :key='l.label'
                fill='none'
                stroke='#4fa3e0'
                :stroke-width='lit.has(l.label) ? 4 : 2'
                stroke-linejoin='round'
            >
                <path
                    :d='path(l.heights)'
                    stroke-dasharray='3 4'
                    opacity='0.6'
                />
                <path :d='path(past(l.heights))' />
            </g>
            <g
                v-for='c in conflicts'
                :key='`${c.a}${c.b}${c.from}`'
                fill='none'
                stroke='#e5584a'
                stroke-width='5'
                stroke-linecap='round'
            >
                <path
                    v-for='n in c.names'
                    :key='n'
                    :d='path(between(n, c.from, Math.max(c.to, c.from + duration / 200)))'
                />
            </g>
            <line
                :x1='x(elapsed)'
                :x2='x(elapsed)'
                y1='4'
                :y2='bottom'
                stroke='#ffffff'
                stroke-width='1.5'
            />
            <g
                v-for='n in names'
                :key='n.y'
            >
                <title>{{ n.all }}</title>
                <text
                    class='st-who'
                    :x='right + 6'
                    :y='n.y + 4'
                >{{ n.text }}</text>
            </g>
        </svg>
        <div
            v-if='hover'
            class='st-tip'
            :style='{ left: `${hover.x}px`, top: `${hover.y}px` }'
        >
            <b>{{ hover.label }}</b><br>{{ clock(hover.t) }} · {{ feet(hover.alt) }}<br>
            <span class='st-muted'>{{ hover.t > elapsed ? 'planned' : 'flown' }}</span>
        </div>
    </div>
</template>

<script setup lang='ts'>
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue';
import { clock, feet, state } from './store.ts';

const LEFT = 60, NAMES = 118, LINE = 13;
const box = useTemplateRef<HTMLElement>('box');
const width = ref(0), height = ref(0);
const hover = ref<{ label: string; t: number; alt: number; x: number; y: number }>();

const lit = computed(() => new Set(hover.value?.label.split(', ')));
const duration = computed(() => Math.max(1, state.exercise?.duration ?? 1));
const elapsed = computed(() => Math.min(duration.value, state.exercise?.elapsed ?? 0));
// Those that stay on the ground would only be a line along the bottom
const lines = computed(() => (state.timeline?.lanes ?? []).filter((l) => l.air && l.heights.some((p) => p[1] > 0)));
const top = computed(() => {
    const most = Math.max(100, ...lines.value.flatMap((l) => l.heights.map((p) => p[1])));
    return [250, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7500, 10_000, 15_000, 20_000, 30_000, 50_000].find((n) => n >= most * 1.05) ?? Math.ceil(most / 10_000) * 10_000;
});
const right = computed(() => Math.max(LEFT + 60, width.value - NAMES));
const bottom = computed(() => height.value - 20);
const x = (t: number) => LEFT + (right.value - LEFT) * Math.min(1, t / duration.value);
// More room low down, where drones and helicopters share the air
const y = (h: number) => bottom.value - (bottom.value - 12) * Math.sqrt(h / top.value);
const rungs = computed(() => {
    const out: number[] = [];
    for (const h of [top.value, 0, 100, 250, 500, 1000, 2000, 3000, 5000, 10_000, 20_000]) {
        if (h <= top.value && out.every((o) => Math.abs(y(o) - y(h)) >= 16)) out.push(h);
    }
    return out;
});
const ticks = computed(() => {
    const room = Math.max(1, Math.floor((right.value - LEFT) / 70));
    const gap = [15, 30, 60, 120, 300, 600, 1200].map((s) => s * 1000).find((s) => duration.value / s <= room) ?? 3_600_000;
    return Array.from({ length: Math.ceil(duration.value * 0.95 / gap) }, (_, i) => i * gap);
});

const path = (points: number[][]) => points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('');
function at(points: number[][], t: number): number {
    const i = points.findIndex((p) => p[0] >= t);
    if (i < 0) return points.at(-1)?.[1] ?? 0;
    if (i === 0) return points[0][1];
    const [a, b] = [points[i - 1], points[i]];
    return b[0] === a[0] ? b[1] : a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]);
}
const cut = (points: number[][], from: number, to: number) => [[from, at(points, from)], ...points.filter((p) => p[0] > from && p[0] < to), [to, at(points, to)]];
const past = (points: number[][]) => (elapsed.value > points[0][0] ? cut(points, points[0][0], elapsed.value) : []);
const between = (name: string, from: number, to: number) => {
    const line = lines.value.find((l) => l.label === name);
    return line ? cut(line.heights, from, to) : [];
};
const conflicts = computed(() => state.exercise?.conflicts ?? []);

/** Names at the end of the lines; those at about the same height share one */
const names = computed(() => {
    const groups: Array<{ y: number; who: string[] }> = [];
    for (const l of [...lines.value].sort((a, b) => (b.heights.at(-1)?.[1] ?? 0) - (a.heights.at(-1)?.[1] ?? 0))) {
        const here = y(l.heights.at(-1)?.[1] ?? 0), last = groups.at(-1);
        if (last && here - last.y < LINE) last.who.push(l.label);
        else groups.push({ y: here, who: [l.label] });
    }
    return groups.map((g) => ({ y: g.y, all: g.who.join(', '), text: g.who.length > 1 ? `${g.who[0]} +${String(g.who.length - 1)}` : g.who[0] }));
});

function look(event: PointerEvent): void {
    const edge = box.value?.getBoundingClientRect();
    if (!edge || !lines.value.length) return;
    const px = event.clientX - edge.left, py = event.clientY - edge.top;
    const t = Math.max(0, Math.min(1, (px - LEFT) / (right.value - LEFT))) * duration.value;
    const near = lines.value.filter((l) => t >= l.from).map((l) => ({ label: l.label, alt: at(l.heights, t) })).sort((a, b) => Math.abs(y(a.alt) - py) - Math.abs(y(b.alt) - py))[0];
    if (!near || Math.abs(y(near.alt) - py) > 24) { hover.value = undefined; return; }
    const same = lines.value.filter((l) => t >= l.from && Math.abs(at(l.heights, t) - near.alt) < 1).map((l) => l.label);
    hover.value = { label: same.join(', '), alt: near.alt, t, x: Math.min(px + 12, width.value - 190), y: Math.max(4, Math.min(py - 30, height.value - 74)) };
}

let watcher: ResizeObserver | undefined;
onMounted(() => {
    watcher = new ResizeObserver(([e]) => { width.value = e.contentRect.width; height.value = e.contentRect.height; });
    if (box.value) watcher.observe(box.value);
});
onUnmounted(() => { watcher?.disconnect(); });
</script>
