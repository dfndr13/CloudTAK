/**
 * Cam Depot for CloudTAK - everything it needs from CloudTAK itself, without
 * importing CloudTAK's own files.
 *
 * Cam Depot runs two ways:
 *  - built into the CloudTAK web app (install.sh copies it to app/plugins/cam-depot/), and
 *  - as an uploaded plugin bundle in the CloudTAK iOS/Android apps (CloudTAK 14.2+),
 *    where CloudTAK's own source files (src/std.ts, stores, components) cannot be imported.
 * Both ways read the server address and login token from the same place CloudTAK does
 * (Capacitor Preferences, which falls back to localStorage in a browser), and reach
 * CloudTAK's map and floating panes through its own Pinia stores.
 */
import type { PluginAPI } from '@tak-ps/cloudtak';
import type { Map as MapLibreMap } from 'maplibre-gl';

type Preferences = { get(opts: { key: string }): Promise<{ value: string | null }> };
type CapacitorLike = {
    isNativePlatform?: () => boolean;
    Plugins?: { Preferences?: Preferences };
};

let host: PluginAPI | undefined;
/** The CloudTAK server, without a trailing slash (read once in initHost) */
let server = '';

export function setHost(api: PluginAPI | undefined): void {
    host = api;
}

export function hostApi(): PluginAPI {
    if (!host) throw new Error('Cam Depot is not running inside CloudTAK');
    return host;
}

function capacitor(): CapacitorLike | undefined {
    return (globalThis as { Capacitor?: CapacitorLike }).Capacitor;
}

/** True inside the iOS/Android app. */
export function isNative(): boolean {
    try {
        return capacitor()?.isNativePlatform?.() === true;
    } catch {
        return false;
    }
}

async function preference(key: string): Promise<string | undefined> {
    try {
        const prefs = capacitor()?.Plugins?.Preferences;
        if (prefs) {
            const { value } = await prefs.get({ key });
            if (value) return value;
        }
    } catch { /* fall back to the browser copy */ }
    try {
        return localStorage.getItem(`CapacitorStorage.${key}`) || undefined;
    } catch {
        return undefined;
    }
}

/** Read the server address once, before any request (stdurl() needs it synchronously). */
export async function initHost(): Promise<void> {
    const url = await preference('serverUrl');
    server = (url || location.origin).replace(/\/$/, '');
}

/** Full URL on the CloudTAK server, like CloudTAK's stdurl(). */
export function stdurl(path: string): URL {
    return new URL(path, (server || location.origin) + '/');
}

/** Same errors as CloudTAK's std(): the server's message, else the status code. */
export async function std(path: string | URL, opts: { method?: string; body?: unknown; timeout?: number } = {}): Promise<unknown> {
    const url = path instanceof URL ? path : stdurl(path);
    const headers: Record<string, string> = {};
    const token = await preference('token');
    if (token) headers.Authorization = `Bearer ${token}`;
    let body: string | undefined;
    if (opts.body !== undefined) {
        body = JSON.stringify(opts.body);
        headers['Content-Type'] = 'application/json';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeout ?? 60_000);
    try {
        const res = await fetch(url, { method: opts.method ?? 'GET', headers, body, signal: controller.signal });
        const type = res.headers.get('content-type') ?? '';
        const data: unknown = type.includes('json') ? await res.json() : await res.text();
        if (!res.ok) {
            const message = data && typeof data === 'object' && typeof (data as { message?: unknown }).message === 'string'
                ? (data as { message: string }).message
                : `Status Code: ${String(res.status)}`;
            throw new Error(message);
        }
        return data;
    } catch (err) {
        if (controller.signal.aborted) throw new Error('The CloudTAK server did not answer in time', { cause: err });
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

/** One of CloudTAK's own Pinia stores (read from the host, never a second copy). */
export function hostStore<T>(id: string): T | undefined {
    const pinia = host?.pinia as unknown as { _s?: Map<string, unknown> } | undefined;
    return pinia?._s?.get(id) as T | undefined;
}

/** The parts of CloudTAK's map store Cam Depot uses */
export type MapStore = {
    map: MapLibreMap;
    worker: {
        db: {
            add(feature: unknown, opts?: { skipSave?: boolean }): Promise<void>;
            remove(id: string, opts?: { skipNetwork?: boolean }): Promise<void>;
        };
    };
};

export function mapStore(): MapStore {
    const store = hostStore<MapStore>('cloudtak');
    if (!store) throw new Error('CloudTAK map is not ready');
    return store;
}

/** The parts of CloudTAK's floating-pane store Cam Depot uses */
export type FloatStore = {
    panes: Map<string, {
        uid: string; name?: string; component: unknown; config: Record<string, unknown>;
        x?: number; y?: number; width?: number; height?: number;
    }>;
    delete(uid: string): void;
    addConnection(connection: { uuid: string; alias: string; feeds: Array<{ url: string }> }): void;
    $subscribe(cb: () => void, opts?: { detached?: boolean }): () => void;
};

export function floatStore(): FloatStore {
    const store = hostStore<FloatStore>('float');
    if (!store) throw new Error('CloudTAK panes are not ready');
    return store;
}

/** Login token for picture links that go through CloudTAK's image proxy */
export async function token(): Promise<string | undefined> {
    return preference('token');
}
