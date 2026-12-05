// 붙여넣은 HTML → 뼈대(ast). 지저분한 style · class · span 은 걷어 내고, 뜻이 있는 서식만 남긴다.
// style 에만 적힌 굵게 · 기울임 · 취소선(구글 문서 · 워드)은 뜻으로 바꾸고, 워드의 목록 문단 · 구글의 aria-level 목록은 다시 짠다.
import type { Block, Cell, Doc, Inline, Item, Mark, Side } from './ast';
import { parseHtml, textOf, type El, type Nod } from './html';

export interface CleanOptions {
  /** 상대 주소를 풀 기준 주소. 비어 있으면 붙여넣은 HTML 의 <base> 를, 그것도 없으면 그대로 둔다 */
  base: string;
  images: 'keep' | 'alt' | 'drop';
  links: 'keep' | 'text';
  /** utm_* · fbclid 같은 추적 꼬리표를 지운다 */
  trackers: boolean;
}

export const defaultClean: CleanOptions = { base: '', images: 'keep', links: 'keep', trackers: true };

export type HtmlSource = 'gdocs' | 'word' | 'excel' | 'notion' | 'confluence' | 'web';

export interface Stats {
  /** 걷어 낸 style · class 속성 */
  styles: number;
  classes: number;
  /** 뜻 없이 감싼 span · font */
  wrappers: number;
  /** 스크립트 · 스타일 · 단추 · 숨긴 것 */
  dropped: number;
  trackers: number;
  /** 구글 · 아웃룩 안전 링크 같은 돌림 주소를 풀어낸 수 */
  redirects: number;
  /** 주소가 없는 그림(붙여넣은 그림 · 내 PC 파일)을 대체 글로 바꾼 수 */
  localImages: number;
}

export interface HtmlReading {
  doc: Doc;
  source: HtmlSource;
  stats: Stats;
  base: string;
}

