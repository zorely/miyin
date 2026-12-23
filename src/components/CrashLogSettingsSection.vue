<script setup lang="ts">
/**
 * 設定頁「上次閃退」（1.0.32）：顯示原生未捕獲例外 + JS error 存檔，
 * 可複製回報、可清除。無紀錄時明說尚無，不編造。
 */
import { onMounted, ref } from 'vue';
import { Icon } from '@iconify/vue';
import iconBug from '@iconify/icons-tabler/bug';
import { useI18n } from '@/i18n';
import { echoSystem } from '@/native/echoSystem';
import { useUiStore } from '@/stores/ui';
import { clearJsCrash, readJsCrash } from '@/services/crashLog';

const { t } = useI18n();
const ui = useUiStore();
const log = ref('');
const expanded = ref(false);

async function load() {
  const native = await echoSystem.getLastCrashLog().catch(() => '');
  const js = readJsCrash();
  // 原生檔已含 JS 追加紀錄時不重複顯示 localStorage 副本。
  log.value = native.includes('source=js') || !js ? native : [native, js].filter(Boolean).join('\n');
}

async function copyLog() {
  echoSystem.haptic('light');
  await echoSystem.copyToClipboard(log.value);
  ui.showToast(t('common.copied'));
}

async function clearLog() {
  echoSystem.haptic('light');
  clearJsCrash();
  await echoSystem.clearCrashLog().catch(() => {});
  log.value = '';
  expanded.value = false;
}

onMounted(() => void load());
</script>

<template>
  <section class="space-y-2" data-settings-crash-log>
    <div class="flex items-center gap-2 px-1">
      <span class="w-6 h-6 rounded-[7px] bg-[#ff3b30]/12 text-[#ff3b30] inline-flex items-center justify-center shrink-0">
        <Icon :icon="iconBug" class="w-3.5 h-3.5" />
      </span>
      <span class="text-[15px] font-bold text-[var(--text-primary)]">{{ t('crash.title') }}</span>
    </div>
    <div class="rounded-[20px] bg-[var(--bg-card)] border border-[var(--hairline)] overflow-hidden shadow-xs">
      <div class="px-4 py-3.5 space-y-2">
        <div class="text-[11.5px] leading-snug text-[var(--text-secondary)]">{{ t('crash.desc') }}</div>
        <div v-if="!log" class="text-[13.5px] text-[var(--text-secondary)]">{{ t('crash.empty') }}</div>
        <template v-else>
          <pre
            v-if="expanded"
            class="text-[11px] leading-relaxed whitespace-pre-wrap break-all max-h-72 overflow-auto rounded-xl bg-[var(--bg-subtle)] p-3 m-0 text-[var(--text-primary)]"
            data-crash-log-text
          >{{ log }}</pre>
          <div class="flex gap-2">
            <button
              type="button"
              class="h-9 px-3 rounded-xl bg-[var(--bg-subtle)] text-[13px] font-semibold text-[var(--text-primary)] border-0 am-tap"
              @click="expanded = !expanded"
            >
              {{ expanded ? t('album.collapseIntro') : t('crash.title') }}
            </button>
            <button
              type="button"
              class="h-9 px-3 rounded-xl bg-[var(--bg-subtle)] text-[13px] font-semibold am-accent-text border-0 am-tap"
              data-crash-log-copy
              @click="copyLog"
            >
              {{ t('crash.copy') }}
            </button>
            <button
              type="button"
              class="h-9 px-3 rounded-xl bg-[var(--bg-subtle)] text-[13px] font-semibold text-[#ff3b30] border-0 am-tap"
              data-crash-log-clear
              @click="clearLog"
            >
              {{ t('crash.clear') }}
            </button>
          </div>
        </template>
      </div>
    </div>
  </section>
</template>
