import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  backfillSongSpecFromDecoded,
  formatSpecLabel,
  resolveDisplayAudioSpec,
} from '../src/services/playback/hiResBadge';

const read = (p: string) => readFileSync(p, 'utf8');

describe('1.0.32 規格亂顯示修復', () => {
  it('版號 1.0.32 / 31', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.38');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionCode 39');
    expect(g).toContain('versionName "1.0.38"');
  });

  it('360RA 不顯示 ALAC：mha1 證據覆蓋舊 ALAC 標籤', () => {
    // 截圖同款：燃點 (360 Reality Audio) 顯示 ALAC 1616 kbps 48 kHz
    expect(
      formatSpecLabel({ codec: 'ALAC', is360Ra: true, bitrateKbps: 1616, sampleRate: 48000 }),
    ).toBe('MPEG-H 1616 kbps 48 kHz');
    expect(formatSpecLabel({ codec: 'mha1', bitrateKbps: 1616, sampleRate: 48000 })).toBe(
      'MPEG-H 1616 kbps 48 kHz',
    );
    const resolved = resolveDisplayAudioSpec(
      { codec: 'ALAC', bitrateKbps: 1616, sampleRate: 48000 },
      { codec: '360RA', is360Ra: true, bitrateKbps: 1616, sampleRate: 48000 },
      { isLocal: true },
    );
    expect(formatSpecLabel(resolved)).toBe('MPEG-H 1616 kbps 48 kHz');
  });

  it('不只 kbps：無編碼不顯示裸 kbps，完整規格編碼+位深+取樣率', () => {
    // 截圖同款：愛在身邊只顯示 1608 kbps
    expect(formatSpecLabel({ bitrateKbps: 1608 })).toBe('');
    expect(
      formatSpecLabel({ codec: 'ALAC', bitDepth: 24, sampleRate: 48000, bitrateKbps: 1608 }),
    ).toBe('ALAC 24 Bit 48 kHz');
    // 16-bit 本地 ALAC 解碼位深要採信（原生是檔案位深）
    const resolved = resolveDisplayAudioSpec(
      { bitrateKbps: 1608 },
      { codec: 'ALAC', bitDepth: 16, sampleRate: 44100, bitrateKbps: 1608 },
      { isLocal: true },
    );
    expect(formatSpecLabel(resolved)).toBe('ALAC 16 Bit 44.1 kHz');
  });

  it('backfill 覆寫錯誤 ALAC 為 360RA', () => {
    const song: { codec?: string; is360Ra?: boolean } = { codec: 'ALAC' };
    expect(backfillSongSpecFromDecoded(song, { codec: '360RA', is360Ra: true })).toBe(true);
    expect(song.codec).toBe('360RA');
    expect(song.is360Ra).toBe(true);
  });

  it('膠囊歌手下面左對齊，不與歌手同行', () => {
    const s = read('src/components/NowPlayingSheet.vue');
    const artistIdx = s.indexOf('data-np-mini-artist');
    const specIdx = s.indexOf('data-np-mini-spec');
    expect(specIdx).toBeGreaterThan(artistIdx);
    expect(s).toContain('歌詞頁規格不要膠囊');
    expect(s).toContain('flex justify-start items-center gap-1.5 mt-0.5');
  });

  it('原生 is360Ra 橋接與播放探測補全', () => {
    const svc = read(
      'android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt',
    );
    expect(svc).toContain('val is360Ra: Boolean = false');
    expect(svc).toContain('is360Ra = snap.is360Ra');
    expect(svc).toContain('probe every local MP4-family track');
    const plugin = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/EchoPlayerPlugin.kt',
    );
    expect(plugin).toContain('.put("is360Ra", is360Ra)');
    const np = read('src/components/NowPlayingSheet.vue');
    // 控制區下移填底部空白 + 頻譜加大跟封面色節奏
    expect(np).toContain('padding-bottom: calc(var(--safe-bottom) + 10px)');
    expect(np).not.toContain('padding-bottom: calc(var(--safe-bottom) + 52px)');
    expect(np).toContain(':max-height-px="72"');
    expect(read('src/utils/spectrumBars.ts')).toContain('standard: 64');
    expect(read('src/components/SpectrumBars.vue')).toContain('spectrumBarsColorsFromCover');
    const parser = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/LocalAudioTagParser.kt',
    );
    expect(parser).toContain('if (b.is360Ra) "360RA"');
  });
});
