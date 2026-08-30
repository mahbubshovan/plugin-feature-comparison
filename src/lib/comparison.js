/**
 * Builds a comparison table + gap summary from stored `plugin_features` data.
 * Nothing here infers support — it only reads what a human recorded.
 */
const db = require('../db');

const getPlugin = db.prepare('SELECT * FROM plugins WHERE id = ?');

function loadPlugins(ids) {
  return ids.map((id) => getPlugin.get(id)).filter(Boolean);
}

function parseIds(json) {
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr.map(Number).filter((n) => Number.isInteger(n)) : [];
  } catch { return []; }
}

const EMPTY_CELL = { status: 'unknown', notes: null, source_url: null, verified_at: null, needs_verification: 0 };

/**
 * @param {number} primaryId
 * @param {number[]} competitorIds
 * @param {string|null} featureCategory  restrict to one shared feature list; defaults to the primary plugin's category
 */
function build(primaryId, competitorIds, featureCategory = null) {
  const primary = getPlugin.get(primaryId);
  if (!primary) throw new Error('Primary plugin not found.');

  const competitors = loadPlugins(competitorIds.filter((id) => id !== primaryId));
  const plugins = [primary, ...competitors];
  const category = featureCategory || primary.category;

  const features = db.prepare(
    'SELECT * FROM features WHERE category = ? ORDER BY sort_order, name'
  ).all(category);

  // One query for every cell in the table.
  const pluginIds = plugins.map((p) => p.id);
  const cells = pluginIds.length && features.length
    ? db.prepare(
        `SELECT * FROM plugin_features
         WHERE plugin_id IN (${pluginIds.map(() => '?').join(',')})
           AND feature_id IN (${features.map(() => '?').join(',')})`
      ).all(...pluginIds, ...features.map((f) => f.id))
    : [];

  const cellMap = new Map(cells.map((c) => [`${c.plugin_id}:${c.feature_id}`, c]));
  const cellFor = (pluginId, featureId) => cellMap.get(`${pluginId}:${featureId}`) || EMPTY_CELL;

  const rows = features.map((feature) => ({
    feature,
    primaryCell: cellFor(primary.id, feature.id),
    cells: plugins.map((p) => ({ plugin: p, ...cellFor(p.id, feature.id) })),
  }));

  // Gaps: something at least one competitor ships that we do not.
  const gaps = rows
    .filter((row) => row.primaryCell.status === 'not_supported' || row.primaryCell.status === 'unknown')
    .map((row) => {
      const supporting = row.cells.filter((c) => c.plugin.id !== primary.id && c.status === 'supported');
      const partial = row.cells.filter((c) => c.plugin.id !== primary.id && c.status === 'partial');
      return { feature: row.feature, primaryCell: row.primaryCell, supporting, partial };
    })
    .filter((g) => g.supporting.length + g.partial.length > 0)
    .sort((a, b) =>
      b.supporting.length - a.supporting.length ||
      b.partial.length - a.partial.length ||
      a.feature.name.localeCompare(b.feature.name));

  // Per-plugin coverage, for the header row.
  const stats = plugins.map((p) => {
    const own = rows.map((r) => r.cells.find((c) => c.plugin.id === p.id));
    const count = (s) => own.filter((c) => c.status === s).length;
    return {
      plugin: p,
      supported: count('supported'),
      partial: count('partial'),
      not_supported: count('not_supported'),
      unknown: count('unknown'),
      total: rows.length,
      score: rows.length ? Math.round(((count('supported') + count('partial') * 0.5) / rows.length) * 100) : 0,
    };
  });

  // Columns with nothing recorded at all for this feature list — usually a sign
  // the comparison was built on a list those plugins were never scored against.
  const missingData = stats
    .filter((s) => s.total > 0 && s.supported + s.partial + s.not_supported === 0)
    .map((s) => s.plugin);

  const needsVerification = rows.reduce(
    (n, r) => n + r.cells.filter((c) => c.needs_verification).length, 0);

  return {
    primary,
    competitors,
    plugins,
    category,
    rows,
    groups: groupRows(rows),
    gaps,
    stats,
    missingData,
    needsVerification,
    unknownPrimary: rows.filter((r) => r.primaryCell.status === 'unknown').length,
  };
}

/** Features are grouped by their own category; with a single shared list this is one group. */
function groupRows(rows) {
  const map = new Map();
  for (const row of rows) {
    const key = row.feature.category;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  }
  return [...map.entries()].map(([category, groupRowsList]) => ({ category, rows: groupRowsList }));
}

/** Rebuild a saved comparison record. */
function buildFromRecord(record) {
  return build(record.primary_plugin_id, parseIds(record.competitor_plugin_ids), record.feature_category);
}

module.exports = { build, buildFromRecord, parseIds };
