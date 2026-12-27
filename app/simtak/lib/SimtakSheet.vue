<template>
    <Teleport to='body'>
        <div
            v-if='sheet'
            ref='page'
            class='simtak-sheet'
            role='dialog'
            aria-modal='true'
            aria-label='Trainer sheet'
            tabindex='-1'
            @keydown.esc.stop='closeSheet'
        >
            <div class='st-sheet-bar'>
                <button
                    type='button'
                    @click='print'
                >
                    Print
                </button>
                <button
                    type='button'
                    class='st-second'
                    @click='closeSheet'
                >
                    Close
                </button>
            </div>
            <article>
                <header>
                    <p>SimTAK trainer sheet · for the trainer, not the trainees</p>
                    <h1 v-text='sheet.title' />
                    <p v-if='sheet.about'>
                        {{ sheet.about }}
                    </p>
                    <p>{{ facts }}</p>
                    <dl>
                        <div
                            v-for='f in ["Date", "Trainer", "Group"]'
                            :key='f'
                        >
                            <dt v-text='f' /><dd />
                        </div>
                    </dl>
                </header>
                <section>
                    <h2>On the map from the start</h2>
                    <p v-if='early.length'>
                        {{ early.join(', ') }}
                    </p>
                    <p v-else>
                        Nothing yet.
                    </p>
                </section>
                <section>
                    <h2>What happens when</h2>
                    <table class='st-sheet-when'>
                        <thead>
                            <tr>
                                <th>Time</th><th>Who</th><th>What</th><th>Notes</th>
                            </tr>
                        </thead>
                        <tbody
                            v-for='p in parts'
                            :key='p.from'
                        >
                            <tr
                                v-if='p.scene'
                                class='st-sheet-scene'
                            >
                                <td>{{ at(p.from) }}</td>
                                <td colspan='3'>
                                    <b>{{ p.number }}. {{ p.scene.title }}</b> <span>until {{ at(p.to) }}</span>
                                    <p
                                        v-if='p.scene.note'
                                        v-text='p.scene.note'
                                    />
                                </td>
                            </tr>
                            <tr
                                v-for='(r, i) in p.rows'
                                :key='i'
                            >
                                <td>{{ at(r.t) }}</td>
                                <td v-text='r.who' />
                                <td>{{ r.said ? `“${r.what}”` : r.what }}</td>
                                <td />
                            </tr>
                        </tbody>
                        <tbody>
                            <tr>
                                <td>{{ at(sheet.duration) }}</td><td /><td>The exercise ends</td><td />
                            </tr>
                        </tbody>
                    </table>
                </section>
                <section>
                    <h2>Units</h2>
                    <table>
                        <thead>
                            <tr>
                                <th>Name</th><th>Type</th><th>Appears</th><th>Played by</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr
                                v-for='l in sheet.timeline.lanes'
                                :key='l.label'
                            >
                                <td v-text='l.label' />
                                <td>{{ typeName(l.type) }}</td>
                                <td>{{ l.from > START ? at(l.from) : 'From the start' }}</td>
                                <td />
                            </tr>
                        </tbody>
                    </table>
                </section>
                <section class='st-sheet-after'>
                    <h2>Afterwards</h2>
                    <p
                        v-for='q in ["What went well?", "What would we do differently?", "Who follows up, and by when?"]'
                        :key='q'
                        v-text='q'
                    />
                </section>
            </article>
        </div>
    </Teleport>
</template>

<script setup lang='ts'>
import { computed, onUnmounted, useTemplateRef, watch } from 'vue';
import { partsOf, START } from './sheet.ts';
import { clock, closeSheet, plannedName, state } from './store.ts';

const page = useTemplateRef<HTMLElement>('page');
const sheet = computed(() => state.sheet);
const at = (t: number) => clock(t).slice(1);
const typeName = (id: string) => state.types.find((t) => t.id === id)?.label ?? id;
const parts = computed(() => sheet.value ? partsOf(sheet.value.timeline, sheet.value.duration, plannedName) : []);
const early = computed(() => {
    const { lanes = [], events = [] } = sheet.value?.timeline ?? {};
    return [...new Set([...lanes.filter((l) => l.from <= START).map((l) => l.label), ...events.filter((e) => e.t <= START).map((e) => e.label)])];
});
const count = (n: number, what: string) => `${String(n)} ${what}${n === 1 ? '' : 's'}`;
const facts = computed(() => {
    if (!sheet.value) return '';
    const { lanes, messages, scenes } = sheet.value.timeline;
    return [`${at(sheet.value.duration)} minutes at 1×`, ...(scenes.length ? [count(scenes.length, 'scene')] : []), count(lanes.length, 'unit'), count(messages.length, 'message')].join(' · ');
});
const print = () => { window.print(); };

let before: Element | null = null;
watch(page, (now) => {
    if (now) {
        before = document.activeElement;
        now.focus();
    } else if (before instanceof HTMLElement) before.focus();
});
onUnmounted(closeSheet);
</script>
