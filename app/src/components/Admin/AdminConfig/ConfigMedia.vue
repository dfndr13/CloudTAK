<template>
    <ConfigPage
        v-model:edit='edit'
        :loading='loading'
        :err='err'
        @save='save'
        @cancel='fetch'
    >
        <ConfigGroup>
            <ConfigField
                v-model='config["media::internal::url"]'
                :edit='edit'
                :icon='IconServer'
                title='Internal Media URL'
                description='Used by CloudTAK for service-to-service media API calls.'
                placeholder='http://mediamtx:9997'
                :error='validateOptionalURL(config["media::internal::url"])'
                mono
            />
            <ConfigField
                v-model='config["media::public::url"]'
                :edit='edit'
                :icon='IconServer'
                title='Public Media URL'
                description='Used for browser-facing playback URLs and lease metadata.'
                placeholder='https://video.ksutak.org'
                :error='validateOptionalURL(config["media::public::url"])'
                mono
            />
        </ConfigGroup>

        <ConfigGroup
            label='Trusted Proxy Sources'
            description='Hostnames or origins (scheme + host + optional port) of video proxy sources on private networks that should bypass SSRF protection when creating a video lease proxy.'
            :none='config["media::proxy::allow"].length ? "" : "No trusted proxy sources configured."'
        >
            <template
                v-if='edit'
                #actions
            >
                <ConfigAdd
                    title='Add Source'
                    @click='addProxyAllowEntry()'
                />
            </template>

            <ConfigRow
                v-for='(host, index) in config["media::proxy::allow"]'
                :key='index'
                :icon='IconShieldCheck'
                :title='edit ? "" : host'
            >
                <template
                    v-if='edit'
                    #below
                >
                    <TablerInput
                        v-model='config["media::proxy::allow"][index]'
                        placeholder='camera.internal or http://10.0.0.5:8554'
                    />
                </template>
                <ConfigRemove
                    v-if='edit'
                    title='Remove Source'
                    @click='removeProxyAllowEntry(index)'
                />
            </ConfigRow>
        </ConfigGroup>
    </ConfigPage>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { server } from '../../../std.ts';
import { validateURL } from '../../../utils/validators.ts';
import {
    TablerInput,
} from '@tak-ps/vue-tabler';
import {
    IconServer,
    IconShieldCheck,
} from '@tabler/icons-vue';
import ConfigPage from './util/ConfigPage.vue';
import ConfigGroup from './util/ConfigGroup.vue';
import ConfigRow from './util/ConfigRow.vue';
import ConfigField from './util/ConfigField.vue';
import ConfigAdd from './util/ConfigAdd.vue';
import ConfigRemove from './util/ConfigRemove.vue';

interface MediaConfig {
    'media::url': string;
    'media::internal::url': string;
    'media::public::url': string;
    'media::proxy::allow': string[];
}

const loading = ref<boolean>(false);
const edit = ref<boolean>(false);
const err = ref<Error | null>(null);

const config = ref<MediaConfig>({
    'media::url': '',
    'media::internal::url': '',
    'media::public::url': '',
    'media::proxy::allow': [],
});

function addProxyAllowEntry(): void {
    config.value['media::proxy::allow'].push('');
}

function removeProxyAllowEntry(index: number): void {
    config.value['media::proxy::allow'].splice(index, 1);
}

onMounted(() => {
     void fetch();
});

function validateOptionalURL(value: string): string {
    if (!value.trim()) return '';
    return validateURL(value);
}

async function fetch(): Promise<void> {
    loading.value = true;
    err.value = null;
    try {
        const { data, error } = await server.GET('/api/config', {
            params: {
                query: {
                    keys: Object.keys(config.value).join(',')
                }
            }
        });
        if (error) throw new Error(error.message);
        const legacy = data['media::url'] ?? '';
        const internal = data['media::internal::url'] ?? legacy;
        const publicUrl = data['media::public::url'] ?? legacy ?? internal;
        config.value = {
            'media::url': legacy,
            'media::internal::url': internal,
            'media::public::url': publicUrl,
            'media::proxy::allow': data['media::proxy::allow'] ?? [],
        };
    } catch (error) {
        err.value = error instanceof Error ? error : new Error(String(error));
    }
    loading.value = false;
}

async function save(): Promise<void> {
    loading.value = true;
    err.value = null;
    try {
        const { error } = await server.PUT('/api/config', {
            body: {
                'media::url': config.value['media::public::url'].trim(),
                'media::internal::url': config.value['media::internal::url'].trim(),
                'media::public::url': config.value['media::public::url'].trim(),
                'media::proxy::allow': config.value['media::proxy::allow'],
            }
        });
        if (error) throw new Error(error.message);
        edit.value = false;
        await fetch();
    } catch (error) {
        err.value = error instanceof Error ? error : new Error(String(error));
        console.error('Failed to save Media config:', error);
    }
    loading.value = false;
}
</script>