export function detectSource(html: string): HtmlSource {
  if (/docs-internal-guid/.test(html)) return 'gdocs';
  if (/urn:schemas-microsoft-com:office:excel|ProgId"? content="?Excel/i.test(html)) return 'excel';
  if (/urn:schemas-microsoft-com:office:word|class="?Mso|ProgId"? content="?Word/i.test(html)) return 'word';
  if (/data-block-id=|notion-/i.test(html)) return 'notion';
  if (/data-macro-name=|confluence-/i.test(html)) return 'confluence';
  return 'web';
}

// ── 태그 분류 ────────────────────────────────────────────────

const DROP = new Set([
  'script', 'style', 'noscript', 'template', 'head', 'title', 'meta', 'link', 'base', 'svg', 'button', 'select', 'option', 'optgroup', 'textarea',
  'iframe', 'object', 'embed', 'video', 'audio', 'canvas', 'map', 'area', 'source', 'track', 'param', 'colgroup', 'col', 'xml', 'datalist', 'progress', 'meter', 'dialog', 'frame', 'frameset',
]);
/** 다른 블록을 감싸기만 하는 것 (p 도 여기: 안의 글이 한 문단이 된다) */
const CONTAINER = new Set([
  '#root', 'html', 'body', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'figure', 'center', 'form', 'fieldset', 'details', 'address', 'hgroup', 'p', 'summary', 'legend', 'figcaption', 'search', 'tr', 'td', 'th', 'tbody', 'thead', 'tfoot', 'caption', 'output',
]);
const HEADING = /^h([1-6])$/;
const BLOCK = new Set([...CONTAINER, 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'ul', 'ol', 'menu', 'li', 'dl', 'dt', 'dd', 'table', 'hr']);
const CODE_TAGS = new Set(['code', 'kbd', 'samp', 'tt']);
const MONO = /courier|consolas|monaco|menlo|monospace|source code|fira (code|mono)|jetbrains|d2coding|roboto mono|sf mono|lucida console|ubuntu mono|cascadia/i;
const JUNK_CLASS = /(^|\s)(mw-editsection|anchorjs-link|headerlink|header-anchor|sr-only|visually-hidden|screen-reader-text|blind)(\s|$)/;

function styleOf(e: El): Record<string, string> {
  const out: Record<string, string> = {};
  const s = e.attrs.style;
  if (!s) return out;
  for (const part of s.split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().toLowerCase();
  }
  return out;
}

function hidden(e: El): boolean {
  if ('hidden' in e.attrs || e.attrs['aria-hidden'] === 'true') return true;
  const s = e.attrs.style;
  return !!s && /(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden|mso-hide\s*:\s*all)/i.test(s);
}

/** 버릴 것: 스크립트 · 단추 · 숨긴 것 · 워드의 o:p · v:shape */
function skip(e: El): boolean {
  return DROP.has(e.tag) || /^(o|v):/.test(e.tag) || hidden(e) || JUNK_CLASS.test(e.attrs.class ?? '');
}

const isBlock = (e: El) => BLOCK.has(e.tag) || (e.attrs.role === 'heading' && e.tag !== 'a');

const blockMemo = new WeakMap<El, boolean>();
function hasBlock(e: El): boolean {
  let v = blockMemo.get(e);
  if (v === undefined) {
    v = e.kids.some((k) => k.type === 'el' && !skip(k) && (isBlock(k) || hasBlock(k)));
    blockMemo.set(e, v);
  }
  return v;
}

/** 태그와 style 에서 뜻을 읽는다. <b style="font-weight:normal"> (구글 문서가 통째로 감싸는 것)은 굵지 않다 */
function marksOf(e: El, inLink: boolean): Mark[] {
  const s = styleOf(e);
  const t = e.tag;
  const out: Mark[] = [];
  const fw = s['font-weight'];
  if (fw ? /bold|bolder|^[6-9]00$/.test(fw) : t === 'b' || t === 'strong') out.push('strong');
  const fs = s['font-style'];
  if (fs ? /italic|oblique/.test(fs) : t === 'i' || t === 'em' || t === 'cite' || t === 'dfn' || t === 'var') out.push('em');
  const deco = `${s['text-decoration'] ?? ''} ${s['text-decoration-line'] ?? ''}`;
  if (t === 'del' || t === 's' || t === 'strike' || /line-through/.test(deco)) out.push('del');
  if (!inLink && (t === 'u' || t === 'ins' || /underline/.test(deco))) out.push('u');
  const va = s['vertical-align'];
  if (t === 'sup' || va === 'super') out.push('sup');
  else if (t === 'sub' || va === 'sub') out.push('sub');
  if (t === 'mark') out.push('mark');
  return out;
}

const wrap = (marks: Mark[], c: Inline[]): Inline[] => (c.length ? marks.reduceRight<Inline[]>((acc, m) => [{ t: 'mark', m, c: acc }], c) : c);

// ── 주소 ─────────────────────────────────────────────────────

const TRACK = /^(utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|igsh|_hsenc|_hsmi|__hssc|__hstc|__hsfp|hsctatracking|yclid|twclid|ttclid|li_fat_id|mkt_tok|oly_anon_id|oly_enc_id|vero_id|wickedid|s_cid|ref_src|ref_url|spm|_ga|_gl)$/i;

/** 구글 검색 · 구글 문서 · 아웃룩 안전 링크 · 페이스북 · 슬랙 돌림 주소 → 진짜 주소 */
function unwrapRedirect(u: URL): string | null {
  const h = u.hostname;
  const p = u.searchParams;
  if (/(^|\.)google\.[a-z.]+$/.test(h) && u.pathname === '/url') return p.get('q') || p.get('url');
  if (h.endsWith('safelinks.protection.outlook.com')) return p.get('url');
  if (/^(l|lm)\.facebook\.com$/.test(h) && u.pathname === '/l.php') return p.get('u');
  if (h === 'slack-redir.net') return p.get('url');
  if (h === 'out.reddit.com') return p.get('url');
  return null;
}

interface St {
  o: CleanOptions;
  stats: Stats;
  base: string;
  inLink: number;
}

function fixUrl(raw: string, st: St, image = false): string {
  const u = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!u) return '';
  if (/^(javascript|vbscript):/i.test(u)) return '';
  if (/^data:/i.test(u)) return image ? u : '';
  let url: URL;
  try {
    url = st.base ? new URL(u, st.base) : new URL(u);
  } catch {
    // 기준 주소 없는 상대 주소: 같은 쪽 안의 #책갈피는 옮기면 쓸모없다
    return u.startsWith('#') ? '' : u;
  }
  let changed = st.base !== '' && !/^[a-z][a-z0-9+.-]*:/i.test(u);
  for (let k = 0; k < 3; k++) {
    const inner = unwrapRedirect(url);
    if (!inner) break;
    try {
      url = new URL(inner);
      st.stats.redirects++;
      changed = true;
    } catch {
      break;
    }
  }
  if (st.o.trackers && /^https?:$/.test(url.protocol)) {
    const drop = [...url.searchParams.keys()].filter((k) => TRACK.test(k));
    if (drop.length) {
      for (const k of drop) url.searchParams.delete(k);
      st.stats.trackers += drop.length;
      changed = true;
    }
  }
  // 고친 것이 없으면 적힌 그대로 (한글 주소를 %XX 로 바꾸지 않게)
  return changed ? url.href : u;
}

