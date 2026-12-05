// 뼈대 → 마크다운(GFM) · 깨끗한 HTML · 일반 글 · Jira/Confluence 위키.
import { plain, shiftHeadings, type Block, type Cell, type Doc, type Inline, type Item, type Mark } from './ast';
import { strWidth } from '../table/grid';

export type Format = 'markdown' | 'html' | 'rich' | 'text' | 'jira';

export const FORMATS: { id: Format; name: string; where: string; ext: string; mime: string }[] = [
  { id: 'markdown', name: '마크다운', where: 'GitHub · Notion · Obsidian · 블로그 · README · ChatGPT', ext: 'md', mime: 'text/markdown' },
  { id: 'html', name: '깨끗한 HTML', where: 'style · class 없이 뜻있는 태그만. 블로그 · CMS · 메일 본문 소스', ext: 'html', mime: 'text/html' },
  { id: 'rich', name: '서식 있는 글', where: '복사해서 메일 · 워드 · 한글 · 구글 문서에 그대로 붙입니다 (지저분한 글꼴 · 색은 빼고)', ext: 'html', mime: 'text/html' },
  { id: 'text', name: '일반 글', where: '서식 없이 글만. 메신저 · 메모장 · 문자', ext: 'txt', mime: 'text/plain' },
  { id: 'jira', name: 'Jira · Confluence', where: 'Jira 설명 · 댓글, Confluence 위키 마크업', ext: 'txt', mime: 'text/plain' },
];
export const formatById = new Map(FORMATS.map((f) => [f.id, f]));

export interface WriteOptions {
  /** 가장 큰 제목을 몇 단계로 (0 이면 그대로) */
  headingTop: 0 | 1 | 2;
  heading: 'atx' | 'setext';
  bullet: '-' | '*' | '+';
  em: '*' | '_';
  strong: '**' | '__';
  links: 'inline' | 'reference';
  br: 'spaces' | 'backslash' | 'html';
  /** 마크다운에서 표를: GFM 표로 / HTML 그대로 */
  table: 'gfm' | 'html';
  /** GFM 표 칸 너비 맞추기 */
  pad: boolean;
  /** 일반 글: 링크 주소를 괄호로 붙인다 */
  textUrls: boolean;
}

export const defaultWrite: WriteOptions = {
  headingTop: 0,
  heading: 'atx',
  bullet: '-',
  em: '*',
  strong: '**',
  links: 'inline',
  br: 'backslash',
  table: 'gfm',
  pad: true,
  textUrls: true,
};

/** 링크 · 그림 주소로 쓸 수 있는 것만 (javascript: 따위는 버린다) */
export function safeUrl(u: string, image = false): string {
  const s = u.replace(/[\u0000-\u001f\u007f\s]+/g, (m) => (/\s/.test(m) && !/[\u0000-\u001f]/.test(m) ? '%20' : ''));
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  if (!m) return s;
  const scheme = m[1].toLowerCase();
  if (['http', 'https', 'mailto', 'tel', 'ftp', 'sms'].includes(scheme)) return s;
  if (image && scheme === 'data' && /^data:image\/(png|jpe?g|gif|webp|avif|bmp);/i.test(s)) return s;
  return '';
}

/** 합친 칸을 놓아 네모난 표로. 덮인 자리는 null */
export function place(rows: Cell[][]): (Cell | null)[][] {
  const taken: boolean[][] = [];
  const out: (Cell | null)[][] = [];
  let width = 0;
  rows.forEach((row, r) => {
    let c = 0;
    out[r] ??= [];
    for (const cell of row) {
      while (taken[r]?.[c]) c++;
      const rs = Math.min(cell.rs, rows.length - r);
      for (let i = r; i < r + rs; i++) for (let j = c; j < c + cell.cs; j++) ((taken[i] ??= [])[j] = true), ((out[i] ??= [])[j] = null);
      out[r][c] = cell;
      c += cell.cs;
      width = Math.max(width, c);
    }
  });
  return out.map((row) => Array.from({ length: width }, (_, c) => row[c] ?? null));
}

