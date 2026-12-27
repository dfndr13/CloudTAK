<template>
    <div
        v-if='scenes.length'
        class='st-scene'
        role='group'
        aria-label='Scenes'
    >
        <button
            type='button'
            class='st-second st-icon'
            title='The scene before. The exercise starts over and jumps there'
            :disabled='waiting || now <= 0'
            @click='jump(scenes[now - 1].t)'
        >
            <IconChevronLeft :size='18' />
        </button>
        <div
            class='st-scene-text'
            aria-live='polite'
        >
            <b>{{ now < 0 ? 'Before the first scene' : scenes[now].title }}</b>
            <span class='st-muted'>{{ now + 1 }} of {{ scenes.length }}</span>
        </div>
        <button
            type='button'
            class='st-second st-follow'
            :aria-pressed='state.follow'
            :title='state.follow ? "The map goes to each scene. Moving the map yourself stops it" : "Let the map go to each scene"'
            @click='follow(!state.follow)'
        >
            {{ state.follow ? 'Following' : 'Follow' }}
        </button>
        <button
            type='button'
            class='st-second st-icon'
            title='The next scene'
            :disabled='waiting || now >= scenes.length - 1 || state.exercise?.status === "finished"'
            @click='jump(scenes[now + 1].t)'
        >
            <IconChevronRight :size='18' />
        </button>
        <p
            v-if='now >= 0 && scenes[now].note'
            aria-live='polite'
        >
            {{ scenes[now].note }}
        </p>
    </div>
</template>

<script setup lang='ts'>
import { computed } from 'vue';
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-vue';
import { follow, jump, sceneAt, state } from './store.ts';

const scenes = computed(() => state.timeline?.scenes ?? []);
const now = computed(() => sceneAt(state.jumpTo ?? state.exercise?.elapsed ?? 0));
const waiting = computed(() => state.busy || state.jumpTo !== null || state.exercise?.status === 'starting');
</script>
