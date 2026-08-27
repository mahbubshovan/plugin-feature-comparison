/**
 * Builds the evidence corpus for a plugin: everything it publicly publishes
 * about itself, gathered from several places rather than just its wordpress.org
 * blurb (which is a marketing summary and badly under-describes big plugins).
 *
 * Each segment carries the URL it came from, so a recorded status can link to
 * the exact page that proves it.
 *
 * Segment strength:
 *   strong — documentation pages, the site's own feature/pricing pages, the
 *            wp.org description and tags. A dedicated docs page for a feature is
 *            the single best signal that the feature actually shipped.
 *   weak   — changelog entries and blog posts. Suggestive, never conclusive.
 */
const cheerio = require('cheerio');
const { truncate, decodeEntities } = require('../lib/helpers');

const UA = 'Mozilla/5.0 (compatible; WPDeveloper-Comparison/1.0; internal research tool)';
const PAGE_TIMEOUT = 20000;

async function getText(url, { timeout = PAGE_TIMEOUT } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml' },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(String(res.status));
  return res.text();
}

/** Readable text from a page: title, meta description, headings and list items. */
function pageText(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, svg').remove();
  const title = decodeEntities($('title').first().text() || '').replace(/\s+/g, ' ').trim();
  const meta = $('meta[name="description"], meta[property="og:description"]').first().attr('content') || '';
  const headings = $('h1, h2, h3, h4').map((_, el) => $(el).text().replace(/\s+/g, ' ').trim()).get();
  const items = $('li').slice(0, 400).map((_, el) => $(el).text().replace(/\s+/g, ' ').trim()).get()
    .filter((t) => t.length > 2 && t.length < 160);
  return { title, text: [title, decodeEntities(meta), ...headings, ...items].filter(Boolean).join(' · ') };
}

/** Turn "/docs/configure-global-typography/" into "configure global typography". */
function slugWords(url) {
  try {
    const path = new URL(url).pathname;
    return path.split('/').filter(Boolean).join(' ').replace(/[-_]+/g, ' ').trim();
  } catch { return ''; }
}

