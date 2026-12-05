// 붙여넣은 HTML 을 나무로 읽는다. 브라우저 없이(테스트에서도) 돌도록 직접 따라간다.
// 클립보드의 HTML 은 조각이라 닫는 태그가 빠지기 일쑤여서, 브라우저처럼 알아서 닫는 규칙 몇 가지를 따른다.
import { decodeEntities } from '../table/read';

export interface El {
  type: 'el';
  tag: string;
  attrs: Record<string, string>;
  kids: Nod[];
  parent: El | null;
}
export interface Txt {
  type: 'text';
  text: string;
}
export type Nod = El | Txt;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'basefont', 'frame', 'keygen']);
/** 안의 글을 태그로 읽지 않는 것 */
const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noscript', 'iframe', 'noembed', 'noframes', 'plaintext']);
/** 열리면 열려 있는 p 를 닫는 것 */
const CLOSES_P = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul', 'li', 'dd', 'dt', 'summary',
]);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
/** p 를 찾다가 여기서 멈춘다 (그 바깥 p 는 닫지 않는다) */
const P_SCOPE = new Set(['td', 'th', 'caption', 'table', 'html', 'button', 'object', 'template', 'li', 'blockquote', 'dd']);
const TABLE_STOP = new Set(['table']);
const NO_STOP = new Set<string>();

export function el(tag: string, attrs: Record<string, string> = {}, parent: El | null = null): El {
  return { type: 'el', tag, attrs, kids: [], parent };
}

function parseAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

/** 워드의 목록 기호(<![if !supportLists]>1.<![endif]>)를 읽을 수 있는 자리표로 바꿔 둔다 */
function preWord(html: string): string {
  return html.replace(/<!\[if !supportLists\]>([\s\S]*?)<!\[endif\]>/gi, (_, inner: string) => {
    const marker = decodeEntities(inner.replace(/<[^>]*>/g, '')).replace(/[\s\u00a0]+/g, ' ').trim();
    return `<mso-marker data-marker="${marker.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></mso-marker>`;
  });
}

export function parseHtml(input: string): El {
  const html = preWord(input);
  const root = el('#root');
  let cur: El = root;
  const stack: El[] = [root];
  const top = () => stack[stack.length - 1];

  const popTo = (i: number) => {
    stack.length = i;
    cur = top();
  };
  /** 아래에서부터 이름이 맞는 것을 찾는다. stop 에 걸리면 못 찾은 것으로 */
  const find = (names: Set<string> | string, stop: Set<string>): number => {
    for (let i = stack.length - 1; i > 0; i--) {
      const t = stack[i].tag;
      if (typeof names === 'string' ? t === names : names.has(t)) return i;
      if (stop.has(t)) return -1;
    }
    return -1;
  };
  const closeIfOpen = (names: Set<string> | string, stop: Set<string>) => {
    const i = find(names, stop);
    if (i > 0) popTo(i);
  };

  const text = (s: string) => {
    if (!s) return;
    const last = cur.kids[cur.kids.length - 1];
    if (last?.type === 'text') last.text += s;
    else cur.kids.push({ type: 'text', text: s });
  };

  const open = (tag: string, attrs: Record<string, string>, selfClose: boolean) => {
    // 브라우저처럼 알아서 닫기
    if (CLOSES_P.has(tag)) closeIfOpen('p', P_SCOPE);
    if (tag === 'li') closeIfOpen('li', new Set(['ul', 'ol', 'menu', 'table', 'td', 'th']));
    else if (tag === 'dt' || tag === 'dd') closeIfOpen(new Set(['dt', 'dd']), new Set(['dl', 'table']));
    else if (tag === 'tr') closeIfOpen('tr', new Set(['table', 'thead', 'tbody', 'tfoot']));
    else if (tag === 'td' || tag === 'th') closeIfOpen(new Set(['td', 'th']), new Set(['tr', 'table']));
    else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') closeIfOpen(new Set(['thead', 'tbody', 'tfoot']), new Set(['table']));
    else if (tag === 'option') closeIfOpen('option', new Set(['select']));
    else if (HEADINGS.has(tag) && HEADINGS.has(cur.tag)) popTo(stack.length - 1);
    if (tag === 'tr' || tag === 'thead' || tag === 'tbody' || tag === 'tfoot' || tag === 'caption') {
      // 칸 안에 있으면 칸 · 줄을 닫는다
      const t = find('table', new Set());
      if (t > 0) {
        const keep = find(new Set(['thead', 'tbody', 'tfoot']), new Set(['table']));
        if (tag === 'tr' && keep > t) popTo(keep + 1);
        else popTo(t + 1);
      }
    }
    const node = el(tag, attrs, cur);
    cur.kids.push(node);
    if (!VOID.has(tag) && !selfClose) {
      stack.push(node);
      cur = node;
    }
  };

  const close = (tag: string) => {
    if (tag === 'br') return open('br', {}, true);
    if (tag === 'p' && find('p', P_SCOPE) < 0) return; // 짝 없는 </p>
    // 표 바깥의 태그를 닫는다고 표를 뚫고 나가지 않는다
    const i = find(tag, tag === 'table' ? NO_STOP : TABLE_STOP);
    if (i > 0) popTo(i);
  };

  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      text(decodeEntities(html.slice(i)));
      break;
    }
    if (lt > i) text(decodeEntities(html.slice(i, lt)));
    i = lt;
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', i)) {
      const end = html.indexOf(']]>', i);
      text(html.slice(i + 9, end < 0 ? n : end));
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (html[i + 1] === '!' || html[i + 1] === '?') {
      const end = html.indexOf('>', i);
      i = end < 0 ? n : end + 1;
      continue;
    }
    const m = /^<(\/?)([a-zA-Z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(html.slice(i, i + 20_000));
    if (!m) {
      text('<');
      i++;
      continue;
    }
    i += m[0].length;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      close(tag);
      continue;
    }
    const rest = m[3];
    const selfClose = /\/\s*$/.test(rest);
    open(tag, parseAttrs(rest.replace(/\/\s*$/, '')), selfClose);
    if (RAW.has(tag) && !selfClose) {
      const re = new RegExp(`</${tag}\\s*>`, 'i');
      const after = html.slice(i);
      const em = re.exec(after);
      const body = em ? after.slice(0, em.index) : after;
      if (body) cur.kids.push({ type: 'text', text: tag === 'textarea' || tag === 'title' ? decodeEntities(body) : body });
      i += em ? em.index + em[0].length : after.length;
      close(tag);
    }
  }
  return root;
}

/** 안의 글만 (pre 처럼 그대로) */
export function textOf(n: Nod): string {
  if (n.type === 'text') return n.text;
  if (n.tag === 'br') return '\n';
  if (n.tag === 'script' || n.tag === 'style') return '';
  return n.kids.map(textOf).join('');
}
