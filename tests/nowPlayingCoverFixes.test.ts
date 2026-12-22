import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const np = readFileSync('src/components/NowPlayingSheet.vue', 'utf8');
const badges = readFileSync('src/components/AudioBadges.vue', 'utf8');
const ls = readFileSync('src/components/LandscapeStudioStage.vue', 'utf8');

describe('真機截圖五項修正', () => {
  it('方形封面模糊延伸夠糊，不露出重複邊柱', () => {
    expect(np).not.toContain('blur(72px)');
    expect(np).toContain('is-motion-ready');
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
    expect(ls).not.toContain('blur(72px)');
    expect(ls).toContain('data-landscape-spec-label');
  });
  it('進度條下移各模式統一', () => {
    expect(np).toContain('margin-top: 12px;');
    expect(ls).toContain('.ls-scrub-hit {\n  margin-top: 12px;');
  });
});

describe('真機再修正：邊柱/硬邊/串圖/徽章', () => {
  it('無模糊延伸層，影片就緒靜態退場同框', () => {
    expect(np).not.toContain('art-blur-fill');
    expect(np).not.toContain('np-static-poster-blur');
    expect(np).toContain('.np-shared-artwork.is-motion-ready .art-layer');
  });
  it('方形影片靜幀同框置中，無臉部硬邊', () => {
    expect(np).toContain('is-square-variant');
    expect(np).toContain('is-motion-backdrop-square');
  });
  it('跑馬燈裁切在徽章左側，徽章固定', () => {
    const mq = readFileSync('src/components/MarqueeTitle.vue', 'utf8');
    const css = readFileSync('src/styles/apple-music.css', 'utf8');
    expect(mq).not.toContain('contain: inline-size');
    expect(css).toContain('.title-badge-row > :not(.title-badge-row__title)');
  });
});

describe('1.0.5 真機截圖五項', () => {
  it('歌名不消失：跑馬燈無 inline-size containment 塌陷', () => {
    const mq = readFileSync('src/components/MarqueeTitle.vue', 'utf8');
    expect(mq).not.toContain('contain: inline-size');
    expect(np).toContain('data-np-title-marquee');
  });
  it('封面量測塌陷時以視窗寬推算，不縮成小圖', () => {
    expect(np).toContain('measuredSide < 120');
  });
  it('方形直式封面無邊柱：框透明、圖按比例置中', () => {
    expect(np).toContain('.np-content:not(.is-immersive) .np-shared-artwork img.art-layer');
    expect(np).toContain('transform: translateX(-50%)');
  });
  it('橫屏歌手跑馬燈完整、播放鍵固定圓形', () => {
    expect(ls).toContain('data-landscape-artist');
    expect(ls).toContain('flex: none;');
    expect(ls).toContain('aspect-ratio: 1;');
  });
  it('規格膠囊橫屏同款置中一處', () => {
    expect(ls).toContain('class="np-capsule np-capsule--frosted np-capsule--gradient-glass am-tap shrink-0"'); // 1.0.26 漸變玻璃兩行
    expect(ls).toContain('data-landscape-spec-label');
  });
});

import { isExplicitLocalMotionCover } from '../src/services/animatedArtwork/animatedArtwork';
describe('無動態來源不亂載入', () => {
  it('任意影片/解析度命名不用，明確封面命名才用', () => {
    expect(isExplicitLocalMotionCover('content://x/IMG_1234.mp4', '聲音的隱喻')).toBe(false);
    expect(isExplicitLocalMotionCover('content://x/1080.mp4', '聲音的隱喻')).toBe(false);
    expect(isExplicitLocalMotionCover('content://x/cover.mp4', '聲音的隱喻')).toBe(true);
    expect(isExplicitLocalMotionCover('content://x/animated-cover.mp4', '')).toBe(true);
  });
  it('舊錯誤快取清除：storage v2 + 刪 v1', () => {
    const aa = readFileSync('src/services/animatedArtwork/animatedArtwork.ts', 'utf8');
    expect(aa).toContain('animated-artwork.cache.v2');
    expect(aa).toContain('LEGACY_STORAGE_KEY');
    expect(aa).toContain('matchAnimatedArtworkRecord(records, artist, album, 80)');
  });
  it('診斷來源顯示檔名', () => {
    const diag = readFileSync('src/components/MotionCoverDiagnostics.vue', 'utf8');
    // 統一來源判定回傳代表檔名，診斷來源列直接顯示
    expect(diag).toContain('motionCoverSourceForSong');
    expect(diag).toContain('source.value.fileName');
  });
});