async function fetchSitemapUrls(origin) {
  const candidates = ['/sitemap_index.xml', '/sitemap.xml', '/wp-sitemap.xml'];
  let index = null;
  let indexUrl = null;
  for (const path of candidates) {
    try {
      index = await getText(`${origin}${path}`, { timeout: 12000 });
      indexUrl = `${origin}${path}`;
      if (index && index.includes('<loc>')) break;
    } catch { /* try the next candidate */ }
  }
  if (!index) return { docUrls: [], pageUrls: [] };

  const locs = [...index.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
  const isSitemap = /<sitemapindex/i.test(index);

  if (!isSitemap) {
    // A flat sitemap: split by URL shape.
    return {
      docUrls: locs.filter((u) => /\/(docs?|documentation|knowledge-?base|kb|help)\//i.test(u)).slice(0, 400),
      pageUrls: locs.slice(0, 200),
      indexUrl,
    };
  }

  // A sitemap index: pull the docs and pages children only.
  const children = locs.filter((u) => /doc|page|product|feature/i.test(u)).slice(0, 4);
  const docUrls = [];
  const pageUrls = [];
  await Promise.all(children.map(async (child) => {
    try {
      const xml = await getText(child, { timeout: 15000 });
      const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
      if (/doc/i.test(child)) docUrls.push(...urls);
      else pageUrls.push(...urls);
    } catch { /* a missing child sitemap is fine */ }
  }));

  return { docUrls: docUrls.slice(0, 400), pageUrls: pageUrls.slice(0, 200), indexUrl };
}

/** Pull every <loc> out of a sitemap or sitemap index (following one level). */
async function collectAllUrls(origin, { max = 500 } = {}) {
  const candidates = ['/sitemap_index.xml', '/sitemap.xml', '/wp-sitemap.xml', '/sitemap-docs.xml'];
  for (const path of candidates) {
    let xml;
    try { xml = await getText(`${origin}${path}`, { timeout: 12000 }); }
    catch { continue; }
    if (!xml || !xml.includes('<loc>')) continue;

    const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
    if (!/<sitemapindex/i.test(xml)) return locs.slice(0, max);

    const urls = [];
    await Promise.all(locs.slice(0, 5).map(async (child) => {
      try {
        const childXml = await getText(child, { timeout: 12000 });
        urls.push(...[...childXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]));
      } catch { /* skip */ }
    }));
    if (urls.length) return urls.slice(0, max);
  }
  return [];
}

/**
 * Documentation frequently lives on its own subdomain (docs.example.com). Missing
 * those made competitors look thinner than they are, which would bias every
 * comparison in our favour — so they are probed explicitly.
 */
async function docSubdomainUrls(origin) {
  let host;
  try { host = new URL(origin).hostname.replace(/^www\./, ''); } catch { return []; }
  const hosts = ['docs', 'help', 'support', 'kb'].map((p) => `https://${p}.${host}`);
  const found = [];
  await Promise.all(hosts.map(async (candidate) => {
    try {
      const urls = await collectAllUrls(candidate, { max: 400 });
      // Everything on a docs subdomain counts as documentation.
      if (urls.length) found.push(...urls);
    } catch { /* subdomain doesn't exist */ }
  }));
  return found;
}

const DOC_INDEX_PATHS = ['/docs/', '/documentation/', '/knowledge-base/', '/help/'];
const FEATURE_PAGE_PATHS = ['', '/features/', '/pricing/', '/blocks/', '/widgets/', '/modules/'];

/**
 * @param {object} plugin  row from `plugins`
 * @param {object} info    normalised wp.org data (optional)
 * @returns {{segments: Array, errors: string[], stats: object}}
 */
async function build(plugin, info = null) {
  const segments = [];
  const errors = [];
  const wporgUrl = plugin.slug ? `https://wordpress.org/plugins/${plugin.slug}/` : null;

  // 1. wordpress.org material.
  if (info) {
    const claims = [info.description, info.short_description, (info.tags || []).join(', ')].filter(Boolean).join('\n\n');
    if (claims) segments.push({ kind: 'wp.org listing', url: wporgUrl, strength: 'strong', text: claims });
    if (info.changelog) segments.push({ kind: 'wp.org changelog', url: `${wporgUrl}#developers`, strength: 'weak', text: info.changelog });
  }

  let origin = null;
  if (plugin.url) {
    try { origin = new URL(plugin.url).origin; } catch { errors.push(`Invalid website URL: ${plugin.url}`); }
  }

  if (origin) {
    // 2. Documentation — the strongest signal available.
    let docUrls = [];
    try {
      const [maps, subUrls] = await Promise.all([
        fetchSitemapUrls(origin).catch(() => ({ docUrls: [], pageUrls: [] })),
        docSubdomainUrls(origin).catch(() => []),
      ]);
      docUrls = [...new Set([...maps.docUrls, ...subUrls])].slice(0, 600);
      if (maps.pageUrls.length) {
        const words = maps.pageUrls.map(slugWords).filter(Boolean).join(' · ');
        if (words) segments.push({ kind: 'site pages (sitemap)', url: maps.indexUrl, strength: 'strong', text: words });
      }
    } catch (err) { errors.push(`sitemap: ${err.message}`); }

    if (docUrls.length) {
      // Every documented feature contributes its own URL, so provenance stays exact.
      for (const url of docUrls) {
        const words = slugWords(url);
        if (words) segments.push({ kind: 'docs page', url, strength: 'strong', text: words, perUrl: true });
      }
    }

    // 3. Doc index + marketing pages, fetched in parallel.
    const paths = [...DOC_INDEX_PATHS.slice(0, docUrls.length ? 1 : 4), ...FEATURE_PAGE_PATHS];
    const fetched = await Promise.all(paths.map(async (path) => {
      const url = `${origin}${path}`;
      try { return { url, html: await getText(url) }; }
      catch (err) { return { url, error: err.message }; }
    }));
    for (const item of fetched) {
      if (item.error) { errors.push(`${item.url.replace(origin, '') || '/'}: ${item.error}`); continue; }
      const { title, text } = pageText(item.html);
      if (text && text.length > 40) {
        segments.push({ kind: 'site page', url: item.url, strength: 'strong', title, text: truncate(text, 40000) });
      }
    }
  }

  const stats = {
    segments: segments.length,
    docPages: segments.filter((s) => s.kind === 'docs page').length,
    chars: segments.reduce((n, s) => n + s.text.length, 0),
  };
  return { segments, errors, stats };
}

/**
 * Query a plugin site's own WordPress search. Used as a targeted second pass for
 * features the main corpus didn't cover.
 *
 * WordPress search matches loosely and happily returns unrelated posts, so a
 * result only counts as evidence when its *title* matches the feature pattern —
 * see evidence.js. Documentation hits outrank blog hits for the same reason a
 * docs page outranks a blog post: one describes the product, the other a topic.
 */
async function searchSite(origin, query) {
  const url = `${origin}/?s=${encodeURIComponent(query)}`;
  const html = await getText(url, { timeout: 18000 });
  const $ = cheerio.load(html);

  // Target the result list. A plain "every anchor" sweep is useless here: these
  // sites put a full block/feature menu in the nav, which appears on every page.
  const SELECTORS = [
    'article .entry-title a', 'article h2 a', 'article h3 a',
    '.entry-title a', '.post-title a', '.search-results a h2', 'main h2 a', 'main h3 a',
  ];
  const results = [];
  const seen = new Set();

  for (const selector of SELECTORS) {
    $(selector).each((_, el) => {
      const node = $(el);
      const anchor = node.is('a') ? node : node.closest('a');
      const href = anchor.attr('href');
      const title = decodeEntities(node.text()).replace(/\s+/g, ' ').trim();
      if (!href || !title || title.length < 6 || title.length > 160) return;
      let abs;
      try { abs = new URL(href, origin).toString(); } catch { return; }
      if (new URL(abs).origin !== origin || /[?&]s=/.test(abs) || seen.has(abs)) return;
      seen.add(abs);
      results.push({ title, url: abs, isDocs: /\/(docs?|documentation|knowledge-?base|kb)\//i.test(abs) });
    });
    if (results.length >= 5) break;
  }

  return { searchUrl: url, results: results.slice(0, 25) };
}

module.exports = { build, slugWords, pageText, searchSite, docSubdomainUrls };

