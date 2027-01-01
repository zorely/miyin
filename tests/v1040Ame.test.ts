import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Song } from '@/types/music';
import {
  albumQualityBadges,
  artworkEntryState,
  buildAlbumInfoRows,
  catalogTiersOf,
  checkTrackQuality,
  classifyRegionAvailability,
  detectStorefront,
  fetchAlbumCatalogInfo,
  fetchRegionAvailability,
  hiResArtworkUrl,
  normalizeUpc,
  planRegionPlayback,
  trackQualityBadges,
  trackQualitySummary,
} from '@/services/ame/ameInfo';

const read = (path: string) => readFileSync(path, 'utf8');

function song(patch: Partial<Song> = {}): Song {
  return {
    id: '1',
    hash: '',
    title: '示範曲',
    artist: '示範歌手',
    album: '示範專輯',
    duration: 200,
    coverUrl: '',
    ...patch,
  } as Song;
}
const local = (patch: Partial<Song> = {}) =>
  song({ localFilePath: '/storage/emulated/0/Music/a.m4a', ...patch });
const HASH = 'a'.repeat(32);

/**
 * 1.0.40 Ame 功能原創實現：徽章列、逐首音質、專輯資訊表、
 * 地區上架、storefront 偵測與地區匹配、高解析封面入口。
 */
describe('1.0.40 音質徽章列（依證據）', () => {
  it('Atmos 證據 → Spatial Audio + Dolby Atmos', () => {
    const badges = trackQualityBadges(local({ codec: 'E-AC-3', isDolbyAtmos: true }));
    expect(badges.map((b) => b.label)).toEqual(['Spatial Audio', 'Dolby Atmos']);
  });

  it('360RA 與 Atmos 互斥：360RA 證據在，殘留 Atmos 旗標不標 Atmos', () => {
    const badges = trackQualityBadges(
      local({ codec: '360RA', is360Ra: true, isDolbyAtmos: true }),
    );
    expect(badges.map((b) => b.kind)).toEqual(['ra360']);
  });

  it('Hi-Res Lossless / Lossless / AAC 依實際規格，無證據不顯示', () => {
    expect(
      trackQualityBadges(local({ codec: 'ALAC', bitDepth: 24 })).map((b) => b.label),
    ).toEqual(['Hi-Res Lossless']);
    expect(
      trackQualityBadges(local({ codec: 'FLAC', bitDepth: 16 })).map((b) => b.label),
    ).toEqual(['Lossless']);
    expect(trackQualityBadges(local({ codec: 'AAC' })).map((b) => b.label)).toEqual(['AAC']);
    expect(trackQualityBadges(song())).toEqual([]);
    // 線上目錄曲目無規格證據：不因 hash 假裝無損
    expect(trackQualityBadges(song({ hash: HASH, hashFlac: HASH }))).toEqual([]);
  });

  it('母帶只認 [M]：已購 AAC 不標 Apple Digital Master', () => {
    expect(
      trackQualityBadges(local({ codec: 'AAC', isItunesPurchase: true })).map((b) => b.kind),
    ).toEqual(['aac']);
    expect(
      trackQualityBadges(
        local({ codec: 'ALAC', bitDepth: 24, title: '示範曲 [M]' }),
      ).map((b) => b.label),
    ).toEqual(['Hi-Res Lossless', 'Apple Digital Master']);
  });

  it('專輯徽章多數判定：少數展示曲不代表整張', () => {
    const mixed = [
      local({ codec: 'ALAC', bitDepth: 24 }),
      local({ codec: 'AAC' }),
      local({ codec: 'AAC' }),
    ];
    expect(albumQualityBadges(mixed).map((b) => b.kind)).toEqual(['aac']);
    const hires = [
      local({ codec: 'ALAC', bitDepth: 24 }),
      local({ codec: 'ALAC', bitDepth: 24 }),
      local({ codec: 'AAC' }),
    ];
    expect(albumQualityBadges(hires).map((b) => b.kind)).toEqual(['hires-lossless']);
    expect(albumQualityBadges([song({ hash: HASH }), song({ hash: HASH })])).toEqual([]);
  });
});

