/** The menu icon: a drone seen from the front. */
import { defineComponent, h } from 'vue';

const LINES = [
    'M2 7h6M16 7h6M5 7v3.5M19 7v3.5M5 10.5h14',
    'M8.5 10.5l1 4h5l1 -4',
    'M10.4 17a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0',
    'M7.5 14.5l-1.5 4.5M16.5 14.5l1.5 4.5',
];

export const IconSimtak = defineComponent({
    name: 'IconSimtak',
    // What CloudTAK gives its menu icons
    props: {
        size: { type: [Number, String], default: 24 },
        color: { type: String, default: 'currentColor' },
        stroke: { type: [Number, String], default: 2 },
    },
    setup(props) {
        return () => h('svg', {
            viewBox: '0 0 24 24', width: props.size, height: props.size, fill: 'none', stroke: props.color,
            'stroke-width': props.stroke, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
        }, LINES.map((d) => h('path', { d })));
    },
});
