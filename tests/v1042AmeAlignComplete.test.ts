import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { alignCoverage } from '@/services/playback/lyricAutoAlign';

const read = (p: string) => readFileSync(p, 'utf8');
const frames = (fromSec: number, toSec: number) =>
  Array.from({ length: Math.floor((toSec - fromSec) * 2) }, (_, i) => ({
    tMs: (fromSec + i * 0.5) * 1000,
    vocal: 0.5,
    energy: 0.5,
  }));

describe('1.0.42 對時覆蓋率誠實收尾', () => {
  it('聽滿六成以上才算夠', () => {
    expect(alignCoverage(frames(0, 200), 240_000).enough).toBe(true);
  });
  it('只聽開頭一小段不算完成', () => {
    const c = alignCoverage(frames(0, 30), 240_000);
    expect(c.enough).toBe(false);
    expect(c.ratio).toBeLessThan(0.6);
  });
  it('樣本太少不算完成', () => {
    expect(alignCoverage(frames(0, 5), 10_000).enough).toBe(false);
  });
  it('切歌前收尾、手動開始回開頭', () => {
    const player = read('src/stores/player.ts');
    expect(player).toContain("if (autoAlignStatus.value === 'aligning') finalizeAutoAlign();");
    expect(player).toContain('alignCoverage(alignFrames, autoAlignDurationMs()).enough');
    const start = player.slice(player.indexOf('function startAutoAlign'));
    expect(start.slice(0, 400)).toContain('seek(0');
  });
});

describe('1.0.42 Ame 單曲全套入口', () => {
  it('單曲資訊頁掛 Ame 面板 song 模式', () => {
    const sheet = read('src/components/SongActionSheet.vue');
    expect(sheet).toContain('data-song-ame-panel');
    expect(sheet).toContain('mode="song"');
  });
  it('song 模式顯示資訊表／地區／封面，歌單維持精簡', () => {
    const panel = read('src/components/AmeInfoPanel.vue');
    expect(panel).toContain("'album' | 'playlist' | 'song'");
    expect(panel).toContain("props.mode !== 'playlist'");
    expect(panel).toContain('data-ame-album-info');
    expect(panel).toContain('data-ame-region');
    expect(panel).toContain('data-ame-cover');
    // 單曲地區查詢不以 1 首當預期曲目數（避免誤判缺歌）
    expect(panel).toContain('isAlbum.value ? props.songs.length');
  });
  it('version 1.0.42 / versionCode 43 everywhere', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.42');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionName "1.0.42"');
    expect(gradle).toContain('versionCode 43');
    expect(gradle).toContain('applicationId "com.meinmusic"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.42');
    expect(read('src/services/update/updateService.ts')).toContain("'1.0.42'");
  });
});
