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
  it('versionName 1.0.10 / versionCode 13', () => {
    expect(pkg.version).toBe('1.0.21');
    expect(gradle).toContain('versionCode 22');
    expect(gradle).toContain('versionName "1.0.21"');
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

describe('1.0.9 橫屏右上按鈕列自動隱藏', () => {
  const ls = readFileSync('src/components/LandscapeStudioStage.vue', 'utf8');
  it('計時器不被 active/queue/offset 守衛擋住', () => {
    const fn = ls.slice(ls.indexOf('function scheduleHudAutoHide'), ls.indexOf('function revealHud'));
    expect(fn).toContain('2500');
    expect(fn).not.toContain('!props.active');
    // 1.0.13：選單/待播清單開著時延後隱藏（不擋計時器排程本身）
    expect(fn).toContain("lsMenuOpen.value || rightPane.value === 'queue'");
    expect(fn).toContain('hudVisible.value = false');
  });
  it('播放狀態切換不再重置隱藏計時', () => {
    expect(ls).not.toContain('[props.active, player.isPlaying]');
  });
});

describe('1.0.9 橫屏 Duo：左封面鋪滿、右純歌詞、底部浮條', () => {
  const ls = readFileSync('src/components/LandscapeStudioStage.vue', 'utf8');
  const tail = ls.slice(ls.indexOf('1.0.9 橫屏 Duo 全改'));
  it('左半封面鋪滿全高漸層融右', () => {
    expect(tail).toContain('grid-template-columns: 50% 50%');
    expect(tail).toContain('object-fit: cover');
    expect(tail).toContain('linear-gradient(90deg, transparent 58%');
  });
  it('控制全部移到底部浮條', () => {
    expect(tail).toContain('.ls-compact-deck');
    expect(tail).toContain('position: absolute');
    expect(tail).toContain('backdrop-filter: blur(22px)');
    expect(tail).toContain('grid-column: 3');
  });
  it('右欄底部留浮條高度，歌詞不被壓', () => {
    expect(tail).toContain('124px');
  });
});

describe('1.0.9 方形封面置中', () => {
  it('左右 padding 對稱且量測框 margin auto 置中', () => {
    const tail = np.slice(np.indexOf('1.0.9 方形封面置中'));
    expect(tail).toContain('padding-left: 28px');
    expect(tail).toContain('padding-right: 28px');
    expect(tail).toContain('margin-left: auto');
    expect(tail).toContain('justify-content: center');
  });
});
