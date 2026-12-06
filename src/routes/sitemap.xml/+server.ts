import { execFileSync } from 'node:child_process';
import { tools } from '$lib/tools';
import { absolute } from '$lib/seo';

export const prerender = true;

/** 그 쪽의 파일이 마지막으로 바뀐 날(커밋 날짜). git 이 없으면 lastmod 를 빼고 쓴다. */
function lastmod(paths: string[]): string | null {
  try {
    const out = execFileSync('git', ['log', '-1', '--format=%cs', '--', ...paths], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function GET() {
  const pages = [
    { path: '/', files: ['src/routes/+page.svelte', 'src/lib/tools.ts'] },
    ...tools.map((tool) => ({ path: tool.href, files: [`src/routes${tool.href}`, `src/lib${tool.href}`] })),
  ];
  const entries = pages.map(({ path, files }) => {
    const date = lastmod(files);
    return `  <url><loc>${escape(absolute(path))}</loc>${date ? `<lastmod>${date}</lastmod>` : ''}</url>`;
  });

  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
