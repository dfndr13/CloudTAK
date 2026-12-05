/**
 * Cam Depot for CloudTAK - open a camera in a floating pane
 *
 * Video opens in CloudTAK's own floating video pane (the one the radial play
 * button opens): it plays through a temporary video lease, which CloudTAK
 * deletes when the pane closes (so the stream stops). Video uses the stream
 * link the catalog gives (TAKWERX's relay handles links with expiring tokens).
 *
 * Pictures: on the web CloudTAK's video pane shows them (Cam Depot's patch to
 * FloatingVideo.vue). The phone apps run CloudTAK's own build without that
 * patch, so there Cam Depot opens its own picture pane (StillPane.vue), also
 * when the radial play button opened the camera (watchStills).
 */
import { markRaw } from 'vue';
import type { Camera } from './state.ts';
import { floatStore, hostApi } from './host.ts';
import StillPane from './StillPane.vue';

/** Set by bundle.ts: running as an uploaded plugin bundle (phone apps) */
let bundle = false;

export function setBundle(on: boolean): void {
    bundle = on;
}

export function isBundle(): boolean {
    return bundle;
}

/** Video URL: the catalog's own stream link */
export function videoUrl(camera: Camera): string | null {
    return camera.video ? camera.stream : null;
}

const IMAGE_EXTENSIONS = /\.(jpe?g|png|gif|webp|avif|bmp|svg)$/i;

/** Same test as CloudTAK's isImageLink(): a picture by its file extension */
export function isImageUrl(url: unknown): url is string {
    if (typeof url !== 'string' || !url) return false;
    try {
        return IMAGE_EXTENSIONS.test(new URL(url).pathname);
    } catch {
        return false;
    }
}

type Place = { x?: number; y?: number; width?: number; height?: number };

function openStill(uid: string, name: string, url: string, place: Place = {}): void {
    const api = hostApi();
    if (api.float.has(uid)) return;
    api.float.add({
        uid,
        name,
        component: markRaw(StillPane),
        props: { url, title: name },
        ...place,
    });
}

export function openCamera(camera: Camera, mode: 'video' | 'still' = camera.video ? 'video' : 'still'): void {
    const url = mode === 'video' && camera.video ? videoUrl(camera) : camera.still;
    if (!url) return;

    const uid = `cam-depot-${camera.id}-${mode}`;

    if (mode === 'still' && bundle) {
        openStill(uid, camera.name, url);
        return;
    }

    const floats = floatStore();
    // A second click on an open camera leaves it where the user put it
    if (floats.panes.has(uid)) return;

    // CloudTAK's video pane (a picture link shows as a still there on the web)
    floats.addConnection({ uuid: uid, alias: camera.name, feeds: [{ url }] });
}

/**
 * Phone apps: the radial play button opens a picture-only camera in CloudTAK's
 * video pane, which cannot show pictures there. Swap such a pane for Cam
 * Depot's picture pane, in the same place on the screen.
 */
export function watchStills(): () => void {
    const floats = floatStore();
    let busy = false;

    const check = (): void => {
        if (busy) return;
        busy = true;
        try {
            for (const pane of [...floats.panes.values()]) {
                if (!pane.uid.startsWith('cam-depot-') || pane.config._component) continue;
                const url = pane.config.url;
                if (pane.config.lease !== undefined || !isImageUrl(url)) continue;
                const name = pane.name || 'Camera';
                floats.delete(pane.uid);
                openStill(pane.uid, name, url, { x: pane.x, y: pane.y, width: pane.width, height: pane.height });
            }
        } finally {
            busy = false;
        }
    };

    check();
    return floats.$subscribe(check, { detached: true });
}
