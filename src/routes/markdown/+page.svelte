<script lang="ts">
  import { onMount } from 'svelte';
  import ToolShell from '$lib/ui/ToolShell.svelte';
  import { load, save } from '$lib/storage';
  import { downloadBlob, timestamp } from '$lib/download';
  import { count } from '$lib/markdown/ast';
  import { defaultClean, type CleanOptions } from '$lib/markdown/clean';
  import { readInput, richEnough, SOURCE_NAMES } from '$lib/markdown/read';
  import { defaultWrite, FORMATS, formatById, toHtml, toText, write, type Format, type WriteOptions } from '$lib/markdown/write';

  const KEY = 'tools:markdown:v1';
  const PREVIEW = 200_000;
  const EXAMPLES: [string, string][] = [
    [
      '구글 문서',
      `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c"><h1 dir="ltr" style="line-height:1.38;margin-top:20pt"><span style="font-size:20pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;font-variant:normal">주간 회의록</span></h1><p dir="ltr" style="line-height:1.38"><span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:700">일시</span><span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400">: 12월 6일 </span><span style="font-size:11pt;font-family:Arial,sans-serif;font-style:italic">(금)</span><span style="font-size:11pt;font-family:Arial,sans-serif;font-weight:400"> · 자료는 </span><a href="https://www.google.com/url?q=https://example.com/report?utm_source%3Dnewsletter%26id%3D42&amp;sa=D&amp;source=editors" style="text-decoration:none"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#1155cc;text-decoration:underline">여기</span></a></p><h2 dir="ltr"><span style="font-size:16pt;font-family:Arial,sans-serif;font-weight:400">결정한 것</span></h2><ul style="margin-top:0;margin-bottom:0"><li dir="ltr" aria-level="1" style="list-style-type:disc;font-size:11pt"><p dir="ltr" role="presentation"><span style="font-size:11pt;font-weight:400">출시일을 </span><span style="font-size:11pt;font-weight:700">1월 15일</span><span style="font-size:11pt;font-weight:400">로</span></p></li><li dir="ltr" aria-level="2" style="list-style-type:circle"><p dir="ltr" role="presentation"><span style="font-size:11pt;text-decoration:line-through">12월 말</span><span style="font-size:11pt"> 은 어렵다</span></p></li><li dir="ltr" aria-level="1" style="list-style-type:disc"><p dir="ltr" role="presentation"><span style="font-size:11pt">설정 파일은 </span><span style="font-size:11pt;font-family:'Courier New',monospace">config.yaml</span></p></li></ul></b>`,
    ],
    [
      '지저분한 웹 페이지',
      `<div class="article-body" style="font-family: -apple-system; color: rgb(33, 37, 41); line-height: 1.7;"><h2 class="tit" style="margin: 0 0 12px; font-size: 22px;"><a class="anchor" aria-hidden="true" href="#intro"><svg viewBox="0 0 16 16"><path d="M0 0"/></svg></a>시작하기</h2><div class="desc"><span style="font-size: 15px;">설치는 </span><span style="font-size: 15px;"><code class="inline">npm install</code></span><span style="font-size: 15px;"> 한 줄이면 됩니다.<br><br>자세한 것은 <a href="/docs/guide?utm_campaign=spring&amp;ref=nav" class="link" target="_blank" style="color: #0969da;">안내서</a>를 보세요.</span></div><button class="copy-btn" onclick="copy()">복사</button><pre class="highlight language-js" style="background:#f6f8fa"><code><span class="kw">const</span> app = <span class="fn">create</span>();\n<span class="fn">app</span>.listen(<span class="num">3000</span>);</code></pre><table class="tbl" style="width:100%"><tr><th style="text-align:left">옵션</th><th style="text-align:right">기본값</th></tr><tr><td><code>port</code></td><td style="text-align:right">3000</td></tr><tr><td><code>host</code></td><td style="text-align:right">localhost</td></tr></table><span class="sr-only">새 창에서 열림</span><script>track('view')<\/script></div>`,
    ],
    ['마크다운', '# 출시 안내\n\n**새 버전**이 나왔습니다. 바뀐 점은 [변경 기록](https://example.com/changelog)을 보세요.\n\n- 속도 개선\n  - 첫 화면 *두 배* 빠르게\n- [x] 어두운 화면\n- [ ] 오프라인\n\n| 항목 | 이전 | 지금 |\n| :--- | ---: | ---: |\n| 시작 | 2.1초 | 0.9초 |\n\n> 업데이트는 자동으로 됩니다.\n\n```sh\nnpm update\n```\n'],
  ];
  const IMAGES: [CleanOptions['images'], string][] = [
    ['keep', '남기기'],
    ['alt', '대체 글로'],
    ['drop', '빼기'],
  ];

  // ── 상태 ──
  let src = $state('');
  /** 서식으로 붙여넣었을 때 같이 온 글 (글로만 읽기로 바꿀 때) */
  let alt = $state('');
  let fromHtml = $state(false);
  let format = $state<Format>('markdown');
  let view = $state<'code' | 'preview'>('code');
  let clean = $state<CleanOptions>({ ...defaultClean });
  let wo = $state<WriteOptions>({ ...defaultWrite });
  let ready = $state(false);
  let toast = $state('');
  let dragging = $state(false);
  let srcEl = $state<HTMLTextAreaElement>();

  const reading = $derived(readInput(src, $state.snapshot(clean)));
  const doc = $derived(reading?.doc ?? []);
  const empty = $derived(doc.length === 0);
  const info = $derived(formatById.get(format)!);
  const output = $derived(empty ? '' : write(doc, format, $state.snapshot(wo)));
  const showPreview = $derived(format === 'rich' || (view === 'preview' && (format === 'markdown' || format === 'html')));
  const preview = $derived(showPreview && !empty ? toHtml(doc, $state.snapshot(wo), 'preview') : '');
  const counts = $derived(count(doc));
  const stats = $derived(reading?.stats ?? null);
  const found = $derived(
    [
      counts.headings && `제목 ${counts.headings}`,
      counts.paragraphs && `문단 ${counts.paragraphs}`,
      counts.lists && `목록 ${counts.lists}`,
      counts.links && `링크 ${counts.links}`,
      counts.images && `그림 ${counts.images}`,
      counts.tables && `표 ${counts.tables}`,
      counts.code && `코드 ${counts.code}`,
    ].filter(Boolean),
  );
  const removed = $derived(
    stats
      ? [
          stats.styles && `style ${stats.styles.toLocaleString()}`,
          stats.classes && `class ${stats.classes.toLocaleString()}`,
          stats.wrappers && `감싼 span ${stats.wrappers.toLocaleString()}`,
          stats.dropped && `스크립트 · 단추 · 숨긴 것 ${stats.dropped}`,
          stats.trackers && `추적 꼬리표 ${stats.trackers}`,
          stats.redirects && `돌림 링크 ${stats.redirects}개를 진짜 주소로`,
        ].filter(Boolean)
      : [],
  );

  function say(msg: string) {
    toast = msg;
    setTimeout(() => toast === msg && (toast = ''), 2200);
  }

  // ── 읽기 ──
  /** 클립보드: 쓸 만한 서식(HTML)이 있으면 그쪽, 없으면 글 */
  function fromClipboard(text: string, htmlText: string): boolean {
    if (htmlText && richEnough(htmlText)) {
      src = htmlText;
      alt = text;
      fromHtml = true;
      return true;
    }
    if (!text.trim()) return false;
    src = text;
    alt = '';
    fromHtml = false;
    return true;
  }
  function onSrcPaste(e: ClipboardEvent) {
    const h = e.clipboardData?.getData('text/html') ?? '';
    if (!h || !richEnough(h)) return; // 글은 그대로 붙여넣는다
    e.preventDefault();
    fromClipboard(e.clipboardData?.getData('text/plain') ?? '', h);
  }
  const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable]');
  function onWindowPaste(e: ClipboardEvent) {
    if (typing(e.target)) return;
    if (fromClipboard(e.clipboardData?.getData('text/plain') ?? '', e.clipboardData?.getData('text/html') ?? '')) {
      e.preventDefault();
      say('붙여넣었습니다');
    }
  }
  function oninput() {
    // 손으로 고치면 그 글을 그대로 읽는다
    if (fromHtml && !src.trim()) {
      fromHtml = false;
      alt = '';
    }
  }
  function swapPlain() {
    if (!alt) return;
    const h = src;
    src = alt;
    alt = h;
    fromHtml = !fromHtml;
  }
  async function pasteButton() {
    try {
      if (navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const it of items) {
          const h = it.types.includes('text/html') ? await (await it.getType('text/html')).text() : '';
          const t = it.types.includes('text/plain') ? await (await it.getType('text/plain')).text() : '';
          if (fromClipboard(t, h)) return say('붙여넣었습니다');
        }
      }
      const t = await navigator.clipboard.readText();
      if (fromClipboard(t, '')) say('붙여넣었습니다');
    } catch {
      say('클립보드를 읽지 못했습니다 — ⌘V / Ctrl+V 로 붙여넣어 주세요');
    }
  }
  function loadExample(t: string) {
    src = t;
    alt = '';
    fromHtml = t.trimStart().startsWith('<');
  }
  function clear() {
    src = '';
    alt = '';
    fromHtml = false;
    srcEl?.focus();
  }

  async function readFile(file: File) {
    if (file.size > 10_000_000) return say('10 MB 보다 큰 파일은 읽지 않습니다');
    const buf = await file.arrayBuffer();
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      text = new TextDecoder('euc-kr').decode(buf);
    }
    src = text;
    alt = '';
    fromHtml = /\.html?$/i.test(file.name);
    say(`${file.name} 을 읽었습니다`);
  }
  function ondrop(e: DragEvent) {
    dragging = false;
    const f = e.dataTransfer?.files[0];
    if (!f) return;
    e.preventDefault();
    readFile(f);
  }
  function pickFile(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (f) readFile(f);
    (e.currentTarget as HTMLInputElement).value = '';
  }

  // ── 내보내기 ──
  async function copy() {
    if (!output) return;
    try {
      if (format === 'rich' && typeof ClipboardItem !== 'undefined') {
        const plainText = toText(doc, $state.snapshot(wo));
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([output], { type: 'text/html' }), 'text/plain': new Blob([plainText], { type: 'text/plain' }) })]);
        say('서식 있는 글로 복사했습니다 — 메일 · 문서에 붙여넣으세요');
      } else {
        await navigator.clipboard.writeText(output);
        say(`${info.name} 복사했습니다`);
      }
    } catch {
      say('복사하지 못했습니다');
    }
  }
  function download() {
    if (!output) return;
    const body = format === 'rich' || format === 'html' ? `<!doctype html>\n<meta charset="utf-8">\n${output}` : output;
    downloadBlob(new Blob([body], { type: `${info.mime};charset=utf-8` }), `글-${timestamp()}.${info.ext}`);
  }

  // ── 저장 ──
  onMount(() => {
    const s = load<Record<string, any>>(KEY, {});
    if (typeof s.src === 'string') src = s.src;
    if (typeof s.alt === 'string') alt = s.alt;
    fromHtml = s.fromHtml === true;
    if (formatById.has(s.format)) format = s.format;
    if (s.view === 'preview' || s.view === 'code') view = s.view;
    const pick = <T extends object>(base: T, v: unknown): T => {
      const o = { ...base };
      if (v && typeof v === 'object') for (const k of Object.keys(o) as (keyof T)[]) if (typeof (v as any)[k] === typeof o[k]) o[k] = (v as any)[k];
      return o;
    };
    clean = pick(defaultClean, s.clean);
    wo = pick(defaultWrite, s.wo);
    ready = true;
  });
  $effect(() => {
    const data = { src: src.length < 400_000 ? src : '', alt: alt.length < 400_000 ? alt : '', fromHtml, format, view, clean: $state.snapshot(clean), wo: $state.snapshot(wo) };
    if (!ready) return;
    const t = setTimeout(() => save(KEY, data), 300);
    return () => clearTimeout(t);
  });
