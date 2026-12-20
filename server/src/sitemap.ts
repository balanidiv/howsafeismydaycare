import { publicBaseUrl, SITEMAP_CHUNK } from "./config.js";

export function chunkUrls(urls: string[], size = SITEMAP_CHUNK): string[][] {
  if (size < 1) throw new Error("sitemap chunk size must be >= 1");
  if (!urls.length) return [[]];
  const out: string[][] = [];
  for (let i = 0; i < urls.length; i += size) out.push(urls.slice(i, i + size));
  return out;
}

export function xmlEscape(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c] || c
  );
}

export function urlsetXml(urls: string[]): string {
  const body = urls
    .map((u) => `  <url><loc>${xmlEscape(u)}</loc></url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

export function sitemapIndexXml(sitemaps: string[]): string {
  const body = sitemaps
    .map((u) => `  <sitemap><loc>${xmlEscape(u)}</loc></sitemap>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>\n`;
}

export function facilityUrls(base: string, operationNumbers: string[]): string[] {
  const root = base.replace(/\/$/, "");
  return [
    `${root}/`,
    `${root}/about`,
    ...operationNumbers.map((n) => `${root}/tx/${encodeURIComponent(n)}`),
  ];
}

export function buildSitemapIndex(operationNumbers: string[], env?: NodeJS.ProcessEnv, chunkSize = SITEMAP_CHUNK): {
  index: string;
  chunks: string[];
} {
  const base = publicBaseUrl(env);
  const urls = facilityUrls(base, operationNumbers);
  const groups = chunkUrls(urls, chunkSize);
  const locs = groups.map((_, i) => `${base}/sitemaps/tx-${i}.xml`);
  return {
    index: sitemapIndexXml(locs),
    chunks: groups.map(urlsetXml),
  };
}