// ── 글 안의 것 ───────────────────────────────────────────────

/** 블록이 글 사이에 끼어 있을 때 쓰는 부드러운 줄바꿈 표시. 다듬을 때 br 로 바뀐다 */
const SOFT = '\u2028';

function inl(n: Nod, st: St): Inline[] {
  if (n.type === 'text') return n.text ? [{ t: 'text', v: n.text }] : [];
  if (skip(n)) return [];
  const tag = n.tag;
  if (tag === 'br') return [{ t: 'br' }];
  if (tag === 'img') return img(n, st);
  if (tag === 'input' || tag === 'mso-marker' || tag === 'wbr') return [];
  if (tag === 'math') return [{ t: 'code', v: (n.attrs.alttext ?? textOf(n)).replace(/\s+/g, ' ').trim() }];
  if (CODE_TAGS.has(tag) || (MONO.test(styleOf(n)['font-family'] ?? '') && !hasBlock(n))) {
    const v = textOf(n).replace(/[\s\u00a0]+/g, ' ');
    return v.trim() ? [{ t: 'code', v }] : v ? [{ t: 'text', v }] : [];
  }
  if (tag === 'a') return link(n, st);
  const kids = n.kids.flatMap((k) => inl(k, st));
  if (isBlock(n)) return [{ t: 'text', v: SOFT }, ...kids, { t: 'text', v: SOFT }];
  return wrap(marksOf(n, st.inLink > 0), kids);
}

function link(n: El, st: St): Inline[] {
  st.inLink++;
  const kids = n.kids.flatMap((k) => inl(k, st));
  st.inLink--;
  if (st.o.links === 'text') return kids;
  const href = fixUrl(n.attrs.href ?? '', st);
  if (!href) return kids;
  // 글과 같은 title (위키백과 따위)은 군더더기
  const title = (n.attrs.title ?? '').trim();
  return [{ t: 'link', href, title: title === textOf(n).trim() ? '' : title, c: kids }];
}

function img(n: El, st: St): Inline[] {
  if (st.o.images === 'drop') return [];
  const a = n.attrs;
  const alt = (a.alt ?? '').replace(/\s+/g, ' ').trim();
  if (a.width === '1' || a.height === '1') return []; // 추적용 1픽셀
  let raw = a.src ?? '';
  // 늦게 불러오는 그림: 자리표 대신 진짜 주소
  const lazy = a['data-src'] || a['data-original'] || a['data-lazy-src'] || a['data-url'];
  if (lazy && (!raw || /^data:/i.test(raw))) raw = lazy;
  if (!raw && a.srcset) raw = a.srcset.trim().split(/\s+/)[0];
  if (st.o.images === 'alt') return alt ? [{ t: 'text', v: alt }] : [];
  const src = fixUrl(raw, st, true);
  if (!src || /^(data|file|blob|cid):/i.test(src) || /^[a-z]:[\\/]/i.test(src)) {
    st.stats.localImages++;
    return alt ? [{ t: 'text', v: alt }] : [];
  }
  return [{ t: 'img', src, alt, title: (a.title ?? '').trim() }];
}

// ── 글 다듬기: 공백 · 서식 경계 · 이어진 같은 서식 ─────────────

type Soft = { t: 'br'; soft?: true };

/** SOFT 를 부드러운 br 로 쪼갠다 */
function splitSoft(c: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const n of c) {
    if (n.t === 'text' && n.v.includes(SOFT)) {
      n.v.split(SOFT).forEach((part, i) => {
        if (i) out.push({ t: 'br', soft: true } as Soft);
        if (part) out.push({ t: 'text', v: part });
      });
    } else if (n.t === 'mark' || n.t === 'link') out.push({ ...n, c: splitSoft(n.c) });
    else out.push(n);
  }
  return out;
}

