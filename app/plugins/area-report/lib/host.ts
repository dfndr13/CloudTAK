/**
 * Sit Rep for CloudTAK - everything it needs from CloudTAK itself, without
 * importing CloudTAK's own files (same approach as Cam Depot for CloudTAK, so it
 * can later be packaged for the phone apps). The server address and login token
 * are read from the same place CloudTAK keeps them.
 */
import type { PluginAPI } from '@tak-ps/cloudtak';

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
    if (!host) throw new Error('Sit Rep is not running inside CloudTAK');
    return host;
}

function capacitor(): CapacitorLike | undefined {
    return (globalThis as { Capacitor?: CapacitorLike }).Capacitor;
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
