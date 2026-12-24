<script setup lang="ts">
/**
 * Apple Digital Master 標記（1.0.36）：使用者提供的圖標原圖，
 * 不自行設計。只在有 [M] 標記時由呼叫端渲染；規格膠囊左邊小尺寸，
 * 資訊頁大尺寸。原圖白底，圓角白底承托，深淺背景都可讀。
 */
import masterMark from '@/assets/apple-digital-master.jpg';

withDefaults(defineProps<{ size?: 'sm' | 'lg' }>(), { size: 'sm' });
</script>

<template>
  <img
    :src="masterMark"
    alt="Apple Digital Master"
    class="adm-mark"
    :class="`is-${size}`"
    data-apple-digital-master-mark
    draggable="false"
  />
</template>

<style scoped>
.adm-mark {
  display: inline-block;
  width: auto;
  background: #fff;
  border-radius: 4px;
  object-fit: contain;
  flex-shrink: 0;
  pointer-events: none;
  user-select: none;
  vertical-align: middle;
}
.adm-mark.is-sm {
  height: 14px;
  padding: 1px 3px;
}
.adm-mark.is-lg {
  height: 34px;
  padding: 3px 8px;
  border-radius: 8px;
}
</style>
