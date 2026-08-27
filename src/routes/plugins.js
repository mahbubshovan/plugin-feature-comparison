const express = require('express');
const db = require('../db');
const flash = require('../lib/flash');
const wporg = require('../services/wporg');
const research = require('../services/research');
const evidence = require('../services/evidence');
const { nowIso, STATUSES } = require('../lib/helpers');

const router = express.Router();

const getPlugin = (id) => db.prepare('SELECT * FROM plugins WHERE id = ?').get(id);
const categoryList = () =>
  db.prepare('SELECT DISTINCT category FROM plugins UNION SELECT DISTINCT category FROM features ORDER BY 1').all().map((r) => r.category);

/** Copy fetched wp.org fields onto a plugin row. */
function applyWporg(pluginId, info, { fillName = false, fillUrl = false } = {}) {
  const existing = getPlugin(pluginId);
  db.prepare(`
    UPDATE plugins SET
      name = ?, active_installs = ?, rating = ?, num_ratings = ?, version = ?,
      last_updated = ?, short_description = ?, changelog = ?, url = ?, last_fetched_at = ?
    WHERE id = ?
  `).run(
    fillName || !existing.name ? info.name : existing.name,
    info.active_installs, info.rating, info.num_ratings, info.version,
    info.last_updated, info.short_description, info.changelog,
    (fillUrl && !existing.url) ? info.homepage : (existing.url || info.homepage),
    nowIso(), pluginId,
  );
}

router.get('/', (req, res) => {
  const filter = req.query.filter || 'all';
  const where = filter === 'ours' ? 'WHERE is_ours = 1' : filter === 'competitors' ? 'WHERE is_ours = 0' : '';
  const plugins = db.prepare(`
    SELECT p.*,
      (SELECT COUNT(*) FROM research_sources r WHERE r.plugin_id = p.id AND r.reviewed = 0) AS unreviewed,
      (SELECT COUNT(*) FROM plugin_features pf WHERE pf.plugin_id = p.id AND pf.status <> 'unknown') AS scored,
      (SELECT COUNT(*) FROM features f WHERE f.category = p.category) AS feature_total
    FROM plugins p ${where}
    ORDER BY p.is_ours DESC, p.category, p.active_installs DESC NULLS LAST, p.name
  `).all();
  res.render('plugins/index', { title: 'Plugins', plugins, filter, categories: categoryList() });
});

router.get('/new', (req, res) => {
  res.render('plugins/form', { title: 'Add plugin', plugin: null, categories: categoryList() });
});

