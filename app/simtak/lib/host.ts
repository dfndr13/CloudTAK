/**
 * Talking to the CloudTAK server without importing any of CloudTAK's own files, so a
 * CloudTAK update cannot break the build. The server address and login token are read
 * from where CloudTAK keeps them.
 */
function stored(key: string): string | undefined {
    try {
        return localStorage.getItem(`CapacitorStorage.${key}`) || undefined;
    } catch {
        return undefined;
    }
}

export async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const base = (stored('serverUrl') || location.origin).replace(/\/$/, '');
    const headers: Record<string, string> = {};
    const token = stored('token');
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${base}/api/simtak/${path}`, {
        method, headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({})) as { message?: string };
    if (!res.ok) throw new Error(data.message || `The server answered ${String(res.status)}`);
    return data as T;
}
