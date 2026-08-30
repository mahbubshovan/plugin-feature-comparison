/**
 * Evidence scanner.
 *
 * Gathers what a plugin publishes about itself — documentation pages, its own
 * feature/pricing pages, the wordpress.org listing, the changelog — and records
 * a status for each feature that material actually supports, linking the page
 * that proves it.
 *
 * Rules that keep this honest:
 *  1. Documentation is the strongest signal. A dedicated docs page for a feature
 *     is near-conclusive that it shipped; a marketing blurb is not.
 *  2. A mention found only in a changelog or a blog post never sets a status —
 *     it is filed as a flag for a person to check.
 *  3. Silence is not evidence. An unmatched feature stays `unknown`, never
 *     `not_supported` — plenty of real features are simply undocumented.
 *  4. Everything written is flagged `needs_verification`, and a status a person
 *     set is never overwritten.
 */
const db = require('./../db');
const wporg = require('./wporg');
const corpus = require('./corpus');
const { PATTERNS } = require('../lib/feature-patterns');
const { nowIso, truncate } = require('../lib/helpers');

const MAX_SITE_SEARCHES = 10;

const STOPWORDS = new Set(['with','and','or','per','for','the','a','an','of','to','in','on','by','via','level','support','controls','control']);

/**
 * Features added by hand have no curated pattern, so derive one from the name:
 * its significant words, required to appear together. Strict on purpose — a
 * loose fallback would invent support for anything vaguely related.
 */
function fallbackPatterns(name) {
  const words = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  if (!words.length) return null;
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return [new RegExp(escaped.join('[\\s\\-/]{0,3}'), 'i')];
}

const patternsFor = (feature) =>
  (PATTERNS[feature.category] || {})[feature.name] || fallbackPatterns(feature.name);

function firstMatch(text, patterns) {
  for (const re of patterns) {
    const rx = new RegExp(re.source, re.flags.replace('g', ''));
    const m = rx.exec(text);
    if (!m) continue;
    const start = Math.max(0, m.index - 90);
    const end = Math.min(text.length, m.index + m[0].length + 90);
    let snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
    if (start > 0) snippet = `…${snippet}`;
    if (end < text.length) snippet = `${snippet}…`;
    return { matched: m[0], snippet };
  }
  return null;
}

/** Match every feature against the corpus, strongest segments first. */
function matchCorpus(features, segments) {
  const strongSegments = segments.filter((s) => s.strength === 'strong');
  const weakSegments = segments.filter((s) => s.strength === 'weak');

  const proven = [];
  const flagged = [];
  const unmatched = [];

  for (const feature of features) {
    const patterns = patternsFor(feature);
    if (!patterns) { unmatched.push(feature); continue; }

    // Prefer documentation over anything else when several segments match.
    const ordered = [...strongSegments].sort((a, b) => (b.kind === 'docs page') - (a.kind === 'docs page'));
    let found = null;
    for (const segment of ordered) {
      const hit = firstMatch(segment.text, patterns);
      if (hit) { found = { segment, ...hit }; break; }
    }
    if (found) { proven.push({ feature, ...found }); continue; }

    let weak = null;
    for (const segment of weakSegments) {
      const hit = firstMatch(segment.text, patterns);
      if (hit) { weak = { segment, ...hit }; break; }
    }
    if (weak) flagged.push({ feature, ...weak });
    else unmatched.push(feature);
  }

  return { proven, flagged, unmatched };
}

/**
 * Second pass for features the corpus missed: ask the plugin site's own search.
 * A result counts only when its *title* matches the feature pattern — WordPress
 * search returns loosely related posts for anything.
 */
async function searchPass(plugin, unmatched, { limit = MAX_SITE_SEARCHES, concurrency = 4 } = {}) {
  const proven = [];
  const flagged = [];
  const stillUnmatched = [];
  const errors = [];

  let origin = null;
  try { origin = plugin.url ? new URL(plugin.url).origin : null; } catch { origin = null; }
  if (!origin) return { proven, flagged, stillUnmatched: unmatched, errors, searches: 0 };

  const queue = unmatched.slice(0, limit);
  stillUnmatched.push(...unmatched.slice(limit));

  // Searched in small parallel batches — these sites take seconds per request.
  for (let i = 0; i < queue.length; i += concurrency) {
    const batch = queue.slice(i, i + concurrency);
    await Promise.all(batch.map(async (feature) => {
      const patterns = patternsFor(feature);
      if (!patterns) { stillUnmatched.push(feature); return; }
      const query = feature.name.replace(/[/&]/g, ' ').replace(/\s+/g, ' ').trim();
      try {
        const { results, searchUrl } = await corpus.searchSite(origin, query);
        const hit = results.find((r) => firstMatch(r.title, patterns));
        if (!hit) { stillUnmatched.push(feature); return; }
        const match = firstMatch(hit.title, patterns);
        const entry = {
          feature,
          segment: { kind: hit.isDocs ? 'docs page (site search)' : 'blog post (site search)', url: hit.url, searchUrl },
          matched: match.matched,
          snippet: hit.title,
        };
        // Documentation proves it; a blog post only earns a flag.
        if (hit.isDocs) proven.push(entry);
        else flagged.push(entry);
      } catch (err) {
        errors.push(`search "${query}": ${err.message}`);
        stillUnmatched.push(feature);
      }
    }));
  }

  return { proven, flagged, stillUnmatched, errors, searches: queue.length };
}

