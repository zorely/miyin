import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const np = readFileSync('src/components/NowPlayingSheet.vue', 'utf8');
const app = readFileSync('src/App.vue', 'utf8');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const gradle = readFileSync('android/app/build.gradle', 'utf8');

describe('1.0.9 方形歌詞不被封面壓住', () => {
  it('封面量測框同時受容器寬高限制', () => {
    const tail = np.slice(np.indexOf('1.0.9 方形歌詞'));
    expect(tail).toContain('container-type: size');
    expect(tail).toContain('width: min(100cqw, 100cqh, 520px)');
    expect(tail).toContain('height: min(100cqw, 100cqh, 520px)');
    expect(tail).toContain('max-height: 100%');
  });
  it('歌詞在封面層之上且不被壓縮', () => {
    const tail = np.slice(np.indexOf('1.0.9 方形歌詞'));
    expect(tail).toContain('.np-cover-lyrics');
    expect(tail).toContain('z-index: 8');
    expect(tail).toContain('flex: 0 0 auto');
  });
});

describe('1.0.9 離線橫幅不擋頂部按鈕', () => {
  it('橫幅下移到按鈕列下方', () => {
    expect(app).toContain('data-offline-banner');
    expect(app).toContain('top-[calc(var(--safe-top)+76px)]');
    expect(app).not.toContain('top-[calc(var(--safe-top)+8px)] left-1/2 -translate-x-1/2 z-[114]');
  });
});

describe('1.0.9 版號', () => {
  it('versionName 1.0.9 / versionCode 10', () => {
    expect(pkg.version).toBe('1.0.9');
    expect(gradle).toContain('versionCode 10');
    expect(gradle).toContain('versionName "1.0.9"');
  });
});

describe('1.0.9 動態封面單播放器不逾時', () => {
  const plugin = readFileSync(
    'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt',
    'utf8',
  );
  const core = readFileSync(
    'android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCover.kt',
    'utf8',
  );
  it('不再建立預載第二播放器、不互換', () => {
    expect(plugin).toContain('1.0.9 單播放器');
    expect(plugin).not.toContain('player = preloadPlayer');
    expect(plugin).not.toContain('createPlayer(act, isPreload = true)');
  });
  it('看門狗永不逾時判死，只週期重試', () => {
    expect(core).toContain('LOAD_TIMEOUT_MS = Long.MAX_VALUE');
    expect(core).not.toContain('elapsedMs >= LOAD_TIMEOUT_MS) return LoadAction.FAIL');
  });
  it('換源立即起播，BUFFERING 期間 playWhenReady 為 true', () => {
    expect(plugin).toContain('exo.playWhenReady = !lifecyclePaused');
  });
});
