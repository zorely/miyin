/**
 * JS 閃退紀錄（1.0.32）：window error / unhandledrejection / Vue error
 * 存 localStorage 並追加到原生閃退檔，設定頁「上次閃退」可看可複製。
 * 只記錄、不攔截原行為；紀錄本身失敗一律吞掉，不製造新閃退。
 */
import { echoSystem } from '@/native/echoSystem';

export const JS_CRASH_KEY = 'melune.lastJsCrash';
let installed = false;

export function formatJsCrash(source: string, error: unknown): string {
  const detail =
    error instanceof Error
      ? `${error.name}: ${error.message}\n${error.stack || ''}`
      : String(error ?? '');
  return `[${new Date().toISOString()}] source=${source}\n${detail}`.slice(0, 8000);
}

export function recordJsCrash(source: string, error: unknown): void {
  try {
    const entry = formatJsCrash(source, error);
    try {
      const prev = localStorage.getItem(JS_CRASH_KEY) || '';
      localStorage.setItem(JS_CRASH_KEY, `${prev}${entry}\n`.slice(-64_000));
    } catch {
      // localStorage 不可用時仍嘗試原生存檔
    }
    void echoSystem.recordJsError(entry).catch(() => {});
  } catch {
    // 紀錄失敗不影響 App
  }
}

export function readJsCrash(): string {
  try {
    return localStorage.getItem(JS_CRASH_KEY) || '';
  } catch {
    return '';
  }
}

export function clearJsCrash(): void {
  try {
    localStorage.removeItem(JS_CRASH_KEY);
  } catch {
    // 忽略
  }
}

/** 安裝全域 JS error 記錄（冪等）；Vue errorHandler 另在 main.ts 接。 */
export function installJsCrashLog(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => {
    recordJsCrash('window-error', e.error || e.message);
  });
  window.addEventListener('unhandledrejection', (e) => {
    recordJsCrash('unhandledrejection', e.reason);
  });
}
