/**
 * Research feed orchestrator.
 *
 * Pulls leads about a plugin from every configured source and stores them as
 * `research_sources` rows. Deliberately does NOT touch `plugin_features`:
 * marketing copy, video titles and changelog wording routinely run ahead of what
 * actually shipped, so a human confirms every status change. See docs/README.
 */
const db = require('../db');
const wporg = require('./wporg');
const scrape = require('./scrape');
const rss = require('./rss');
const search = require('./search');
const youtube = require('./youtube');
const { nowIso, truncate } = require('../lib/helpers');

const upsert = db.prepare(`
  INSERT INTO research_sources (plugin_id, source_type, url, title, snippet, published_at, fetched_at)
  VALUES (@plugin_id, @source_type, @url, @title, @snippet, @published_at, @fetched_at)
  ON CONFLICT (plugin_id, url) DO UPDATE SET
    title       = excluded.title,
    snippet     = excluded.snippet,
    published_at= COALESCE(excluded.published_at, research_sources.published_at),
    fetched_at  = excluded.fetched_at
`);

function save(pluginId, rows) {
  let added = 0;
  const before = db.prepare('SELECT COUNT(*) AS c FROM research_sources WHERE plugin_id = ?').get(pluginId).c;
  const tx = db.transaction((items) => {
    for (const row of items) {
      if (!row.url) continue;
      upsert.run({
        plugin_id: pluginId,
        source_type: row.source_type,
        url: row.url,
        title: truncate(row.title || row.url, 300),
        snippet: row.snippet || null,
        published_at: row.published_at || null,
        fetched_at: nowIso(),
      });
    }
  });
  tx(rows);
  added = db.prepare('SELECT COUNT(*) AS c FROM research_sources WHERE plugin_id = ?').get(pluginId).c - before;
  return added;
}

/** Run every available source for one plugin. Individual failures are collected, not thrown. */
async function refreshForPlugin(plugin) {
  const rows = [];
  const errors = [];
  const ran = [];

  // 1. WordPress.org changelog — a pointer to the listing, plus a cached text snapshot.
  if (plugin.slug) {
    try {
      const info = await wporg.fetchPlugin(plugin.slug);
      rows.push({
        source_type: 'wp_org_changelog',
        url: `${info.wporg_url}#developers`,
        title: `${info.name} — changelog (v${info.version || '?'})`,
        snippet: truncate(info.changelog || info.short_description || '', 600),
        published_at: info.last_updated,
      });
      ran.push('wp.org changelog');
    } catch (err) {
      errors.push(`WordPress.org: ${err.message}`);
    }
  }

  // 2. Official website pages (features / pricing / changelog).
  let discoveredFeed = null;
  if (plugin.url) {
    try {
      const site = await scrape.scrapeSite(plugin.url);
      discoveredFeed = site.feedUrl;
      for (const page of site.pages) {
        rows.push({ source_type: 'official_site', url: page.url, title: page.title, snippet: page.snippet, published_at: null });
      }
      ran.push(`official site (${site.pages.length} page${site.pages.length === 1 ? '' : 's'})`);
      if (site.errors.length && !site.pages.length) errors.push(`Official site: ${site.errors.join('; ')}`);
    } catch (err) {
      errors.push(`Official site: ${err.message}`);
    }
  }

  // 3. Blog posts via RSS, falling back to web search when there's no feed.
  const feedUrl = plugin.rss_url || discoveredFeed;
  let gotBlog = false;
  if (feedUrl) {
    try {
      const items = await rss.fetchFeed(feedUrl);
      for (const item of items) rows.push({ source_type: 'blog', ...item });
      gotBlog = items.length > 0;
      ran.push(`blog RSS (${items.length} post${items.length === 1 ? '' : 's'})`);
      // Remember a feed we discovered so later refreshes skip re-discovery.
      if (!plugin.rss_url && discoveredFeed) {
        db.prepare('UPDATE plugins SET rss_url = ? WHERE id = ?').run(discoveredFeed, plugin.id);
      }
    } catch (err) {
      errors.push(`RSS (${feedUrl}): ${err.message}`);
    }
  }
  if (!gotBlog) {
    try {
      const { results, reason, provider } = await search.search(`"${plugin.name}" new feature OR update OR changelog`);
      for (const r of results) rows.push({ source_type: 'web_search', ...r });
      if (reason) errors.push(reason);
      else ran.push(`web search via ${provider} (${results.length})`);
    } catch (err) {
      errors.push(`Web search: ${err.message}`);
    }
  }

  // 4. YouTube coverage.
  try {
    const { results, reason } = await youtube.searchVideos(`"${plugin.name}" review OR tutorial OR "what's new"`);
    for (const v of results) {
      rows.push({ source_type: 'youtube', url: v.url, title: v.channel ? `${v.title} — ${v.channel}` : v.title, snippet: v.snippet, published_at: v.published_at });
    }
    if (reason) errors.push(reason);
    else ran.push(`YouTube (${results.length} video${results.length === 1 ? '' : 's'})`);
  } catch (err) {
    errors.push(`YouTube: ${err.message}`);
  }

  // 5. Social links are quick-access only — public APIs are too limited to pull from.
  for (const [label, url] of [['Twitter/X', plugin.twitter_url], ['Facebook', plugin.facebook_url], ['LinkedIn', plugin.linkedin_url]]) {
    if (url) rows.push({ source_type: 'social', url, title: `${label} — ${plugin.name}`, snippet: 'Open and check manually; social APIs are not pulled automatically.', published_at: null });
  }

  const added = save(plugin.id, rows);
  db.prepare('UPDATE plugins SET last_research_at = ? WHERE id = ?').run(nowIso(), plugin.id);

  return { total: rows.length, added, updated: rows.length - added, ran, errors };
}

module.exports = { refreshForPlugin };