/** "…/docs/configure-global-typography/" → "Configure Global Typography" */
function humanizeUrl(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1] || parts[0] || '';
    return last.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
  } catch { return ''; }
}

/**
 * Short, readable provenance. The full context is one click away on the source
 * link, so the note stays a label rather than a wall of scraped text.
 */
function describe(segment, matched) {
  switch (segment.kind) {
    case 'docs page':
    case 'docs page (site search)': {
      const name = humanizeUrl(segment.url);
      return name ? `Documented: ${name}` : 'Documented on the plugin site';
    }
    case 'wp.org listing':
      return `Listed on wordpress.org as “${matched}”`;
    case 'site pages (sitemap)':
      return `Published page for “${matched}”`;
    case 'site page': {
      let path = '';
      try { path = new URL(segment.url).pathname; } catch { path = ''; }
      return `On the plugin site (${path || '/'}) as “${matched}”`;
    }
    case 'blog post (site search)':
      return `Blog post mentions “${matched}” — not documented, confirm first`;
    case 'wp.org changelog':
      return `Changelog mentions “${matched}” — confirm before recording`;
    default:
      return `Mentions “${matched}”`;
  }
}

const readExisting = db.prepare('SELECT * FROM plugin_features WHERE plugin_id = ? AND feature_id = ?');
const isHumanVerified = (row) => Boolean(row && row.verified_at && !row.needs_verification);

const upsert = db.prepare(`
  INSERT INTO plugin_features (plugin_id, feature_id, status, notes, source_url, needs_verification, verified_at, updated_at)
  VALUES (@plugin_id, @feature_id, @status, @notes, @source_url, 1, NULL, @updated_at)
  ON CONFLICT (plugin_id, feature_id) DO UPDATE SET
    status = excluded.status, notes = excluded.notes, source_url = excluded.source_url,
    needs_verification = 1, verified_at = NULL, updated_at = excluded.updated_at
`);

/** Scan one plugin across every available source and write the results. */
async function scanPlugin(plugin, { info = null, deep = true, category = null } = {}) {
  // Usually a plugin is scored against its own category, but a comparison can be
  // built on any feature list — so allow scanning against that list too, or the
  // off-category columns could never hold data.
  const targetCategory = category || plugin.category;
  const features = db.prepare('SELECT * FROM features WHERE category = ? ORDER BY sort_order, name').all(targetCategory);
  if (!features.length) return { ok: false, reason: `No feature list defined for "${targetCategory}".` };
  if (!plugin.slug && !plugin.url) {
    return { ok: false, reason: `${plugin.name} has neither a WordPress.org slug nor a website, so there is nothing to read.` };
  }

  const data = info || (plugin.slug ? await wporg.fetchPlugin(plugin.slug) : null);
  const built = await corpus.build(plugin, data);
  const errors = [...built.errors];

  let { proven, flagged, unmatched } = matchCorpus(features, built.segments);

  let searches = 0;
  if (deep && unmatched.length) {
    const pass = await searchPass(plugin, unmatched);
    proven = proven.concat(pass.proven);
    flagged = flagged.concat(pass.flagged);
    unmatched = pass.stillUnmatched;
    searches = pass.searches;
    errors.push(...pass.errors);
  }

  let recorded = 0;
  let flaggedCount = 0;
  let preserved = 0;

  db.transaction(() => {
    for (const item of proven) {
      const existing = readExisting.get(plugin.id, item.feature.id);
      if (isHumanVerified(existing)) { preserved += 1; continue; }
      const proHint = /\b(pro|premium|paid|upgrade)\b/i.test(item.snippet) ? 'May be Pro-only. ' : '';
      upsert.run({
        plugin_id: plugin.id,
        feature_id: item.feature.id,
        status: 'supported',
        notes: truncate(`${proHint}${describe(item.segment, item.matched)}`, 220),
        source_url: item.segment.url,
        updated_at: nowIso(),
      });
      recorded += 1;
    }
    for (const item of flagged) {
      const existing = readExisting.get(plugin.id, item.feature.id);
      if (isHumanVerified(existing)) { preserved += 1; continue; }
      if (existing && existing.status !== 'unknown') { preserved += 1; continue; }
      upsert.run({
        plugin_id: plugin.id,
        feature_id: item.feature.id,
        status: 'unknown',
        notes: truncate(describe(item.segment, item.matched), 220),
        source_url: item.segment.url,
        updated_at: nowIso(),
      });
      flaggedCount += 1;
    }
  })();

  return {
    ok: true,
    recorded,
    flagged: flaggedCount,
    preserved,
    unmatched: unmatched.length,
    total: features.length,
    category: targetCategory,
    searches,
    corpus: built.stats,
    errors,
  };
}

module.exports = { scanPlugin, matchCorpus, searchPass, describe, humanizeUrl, fallbackPatterns };
