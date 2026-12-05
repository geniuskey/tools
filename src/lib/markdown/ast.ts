// 서식을 걷어 낸 뒤 남는 뼈대. 읽기(HTML · 마크다운)와 쓰기(마크다운 · HTML · 글 · Jira)가 모두 이것만 주고받는다.

export type Mark = 'strong' | 'em' | 'del' | 'u' | 'sup' | 'sub' | 'mark';

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'mark'; m: Mark; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; title: string; c: Inline[] }
  | { t: 'img'; src: string; alt: string; title: string }
  | { t: 'br' };

export type Side = 'left' | 'center' | 'right';

export interface Cell {
  c: Block[];
  head: boolean;
  rs: number;
  cs: number;
  align: Side | '';
}

export interface Item {
  c: Block[];
  /** 할 일 목록: 체크했으면 true, 안 했으면 false, 할 일이 아니면 null */
  task: boolean | null;
}

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'pre'; lang: string; v: string }
  | { t: 'quote'; c: Block[] }
  | { t: 'list'; ordered: boolean; start: number; loose: boolean; items: Item[] }
  | { t: 'hr' }
  | { t: 'table'; rows: Cell[][]; caption: Inline[] };

export type Doc = Block[];

/** 글만 뽑기 (줄바꿈은 공백) */
export function plain(c: Inline[]): string {
  return c.map((n) => (n.t === 'text' || n.t === 'code' ? n.v : n.t === 'br' ? ' ' : n.t === 'img' ? n.alt : plain(n.c))).join('');
}

/** 제목 단계 옮기기: 가장 큰 제목이 top 이 되게 (0 이면 그대로) */
export function shiftHeadings(doc: Doc, top: number): Doc {
  if (!top) return doc;
  let min = 7;
  const seek = (bs: Block[]) => {
    for (const b of bs) {
      if (b.t === 'h') min = Math.min(min, b.level);
      else if (b.t === 'quote') seek(b.c);
      else if (b.t === 'list') b.items.forEach((i) => seek(i.c));
    }
  };
  seek(doc);
  if (min > 6 || min === top) return doc;
  const d = top - min;
  const map = (bs: Block[]): Block[] =>
    bs.map((b) =>
      b.t === 'h'
        ? { ...b, level: Math.min(6, Math.max(1, b.level + d)) }
        : b.t === 'quote'
          ? { ...b, c: map(b.c) }
          : b.t === 'list'
            ? { ...b, items: b.items.map((i) => ({ ...i, c: map(i.c) })) }
            : b,
    );
  return map(doc);
}

export interface Counts {
  headings: number;
  paragraphs: number;
  lists: number;
  links: number;
  images: number;
  tables: number;
  code: number;
}

export function count(doc: Doc): Counts {
  const k: Counts = { headings: 0, paragraphs: 0, lists: 0, links: 0, images: 0, tables: 0, code: 0 };
  const inl = (c: Inline[]) => {
    for (const n of c) {
      if (n.t === 'link') k.links++, inl(n.c);
      else if (n.t === 'img') k.images++;
      else if (n.t === 'mark') inl(n.c);
    }
  };
  /** 목록 항목 · 표 칸 안의 글은 문단으로 세지 않는다 */
  const blk = (bs: Block[], inner = false) => {
    for (const b of bs) {
      if (b.t === 'h') k.headings++, inl(b.c);
      else if (b.t === 'p') (inner || k.paragraphs++), inl(b.c);
      else if (b.t === 'pre') k.code++;
      else if (b.t === 'quote') blk(b.c, inner);
      else if (b.t === 'list') k.lists++, b.items.forEach((i) => blk(i.c, true));
      else if (b.t === 'table') k.tables++, b.rows.forEach((r) => r.forEach((c) => blk(c.c, true)));
    }
  };
  blk(doc);
  return k;
}
