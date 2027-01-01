import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  coverScrimCssForFrame,
  coverScrimStopsForFrame,
} from '@/utils/coverFusion';
import {
  filterPosterLyricLines,
  isPosterCreditLine,
  isPosterTitleLine,
} from '@/utils/lyricPosterLines';
import type { LyricLine } from '@/types/music';
import { ensureZhConvertLoaded } from '@/utils/zhConvert';

const read = (p: string) => readFileSync(p, 'utf8');
const line = (text: string, startMs = 0): LyricLine =>
  ({ text, startMs, endMs: startMs + 1000 }) as LyricLine;

describe('1.0.45 承托解耦/音質可選/海報繁體', () => {
  it('版號 1.0.45 / versionCode 46 全來源同步', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.45');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.45"');
    expect(g).toContain('versionCode 46');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.45');
    expect(read('src/services/update/updateService.ts')).toContain("'1.0.45'");
  });

  it('scrim 以框底為錨：框底 47% 時框底前 140px 內 alpha 拉近 1', () => {
    const stops = coverScrimStopsForFrame(0.47, 915);
    // 單調遞增
    for (let i = 1; i < stops.length; i += 1) {
      expect(stops[i][0]).toBeGreaterThanOrEqual(stops[i - 1][0]);
      expect(stops[i][1]).toBeGreaterThanOrEqual(stops[i - 1][1]);
    }
    const atBottom = stops.filter(([pos]) => pos <= 47.01).at(-1)!;
    expect(atBottom[1]).toBeGreaterThanOrEqual(0.95);
    // 羽化帶起點在框底前約 140px（915 高 ≈ 15.3%），alpha 0
    const featherStart = stops[1];
    expect(featherStart[1]).toBe(0);
    expect(47 - featherStart[0]).toBeGreaterThan(14);
    expect(47 - featherStart[0]).toBeLessThan(16.5);
    expect(coverScrimCssForFrame('10, 20, 30', 0.47, 915)).toContain('rgba(10, 20, 30, 0.97) 47%');
  });

  it('原生承托容器全屏、影片用框矩形、框緣羽化、凍結恢復', () => {
    const kt = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt',
    );
    expect(kt).toContain('承托與影片解耦');
    expect(kt).toContain('if (decor.width > 0) widthPx = decor.width');
    expect(kt).toContain('if (decor.height > 0) heightPx = decor.height');
    expect(kt).toContain('frameWidthPx = widthPx');
    expect(kt).toContain('featherFramePx');
    expect(kt).toContain('featherBottomPx = if (backdrop) (140.0 * scale).toFloat()');
    expect(kt).toContain('isPlaybackFrozen');
    const pure = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCover.kt',
    );
    expect(pure).toContain('fun isPlaybackFrozen');
    // 靜幀/影片 contain 不裁不變形
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('npFusionScrimCss');
    expect(np).toContain('coverScrimCssForFrame');
    const mc = read('src/components/MotionCover.vue');
    expect(mc).toContain('完整顯示不裁不拉伸');
  });

  it('音質面板：高亮已選偏好、Hi-Res 不被 disabled 擋住', () => {
    const sheet = read('src/components/AudioEffectSheet.vue');
    expect(sheet).toContain('const displayedQuality = computed<AudioQuality>(() => settings.quality)');
    expect(sheet).not.toContain(':disabled="!isQualityAvailableForCurrentSong(opt.id)"');
    expect(sheet).toContain('偏好永遠可選');
    expect(sheet).toContain('data-quality-selected');
    expect(sheet).toContain('實播');
    for (const f of [
      'src/desktop/components/DesktopAudioFxPopover.vue',
      'src/desktop/components/DesktopPlaybackOptionsPopover.vue',
    ]) {
      const src = read(f);
      expect(src).not.toContain(':disabled="!isQualityAvailable(q.id)"');
      expect(src).not.toContain('if (!isQualityAvailable(q)) return;');
    }
  });

  it('海報選句：標題行與製作行不算歌詞句', async () => {
    await ensureZhConvertLoaded();
    const names = { title: '燕子', artist: '徐佳瑩', album: '声音的隐喻' };
    expect(isPosterTitleLine('聲音的隱喻-徐佳瑩', names)).toBe(true);
    expect(isPosterTitleLine('燕子 - 徐佳瑩', names)).toBe(true);
    expect(isPosterTitleLine('只是銀河被點亮了燈', names)).toBe(false);
    expect(isPosterCreditLine('作詞：徐佳瑩')).toBe(true);
    expect(isPosterCreditLine('编曲：某人')).toBe(true);
    expect(isPosterCreditLine('原始的孩子還在等')).toBe(false);
    const filtered = filterPosterLyricLines(
      [
        line('聲音的隱喻-徐佳瑩'),
        line('作詞：徐佳瑩'),
        line('只是銀河被點亮了燈'),
        line('在寸步難行的城市裡'),
        line('原始的孩子還在等'),
      ],
      names,
    );
    expect(filtered.map((l) => l.text)).toEqual([
      '只是銀河被點亮了燈',
      '在寸步難行的城市裡',
      '原始的孩子還在等',
    ]);
  });

  it('海報全文繁體、選句捲到已選、預覽不被就緒門檻擋', () => {
    const modal = read('src/components/LyricPosterModal.vue');
    expect(modal).toContain('filterPosterLyricLines(player.lyrics.lines, s)');
    expect(modal).toContain('convertNameText(s.album, effectiveLocale.value)');
    expect(modal).toContain('convertToTraditional(item?.text?.trim()');
    expect(modal).toContain('data-poster-selected');
    expect(modal).toContain('scrollIntoView');
    expect(modal).not.toContain('if (song.value && previewReady.value)');
  });
});
