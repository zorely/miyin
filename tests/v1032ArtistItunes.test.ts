import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatItunesPrice,
  isExplicitItunes,
  parseItunesResponse,
  pickItunesArtist,
  splitArtistWorks,
  type ItunesAlbum,
} from '@/services/itunes/itunesClient';
import {
  DEFAULT_ITUNES_DISPLAY,
  ITUNES_DISPLAY_KEYS,
  sanitizeItunesDisplay,
} from '@/services/itunes/itunesDisplayPrefs';
import { buildItunesMetaPatch } from '@/services/itunes/itunesMeta';
import type { Song } from '@/types/music';

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

// fixture：仿 iTunes Search / Lookup 公開回應全欄位（不打真 API）
const FULL = {
  results: [
    {
      wrapperType: 'track', kind: 'song', trackId: 11, trackName: '罪過',
      trackCensoredName: '罪過', artistId: 22, artistName: '陳慧琳',
      collectionId: 33, collectionName: '罪過 - Single',
      collectionCensoredName: '罪過 - Single',
      artistViewUrl: 'https://music.apple.com/tw/artist/22',
      collectionViewUrl: 'https://music.apple.com/tw/album/33',
      trackViewUrl: 'https://music.apple.com/tw/song/11',
      previewUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a',
      artworkUrl30: 'https://is1-ssl.mzstatic.com/a/30x30bb.jpg',
      artworkUrl60: 'https://is1-ssl.mzstatic.com/a/60x60bb.jpg',
      artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg',
      collectionPrice: 60, trackPrice: 60, currency: 'TWD', country: 'TWN',
      releaseDate: '2026-12-21T08:00:00Z', primaryGenreName: 'Cantopop',
      genreIds: [1232], trackExplicitness: 'explicit',
      collectionExplicitness: 'explicit', discCount: 1, discNumber: 1,
      trackCount: 1, trackNumber: 1, trackTimeMillis: 210000,
      isStreamable: true,
    },
    {
      wrapperType: 'collection', collectionType: 'Album', collectionId: 33,
      collectionName: '罪過 - Single', collectionCensoredName: '罪過 - Single',
      artistId: 22, artistName: '陳慧琳',
      collectionArtistId: 22, collectionArtistName: '陳慧琳',
      artistViewUrl: 'https://music.apple.com/tw/artist/22',
      collectionViewUrl: 'https://music.apple.com/tw/album/33',
      artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg',
      collectionPrice: 60, currency: 'TWD', country: 'TWN',
      releaseDate: '2026-12-21T08:00:00Z', primaryGenreName: 'Cantopop',
      genreIds: [1232], copyright: '℗ 2026 Example', trackCount: 1,
      collectionExplicitness: 'explicit', contentAdvisoryRating: 'Explicit',
    },
    {
      wrapperType: 'artist', artistType: 'Artist', artistId: 22,
      artistName: '陳慧琳', artistLinkUrl: 'https://music.apple.com/tw/artist/22',
      amgArtistId: 999, primaryGenreName: 'Cantopop', primaryGenreId: 1232,
    },
  ],
};

describe('1.0.32 iTunes 全欄位解析', () => {
  it('track / collection / artist 公開欄位全部保存，previewUrl 丟棄', () => {
    const res = parseItunesResponse(FULL, 'TW');
    const song = res.songs[0];
    expect(song.trackCensoredName).toBe('罪過');
    expect(song.collectionPrice).toBe(60);
    expect(song.trackPrice).toBe(60);
    expect(song.currency).toBe('TWD');
    expect(song.storeCountry).toBe('TWN');
    expect(song.trackExplicitness).toBe('explicit');
    expect(song.isStreamable).toBe(true);
    expect(song.trackTimeMillis).toBe(210000);
    expect(song.artworkUrlHiRes).toContain('1000x1000bb');
    expect(JSON.stringify(res)).not.toContain('preview');
    const album = res.albums[0];
    expect(album.copyright).toBe('℗ 2026 Example');
    expect(album.contentAdvisoryRating).toBe('Explicit');
    expect(album.collectionArtistName).toBe('陳慧琳');
    const artist = res.artists[0];
    expect(artist.artistLinkUrl).toContain('/artist/22');
    expect(artist.primaryGenreId).toBe(1232);
    expect(artist.amgArtistId).toBe(999);
  });

  it('未知公開欄位進 extra 保存', () => {
    const res = parseItunesResponse(
      { results: [{ ...FULL.results[0], someFutureField: 'x' }] },
      'TW',
    );
    expect(res.songs[0].extra?.someFutureField).toBe('x');
  });

  it('補齊 patch 保存價格 / 國家 / explicit / 連結', () => {
    const track = parseItunesResponse(FULL, 'TW').songs[0];
    const patch = buildItunesMetaPatch({ title: '罪過', artist: '陳慧琳' } as Song, track);
    expect(patch.price).toBe(60);
    expect(patch.currency).toBe('TWD');
    expect(patch.storeCountry).toBe('TWN');
    expect(patch.explicit).toBe(true);
    expect(patch.collectionViewUrl).toContain('/album/33');
  });
});

