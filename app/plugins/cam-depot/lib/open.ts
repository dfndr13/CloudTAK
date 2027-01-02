/**
 * Cam Depot for CloudTAK - open a camera in a floating pane
 *
 * Video opens in CloudTAK's own floating video pane (the one the radial play
 * button opens): it plays through a temporary video lease, which CloudTAK
 * deletes when the pane closes (so the stream stops). Video uses the stream
 * link the catalog gives (TAKWERX's relay handles links with expiring tokens).
 *
 * Pictures: Cam Depot opens its own picture pane (StillPane.vue) on the web and
 * in the phone apps, also when the radial play button opened the camera
 * (watchStills). CloudTAK's own files are not changed.
 */
import { markRaw } from 'vue';
import type { Camera } from './state.ts';
import { floatStore, hostApi } from './host.ts';
import StillPane from './StillPane.vue';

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

    if (mode === 'still') {
        openStill(uid, camera.name, url);
        return;
    }

    const floats = floatStore();
    // A second click on an open camera leaves it where the user put it
    if (floats.panes.has(uid)) return;

    // CloudTAK's video pane (video only: pictures went to Cam Depot's pane above)
    floats.addConnection({ uuid: uid, alias: camera.name, feeds: [{ url }] });
}

/**
 * The radial play button opens a picture-only camera in CloudTAK's video
 * pane, which cannot show pictures. Swap such a pane for Cam Depot's
 * picture pane, in the same place on the screen.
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
