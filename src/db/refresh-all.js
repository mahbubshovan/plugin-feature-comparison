/**
 * One-shot bulk refresh of cached WordPress.org data for every plugin with a slug.
 * Run manually (`npm run refresh`) — the app itself never polls on its own.
 */
const db = require('./index');
const wporg = require('../services/wporg');
const { nowIso } = require('../lib/helpers');

async function refreshAll({ delayMs = 250 } = {}) {
  const plugins = db.prepare('SELECT * FROM plugins WHERE slug IS NOT NULL ORDER BY name').all();
  const update = db.prepare(`
    UPDATE plugins SET active_installs = ?, rating = ?, num_ratings = ?, version = ?,
      last_updated = ?, short_description = ?, changelog = ?, url = COALESCE(url, ?), last_fetched_at = ?
    WHERE id = ?
  `);

  let done = 0;
  const failed = [];
  for (const p of plugins) {
    try {
      const info = await wporg.fetchPlugin(p.slug);
      update.run(info.active_installs, info.rating, info.num_ratings, info.version, info.last_updated,
        info.short_description, info.changelog, info.homepage, nowIso(), p.id);
      done += 1;
      console.log(`  ✓ ${p.name} — v${info.version}, ${(info.active_installs || 0).toLocaleString()} installs`);
    } catch (err) {
      failed.push(`${p.slug}: ${err.message}`);
      console.log(`  ✗ ${p.slug} — ${err.message}`);
    }
    // Be polite to the wp.org API.
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
  }
  return { done, failed, total: plugins.length };
}

if (require.main === module) {
  refreshAll()
    .then((r) => console.log(`\nRefreshed ${r.done}/${r.total} plugins.${r.failed.length ? ` Failed: ${r.failed.join('; ')}` : ''}`))
    .catch((err) => { console.error(err); process.exit(1); });
}

module.exports = { refreshAll };
