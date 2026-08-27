const cheerio = require('cheerio');
const { decodeEntities, truncate, shortenName } = require('../lib/helpers');

const API = 'https://api.wordpress.org/plugins/info/1.2/';
const UA = 'WPDeveloper-Plugin-Comparison/1.0 (internal tool)';

async function call(params) {
  const qs = new URLSearchParams(params);
  const res = await fetch(`${API}?${qs}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`WordPress.org API returned ${res.status}`);
  const json = await res.json();
  if (json && json.error) throw new Error(json.error === 'Plugin not found.' ? 'Plugin not found on WordPress.org.' : json.error);
  return json;
}

function htmlToText(html) {
  if (!html) return '';
  const $ = cheerio.load(`<div>${html}</div>`);
  $('script, style').remove();
  $('br').replaceWith('\n');
  $('li').each((_, el) => $(el).prepend('• '));
  $('h1,h2,h3,h4,p,li,div').each((_, el) => $(el).append('\n'));
  return decodeEntities($.root().text()).replace(/\n{3,}/g, '\n\n').replace(/[ \t]+/g, ' ').trim();
}

/** Full plugin record for one slug, normalized for our `plugins` table. */
async function fetchPlugin(slug) {
  const json = await call({
    action: 'plugin_information',
    'request[slug]': slug,
    'request[fields][sections]': '1',
    'request[fields][active_installs]': '1',
    'request[fields][ratings]': '1',
    'request[fields][short_description]': '1',
    'request[fields][homepage]': '1',
    'request[fields][tags]': '1',
  });
  return normalize(json);
}

function normalize(p) {
  return {
    slug: p.slug,
    name: shortenName(decodeEntities(p.name), p.slug),
    full_name: decodeEntities(p.name),
    version: p.version || null,
    // wp.org reports rating as 0-100; we store 0-5 stars.
    rating: typeof p.rating === 'number' ? Math.round((p.rating / 20) * 100) / 100 : null,
    num_ratings: p.num_ratings ?? null,
    active_installs: p.active_installs ?? null,
    last_updated: p.last_updated ? String(p.last_updated).slice(0, 10) : null,
    homepage: p.homepage || null,
    short_description: truncate(decodeEntities(p.short_description || ''), 400) || null,
    changelog: p.sections && p.sections.changelog ? truncate(htmlToText(p.sections.changelog), 20000) : null,
    description: p.sections && p.sections.description ? truncate(htmlToText(p.sections.description), 30000) : null,
    tags: p.tags ? Object.values(p.tags).map(decodeEntities) : [],
    wporg_url: `https://wordpress.org/plugins/${p.slug}/`,
  };
}

/**
 * Market mode: top plugins for a tag/search term, sorted by active installs.
 * `tag` uses the wp.org tag index; falling back to full-text search when a tag
 * returns nothing, since our internal category names aren't always wp.org tags.
 */
async function topPlugins(term, { limit = 12 } = {}) {
  const base = {
    action: 'query_plugins',
    'request[per_page]': String(Math.min(Math.max(limit * 2, 12), 60)),
    'request[fields][sections]': '0',
    'request[fields][active_installs]': '1',
    'request[fields][ratings]': '1',
    'request[fields][short_description]': '1',
  };
  const tag = String(term).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  // NOTE: do not send `request[browse]` alongside `request[tag]` — wp.org honours
  // `browse` and silently ignores the tag, returning globally popular plugins.
  let plugins = [];
  if (tag) {
    try {
      const byTag = await call({ ...base, 'request[tag]': tag });
      plugins = byTag.plugins || [];
    } catch { /* fall through to search */ }
  }

  if (!plugins.length) {
    const bySearch = await call({ ...base, 'request[search]': term });
    plugins = bySearch.plugins || [];
  }

  return plugins
    .map(normalize)
    .sort((a, b) => (b.active_installs || 0) - (a.active_installs || 0))
    .slice(0, limit);
}

module.exports = { fetchPlugin, topPlugins, htmlToText };
