<template>
    <img
        v-if='src'
        class='st-picture'
        :src='src'
        alt=''
    >
    <span
        v-else
        class='st-dot'
        :style='{ background: color }'
    />
</template>

<script setup lang='ts'>
import { computed } from 'vue';
import { picture } from './pictures.ts';

const props = defineProps<{ icon: string; color: string }>();
const src = computed(() => picture(props.icon, props.color));
</script>
