import { describe, expect, it } from 'vitest';
import { ensureBuiltinPlugins } from '../src/services/plugins/builtin/builtinPlugins';

describe('封面視界/歌詞淨化內建固定', () => {
  it('開箱註冊兩款，enabled 且權限齊', () => {
    const installed: never[] = [];
    expect(ensureBuiltinPlugins(installed as never)).toBe(true);
    const list = installed as unknown as Array<{ manifest: { id: string; permissions: string[] }; enabled: boolean; code: string; sourceUrl: string }>;
    expect(list.map((p) => p.manifest.id).sort()).toEqual(['melune-folia', 'melune-lyric-cleaner']);
    for (const p of list) {
      expect(p.enabled).toBe(true);
      expect(p.code.length).toBeGreaterThan(1000);
      expect(p.sourceUrl).toBe(`builtin://${p.manifest.id}`);
    }
    expect(list.find((p) => p.manifest.id === 'melune-folia')?.manifest.permissions).toContain('landscape.stage');
    expect(list.find((p) => p.manifest.id === 'melune-lyric-cleaner')?.manifest.permissions).toContain('lyric.filter');
  });
  it('商店安裝版並存不覆蓋', () => {
    const store = { manifest: { id: 'melune-folia' }, code: 'store', sourceUrl: 'https://example.com/index.js', enabled: true, installedAt: 1, updatedAt: 1, grantedPermissions: [] };
    const installed = [store] as never[];
    ensureBuiltinPlugins(installed as never);
    const list = installed as unknown as typeof store[];
    expect(list.find((p) => p.manifest.id === 'melune-folia')?.code).toBe('store');
    expect(list).toHaveLength(2);
  });
});
