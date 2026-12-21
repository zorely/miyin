// 封面視界、歌詞淨化：寫死內建固定，開箱可用不需商店安裝。
// 套件程式原樣打包（MIT，見倉庫 LICENSE），名稱照原樣；
// 原擴充套件保留在商店可取得／更新，與內建並存不衝突：
// 商店安裝版（https 來源）存在時不覆蓋，卸載後下次啟動
// 內建版自動回來（固定）。
import {
  MELUNE_EXT_PROTOCOL,
  type InstalledMelunePlugin,
  type MelunePluginManifest,
} from '../types';
import foliaCode from './melune-folia.js?raw';
import lyricCleanerCode from './melune-lyric-cleaner.js?raw';

export const BUILTIN_PLUGIN_IDS = ['melune-folia', 'melune-lyric-cleaner'] as const;

const MANIFESTS: MelunePluginManifest[] = [
  {
    protocol: MELUNE_EXT_PROTOCOL,
    id: 'melune-folia',
    name: '封面视界',
    version: '3.1.0',
    author: '迷音 Mein',
    license: 'MIT',
    category: 'utility',
    icon: 'layout-grid',
    featured: true,
    presentation: 'sheet',
    tagline: '完整視覺舞台包：直式封面視界 + 橫向沉浸台 / 2×2 矩陣 / 3D 封面牆',
    description:
      '全面承接直式「封面視界」（Apple Watch 蜂窩歌手簇 + 290ms 彈簧切換）與橫向三大舞台引擎（沉浸工作臺、2×2 封面矩陣、零閃爍 3D 封面牆）；停用即迴歸純淨豎屏播放器。',
    entry: 'index.js',
    sha256: 'e7d1ac2aaa3e9c47b00652415762a68c056e50fe412a8cb48e2b144b6bd7652e',
    permissions: ['storage', 'ui.panel', 'landscape.stage'],
    platforms: ["android", "desktop"],
  },
  {
    protocol: MELUNE_EXT_PROTOCOL,
    id: 'melune-lyric-cleaner',
    name: '歌词净化',
    version: '1.2.0',
    author: '迷音 Mein',
    license: 'MIT',
    category: 'lyrics',
    icon: 'wand',
    featured: false,
    tagline: '自動剔除作詞作曲與平台水印，還原純淨歌詞',
    description: '自動清除歌詞首尾的作詞、作曲、編曲、混音與平台版權宣告行，讓歌詞頁更乾淨專注。',
    entry: 'index.js',
    sha256: 'fcb6fb22f9e0fa92385a91a8994bbf5915dd4567e7bb03c868d5eb099d6f8f7e',
    permissions: ['storage', 'lyric.filter', 'ui.panel'],
    platforms: ["android", "desktop"],
  },
];

const CODE: Record<string, string> = {
  'melune-folia': foliaCode as string,
  'melune-lyric-cleaner': lyricCleanerCode as string,
};

export function builtinPluginSourceUrl(id: string): string {
  return `builtin://${id}`;
}

/**
 * 確保內建套件已註冊：缺哪個補哪個（enabled、權限全給）。
 * 已有商店安裝版或內建版都不動。回傳是否變更。
 */
export function ensureBuiltinPlugins(installed: InstalledMelunePlugin[]): boolean {
  let changed = false;
  for (const manifest of MANIFESTS) {
    const existing = installed.find((p) => p.manifest.id === manifest.id);
    if (existing) {
      // 內建版隨 App 更新：舊儲存的程式碼/指紋與打包版不一致時
      // （如 1.0.8 改了封面視界程式但指紋未同步）刷新為打包版，
      // 否則完整性校驗永遠失敗拒載。商店安裝版（https 來源）不動。
      if (
        existing.sourceUrl === builtinPluginSourceUrl(manifest.id) &&
        (existing.code !== CODE[manifest.id] || existing.manifest.sha256 !== manifest.sha256)
      ) {
        existing.manifest = manifest;
        existing.code = CODE[manifest.id];
        existing.updatedAt = Date.now();
        existing.grantedPermissions = [...(manifest.permissions || [])];
        changed = true;
      }
      continue;
    }
    const now = Date.now();
    installed.push({
      manifest,
      code: CODE[manifest.id],
      sourceUrl: builtinPluginSourceUrl(manifest.id),
      enabled: true,
      installedAt: now,
      updatedAt: now,
      grantedPermissions: [...(manifest.permissions || [])],
    });
    changed = true;
  }
  return changed;
}