/** 브라우저처럼 공백을 하나로, 줄 앞뒤 공백은 지운다 */
function collapse(c: Inline[]) {
  let prevSpace = true;
  let lastText: { t: 'text'; v: string } | null = null;
  const walk = (list: Inline[]) => {
    for (const n of list) {
      if (n.t === 'text') {
        let v = n.v.replace(/[\u200b\ufeff]/g, '').replace(/[ \t\n\r\f\u00a0]+/g, ' ');
        if (prevSpace && v.startsWith(' ')) v = v.slice(1);
        n.v = v;
        if (v) {
          prevSpace = v.endsWith(' ');
          lastText = n;
        }
      } else if (n.t === 'br') {
        if (lastText) lastText.v = lastText.v.replace(/ $/, '');
        prevSpace = true;
        lastText = null;
      } else if (n.t === 'code' || n.t === 'img') {
        prevSpace = false;
        lastText = null;
      } else walk(n.c);
    }
  };
  walk(c);
  if (lastText) (lastText as { v: string }).v = (lastText as { v: string }).v.replace(/ $/, '');
}

/** 서식 안 가장자리 공백을 밖으로 (`<b>낱말 </b>` → `<b>낱말</b> `), 빈 서식 · 빈 링크는 지운다 */
function hoist(c: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const n of c) {
    if (n.t !== 'mark' && n.t !== 'link') {
      if (n.t !== 'text' || n.v) out.push(n);
      continue;
    }
    const kids = hoist(n.c);
    let before = false;
    let after = false;
    const first = kids[0];
    if (first?.t === 'text' && first.v.startsWith(' ')) {
      first.v = first.v.slice(1);
      before = true;
      if (!first.v) kids.shift();
    }
    const last = kids[kids.length - 1];
    if (last?.t === 'text' && last.v.endsWith(' ')) {
      last.v = last.v.slice(0, -1);
      after = true;
      if (!last.v) kids.pop();
    }
    if (before) out.push({ t: 'text', v: ' ' });
    const meaningful = kids.some((k) => k.t !== 'br');
    if (meaningful) out.push({ ...n, c: kids });
    else out.push(...kids);
    if (after) out.push({ t: 'text', v: ' ' });
  }
  return out;
}

/** 이어진 글 · 같은 서식 · 같은 링크를 합치고, 같은 서식 안의 같은 서식은 푼다 */
function merge(c: Inline[], active: Set<Mark> = new Set(), inLink = false): Inline[] {
  const out: Inline[] = [];
  for (const raw of c) {
    let n = raw;
    if (n.t === 'mark') {
      if (active.has(n.m)) {
        out.push(...merge(n.c, active, inLink));
        continue;
      }
      n = { ...n, c: merge(n.c, new Set([...active, n.m]), inLink) };
    } else if (n.t === 'link') {
      if (inLink) {
        out.push(...merge(n.c, active, true));
        continue;
      }
      n = { ...n, c: merge(n.c, active, true) };
    }
    const prev = out[out.length - 1];
    if (prev?.t === 'text' && n.t === 'text') prev.v = (prev.v + n.v).replace(/ {2,}/g, ' ');
    else if (prev?.t === 'mark' && n.t === 'mark' && prev.m === n.m) prev.c = merge([...prev.c, ...n.c], new Set([...active, n.m]), inLink);
    else if (prev?.t === 'link' && n.t === 'link' && prev.href === n.href && prev.title === n.title) prev.c = merge([...prev.c, ...n.c], active, true);
    else out.push(n.t === 'text' ? { ...n } : n);
  }
  return out;
}

/** 줄바꿈 정리: 블록 경계에서 생긴 부드러운 줄바꿈은 하나로, 앞뒤 줄바꿈은 버린다 */
function breaks(c: Inline[]): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  while (i < c.length) {
    const n = c[i];
    if (n.t !== 'br') {
      out.push(n.t === 'mark' || n.t === 'link' ? { ...n, c: breaks(n.c) } : n);
      i++;
      continue;
    }
    // 이어진 줄바꿈 묶음 (사이의 공백 글은 무시)
    const run: Soft[] = [];
    while (i < c.length && (c[i].t === 'br' || (c[i].t === 'text' && !(c[i] as { v: string }).v.trim()))) {
      if (c[i].t === 'br') run.push(c[i] as Soft);
      i++;
    }
    const hard = run.filter((b) => !b.soft).length;
    for (let k = 0; k < (hard || 1); k++) out.push({ t: 'br' });
  }
  while (out[0]?.t === 'br' || (out[0]?.t === 'text' && !out[0].v.trim())) out.shift();
  while (out.length && (out[out.length - 1].t === 'br' || (out[out.length - 1].t === 'text' && !(out[out.length - 1] as { v: string }).v.trim()))) out.pop();
  // 줄바꿈 둘레의 공백
  out.forEach((n, k) => {
    if (n.t !== 'text') return;
    if (out[k - 1]?.t === 'br') n.v = n.v.replace(/^ /, '');
    if (out[k + 1]?.t === 'br') n.v = n.v.replace(/ $/, '');
  });
  return out.filter((n) => n.t !== 'text' || n.v);
}