/** Live wp.org lookup used by the add form's auto-fill button. */
router.get('/lookup', async (req, res) => {
  const slug = String(req.query.slug || '').trim().replace(/^https?:\/\/(?:[a-z]+\.)?wordpress\.org\/plugins\/|\/+$/g, '');
  if (!slug) return res.status(400).json({ error: 'Provide a slug.' });
  try {
    const info = await wporg.fetchPlugin(slug);
    res.json(info);
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

router.post('/', async (req, res) => {
  const name = (req.body.name || '').trim();
  const rawSlug = (req.body.slug || '').trim();
  // Accept a full wp.org URL in the slug field.
  const slug = rawSlug.replace(/^https?:\/\/(?:[a-z]+\.)?wordpress\.org\/plugins\//, '').replace(/\/+$/, '') || null;
  const url = (req.body.url || '').trim() || null;
  const category = (req.body.category || '').trim() || 'Uncategorized';
  const is_ours = req.body.is_ours ? 1 : 0;

  if (!name && !slug) return flash.fail(res, '/plugins/new', 'Give the plugin a name or a WordPress.org slug.');
  if (!slug && !url) return flash.fail(res, '/plugins/new', 'A plugin without a wp.org slug needs a website URL.');

  let info = null;
  if (slug) {
    try {
      info = await wporg.fetchPlugin(slug);
    } catch (err) {
      return flash.fail(res, '/plugins/new', `Could not fetch "${slug}" from WordPress.org: ${err.message}`);
    }
  }

  let id;
  try {
    id = db.prepare('INSERT INTO plugins (name, slug, url, is_ours, category) VALUES (?, ?, ?, ?, ?)')
      .run(name || (info && info.name) || slug, slug, url, is_ours, category).lastInsertRowid;
  } catch (err) {
    return flash.fail(res, '/plugins/new',
      /UNIQUE/.test(err.message) ? `"${slug}" is already in the list.` : err.message);
  }

  if (info) applyWporg(id, info, { fillName: !name, fillUrl: true });
  return flash.ok(res, `/plugins/${id}`, info ? `Added ${name || info.name} with WordPress.org data.` : `Added ${name}.`);
});

router.get('/:id', (req, res) => {
  const plugin = getPlugin(req.params.id);
  if (!plugin) return res.status(404).render('error', { title: 'Not found', message: 'That plugin is not in the list.' });

  const features = db.prepare(`
    SELECT f.*, pf.status, pf.notes, pf.source_url, pf.verified_at, pf.needs_verification
    FROM features f
    LEFT JOIN plugin_features pf ON pf.feature_id = f.id AND pf.plugin_id = ?
    WHERE f.category = ?
    ORDER BY f.sort_order, f.name
  `).all(plugin.id, plugin.category);

  const sources = db.prepare(`
    SELECT * FROM research_sources WHERE plugin_id = ?
    ORDER BY reviewed ASC, COALESCE(published_at, fetched_at) DESC, id DESC
  `).all(plugin.id);

  res.render('plugins/show', {
    title: plugin.name,
    plugin,
    features: features.map((f) => ({ ...f, status: f.status || 'unknown' })),
    sources,
    statuses: STATUSES,
    categories: categoryList(),
    tab: req.query.tab === 'research' ? 'research' : 'features',
  });
});

router.post('/:id/update', (req, res) => {
  const plugin = getPlugin(req.params.id);
  if (!plugin) return flash.fail(res, '/plugins', 'Plugin not found.');
  const fields = ['name', 'url', 'category', 'rss_url', 'twitter_url', 'facebook_url', 'linkedin_url'];
  const values = fields.map((f) => (req.body[f] || '').trim() || null);
  db.prepare(`UPDATE plugins SET ${fields.map((f) => `${f} = ?`).join(', ')}, is_ours = ? WHERE id = ?`)
    .run(...values, req.body.is_ours ? 1 : 0, plugin.id);
  return flash.ok(res, `/plugins/${plugin.id}`, 'Plugin details saved.');
});

router.post('/:id/refresh', async (req, res) => {
  const plugin = getPlugin(req.params.id);
  if (!plugin) return flash.fail(res, '/plugins', 'Plugin not found.');
  if (!plugin.slug) return flash.fail(res, `/plugins/${plugin.id}`, `${plugin.name} has no WordPress.org slug, so there is nothing to refresh.`);
  try {
    const info = await wporg.fetchPlugin(plugin.slug);
    applyWporg(plugin.id, info);
    return flash.ok(res, `/plugins/${plugin.id}`,
      `Refreshed from WordPress.org — v${info.version}, ${info.active_installs ? info.active_installs.toLocaleString() : '?'} active installs, updated ${info.last_updated}.`);
  } catch (err) {
    return flash.fail(res, `/plugins/${plugin.id}`, `WordPress.org refresh failed: ${err.message}`);
  }
});

router.post('/:id/research', async (req, res) => {
  const plugin = getPlugin(req.params.id);
  if (!plugin) return flash.fail(res, '/plugins', 'Plugin not found.');
  try {
    const result = await research.refreshForPlugin(plugin);
    const parts = [`Pulled ${result.total} item(s) — ${result.added} new.`];
    if (result.ran.length) parts.push(`Sources: ${result.ran.join(', ')}.`);
    if (result.errors.length) parts.push(`Skipped: ${result.errors.join(' | ')}`);
    return flash.redirect(res, `/plugins/${plugin.id}?tab=research`,
      result.errors.length && !result.total ? 'error' : 'success', parts.join(' '));
  } catch (err) {
    return flash.fail(res, `/plugins/${plugin.id}?tab=research`, `Research refresh failed: ${err.message}`);
  }
});

/**
 * Read the plugin's own published feature list and record what it explicitly
 * claims. Everything written lands flagged for verification — see services/evidence.js.
 */
router.post('/:id/scan', async (req, res) => {
  const plugin = getPlugin(req.params.id);
  if (!plugin) return flash.fail(res, '/plugins', 'Plugin not found.');
  try {
    const r = await evidence.scanPlugin(plugin);
    if (!r.ok) return flash.fail(res, `/plugins/${plugin.id}`, r.reason);
    const bits = [`Recorded ${r.recorded} of ${r.total} features from what ${plugin.name} publishes about itself.`];
    if (r.flagged) bits.push(`${r.flagged} changelog-only mention(s) flagged, not scored.`);
    if (r.preserved) bits.push(`${r.preserved} human-verified status(es) left untouched.`);
    if (r.unmatched) bits.push(`${r.unmatched} feature(s) had no mention and stay unknown.`);
    bits.push('All auto-recorded statuses need verifying.');
    return flash.ok(res, `/plugins/${plugin.id}`, bits.join(' '));
  } catch (err) {
    return flash.fail(res, `/plugins/${plugin.id}`, `Evidence scan failed: ${err.message}`);
  }
});

/** Bulk-save the feature scoring table. */
router.post('/:id/features', (req, res) => {
  const plugin = getPlugin(req.params.id);
  if (!plugin) return flash.fail(res, '/plugins', 'Plugin not found.');

  // Keys arrive as `feature[f<id>][...]`. The `f` prefix is deliberate: with bare
  // numeric keys the body parser turns the object into an array and re-indexes it,
  // silently shifting every status onto the wrong feature.
  const rows = req.body.feature || {};
  const validIds = new Set(db.prepare('SELECT id FROM features').all().map((r) => r.id));
  const stmt = db.prepare(`
    INSERT INTO plugin_features (plugin_id, feature_id, status, notes, source_url, needs_verification, verified_at, updated_at)
    VALUES (@plugin_id, @feature_id, @status, @notes, @source_url, 0, @verified_at, @updated_at)
    ON CONFLICT (plugin_id, feature_id) DO UPDATE SET
      status = excluded.status, notes = excluded.notes, source_url = excluded.source_url,
      needs_verification = 0, verified_at = excluded.verified_at, updated_at = excluded.updated_at
  `);

  let saved = 0;
  db.transaction(() => {
    for (const [key, value] of Object.entries(rows)) {
      const match = /^f(\d+)$/.exec(key);
      if (!match || !value) continue;
      const featureId = Number(match[1]);
      if (!validIds.has(featureId)) continue;
      const status = STATUSES.includes(value.status) ? value.status : 'unknown';
      const notes = (value.notes || '').trim() || null;
      const source_url = (value.source_url || '').trim() || null;
      stmt.run({
        plugin_id: plugin.id,
        feature_id: featureId,
        status,
        notes,
        source_url,
        // "unknown" isn't a verified judgement, so it doesn't get a verified date.
        verified_at: status === 'unknown' ? null : nowIso(),
        updated_at: nowIso(),
      });
      saved += 1;
    }
  })();

  return flash.ok(res, `/plugins/${plugin.id}`, `Saved ${saved} feature status(es) for ${plugin.name}.`);
});

router.post('/:id/delete', (req, res) => {
  const plugin = getPlugin(req.params.id);
  if (!plugin) return flash.fail(res, '/plugins', 'Plugin not found.');
  const used = db.prepare('SELECT COUNT(*) c FROM comparisons WHERE primary_plugin_id = ?').get(plugin.id).c;
  db.prepare('DELETE FROM plugins WHERE id = ?').run(plugin.id);
  return flash.ok(res, '/plugins',
    `Deleted ${plugin.name}${used ? ` and ${used} comparison(s) built on it` : ''}.`);
});

module.exports = router;
