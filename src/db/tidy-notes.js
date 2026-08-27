/**
 * One-off tidy: rewrite the verbose machine-generated notes to the short form.
 *
 * Only touches notes that still match the exact old auto-generated shapes, so
 * anything a person typed is left alone. The source_url is never changed.
 */
const db = require('./index');
const { describe } = require('../services/evidence');

const OLD_PROVEN = /^(May be Pro-only — )?Evidence from ([^(]+) \("([^"]+)"\):/;
const OLD_WEAK = /^Mentioned in ([^(]+) \("([^"]+)"\) but not documented/;

function tidy() {
  const rows = db.prepare('SELECT plugin_id, feature_id, notes, source_url FROM plugin_features WHERE notes IS NOT NULL').all();
  const update = db.prepare('UPDATE plugin_features SET notes = ? WHERE plugin_id = ? AND feature_id = ?');
  let changed = 0;
  let kept = 0;

  db.transaction(() => {
    for (const row of rows) {
      let next = null;
      const proven = OLD_PROVEN.exec(row.notes);
      const weak = OLD_WEAK.exec(row.notes);

      if (proven) {
        const pro = proven[1] ? 'May be Pro-only. ' : '';
        next = `${pro}${describe({ kind: proven[2].trim(), url: row.source_url }, proven[3])}`;
      } else if (weak) {
        next = describe({ kind: weak[1].trim(), url: row.source_url }, weak[2]);
      } else {
        kept += 1;
        continue;
      }

      if (next && next !== row.notes) { update.run(next, row.plugin_id, row.feature_id); changed += 1; }
    }
  })();

  return { changed, kept, total: rows.length };
}

if (require.main === module) {
  const r = tidy();
  console.log(`Rewrote ${r.changed} auto-generated note(s); left ${r.kept} other note(s) untouched (of ${r.total}).`);
}

module.exports = { tidy };
