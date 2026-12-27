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

/** A picture from one of CloudTAK's icon sets, for an <img> */
export async function icon(path: string): Promise<string> {
    const cut = path.indexOf('/'), name = path.slice(cut + 1).replace(/\.png$/, '');
    const { data } = await request<{ data: string }>(`iconset/${encodeURIComponent(path.slice(0, cut))}/icon/${encodeURIComponent(name)}`);
    return data.startsWith('data:') ? data : `data:image/png;base64,${data}`;
}

export const call = <T>(path: string, method = 'GET', body?: unknown): Promise<T> => request<T>(`simtak/${path}`, method, body);

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const base = (stored('serverUrl') || location.origin).replace(/\/$/, '');
    const headers: Record<string, string> = {};
    const token = stored('token');
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await fetch(`${base}/api/${path}`, {
        method, headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({})) as { message?: string };
    if (!res.ok) throw new Error(data.message || `The server answered ${String(res.status)}`);
    return data as T;
}
