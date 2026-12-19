import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const np = readFileSync('src/components/NowPlayingSheet.vue', 'utf8');
const badges = readFileSync('src/components/AudioBadges.vue', 'utf8');
const ls = readFileSync('src/components/LandscapeStudioStage.vue', 'utf8');

describe('真機截圖五項修正', () => {
  it('方形封面模糊延伸夠糊，不露出重複邊柱', () => {
    expect(np).toContain('filter: blur(72px)');
  });
  it('iTunes 購買只留 meta 行一處且只有 AAC，封面角落隱藏', () => {
    expect(badges).toContain('hidePurchase');
    expect(np).toContain('hide-purchase');
  });
  it('沉浸 scrim 純漸層，無 backdrop-blur/mask 硬邊', () => {
    const scrim = np.slice(np.indexOf('.np-immersive-scrim {'), np.indexOf('@keyframes np-scrim-in'));
    expect(scrim).not.toContain('backdrop-filter: blur');
    expect(scrim).not.toContain('mask-image');
  });
  it('規格膠囊與跳轉副歌同尺寸、整排下移，一處顯示', () => {
    expect(np).toContain('data-np-spec-pill');
    expect(np).toContain('data-np-chorus-pill');
    expect(np).toContain('.np-capsule {');
    expect(np).not.toContain('data-np-meta-line');
  });
  it('即時歌詞 2-3 行：上下行淡、當前行高亮', () => {
    expect(np).toContain('data-np-live-lyric-prev');
    expect(np).toContain('data-np-live-lyric-next');
  });
  it('meta 行與徽章在封面/scrim 之上完整可見', () => {
    expect(np).toContain('z-index: 30');
    expect(np).toContain('.np-meta-row .title-badge-row');
  });
});

import { purchaseBadgeLabel } from '../src/services/playback/hiResBadge';
describe('購買標籤格式規則', () => {
  it('AAC 顯示、ALAC 不顯示', () => {
    expect(purchaseBadgeLabel({ isItunesPurchase: true }, { codec: 'AAC' })).toBe('iTunes 購買');
    expect(purchaseBadgeLabel({ isItunesPurchase: true }, { codec: 'ALAC' })).toBeNull();
    expect(purchaseBadgeLabel({ isItunesPurchase: true })).toBeNull();
  });
});

describe('橫屏 Duo 效果', () => {
  it('左封面欄動態、右歌詞、同欄寬對齊、完整顯示', () => {
    expect(ls).toContain('data-landscape-motion-cover');
    expect(ls).toContain('grid-template-columns: var(--ls-col-w) minmax(0, 1fr)');
    expect(ls).toContain('object-contain');
    expect(ls).toContain('filter: blur(72px)');
    expect(ls).toContain('data-landscape-spec-label');
  });
  it('進度條下移各模式統一', () => {
    expect(np).toContain('.scrub-hit {\n  position: relative;\n  z-index: 30;\n  margin-top: 10px;');
    expect(ls).toContain('.ls-scrub-hit {\n  margin-top: 10px;');
  });
});