export function tidy(c: Inline[]): Inline[] {
  const s = splitSoft(c);
  collapse(s);
  return breaks(merge(hoist(s)));
}

const hasContent = (c: Inline[]): boolean => c.some((n) => (n.t === 'text' ? n.v.trim() !== '' : n.t === 'br' ? false : n.t === 'mark' || n.t === 'link' ? hasContent(n.c) || (n.t === 'link' && n.c.some((k) => k.t === 'img')) : true));

/** 서식 하나를 풀어 버린다 (제목 · 머리글 칸 안의 굵게) */
function unmark(c: Inline[], m: Mark): Inline[] {
  return c.flatMap((n) => (n.t === 'mark' && n.m === m ? unmark(n.c, m) : n.t === 'mark' || n.t === 'link' ? [{ ...n, c: unmark(n.c, m) }] : [n]));
}

// ── 블록 ─────────────────────────────────────────────────────

/** 글 한 무더기를 문단으로. 줄바꿈이 두 번 이상 이어지면 문단을 나눈다 */
function para(run: Inline[], out: Block[]) {
  const c = tidy(run);
  let cur: Inline[] = [];
  const push = () => {
    while (cur[cur.length - 1]?.t === 'br') cur.pop();
    while (cur[0]?.t === 'br') cur.shift();
    if (hasContent(cur)) out.push({ t: 'p', c: cur });
    cur = [];
  };
  for (let i = 0; i < c.length; i++) {
    if (c[i].t === 'br' && c[i + 1]?.t === 'br') {
      push();
      while (c[i + 1]?.t === 'br') i++;
      continue;
    }
    cur.push(c[i]);
  }
  push();
}

interface Entry {
  level: number;
  ordered: boolean;
  item: Item;
  num?: number;
}

/** 단계(level)만 적힌 목록 항목을 겹친 목록으로 */
function nest(entries: Entry[], start: number): Block {
  const root: Extract<Block, { t: 'list' }> = { t: 'list', ordered: entries[0].ordered, start, loose: false, items: [] };
  const stack: { level: number; list: Extract<Block, { t: 'list' }> }[] = [{ level: entries[0].level, list: root }];
  for (const e of entries) {
    while (stack.length > 1 && e.level < stack[stack.length - 1].level) stack.pop();
    let top = stack[stack.length - 1];
    if (e.level > top.level && top.list.items.length) {
      const sub: Extract<Block, { t: 'list' }> = { t: 'list', ordered: e.ordered, start: e.num ?? 1, loose: false, items: [] };
      top.list.items[top.list.items.length - 1].c.push(sub);
      stack.push({ level: e.level, list: sub });
      top = stack[stack.length - 1];
    }
    top.list.items.push(e.item);
  }
  return root;
}

/** 워드의 목록 문단: style="mso-list:l0 level2 lfo1" + 기호 자리표 */
function wordItem(n: El, st: St): Entry | null {
  if (n.tag !== 'p' && !HEADING.test(n.tag)) return null;
  const m = /mso-list\s*:[^;]*?level(\d+)/i.exec(n.attrs.style ?? '');
  if (!m) return null;
  let marker = '';
  const seek = (e: El): boolean => {
    for (const k of e.kids) {
      if (k.type !== 'el') continue;
      if (k.tag === 'mso-marker') return (marker = k.attrs['data-marker'] ?? ''), true;
      if (seek(k)) return true;
    }
    return false;
  };
  seek(n);
  const om = /^[([]?(\d+|[a-z]|[ivxlcdm]+)[.)\]]/i.exec(marker);
  const c: Block[] = [];
  blocks(n.kids, st, c);
  return { level: +m[1], ordered: !!om, item: { c, task: null }, num: om && /^\d+$/.test(om[1]) ? +om[1] : undefined };
}

