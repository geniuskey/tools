// 붙여넣은 것이 무엇인지 알아보고 뼈대로 읽는다: 서식(HTML) · HTML 소스 · 마크다운 · 일반 글.
import type { Block, Doc, Inline } from './ast';
import { defaultClean, readHtml, type CleanOptions, type HtmlSource, type Stats } from './clean';
import { looksMarkdown, readMarkdown } from './mdread';

export type Source = HtmlSource | 'markdown' | 'text';

export const SOURCE_NAMES: Record<Source, string> = {
  gdocs: '구글 문서',
  word: '워드 · 아웃룩',
  excel: '엑셀',
  notion: '노션',
  confluence: 'Confluence',
  web: '웹 페이지 (HTML)',
  markdown: '마크다운',
  text: '일반 글',
};

export interface Reading {
  doc: Doc;
  source: Source;
  stats: Stats | null;
  base: string;
}

/** 뜻이 있는 태그. 이것 없이 div · span · br 뿐이면 편집기(VS Code …)에서 복사한 글로 본다 */
const SEMANTIC = /<(p|h[1-6]|ul|ol|li|a|b|strong|em|i|u|s|del|table|img|blockquote|pre|code|hr|dl|sup|sub)\b/i;

/** 글 안에 HTML 소스가 들어 있는지 */
export function looksHtml(s: string): boolean {
  const t = s.trim();
  if (!t.startsWith('<')) return /^(<!doctype|<html)/i.test(t) || (t.match(/<\/?(p|div|h[1-6]|ul|ol|li|table|tr|td|span|a|br|strong|em|b|i|img)\b[^>]*>/gi)?.length ?? 0) >= 4;
  return /<\/?[a-z][\w:-]*\b[^>]*>/i.test(t) && !/^<(https?:|mailto:)/i.test(t);
}

/** 클립보드의 HTML 이 쓸 만한 서식인지 (편집기의 색칠한 글이 아닌지) */
export function richEnough(html: string): boolean {
  return SEMANTIC.test(html) || /font-weight\s*:\s*(bold|[6-9]00)|font-style\s*:\s*italic/i.test(html);
}

export function readInput(text: string, o: CleanOptions = defaultClean): Reading | null {
  if (!text.trim()) return null;
  const md = looksMarkdown(text);
  // 태그로 시작하면 HTML, 아니면 마크다운이 먼저 (마크다운 안에 HTML 몇 개가 섞일 수 있다)
  if (text.trimStart().startsWith('<') ? looksHtml(text) : !md && looksHtml(text)) {
    const r = readHtml(text, o);
    return { doc: r.doc, source: r.source, stats: r.stats, base: r.base };
  }
  const html = (s: string) => readHtml(s, o).doc;
  const doc = readMarkdown(text, { breaks: !md, html });
  return { doc: applyOptions(doc, o), source: md ? 'markdown' : 'text', stats: null, base: '' };
}

const TRACK = /^(utm_[a-z_]+|fbclid|gclid|msclkid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|yclid)$/i;

/** 마크다운으로 읽은 것에도 링크 · 그림 · 추적 꼬리표 설정을 적용한다 (HTML 은 읽으면서 했다) */
function applyOptions(doc: Doc, o: CleanOptions): Doc {
  const href = (u: string) => {
    if (!o.trackers || !/^https?:/i.test(u)) return u;
    try {
      const url = new URL(u);
      const drop = [...url.searchParams.keys()].filter((k) => TRACK.test(k));
      if (!drop.length) return u;
      drop.forEach((k) => url.searchParams.delete(k));
      return url.href;
    } catch {
      return u;
    }
  };
  const inl = (c: Inline[]): Inline[] =>
    c.flatMap((n): Inline[] => {
      if (n.t === 'link') return o.links === 'text' ? inl(n.c) : [{ ...n, href: href(n.href), c: inl(n.c) }];
      if (n.t === 'img') return o.images === 'drop' ? [] : o.images === 'alt' ? (n.alt ? [{ t: 'text', v: n.alt }] : []) : [n];
      if (n.t === 'mark') return [{ ...n, c: inl(n.c) }];
      return [n];
    });
  const blk = (bs: Block[]): Block[] =>
    bs.map((b): Block => {
      if (b.t === 'p' || b.t === 'h') return { ...b, c: inl(b.c) };
      if (b.t === 'quote') return { ...b, c: blk(b.c) };
      if (b.t === 'list') return { ...b, items: b.items.map((it) => ({ ...it, c: blk(it.c) })) };
      if (b.t === 'table') return { ...b, rows: b.rows.map((r) => r.map((cell) => ({ ...cell, c: blk(cell.c) }))) };
      return b;
    });
  return blk(doc);
}