// ── 마크다운 ─────────────────────────────────────────────────

const LETTER = /[\p{L}\p{N}]/u;
const PUNCT = /[!-/:-@[-`{-~\p{P}\p{S}]/u;

function escMd(s: string, table: boolean): string {
  let r = s
    .replace(/\\(?=[!-/:-@[-`{-~]|$)/g, '\\\\')
    .replace(/[`*[\]]/g, '\\$&')
    .replace(/<(?=[a-zA-Z/!?])/g, '\\<')
    .replace(/&(?=#?[a-zA-Z0-9]+;)/g, '\\&');
  r = r.replace(/_/g, (_, off: number, str: string) => (LETTER.test(str[off - 1] ?? '') && LETTER.test(str[off + 1] ?? '') ? '_' : '\\_'));
  if ((r.match(/~/g)?.length ?? 0) >= 2) r = r.replace(/~/g, '\\~');
  if (table) r = r.replace(/\|/g, '\\|');
  return r;
}

function codeSpan(v: string): string {
  const runs = v.match(/`+/g) ?? [];
  const n = Math.max(0, ...runs.map((x) => x.length)) + 1;
  const f = '`'.repeat(n);
  const pad = v.startsWith('`') || v.endsWith('`') || (/^ .* $/.test(v) && v.trim() !== '') ? ' ' : '';
  return f + pad + v + pad + f;
}

