<template>
    <MenuTemplate
        name='Sit Rep'
        :loading='false'
    >
        <template #buttons>
            <button
                v-if='state.report'
                type='button'
                class='btn btn-sm btn-outline-secondary'
                title='Copy the whole report as text'
                @click='copy'
                v-text='copied || "Copy"'
            />
        </template>

        <template #default>
            <div class='sitrep-panel col-12 px-2 py-2 d-flex flex-column gap-2'>
                <template v-if='!state.name'>
                    <TablerInput
                        v-model='text'
                        icon='search'
                        placeholder='County or city'
                    />
                    <div
                        v-if='searching'
                        class='small text-secondary'
                    >
                        Searching...
                    </div>
                    <div
                        v-else-if='searchError'
                        class='small text-danger'
                        v-text='searchError'
                    />
                    <div
                        v-else-if='matches && !matches.length'
                        class='small text-secondary'
                    >
                        No county or city starts with that name
                    </div>
                    <div
                        v-if='matches?.length'
                        class='list-group sitrep-list'
                    >
                        <button
                            v-for='m in matches'
                            :key='m.id'
                            type='button'
                            class='list-group-item list-group-item-action d-flex py-2'
                            @click='pickMatch(m)'
                        >
                            <span v-text='matchName(m)' />
                            <span
                                class='ms-auto text-secondary'
                                v-text='m.kind'
                            />
                        </button>
                    </div>

                    <div class='d-flex gap-2'>
                        <button
                            type='button'
                            class='btn flex-fill'
                            :disabled='state.drawing'
                            @click='draw'
                        >
                            Draw an area
                        </button>
                        <button
                            type='button'
                            class='btn flex-fill'
                            @click='run("Map view", viewArea())'
                        >
                            Use map view
                        </button>
                    </div>

                    <template v-if='shapes.length'>
                        <div class='form-label mb-0 mt-2'>
                            Or a shape on your map
                        </div>
                        <div class='list-group sitrep-list'>
                            <button
                                v-for='s in shapes'
                                :key='s.id'
                                type='button'
                                class='list-group-item list-group-item-action py-2'
                                @click='run(s.name, s.area)'
                                v-text='s.name'
                            />
                        </div>
                    </template>
                </template>

                <template v-else>
                    <div class='d-flex align-items-start gap-2'>
                        <div>
                            <div
                                class='fs-3 fw-bold'
                                v-text='state.name'
                            />
                            <div
                                v-if='state.report'
                                class='small text-secondary'
                            >
                                {{ state.report.area.sqmi.toLocaleString() }} sq mi, made {{ made }}
                            </div>
                        </div>
                        <button
                            type='button'
                            class='btn btn-sm ms-auto flex-shrink-0'
                            @click='clear'
                        >
                            New area
                        </button>
                    </div>
                    <div
                        v-if='state.area'
                        class='d-flex gap-2'
                    >
                        <button
                            type='button'
                            class='btn btn-sm flex-fill'
                            @click='zoomToArea(state.area)'
                        >
                            Zoom to area
                        </button>
                        <button
                            type='button'
                            class='btn btn-sm flex-fill'
                            :disabled='state.loading'
                            @click='report(state.name, state.area)'
                        >
                            Refresh
                        </button>
                    </div>

                    <div
                        v-if='state.loading'
                        class='d-flex align-items-center gap-2 py-2'
                    >
                        <span class='spinner-border spinner-border-sm' />
                        Asking public sources. Large areas can take half a minute.
                    </div>
                    <div
                        v-if='state.error'
                        class='alert alert-danger mb-0'
                        role='alert'
                        v-text='state.error'
                    />

                    <details
                        v-for='s in state.report?.sections || []'
                        :key='s.id'
                        class='border rounded'
                        :open='s.status === "ok" && OPEN.includes(s.id)'
                    >
                        <summary class='px-2 py-2 d-flex align-items-center gap-2'>
                            <span
                                class='fw-bold'
                                v-text='s.title'
                            />
                            <span
                                v-if='s.status !== "ok"'
                                class='ms-auto small text-end'
                                :class='s.status === "error" ? "text-warning" : "text-secondary"'
                                v-text='s.note'
                            />
                            <IconChevronDown
                                v-else
                                class='ms-auto flex-shrink-0 sitrep-caret'
                                :size='16'
                                stroke='1.5'
                            />
                        </summary>
                        <div class='px-2 pb-2 d-flex flex-column gap-1'>
                            <div
                                v-for='(l, i) in s.lines'
                                :key='i'
                            >
                                <span class='text-secondary'>{{ l.label }}: </span>
                                <span v-text='l.value' />
                            </div>
                            <template v-if='s.places.length || s.shapes?.length'>
                                <TablerToggle
                                    :model-value='state.shown.includes(s.id)'
                                    :label='`Show on map (${s.places.length + (s.shapes?.length || 0)})`'
                                    @update:model-value='toggle(s.id)'
                                />
                                <div
                                    v-if='state.shown.includes(s.id) && s.places.length'
                                    class='list-group sitrep-list'
                                >
                                    <button
                                        v-for='(p, i) in s.places'
                                        :key='i'
                                        type='button'
                                        class='list-group-item list-group-item-action py-1 d-flex align-items-center gap-2'
                                        @click='zoomToPlace(p)'
                                    >
                                        <span
                                            class='sitrep-dot flex-shrink-0'
                                            :style='{ background: placeColor(p) }'
                                        />
                                        <span>
                                            {{ p.name }}
                                            <span class='d-block small text-secondary'>{{ p.kind }}{{ p.detail ? `, ${p.detail}` : '' }}</span>
                                        </span>
                                    </button>
                                </div>
                            </template>
                            <div
                                v-if='s.note && s.status === "ok"'
                                class='small text-secondary'
                                v-text='s.note'
                            />
                            <div class='small text-secondary'>
                                Source: {{ s.source }}
                            </div>
                        </div>
                    </details>
                </template>

                <div class='small text-secondary mt-2'>
                    Sit Rep for CloudTAK v{{ VERSION }}. For planning only: confirm anything critical with the agency.
                    Data: public agencies and the Sit Rep catalogs (TAKWERX), with each section's source shown in it.
                    Independent plugin, inspired by takwerx's Sit Rep for ATAK; Sit Rep catalog data is used with TAKWERX's permission.
                </div>
            </div>
        </template>
    </MenuTemplate>
