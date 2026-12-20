export type ChangelogCategory = 'new' | 'improve' | 'fix' | 'remove';

export interface ChangelogItem {
  title: string;
  detail: string;
  category: ChangelogCategory;
}

export interface ChangelogGroup {
  category: ChangelogCategory;
  items: ChangelogItem[];
}

export interface StructuredChangelog {
  headline: string;
  highlights: ChangelogItem[];
  groups: ChangelogGroup[];
}

/**
 * Extracts release notes for a specific version heading (e.g. `2.7.4-beta.1` or `v2.7.4-beta.1`)
 * from `CHANGELOG.md`, returning the markdown body up to the next `## ` section.
 */
export function extractVersionChangelog(markdown: string, version: string): string {
  const source = String(markdown || '').replace(/\r\n/g, '\n').trim();
  if (!source) return '';

  const normalized = version.trim().replace(/^v/i, '');
  const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lines = source.split('\n');
  const exactRe = normalized
    ? new RegExp(`^##\\s+(?:desktop-)?v?${escaped}(?:\\s|$|\\()`)
    : /^##\s+/;

  let startIdx = lines.findIndex((line) => exactRe.test(line.trim()));
  if (startIdx === -1) {
    startIdx = lines.findIndex((line) => /^##\s+/.test(line.trim()));
  }
  if (startIdx === -1) return source;

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i].trim())) {
      endIdx = i;
      break;
    }
  }

  return lines.slice(startIdx + 1, endIdx).join('\n').trim();
}

const SOURCE_FILE_LINK_RE = /\[([^\]]+\.(?:kt|ts|tsx|vue|css|xml|gradle|js|mjs|json))\]\([^)]*\)/gi;
const MARKDOWN_LINK_RE = /\[([^\]]+)\]\(([^)]*)\)/g;
const PAREN_EMPTY_RE = /[（(]\s*[+、，,/\s]*[）)]/g;

/**
 * Strips raw code file links (`[EchoPlaybackService.kt](android/...)`), markdown syntax noise,
 * and stray empty brackets so end-users always see clean App Store-style release notes.
 */
export function cleanChangelogLineText(raw: string): string {
  return String(raw || '')
    .replace(SOURCE_FILE_LINK_RE, '')
    .replace(MARKDOWN_LINK_RE, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(PAREN_EMPTY_RE, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s·•:：\-—–]+/, '')
    .trim();
}

