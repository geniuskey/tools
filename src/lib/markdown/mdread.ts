// 마크다운(GFM) → 뼈대. 마크다운을 붙여넣으면 깨끗한 HTML · 서식 있는 글 · Jira 로 바꿀 수 있게.
// CommonMark 를 모두 따르지는 않지만 흔히 쓰는 것은 다 읽는다: 제목 · 목록(겹침 · 할 일) · 인용 · 코드 · 표 · 링크 · 참조 링크 · 그림 · 강조.
// 한글 바로 옆의 **굵게** 도 굵게 읽는다 (CommonMark 는 '"말"**은' 처럼 문장 부호 뒤에서 못 닫는다).
import type { Block, Cell, Inline, Item, Side } from './ast';

export interface MdOptions {
  /** 문단 안의 한 줄 바꿈을 줄바꿈으로 (일반 글) */
  breaks: boolean;
  /** HTML 덩어리를 읽는 법 (clean.ts 를 넘겨받는다) */
  html?: (s: string) => Block[];
}

type Defs = Map<string, { href: string; title: string }>;

const normLabel = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

// ── 블록 ─────────────────────────────────────────────────────

const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^( {0,3})(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/;
const QUOTE = /^ {0,3}> ?/;
const LIST = /^( {0,3})([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*)|[ \t]*$)/;
const DELIM_ROW = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const DEF = /^ {0,3}\[([^\]]+)\]:\s*<?(\S+?)>?(?:\s+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?\s*$/;
const HTML_BLOCK = /^ {0,3}<(\/?)(div|table|p|ul|ol|li|h[1-6]|blockquote|pre|details|summary|section|article|figure|dl|hr|img|br|center)\b/i;

const indentOf = (l: string) => {
  let n = 0;
  for (const ch of l) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 4 - (n % 4);
    else break;
  }
  return n;
};
/** 앞 공백 n 칸을 걷는다 (탭은 4칸으로) */
function dedent(l: string, n: number): string {
  let col = 0;
  let i = 0;
  while (i < l.length && col < n) {
    if (l[i] === ' ') col++;
    else if (l[i] === '\t') col += 4 - (col % 4);
    else break;
    i++;
  }
  return (col > n ? ' '.repeat(col - n) : '') + l.slice(i);
}
const blank = (l: string) => !l.trim();

function startsBlock(l: string): boolean {
  return ATX.test(l) || HR.test(l) || FENCE.test(l) || QUOTE.test(l) || (LIST.test(l) && !!LIST.exec(l)?.[4]?.trim()) || HTML_BLOCK.test(l);
}

function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  const out: string[] = [];
  let cur = '';
  let code = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '\\' && t[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '`') code = code ? 0 : 1;
    if (ch === '|' && !code) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

class Reader {
  defs: Defs = new Map();
  constructor(private o: MdOptions) {}

