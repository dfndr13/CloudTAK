/**
 * Sit Rep for CloudTAK
 *
 * Pick an area and get a read-only situation report from public agency data.
 * The report is built on the CloudTAK server (api/stateless/routes/plugin-area-report.ts).
 * Nothing is saved as a map item or sent to TAK Server.
 *
 * Made in collaboration with TAKWERX, based on the idea of their Sit Rep for ATAK.
 * Data from the Sit Rep catalogs is used with TAKWERX's permission.
 */
import type { App } from 'vue';
import { markRaw, watch } from 'vue';
import type { PluginAPI, PluginInstance, MenuItemConfig } from '@tak-ps/cloudtak';
import { IconClipboardText } from '@tabler/icons-vue';
import SitRepPanel from './SitRepPanel.vue';
import { initHost, setHost } from './lib/host.ts';
import { cancelDrawing, redraw, removeLayers } from './lib/map.ts';
import { clear, state } from './lib/state.ts';

const MENU_KEY = 'plugin-area-report';
const ROUTE_NAME = 'home-menu-area-report';

export default class SitRepPlugin implements PluginInstance {
    api: PluginAPI;
    unwatch: (() => void) | null = null;
    /** Goes up at every enable and disable, so an enable that was overtaken stops */
    turn = 0;

    constructor(api: PluginAPI) {
        this.api = api;
    }

    static install(app: App, api: PluginAPI): SitRepPlugin {
        void app;
        setHost(api);
        api.routes.add({ path: 'area-report', name: ROUTE_NAME, component: SitRepPanel }, 'home-menu');
        return new SitRepPlugin(api);
    }

    async enable(): Promise<void> {
        const mine = ++this.turn;
        setHost(this.api);
        await initHost();
        if (mine !== this.turn) return;
        this.api.menu.add({
            key: MENU_KEY,
            label: 'Sit Rep',
            route: ROUTE_NAME,
            tooltip: 'Sit Rep for CloudTAK',
            description: 'A situation report for any area from public agency data',
            icon: markRaw(IconClipboardText) as unknown as MenuItemConfig['icon'],
        });
        this.unwatch?.();
        this.unwatch = watch(() => [state.area, state.report, state.shown], redraw);
    }

    async disable(): Promise<void> {
        this.turn++;
        this.unwatch?.();
        this.unwatch = null;
        cancelDrawing();
        clear();
        removeLayers();
        try { this.api.menu.remove(MENU_KEY); } catch { /* ignore */ }
    }
}
