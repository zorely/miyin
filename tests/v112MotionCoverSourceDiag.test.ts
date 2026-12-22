import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  animatedArtworkCacheKey,
  animatedArtworkFileName,
  animatedArtworkLookupForms,
  motionCoverSourceForSong,
} from '@/services/animatedArtwork/animatedArtwork';

const read = (path: string) => readFileSync(path, 'utf8');

describe('動態封面來源：快取對應名稱形式', () => {
  it('查詢形式涵蓋標籤、英文名與 iTunes 補齊名，去重保序', () => {
    const forms = animatedArtworkLookupForms(
      { artist: '林家謙', album: 'MAJOR IN MINOR', artistEnglishName: '' },
      { artist: 'Terence Lam', album: 'Major in Minor', artistEnglishName: 'Terence Lam' },
    );
    expect(forms.artists).toEqual(['林家謙', 'Terence Lam']);
    expect(forms.albums).toEqual(['MAJOR IN MINOR', 'Major in Minor']);
  });

  it('以補齊英文名存的快取檔，播放標籤是中文名也認來源', () => {
    // 抓取當下用 iTunes 補齊名存檔；播放歌曲物件只有中文標籤，
    // 英文名在覆寫紀錄裡——來源判定必須把覆寫形式算進來。
    const squareName = animatedArtworkFileName(
      animatedArtworkCacheKey('Terence Lam', 'Major in Minor'),
      'square',
    );
    const tallName = animatedArtworkFileName(
      animatedArtworkCacheKey('林家謙', 'MAJOR IN MINOR'),
      'tall',
    );
    const files = [
      { fileName: squareName, path: `/data/animated-artwork/${squareName}`, bytes: 10 },
      { fileName: tallName, path: `/data/animated-artwork/${tallName}`, bytes: 10 },
    ];
    // 無覆寫形式時對不上（舊行為：診斷來源無、未找到影片）
    const withoutOverride = motionCoverSourceForSong(
      { artist: '林家謙', album: 'MAJOR IN MINOR', motionCover: '' },
      true,
      files,
    );
    expect(withoutOverride.pair.square).toBe('');
    expect(withoutOverride.pair.tall).toContain(tallName);

    const source = read('src/services/animatedArtwork/animatedArtwork.ts');
    expect(source).toContain('animatedArtworkLookupForms');
    expect(source).toContain('getItunesMetaOverride');
    expect(source).toContain('ensureItunesMetaLoaded');
  });

  it('無任何對應形式仍只靜態，不亂認任意快取檔', () => {
    const source = motionCoverSourceForSong(
      { artist: 'Adele', album: 'Hello', motionCover: '' },
      true,
      [{ fileName: 'aa-0000000000000000-square.mp4', path: '/x/aa.mp4', bytes: 10 }],
    );
    expect(source.kind).toBe('none');
  });
});

describe('診斷面板：抓取觸發與不重疊', () => {
  it('診斷面板有抓動態封面入口，條件與歌曲選單一致、抓完重新偵測', () => {
    const diag = read('src/components/MotionCoverDiagnostics.vue');
    expect(diag).toContain('data-motion-cover-diag-fetch');
    expect(diag).toContain('useAnimatedArtworkFetch');
    expect(diag).toContain('settings.animatedArtworkEnabled');
    expect(diag).toContain('isLocalSong(s)');
    expect(diag).toContain('await fetchAnimatedArtworkFor(s.artist, s.album)');
    // 長字串列不擠壓標籤
    expect(diag).toContain('grid-cols-[auto_minmax(0,1fr)]');
  });

  it('診斷 sheet 抬到控制區之上，頂列 sticky 實底不與標題重疊', () => {
    const np = read('src/components/NowPlayingSheet.vue');
    // sheet 在 stage host 內、控制區 z-index 25 在外：開啟時抬層
    expect(np).toContain('.np-stage-host:has(.np-motion-diag-sheet)');
    expect(np).toContain('z-index: 40');
    // 靜態來源＋關閉同一頂列，整條實底 sticky
    expect(np).toContain('np-motion-diag-head');
    const headCss = np.slice(np.indexOf('.np-motion-diag-head {'));
    expect(headCss).toContain('position: sticky');
    expect(headCss).toContain('background: var(--bg-card');
    // 關閉按鈕不再單獨 sticky 浮在標題／重新偵測上
    const closeCss = np.slice(np.indexOf('.np-motion-diag-close {'));
    expect(closeCss.slice(0, 200)).not.toContain('position: sticky');
  });
});
