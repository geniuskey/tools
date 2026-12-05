import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHtml, textOf } from '../src/lib/markdown/html';
import { readHtml, defaultClean, type CleanOptions } from '../src/lib/markdown/clean';
import { readMarkdown, looksMarkdown } from '../src/lib/markdown/mdread';
import { readInput, looksHtml, richEnough } from '../src/lib/markdown/read';
import { defaultWrite, toHtml, toJira, toMarkdown, toText, type WriteOptions } from '../src/lib/markdown/write';

const md = (html: string, o: Partial<WriteOptions> = {}, c: Partial<CleanOptions> = {}) => toMarkdown(readHtml(html, { ...defaultClean, ...c }).doc, { ...defaultWrite, ...o });
const mdmd = (src: string, o: Partial<WriteOptions> = {}) => toMarkdown(readMarkdown(src), { ...defaultWrite, ...o });
const mdhtml = (src: string) => toHtml(readMarkdown(src));

test('HTML 읽기: 빠진 닫는 태그 · 엔티티 · 주석 · 스크립트 안의 태그', () => {
  const root = parseHtml('<p>하나<p>둘 &amp; &lt;셋&gt;<!-- 주석 --><script>if (a<b) "</p>"</script><ul><li>가<li>나</ul>');
  const tags = root.kids.map((k) => (k.type === 'el' ? k.tag : '#text'));
  assert.deepEqual(tags, ['p', 'p', 'ul']);
  assert.equal(textOf(root.kids[1]), '둘 & <셋>'); // 스크립트 안의 "</p>" 는 태그가 아니다
  const ul = root.kids[2];
  assert.equal(ul.type === 'el' && ul.kids.length, 2);
  // 표 칸 · 줄도 알아서 닫는다
  const t = parseHtml('<table><tr><td>a<td>b<tr><td>c</table>').kids[0];
  assert.equal(t.type === 'el' && t.kids.filter((k) => k.type === 'el' && k.tag === 'tr').length, 2);
});

