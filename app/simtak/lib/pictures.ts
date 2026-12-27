/**
 * The pictures of units and markers. They come from CloudTAK's icon sets and are drawn in the
 * color of the unit with a dark edge, so they can be told from any map. Without them, on a
 * CloudTAK that has other icon sets, units are badges and the rest is dots.
 */
import { reactive } from 'vue';
import type { Map as MLMap } from 'maplibre-gl';
import { icon as fetchIcon } from './host.ts';
import { redraw, state } from './store.ts';

const SIZE = 80, INSIDE = 60, EDGE = 3;         // twice what it is on the map
type Picture = { image: HTMLImageElement | null };
const found = new Map<string, Picture>();
const drawn = new Map<string, ImageData>();
/** For lists and buttons, by "name color" */
const small = reactive<Record<string, string>>({});

/** The image once it is here; asked for the first time it is needed */
function get(id: string): HTMLImageElement | null {
    const have = found.get(id);
    if (have) return have.image;
    const about = state.icons.find((i) => i.id === id);
    if (!about) return null;
    const mine: Picture = { image: null };
    found.set(id, mine);
    void (async () => {
        try {
            const image = new Image();
            image.src = await fetchIcon(about.path);
            await image.decode();
            mine.image = image;
            for (const key of Object.keys(small)) if (key.startsWith(`${id} `)) small[key] = url(id, key.slice(id.length + 1));
            redraw();
        } catch {
            // Not there, or no connection: asked for again after a while
            setTimeout(() => { found.delete(id); }, 60_000);
        }
    })();
    return null;
}

const sheet = () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    return canvas;
};

function draw(id: string, color: string): HTMLCanvasElement | null {
    const image = get(id);
    if (!image) return null;
    const whole = state.icons.find((i) => i.id === id)?.whole ?? false;
    const scale = INSIDE / Math.max(image.width, image.height), w = image.width * scale, h = image.height * scale, x = (SIZE - w) / 2, y = (SIZE - h) / 2;
    const tinted = (fill: string) => {
        const c = sheet(), ctx = c.getContext('2d');
        if (!ctx) return c;
        ctx.drawImage(image, x, y, w, h);
        if (fill) {
            ctx.globalCompositeOperation = 'source-in';
            ctx.fillStyle = fill;
            ctx.fillRect(0, 0, SIZE, SIZE);
        }
        return c;
    };
    const out = sheet(), ctx = out.getContext('2d');
    if (!ctx) return null;
    const dark = tinted('#10151c');
    for (let i = 0; i < 16; i++) ctx.drawImage(dark, EDGE * Math.cos(i * Math.PI / 8), EDGE * Math.sin(i * Math.PI / 8));
    ctx.drawImage(tinted(whole ? '' : color), 0, 0);
    return out;
}

/** The name of the picture on this map, or nothing if it is not here (yet) */
export function onMapPicture(map: MLMap, id: string, color: string): string {
    if (!id) return '';
    const name = `simtak-pic-${id}-${color.replace('#', '')}`;
    if (map.hasImage(name)) return name;
    let data = drawn.get(name);
    if (!data) {
        data = draw(id, color)?.getContext('2d')?.getImageData(0, 0, SIZE, SIZE);
        if (!data) return '';
        drawn.set(name, data);
    }
    map.addImage(name, data, { pixelRatio: 2 });
    return name;
}

function url(id: string, color: string): string {
    return draw(id, color)?.toDataURL() ?? '';
}
/** For an <img>; empty until it is here */
export function picture(id: string, color: string): string {
    if (!id) return '';
    const key = `${id} ${color}`;
    if (!(key in small)) {
        const now = url(id, color);
        // Not while something is being drawn that looks at it
        queueMicrotask(() => { small[key] ||= now || url(id, color); });
        return now;
    }
    return small[key];
}
