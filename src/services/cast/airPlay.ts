/**
 * AirPlay 投送（1.0.8 骨架）。
 *
 * 目前完成：同一 Wi-Fi 內的 AirPlay 裝置發現（原生 mDNS `_airplay._tcp` /
 * `_raop._tcp`，見 Android `AirPlayDiscovery.kt`）與裝置種類判讀
 * （HomePod / Apple TV / Mac / 其他 AirPlay 裝置）。
 *
 * 尚未完成：AirPlay 2 音訊投送本身（HAP 配對、加密 RTSP、RAOP RTP/ALAC
 * 串流）。`startAirPlayCast` 因此一律回傳 `airplay_not_implemented`，
 * UI 必須如實標示「開發中」，不可假裝能投。後續整合 XiangTou
 * （Apache-2.0）時保留其 NOTICE，見 THIRD_PARTY_NOTICES.md。
 */

export type AirPlayDeviceKind = 'homepod' | 'apple-tv' | 'mac' | 'airplay';

export interface AirPlayDevice {
  /** 穩定識別：優先 deviceid，否則 host:port。 */
  id: string;
  name: string;
  kind: AirPlayDeviceKind;
  host: string;
  port: number;
  /** mDNS TXT 的 model（如 AudioAccessory5,1、AppleTV11,1、MacBookPro18,3）。 */
  model: string;
  /** 是否同時宣告 RAOP（`_raop._tcp`，AirPlay 音訊接收）。 */
  supportsRaop: boolean;
}

export interface AirPlayDiscoverResult {
  ok: boolean;
  devices: AirPlayDevice[];
  error?: string;
}

export interface AirPlayCastResult {
  ok: boolean;
  casting: boolean;
  deviceId?: string;
  deviceName?: string;
  /** 未完成時為 'airplay_not_implemented'。 */
  code?: string;
  error?: string;
}

export const AIRPLAY_NOT_IMPLEMENTED_CODE = 'airplay_not_implemented';

/**
 * 依 mDNS model / 裝置名稱判讀種類。model 來自 TXT record：
 * HomePod 為 AudioAccessory*，Apple TV 為 AppleTV*，Mac 為
 * MacBook* / Macmini* / iMac* / MacPro* / Mac*。
 */
export function classifyAirPlayDevice(model: string, name: string): AirPlayDeviceKind {
  const m = String(model || '').trim();
  const n = String(name || '').trim();
  if (/^AudioAccessory/i.test(m) || /homepod/i.test(n)) return 'homepod';
  if (/^AppleTV/i.test(m) || /apple\s*tv/i.test(n)) return 'apple-tv';
  if (/^(MacBook|Macmini|iMac|MacPro|Mac\d|Mac,)/i.test(m) || /\b(macbook|imac|mac mini|mac pro)\b/i.test(n)) {
    return 'mac';
  }
  return 'airplay';
}

function cleanDevice(raw: unknown): AirPlayDevice | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const host = String(r.host || '').trim();
  const port = Math.round(Number(r.port) || 0);
  const name = String(r.name || '').trim();
  if (!host || port <= 0 || !name) return null;
  const model = String(r.model || '').trim();
  const id = String(r.id || '').trim() || `${host}:${port}`;
  const kindRaw = String(r.kind || '').trim();
  const kind: AirPlayDeviceKind =
    kindRaw === 'homepod' || kindRaw === 'apple-tv' || kindRaw === 'mac' || kindRaw === 'airplay'
      ? kindRaw
      : classifyAirPlayDevice(model, name);
  return { id, name, kind, host, port, model, supportsRaop: Boolean(r.supportsRaop) };
}

/**
 * 正規化原生回傳：同一裝置同時出現在 `_airplay._tcp` 與 `_raop._tcp`
 * 時合併為一筆（supportsRaop 取 OR、model 取非空者），依名稱排序。
 */
export function normalizeAirPlayDevices(raw: unknown): AirPlayDevice[] {
  const list = Array.isArray(raw) ? raw : [];
  const byKey = new Map<string, AirPlayDevice>();
  for (const item of list) {
    const device = cleanDevice(item);
    if (!device) continue;
    const key = device.id.toLowerCase();
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, device);
      continue;
    }
    byKey.set(key, {
      ...prev,
      model: prev.model || device.model,
      kind: prev.kind !== 'airplay' ? prev.kind : device.kind,
      supportsRaop: prev.supportsRaop || device.supportsRaop,
    });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}
