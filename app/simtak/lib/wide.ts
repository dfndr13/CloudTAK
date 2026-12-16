import { ref } from 'vue';

/** Room for the timeline at the bottom of the map; otherwise it is a tab in the panel */
const query = window.matchMedia('(min-width: 1200px)');
export const wide = ref(query.matches);
query.addEventListener('change', () => { wide.value = query.matches; });
