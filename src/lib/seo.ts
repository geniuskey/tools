/** 검색 · 공유에 쓰는 주소와 정보. 주소는 언제나 이 도메인을 정본으로 삼는다. */
export const SITE = 'https://tools.euiyun.com';
export const SITE_NAME = 'tools';
export const OG_IMAGE = `${SITE}/og.png`;
export const OG_IMAGE_ALT = 'tools 첫 화면: 단순한 도구를, 끝까지 만들었습니다. 데이터 뷰어 · 표 변환 · 마크다운 변환 카드';

export function absolute(path: string): string {
  return new URL(path, SITE).href;
}

/** <script type="application/ld+json"> 로 넣을 글. </script> 로 닫히지 않게 < 를 풀어 둔다. */
export function jsonLd(data: unknown): string {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}
