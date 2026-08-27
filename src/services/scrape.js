/** Lightweight cheerio scraping of a plugin's own website. */
const cheerio = require('cheerio');
const { truncate, decodeEntities } = require('../lib/helpers');

const UA = 'Mozilla/5.0 (compatible; WPDeveloper-Comparison/1.0; internal research tool)';
// Pages most likely to describe shipped functionality.
const CANDIDATE_PATHS = ['', '/features/', '/pricing/', '/changelog/', '/whats-new/', '/release-notes/'];

async function getHtml(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
    redirect: 'follow',
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  const type = res.headers.get('content-type') || '';
  if (!type.includes('html')) throw new Error('not HTML');
  return res.text();
}

/** Title + a readable text snapshot of the page's headings/intro copy. */
function extract(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, nav, footer, svg').remove();
  const title = decodeEntities($('title').first().text() || $('h1').first().text() || '').trim();
  const metaDesc = $('meta[name="description"], meta[property="og:description"]').first().attr('content') || '';
  const headings = $('h1, h2, h3').map((_, el) => $(el).text().replace(/\s+/g, ' ').trim()).get()
    .filter((t) => t.length > 2 && t.length < 120);
  const snippet = truncate([decodeEntities(metaDesc), ...headings.slice(0, 25)].filter(Boolean).join(' · '), 900);
  return { title: title || null, snippet: snippet || null };
}

/** Find an RSS feed advertised by a page, so blog pulls work without manual config. */
function discoverFeed(html, baseUrl) {
  const $ = cheerio.load(html);
  const href = $('link[rel="alternate"]')
    .filter((_, el) => /rss|atom|xml/i.test($(el).attr('type') || ''))
    .first().attr('href');
  if (!href) return null;
  try { return new URL(href, baseUrl).toString(); } catch { return null; }
}

/**
 * Scrape a site's key pages. Missing pages are skipped quietly — most plugin
 * sites only have a couple of these.
 */
async function scrapeSite(siteUrl, { maxPages = 4 } = {}) {
  let origin;
  try { origin = new URL(siteUrl).origin; } catch { throw new Error(`Invalid website URL: ${siteUrl}`); }

  // Fetched in parallel — plugin marketing sites are often slow (10s+ per page),
  // and doing these one at a time made a refresh take a minute.
  const settled = await Promise.all(CANDIDATE_PATHS.map(async (path) => {
    const url = `${origin}${path}`;
    try {
      return { path, url, html: await getHtml(url) };
    } catch (err) {
      return { path, url, error: err.message };
    }
  }));

  const pages = [];
  const errors = [];
  let feedUrl = null;

  for (const item of settled) {
    if (item.error) { errors.push(`${item.path || '/'}: ${item.error}`); continue; }
    if (!feedUrl) feedUrl = discoverFeed(item.html, item.url);
    if (pages.length >= maxPages) continue;
    const { title, snippet } = extract(item.html);
    if (title || snippet) pages.push({ url: item.url, title, snippet });
  }

  return { pages, feedUrl, errors };
}

module.exports = { scrapeSite, getHtml, extract, discoverFeed };