describe('1.0.40 逐首音質檢查（有什麼顯示什麼）', () => {
  it('本地顯示實際規格，線上顯示目錄最高檔位', () => {
    expect(
      trackQualitySummary(local({ codec: 'ALAC', bitDepth: 24, sampleRate: 96000 })).label,
    ).toContain('ALAC 24 Bit 96 kHz');
    const online = trackQualitySummary(song({ hash: HASH, hash320: HASH, hashFlac: HASH }));
    expect(online.highestTier).toBe('flac');
    expect(online.label).toContain('無損 FLAC');
    expect(catalogTiersOf(song({ hash: HASH, hashHigh: HASH }))).toEqual(['128', 'high']);
  });

  it('無證據明說未知，灰歌明說無可用資源', () => {
    expect(trackQualitySummary(local()).state).toBe('unknown');
    expect(trackQualitySummary(song({ isGray: true })).state).toBe('unavailable');
    expect(trackQualitySummary(song()).state).toBe('unknown');
  });

  it('主動檢查：目錄檔位、失敗明說、本地零聯網', async () => {
    const fetchEnriched = vi.fn(async () => ({
      qualities: [
        { quality: '128', label: '128K', bitrate: 128, sizeText: '', extname: 'MP3', needVip: false, obtainable: true },
        { quality: 'high', label: 'Hi-Res', bitrate: 3000, sizeText: '', extname: 'FLAC', needVip: true, obtainable: true },
      ],
    }));
    const checked = await checkTrackQuality(song({ hash: HASH }), { fetchEnriched });
    expect(checked.highestTier).toBe('high');
    expect(checked.detail).toContain('需會員');

    const failed = await checkTrackQuality(song({ hash: HASH }), {
      fetchEnriched: async () => {
        throw new Error('net');
      },
    });
    expect(failed.state).toBe('failed');
    expect(failed.highestTier).toBeNull();

    const empty = await checkTrackQuality(song({ hash: HASH }), {
      fetchEnriched: async () => ({ qualities: [] }),
    });
    expect(empty.state).toBe('unknown');

    const localFetch = vi.fn(async () => ({ qualities: [] }));
    const localChecked = await checkTrackQuality(
      local({ codec: 'FLAC', bitDepth: 16 }),
      { fetchEnriched: localFetch },
    );
    expect(localFetch).not.toHaveBeenCalled();
    expect(localChecked.label).toContain('FLAC');
  });
});

describe('1.0.40 專輯資訊表', () => {
  it('本地標籤優先，缺的公開資料補，補不到留空，無購買欄位', () => {
    const rows = buildAlbumInfoRows({
      songs: [
        local({
          isrc: 'twxxx2400001',
          upc: '0123456789012',
          recordLabel: '示範唱片',
          composer: '示範作曲',
        }),
      ],
      itunesAlbum: {
        collectionId: 1,
        collectionName: '示範專輯',
        artistId: 1,
        artistName: '示範歌手',
        artworkUrl: '',
        artworkUrlHiRes: '',
        releaseDate: '2024-01-01',
        genre: '流行',
        copyright: '℗ 2024 其他公司',
        country: 'TW',
      },
    });
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.isrc.value).toBe('TWXXX2400001');
    expect(byKey.isrc.source).toBe('本地標籤');
    expect(byKey.upc.value).toBe('0123456789012');
    expect(byKey.label.value).toBe('示範唱片');
    expect(byKey.composer.value).toBe('示範作曲');
    expect(byKey.genre.value).toBe('流行');
    expect(byKey.lyricist.value).toBe('');
    expect(rows.map((r) => r.label).join()).not.toContain('購買');
  });

  it('逐首 ISRC 不同明說；UPC 格式不符留空不猜', () => {
    const rows = buildAlbumInfoRows({
      songs: [local({ isrc: 'TWXXX2400001' }), local({ isrc: 'TWXXX2400002' })],
      catalog: { upc: '123', recordLabel: '目錄廠牌', source: 'deezer' },
    });
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.isrc.value).toContain('逐首不同');
    expect(byKey.upc.value).toBe('');
    expect(byKey.label.value).toBe('目錄廠牌');
    expect(normalizeUpc('0 123456 789012')).toBe('0123456789012');
    expect(normalizeUpc('abc')).toBe('');
  });

  it('目錄查詢嚴格配對：Deezer 命中取 UPC，配對不上不亂填', async () => {
    const fetchJson = vi.fn(async (url: string) => {
      if (url.includes('search/album')) {
        return {
          data: [
            { id: 9, title: '別的專輯', artist: { name: '示範歌手' } },
            { id: 7, title: '示範專輯', artist: { name: '示範歌手' } },
          ],
        };
      }
      if (url.includes('/album/7')) {
        return { upc: '0123456789012', label: '示範唱片', release_date: '2024-01-01' };
      }
      return {};
    });
    const info = await fetchAlbumCatalogInfo('示範專輯', '示範歌手', fetchJson);
    expect(info?.upc).toBe('0123456789012');
    expect(info?.source).toBe('deezer');

    const noMatch = await fetchAlbumCatalogInfo('示範專輯', '示範歌手', async () => ({
      data: [{ id: 1, title: '完全不同', artist: { name: '別人' } }],
      releases: [],
    }));
    expect(noMatch).toBeNull();
  });
});

