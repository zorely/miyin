import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(p, 'utf8');
describe('1.0.27 伴奏合併/錄播逐字/保存相冊/1080P隱藏控制', () => {
  it('版號 1.0.32 / 29', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.36');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionCode 37');
    expect(g).toContain('versionName "1.0.36"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.36');
  });
  it('伴奏與話筒共用狀態，沿用既有 accompany 不另寫', () => {
    const player = read('src/stores/player.ts');
    expect(player).toContain('karaokeVocalPct');
    expect(player).toContain("applySongEffect('accompany')");
    expect(player).toContain("applySongEffect('off')");
    expect(read('src/components/AudioEffectSheet.vue')).toContain('syncKaraokeVocalPct(0)');
    expect(read('src/components/NowPlayingSheet.vue')).toContain('player.karaokeVocalPct');
    expect(read('src/components/SelfieSingOverlay.vue')).toContain('player.setKaraokeVocalPct');
  });
  it('錄播逐字變色＋封面歌名歌手', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).toContain('selfie-sing-word');
    expect(s).toContain('is-current');
    expect(s).toContain('data-selfie-song-header');
    expect(s).toContain('currentDisplayTitle');
    expect(s).toContain('currentDisplayArtist');
    expect(s).not.toContain('data-selfie-spec'); // 1.0.32 錄播不顯示規格
    expect(s).toContain('歌詞在標題區塊下');
    expect(s).toContain('錄播不顯示規格');
  });
  it('默認1080P無畫質選擇，焦距與叉叉可隱藏', () => {
    const s = read('src/components/SelfieSingOverlay.vue');
    expect(s).toContain('width: 1920, height: 1080');
    expect(s).not.toContain('data-selfie-quality');
    expect(s).toContain('controlsVisible');
    expect(s).toContain('data-selfie-close-btn');
  });
  it('保存相冊分塊寫入並核實位元組', () => {
    expect(read('src/native/echoSystem.ts')).toContain('saveVideoBegin');
    const kt = read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt');
    expect(kt).toContain('fun saveVideoAppend');
    expect(kt).toContain('session.bytes == expected');
    expect(kt).toContain('galleryWrite');
  });
});

import { parseLrcText } from '@/services/playback/krcParser';
import { isExplicitLocalMotionCover } from '@/services/animatedArtwork/animatedArtwork';
describe('1.0.27 翻譯對齊/動態封面檢測', () => {
  it('翻譯時間戳差 300ms 仍配到原文行，不拆獨立行', () => {
    const r = parseLrcText('[00:10.00]hello\n[00:15.00]world', '[00:10.30]你好\n[00:14.80]世界');
    expect(r.lines).toHaveLength(2);
    expect(r.lines[0].translation).toBe('你好');
    expect(r.lines[1].translation).toBe('世界');
  });
  it('動態封面連寫與分隔符命名檢測得到，任意影片不用', () => {
    expect(isExplicitLocalMotionCover('animatedartwork.mp4', 'Album')).toBe(true);
    expect(isExplicitLocalMotionCover('motion_cover.mp4', 'Album')).toBe(true);
    expect(isExplicitLocalMotionCover('THE_BEAUTIFUL_MESS.mp4', 'THE BEAUTIFUL MESS')).toBe(true);
    expect(isExplicitLocalMotionCover('1080x1440.mp4', 'Album')).toBe(false);
    expect(isExplicitLocalMotionCover('random-video.mp4', 'Album')).toBe(false);
  });
});
