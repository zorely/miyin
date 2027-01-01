import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '@/types/music';

vi.mock('@/native/echoPlayer', () => ({
  echoPlayer: { isTrackCached: vi.fn().mockResolvedValue(false) },
}));
const mockPriv = vi.fn();
const mockUrl = vi.fn();
const mockUrlNew = vi.fn();
vi.mock('@/services/kugou/kugouEngine', () => ({
  kugouApi: {
    getSongPrivilegeLite: (...a: any[]) => mockPriv(...a),
    getSongUrl: (...a: any[]) => mockUrl(...a),
    getSongUrlNew: (...a: any[]) => mockUrlNew(...a),
    getCloudSongUrl: vi.fn().mockResolvedValue(''),
  },
}));
const mockHasResolvers = vi.fn(() => true);
const mockFallback = vi.fn();
vi.mock('@/services/plugins/pluginRuntime', () => ({
  pluginRuntime: {
    hasAudioResolvers: () => mockHasResolvers(),
    hasAudioResolver: () => false,
    getPinnedAudio: vi.fn().mockResolvedValue(null),
    resolveFallbackAudio: (...a: any[]) => mockFallback(...a),
  },
}));

import {
  clearCachedResolvedStream,
  resolvePlayableStream,
} from '@/services/playback/urlResolver';
import {
  hasAppleDigitalMasterEvidence,
  purchaseBadgeLabel,
  titleBadgeKind,
} from '@/services/playback/hiResBadge';
import { getTargetLineAlpha } from '@/utils/lyricCanvasEngine';

const read = (rel: string) =>
  fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

const SONG: Song = {
  id: 's1',
  hash: '11111111111111111111111111111111',
  hash320: '22222222222222222222222222222222',
  hashFlac: '33333333333333333333333333333333',
  hashHigh: '44444444444444444444444444444444',
  title: 'Song',
  artist: 'Artist',
  album: 'Album',
  coverUrl: '',
  duration: 240,
};

function privBody() {
  return {
    body: {
      data: [
        {
          relate_goods: [
            { level: 2, quality: '128', hash: SONG.hash, info: { extname: 'mp3', bitrate: 128, filesize: 3840000 } },
            { level: 4, quality: '320', hash: SONG.hash320, info: { extname: 'mp3', bitrate: 320, filesize: 9600000 } },
            { level: 5, quality: 'flac', hash: SONG.hashFlac, info: { extname: 'flac', bitrate: 950, filesize: 28500000 } },
            { level: 6, quality: 'high', hash: SONG.hashHigh, info: { extname: 'flac', bitrate: 1700, filesize: 51000000 } },
          ],
        },
      ],
    },
  };
}

describe('1.0.36 quality switching root-cause fixes', () => {
  beforeEach(() => {
    clearCachedResolvedStream();
    vi.clearAllMocks();
    mockHasResolvers.mockReturnValue(true);
    mockPriv.mockResolvedValue(privBody());
    mockUrlNew.mockResolvedValue({ body: { fail_process: ['buy'], url: ['https://cdn/128.mp3'] } });
    mockUrl.mockImplementation(async (_h: string, q: string) =>
      q === '128'
        ? { body: { url: ['https://cdn/128.mp3'], extName: 'mp3', bitRate: 128, timeLength: 240, fileSize: 3840000 } }
        : { body: { fail_process: ['buy'], url: ['https://cdn/trial.mp3'] } },
    );
  });

  it('official 128 below requested tier tries plugin for the requested tier', async () => {
    mockFallback.mockResolvedValue({
      url: 'https://ext.example.com/song.flac',
      quality: 'flac',
      sourceTag: '外部音源',
    });
    const res = await resolvePlayableStream(SONG, 'flac', { enableUnblock: true, bypassCache: true });
    expect(mockFallback).toHaveBeenCalledWith(SONG, 'flac', expect.anything());
    expect(res.quality).toBe('flac');
    expect(res.availableQualities).toEqual(['128', '320', 'flac', 'high']);
  });

  it('VIP-rejected tiers stay selectable (catalog exists), cap reason is honest', async () => {
    mockFallback.mockResolvedValue(null);
    const res = await resolvePlayableStream(SONG, 'high', { enableUnblock: true, bypassCache: true });
    expect(res.quality).toBe('128');
    expect(res.availableQualities).toEqual(['128', '320', 'flac', 'high']);
    expect(res.qualityCapReason).toContain('VIP');
    expect(res.qualityCapReason).toContain('偏好已保留');
  });

  it('player selection is not gated by availableQualities; reload keeps position', () => {
    const player = read('src/stores/player.ts');
    const select = player.slice(player.indexOf('function selectQualityForCurrentTrack'));
    expect(select.slice(0, 900)).not.toContain('avail.includes');
    expect(player).toContain('startPositionMs: resumePos');
    expect(player).toContain('overrideQuality: nextQ');
    expect(player).toContain('音質切換失敗');
    expect(player).toContain('pendingQualityReload');
  });

  it('settings + playback menus grey only catalog-missing tiers, with reason', () => {
    // 1.0.45：音效面板同播放頁，缺檔不禁用、仍可選取跨源重試。
    expect(read('src/components/AudioEffectSheet.vue')).toContain('仍可選取並跨源重試');
    // 1.0.39：播放頁檔位不再禁用，選了跨源重試並標已選/實播。
    expect(read('src/components/NowPlayingSheet.vue')).toContain('仍可選取並跨源重試');
  });
});