</template>

<script setup lang='ts'>
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { TablerInput, TablerToggle } from '@tak-ps/vue-tabler';
import { IconChevronDown } from '@tabler/icons-vue';
import MenuTemplate from './lib/vendor/MenuTemplate.vue';
import { hostApi, hostStore } from './lib/host.ts';
import { clear, matchName, report, reportMatch, reportText, search, state } from './lib/state.ts';
import type { Area, AreaMatch } from './lib/state.ts';
import { drawArea, placeColor, viewArea, zoomToArea, zoomToPlace } from './lib/map.ts';
import { VERSION } from './version.ts';

/** Sections open at first: what is happening now */
const OPEN = ['jurisdiction', 'alerts', 'weather', 'evac', 'roads', 'calls', 'tfrs', 'people'];

const router = useRouter();
const text = ref('');
const matches = shallowRef<AreaMatch[] | null>(null);
const searching = ref(false);
const searchError = ref('');
const copied = ref('');
const shapes = shallowRef<{ id: string; name: string; area: Area }[]>([]);
let timer: ReturnType<typeof setTimeout> | undefined;

const made = computed(() => (state.report ? new Date(state.report.generated).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''));

watch(text, (value) => {
    clearTimeout(timer);
    matches.value = null;
    searchError.value = '';
    const q = value.trim();
    searching.value = q.length > 1;
    if (q.length < 2) return;
    timer = setTimeout(() => {
        search(q).then((items) => {
            if (text.value.trim() === q) matches.value = items;
        }).catch((err: unknown) => {
            if (text.value.trim() === q) searchError.value = err instanceof Error ? err.message : String(err);
        }).finally(() => {
            if (text.value.trim() === q) searching.value = false;
        });
    }, 400);
});

onMounted(async () => {
    try {
        const found = await hostApi().feature.list({ filter: (f) => f.geometry.type === 'Polygon' && !f.deleted });
        shapes.value = found
            .map((f) => ({ id: f.id, name: (f.properties.callsign || '').trim() || 'Shape with no name', area: f.geometry as Area }))
            .sort((a, b) => a.name.localeCompare(b.name));
    } catch { /* the other ways to pick an area still work */ }
});

function run(name: string, area: Area): void {
    void report(name, area);
}

function pickMatch(match: AreaMatch): void {
    text.value = '';
    void reportMatch(match).then(() => {
        if (state.area) zoomToArea(state.area);
    });
}

async function draw(): Promise<void> {
    // On a phone the panel covers the map: step out of the way, then come back
    const back = hostStore<{ isMobileDetected: boolean }>('cloudtak-app')?.isMobileDetected ? router.currentRoute.value.fullPath : '';
    if (back) await router.push('/');
    const area = await drawArea();
    if (area) run('Drawn area', area);
    if (back) await router.push(back);
}

function toggle(id: string): void {
    state.shown = state.shown.includes(id) ? state.shown.filter((s) => s !== id) : [...state.shown, id];
}

async function copy(): Promise<void> {
    try {
        await navigator.clipboard.writeText(reportText());
        copied.value = 'Copied';
    } catch {
        copied.value = 'Could not copy';
    }
    setTimeout(() => { copied.value = ''; }, 2000);
}
</script>

<style scoped>
.sitrep-list { max-height: 260px; overflow-y: auto; }
.sitrep-dot { width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid #fff; }
summary { cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
details[open] .sitrep-caret { transform: rotate(180deg); }
</style>
