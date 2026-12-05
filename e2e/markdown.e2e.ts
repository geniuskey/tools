// 마크다운 변환의 핵심 흐름. 실행: BASE_URL=http://localhost:4317 npx tsx --test e2e/markdown.e2e.ts
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser, type Page } from 'playwright-core';

const BASE = process.env.BASE_URL ?? 'http://localhost:4317';
const SHOTS = 'e2e/screenshots';
const opened: Browser[] = [];
afterEach(async () => {
  for (const b of opened.splice(0)) await b.close().catch(() => {});
});

async function open(path: string, viewport = { width: 1440, height: 900 }, dark = false) {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome' });
  opened.push(browser);
  const ctx = await browser.newContext({ viewport, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(BASE + path, { waitUntil: 'networkidle' });
  return { browser, page, errors };
}

/** 웹 페이지에서 복사한 것처럼 글과 HTML 을 함께 붙여넣는다 */
async function pasteRich(page: Page, text: string, html: string, target = 'body') {
  await page.evaluate(
    ([t, h, sel]) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', t);
      dt.setData('text/html', h);
      document.querySelector(sel)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    [text, html, target],
  );
}

test('마크다운 변환: 서식 붙여넣기 → 마크다운 · 깨끗한 HTML · 서식 있는 글 · 거꾸로', async () => {
  const { page, errors } = await open('/markdown');
  const out = page.locator('pre.code');

  const html = `<meta charset="utf-8"><div class="post" style="font-family:Arial;color:#333"><h2 class="t" style="font-size:22px">시작하기</h2><p><span style="font-weight:700">굵게</span> 와 <a href="https://example.com/a?utm_source=mail&id=3" class="lnk" style="color:blue">링크</a><img src="https://example.com/i.png" alt="그림"></p><ul><li>하나</li><li>둘</li></ul><script>x()</script><button>복사</button></div>`;
  await pasteRich(page, '시작하기\n굵게 와 링크\n하나\n둘', html);
  await page.getByText('에서 읽었습니다').waitFor();
  assert.match(await page.locator('.read').innerText(), /웹 페이지 \(HTML\)에서 읽었습니다 · 제목 1 · 문단 1 · 목록 1 · 링크 1 · 그림 1/);
  assert.match(await page.locator('.hint').first().innerText(), /걷어 낸 것: style 4 · class 3 · 감싼 span 1 · 스크립트 · 단추 · 숨긴 것 2 · 추적 꼬리표 1/);
  assert.equal(await out.innerText(), '## 시작하기\n\n**굵게** 와 [링크](https://example.com/a?id=3)![그림](https://example.com/i.png)\n\n- 하나\n- 둘\n');
  await page.screenshot({ path: `${SHOTS}/markdown-paste.png` });

  // 마크다운 옵션: 목록 기호 · 제목 단계
  await page.getByRole('group', { name: '목록 기호' }).getByRole('button', { name: '*' }).click();
  await page.getByRole('button', { name: '가장 큰 것 → #' }).click();
  assert.match(await out.innerText(), /^# 시작하기\n[\s\S]*\n\* 하나\n\* 둘\n$/);

  // 미리보기: 바깥 그림은 자리표로 (CSP 에 막히지 않게)
  await page.getByRole('group', { name: '보기' }).getByRole('button', { name: '미리보기' }).click();
  await page.locator('.rich h1').waitFor();
  assert.equal(await page.locator('.rich .ph').innerText(), '🖼 그림');
  assert.equal(await page.locator('.rich img').count(), 0);

  // 깨끗한 HTML: style · class · script 없이
  await page.getByRole('radio', { name: '깨끗한 HTML' }).click();
  await page.getByRole('group', { name: '보기' }).getByRole('button', { name: '코드' }).click();
  const clean = await out.innerText();
  assert.match(clean, /^<h1>시작하기<\/h1>\n<p><strong>굵게<\/strong> 와 <a href="https:\/\/example.com\/a\?id=3">링크<\/a>/);
  assert.doesNotMatch(clean, /style=|class=|script|복사/);

  // 서식 있는 글: 복사하면 HTML 과 글이 같이 들어간다
  await page.getByRole('radio', { name: '서식 있는 글' }).click();
  await page.getByRole('button', { name: '복사', exact: true }).click();
  await page.getByText('서식 있는 글로 복사했습니다').waitFor();
  const clip = await page.evaluate(async () => {
    const [it] = await navigator.clipboard.read();
    return { html: await (await it.getType('text/html')).text(), text: await (await it.getType('text/plain')).text() };
  });
  assert.match(clip.html, /<strong>굵게<\/strong>/);
  assert.match(clip.text, /^시작하기\n\n굵게 와 링크 \(https:\/\/example.com\/a\?id=3\)/);

  // 서식 빼고 글로 읽기 ↔ 다시
  await page.getByRole('button', { name: '서식 빼고 글로 읽기' }).click();
  assert.match(await page.locator('.read').innerText(), /일반 글로 읽었습니다/);
  await page.getByRole('button', { name: '서식으로 다시 읽기' }).click();
  assert.match(await page.locator('.read').innerText(), /웹 페이지/);

  // 마크다운을 붙여넣으면 거꾸로
  await page.getByRole('button', { name: '비우기' }).click();
  await page.locator('#md-src').fill('# 제목\n\n**굵게**와 [링크](https://a.com)\n\n- [x] 끝');
  await page.getByRole('radio', { name: '깨끗한 HTML' }).click();
  assert.equal(await out.innerText(), '<h1>제목</h1>\n<p><strong>굵게</strong>와 <a href="https://a.com">링크</a></p>\n<ul>\n  <li><input type="checkbox" disabled checked> 끝</li>\n</ul>\n');
  await page.getByRole('radio', { name: 'Jira · Confluence' }).click();
  assert.equal(await out.innerText(), 'h1. 제목\n\n{*}굵게{*}와 [링크|https://a.com]\n\n* (/) 끝\n');

  // 다시 열어도 남아 있다
  await page.waitForTimeout(400);
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await page.locator('#md-src').inputValue(), '# 제목\n\n**굵게**와 [링크](https://a.com)\n\n- [x] 끝');
  assert.match(await out.innerText(), /^h1\. 제목/);

  assert.deepEqual(errors, []);
});

test('마크다운 변환: 예시 · 좁은 화면 · 어두운 화면', async () => {
  const { page, errors } = await open('/markdown', { width: 390, height: 860 }, true);
  await page.getByRole('button', { name: '구글 문서' }).click();
  await page.getByText('구글 문서에서 읽었습니다').waitFor();
  const md = await page.locator('pre.code').innerText();
  assert.match(md, /^# 주간 회의록\n\n\*\*일시\*\*: 12월 6일 \*\(금\)\* · 자료는 \[여기\]\(https:\/\/example.com\/report\?id=42\)/);
  assert.match(md, /- 출시일을 \*\*1월 15일\*\*로\n {2}- ~~12월 말~~ 은 어렵다\n- 설정 파일은 `config.yaml`/);
  assert.match(await page.locator('.hint').first().innerText(), /돌림 링크 1개를 진짜 주소로/);
  await page.screenshot({ path: `${SHOTS}/markdown-mobile-dark.png`, fullPage: true });
  assert.deepEqual(errors, []);
});