describe('1.0.40 地區上架與 storefront', () => {
  it('storefront 偵測：設定 > 語系 > 時區，訊號不足未知', () => {
    expect(detectStorefront({ settingCountry: 'JP', locales: ['zh-TW'] }).code).toBe('JP');
    expect(detectStorefront({ locales: ['zh-HK'] }).code).toBe('HK');
    expect(detectStorefront({ locales: ['ja'] }).code).toBe('JP');
    expect(detectStorefront({ locales: ['en'], timeZone: 'Asia/Taipei' }).code).toBe('TW');
    expect(detectStorefront({ locales: ['en'], timeZone: 'America/New_York' }).code).toBe('US');
    expect(detectStorefront({ locales: ['fr-FR'], timeZone: 'Europe/Paris' }).code).toBeNull();
    expect(detectStorefront({}).source).toBe('未知');
  });

  it('地區判定：完整／缺歌／未上架／未知分得清', () => {
    expect(
      classifyRegionAvailability({ code: 'TW', mode: 'lookup', found: true, trackCount: 10, expectedTrackCount: 10 }).state,
    ).toBe('available');
    expect(
      classifyRegionAvailability({ code: 'HK', mode: 'lookup', found: true, trackCount: 8, expectedTrackCount: 10 }).state,
    ).toBe('partial');
    expect(
      classifyRegionAvailability({ code: 'JP', mode: 'lookup', found: false }).state,
    ).toBe('unavailable');
    expect(
      classifyRegionAvailability({ code: 'US', mode: 'search', found: false }).state,
    ).toBe('unknown');
    expect(
      classifyRegionAvailability({ code: 'US', mode: 'lookup', found: false, error: true }).state,
    ).toBe('unknown');
  });

  it('逐地區查詢以 id lookup 為強證據，失敗地區未知', async () => {
    const fetchJson = vi.fn(async (url: string) => {
      if (url.includes('country=TW')) {
        return {
          results: [
            { wrapperType: 'collection', trackCount: 2 },
            { wrapperType: 'track' },
            { wrapperType: 'track' },
          ],
        };
      }
      if (url.includes('country=JP')) throw new Error('net');
      return { results: [] };
    });
    const list = await fetchRegionAvailability(
      { collectionId: 123, expectedTrackCount: 2, regions: ['TW', 'HK', 'JP'] },
      fetchJson,
    );
    expect(list.map((r) => r.state)).toEqual(['available', 'unavailable', 'unknown']);
  });

  it('地區匹配播放：本地直播、未上架明說依可用音源、無資源不播', () => {
    const availability = [
      classifyRegionAvailability({ code: 'TW', mode: 'lookup', found: false }),
      classifyRegionAvailability({ code: 'JP', mode: 'lookup', found: true, trackCount: 10 }),
    ];
    const localPlan = planRegionPlayback({
      storefront: 'TW',
      availability,
      hasLocalResource: true,
      hasOnlineResource: false,
    });
    expect(localPlan.action).toBe('local');
    expect(localPlan.playable).toBe(true);

    const mismatch = planRegionPlayback({
      storefront: 'TW',
      availability,
      hasLocalResource: false,
      hasOnlineResource: true,
    });
    expect(mismatch.action).toBe('region-mismatch');
    expect(mismatch.playable).toBe(true);
    expect(mismatch.suggestedRegion).toBe('JP');
    expect(mismatch.message).toContain('未上架');

    const none = planRegionPlayback({
      storefront: 'TW',
      availability,
      hasLocalResource: false,
      hasOnlineResource: false,
    });
    expect(none.playable).toBe(false);

    const unknown = planRegionPlayback({
      storefront: null,
      availability: [],
      hasLocalResource: false,
      hasOnlineResource: true,
    });
    expect(unknown.action).toBe('unknown');
    expect(unknown.message).toContain('未知');
  });
});