function detectSectionCategory(heading: string): ChangelogCategory | 'highlights' | null {
  const h = heading.trim().toLowerCase();
  // Long summary headlines (e.g. "后台不间断畅听 · 全机型灵动岛 · 全新版本日志") are NOT category dividers
  if (h.length > 18 || h.includes('·')) return null;
  if (/亮点|核心亮点|重点|highlights|what'?s new/i.test(h)) return 'highlights';
  if (/修复|修復|问题修复|問題修復|bug|fix/i.test(h)) return 'fix';
  if (/新增|全新|新功能|特性|new|feature/i.test(h)) return 'new';
  if (/优化|最佳化|改善|体验|體驗|改进|改進|升级|升級|设计|設計|polish|improve|enhanc/i.test(h)) return 'improve';
  if (/移除|精简|精簡|调整|調整|下线|下線|remove|deprecat/i.test(h)) return 'remove';
  return null;
}

function inferItemCategory(title: string, detail: string): ChangelogCategory {
  const text = `${title} ${detail}`.toLowerCase();
  if (/移除|下线|下線|精简|精簡|退役|remove|deprecat/.test(text)) return 'remove';
  if (/修复|修復|根治|解决|解決|告别|告別|闪烁|閃爍|停止|中断|中斷|卡死|隐身|隱身|fix|crash|flicker/.test(text)) return 'fix';
  if (/新增|全新|支持|支援|推出|适配|適配|灵动岛|靈動島|随身听|隨身聽|手势|手勢|new|support|add/.test(text)) return 'new';
  return 'improve';
}

function splitTitleAndDetail(rawLine: string): { title: string; detail: string } {
  const boldMatch = rawLine.match(/^\*\*([^*]+)\*\*\s*[：:–—-]?\s*(.*)$/);
  if (boldMatch) {
    return {
      title: cleanChangelogLineText(boldMatch[1]),
      detail: cleanChangelogLineText(boldMatch[2]),
    };
  }
  const cleaned = cleanChangelogLineText(rawLine);
  const sepIdx = cleaned.search(/[：:]/);
  if (sepIdx > 1 && sepIdx <= 28) {
    return {
      title: cleaned.slice(0, sepIdx).trim(),
      detail: cleaned.slice(sepIdx + 1).trim(),
    };
  }
  const dashMatch = cleaned.match(/^([^—–-]{2,26})\s+[—–-]\s+(.+)$/);
  if (dashMatch) {
    return {
      title: dashMatch[1].trim(),
      detail: dashMatch[2].trim(),
    };
  }
  return { title: cleaned, detail: '' };
}

/**
 * Parses either structured App Store-style changelog markdown OR legacy developer release notes
 * into highlight cards (max 3) + categorized user-friendly groups.
 */
export function parseStructuredChangelog(rawMarkdown: string): StructuredChangelog {
  const source = String(rawMarkdown || '').replace(/\r\n/g, '\n').trim();
  if (!source) {
    return { headline: '', highlights: [], groups: [] };
  }

  let headline = '';
  let activeSection: ChangelogCategory | 'highlights' | null = null;
  const explicitHighlights: ChangelogItem[] = [];
  const allItems: ChangelogItem[] = [];
  const lines = source.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || /^##\s+/.test(trimmed)) continue;

    if (/^#{3,4}\s+/.test(trimmed)) {
      const headingText = cleanChangelogLineText(trimmed.replace(/^#{3,4}\s+/, ''));
      const sec = detectSectionCategory(headingText);
      if (sec) {
        activeSection = sec;
      } else if (!headline && headingText) {
        headline = headingText;
      }
      continue;
    }

    const bulletMatch = raw.match(/^(\s*)[-*•]\s+(.+)$/);
    if (bulletMatch) {
      const indent = bulletMatch[1].length;
      const body = bulletMatch[2].trim();
      const { title, detail } = splitTitleAndDetail(body);
      if (!title) continue;

      // Sub-bullet immediately under a top-level item without detail enriches that parent item
      if (indent >= 2 && allItems.length > 0 && activeSection !== 'highlights') {
        const parent = allItems[allItems.length - 1];
        const subText = detail ? `${title}：${detail}` : title;
        if (!parent.detail) {
          parent.detail = subText;
        } else if (parent.detail.length < 110) {
          parent.detail = `${parent.detail}；${subText}`;
        }
        continue;
      }

      const category: ChangelogCategory =
        activeSection && activeSection !== 'highlights' ? activeSection : inferItemCategory(title, detail);
      const item: ChangelogItem = { title, detail, category };
      if (activeSection === 'highlights') {
        explicitHighlights.push(item);
      } else {
        allItems.push(item);
      }
      continue;
    }

    // Standalone lead summary paragraph (before bullets)
    if (!headline && allItems.length === 0 && explicitHighlights.length === 0) {
      const cleanPara = cleanChangelogLineText(trimmed);
      if (cleanPara) headline = cleanPara;
    }
  }

  let highlights: ChangelogItem[] = explicitHighlights.slice(0, 3);
  let detailPool: ChangelogItem[] = allItems;

  // Backward compatibility for legacy changelogs without an explicit Highlights section:
  // promote the first 3 items into highlight cards and show remaining items in categorized groups.
  if (highlights.length === 0 && allItems.length > 0) {
    highlights = allItems.slice(0, 3);
    detailPool = allItems.slice(3);
  }

  const order: ChangelogCategory[] = ['new', 'improve', 'fix', 'remove'];
  const groups: ChangelogGroup[] = [];
  for (const cat of order) {
    const matched = detailPool.filter((it) => it.category === cat);
    if (matched.length > 0) {
      groups.push({ category: cat, items: matched });
    }
  }

  return { headline, highlights, groups };
}
