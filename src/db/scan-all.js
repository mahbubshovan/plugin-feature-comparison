/**
 * Bulk evidence scan across every plugin with a slug and a feature list.
 * Manual, like every other fetch in this app: `npm run scan`.
 */
const db = require('./index');
const wporg = require('../services/wporg');
const { scanPlugin } = require('../services/evidence');
const { nowIso } = require('../lib/helpers');

async function scanAll({ concurrency = 3, onProgress = null } = {}) {
  const plugins = db.prepare('SELECT * FROM plugins ORDER BY category, is_ours DESC, name').all();
  let recorded = 0;
  let flagged = 0;
  const failed = [];

  const runOne = async (p) => {
    try {
      let info = null;
      if (p.slug) {
        // Refresh cached wp.org data first so the scan reads current material.
        info = await wporg.fetchPlugin(p.slug);
        db.prepare(`UPDATE plugins SET active_installs=?, rating=?, num_ratings=?, version=?, last_updated=?,
                      short_description=?, changelog=?, last_fetched_at=? WHERE id=?`)
          .run(info.active_installs, info.rating, info.num_ratings, info.version, info.last_updated,
               info.short_description, info.changelog, nowIso(), p.id);
      }
      const r = await scanPlugin(p, { info });
      if (!r.ok) { console.log(`  – ${p.name}: ${r.reason}`); return; }
      recorded += r.recorded;
      flagged += r.flagged;
      console.log(`  ✓ ${p.name.padEnd(30)} ${String(r.recorded).padStart(2)} proven, ${r.flagged} flagged, ${r.unmatched} unmatched of ${r.total}  (${r.corpus.docPages} doc pages, ${r.searches} searches)`);
      if (onProgress) onProgress({ name: p.name, recorded: r.recorded, flagged: r.flagged });
    } catch (err) {
      failed.push(`${p.slug || p.name}: ${err.message}`);
      console.log(`  ✗ ${p.name}: ${err.message}`);
      if (onProgress) onProgress({ name: p.name, error: err.message });
    }
  };

  if (onProgress) onProgress({ total: plugins.length });
  for (let i = 0; i < plugins.length; i += concurrency) {
    await Promise.all(plugins.slice(i, i + concurrency).map(runOne));
  }
  return { recorded, flagged, failed, plugins: plugins.length };
}

if (require.main === module) {
  scanAll()
    .then((r) => {
      console.log(`\nScanned ${r.plugins} plugins — ${r.recorded} statuses recorded, ${r.flagged} changelog flags.`);
      console.log('Every auto-recorded status is marked "needs verification" until a person confirms it.');
      if (r.failed.length) console.log(`Failed: ${r.failed.join('; ')}`);
    })
    .catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { scanAll };
