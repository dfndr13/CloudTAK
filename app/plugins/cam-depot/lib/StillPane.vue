<!-- Cam Depot for CloudTAK - a camera's latest picture, refreshed every 15 s (phone apps; on the web CloudTAK's patched video pane does this) -->
<template>
    <div class='h-100 w-100 d-flex align-items-center justify-content-center bg-black'>
        <TablerAlert
            v-if='error'
            class='w-100 mb-0'
            title='Still image unavailable'
            :compact='true'
            :err='new Error("The camera image could not be loaded")'
        />
        <img
            v-else-if='src'
            :src='src'
            :alt='title'
            style='max-width: 100%; max-height: 100%; object-fit: contain;'
            @load='error = false'
            @error='error = true'
        >
    </div>
</template>

<script setup lang='ts'>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { TablerAlert } from '@tak-ps/vue-tabler';
import { stdurl, token as loginToken } from './host.ts';

/** Same as CloudTAK's still-image refresh (and TAKWERX's limit per camera) */
const REFRESH_MS = 15 * 1000;

const props = defineProps<{ url: string; title?: string }>();

const tick = ref(Date.now());
const error = ref(false);
const token = ref<string | null | undefined>(undefined);
let timer: ReturnType<typeof setInterval> | undefined;

/** Like CloudTAK's proxyImageUrl(): other hosts load through CloudTAK's image proxy */
const src = computed(() => {
    if (token.value === undefined) return;
    let url: URL;
    try {
        url = new URL(props.url);
    } catch {
        return;
    }
    if (!['http:', 'https:'].includes(url.protocol)) return;
    url.searchParams.set('_', String(tick.value));
    if (url.origin === stdurl('/').origin) return url.href;

    const proxied = stdurl('/api/proxy/image');
    proxied.searchParams.set('url', url.href);
    if (token.value) proxied.searchParams.set('token', token.value);
    return proxied.href;
});

onMounted(async () => {
    token.value = (await loginToken()) ?? null;
    timer = setInterval(() => {
        error.value = false;
        tick.value = Date.now();
    }, REFRESH_MS);
});

onBeforeUnmount(() => {
    if (timer) clearInterval(timer);
});
</script>