test('구글 문서: style 의 굵게 · 기울임 · 취소선 · 고정폭, 감싼 <b font-weight:normal>, aria-level 목록', () => {
  const html = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h1><span style="font-weight:400">제목</span></h1><p><span style="font-weight:700">굵게</span><span style="font-weight:400"> 보통 </span><span style="font-style:italic">기울임</span><span style="text-decoration:line-through">취소</span></p><ul><li aria-level="1"><p><span>하나</span></p></li><li aria-level="2"><p><span>하나-가</span></p></li><li aria-level="1"><p><span>둘</span></p></li></ul><br><p><span style="font-family:'Courier New'">a = 1</span></p><p><span style="font-family:'Courier New'">b = 2</span></p></b>`;
  const r = readHtml(html);
  assert.equal(r.source, 'gdocs');
  assert.equal(toMarkdown(r.doc), '# 제목\n\n**굵게** 보통 *기울임*~~취소~~\n\n- 하나\n  - 하나-가\n- 둘\n\n```\na = 1\nb = 2\n```\n');
});

test('워드: 목록 문단(mso-list) → 겹친 목록, o:p 버리기', () => {
  const html = `<html xmlns:w="urn:schemas-microsoft-com:office:word"><p class=MsoNormal><b>굵게</b> 글<o:p>&nbsp;</o:p></p><p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><![if !supportLists]><span>1.<span>&nbsp;&nbsp;</span></span><![endif]>첫째<o:p></o:p></p><p class=MsoListParagraphCxSpMiddle style='mso-list:l0 level2 lfo1'><![if !supportLists]><span>·<span>&nbsp;</span></span><![endif]>세부<o:p></o:p></p><p class=MsoListParagraphCxSpLast style='mso-list:l0 level1 lfo1'><![if !supportLists]><span>2.<span>&nbsp;</span></span><![endif]>둘째<o:p></o:p></p></html>`;
  const r = readHtml(html);
  assert.equal(r.source, 'word');
  assert.equal(toMarkdown(r.doc), '**굵게** 글\n\n1. 첫째\n   - 세부\n2. 둘째\n');
});

test('웹 페이지: 스크립트 · 단추 · 숨긴 것 · 머리글 책갈피 · 화면 낭독기용 글을 버린다', () => {
  const html = `<div class="x" style="color:red"><h2><a class="anchor" aria-hidden="true" href="#a"><svg></svg></a>시작 <strong>하기</strong></h2><span class="sr-only">새 창</span><p style="display:none">숨김</p><button>복사</button><script>x()</script><p>본문</p></div>`;
  const r = readHtml(html);
  assert.equal(toMarkdown(r.doc), '## 시작 하기\n\n본문\n');
  assert.equal(r.stats.styles, 2);
  assert.ok(r.stats.dropped >= 4);
});

test('공백: 서식 경계의 공백은 밖으로, 줄 앞뒤 공백 · 겹친 공백 · nbsp 정리, 이어진 같은 서식은 하나로', () => {
  assert.equal(md('<p>  가 <b>낱말 </b>다음   글&nbsp;&nbsp;끝 </p>'), '가 **낱말** 다음 글 끝\n');
  assert.equal(md('<p><b>굵</b><b>게</b> <i> </i>x</p>'), '**굵게** x\n');
  assert.equal(md('<p><b>a <b>b</b> c</b></p>'), '**a b c**\n');
  assert.equal(md('<p><a href="https://a.com">링</a><a href="https://a.com">크</a></p>'), '[링크](https://a.com)\n');
});

test('줄바꿈: <br> 하나는 줄바꿈, 둘 이상이면 문단 나누기, 블록 사이 글은 줄을 나눈다', () => {
  assert.equal(md('<p>한 줄<br>두 줄<br><br><br>새 문단<br></p>'), '한 줄\\\n두 줄\n\n새 문단\n');
  assert.equal(md('<p>a<br>b</p>', { br: 'spaces' }), 'a  \nb\n');
  assert.equal(md('<p>a<br>b</p>', { br: 'html' }), 'a<br>\nb\n');
  assert.equal(md('<span>앞<div>안</div>뒤</span>'), '앞\n\n안\n\n뒤\n');
  assert.equal(md('<h3>앞<div>안</div></h3>'), '### 앞 안\n');
  assert.equal(md('<div>하나</div><div>둘</div>글'), '하나\n\n둘\n\n글\n');
});

test('블록을 품은 링크(카드) · 굵게는 안쪽 문단마다 씌운다', () => {
  assert.equal(md('<a href="https://x.com/p"><div><h3>카드 제목</h3><p>설명</p></div></a>'), '### [카드 제목](https://x.com/p)\n\n[설명](https://x.com/p)\n');
  assert.equal(md('<b><p>하나</p><p>둘</p></b>'), '**하나**\n\n**둘**\n');
});

test('링크: 구글 · 아웃룩 돌림 주소 풀기, 추적 꼬리표, javascript:, 상대 주소, 책갈피', () => {
  assert.equal(md('<a href="https://www.google.com/url?q=https://ex.com/a?utm_source%3Dx%26id%3D3&amp;sa=D">a</a>'), '[a](https://ex.com/a?id=3)\n');
  assert.equal(md('<a href="https://nam.safelinks.protection.outlook.com/?url=https%3A%2F%2Fex.com%2Fb&data=x">b</a>'), '[b](https://ex.com/b)\n');
  assert.equal(md('<a href="https://ex.com/?fbclid=1&q=2">c</a>'), '[c](https://ex.com/?q=2)\n');
  assert.equal(md('<a href="https://ex.com/?fbclid=1&q=2">c</a>', {}, { trackers: false }), '[c](https://ex.com/?fbclid=1&q=2)\n');
  assert.equal(md('<a href="javascript:alert(1)">나쁜</a> <a href="#sec">책갈피</a>'), '나쁜 책갈피\n');
  assert.equal(md('<a href="/docs/a b">상대</a>'), '[상대](/docs/a%20b)\n');
  assert.equal(md('<a href="/docs/a">상대</a>', {}, { base: 'example.com/blog/' }), '[상대](https://example.com/docs/a)\n');
  assert.equal(md('<base href="https://ex.com/x/"><a href="y">상대</a>'), '[상대](https://ex.com/x/y)\n');
  assert.equal(md('<a href="https://ko.wikipedia.org/wiki/한글">한글</a>'), '[한글](https://ko.wikipedia.org/wiki/한글)\n');
  assert.equal(md('<a href="https://a.com/x">https://a.com/x</a>'), '<https://a.com/x>\n');
  assert.equal(md('<a href="/wiki/A" title="대한민국">대한민국</a>'), '[대한민국](/wiki/A)\n');
  assert.equal(md('<p><a href="https://a.com">A</a></p>', {}, { links: 'text' }), 'A\n');
  assert.equal(md('<a href="https://en.wikipedia.org/wiki/Foo_(bar)">f</a>'), '[f](https://en.wikipedia.org/wiki/Foo_(bar))\n');
});

test('그림: 대체 글 · 늦게 불러오기 · 붙여넣은 그림(data:) · 1픽셀 · 옵션', () => {
  assert.equal(md('<img src="https://a.com/x.png" alt="고양이" title="t">'), '![고양이](https://a.com/x.png "t")\n');
  assert.equal(md('<img src="data:image/gif;base64,R0" data-src="https://a.com/real.png" alt="진짜">'), '![진짜](https://a.com/real.png)\n');
  const r = readHtml('<p>앞 <img src="data:image/png;base64,AAAA" alt="붙인 그림"> <img src="file:///C:/x.png"> 뒤</p>');
  assert.equal(toMarkdown(r.doc), '앞 붙인 그림 뒤\n');
  assert.equal(r.stats.localImages, 2);
  assert.equal(md('<img src="https://t.com/p.gif" width="1" height="1">글'), '글\n');
  assert.equal(md('<p>a <img src="https://a.com/x.png" alt="x"> b</p>', {}, { images: 'alt' }), 'a x b\n');
  assert.equal(md('<p>a <img src="https://a.com/x.png" alt="x"> b</p>', {}, { images: 'drop' }), 'a b\n');
});

test('코드: 언어 알아보기 · 안의 색칠 span · 백틱이 든 코드', () => {
  assert.equal(md('<div class="highlight highlight-source-python"><pre><span class="k">def</span> f():\n    <span>return</span> 1\n</pre></div>'), '```python\ndef f():\n    return 1\n```\n');
  assert.equal(md('<pre><code class="language-md">```js\nx\n```</code></pre>'), '````md\n```js\nx\n```\n````\n');
  assert.equal(md('<p>run <code>a `b` c</code> and <kbd>Ctrl</kbd></p>'), 'run ``a `b` c`` and `Ctrl`\n');
  // 머리(언어 · 복사 단추)를 품은 코드 블록
  assert.equal(md('<pre><div class="head"><span>python</span><button>Copy code</button></div><div><code class="hljs language-python">print("hi")</code></div></pre>'), '```python\nprint("hi")\n```\n');
});

test('목록: 시작 번호 · 할 일 · 목록 안의 목록 · 여러 문단 항목은 띄어서', () => {
  assert.equal(md('<ol start="3"><li>셋</li><li>넷</li></ol>'), '3. 셋\n4. 넷\n');
  assert.equal(md('<ul><li><input type="checkbox" checked disabled> 끝</li><li><input type="checkbox"> 남음</li></ul>'), '- [x] 끝\n- [ ] 남음\n');
  assert.equal(md('<ul><li>가</li><ul><li>가-1</li></ul><li>나</li></ul>'), '- 가\n  - 가-1\n- 나\n');
  assert.equal(md('<ul><li><p>문단 하나</p><p>문단 둘</p></li><li><p>다음</p></li></ul>'), '- 문단 하나\n\n  문단 둘\n\n- 다음\n');
  assert.equal(md('<ul><li>a</li></ul><ul><li>b</li></ul>'), '- a\n\n* b\n');
  assert.equal(md('<ul><li>x</li></ul>', { bullet: '*' }), '* x\n');
});

test('표: 머리글 · 정렬 · 세로줄 이스케이프 · 합친 칸 · 칸 안 목록 · 레이아웃 표는 풀기', () => {
  assert.equal(md('<table><tr><th>이름</th><th>값</th></tr><tr><td><b>a</b>|b</td><td align="right">1</td></tr></table>'), '| 이름     |  값 |\n| -------- | --: |\n| **a**\\|b |   1 |\n');
  assert.equal(md('<table><tr><td colspan="2">합침</td></tr><tr><td>1</td><td><ul><li>x</li><li>y</li></ul></td></tr></table>', { pad: false }), '| 합침 |  |\n| --- | --- |\n| 1 | • x<br>• y |\n');
  // 한 칸짜리 레이아웃 표는 표가 아니다
  assert.equal(md('<table role="presentation"><tr><td><h2>제목</h2><p>본문</p></td></tr></table>'), '## 제목\n\n본문\n');
  assert.equal(md('<table><tr><td><table><tr><td>안</td></tr></table></td></tr></table>'), '안\n');
  // HTML 그대로
  assert.match(md('<table><tr><th>a</th></tr><tr><td rowspan="2">b</td></tr></table>', { table: 'html' }), /<td rowspan="2">b<\/td>/);
});

test('마크다운 이스케이프: 글 속 기호 · 줄 첫머리 · 강조가 안 열리는 자리는 HTML 태그로', () => {
  assert.equal(md('<p>*별* [괄호] `틱` &lt;div&gt; snake_case _앞 1~3 ~ 5</p>'), '\\*별\\* \\[괄호\\] \\`틱\\` \\<div> snake_case \\_앞 1\\~3 \\~ 5\n');
  assert.equal(md('<p># 해시</p><p>1. 번호</p><p>- 줄</p><p>&gt; 인용</p>'), '\\# 해시\n\n1\\. 번호\n\n\\- 줄\n\n\\> 인용\n');
  assert.equal(md('<p><b>"인용"</b>은 <b>보통</b>이다</p>'), '<strong>"인용"</strong>은 **보통**이다\n');
  assert.equal(md('<p>C:\\Users\\a and \\*</p>'), 'C:\\Users\\a and \\\\\\*\n');
  assert.equal(md('<p>가<i>나</i>다</p>', { em: '_', strong: '__' }), '가*나*다\n');
  assert.equal(md('<p><sup>1</sup> H<sub>2</sub>O <u>밑줄</u> <mark>형광</mark></p>'), '<sup>1</sup> H<sub>2</sub>O 밑줄 형광\n');
});

test('마크다운 쓰기 옵션: 겹줄 제목 · 참조 링크 · 제목 단계 옮기기', () => {
  const html = '<h2>큰</h2><h3>작은</h3><p><a href="https://a.com">A</a> <a href="https://b.com" title="비">B</a> <a href="https://a.com">A2</a></p>';
  assert.equal(md(html, { heading: 'setext', headingTop: 1 }), '큰\n===\n\n작은\n----\n\n[A](https://a.com) [B](https://b.com "비") [A2](https://a.com)\n');
  assert.equal(md(html, { headingTop: 1 }).split('\n')[0], '# 큰');
  assert.equal(md(html, { links: 'reference' }).split('\n\n').slice(2).join('\n\n'), '[A][1] [B][2] [A2][1]\n\n[1]: https://a.com\n[2]: https://b.com "비"\n');
});

test('마크다운 읽기: 강조 · 한글 옆 강조 · 코드 · 링크 · 참조 링크 · 맨 주소 · 이스케이프', () => {
  assert.equal(mdhtml('**굵게**와 *기울임* ~~취소~~ `a*b*`'), '<p><strong>굵게</strong>와 <em>기울임</em> <del>취소</del> <code>a*b*</code></p>\n');
  assert.equal(mdhtml('**"인용"**은 그리고 ***둘다***'), '<p><strong>&quot;인용&quot;</strong>은 그리고 <em><strong>둘다</strong></em></p>\n');
  assert.equal(mdhtml('snake_case_name 과 2*3*4'), '<p>snake_case_name 과 2<em>3</em>4</p>\n');
  assert.equal(mdhtml('[글](https://a.com/x_(y) "제목") ![그림](a.png) [참조][r] [r]\n\n[r]: https://r.com'), '<p><a href="https://a.com/x_(y)" title="제목">글</a> <img src="a.png" alt="그림"> <a href="https://r.com">참조</a> <a href="https://r.com">r</a></p>\n');
  assert.equal(mdhtml('보기 https://a.com/b?c=1. 와 <https://d.com> \\*별\\*'), '<p>보기 <a href="https://a.com/b?c=1">https://a.com/b?c=1</a>. 와 <a href="https://d.com">https://d.com</a> *별*</p>\n');
  assert.equal(mdhtml('줄 끝 공백  \n다음\\\n셋\n넷'), '<p>줄 끝 공백<br>다음<br>셋 넷</p>\n');
  assert.equal(mdhtml('[나쁜](javascript:alert(1))'), '<p>나쁜</p>\n');
});

test('마크다운 읽기: 블록 — 제목 · 목록(겹침 · 느슨함 · 할 일) · 인용 · 코드 · 표 · 가로줄 · HTML', () => {
  const doc = readMarkdown('제목\n===\n\n## 둘 ##\n\n- a\n  - b\n    1. c\n- [x] d\n\n3) 셋\n4) 넷\n\n> 인용\n> > 안\n\n    들여쓴 코드\n\n~~~js\nx\n~~~\n\n| a | b |\n|:-:|---|\n| 1 |\n\n***\n');
  assert.deepEqual(
    doc.map((b) => b.t),
    ['h', 'h', 'list', 'list', 'quote', 'pre', 'pre', 'table', 'hr'],
  );
  assert.equal(toMarkdown(doc), '# 제목\n\n## 둘\n\n- a\n  - b\n    1. c\n- [x] d\n\n3. 셋\n4. 넷\n\n> 인용\n>\n> > 안\n\n```\n들여쓴 코드\n```\n\n```js\nx\n```\n\n|  a  | b   |\n| :-: | --- |\n|  1  |     |\n\n---\n');
  assert.equal(mdmd('- a\n\n- b\n'), '- a\n\n- b\n');
  assert.equal(mdmd('- 하나\n이어 쓴 줄\n- 둘'), '- 하나 이어 쓴 줄\n- 둘\n');
  const withHtml = readInput('# t\n\n<div><b>html</b> 덩어리</div>\n');
  assert.equal(toMarkdown(withHtml!.doc), '# t\n\n**html** 덩어리\n');
});

test('마크다운 → 마크다운은 그대로 (정리만)', () => {
  const src = '# 제목\n\n**굵게**와 *기울임*, `코드`, [링크](https://a.com "t").\n\n- 하나\n  - 둘\n- [ ] 셋\n\n1. 가\n2. 나\n\n> 인용\n\n```py\nprint(1)\n```\n\n| a   |   b |\n| :-- | --: |\n| 1   |   2 |\n';
  assert.equal(mdmd(src), src);
});

test('알아보기: HTML 소스 · 마크다운 · 일반 글, 편집기에서 복사한 서식은 쓰지 않는다', () => {
  assert.equal(looksHtml('<p>안녕</p>'), true);
  assert.equal(looksHtml('a < b 이고 c > d'), false);
  assert.equal(looksHtml('<https://a.com>'), false);
  assert.equal(looksMarkdown('# 제목\n\n본문'), true);
  assert.equal(looksMarkdown('그냥 글입니다.\n두 줄.'), false);
  assert.equal(readInput('<h1>x</h1>')!.source, 'web');
  assert.equal(readInput('# x\n\n- a')!.source, 'markdown');
  const t = readInput('주소: 서울\n전화: 02-123\n\n둘째 문단')!;
  assert.equal(t.source, 'text');
  assert.equal(toMarkdown(t.doc), '주소: 서울\\\n전화: 02-123\n\n둘째 문단\n');
  assert.equal(richEnough('<div style="font-family:Menlo"><span style="color:#f00">const</span> a</div>'), false);
  assert.equal(richEnough('<meta charset="utf-8"><p>x</p>'), true);
  assert.equal(readInput('   '), null);
});

test('깨끗한 HTML: 뜻있는 태그만, 들여쓰기, 이스케이프, 서식 있는 글은 표 테두리 · 미리보기는 그림 자리표', () => {
  const doc = readHtml('<div class="a" style="x"><h1 id="t">제목 &amp; <i>부제</i></h1><p class="p">"글" <a href="https://a.com?x=1&amp;y=2" target="_blank" onclick="x()">링크</a></p><ul><li>하나<ul><li>둘</li></ul></li></ul><img src="https://a.com/i.png" alt="그림"><table><tr><th>h</th></tr><tr><td>d</td></tr></table></div>').doc;
  const h = toHtml(doc);
  assert.equal(
    h,
    '<h1>제목 &amp; <em>부제</em></h1>\n<p>&quot;글&quot; <a href="https://a.com?x=1&amp;y=2">링크</a></p>\n<ul>\n  <li>하나\n    <ul>\n      <li>둘</li>\n    </ul>\n  </li>\n</ul>\n<p><img src="https://a.com/i.png" alt="그림"></p>\n<table>\n  <thead>\n    <tr>\n      <th>h</th>\n    </tr>\n  </thead>\n  <tbody>\n    <tr>\n      <td>d</td>\n    </tr>\n  </tbody>\n</table>\n',
  );
  assert.doesNotMatch(h, /class=|style=|onclick|target=/);
  assert.match(toHtml(doc, defaultWrite, 'rich'), /<td style="border:1px solid/);
  const pv = toHtml(doc, defaultWrite, 'preview');
  assert.match(pv, /<span class="ph"[^>]*>🖼 그림<\/span>/);
  assert.match(pv, /target="_blank" rel="noopener noreferrer"/);
});

test('일반 글 · Jira', () => {
  const doc = readHtml('<h2>제목</h2><p><b>굵게</b>와 <a href="https://a.com">링크</a>, <code>x{y}</code></p><ul><li>하나<ul><li>둘</li></ul></li></ul><ol><li><input type="checkbox" checked>끝</li></ol><blockquote><p>인용</p></blockquote><pre class="language-sh">ls</pre><table><tr><th>a</th><th>b</th></tr><tr><td>1|2</td><td></td></tr></table><p>- 줄 첫 대시 *별표* a-b</p>').doc;
  assert.equal(toText(doc), '제목\n\n굵게와 링크 (https://a.com), x{y}\n\n• 하나\n  ◦ 둘\n\n1. ☑ 끝\n\n> 인용\n\nls\n\na\tb\n1|2\t\n\n- 줄 첫 대시 *별표* a-b\n');
  assert.equal(toText(doc, { ...defaultWrite, textUrls: false }).split('\n')[2], '굵게와 링크, x{y}');
  assert.equal(
    toJira(doc),
    'h2. 제목\n\n{*}굵게{*}와 [링크|https://a.com], {{x\\{y\\}}}\n\n* 하나\n** 둘\n\n# (/) 끝\n\n{quote}\n인용\n{quote}\n\n{code:sh}\nls\n{code}\n\n||a||b||\n|1\\|2| |\n\n\\- 줄 첫 대시 \\*별표\\* a-b\n',
  );
});
