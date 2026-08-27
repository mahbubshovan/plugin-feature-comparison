const express = require('express');
const db = require('../db');
const flash = require('../lib/flash');

const router = express.Router();

const categories = () =>
  db.prepare('SELECT DISTINCT category FROM features UNION SELECT DISTINCT category FROM plugins ORDER BY 1').all().map((r) => r.category);

router.get('/', (req, res) => {
  const all = db.prepare('SELECT * FROM features ORDER BY category, sort_order, name').all();
  const selected = req.query.category || (all[0] && all[0].category) || null;
  const grouped = new Map();
  for (const f of all) {
    if (!grouped.has(f.category)) grouped.set(f.category, []);
    grouped.get(f.category).push(f);
  }
  // How many plugins in this category have each feature scored.
  const usage = db.prepare(`
    SELECT feature_id, COUNT(*) AS scored FROM plugin_features
    WHERE status <> 'unknown' GROUP BY feature_id
  `).all().reduce((acc, r) => { acc[r.feature_id] = r.scored; return acc; }, {});

  res.render('features/index', {
    title: 'Features',
    groups: [...grouped.entries()].map(([category, list]) => ({ category, list })),
    selected,
    categories: categories(),
    usage,
  });
});

router.post('/', (req, res) => {
  const { name, description, category } = req.body;
  if (!name || !category) return flash.fail(res, '/features', 'Feature name and category are both required.');
  const next = db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM features WHERE category = ?').get(category).n;
  try {
    db.prepare('INSERT INTO features (name, description, category, sort_order) VALUES (?, ?, ?, ?)')
      .run(name.trim(), (description || '').trim() || null, category.trim(), next);
  } catch (err) {
    return flash.fail(res, `/features?category=${encodeURIComponent(category)}`,
      /UNIQUE/.test(err.message) ? `"${name}" already exists in ${category}.` : err.message);
  }
  return flash.ok(res, `/features?category=${encodeURIComponent(category)}`, `Added "${name}".`);
});

router.post('/:id/update', (req, res) => {
  const { name, description, category, sort_order } = req.body;
  const feature = db.prepare('SELECT * FROM features WHERE id = ?').get(req.params.id);
  if (!feature) return flash.fail(res, '/features', 'Feature not found.');
  try {
    db.prepare('UPDATE features SET name = ?, description = ?, category = ?, sort_order = ? WHERE id = ?')
      .run(name.trim(), (description || '').trim() || null, category.trim(), Number(sort_order) || 0, feature.id);
  } catch (err) {
    return flash.fail(res, `/features?category=${encodeURIComponent(feature.category)}`, err.message);
  }
  return flash.ok(res, `/features?category=${encodeURIComponent(category)}`, `Updated "${name}".`);
});

router.post('/:id/delete', (req, res) => {
  const feature = db.prepare('SELECT * FROM features WHERE id = ?').get(req.params.id);
  if (!feature) return flash.fail(res, '/features', 'Feature not found.');
  db.prepare('DELETE FROM features WHERE id = ?').run(feature.id);
  return flash.ok(res, `/features?category=${encodeURIComponent(feature.category)}`,
    `Deleted "${feature.name}" and its recorded statuses.`);
});

module.exports = router;
