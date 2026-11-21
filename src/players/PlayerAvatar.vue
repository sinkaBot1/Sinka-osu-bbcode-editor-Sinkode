<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    src: string | null
    name: string
    size?: 'default' | 'large'
  }>(),
  { size: 'default' },
)

const failed = ref(false)
const initial = computed(() => Array.from(props.name.trim())[0]?.toLocaleUpperCase() ?? '?')

watch(
  () => props.src,
  () => {
    failed.value = false
  },
)
</script>

<template>
  <span
    class="player-avatar"
    :class="`is-${size}`"
    :data-fallback="failed || !src ? 'true' : 'false'"
    aria-hidden="true"
  >
    <img
      v-if="src && !failed"
      :src="src"
      alt=""
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      @error="failed = true"
    />
    <span v-else>{{ initial }}</span>
  </span>
</template>