describe('1.0.40 高解析封面入口', () => {
  it('artwork 升解析，無連結明說查不到', () => {
    expect(
      hiResArtworkUrl('https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg'),
    ).toContain('3000x3000bb.jpg');
    expect(artworkEntryState('').available).toBe(false);
    expect(artworkEntryState('').message).toContain('尚無');
  });
});

describe('1.0.40 介面整合與版本', () => {
  it('專輯頁徽章列＋面板，播放清單徽章列＋面板，逐首列音質標籤', () => {
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain('QualityBadgeRow');
    expect(album).toContain('AmeInfoPanel');
    expect(album).toContain('show-quality');
    expect(album).toContain('@region-play="playAll"');
    const playlist = read('src/views/PlaylistDetailView.vue');
    expect(playlist).toContain('QualityBadgeRow');
    expect(playlist).toContain('AmeInfoPanel');
    expect(playlist).toContain('show-quality');
    const panel = read('src/components/AmeInfoPanel.vue');
    for (const marker of [
      'data-ame-track-quality',
      'data-ame-album-info',
      'data-ame-region',
      'data-ame-storefront',
      'data-ame-search-cover',
      'data-ame-region-play',
    ]) {
      expect(panel).toContain(marker);
    }
    // 面板不顯示購買人／購買日期
    expect(panel).not.toContain('購買人');
    expect(panel).not.toContain('購買日期');
  });

  it('version 1.0.40 / versionCode 47 everywhere', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.46');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionName "1.0.46"');
    expect(gradle).toContain('versionCode 47');
    expect(gradle).toContain('applicationId "com.meinmusic"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.46');
    expect(read('src/services/update/updateService.ts')).toContain("'1.0.46'");
  });
});

import { COVER_SCRIM_STOPS, coverFusionColors } from '@/utils/coverFusion';

describe('1.0.40 封面主色全屏融合（專輯／播放同底色）', () => {
  it('同一主色推導同一組 base/deep，底部壓深不壓黑', () => {
    const a = coverFusionColors('#7a4a8c');
    const b = coverFusionColors('#7a4a8c');
    expect(a).toEqual(b);
    expect(a.base).toBe('#7a4a8c');
    expect(a.deep).not.toBe(a.base);
    expect(a.backgroundCss).toContain(a.base);
    expect(a.backgroundCss).toContain(a.deep);
    // deep 明度下限 0.16：不壓成黑
    expect(a.deep).not.toBe('#000000');
    expect(coverFusionColors('').base).toBe('#28469e');
    expect(coverFusionColors('not-a-color').deep).toBe(coverFusionColors('#28469e').deep);
  });

  it('scrim 停點單調遞增、底部全 deep 覆蓋', () => {
    const alphas = COVER_SCRIM_STOPS.map(([, alpha]) => alpha);
    expect(alphas[0]).toBe(0);
    expect(alphas[alphas.length - 1]).toBe(1);
    for (let i = 1; i < alphas.length; i += 1) {
      expect(alphas[i]).toBeGreaterThanOrEqual(alphas[i - 1]); // 1.0.46 頂部雙 0 停點
    }
    const fusion = coverFusionColors('#3456be');
    expect(fusion.scrimCss).toContain(`rgba(${fusion.deepRgb}, 1) 100%`);
    expect(fusion.frameFadeCss).toContain(`rgba(${fusion.deepRgb}, 1) 100%`);
  });

  it('專輯／播放／原生 backdrop 共用同一推導，不再疊黑乘暗', () => {
    const theme = read('src/composables/useCoverTheme.ts');
    expect(theme).toContain('coverFusionColors');
    expect(theme).toContain('fusion.backgroundCss');
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain('albumFusionDeep');
    expect(album).toContain('var(--album-cover-deep');
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain('coverFusionColors(player.palette.dominant');
    expect(np).toContain("'--np-fusion-bg': npFusion.backgroundCss");
    expect(np).toContain(':backdrop-colors="[npFusion.base, npFusion.mid, npFusion.deep, npFusion.deep]"');
    expect(np).toContain('background: var(--np-fusion-bg');
    expect(np).toContain('background: var(--np-fusion-scrim)');
    // 轉場 scrim 全程在場
    expect(np).toContain('.np-overlay.is-seamless-transition .np-immersive-scrim');
    const native = read(
      'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt',
    );
    expect(native).not.toContain('* 0.55f');
  });
});
