import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractVersionChangelog } from '@/utils/changelogParser';
import {
  AIRPLAY_NOT_IMPLEMENTED_CODE,
  classifyAirPlayDevice,
  normalizeAirPlayDevices,
} from '@/services/cast/airPlay';

const read = (p: string) => readFileSync(p, 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(vue|ts|js|kt|xml|json|toml)$/.test(name)) out.push(path);
  }
  return out;
}

describe('1.0.8 更新日誌改為迷音 Mein 1.0.x', () => {
  it('CHANGELOG.md 只剩迷音 Mein 1.0.x，無上游 v2.8.3 等日誌', () => {
    const md = read('CHANGELOG.md');
    expect(md).toContain('# 迷音 Mein 更新日誌');
    for (const v of ['1.0.8', '1.0.7', '1.0.6', '1.0.5', '1.0.4', '1.0.3', '1.0.2', '1.0.1', '1.0.0']) {
      expect(md).toContain(`## v${v}`);
    }
    expect(md).not.toMatch(/彌音|弥音|MELUNE|v2\.8|v2\.7/);
    const current = extractVersionChangelog(md, '1.0.7');
    expect(current).toContain('迷音 Mein 1.0.7');
    expect(current).not.toContain('1.0.8');
  });

  it('CHANGELOG-DESKTOP.md 同步清理', () => {
    const md = read('CHANGELOG-DESKTOP.md');
    expect(md).toContain('# 迷音 Mein 桌面端更新日誌');
    expect(md).not.toMatch(/彌音|弥音|MELUNE|desktop-v2|v2\.8/);
    expect(extractVersionChangelog(md, '1.0.7')).toContain('迷音 Mein 1.0.7');
  });

  it('App 原始碼無彌音／弥音殘留（授權聲明與外掛原名不在掃描範圍）', () => {
    const files = [
      ...walk('src'),
      ...walk('android/app/src/main/java'),
      ...walk('android/app/src/main/res'),
      'index.html',
      'capacitor.config.ts',
      'package.json',
      'src-tauri/Cargo.toml',
    ];
    const offenders = files.filter((f) => /彌音|弥音/.test(read(f)));
    expect(offenders).toEqual([]);
    // 授權聲明保留
    expect(read('THIRD_PARTY_NOTICES.md')).toContain('GNU General Public License v3.0');
    expect(read('LICENSE')).toContain('GNU GENERAL PUBLIC LICENSE');
  });
});

describe('1.0.8 AirPlay 進「⋯」投送選單', () => {
  it('裝置種類判讀：HomePod / Apple TV / Mac / 其他', () => {
    expect(classifyAirPlayDevice('AudioAccessory5,1', '客廳')).toBe('homepod');
    expect(classifyAirPlayDevice('', 'HomePod mini')).toBe('homepod');
    expect(classifyAirPlayDevice('AppleTV11,1', '客廳電視')).toBe('apple-tv');
    expect(classifyAirPlayDevice('MacBookPro18,3', 'Kai 的 Mac')).toBe('mac');
    expect(classifyAirPlayDevice('Macmini9,1', 'mini')).toBe('mac');
    expect(classifyAirPlayDevice('ShairportSync', '喇叭')).toBe('airplay');
  });

  it('_airplay 與 _raop 同一裝置合併、壞資料剔除', () => {
    const devices = normalizeAirPlayDevices([
      { id: 'AA:BB', name: '客廳 HomePod', host: '192.168.1.20', port: 7000, model: 'AudioAccessory5,1', supportsRaop: false },
      { id: 'aa:bb', name: '客廳 HomePod', host: '192.168.1.20', port: 5000, model: '', supportsRaop: true },
      { id: '', name: '', host: '', port: 0 },
      null,
      'junk',
    ]);
    expect(devices).toHaveLength(1);
    expect(devices[0].kind).toBe('homepod');
    expect(devices[0].supportsRaop).toBe(true);
    expect(devices[0].model).toBe('AudioAccessory5,1');
  });

  it('「⋯」選單掛投送區，AirPlay / DLNA / Chromecast 並列', () => {
    const sheet = read('src/components/SongActionSheet.vue');
    expect(sheet).toContain('CastMenuSection');
    const menu = read('src/components/CastMenuSection.vue');
    expect(menu).toContain("t('cast.airplay')");
    expect(menu).toContain("t('cast.dlna')");
    expect(menu).toContain("t('cast.chromecast')");
    expect(menu).toContain('discoverAirPlayDevices');
    expect(menu).toContain('discoverDlnaRenderers');
    expect(menu).toContain('discoverChromecast');
    // AirPlay 未完成必須如實標示
    expect(menu).toContain("t('cast.airplayDev')");
    expect(read('src/i18n/messages.ts')).toContain('點擊裝置開始投送（44.1 kHz）');
  });

  it('原生 mDNS 發現與音訊投送已接通；NOTICE 聲明保留', () => {
    const kt = read('android/app/src/main/java/com/xhd2005/puretone/player/AirPlayDiscovery.kt');
    expect(kt).toContain('_airplay._tcp');
    expect(kt).toContain('_raop._tcp');
    expect(kt).toContain('NsdManager');
    const plugin = read('android/app/src/main/java/com/xhd2005/puretone/plugins/EchoSystemPlugin.kt');
    expect(plugin).toContain('fun discoverAirPlayDevices');
    expect(plugin).toContain('svc.startAirPlayCast');
    expect(AIRPLAY_NOT_IMPLEMENTED_CODE).toBe('airplay_not_implemented');
    const notices = read('THIRD_PARTY_NOTICES.md');
    expect(notices).toContain('XiangTou');
    expect(notices).toContain('Apache');
    expect(notices).toContain('NOTICE');
    expect(notices).toContain('已納入 XiangTou 的 AirPlay 2 協定程式碼');
    expect(read('docs/airplay-xiangtou/NOTICE')).toContain('XiangTou');
  });
});
