<script setup lang="ts">
import { computed } from 'vue'
import { getCountryFlagClass, getCountryName, normalizeCountryCode } from './country'

const props = defineProps<{ code: string | null }>()

const normalizedCode = computed(() => normalizeCountryCode(props.code))
const name = computed(() => getCountryName(props.code))
const flagClass = computed(() => getCountryFlagClass(props.code))
</script>

<template>
  <span class="player-country">
    <!-- 旗帜保持官方 SVG 原样：这里只给尺寸和布局，不添加滤镜、裁切或圆角。 -->
    <span
      v-if="flagClass && name"
      :class="['player-flag', flagClass]"
      role="img"
      :aria-label="`${name}旗帜`"
      :title="name"
    ></span>
    <span class="player-country-name" :class="{ 'is-unknown': !name }">
      {{ name ?? '未提供地区' }}
    </span>
    <span v-if="normalizedCode" class="player-country-code">{{ normalizedCode }}</span>
  </span>
</template>