</script>

<svelte:window onpaste={onWindowPaste} />

<ToolShell tool="markdown">
  <div class="md-tool">
    <div class="page">
      <section class="col left" aria-label="붙여넣기">
        <div class="card" class:drag={dragging} ondragover={(e) => (e.preventDefault(), (dragging = true))} ondragleave={() => (dragging = false)} {ondrop} role="group" aria-label="붙여넣기">
          <div class="cardhead">
            <h2>붙여넣기 <small>웹 페이지 · 구글 문서 · 워드 · 노션 · 마크다운 · HTML 소스</small></h2>
            <div class="tools">
              <button class="btn sm ghost" onclick={pasteButton}>클립보드에서</button>
              <label class="btn sm ghost file">파일 열기<input type="file" accept=".html,.htm,.md,.markdown,.txt,text/*" onchange={pickFile} /></label>
              <button class="btn sm ghost" disabled={!src} onclick={clear}>비우기</button>
            </div>
          </div>
          <label class="sr-only" for="md-src">원문</label>
          <textarea
            id="md-src"
            class="field src"
            class:html={fromHtml}
            bind:this={srcEl}
            bind:value={src}
            {oninput}
            onpaste={onSrcPaste}
            spellcheck="false"
            placeholder="웹 페이지 · 문서에서 복사한 글을 여기에 붙여넣으세요 (⌘V / Ctrl+V). 서식(HTML)으로 읽어 굵게 · 링크 · 제목 · 목록 · 표만 남깁니다."
          ></textarea>
          <p class="read" aria-live="polite">
            {#if reading && !empty}
              <span><b>{SOURCE_NAMES[reading.source]}</b>{reading.source === 'markdown' ? '으로' : reading.source === 'text' ? '로' : '에서'} 읽었습니다{#if found.length}{' · '}{found.join(' · ')}{/if}</span>
            {:else if src.trim()}
              읽을 글이 없습니다.
            {:else}
              <span>예시:</span>
              {#each EXAMPLES as [name, t] (name)}<button class="chip" onclick={() => loadExample(t)}>{name}</button>{/each}
            {/if}
          </p>
          {#if removed.length && !empty}<p class="hint">걷어 낸 것: {removed.join(' · ')}</p>{/if}
          {#if stats?.localImages}<p class="hint">주소가 없는 그림 {stats.localImages}개(붙여넣은 그림 · 내 PC 파일)는 대체 글로 바꿨습니다.</p>{/if}
          {#if reading?.source === 'excel'}<p class="hint">표만 다룬다면 <a href="/table">표 변환</a>에서 합친 칸 · 정렬까지 고칠 수 있습니다.</p>{/if}
          {#if alt}
            <p class="hint swap">
              {fromHtml ? '서식(HTML)으로 읽고 있습니다.' : '같이 온 글로 읽고 있습니다.'}
              <button class="link" onclick={swapPlain}>{fromHtml ? '서식 빼고 글로 읽기' : '서식으로 다시 읽기'}</button>
            </p>
          {/if}
        </div>

        <div class="card">
          <h2>정리</h2>
          <div class="grid">
            <div class="f">
              <span>링크</span>
              <div class="seg" role="group" aria-label="링크">
                <button aria-pressed={clean.links === 'keep'} onclick={() => (clean.links = 'keep')}>남기기</button>
                <button aria-pressed={clean.links === 'text'} onclick={() => (clean.links = 'text')}>글만</button>
              </div>
            </div>
            <div class="f">
              <span>그림</span>
              <div class="seg" role="group" aria-label="그림">
                {#each IMAGES as [id, name] (id)}<button aria-pressed={clean.images === id} onclick={() => (clean.images = id)}>{name}</button>{/each}
              </div>
            </div>
            <div class="f">
              <span>제목 단계</span>
              <div class="seg" role="group" aria-label="제목 단계">
                <button aria-pressed={wo.headingTop === 0} onclick={() => (wo.headingTop = 0)}>그대로</button>
                <button aria-pressed={wo.headingTop === 1} onclick={() => (wo.headingTop = 1)} title="가장 큰 제목이 # (h1) 이 되게">가장 큰 것 → #</button>
                <button aria-pressed={wo.headingTop === 2} onclick={() => (wo.headingTop = 2)} title="가장 큰 제목이 ## (h2) 가 되게">→ ##</button>
              </div>
            </div>
          </div>
          <label class="check"><input type="checkbox" bind:checked={clean.trackers} /> 링크의 추적 꼬리표 지우기 <small>(utm_* · fbclid · gclid …)</small></label>
          <label class="f wide">
            <span>기준 주소 <small>상대 주소(/img/a.png)를 이 주소에 붙여 풉니다</small></span>
            <input class="field" bind:value={clean.base} spellcheck="false" placeholder={reading?.base && !clean.base ? reading.base : 'https://example.com/글'} />
          </label>
        </div>
      </section>

      <section class="col right" aria-label="결과">
        <div class="card">
          <h2>무엇으로 바꿀까</h2>
          <div class="formats" role="radiogroup" aria-label="형식">
            {#each FORMATS as f (f.id)}
              <button role="radio" aria-checked={format === f.id} onclick={() => (format = f.id)}>{f.name}</button>
            {/each}
          </div>
          <p class="where">{info.where}</p>
          <div class="opts">
            {#if format === 'markdown'}
              <div class="grid">
                <div class="f">
                  <span>줄바꿈</span>
                  <div class="seg" role="group" aria-label="줄바꿈">
                    <button aria-pressed={wo.br === 'backslash'} onclick={() => (wo.br = 'backslash')}>\ 역슬래시</button>
                    <button aria-pressed={wo.br === 'spaces'} onclick={() => (wo.br = 'spaces')}>공백 두 칸</button>
                    <button aria-pressed={wo.br === 'html'} onclick={() => (wo.br = 'html')}>&lt;br&gt;</button>
                  </div>
                </div>
                <div class="f">
                  <span>목록 기호</span>
                  <div class="seg" role="group" aria-label="목록 기호">
                    {#each ['-', '*', '+'] as const as b (b)}<button aria-pressed={wo.bullet === b} onclick={() => (wo.bullet = b)}><code>{b}</code></button>{/each}
                  </div>
                </div>
                <div class="f">
                  <span>강조</span>
                  <div class="seg" role="group" aria-label="강조">
                    <button aria-pressed={wo.strong === '**'} onclick={() => ((wo.strong = '**'), (wo.em = '*'))}><code>**굵게** *기울임*</code></button>
                    <button aria-pressed={wo.strong === '__'} onclick={() => ((wo.strong = '__'), (wo.em = '_'))}><code>__굵게__ _기울임_</code></button>
                  </div>
                </div>
                <div class="f">
                  <span>제목</span>
                  <div class="seg" role="group" aria-label="제목 모양">
                    <button aria-pressed={wo.heading === 'atx'} onclick={() => (wo.heading = 'atx')}><code># 제목</code></button>
                    <button aria-pressed={wo.heading === 'setext'} onclick={() => (wo.heading = 'setext')} title="h1 · h2 는 밑줄(=== · ---)로"><code>제목 ===</code></button>
                  </div>
                </div>
                <div class="f">
                  <span>링크</span>
                  <div class="seg" role="group" aria-label="링크 모양">
                    <button aria-pressed={wo.links === 'inline'} onclick={() => (wo.links = 'inline')}><code>[글](주소)</code></button>
                    <button aria-pressed={wo.links === 'reference'} onclick={() => (wo.links = 'reference')} title="주소는 맨 아래에 모아서"><code>[글][1]</code></button>
                  </div>
                </div>
                <div class="f">
                  <span>표</span>
                  <div class="seg" role="group" aria-label="표">
                    <button aria-pressed={wo.table === 'gfm'} onclick={() => (wo.table = 'gfm')}>마크다운 표</button>
                    <button aria-pressed={wo.table === 'html'} onclick={() => (wo.table = 'html')} title="합친 칸 · 칸 안 목록을 그대로">HTML 그대로</button>
                  </div>
                </div>
              </div>
              {#if wo.table === 'gfm' && counts.tables}<label class="check"><input type="checkbox" bind:checked={wo.pad} /> 표 칸 너비 맞추기 <small>(한글은 두 칸으로 셉니다)</small></label>{/if}
            {:else if format === 'text'}
              <label class="check"><input type="checkbox" bind:checked={wo.textUrls} /> 링크 주소를 괄호로 붙이기 <small>안내서 (https://…)</small></label>
            {:else if format === 'rich'}
              <p class="hint">복사하면 굵게 · 링크 · 제목 · 목록 · 표가 그대로 붙습니다: Gmail · Outlook · 워드 · 한글 · 구글 문서 · 노션 · 슬랙. 글꼴 · 글자 크기 · 색은 붙여넣는 곳의 것을 따릅니다.</p>
            {/if}
          </div>
        </div>

        <div class="card out">
          <div class="cardhead">
            <h2>{info.name} {#if output}<small>{output.length.toLocaleString()}자</small>{/if}</h2>
            <div class="tools">
              {#if format === 'markdown' || format === 'html'}
                <div class="seg" role="group" aria-label="보기">
                  <button aria-pressed={view === 'code'} onclick={() => (view = 'code')}>코드</button>
                  <button aria-pressed={view === 'preview'} onclick={() => (view = 'preview')}>미리보기</button>
                </div>
              {/if}
              <button class="btn sm ghost" disabled={!output} onclick={download}>.{info.ext} 받기</button>
              <button class="btn sm primary" disabled={!output} onclick={copy}>복사</button>
            </div>
          </div>
          {#if empty}
            <p class="none">왼쪽에 붙여넣으면 여기에 나옵니다.</p>
          {:else if showPreview}
            <!-- 우리가 만든 HTML: 모든 글자를 이스케이프했고, 주소는 http · https · mailto 만 남겼다 -->
            <div class="rich">{@html preview}</div>
          {:else}
            <pre class="code" aria-label="{info.name} 결과">{output.length > PREVIEW ? output.slice(0, PREVIEW) + '\n…' : output}</pre>
            {#if output.length > PREVIEW}<p class="hint">앞부분만 보여 줍니다. 복사 · 받기에는 모두 들어갑니다.</p>{/if}
          {/if}
          {#if showPreview && counts.images}<p class="hint">미리보기에서는 바깥 그림을 불러오지 않고 자리만 표시합니다. 복사 · 받기에는 그림 주소가 그대로 들어갑니다.</p>{/if}
        </div>
      </section>
    </div>
  </div>
  {#if toast}<p class="toast" role="status">{toast}</p>{/if}
</ToolShell>

<style>
  .md-tool {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
    align-items: start;
    gap: 12px;
    padding: 14px;
    max-width: 1440px;
    margin: 0 auto;
  }
  .col {
    display: grid;
    gap: 12px;
    min-width: 0;
  }
  .right {
    position: sticky;
    top: 14px;
  }
  .card {
    display: grid;
    gap: 10px;
    min-width: 0;
    padding: 14px 16px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface);
  }
  .card.drag {
    border-color: var(--app);
    box-shadow: 0 0 0 3px var(--app-soft);
  }
  .card h2 {
    font-size: 13px;
    font-weight: 700;
    color: var(--muted);
  }
  .card h2 small {
    margin-left: 6px;
    font-size: 12px;
    font-weight: 400;
    color: var(--faint);
  }
  .cardhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .file {
    position: relative;
    overflow: hidden;
    cursor: pointer;
  }
  .file input {
    position: absolute;
    inset: 0;
    opacity: 0;
    cursor: pointer;
  }
  .src {
    width: 100%;
    min-height: 220px;
    max-height: 52vh;
    resize: vertical;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .src.html {
    font-size: 11.5px;
    color: var(--muted);
  }
  .src:focus {
    border-color: var(--app);
    outline: 3px solid var(--app-soft);
    outline-offset: 0;
  }
  .read {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    font-size: 13px;
    color: var(--muted);
  }
  .read b {
    color: var(--app);
  }
  .chip {
    height: 26px;
    padding: 0 10px;
    border: 1px dashed var(--app-line);
    border-radius: 99px;
    background: var(--surface);
    font-size: 12px;
    font-weight: 600;
  }
  .chip:hover {
    background: var(--app-soft);
  }
  .hint {
    font-size: 12px;
    line-height: 1.7;
    color: var(--faint);
  }
  .hint a,
  .link {
    color: var(--app);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .swap {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .grid {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 16px;
  }
  .f {
    display: grid;
    gap: 4px;
    min-width: 0;
    font-size: 12px;
    font-weight: 650;
    color: var(--muted);
  }
  .f small {
    margin-left: 4px;
    font-weight: 400;
    color: var(--faint);
  }
  .f .field {
    width: 100%;
    font-weight: 400;
    color: var(--text);
  }
  .seg code {
    font-family: var(--mono);
    font-size: 11.5px;
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
  }
  .check input {
    accent-color: var(--app);
  }
  .check small {
    font-size: 12px;
    color: var(--faint);
  }
  .formats {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .formats button {
    height: 30px;
    padding: 0 12px;
    border: 1px solid var(--border-strong);
    border-radius: 99px;
    background: var(--surface);
    font-size: 12.5px;
    color: var(--muted);
  }
  .formats button:hover {
    border-color: var(--app-line);
    color: var(--text);
  }
  .formats button[aria-checked='true'] {
    border-color: var(--app);
    background: var(--app-soft);
    color: var(--text);
    font-weight: 650;
  }
  .where {
    font-size: 12.5px;
    color: var(--faint);
  }
  .opts {
    display: grid;
    gap: 8px;
    justify-items: start;
  }
  .opts:empty {
    display: none;
  }
  .out {
    gap: 8px;
  }
  .code {
    margin: 0;
    max-height: min(66vh, 720px);
    overflow: auto;
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--surface-2);
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.55;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .rich {
    max-height: min(66vh, 720px);
    overflow: auto;
    padding: 14px 18px;
    border-radius: 10px;
    background: #fff;
    color: #1f2328;
    font-size: 14px;
    line-height: 1.65;
    color-scheme: light;
    overflow-wrap: anywhere;
  }
  .rich :global(:is(h1, h2, h3, h4, h5, h6)) {
    margin: 1em 0 0.4em;
    line-height: 1.3;
    font-weight: 700;
  }
  .rich :global(h1) {
    font-size: 1.7em;
  }
  .rich :global(h2) {
    font-size: 1.4em;
  }
  .rich :global(h3) {
    font-size: 1.2em;
  }
  .rich :global(:is(h1, h2, h3, h4, h5, h6):first-child),
  .rich :global(p:first-child) {
    margin-top: 0;
  }
  .rich :global(p),
  .rich :global(ul),
  .rich :global(ol),
  .rich :global(blockquote),
  .rich :global(pre),
  .rich :global(table) {
    margin: 0 0 0.8em;
  }
  .rich :global(ul),
  .rich :global(ol) {
    padding-left: 1.6em;
  }
  .rich :global(ul) {
    list-style: disc;
  }
  .rich :global(ol) {
    list-style: decimal;
  }
  .rich :global(li > ul),
  .rich :global(li > ol) {
    margin: 0.2em 0;
  }
  .rich :global(a) {
    color: #0969da;
    text-decoration: underline;
  }
  .rich :global(code) {
    padding: 1px 4px;
    border-radius: 4px;
    background: #eff1f3;
    font-family: var(--mono);
    font-size: 0.88em;
  }
  .rich :global(pre) {
    padding: 10px 12px;
    border-radius: 8px;
    background: #f6f8fa;
    overflow: auto;
  }
  .rich :global(pre code) {
    padding: 0;
    background: none;
  }
  .rich :global(blockquote) {
    padding-left: 12px;
    border-left: 3px solid #d0d7de;
    color: #59636e;
  }
  .rich :global(table) {
    border-collapse: collapse;
  }
  .rich :global(:is(th, td)) {
    padding: 4px 9px;
    border: 1px solid #d0d7de;
  }
  .rich :global(th) {
    background: #f6f8fa;
  }
  .rich :global(hr) {
    margin: 1.2em 0;
    border: 0;
    border-top: 1px solid #d0d7de;
  }
  .rich :global(mark) {
    background: #fff3bf;
  }
  .rich :global(.ph) {
    display: inline-block;
    padding: 2px 8px;
    border: 1px dashed #adb5bd;
    border-radius: 6px;
    font-size: 12px;
    color: #59636e;
  }
  .none {
    padding: 30px 0;
    text-align: center;
    font-size: 13px;
    color: var(--faint);
  }
  .toast {
    position: fixed;
    left: 50%;
    bottom: 22px;
    transform: translateX(-50%);
    padding: 7px 14px;
    border-radius: 99px;
    background: var(--text);
    color: var(--bg);
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    z-index: 60;
  }
  @media (max-width: 960px) {
    .page {
      grid-template-columns: minmax(0, 1fr);
      padding: 10px;
      gap: 10px;
    }
    .right {
      position: static;
    }
  }
  @media (max-width: 520px) {
    .card {
      padding: 12px;
    }
  }
</style>
