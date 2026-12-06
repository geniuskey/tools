<script lang="ts">
  import type { Snippet } from 'svelte';
  import { toolById } from '$lib/tools';
  import { absolute, jsonLd, OG_IMAGE, OG_IMAGE_ALT, SITE, SITE_NAME } from '$lib/seo';
  import Logo from './Logo.svelte';
  import ThemeToggle from './ThemeToggle.svelte';
  import ToolDrawer from './ToolDrawer.svelte';

  let {
    tool,
    actions,
    children,
  }: { tool: string; actions?: Snippet; children: Snippet } = $props();

  const info = $derived(toolById(tool));
  const url = $derived(absolute(info.href));
  const title = $derived(`${info.title} — ${SITE_NAME}`);
  const ld = $derived(
    jsonLd({
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: info.name,
      alternateName: info.title,
      description: info.tagline,
      url,
      image: OG_IMAGE,
      inLanguage: 'ko',
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'Any',
      browserRequirements: 'Requires JavaScript',
      featureList: info.features,
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: 0, priceCurrency: 'KRW' },
      isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${SITE}/` },
    }),
  );
</script>

<svelte:head>
  <title>{title}</title>
  <meta name="description" content={info.tagline} />
  <link rel="canonical" href={url} />
  <meta property="og:title" content={title} />
  <meta property="og:description" content={info.tagline} />
  <meta property="og:site_name" content={SITE_NAME} />
  <meta property="og:type" content="website" />
  <meta property="og:locale" content="ko_KR" />
  <meta property="og:url" content={url} />
  <meta property="og:image" content={OG_IMAGE} />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content={OG_IMAGE_ALT} />
  <meta name="twitter:card" content="summary_large_image" />
  {@html ld}
</svelte:head>

<div class="shell app-scope" style:--app={info.color}>
  <header>
    <ToolDrawer />
    <a class="home" href="/" aria-label="도구 모음으로">
      <Logo />
      <span class="site">tools</span>
    </a>
    <span class="sep" aria-hidden="true">/</span>
    <h1>{info.name}</h1>
    <div class="actions">
      {#if actions}{@render actions()}{/if}
      <span class="theme"><ThemeToggle /></span>
    </div>
  </header>
  <main>
    {@render children()}
  </main>
</div>

<style>
  .shell {
    display: flex;
    flex-direction: column;
    height: 100dvh;
    min-height: 0;
  }
  header {
    flex: none;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 48px;
    padding: 0 10px 0 8px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }
  .home {
    display: flex;
    align-items: center;
    gap: 8px;
    text-decoration: none;
    border-radius: 6px;
  }
  .site {
    font-weight: 750;
    letter-spacing: -0.02em;
    color: var(--muted);
  }
  .home:hover .site {
    color: var(--text);
  }
  .sep {
    color: var(--border-strong);
  }
  h1 {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .actions {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .theme {
    display: contents;
  }
  main {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  @media (max-width: 520px) {
    .home,
    .sep {
      display: none;
    }
    /* 좁은 화면에서는 도구 버튼에 자리를 내준다 (첫 화면 · 테마는 서랍에 있다) */
    .theme {
      display: none;
    }
    header {
      padding: 0 8px 0 6px;
      gap: 6px;
    }
  }
</style>
