<script setup lang="ts">
/**
 * 1.0.40 音質徽章列：純文字描邊徽章（規格圖標等使用者設計給圖，
 * 未給前不自行設計整套）。顯示與否由 ameInfo 依證據判定，
 * 本元件只呈現；無徽章整列不渲染。
 */
import { computed } from 'vue';
import type { Song } from '@/types/music';
import { albumQualityBadges, trackQualityBadges } from '@/services/ame/ameInfo';

const props = withDefaults(
  defineProps<{
    songs?: Array<Partial<Song>>;
    song?: Partial<Song> | null;
    align?: 'center' | 'start';
  }>(),
  { songs: () => [], song: null, align: 'center' },
);

const badges = computed(() =>
  props.song ? trackQualityBadges(props.song) : albumQualityBadges(props.songs),
);
</script>

<template>
  <div
    v-if="badges.length"
    class="quality-badge-row"
    :class="`is-${align}`"
    data-quality-badge-row
  >
    <span
      v-for="badge in badges"
      :key="badge.kind"
      class="quality-badge"
      :data-quality-badge="badge.kind"
    >{{ badge.label }}</span>
  </div>
</template>

<style scoped>
.quality-badge-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.quality-badge-row.is-center {
  justify-content: center;
}
.quality-badge-row.is-start {
  justify-content: flex-start;
}
.quality-badge {
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  border: 1.5px solid var(--accent, #fa2d48);
  border-radius: 999px;
  color: var(--accent, #fa2d48);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
  white-space: nowrap;
}
</style>