function dest(u: string): string {
  let s = u.replace(/ /g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E');
  const open = (s.match(/\(/g) ?? []).length;
  const close = (s.match(/\)/g) ?? []).length;
  if (open !== close) s = s.replace(/\(/g, '%28').replace(/\)/g, '%29');
  return s;
}
const mdTitle = (t: string) => (t ? ` "${t.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : '');

interface MdCtx {
  o: WriteOptions;
  refs: Map<string, number>;
  refList: string[];
}

interface Ictx {
  table?: boolean;
  heading?: boolean;
}

function inlineMd(c: Inline[], x: MdCtx, ic: Ictx = {}): string {
  type Part = string | { m: Mark; inner: string };
  const parts: Part[] = c.map((n): Part => {
    switch (n.t) {
      case 'text':
        return escMd(ic.heading || ic.table ? n.v.replace(/\n/g, ' ') : n.v, !!ic.table);
      case 'code':
        return codeSpan(n.v);
      case 'br':
        return ic.heading ? ' ' : ic.table ? '<br>' : x.o.br === 'spaces' ? '  \n' : x.o.br === 'html' ? '<br>\n' : '\\\n';
      case 'img': {
        const src = safeUrl(n.src, true);
        return src ? `![${escMd(n.alt, !!ic.table)}](${dest(src)}${mdTitle(n.title)})` : escMd(n.alt, !!ic.table);
      }
      case 'link': {
        const href = safeUrl(n.href);
        let text = inlineMd(n.c, x, ic);
        if (!href) return text;
        if (!text.trim()) text = escMd(href, !!ic.table);
        if (plain(n.c) === n.href && /^(https?|ftp):\/\/[^\s<>]+$/i.test(href) && !n.title) return `<${href}>`;
        if (/^mailto:/i.test(href) && plain(n.c) === href.slice(7) && !n.title) return `<${href.slice(7)}>`;
        if (x.o.links === 'reference') {
          const key = `${href}\u0000${n.title}`;
          let k = x.refs.get(key);
          if (!k) {
            k = x.refs.size + 1;
            x.refs.set(key, k);
            x.refList.push(`[${k}]: ${dest(href)}${mdTitle(n.title)}`);
          }
          return `[${text}][${k}]`;
        }
        return `[${text}](${dest(href)}${mdTitle(n.title)})`;
      }
      case 'mark': {
        const inner = inlineMd(n.c, x, ic);
        if (n.m === 'u' || n.m === 'mark') return inner;
        if (n.m === 'sup' || n.m === 'sub') return `<${n.m}>${inner}</${n.m}>`;
        return { m: n.m, inner };
      }
    }
  });
  // 강조 표시가 마크다운으로 제대로 열리고 닫히는지 보고, 안 되면 HTML 태그로
  let out = '';
  parts.forEach((p, k) => {
    if (typeof p === 'string') return void (out += p);
    const { m, inner } = p;
    if (!inner) return;
    const next = parts[k + 1];
    const nextCh = typeof next === 'string' ? (next[0] ?? '') : next ? '*' : '';
    const prevCh = out[out.length - 1] ?? '';
    const first = inner[0];
    const last = inner[inner.length - 1];
    const ws = (ch: string) => !ch || /\s/.test(ch);
    const pn = (ch: string) => !!ch && PUNCT.test(ch);
    const leftOk = !ws(first) && (!pn(first) || ws(prevCh) || pn(prevCh));
    const rightOk = !ws(last) && (!pn(last) || ws(nextCh) || pn(nextCh));
    let d = m === 'strong' ? x.o.strong : m === 'em' ? x.o.em : '~~';
    // _ 는 낱말 가운데에서 못 쓴다
    if (d[0] === '_' && (LETTER.test(prevCh) || LETTER.test(nextCh))) d = d.replace(/_/g, '*');
    if (leftOk && rightOk && !inner.includes('\n')) out += d + inner + d;
    else {
      const tag = m === 'strong' ? 'strong' : m === 'em' ? 'em' : 'del';
      out += `<${tag}>${inner}</${tag}>`;
    }
  });
  return out;
}

/** 줄 첫머리에서 블록으로 읽힐 글자를 막는다 */
function guardLines(s: string): string {
  return s
    .split('\n')
    .map((l) =>
      l
        .replace(/^(\s*)(#{1,6})(?=\s|$)/, '$1\\$2')
        .replace(/^(\s*)>/, '$1\\>')
        .replace(/^(\s*)([-+])(?=\s)/, '$1\\$2')
        .replace(/^(\s*)(\d{1,9})([.)])(?=\s|$)/, '$1$2\\$3')
        .replace(/^(\s*)([=-])(?=\2*\s*$)/, '$1\\$2')
        .replace(/^(\s*)~~~/, '$1\\~~~'),
    )
    .join('\n');
}

const indent = (s: string, pad: string, firstPad = pad) =>
  s
    .split('\n')
    .map((l, i) => (l ? (i ? pad : firstPad) + l : l))
    .join('\n');

function cellMd(cell: Cell | null, x: MdCtx): string {
  if (!cell) return '';
  const lines: string[] = [];
  const walk = (bs: Block[], prefix = '') => {
    for (const b of bs) {
      if (b.t === 'p' || b.t === 'h') lines.push(prefix + inlineMd(b.c, x, { table: true }));
      else if (b.t === 'pre') lines.push(...b.v.split('\n').map((l) => codeSpan(l).replace(/\|/g, '\\|')));
      else if (b.t === 'quote') walk(b.c, prefix);
      else if (b.t === 'list') b.items.forEach((it, i) => walk(it.c, `${b.ordered ? `${b.start + i}.` : '•'} `));
      else if (b.t === 'table') lines.push(escMd(b.rows.map((r) => r.map((c) => c.c.map((k) => (k.t === 'p' ? plain(k.c) : '')).join(' ')).join(' ')).join(' '), true));
    }
  };
  walk(cell.c);
  return lines.filter(Boolean).join('<br>');
}

function padTo(s: string, w: number, a: string): string {
  const gap = Math.max(0, w - strWidth(s));
  if (a === 'right') return ' '.repeat(gap) + s;
  if (a === 'center') return ' '.repeat(Math.floor(gap / 2)) + s + ' '.repeat(Math.ceil(gap / 2));
  return s + ' '.repeat(gap);
}

function tableMd(b: Extract<Block, { t: 'table' }>, x: MdCtx): string {
  const g = place(b.rows);
  if (!g.length || !g[0].length) return '';
  const w = g[0].length;
  const text = g.map((r) => r.map((c) => cellMd(c, x)));
  const aligns = Array.from({ length: w }, (_, c) => {
    const seen = g.slice(1).map((r) => r[c]?.align).filter((a) => a);
    return seen.length && seen.every((a) => a === seen[0]) ? seen[0]! : '';
  });
  const widths = Array.from({ length: w }, (_, c) => (x.o.pad ? Math.max(3, ...text.map((r) => strWidth(r[c]))) : 3));
  const line = (r: string[]) => `| ${r.map((s, c) => (x.o.pad ? padTo(s, widths[c], aligns[c]) : s)).join(' | ')} |`;
  const rule = widths.map((n, c) => {
    const a = aligns[c];
    const dash = '-'.repeat(Math.max(1, n - (a === 'center' ? 2 : a === 'right' || a === 'left' ? 1 : 0)));
    return a === 'center' ? `:${dash}:` : a === 'right' ? `${dash}:` : a === 'left' ? `:${dash}` : dash;
  });
  const out = [line(text[0]), `| ${rule.join(' | ')} |`, ...text.slice(1).map(line)].join('\n');
  return b.caption.length ? `${guardLines(inlineMd(b.caption, x))}\n\n${out}` : out;
}

function listMd(b: Extract<Block, { t: 'list' }>, x: MdCtx, alt: boolean): string {
  const loose = b.loose || b.items.some((it) => it.c.filter((k) => k.t !== 'list').length > 1);
  const bullet = alt ? (x.o.bullet === '-' ? '*' : '-') : x.o.bullet;
  const delim = alt ? ')' : '.';
  return b.items
    .map((it: Item, i) => {
      const marker = b.ordered ? `${b.start + i}${delim}` : bullet;
      const task = it.task === null ? '' : `[${it.task ? 'x' : ' '}] `;
      const body = blocksMd(it.c, x, !loose);
      const pad = ' '.repeat(marker.length + 1);
      if (!body) return marker + (task ? ' ' + task.trimEnd() : '');
      return indent(body, pad, marker + ' ' + task);
    })
    .join(loose ? '\n\n' : '\n');
}

function blockMd(b: Block, x: MdCtx, alt: boolean): string {
  switch (b.t) {
    case 'p':
      return guardLines(inlineMd(b.c, x));
    case 'h': {
      const t = inlineMd(b.c, x, { heading: true }).trim();
      if (x.o.heading === 'setext' && b.level <= 2) return `${guardLines(t)}\n${(b.level === 1 ? '=' : '-').repeat(Math.max(3, strWidth(t)))}`;
      return `${'#'.repeat(b.level)} ${t.replace(/#+$/, (m) => '\\' + m)}`;
    }
    case 'pre': {
      const runs = b.v.match(/^ {0,3}(`{3,}|~{3,})/gm) ?? [];
      const n = Math.max(3, ...runs.map((r) => r.trim().length + 1));
      const f = '`'.repeat(n);
      return `${f}${b.lang}\n${b.v}\n${f}`;
    }
    case 'quote': {
      const inner = blocksMd(b.c, x, false);
      return inner
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n');
    }
    case 'list':
      return listMd(b, x, alt);
    case 'hr':
      return '---';
    case 'table':
      return x.o.table === 'html' ? blockHtml(b, { mode: 'html' }, 0) : tableMd(b, x);
  }
}

function blocksMd(bs: Block[], x: MdCtx, tight: boolean): string {
  let out = '';
  let prev: Block | null = null;
  let alt = false;
  for (const b of bs) {
    // 같은 종류 목록이 붙어 있으면 기호를 바꿔 따로 읽히게
    alt = b.t === 'list' && prev?.t === 'list' && prev.ordered === b.ordered ? !alt : false;
    const s = blockMd(b, x, alt);
    if (!s) continue;
    if (out) out += tight && b.t === 'list' && prev?.t === 'p' ? '\n' : '\n\n';
    out += s;
    prev = b;
  }
  return out;
}

export function toMarkdown(doc: Doc, o: WriteOptions = defaultWrite): string {
  const x: MdCtx = { o, refs: new Map(), refList: [] };
  let s = blocksMd(shiftHeadings(doc, o.headingTop), x, false);
  if (x.refList.length) s += '\n\n' + x.refList.join('\n');
  return s ? s + '\n' : '';
}

// ── HTML ─────────────────────────────────────────────────────

/** html: 깨끗한 소스, rich: 메일 · 워드에 붙일 것(표 테두리만 style 로), preview: 화면에 보일 것 (밖의 그림은 막혀 있어 자리표로) */
type HtmlMode = 'html' | 'rich' | 'preview';
interface Hctx {
  mode: HtmlMode;
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const MARK_TAG: Record<Mark, string> = { strong: 'strong', em: 'em', del: 'del', u: 'u', sup: 'sup', sub: 'sub', mark: 'mark' };

function inlineHtml(c: Inline[], h: Hctx): string {
  return c
    .map((n) => {
      switch (n.t) {
        case 'text':
          return esc(n.v);
        case 'code':
          return h.mode === 'rich' ? `<code style="font-family:Consolas,Menlo,monospace;background:#f1f3f5;padding:1px 4px;border-radius:3px">${esc(n.v)}</code>` : `<code>${esc(n.v)}</code>`;
        case 'br':
          return '<br>';
        case 'img': {
          const src = safeUrl(n.src, true);
          if (!src) return esc(n.alt);
          if (h.mode === 'preview' && !/^data:/i.test(src)) return `<span class="ph" title="${esc(src)}">🖼 ${esc(n.alt || '그림')}</span>`;
          return `<img src="${esc(src)}" alt="${esc(n.alt)}"${n.title ? ` title="${esc(n.title)}"` : ''}>`;
        }
        case 'link': {
          const href = safeUrl(n.href);
          const inner = inlineHtml(n.c, h) || esc(n.href);
          if (!href) return inner;
          const extra = h.mode === 'preview' ? ' target="_blank" rel="noopener noreferrer"' : '';
          return `<a href="${esc(href)}"${n.title ? ` title="${esc(n.title)}"` : ''}${extra}>${inner}</a>`;
        }
        case 'mark': {
          const t = MARK_TAG[n.m];
          return `<${t}>${inlineHtml(n.c, h)}</${t}>`;
        }
      }
    })
    .join('');
}

const PAD = '  ';

function itemHtml(it: Item, loose: boolean, h: Hctx, depth: number): string {
  const ind = PAD.repeat(depth);
  const box = it.task === null ? '' : h.mode === 'html' ? `<input type="checkbox" disabled${it.task ? ' checked' : ''}> ` : it.task ? '☑ ' : '☐ ';
  const [first, ...rest] = it.c;
  if (!loose && first?.t === 'p') {
    const head = `${ind}<li>${box}${inlineHtml(first.c, h)}`;
    if (!rest.length) return head + '</li>';
    return `${head}\n${rest.map((b) => blockHtml(b, h, depth + 1)).join('\n')}\n${ind}</li>`;
  }
  if (!it.c.length) return `${ind}<li>${box.trim()}</li>`;
  const body = it.c.map((b) => blockHtml(b, h, depth + 1)).join('\n');
  return `${ind}<li>${box ? box.trim() : ''}\n${body}\n${ind}</li>`;
}

const TABLE_STYLE = 'border-collapse:collapse';
const CELL_STYLE = 'border:1px solid #bbb;padding:4px 8px;vertical-align:top';

function blockHtml(b: Block, h: Hctx, depth: number): string {
  const ind = PAD.repeat(depth);
  switch (b.t) {
    case 'p':
      return `${ind}<p>${inlineHtml(b.c, h)}</p>`;
    case 'h':
      return `${ind}<h${b.level}>${inlineHtml(b.c, h)}</h${b.level}>`;
    case 'pre': {
      const cls = b.lang ? ` class="language-${esc(b.lang)}"` : '';
      const style = h.mode === 'rich' ? ' style="font-family:Consolas,Menlo,monospace;background:#f6f8fa;padding:10px 12px;border-radius:6px;white-space:pre-wrap"' : '';
      return `${ind}<pre${style}><code${cls}>${esc(b.v)}</code></pre>`;
    }
    case 'quote': {
      const style = h.mode === 'rich' ? ' style="margin:0 0 0 4px;padding:0 0 0 12px;border-left:3px solid #ccc;color:#555"' : '';
      return `${ind}<blockquote${style}>\n${b.c.map((k) => blockHtml(k, h, depth + 1)).join('\n')}\n${ind}</blockquote>`;
    }
    case 'list': {
      const loose = b.loose || b.items.some((it) => it.c.filter((k) => k.t !== 'list').length > 1);
      const tag = b.ordered ? 'ol' : 'ul';
      const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
      return `${ind}<${tag}${start}>\n${b.items.map((it) => itemHtml(it, loose, h, depth + 1)).join('\n')}\n${ind}</${tag}>`;
    }
    case 'hr':
      return `${ind}<hr>`;
    case 'table': {
      const styled = h.mode !== 'html';
      const out: string[] = [`${ind}<table${styled ? ` style="${TABLE_STYLE}"` : ''}>`];
      if (b.caption.length) out.push(`${ind}${PAD}<caption>${inlineHtml(b.caption, h)}</caption>`);
      let headRows = 0;
      while (headRows < b.rows.length && b.rows[headRows].length && b.rows[headRows].every((c) => c.head)) headRows++;
      if (headRows === b.rows.length) headRows = 0;
      const row = (r: Cell[], d: number) => {
        const cells = r.map((c) => {
          const tag = c.head ? 'th' : 'td';
          const attrs = [c.rs > 1 ? ` rowspan="${c.rs}"` : '', c.cs > 1 ? ` colspan="${c.cs}"` : ''];
          const style = [styled ? CELL_STYLE : '', c.align && c.align !== 'left' ? `text-align:${c.align}` : '', styled && c.head ? 'background:#f3f4f6' : ''].filter(Boolean).join(';');
          const body = c.c.length === 1 && c.c[0].t === 'p' ? inlineHtml(c.c[0].c, h) : c.c.length ? '\n' + c.c.map((k) => blockHtml(k, h, d + 2)).join('\n') + `\n${PAD.repeat(d + 1)}` : '';
          return `${PAD.repeat(d + 1)}<${tag}${attrs.join('')}${style ? ` style="${style}"` : ''}>${body}</${tag}>`;
        });
        return `${PAD.repeat(d)}<tr>\n${cells.join('\n')}\n${PAD.repeat(d)}</tr>`;
      };
      if (headRows) {
        out.push(`${ind}${PAD}<thead>`, ...b.rows.slice(0, headRows).map((r) => row(r, depth + 2)), `${ind}${PAD}</thead>`);
      }
      out.push(`${ind}${PAD}<tbody>`, ...b.rows.slice(headRows).map((r) => row(r, depth + 2)), `${ind}${PAD}</tbody>`, `${ind}</table>`);
      return out.join('\n');
    }
  }
}

export function toHtml(doc: Doc, o: WriteOptions = defaultWrite, mode: HtmlMode = 'html'): string {
  const s = shiftHeadings(doc, o.headingTop)
    .map((b) => blockHtml(b, { mode }, 0))
    .join('\n');
  return s ? s + '\n' : '';
}

// ── 일반 글 ──────────────────────────────────────────────────

function inlineText(c: Inline[], o: WriteOptions): string {
  return c
    .map((n) => {
      switch (n.t) {
        case 'text':
        case 'code':
          return n.v;
        case 'br':
          return '\n';
        case 'img':
          return n.alt ? `[${n.alt}]` : '';
        case 'link': {
          const t = inlineText(n.c, o);
          const href = n.href.replace(/^mailto:/i, '');
          if (!o.textUrls || !t.trim()) return t || href;
          return t === href || t === n.href ? t : `${t} (${href})`;
        }
        case 'mark':
          return inlineText(n.c, o);
      }
    })
    .join('');
}

const BULLETS = ['•', '◦', '▪'];

function blockText(b: Block, o: WriteOptions, depth: number): string {
  switch (b.t) {
    case 'p':
    case 'h':
      return inlineText(b.c, o);
    case 'pre':
      return b.v;
    case 'quote':
      return blocksText(b.c, o, depth)
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n');
    case 'list':
      return b.items
        .map((it, i) => {
          const marker = (b.ordered ? `${b.start + i}.` : BULLETS[depth % BULLETS.length]) + ' ' + (it.task === null ? '' : it.task ? '☑ ' : '☐ ');
          const body = blocksText(it.c, o, depth + 1, true);
          return indent(body, ' '.repeat(strWidth(marker)), marker) || marker.trim();
        })
        .join('\n');
    case 'hr':
      return '────────────';
    case 'table':
      return place(b.rows)
        .map((r) => r.map((c) => (c ? c.c.map((k) => blockText(k, o, 0).replace(/\s*\n\s*/g, ' ')).join(' ') : '')).join('\t'))
        .join('\n');
  }
}

function blocksText(bs: Block[], o: WriteOptions, depth: number, tight = false): string {
  return bs
    .map((b) => blockText(b, o, depth))
    .filter(Boolean)
    .join(tight ? '\n' : '\n\n');
}

export function toText(doc: Doc, o: WriteOptions = defaultWrite): string {
  const s = blocksText(doc, o, 0);
  return s ? s + '\n' : '';
}

// ── Jira · Confluence 위키 ────────────────────────────────────

const JIRA_MARK: Partial<Record<Mark, string>> = { strong: '*', em: '_', del: '-', u: '+', sup: '^', sub: '~' };

function escJira(s: string, table: boolean): string {
  let r = s.replace(/[{}[\]]/g, '\\$&');
  // 서식으로 읽힐 수 있는 자리의 기호만
  r = r.replace(/(^|[\s(])([*_+^~-])(?=[^\s*_+^~-])/g, '$1\\$2').replace(/([^\s\\])([*_+^~])(?=$|[\s).,!?:;])/g, '$1\\$2');
  r = r.replace(/\?\?/g, '\\?\\?');
  if (table) r = r.replace(/\|/g, '\\|');
  return r;
}

function inlineJira(c: Inline[], table: boolean): string {
  let out = '';
  c.forEach((n, k) => {
    switch (n.t) {
      case 'text':
        out += escJira(n.v, table);
        break;
      case 'code':
        out += `{{${n.v.replace(/[{}]/g, '\\$&')}}}`;
        break;
      case 'br':
        out += table ? ' \\\\ ' : '\n';
        break;
      case 'img': {
        const src = safeUrl(n.src, true);
        out += src && !/^data:/i.test(src) ? `!${src}${n.alt ? `|alt=${n.alt.replace(/[|!,]/g, ' ')}` : ''}!` : escJira(n.alt, table);
        break;
      }
      case 'link': {
        const href = safeUrl(n.href);
        const t = inlineJira(n.c, table);
        out += !href ? t : plain(n.c) === n.href || !t.trim() ? `[${href}]` : `[${t.replace(/\|/g, '\\|')}|${href}]`;
        break;
      }
      case 'mark': {
        const inner = inlineJira(n.c, table);
        const d = JIRA_MARK[n.m];
        if (!d || !inner.trim()) {
          out += inner;
          break;
        }
        // 낱말 가운데에서는 {*}굵게{*} 처럼 중괄호로
        const prev = out[out.length - 1] ?? '';
        const nx = c[k + 1];
        const nextCh = nx?.t === 'text' ? (nx.v[0] ?? '') : '';
        const mid = LETTER.test(prev) || LETTER.test(nextCh);
        out += mid ? `{${d}}${inner}{${d}}` : d + inner + d;
        break;
      }
    }
  });
  return out;
}

const guardJira = (s: string) =>
  s
    .split('\n')
    .map((l) => l.replace(/^(\s*)([*#-]+)(?=\s)/, (_, a: string, b: string) => a + b.replace(/./g, '\\$&')).replace(/^(\s*)(h[1-6]|bq)\./, '$1$2\\.'))
    .join('\n');

function listJira(b: Extract<Block, { t: 'list' }>, prefix: string): string {
  const me = prefix + (b.ordered ? '#' : '*');
  const lines: string[] = [];
  for (const it of b.items) {
    const text: string[] = [];
    const subs: string[] = [];
    for (const k of it.c) {
      if (k.t === 'list') subs.push(listJira(k, me));
      else text.push(blockJira(k, me).replace(/\n/g, ' \\\\ '));
    }
    const task = it.task === null ? '' : it.task ? '(/) ' : '(x) ';
    lines.push(`${me} ${task}${text.join(' \\\\ ')}`.trimEnd(), ...subs);
  }
  return lines.join('\n');
}

function blockJira(b: Block, listPrefix = ''): string {
  switch (b.t) {
    case 'p':
      return listPrefix ? inlineJira(b.c, false) : guardJira(inlineJira(b.c, false));
    case 'h':
      return `h${b.level}. ${inlineJira(b.c, false).replace(/\n/g, ' ')}`;
    case 'pre':
      return `{code${b.lang ? `:${b.lang}` : ''}}\n${b.v}\n{code}`;
    case 'quote':
      return `{quote}\n${b.c.map((k) => blockJira(k)).join('\n\n')}\n{quote}`;
    case 'list':
      return listJira(b, '');
    case 'hr':
      return '----';
    case 'table': {
      const g = place(b.rows);
      return g
        .map((r, ri) => {
          const head = ri === 0 && r.some((c) => c?.head);
          const sep = head ? '||' : '|';
          const cells = r.map((c) => (c ? c.c.map((k) => (k.t === 'p' || k.t === 'h' ? inlineJira(k.c, true) : k.t === 'pre' ? `{{${k.v.replace(/\n/g, ' ')}}}` : plain(k.t === 'list' ? k.items.flatMap((it) => it.c.flatMap((x) => (x.t === 'p' ? x.c : []))) : []))).join(' \\\\ ') : '') || ' ');
          return sep + cells.join(sep) + sep;
        })
        .join('\n');
    }
  }
}

export function toJira(doc: Doc, o: WriteOptions = defaultWrite): string {
  const s = shiftHeadings(doc, o.headingTop)
    .map((b) => blockJira(b))
    .filter(Boolean)
    .join('\n\n');
  return s ? s + '\n' : '';
}

export function write(doc: Doc, f: Format, o: WriteOptions = defaultWrite): string {
  switch (f) {
    case 'markdown':
      return toMarkdown(doc, o);
    case 'html':
      return toHtml(doc, o, 'html');
    case 'rich':
      return toHtml(doc, o, 'rich');
    case 'text':
      return toText(doc, o);
    case 'jira':
      return toJira(doc, o);
  }
}
