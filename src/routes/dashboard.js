const express = require('express');
const db = require('../db');
const { parseIds } = require('../lib/comparison');

const router = express.Router();

router.get('/', (req, res) => {
  const comparisons = db.prepare(`
    SELECT c.*, p.name AS primary_name, p.slug AS primary_slug
    FROM comparisons c JOIN plugins p ON p.id = c.primary_plugin_id
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT 50
  `).all().map((c) => {
    const ids = parseIds(c.competitor_plugin_ids);
    const names = ids.length
      ? db.prepare(`SELECT name FROM plugins WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map((r) => r.name)
      : [];
    return { ...c, competitor_names: names, competitor_count: ids.length };
  });

  const stats = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM plugins)                              AS plugins,
      (SELECT COUNT(*) FROM plugins WHERE is_ours = 1)            AS ours,
      (SELECT COUNT(*) FROM features)                             AS features,
      (SELECT COUNT(*) FROM comparisons)                          AS comparisons,
      (SELECT COUNT(*) FROM plugin_features WHERE status <> 'unknown') AS scored,
      (SELECT COUNT(*) FROM plugin_features WHERE needs_verification = 1) AS needs_verification,
      (SELECT COUNT(*) FROM research_sources WHERE reviewed = 0)  AS unreviewed
  `).get();

  // Categories where our plugin has unscored features — the practical to-do list.
  const gapsToScore = db.prepare(`
    SELECT p.id, p.name, p.category,
           (SELECT COUNT(*) FROM features f WHERE f.category = p.category) AS total,
           (SELECT COUNT(*) FROM plugin_features pf
              JOIN features f2 ON f2.id = pf.feature_id
             WHERE pf.plugin_id = p.id AND f2.category = p.category AND pf.status <> 'unknown') AS scored
    FROM plugins p WHERE p.is_ours = 1
    ORDER BY p.name
  `).all();

  res.render('dashboard', { title: 'Dashboard', comparisons, stats, gapsToScore });
});

module.exports = router;
