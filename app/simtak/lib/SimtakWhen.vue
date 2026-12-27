<template>
    <template v-if='!live.on'>
        <b>When it starts</b>
        <div class='st-segmented'>
            <button
                type='button'
                :aria-pressed='!when.later'
                @click='when.later = false'
            >
                When I press Play
            </button>
            <button
                type='button'
                :aria-pressed='when.later'
                @click='later'
            >
                At a time
            </button>
        </div>
        <template v-if='when.later'>
            <label class='st-field'>
                Start at
                <input
                    id='simtak-start'
                    v-model='when.at'
                    type='time'
                >
            </label>
            <p class='st-muted'>
                {{ startText() || 'Fill in a time.' }} It also starts with CloudTAK closed, but stops if nobody opens it within 10 minutes. A restart of CloudTAK clears it.
            </p>
        </template>
        <label class='st-check'>
            <input
                v-model='when.loop'
                type='checkbox'
            >
            Start again each time it ends
        </label>
    </template>
    <p
        v-else
        class='st-muted'
    >
        A start time and starting again are only for Only me: nothing goes to a channel by itself.
    </p>
</template>

<script setup lang='ts'>
import { live, startText, when } from './store.ts';

function later(): void {
    when.later = true;
    if (when.at) return;
    // A quarter of an hour from now to begin with
    const t = new Date(Date.now() + 15 * 60_000);
    when.at = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
}
</script>
