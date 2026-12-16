/**
 * SimTAK for CloudTAK: training scenarios on the map. Dry run: nothing is sent to TAK.
 * Uses only what CloudTAK offers plugins (app/plugin.ts), none of its internal files.
 */
import type { App } from 'vue';
import { markRaw, watch } from 'vue';
import type { WatchStopHandle } from 'vue';
import type { PluginAPI, PluginInstance } from '@tak-ps/cloudtak';
import { IconSimtak } from './lib/icon.ts';
import SimtakPanel from './lib/SimtakPanel.vue';
import SimtakBar from './lib/SimtakBar.vue';
import './lib/simtak.css';
import { attach, detach, state } from './lib/store.ts';

const KEY = 'plugin-simtak';
const ROUTE = 'home-menu-simtak';

export default class SimtakPlugin implements PluginInstance {
    api: PluginAPI;
    stopBar?: WatchStopHandle;

    constructor(api: PluginAPI) {
        this.api = api;
        // Registered once and never removed: menu.add needs its route to exist.
        api.routes.add({ path: 'simtak', name: ROUTE, component: SimtakPanel }, 'home-menu');
    }

    static async install(_app: App, api: PluginAPI): Promise<PluginInstance> {
        return new SimtakPlugin(api);
    }

    async enable(): Promise<void> {
        this.api.menu.add({
            key: KEY,
            label: 'SimTAK',
            route: ROUTE,
            tooltip: 'SimTAK',
            description: 'Play training scenarios on the map',
            icon: markRaw(IconSimtak),
        });
        // The bar is only there during an exercise: CloudTAK draws an empty box otherwise.
        this.stopBar = watch(() => Boolean(state.exercise) && state.exercise?.status !== 'failed', (show) => {
            try {
                if (show) this.api.bottomBar.add({ key: KEY, component: markRaw(SimtakBar) });
                else this.api.bottomBar.remove(KEY);
            } catch { /* the map is not ready or already gone */ }
        }, { immediate: true });
        attach(this.api);
    }

    async disable(): Promise<void> {
        this.stopBar?.();
        this.stopBar = undefined;
        detach();
        try { this.api.menu.remove(KEY); } catch { /* ignore */ }
        try { this.api.bottomBar.remove(KEY); } catch { /* ignore */ }
    }
}
