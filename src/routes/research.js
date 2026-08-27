const express = require('express');
const db = require('../db');
const flash = require('../lib/flash');
const { nowIso, STATUSES } = require('../lib/helpers');

const router = express.Router();

const getSource = (id) => db.prepare('SELECT * FROM research_sources WHERE id = ?').get(id);

router.post('/:id/reviewed', (req, res) => {
  const source = getSource(req.params.id);
  if (!source) return flash.fail(res, '/plugins', 'Research item not found.');
  const next = source.reviewed ? 0 : 1;
  db.prepare('UPDATE research_sources SET reviewed = ? WHERE id = ?').run(next, source.id);
  return flash.ok(res, `/plugins/${source.plugin_id}?tab=research`,
    next ? 'Marked as reviewed.' : 'Moved back to unreviewed.');
});

/**
 * Turn a research lead into a recorded feature status. This is the only path
 * from research → feature data, and it always runs through a human choosing the
 * status explicitly — the app never infers support from a snippet or title.
 */
router.post('/:id/apply', (req, res) => {
  const source = getSource(req.params.id);
  if (!source) return flash.fail(res, '/plugins', 'Research item not found.');

  const featureId = Number(req.body.feature_id);
  const status = STATUSES.includes(req.body.status) ? req.body.status : null;
  const back = `/plugins/${source.plugin_id}?tab=research`;

  if (!featureId) return flash.fail(res, back, 'Pick which feature this confirms.');
  if (!status) return flash.fail(res, back, 'Pick a status to record.');

  const feature = db.prepare('SELECT * FROM features WHERE id = ?').get(featureId);
  if (!feature) return flash.fail(res, back, 'Feature not found.');

  db.prepare(`
    INSERT INTO plugin_features (plugin_id, feature_id, status, notes, source_url, needs_verification, verified_at, updated_at)
    VALUES (@plugin_id, @feature_id, @status, @notes, @source_url, 0, @verified_at, @updated_at)
    ON CONFLICT (plugin_id, feature_id) DO UPDATE SET
      status = excluded.status,
      notes = COALESCE(NULLIF(excluded.notes, ''), plugin_features.notes),
      source_url = excluded.source_url,
      needs_verification = 0,
      verified_at = excluded.verified_at,
      updated_at = excluded.updated_at
  `).run({
    plugin_id: source.plugin_id,
    feature_id: featureId,
    status,
    notes: (req.body.notes || '').trim() || null,
    source_url: source.url,
    verified_at: status === 'unknown' ? null : nowIso(),
    updated_at: nowIso(),
  });

  db.prepare('UPDATE research_sources SET reviewed = 1 WHERE id = ?').run(source.id);
  return flash.ok(res, back, `Recorded "${feature.name}" as ${status.replace('_', ' ')} with this source attached.`);
});

/** Flag a feature for a second look without asserting a status. */
router.post('/:id/flag', (req, res) => {
  const source = getSource(req.params.id);
  if (!source) return flash.fail(res, '/plugins', 'Research item not found.');
  const featureId = Number(req.body.feature_id);
  const back = `/plugins/${source.plugin_id}?tab=research`;
  if (!featureId) return flash.fail(res, back, 'Pick which feature to flag.');

  db.prepare(`
    INSERT INTO plugin_features (plugin_id, feature_id, status, notes, source_url, needs_verification, updated_at)
    VALUES (?, ?, 'unknown', ?, ?, 1, ?)
    ON CONFLICT (plugin_id, feature_id) DO UPDATE SET
      needs_verification = 1,
      source_url = COALESCE(plugin_features.source_url, excluded.source_url),
      updated_at = excluded.updated_at
  `).run(source.plugin_id, featureId, `Lead: ${source.title || source.url}`, source.url, nowIso());

  return flash.ok(res, back, 'Flagged for verification — it will show as "needs check" on the feature table.');
});

router.post('/:id/delete', (req, res) => {
  const source = getSource(req.params.id);
  if (!source) return flash.fail(res, '/plugins', 'Research item not found.');
  db.prepare('DELETE FROM research_sources WHERE id = ?').run(source.id);
  return flash.ok(res, `/plugins/${source.plugin_id}?tab=research`, 'Removed from the research feed.');
});

module.exports = router;