describe('1.0.36 master / purchase / layout', () => {
  it('[M] only marks master; purchase alone never does; no M after title', () => {
    expect(hasAppleDigitalMasterEvidence({ title: 'Song [M]' })).toBe(true);
    expect(hasAppleDigitalMasterEvidence({ isItunesPurchase: true })).toBe(false);
    expect(hasAppleDigitalMasterEvidence({ isAppleDigitalMaster: true })).toBe(false);
    expect(titleBadgeKind({ codec: 'AAC' }, { title: 'Song [M]' })).toBe('aac');
    expect(purchaseBadgeLabel({ isItunesPurchase: true }, { codec: 'AAC' })).toBe('iTunes 購買');
    expect(
      purchaseBadgeLabel({ isItunesPurchase: true, isAppleDigitalMaster: true }, { codec: 'AAC' }),
    ).toBe('iTunes 購買');
    expect(purchaseBadgeLabel({ isItunesPurchase: true }, { codec: 'ALAC' })).toBeNull();
  });

  it('master mark in spec capsule left + info page large; ownr atom read by type only', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('AppleDigitalMasterMark v-if="currentIsMaster"');
    expect(np).toContain('data-np-spec-pill');
    const info = read('src/components/SongActionSheet.vue');
    expect(info).toContain('data-song-master-info');
    expect(info).toContain('AppleDigitalMasterMark size="lg"');
    expect(info).not.toContain('購買人：');
    expect(read('android/app/src/main/java/com/xhd2005/puretone/plugins/LocalAudioTagParser.kt')).toContain('"ownr"');
    expect(fs.existsSync(path.resolve(__dirname, '..', 'src/assets/apple-digital-master.jpg'))).toBe(true);
  });

  it('layout: blur below cover, lyrics up, top buttons up; version 1.0.36/37', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('1.0.36 版面三項');
    expect(np).toContain('[data-np-fluid-bg]');
    expect(np).toContain('.np-content:not(.is-immersive) .np-cover-lyrics');
    expect(np).toContain('margin-top: -6px');
    // 歌詞鋪滿標題與控制區之間：預留收窄、遠行可讀
    expect(np).toContain('padding-top: calc(var(--safe-top, 0px) + 92px)');
    expect(np).toContain('padding-bottom: calc(var(--safe-bottom, 0px) + 164px)');
    expect(getTargetLineAlpha(2, 0, false)).toBeGreaterThanOrEqual(0.4);
    expect(getTargetLineAlpha(5, 0, false)).toBeGreaterThanOrEqual(0.2);
    expect(JSON.parse(read('package.json')).version).toBe('1.0.45');
    expect(read('android/app/build.gradle')).toContain('versionCode 46');
    expect(read('android/app/build.gradle')).toContain('versionName "1.0.45"');
  });
});