function langOf(e: El | null): string {
  if (!e) return '';
  const d = e.attrs['data-lang'] || e.attrs['data-language'] || e.attrs['data-code-language'];
  if (d) return d.trim().toLowerCase();
  const m = /(?:^|\s)(?:language-|lang-|highlight-source-|brush:\s*)([\w+#.-]+)/i.exec(e.attrs.class ?? '');
  return m ? m[1].toLowerCase() : '';
}

/** 안의 글 그대로. 단추 · 숨긴 것은 뺀다 ("Copy code" 같은 것) */
function shownText(n: Nod): string {
  if (n.type === 'text') return n.text;
  if (n.tag === 'br') return '\n';
  if (skip(n)) return '';
  return n.kids.map(shownText).join('');
}

function findTag(e: El, tag: string): El | null {
  for (const k of e.kids) {
    if (k.type !== 'el' || skip(k)) continue;
    if (k.tag === tag) return k;
    const f = findTag(k, tag);
    if (f) return f;
  }
  return null;
}

function pre(n: El): Block {
  // 코드 블록 머리(언어 이름 · 복사 단추)를 함께 품은 pre 는 안쪽 <code> 만 (ChatGPT 따위)
  const code = findTag(n, 'code');
  const body = code && code.parent !== n ? code : n;
  const v = shownText(body).replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/^\n/, '').replace(/\s+$/, '');
  return { t: 'pre', lang: langOf(n) || langOf(code) || langOf(n.parent), v };
}

function findBox(e: El): El | null {
  for (const k of e.kids) {
    if (k.type !== 'el' || k.tag === 'ul' || k.tag === 'ol') continue;
    if (k.tag === 'input' && (k.attrs.type ?? '').toLowerCase() === 'checkbox') return k;
    const f = findBox(k);
    if (f) return f;
  }
  return null;
}

function item(li: El, st: St): Item {
  let task: boolean | null = null;
  const box = findBox(li);
  if (box) task = 'checked' in box.attrs;
  else if (li.attrs.role === 'checkbox') task = li.attrs['aria-checked'] === 'true';
  const c: Block[] = [];
  blocks(li.kids, st, c);
  return { c, task };
}

function list(n: El, st: St): Block {
  const ordered = n.tag === 'ol';
  const entries: Entry[] = [];
  let leveled = false;
  const last = () => entries[entries.length - 1];
  for (const k of n.kids) {
    if (k.type === 'text') {
      if (!k.text.trim()) continue;
      const tmp: Block[] = [];
      para([{ t: 'text', v: k.text }], tmp);
      if (entries.length) last().item.c.push(...tmp);
      else entries.push({ level: 1, ordered, item: { c: tmp, task: null } });
      continue;
    }
    if (skip(k)) continue;
    if (k.tag === 'li') {
      const lv = parseInt(k.attrs['aria-level'] ?? '', 10);
      if (lv > 1) leveled = true;
      entries.push({ level: lv > 0 ? lv : 1, ordered, item: item(k, st) });
    } else if (k.tag === 'ul' || k.tag === 'ol' || k.tag === 'menu') {
      // 목록 바로 안의 목록(구글 문서 · 손으로 짠 HTML)은 앞 항목에 붙인다
      const sub = list(k, st);
      if (entries.length) last().item.c.push(sub);
      else entries.push({ level: 1, ordered, item: { c: [sub], task: null } });
    } else {
      const tmp: Block[] = [];
      blocks([k], st, tmp);
      if (!tmp.length) continue;
      if (entries.length) last().item.c.push(...tmp);
      else entries.push({ level: 1, ordered, item: { c: tmp, task: null } });
    }
  }
  const firstLi = n.kids.find((k): k is El => k.type === 'el' && k.tag === 'li');
  const start = parseInt(n.attrs.start ?? firstLi?.attrs.value ?? '1', 10) || 1;
  if (!entries.length) return { t: 'list', ordered, start, loose: false, items: [] };
  if (leveled) {
    const min = Math.min(...entries.map((e) => e.level));
    entries.forEach((e) => (e.level -= min - 1));
    return nest(entries, start);
  }
  return { t: 'list', ordered, start, loose: false, items: entries.map((e) => e.item) };
}

function heading(n: El, level: number, st: St, out: Block[]) {
  const c = unmark(tidy(n.kids.flatMap((k) => inl(k, st))), 'strong').map((x) => (x.t === 'br' ? ({ t: 'text', v: ' ' } as Inline) : x));
  const fixed = merge(c);
  if (hasContent(fixed)) out.push({ t: 'h', level, c: fixed });
}

function table(n: El, st: St, out: Block[]) {
  const rows: { cells: El[]; head: boolean }[] = [];
  let caption: El | null = null;
  const collect = (p: El, head: boolean) => {
    let loose: El[] = [];
    for (const k of p.kids) {
      if (k.type !== 'el' || skip(k)) continue;
      if (k.tag === 'tr') rows.push({ cells: k.kids.filter((c): c is El => c.type === 'el' && (c.tag === 'td' || c.tag === 'th') && !skip(c)), head });
      else if (k.tag === 'thead') collect(k, true);
      else if (k.tag === 'tbody' || k.tag === 'tfoot') collect(k, false);
      else if (k.tag === 'caption') caption = k;
      else if (k.tag === 'td' || k.tag === 'th') loose.push(k);
    }
    if (loose.length) rows.push({ cells: loose, head }), (loose = []);
  };
  collect(n, false);
  const cells = rows.flatMap((r) => r.cells);
  const deep = (e: El): boolean => e.kids.some((k) => k.type === 'el' && (k.tag === 'table' || deep(k)));
  const layout =
    !cells.length ||
    n.attrs.role === 'presentation' ||
    n.attrs.role === 'none' ||
    cells.some(deep) ||
    cells.length === 1 ||
    ((rows.length === 1 || rows.every((r) => r.cells.length <= 1)) && cells.some((c) => hasBlock(c)));
  if (layout) {
    for (const c of cells) blocks(c.kids, st, out);
    return;
  }
  const span = (e: El, a: string) => Math.min(1000, Math.max(1, parseInt(e.attrs[a] ?? '1', 10) || 1));
  const alignOf = (e: El): Side | '' => {
    const a = (e.attrs.align ?? styleOf(e)['text-align'] ?? '').toLowerCase();
    return a === 'left' || a === 'center' || a === 'right' ? a : '';
  };
  const grid: Cell[][] = rows.map((r) =>
    r.cells.map((e) => {
      const head = e.tag === 'th' || r.head;
      const c: Block[] = [];
      blocks(e.kids, st, c);
      return { c: head ? c.map((b) => (b.t === 'p' ? { ...b, c: unmark(b.c, 'strong') } : b)) : c, head, rs: span(e, 'rowspan'), cs: span(e, 'colspan'), align: alignOf(e) };
    }),
  );
  const cap = caption ? tidy((caption as El).kids.flatMap((k) => inl(k, st))) : [];
  out.push({ t: 'table', rows: grid.filter((r) => r.length), caption: cap });
}

/** 블록을 품은 글 태그 (<a><div>…</div></a>): 서식 · 링크를 안쪽 문단마다 씌운다 */
function distribute(n: El, st: St, out: Block[]) {
  const inner: Block[] = [];
  let f: ((c: Inline[]) => Inline[]) | null = null;
  if (n.tag === 'a') {
    blocks(n.kids, st, inner);
    const href = st.o.links === 'keep' ? fixUrl(n.attrs.href ?? '', st) : '';
    const hasLink = (c: Inline[]): boolean => c.some((x) => x.t === 'link' || (x.t === 'mark' && hasLink(x.c)));
    if (href) f = (c) => (hasLink(c) ? c : [{ t: 'link', href, title: (n.attrs.title ?? '').trim(), c }]);
  } else {
    blocks(n.kids, st, inner);
    const marks = marksOf(n, false);
    if (marks.length) f = (c) => merge(wrap(marks, c));
  }
  if (f) {
    const g = f;
    const map = (bs: Block[]): Block[] => bs.map((b) => (b.t === 'p' || b.t === 'h' ? { ...b, c: g(b.c) } : b.t === 'quote' ? { ...b, c: map(b.c) } : b));
    out.push(...map(inner));
  } else out.push(...inner);
}

const orphanLists = new WeakSet<Block>();

function block(n: El, st: St, out: Block[]) {
  const tag = n.tag;
  const h = HEADING.exec(tag);
  if (h) return heading(n, +h[1], st, out);
  if (n.attrs.role === 'heading') return heading(n, Math.min(6, Math.max(1, parseInt(n.attrs['aria-level'] ?? '2', 10) || 2)), st, out);
  if (tag === 'p' && /(^|\s)MsoTitle(\s|$)/.test(n.attrs.class ?? '')) return heading(n, 1, st, out);
  switch (tag) {
    case 'pre':
      out.push(pre(n));
      return;
    case 'blockquote': {
      const c: Block[] = [];
      blocks(n.kids, st, c);
      if (c.length) out.push({ t: 'quote', c });
      return;
    }
    case 'ul':
    case 'ol':
    case 'menu': {
      const l = list(n, st);
      if (l.t === 'list' && l.items.length) out.push(l);
      return;
    }
    case 'li': {
      // 목록 밖의 항목: 이어지면 한 목록으로
      const prev = out[out.length - 1];
      if (prev && prev.t === 'list' && orphanLists.has(prev)) prev.items.push(item(n, st));
      else {
        const l: Block = { t: 'list', ordered: false, start: 1, loose: false, items: [item(n, st)] };
        orphanLists.add(l);
        out.push(l);
      }
      return;
    }
    case 'dt': {
      const c = tidy(n.kids.flatMap((k) => inl(k, st)));
      if (hasContent(c)) out.push({ t: 'p', c: merge([{ t: 'mark', m: 'strong', c }]) });
      return;
    }
    case 'table':
      table(n, st, out);
      return;
    case 'hr':
      out.push({ t: 'hr' });
      return;
    default:
      blocks(n.kids, st, out);
  }
}

function blocks(nodes: Nod[], st: St, out: Block[]) {
  let run: Inline[] = [];
  let word: Entry[] = [];
  const flushRun = () => {
    if (run.length) para(run, out);
    run = [];
  };
  const flushWord = () => {
    if (word.length) {
      const min = Math.min(...word.map((e) => e.level));
      word.forEach((e) => (e.level -= min - 1));
      out.push(nest(word, word[0].num ?? 1));
    }
    word = [];
  };
  for (const n of nodes) {
    if (n.type === 'text') {
      if (word.length && !n.text.trim()) continue;
      flushWord();
      run.push({ t: 'text', v: n.text });
      continue;
    }
    if (skip(n)) continue;
    const w = wordItem(n, st);
    if (w) {
      flushRun();
      // 같은 단계에서 번호 ↔ 기호가 바뀌면 다른 목록
      const peer = [...word].reverse().find((e) => e.level <= w.level);
      if (peer && peer.level === w.level && peer.ordered !== w.ordered && w.level === Math.min(...word.map((e) => e.level))) flushWord();
      word.push(w);
      continue;
    }
    flushWord();
    if (!isBlock(n)) {
      if (hasBlock(n)) {
        flushRun();
        distribute(n, st, out);
      } else run.push(...inl(n, st));
      continue;
    }
    flushRun();
    block(n, st, out);
  }
  flushRun();
  flushWord();
}

/** 고정폭 글꼴만 쓴 문단이 둘 이상 이어지면 (구글 문서 · 워드의 코드) 코드 블록 하나로 */
function codeParas(bs: Block[]): Block[] {
  const out: Block[] = [];
  const isCode = (b: Block) => b.t === 'p' && b.c.length > 0 && b.c.every((x) => x.t === 'code' || x.t === 'br');
  for (let i = 0; i < bs.length; i++) {
    const b = bs[i];
    if (isCode(b) && i + 1 < bs.length && isCode(bs[i + 1])) {
      const lines: string[] = [];
      while (i < bs.length && isCode(bs[i])) {
        const p = bs[i] as Extract<Block, { t: 'p' }>;
        lines.push(p.c.map((x) => (x.t === 'code' ? x.v : '\n')).join(''));
        i++;
      }
      i--;
      out.push({ t: 'pre', lang: '', v: lines.join('\n') });
      continue;
    }
    if (b.t === 'quote') out.push({ ...b, c: codeParas(b.c) });
    else if (b.t === 'list') out.push({ ...b, items: b.items.map((it) => ({ ...it, c: codeParas(it.c) })) });
    else out.push(b);
  }
  return out;
}

function countStats(root: El, stats: Stats) {
  const walk = (e: El) => {
    for (const k of e.kids) {
      if (k.type !== 'el') continue;
      if ('style' in k.attrs) stats.styles++;
      if ('class' in k.attrs) stats.classes++;
      if (k.tag === 'span' || k.tag === 'font') stats.wrappers++;
      if (skip(k) && k.tag !== 'head' && k.tag !== 'meta' && k.tag !== 'title' && k.tag !== 'base') stats.dropped++;
      walk(k);
    }
  };
  walk(root);
}

export function readHtml(html: string, o: CleanOptions = defaultClean): HtmlReading {
  const root = parseHtml(html);
  const stats: Stats = { styles: 0, classes: 0, wrappers: 0, dropped: 0, trackers: 0, redirects: 0, localImages: 0 };
  countStats(root, stats);
  let base = o.base.trim();
  if (base && !/^[a-z][a-z0-9+.-]*:/i.test(base)) base = 'https://' + base;
  if (!base) base = /<base\b[^>]*\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(html)?.[1] ?? '';
  try {
    if (base) new URL(base);
  } catch {
    base = '';
  }
  const st: St = { o, stats, base, inLink: 0 };
  const doc: Block[] = [];
  blocks(root.kids, st, doc);
  return { doc: codeParas(doc), source: detectSource(html), stats, base };
}
