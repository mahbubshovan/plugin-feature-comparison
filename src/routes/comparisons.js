const express = require('express');
const db = require('../db');
const flash = require('../lib/flash');
const jobs = require('../lib/jobs');
const wporg = require('../services/wporg');
const { build, buildFromRecord, parseIds } = require('../lib/comparison');
const { toCsv } = require('../services/exporters/tabular');
const { buildWorkbook } = require('../services/exporters/xlsx');
const { nowIso } = require('../lib/helpers');

const router = express.Router();

const getComparison = (id) => db.prepare('SELECT * FROM comparisons WHERE id = ?').get(id);
const ourPlugins = () => db.prepare('SELECT * FROM plugins WHERE is_ours = 1 ORDER BY name').all();
const allPlugins = () => db.prepare('SELECT * FROM plugins ORDER BY is_ours DESC, name').all();
const featureCategories = () => db.prepare('SELECT DISTINCT category FROM features ORDER BY 1').all().map((r) => r.category);

function defaultTitle(data) {
  const names = data.competitors.map((c) => c.name);
  const shown = names.slice(0, 3).join(', ');
  const more = names.length > 3 ? ` +${names.length - 3} more` : '';
  return `${data.primary.name} vs ${shown}${more}`;
}

router.get('/new', (req, res) => {
  const mode = req.query.mode === 'market' ? 'market' : 'manual';
  res.render('comparisons/new', {
    title: 'New comparison',
    mode,
    ours: ourPlugins(),
    plugins: allPlugins(),
    categories: featureCategories(),
    marketResults: null,
    marketQuery: '',
    primaryId: req.query.primary ? Number(req.query.primary) : null,
  });
});

/** Market mode step 1 — pull the top plugins in a category from wp.org. */
router.post('/market', async (req, res) => {
  const primaryId = Number(req.body.primary_plugin_id);
  const term = (req.body.market_term || '').trim();
  const limit = Math.min(Math.max(Number(req.body.limit) || 10, 3), 20);

  if (!primaryId) return flash.fail(res, '/comparisons/new?mode=market', 'Pick your plugin first.');
  if (!term) return flash.fail(res, '/comparisons/new?mode=market', 'Enter a category or search term for the market scan.');

  let results = [];
  let error = null;
  try {
    results = await wporg.topPlugins(term, { limit });
  } catch (err) {
    error = err.message;
  }

  const known = db.prepare('SELECT id, slug FROM plugins WHERE slug IS NOT NULL').all()
    .reduce((acc, r) => { acc[r.slug] = r.id; return acc; }, {});

  res.render('comparisons/new', {
    title: 'New comparison',
    mode: 'market',
    ours: ourPlugins(),
    plugins: allPlugins(),
    categories: featureCategories(),
    marketResults: results.map((r) => ({ ...r, known_id: known[r.slug] || null })),
    marketQuery: term,
    marketError: error,
    primaryId,
    featureCategory: req.body.feature_category || null,
  });
});

/**
 * Market mode step 2 — import the picked wp.org plugins into our list (if they
 * aren't already there), then fall through to the normal create path.
 */
