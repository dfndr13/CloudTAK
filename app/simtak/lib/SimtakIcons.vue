<template>
    <div class='st-icons'>
        <button
            type='button'
            class='st-second st-icons-now'
            :aria-expanded='open'
            @click='open = !open'
        >
            <span>Icon</span>
            <SimtakPicture
                :icon='model || usual.icon'
                :color='usual.color'
            />
            <span class='flex-grow-1'>{{ name }}</span>
            <span class='st-muted'>{{ open ? 'Close' : 'Change' }}</span>
        </button>
        <div
            v-if='open'
            class='st-icons-all'
        >
            <button
                v-for='i in state.icons'
                :key='i.id'
                type='button'
                class='st-second'
                :title='i.label'
                :aria-label='i.label'
                :aria-pressed='model === i.id'
                @click='pick(i.id)'
            >
                <SimtakPicture
                    :icon='i.id'
                    :color='usual.color'
                />
            </button>
            <button
                type='button'
                class='st-second st-icons-usual'
                :aria-pressed='!model'
                @click='pick("")'
            >
                The usual one
            </button>
        </div>
    </div>
</template>

<script setup lang='ts'>
import { computed, ref } from 'vue';
import SimtakPicture from './SimtakPicture.vue';
import { state } from './store.ts';

const props = defineProps<{ usual: { icon: string; color: string } }>();
/** Empty is the usual one */
const model = defineModel<string>({ default: '' });
const open = ref(false);
const label = (id: string) => state.icons.find((i) => i.id === id)?.label ?? '';
const name = computed(() => model.value ? label(model.value) : label(props.usual.icon) || 'Military symbol');

function pick(id: string): void {
    model.value = id;
    open.value = false;
}
</script>
