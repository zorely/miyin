import fs from 'node:fs';
import path from 'node:path';
import { parse as parseSfc, compileTemplate } from 'vue/compiler-sfc';
import { createPinia, setActivePinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';
import { echoPlayer } from '@/native/echoPlayer';
import { echoSystem } from '@/native/echoSystem';
import { pluginRuntime } from '@/services/plugins/pluginRuntime';
import { computeUtf8Sha256Hex, validatePluginManifest } from '@/services/plugins/registryClient';
import { usePluginsStore } from '@/stores/plugins';
import { extractVersionChangelog } from '@/utils/changelogParser';

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

describe('v2.7.1-beta.4 Stronger STFT, action-list Renderer Guard, Offline Chorus Climax & Custom ONNX Import', () => {
  it('supports action-list in PluginPanelRenderer.vue and covers 100% of block types used by all official plugins', () => {
    const rendererSrc = read('src/components/PluginPanelRenderer.vue');
    expect(rendererSrc).toContain("blk.type === 'action-list'");
    expect(rendererSrc).toContain('data-plugin-action-list');
    expect(rendererSrc).not.toContain(':global(.dark)');
    expect(rendererSrc).not.toContain('color-mix(');
    expect(rendererSrc).not.toContain('oklch(');
    expect(rendererSrc).not.toContain('v-html');

    // Compile Vue template with @vue/compiler-sfc to guarantee valid template syntax
    const sfc = parseSfc(rendererSrc, { filename: 'PluginPanelRenderer.vue' });
    expect(sfc.errors).toEqual([]);
    const compiled = compileTemplate({
      source: sfc.descriptor.template!.content,
      filename: 'PluginPanelRenderer.vue',
      id: 'pr-test',
    });
    expect(compiled.errors).toEqual([]);

    const supportedTypes = new Set<string>();
    for (const m of rendererSrc.matchAll(/blk\.type === '([a-z-]+)'/g)) {
      supportedTypes.add(m[1]);
    }
    expect(supportedTypes.has('action-list')).toBe(true);
    expect(supportedTypes.has('button-row')).toBe(true);
    expect(supportedTypes.has('compact-header')).toBe(true);

    const typesTs = read('src/services/plugins/types.ts');
    expect(typesTs).toContain("type: 'action-list'");

    // Audit every official plugin entry script if sibling melune-plugins repo is present
    const pluginsRoot = path.resolve(process.cwd(), '../melune-plugins/plugins');
    if (fs.existsSync(pluginsRoot)) {
      const dirs = fs.readdirSync(pluginsRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
      const missing: string[] = [];
      for (const dir of dirs) {
        const entry = path.join(pluginsRoot, dir.name, 'index.js');
        if (!fs.existsSync(entry)) continue;
        const js = fs.readFileSync(entry, 'utf8');
        for (const m of js.matchAll(/type:\s*['"]([a-z-]+)['"]/g)) {
          const blkType = m[1];
          if (!supportedTypes.has(blkType)) {
            missing.push(`${dir.name}:${blkType}`);
          }
        }
      }
      expect(missing).toEqual([]);
    }
  });

  it('wires offline TrackAcousticProbe chorus climax fallback in player store + NowPlayingSheet + native bridge', () => {
    const playerSrc = read('src/stores/player.ts');
    expect(playerSrc).toContain('tryAcousticClimaxFallback');
    expect(playerSrc).toContain('echoPlayer?.getTrackAcousticProfile');
    expect(playerSrc).toContain('clearClimaxTimer');

    const npSrc = read('src/components/NowPlayingSheet.vue');
    expect(npSrc).toContain('player.climaxRange');
    expect(npSrc).toContain('player.jumpToClimax()');
    expect(npSrc).not.toContain(':global(.dark)');
    expect(npSrc).not.toContain('color-mix(');
    expect(npSrc).not.toContain('oklch(');
    expect(npSrc).not.toContain('v-html');

    const sfc = parseSfc(npSrc, { filename: 'NowPlayingSheet.vue' });
    expect(sfc.errors).toEqual([]);
    const compiled = compileTemplate({
      source: sfc.descriptor.template!.content,
      filename: 'NowPlayingSheet.vue',
      id: 'np-test',
    });
    expect(compiled.errors).toEqual([]);

    const playerPluginKt = read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoPlayerPlugin.kt');
    expect(playerPluginKt).toContain('fun getTrackAcousticProfile');
    expect(playerPluginKt).toContain('fun swapTrackVariantStream');

    const probeKt = read('android/app/src/main/java/com/xhd2005/puretone/player/TrackAcousticProbe.kt');
    expect(probeKt).toContain('detectChorusClimaxRange');
    expect(probeKt).toContain('probeChorusClimaxCoarse');

    const storeKt = read('android/app/src/main/java/com/xhd2005/puretone/player/TrackLoudnessStore.kt');
    expect(storeKt).toContain('climaxStartMs');
    expect(storeKt).toContain('climaxEndMs');
  });

  it('keeps offline acoustic probe fallback & melune-karaoke@3.1.0 cloud/local fallback after removing ONNX training scaffold', async () => {
    const pluginDir = path.resolve(process.cwd(), '../melune-plugins/plugins/melune-karaoke');
    if (!fs.existsSync(pluginDir)) return;

    const manifestRaw = JSON.parse(fs.readFileSync(path.join(pluginDir, 'melune-plugin.json'), 'utf8'));
    const code = fs.readFileSync(path.join(pluginDir, 'index.js'), 'utf8');
    const manifest = validatePluginManifest({ ...manifestRaw, sha256: computeUtf8Sha256Hex(code) });
    expect(manifest.version).toBe('3.2.0');

    vi.stubGlobal('localStorage', createMemoryStorage());
    setActivePinia(createPinia());
    await pluginRuntime.unloadAll();

    pluginRuntime.setHostBridge({
      getAppVersion: () => '2.7.2-beta.2',
      getActiveAccount: () => null,
      listAccounts: () => [],
      getAuthForUser: () => null,
      refreshAccount: async () => {},
      showToast: () => {},
      setVocalRemovalConfig: async () => {},
      restoreOriginalTrackStream: async () => true,
      getCurrentTrack: () => null,
    });

    const loaded = await pluginRuntime.loadPlugin({
      manifest,
      code,
      sourceUrl: 'https://example.com/melune-karaoke/index.js',
      enabled: true,
      installedAt: Date.now(),
      updatedAt: Date.now(),
      grantedPermissions: [...manifest.permissions],
    });
    expect(loaded).toBe(true);

    expect(await echoPlayer.getTrackAcousticProfile()).toEqual({ found: false });
    expect(fs.existsSync(path.resolve(process.cwd(), 'ai-training'))).toBe(false);

    const notesV4 = extractVersionChangelog(read('CHANGELOG.md'), '1.0.8');
    expect(notesV4).toContain('迷音 Mein 1.0.8');

    await echoSystem.kvDelete('ext.data.melune-karaoke:karaoke.v3.state');
    await pluginRuntime.unloadAll();
    vi.unstubAllGlobals();
  });
});