  blocks(lines: string[]): Block[] {
    const out: Block[] = [];
    let i = 0;
    while (i < lines.length) {
      const l = lines[i];
      if (blank(l)) {
        i++;
        continue;
      }
      let m: RegExpExecArray | null;
      if ((m = FENCE.exec(l))) {
        const fence = m[2];
        const ind = m[1].length;
        const body: string[] = [];
        i++;
        while (i < lines.length && !new RegExp(`^ {0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`).test(lines[i])) body.push(dedent(lines[i++], ind));
        i++;
        out.push({ t: 'pre', lang: m[3].toLowerCase(), v: body.join('\n') });
        continue;
      }
      if ((m = ATX.exec(l))) {
        out.push({ t: 'h', level: m[1].length, c: this.inline(m[2] ?? '') });
        i++;
        continue;
      }
      if (HR.test(l)) {
        out.push({ t: 'hr' });
        i++;
        continue;
      }
      if (QUOTE.test(l)) {
        const body: string[] = [];
        while (i < lines.length && !blank(lines[i]) && (QUOTE.test(lines[i]) || (body.length && !startsBlock(lines[i])))) body.push(lines[i++].replace(QUOTE, ''));
        out.push({ t: 'quote', c: this.blocks(body) });
        continue;
      }
      if (LIST.test(l)) {
        i = this.list(lines, i, out);
        continue;
      }
      if (indentOf(l) >= 4) {
        const body: string[] = [];
        while (i < lines.length && (indentOf(lines[i]) >= 4 || blank(lines[i]))) body.push(dedent(lines[i++], 4));
        while (body.length && blank(body[body.length - 1])) body.pop();
        out.push({ t: 'pre', lang: '', v: body.join('\n') });
        continue;
      }
      if (l.includes('|') && i + 1 < lines.length && DELIM_ROW.test(lines[i + 1]) && lines[i + 1].includes('-')) {
        const head = splitRow(l);
        const aligns: (Side | '')[] = splitRow(lines[i + 1]).map((c) => {
          const a = c.startsWith(':');
          const b = c.endsWith(':');
          return a && b ? 'center' : b ? 'right' : a ? 'left' : '';
        });
        if (head.length === aligns.length || aligns.length > 1) {
          const rows: Cell[][] = [head.map((s, c) => this.cell(s, true, aligns[c] ?? ''))];
          i += 2;
          while (i < lines.length && !blank(lines[i]) && lines[i].includes('|')) {
            const r = splitRow(lines[i++]);
            rows.push(Array.from({ length: head.length }, (_, c) => this.cell(r[c] ?? '', false, aligns[c] ?? '')));
          }
          out.push({ t: 'table', rows, caption: [] });
          continue;
        }
      }
      if (HTML_BLOCK.test(l) && this.o.html) {
        const body: string[] = [];
        while (i < lines.length && !blank(lines[i])) body.push(lines[i++]);
        out.push(...this.o.html(body.join('\n')));
        continue;
      }
      // 문단 (참조 정의 · 겹줄 제목 포함)
      const body: string[] = [];
      while (i < lines.length && !blank(lines[i])) {
        const cur = lines[i];
        if (body.length && /^ {0,3}(=+|-+)\s*$/.test(cur)) {
          out.push({ t: 'h', level: cur.trim()[0] === '=' ? 1 : 2, c: this.inline(body.join('\n')) });
          body.length = 0;
          i++;
          break;
        }
        if (body.length && (startsBlock(cur) || (cur.includes('|') && DELIM_ROW.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').includes('-')))) break;
        body.push(cur);
        i++;
      }
      const rest = body.filter((b) => {
        const d = DEF.exec(b);
        if (!d) return true;
        const key = normLabel(d[1]);
        if (!this.defs.has(key)) this.defs.set(key, { href: d[2], title: d[3] ?? d[4] ?? d[5] ?? '' });
        return false;
      });
      if (rest.length) out.push({ t: 'p', c: this.inline(rest.join('\n')) });
    }
    return out;
  }

  cell(s: string, head: boolean, align: Side | ''): Cell {
    const parts = s.split(/<br\s*\/?>/i);
    const c: Inline[] = [];
    parts.forEach((p, k) => {
      if (k) c.push({ t: 'br' });
      c.push(...this.inline(p));
    });
    return { c: c.length ? [{ t: 'p', c }] : [], head, rs: 1, cs: 1, align };
  }

  list(lines: string[], i: number, out: Block[]): number {
    const first = LIST.exec(lines[i])!;
    const ordered = /\d/.test(first[2]);
    const kind = ordered ? first[2].slice(-1) : first[2];
    const start = ordered ? parseInt(first[2], 10) : 1;
    const items: Item[] = [];
    let loose = false;
    let sawBlank = false;
    while (i < lines.length) {
      const m = LIST.exec(lines[i]);
      if (!m || (/\d/.test(m[2]) ? m[2].slice(-1) : m[2]) !== kind || /\d/.test(m[2]) !== ordered) break;
      if (sawBlank) loose = true;
      const content = m[1].length + m[2].length + (m[3] && indentOf(m[3]) <= 4 ? indentOf(m[3]) : 1);
      const body: string[] = [m[4] ?? ''];
      i++;
      sawBlank = false;
      while (i < lines.length) {
        const l = lines[i];
        if (blank(l)) {
          body.push('');
          i++;
          continue;
        }
        if (indentOf(l) >= content) {
          if (body.length > 1 && blank(body[body.length - 1])) sawBlank = true;
          body.push(dedent(l, content));
          i++;
          continue;
        }
        // 한 줄 띄지 않고 이어 쓴 문단 (게으른 이어 쓰기)
        if (!blank(body[body.length - 1]) && !startsBlock(l) && !LIST.test(l)) {
          body.push(l);
          i++;
          continue;
        }
        break;
      }
      // 끝의 빈 줄은 다음 항목과의 사이
      let trailing = 0;
      while (body.length > 1 && blank(body[body.length - 1])) body.pop(), trailing++;
      if (trailing) sawBlank = true;
      if (sawBlank && body.some((b, k) => k > 0 && blank(b) && !blank(body[k - 1]) && k + 1 < body.length && indentOf(body[k + 1]) === 0 && !LIST.test(body[k + 1]))) loose = true;
      let task: boolean | null = null;
      const tm = /^\[([ xX])\][ \t]+/.exec(body[0]);
      if (tm) {
        task = tm[1] !== ' ';
        body[0] = body[0].slice(tm[0].length);
      }
      items.push({ c: this.blocks(body), task });
      // 다음 줄이 이 목록의 항목이 아니면 끝
      if (i < lines.length && !LIST.test(lines[i])) break;
    }
    // 마지막 항목 뒤의 빈 줄은 목록 밖의 것
    out.push({ t: 'list', ordered, start, loose, items });
    return i;
  }

  // ── 글 안 ──────────────────────────────────────────────────

  inline(src: string): Inline[] {
    type Delim = { t: 'delim'; ch: string; n: number; open: boolean; close: boolean };
    const toks: (Inline | Delim)[] = [];
    let buf = '';
    const flush = () => {
      if (buf) toks.push({ t: 'text', v: buf });
      buf = '';
    };
    const s = src.replace(/^[ \t]+/gm, '');
    let i = 0;
    const PUNCT = /[!-/:-@[-`{-~\p{P}\p{S}]/u;
    // 한글 · 한자 · 가나는 문장 부호처럼 다룬다 (붙여 써도 강조가 열리고 닫히게)
    const CJK = /[ᄀ-ᇿ　-ヿ㄰-㆏㐀-鿿가-힯豈-﫿＀-￯]/;
    const ws = (c: string) => !c || /\s/.test(c);
    const pn = (c: string) => !!c && (PUNCT.test(c) || CJK.test(c));
    while (i < s.length) {
      const ch = s[i];
      if (ch === '\\') {
        const nx = s[i + 1];
        if (nx === '\n') {
          flush();
          toks.push({ t: 'br' });
          i += 2;
          continue;
        }
        if (nx && /[!-/:-@[-`{-~]/.test(nx)) {
          buf += nx;
          i += 2;
          continue;
        }
        buf += ch;
        i++;
        continue;
      }
      if (ch === '\n') {
        const hard = / {2,}$/.test(buf) || this.o.breaks;
        buf = buf.replace(/ +$/, '');
        if (hard) {
          flush();
          toks.push({ t: 'br' });
        } else buf += ' ';
        i++;
        continue;
      }
      if (ch === '`') {
        let n = 1;
        while (s[i + n] === '`') n++;
        const fence = '`'.repeat(n);
        let j = i + n;
        let end = -1;
        while ((j = s.indexOf(fence, j)) >= 0) {
          if (s[j + n] !== '`' && s[j - 1] !== '`') {
            end = j;
            break;
          }
          while (s[j] === '`') j++;
        }
        if (end < 0) {
          buf += fence;
          i += n;
          continue;
        }
        let v = s.slice(i + n, end).replace(/\n/g, ' ');
        if (/^ .*[^ ].* $/.test(v)) v = v.slice(1, -1);
        flush();
        toks.push({ t: 'code', v });
        i = end + n;
        continue;
      }
      if (ch === '!' && s[i + 1] === '[') {
        const r = this.linkAt(s, i + 1);
        if (r) {
          flush();
          toks.push({ t: 'img', src: r.href, alt: r.text.replace(/[*_`]/g, ''), title: r.title });
          i = r.end;
          continue;
        }
      }
      if (ch === '[') {
        const r = this.linkAt(s, i);
        if (r) {
          flush();
          toks.push({ t: 'link', href: r.href, title: r.title, c: this.inline(r.text) });
          i = r.end;
          continue;
        }
      }
      if (ch === '<') {
        const auto = /^<((?:https?|ftp|mailto):[^\s<>]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/i.exec(s.slice(i));
        if (auto) {
          flush();
          const u = auto[1];
          toks.push({ t: 'link', href: /^[\w.+-]+@/.test(u) ? `mailto:${u}` : u, title: '', c: [{ t: 'text', v: u }] });
          i += auto[0].length;
          continue;
        }
        if (/^<br\s*\/?>/i.test(s.slice(i))) {
          flush();
          toks.push({ t: 'br' });
          i += /^<br\s*\/?>/i.exec(s.slice(i))![0].length;
          continue;
        }
        const tag = /^<(sup|sub|u|ins|mark|kbd|del|s|b|i|strong|em|code)>([\s\S]*?)<\/\1>/i.exec(s.slice(i));
        if (tag) {
          flush();
          const name = tag[1].toLowerCase();
          const map: Record<string, Inline['t'] | string> = { sup: 'sup', sub: 'sub', u: 'u', ins: 'u', mark: 'mark', del: 'del', s: 'del', b: 'strong', strong: 'strong', i: 'em', em: 'em' };
          if (name === 'kbd' || name === 'code') toks.push({ t: 'code', v: tag[2] });
          else toks.push({ t: 'mark', m: map[name] as 'sup', c: this.inline(tag[2]) });
          i += tag[0].length;
          continue;
        }
      }
      // 맨 주소 (GFM)
      if ((ch === 'h' || ch === 'w') && (i === 0 || /[\s(*_~]/.test(s[i - 1]))) {
        const um = /^(?:https?:\/\/|www\.)[^\s<]*[^\s<?!.,:*_~'")\]]/i.exec(s.slice(i));
        if (um) {
          let u = um[0];
          // 짝 없는 닫는 괄호는 주소가 아니다
          while (u.endsWith(')') && (u.match(/\)/g)!.length > (u.match(/\(/g)?.length ?? 0))) u = u.slice(0, -1);
          flush();
          toks.push({ t: 'link', href: u.startsWith('www.') ? `http://${u}` : u, title: '', c: [{ t: 'text', v: u }] });
          i += u.length;
          continue;
        }
      }
      if (ch === '*' || ch === '_' || ch === '~') {
        let n = 1;
        while (s[i + n] === ch) n++;
        const prev = s[i - 1] ?? '';
        const next = s[i + n] ?? '';
        const left = !ws(next) && (!pn(next) || ws(prev) || pn(prev));
        const right = !ws(prev) && (!pn(prev) || ws(next) || pn(next));
        const alnum = (c: string) => /[\p{L}\p{N}]/u.test(c) && !CJK.test(c);
        let open = left;
        let close = right;
        if (ch === '_') {
          open = left && (!right || pn(prev) || !alnum(prev));
          close = right && (!left || pn(next) || !alnum(next));
        }
        if (ch === '~' && n > 2) open = close = false;
        flush();
        toks.push({ t: 'delim', ch, n, open, close });
        i += n;
        continue;
      }
      buf += ch;
      i++;
    }
    flush();

    // 강조 짝 맞추기 (CommonMark 의 delimiter 처리를 줄인 것)
    let c = 0;
    while (c < toks.length) {
      const closer = toks[c];
      if (closer.t !== 'delim' || !closer.close || closer.n === 0) {
        c++;
        continue;
      }
      let o = c - 1;
      for (; o >= 0; o--) {
        const op = toks[o];
        if (op.t !== 'delim' || op.ch !== closer.ch || !op.open || op.n === 0) continue;
        // "3의 규칙": 양쪽 다 될 수 있는 것끼리는 길이 합이 3의 배수면 짝이 아니다
        if (closer.ch !== '~' && (op.close || closer.open) && (op.n + closer.n) % 3 === 0 && (op.n % 3 || closer.n % 3)) continue;
        break;
      }
      if (o < 0) {
        c++;
        continue;
      }
      const opener = toks[o] as Delim;
      const use = closer.ch === '~' ? Math.min(opener.n, closer.n, 2) : opener.n >= 2 && closer.n >= 2 ? 2 : 1;
      const m = closer.ch === '~' ? 'del' : use === 2 ? 'strong' : 'em';
      const inner = toks.slice(o + 1, c).map((t): Inline => (t.t === 'delim' ? { t: 'text', v: t.ch.repeat(t.n) } : t));
      toks.splice(o + 1, c - o - 1, { t: 'mark', m, c: inner });
      opener.n -= use;
      closer.n -= use;
      c = o + 2;
      if (opener.n === 0) {
        toks.splice(o, 1);
        c--;
      }
      if (closer.n === 0) toks.splice(c, 1);
    }
    const out: Inline[] = [];
    for (const t of toks) {
      const n: Inline = t.t === 'delim' ? { t: 'text', v: t.ch.repeat(t.n) } : t;
      if (n.t === 'text' && !n.v) continue;
      const prev = out[out.length - 1];
      if (prev?.t === 'text' && n.t === 'text') prev.v += n.v;
      else out.push(n.t === 'text' ? { ...n } : n);
    }
    const last = out[out.length - 1];
    if (last?.t === 'text') last.v = last.v.replace(/\s+$/, '');
    return out.filter((n) => n.t !== 'text' || n.v);
  }

  /** s[i] 가 '[' 일 때 링크 [글](주소 "제목") · [글][참조] · [참조] 를 읽는다 */
  linkAt(s: string, i: number): { text: string; href: string; title: string; end: number } | null {
    let depth = 0;
    let j = i;
    for (; j < s.length; j++) {
      const ch = s[j];
      if (ch === '\\') {
        j++;
        continue;
      }
      if (ch === '`') {
        const e = s.indexOf('`', j + 1);
        if (e > 0) j = e;
        continue;
      }
      if (ch === '[') depth++;
      else if (ch === ']' && --depth === 0) break;
    }
    if (j >= s.length) return null;
    const text = s.slice(i + 1, j);
    const after = s.slice(j + 1);
    const inl = /^\(\s*(<[^>\n]*>|(?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*)(?:\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^)\\]|\\.)*\)))?\s*\)/.exec(after);
    if (inl) {
      const href = inl[1].replace(/^<|>$/g, '').replace(/\\(.)/g, '$1');
      const title = inl[2] ? inl[2].slice(1, -1).replace(/\\(.)/g, '$1') : '';
      return { text, href, title, end: j + 1 + inl[0].length };
    }
    const ref = /^\[([^\]]*)\]/.exec(after);
    const key = normLabel(ref && ref[1] ? ref[1] : text);
    const def = this.defs.get(key);
    if (def) return { text, href: def.href, title: def.title, end: j + 1 + (ref ? ref[0].length : 0) };
    return null;
  }
}

export function readMarkdown(src: string, o: MdOptions = { breaks: false }): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').replace(/^\ufeff/, '').split('\n');
  const r = new Reader(o);
  // 참조 정의는 어디에 있든 먼저 모은다
  for (const l of lines) {
    const d = DEF.exec(l);
    if (d) {
      const key = normLabel(d[1]);
      if (!r.defs.has(key)) r.defs.set(key, { href: d[2], title: d[3] ?? d[4] ?? d[5] ?? '' });
    }
  }
  return r.blocks(lines);
}

/** 마크다운으로 쓴 글처럼 보이는지 */
export function looksMarkdown(s: string): boolean {
  const lines = s.split(/\r?\n/);
  let score = 0;
  for (const l of lines.slice(0, 400)) {
    if (/^ {0,3}#{1,6} \S/.test(l)) score += 2;
    else if (/^ {0,3}(```|~~~)/.test(l)) score += 2;
    else if (/^ {0,3}[-*+] \[[ xX]\] /.test(l)) score += 2;
    else if (/^ {0,3}> /.test(l)) score += 1;
    else if (/^\s*\|.*\|\s*$/.test(l) && /-{3}/.test(s)) score += 1;
    else if (/^ {0,3}([-*+]|\d+\.) \S/.test(l)) score += 1;
    if (/\*\*[^*\n]+\*\*|__[^_\n]+__/.test(l)) score += 2;
    if (/\[[^\]\n]+\]\([^)\s]+\)/.test(l)) score += 2;
    if (/`[^`\n]+`/.test(l)) score += 1;
  }
  return score >= 2;
}
