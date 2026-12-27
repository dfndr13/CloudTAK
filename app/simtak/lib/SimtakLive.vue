<template>
    <div class='st-live'>
        <b>Who sees it</b>
        <div class='st-segmented'>
            <button
                type='button'
                :aria-pressed='!live.on'
                @click='live.on = false'
            >
                Only me
            </button>
            <button
                type='button'
                :aria-pressed='live.on'
                @click='open'
            >
                A training channel
            </button>
        </div>
        <template v-if='live.on'>
            <p
                v-if='live.loading'
                class='st-muted'
            >
                Looking up your channels…
            </p>
            <div
                v-else-if='live.error'
                class='st-error'
                role='alert'
                v-text='live.error'
            />
            <div
                v-else-if='!live.channels.length'
                class='st-error'
                role='alert'
            >
                You have no training channel switched on. Its name has to contain Simulation, SimTAK, Training or Exercise. Join it, switch it on, and press A training channel again.
            </div>
            <template v-else>
                <label class='st-field'>
                    Channel
                    <select
                        id='simtak-channel'
                        v-model='live.channel'
                        class='st-select'
                        @change='live.typed = ""'
                    >
                        <option
                            v-for='c in live.channels'
                            :key='c'
                            :value='c'
                            v-text='c'
                        />
                    </select>
                </label>
                <label class='st-field'>
                    Type <b>{{ live.channel }}</b> to confirm
                    <input
                        id='simtak-confirm'
                        v-model='live.typed'
                        type='text'
                        autocomplete='off'
                    >
                </label>
                <p class='st-muted'>
                    Everyone in this channel sees the units, fires, floods and incidents, marked EX. Messages, lines and 911 alerts stay on your screen. Stop removes everything.
                </p>
            </template>
        </template>
        <SimtakWhen />
    </div>
</template>

<script setup lang='ts'>
import SimtakWhen from './SimtakWhen.vue';
import { live, loadChannels } from './store.ts';

function open(): void {
    live.on = true;
    void loadChannels();
}
</script>
