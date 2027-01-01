import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(p, 'utf8');
const kt = () =>
  read('android/app/src/main/java/com/xhd2005/puretone/plugins/MotionCoverPlugin.kt');

describe('1.0.46 方案 C 原生漸層獨立全屏層', () => {
  it('版號 1.0.46 / versionCode 47 全來源同步', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.0.46');
    const g = read('android/app/build.gradle');
    expect(g).toContain('versionName "1.0.46"');
    expect(g).toContain('versionCode 47');
    expect(read('.github/workflows/zh-tw-build.yml')).toContain('ARM64-v1.0.46');
    expect(read('src/services/update/updateService.ts')).toContain("'1.0.46'");
  });

  it('漸層是獨立全屏 View，不畫在影片容器背景', () => {
    const s = kt();
    expect(s).toContain('private var backdropGradientView: View? = null');
    expect(s).toContain('ensureBackdropGradientView');
    expect(s).toContain('ViewGroup.LayoutParams.MATCH_PARENT');
    expect(s).toContain('gradientView.background = drawable');
    expect(s).toContain('overlay?.background = null');
    expect(s).not.toContain('overlayView.background = GradientDrawable');
  });

  it('z 序漸層 0、影片 1、都在 WebView 之下；非 backdrop 隱藏不殘留', () => {
    const s = kt();
    expect(s).toContain('decor.addView(gradientView, 0, backdropGradientLayoutParams())');
    expect(s).toContain('decor.addView(overlayView, 1, overlayView.layoutParams)');
    expect(s).toContain('ensureBackdropZOrder');
    expect(s).toContain('gradientView.visibility = View.INVISIBLE');
    expect(s).toContain('backdropMode && desiredVisible');
  });

  it('影片 overlay 維持封面框矩形，不再全屏容器', () => {
    const s = kt();
    expect(s).toContain('val containerLeftPx = frameLeftPx');
    expect(s).not.toContain('if (decor.width > 0) widthPx = decor.width');
    expect(s).not.toContain('if (decor.height > 0) heightPx = decor.height');
  });

  it('1.0.45 羽化離屏層移除，backdrop 不擦 TextureView', () => {
    const s = kt();
    expect(s).not.toContain('featherFramePx');
    expect(s).not.toContain('featherBottomPx');
    expect(s).not.toContain('featherSidePx');
  });

  it('漸層停點與 WebView backgroundCss 對齊（0/42/72/100）', () => {
    const s = kt();
    expect(s).toContain('floatArrayOf(0f, 0.42f, 0.72f, 1f)');
    const np = read('src/components/NowPlayingSheet.vue');
    expect(np).toContain(
      ':backdrop-colors="[npFusion.base, npFusion.mid, npFusion.deep, npFusion.deep]"',
    );
    // scrim 以框底為錨保留（框緣融合）
    expect(np).toContain('coverScrimCssForFrame');
  });

  it('釋放時移除漸層層，診斷可見全屏層狀態', () => {
    const s = kt();
    expect(s).toContain('backdropGradientView = null');
    expect(s).toContain('backdropGradientVisible');
    expect(s).toContain('backdropGradientWidth');
  });
});