describe('1.0.32 歌手頁彙總分類', () => {
  const mk = (id: number, date: string, count?: number): ItunesAlbum => ({
    collectionId: id, collectionName: `A${id}`, artistId: 22, artistName: '陳慧琳',
    artworkUrl: '', artworkUrlHiRes: '', releaseDate: date, genre: '',
    trackCount: count, country: 'TW',
  });
  it('最新發行獨立，專輯與單曲/EP 分流', () => {
    const { latest, albums, moreWorks } = splitArtistWorks([
      mk(1, '1998-01-01', 12), mk(2, '2026-12-21', 1),
      mk(3, '2020-01-01', 10), mk(4, '2019-01-01', 2),
    ]);
    expect(latest?.collectionId).toBe(2);
    expect(albums.map((a) => a.collectionId)).toEqual([3, 1]);
    expect(moreWorks.map((a) => a.collectionId)).toEqual([4]);
  });
  it('挑歌手以正規化完全相同優先', () => {
    const artists = parseItunesResponse(FULL, 'TW').artists;
    expect(pickItunesArtist(artists, '陳慧琳')?.artistId).toBe(22);
    expect(pickItunesArtist([], '陳慧琳')).toBeNull();
  });
  it('價格與 explicit 判讀，缺值不編造', () => {
    expect(formatItunesPrice(60, 'TWD')).toBe('TWD 60');
    expect(formatItunesPrice(undefined, 'TWD')).toBe('');
    expect(isExplicitItunes({ trackExplicitness: 'explicit' })).toBe(true);
    expect(isExplicitItunes({})).toBe(false);
  });
});

describe('1.0.32 iTunes 資訊顯示勾選', () => {
  it('預設全開，sanitize 補缺並丟未知鍵', () => {
    expect(ITUNES_DISPLAY_KEYS).toHaveLength(15);
    expect(Object.values(DEFAULT_ITUNES_DISPLAY).every(Boolean)).toBe(true);
    const prefs = sanitizeItunesDisplay({ genre: false, bogus: false, price: 'x' });
    expect(prefs.genre).toBe(false);
    expect(prefs.price).toBe(true);
    expect(prefs.artistPhoto).toBe(true);
    expect('bogus' in prefs).toBe(false);
  });
  it('設定頁逐項開關、歌手頁與專輯頁依勾選顯示', () => {
    const settingsUi = read('src/components/ItunesSettingsSection.vue');
    expect(settingsUi).toContain('data-itunes-display-prefs');
    expect(settingsUi).toContain('settings.itunesDisplay[key]');
    const artist = read('src/views/ArtistDetailView.vue');
    for (const marker of [
      'data-artist-hero', 'data-artist-photo', 'data-artist-latest',
      'data-artist-hot-songs', 'data-artist-albums', 'data-artist-more-works',
      'show.latestSingle', 'show.hotSongs', 'show.moreWorks', 'pb-48',
    ]) expect(artist, marker).toContain(marker);
    const album = read('src/views/AlbumDetailView.vue');
    expect(album).toContain('showItunes.copyright');
    expect(album).toContain('showItunes.price');
    expect(album).toContain('data-album-itunes-copyright');
    const store = read('src/stores/settings.ts');
    expect(store).toContain('itunesDisplay: sanitizeItunesDisplay(itunesDisplay.value)');
  });
  it('版本 1.0.32 / versionCode 35', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.35');
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('versionCode 36');
    expect(gradle).toContain('versionName "1.0.35"');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.35');
  });
});

describe('1.0.32 上次閃退紀錄與閃退防護', () => {
  it('原生未捕獲例外存檔 + 設定頁入口 + JS error 記錄', () => {
    const crash = read('android/app/src/main/java/com/xhd2005/puretone/CrashLog.kt');
    expect(crash).toContain('setDefaultUncaughtExceptionHandler');
    expect(crash).toContain('last-crash.txt');
    expect(read('android/app/src/main/java/com/xhd2005/puretone/MainActivity.kt'))
      .toContain('CrashLog.install(this)');
    const plugin = read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt');
    expect(plugin).toContain('fun getLastCrashLog');
    expect(plugin).toContain('fun recordJsError');
    const js = read('src/services/crashLog.ts');
    expect(js).toContain('unhandledrejection');
    expect(js).toContain('melune.lastJsCrash');
    expect(read('src/main.ts')).toContain('installJsCrashLog()');
    expect(read('src/components/SettingsTabPanel.vue')).toContain('CrashLogSettingsSection');
    expect(read('src/components/CrashLogSettingsSection.vue')).toContain('data-settings-crash-log');
  });
  it('360RA renderer 僅原生庫可用時加入、建立失敗降級', () => {
    const svc = read('android/app/src/main/java/com/xhd2005/puretone/player/EchoPlaybackService.kt');
    expect(svc).toContain('DecoderAdaptation.mpeghAvailable()');
    expect(svc).toContain('CrashLog.install(this)');
  });
});