router.post('/market/import', async (req, res) => {
  const primaryId = Number(req.body.primary_plugin_id);
  const slugs = [].concat(req.body.slugs || []).filter(Boolean);
  const featureCategory = (req.body.feature_category || '').trim() || null;
  const primary = db.prepare('SELECT * FROM plugins WHERE id = ?').get(primaryId);
  if (!primary) return flash.fail(res, '/comparisons/new?mode=market', 'Pick your plugin first.');
  if (!slugs.length) return flash.fail(res, '/comparisons/new?mode=market', 'Select at least one competitor from the results.');

  const category = featureCategory || primary.category;
  const ids = [];
  const problems = [];

  for (const slug of slugs) {
    const existing = db.prepare('SELECT * FROM plugins WHERE slug = ?').get(slug);
    if (existing) { ids.push(existing.id); continue; }
    try {
      const info = await wporg.fetchPlugin(slug);
      const id = db.prepare(`
        INSERT INTO plugins (name, slug, url, is_ours, category, active_installs, rating, num_ratings,
                             version, last_updated, short_description, changelog, last_fetched_at)
        VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(info.name, info.slug, info.homepage, category, info.active_installs, info.rating,
        info.num_ratings, info.version, info.last_updated, info.short_description, info.changelog, nowIso()).lastInsertRowid;
      ids.push(id);
    } catch (err) {
      problems.push(`${slug}: ${err.message}`);
    }
  }

  if (!ids.length) return flash.fail(res, '/comparisons/new?mode=market', `Could not import any of the picked plugins. ${problems.join('; ')}`);

  const id = createComparison({
    primaryId, competitorIds: ids, mode: 'market', featureCategory: category, title: req.body.title,
  });
  return flash.redirect(res, `/comparisons/${id}`, problems.length ? 'error' : 'success',
    problems.length ? `Comparison created, but some picks failed: ${problems.join('; ')}` : 'Market comparison created.');
});

function createComparison({ primaryId, competitorIds, mode, featureCategory, title }) {
  const data = build(primaryId, competitorIds, featureCategory);
  const finalTitle = (title || '').trim() || defaultTitle(data);
  return db.prepare(`
    INSERT INTO comparisons (title, mode, primary_plugin_id, competitor_plugin_ids, feature_category)
    VALUES (?, ?, ?, ?, ?)
  `).run(finalTitle, mode, primaryId, JSON.stringify(data.competitors.map((c) => c.id)), data.category).lastInsertRowid;
}

router.post('/', (req, res) => {
  const primaryId = Number(req.body.primary_plugin_id);
  const competitorIds = [].concat(req.body.competitor_ids || []).map(Number).filter(Boolean);
  const featureCategory = (req.body.feature_category || '').trim() || null;

  if (!primaryId) return flash.fail(res, '/comparisons/new', 'Pick your plugin.');
  if (competitorIds.length < 1) return flash.fail(res, '/comparisons/new', 'Pick at least one competitor to compare against.');
  if (competitorIds.length > 5) return flash.fail(res, '/comparisons/new', 'Pick at most 5 competitors — the table gets unreadable beyond that.');

  try {
    const id = createComparison({ primaryId, competitorIds, mode: 'manual', featureCategory, title: req.body.title });
    return flash.ok(res, `/comparisons/${id}`, 'Comparison created.');
  } catch (err) {
    return flash.fail(res, '/comparisons/new', err.message);
  }
});

router.get('/:id', (req, res) => {
  const record = getComparison(req.params.id);
  if (!record) return res.status(404).render('error', { title: 'Not found', message: 'That comparison no longer exists.' });
  const data = buildFromRecord(record);
  const featureCategories = db.prepare('SELECT DISTINCT category FROM features ORDER BY 1').all().map((r) => r.category);
  res.render('comparisons/show', {
    title: record.title || 'Comparison',
    record,
    data,
    featureCategories,
    job: jobs.snapshot(),
  });
});

router.get('/:id/export.csv', (req, res) => {
  const record = getComparison(req.params.id);
  if (!record) return res.status(404).send('Not found');
  const data = buildFromRecord(record);
  const filename = `${(record.title || 'comparison').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(toCsv(data));
});

router.get('/:id/export.xlsx', async (req, res, next) => {
  try {
    const record = getComparison(req.params.id);
    if (!record) return res.status(404).send('Not found');
    const data = buildFromRecord(record);
    const wb = await buildWorkbook(data);
    const filename = `${(record.title || 'comparison').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) { next(err); }
});

/** Rebuild this comparison against a different shared feature list. */
router.post('/:id/feature-list', (req, res) => {
  const record = getComparison(req.params.id);
  if (!record) return flash.fail(res, '/', 'Comparison not found.');
  const category = (req.body.feature_category || '').trim();
  const known = db.prepare('SELECT 1 FROM features WHERE category = ? LIMIT 1').get(category);
  if (!known) return flash.fail(res, `/comparisons/${record.id}`, `No feature list called "${category}".`);
  db.prepare('UPDATE comparisons SET feature_category = ? WHERE id = ?').run(category, record.id);
  return flash.ok(res, `/comparisons/${record.id}`, `Now comparing against the "${category}" feature list.`);
});

/**
 * Score the columns that have nothing for this feature list. Needed when a
 * comparison mixes categories: a plugin is normally only scanned against its own
 * list, so those columns stay empty until scanned against this one.
 */
router.post('/:id/scan-missing', (req, res) => {
  const record = getComparison(req.params.id);
  if (!record) return flash.fail(res, '/', 'Comparison not found.');
  const back = `/comparisons/${record.id}`;
  if (jobs.isRunning()) return flash.fail(res, back, 'A scan is already running — wait for it to finish.');

  const data = buildFromRecord(record);
  const targets = data.missingData;
  if (!targets.length) return flash.fail(res, back, 'Every column already has data for this feature list.');

  const { scanPlugin } = require('../services/evidence');
  jobs.start(`Scanning for "${data.category}"`, targets.length);

  (async () => {
    for (const plugin of targets) {
      const s = jobs.snapshot();
      jobs.progress({ current: plugin.name });
      try {
        const r = await scanPlugin(plugin, { category: data.category });
        jobs.progress({
          done: s.done + 1,
          recorded: s.recorded + (r.recorded || 0),
          flagged: s.flagged + (r.flagged || 0),
          failed: r.ok ? s.failed : [...s.failed, `${plugin.name}: ${r.reason}`],
        });
      } catch (err) {
        jobs.progress({ done: jobs.snapshot().done + 1, failed: [...jobs.snapshot().failed, `${plugin.name}: ${err.message}`] });
      }
    }
  })().then(() => jobs.finish()).catch((err) => jobs.finish(err.message));

  return flash.ok(res, back, `Scanning ${targets.length} plugin(s) against the "${data.category}" list. This takes a couple of minutes.`);
});

router.post('/:id/delete', (req, res) => {
  const record = getComparison(req.params.id);
  if (!record) return flash.fail(res, '/', 'Comparison not found.');
  db.prepare('DELETE FROM comparisons WHERE id = ?').run(record.id);
  return flash.ok(res, '/', 'Comparison deleted.');
});

module.exports = router;
