/**
 * Offline end-to-end tests.
 *
 * Runs against throwaway fixtures (its own category, features and plugins) so it
 * never reads or destroys real tracked data. Everything it creates is removed at
 * the end; the plugins cascade-delete their feature statuses.
 */
const app = require('../src/server');
const db = require('../src/db');

const BASE = 'http://localhost:3401';
const encode = (body) => {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(body)) {
    if (Array.isArray(v)) v.forEach((item) => params.append(k, item));
    else params.append(k, v);
  }
  return params;
};
const post = (path, body) => fetch(BASE + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: encode(body),
  redirect: 'manual',
});
const get = (path) => fetch(BASE + path);

let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✓', name); }
  else { fail++; console.log('  ✗', name, extra); }
};

const CATEGORY = '__test__ Category';
const FIXTURE_NAMES = ['__test__ Primary', '__test__ Rival A', '__test__ Rival B'];

function createFixtures() {
  const featureNames = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'];
  const featureIds = featureNames.map((name, i) =>
    db.prepare('INSERT INTO features (name, description, category, sort_order) VALUES (?, ?, ?, ?)')
      .run(name, `${name} description`, CATEGORY, i).lastInsertRowid);
  const pluginIds = FIXTURE_NAMES.map((name, i) =>
    db.prepare('INSERT INTO plugins (name, slug, url, is_ours, category) VALUES (?, NULL, ?, ?, ?)')
      .run(name, 'https://example.com', i === 0 ? 1 : 0, CATEGORY).lastInsertRowid);
  return { featureIds, pluginIds };
}

function dropFixtures(ids) {
  for (const id of ids.pluginIds) db.prepare('DELETE FROM plugins WHERE id = ?').run(id);
  for (const id of ids.featureIds) db.prepare('DELETE FROM features WHERE id = ?').run(id);
  db.prepare('DELETE FROM comparisons WHERE feature_category = ?').run(CATEGORY);
}

const server = app.listen(3401, async () => {
  let ids = null;
  try {
    ids = createFixtures();
    const [primaryId, rivalA, rivalB] = ids.pluginIds;
    const F = ids.featureIds;

    console.log('\n1. Score features through the real form endpoint');
    const ourBody = {
      [`feature[f${F[0]}][status]`]: 'supported',
      [`feature[f${F[1]}][status]`]: 'supported',
      [`feature[f${F[2]}][status]`]: 'supported',
      [`feature[f${F[3]}][status]`]: 'not_supported',
      [`feature[f${F[4]}][status]`]: 'not_supported',
      [`feature[f${F[5]}][status]`]: 'partial',
      [`feature[f${F[0]}][notes]`]: 'since v4.2',
      [`feature[f${F[0]}][source_url]`]: 'https://example.com/changelog/',
    };
    let r = await post(`/plugins/${primaryId}/features`, ourBody);
    check('primary scoring saved (302)', r.status === 302, r.status);

    r = await post(`/plugins/${rivalA}/features`, {
      [`feature[f${F[3]}][status]`]: 'supported',
      [`feature[f${F[4]}][status]`]: 'supported',
      [`feature[f${F[6]}][status]`]: 'supported',
      [`feature[f${F[7]}][status]`]: 'partial',
    });
    check('competitor scoring saved', r.status === 302);

    await post(`/plugins/${rivalB}/features`, {
      [`feature[f${F[3]}][status]`]: 'supported',
      [`feature[f${F[6]}][status]`]: 'partial',
    });

    const stored = db.prepare('SELECT * FROM plugin_features WHERE plugin_id=? AND feature_id=?').get(primaryId, F[0]);
    check('notes + source persisted', stored.notes === 'since v4.2' && stored.source_url.includes('changelog'), JSON.stringify(stored));
    check('verified_at set for a real status', Boolean(stored.verified_at));
    check('a human save clears the needs-verification flag', stored.needs_verification === 0);

    console.log('\n2. Feature ids survive the body parser');
    // Numeric bracket keys get re-indexed into an array by qs; the `f` prefix prevents it.
    const target = F[5];
    const before = db.prepare('SELECT status FROM plugin_features WHERE plugin_id=? AND feature_id=?').get(primaryId, target);
    check('status landed on the intended feature', before.status === 'partial', JSON.stringify(before));
    const others = db.prepare('SELECT COUNT(*) c FROM plugin_features WHERE plugin_id=? AND feature_id NOT IN (' + F.map(() => '?').join(',') + ')').get(primaryId, ...F);
    check('no statuses leaked onto other features', others.c === 0, others.c);

    console.log('\n3. Create a manual comparison');
    r = await post('/comparisons', {
      primary_plugin_id: String(primaryId),
      competitor_ids: [String(rivalA), String(rivalB)],
      feature_category: CATEGORY,
    });
    check('comparison created (302)', r.status === 302, r.status);
    const compId = Number((r.headers.get('location') || '').match(/comparisons\/(\d+)/)?.[1]);
    check('redirects to the new comparison', Boolean(compId), r.headers.get('location'));

    console.log('\n4. Verify the gap engine');
    const { buildFromRecord } = require('../src/lib/comparison');
    const rec = db.prepare('SELECT * FROM comparisons WHERE id=?').get(compId);
    const data = buildFromRecord(rec);
    const gapNames = data.gaps.map((g) => g.feature.name);
    check('features we marked not_supported are gaps',
      gapNames.includes('Delta') && gapNames.includes('Echo'), gapNames.join(' | '));
    check('a feature we support is NOT a gap', !gapNames.includes('Alpha'));
    check('unknown-for-us but supported-by-them counts as a gap', gapNames.includes('Golf'), gapNames.join(' | '));
    check('a feature nobody has is NOT a gap', !gapNames.includes('Hotel') || data.gaps.find((g) => g.feature.name === 'Hotel').partial.length > 0);
    check('gaps ranked by how many competitors ship it', data.gaps[0].supporting.length >= data.gaps[data.gaps.length - 1].supporting.length);
    check('primary is the first column', data.plugins[0].id === primaryId);
    check('coverage score computed', data.stats[0].score > 0, JSON.stringify(data.stats[0]));

    console.log('\n5. Page + export round-trip');
    const html = await (await get(`/comparisons/${compId}`)).text();
    check('comparison page renders', html.includes('Feature comparison'));
    check('gap badge shown in table', html.includes('>gap<'));
    check('gap summary lists a competitor', html.includes('Ships in') && html.includes('__test__ Rival A'));
    check('legend rendered', ['Supported', 'Partial', 'Not supported', 'Unknown'].every((l) => html.includes(l)));

    const csv = await (await get(`/comparisons/${compId}/export.csv`)).text();
    check('CSV has the gap section', csv.includes('Gap summary'));
    check('CSV carries notes into cells', csv.includes('since v4.2'));
    const xlsxLen = (await (await get(`/comparisons/${compId}/export.xlsx`)).arrayBuffer()).byteLength;
    check('XLSX is a real workbook', xlsxLen > 5000, xlsxLen);

    console.log('\n6. Validation guards');
    r = await post('/comparisons', { primary_plugin_id: String(primaryId) });
    check('rejects zero competitors', (r.headers.get('location') || '').includes('/comparisons/new'));
    r = await post('/comparisons', { primary_plugin_id: String(primaryId), competitor_ids: ['1','2','3','4','5','6'] });
    check('rejects more than 5 competitors', (r.headers.get('location') || '').includes('/comparisons/new'));

    console.log('\n7. Research → feature (human-in-the-loop) path');
    const srcId = db.prepare(`INSERT INTO research_sources (plugin_id, source_type, url, title, snippet)
      VALUES (?,?,?,?,?)`).run(rivalA, 'blog', 'https://example.com/post-' + Date.now(), 'New popup builder shipped', 'snippet').lastInsertRowid;
    r = await post(`/research/${srcId}/apply`, { feature_id: String(F[2]), status: 'supported', notes: 'confirmed in 3.1' });
    check('apply records the status', r.status === 302);
    const applied = db.prepare('SELECT * FROM plugin_features WHERE plugin_id=? AND feature_id=?').get(rivalA, F[2]);
    check('status recorded from the lead', applied && applied.status === 'supported', JSON.stringify(applied));
    check('source_url attached automatically', applied && applied.source_url.includes('example.com'));
    check('source auto-marked reviewed', db.prepare('SELECT reviewed FROM research_sources WHERE id=?').get(srcId).reviewed === 1);

    const src2 = db.prepare(`INSERT INTO research_sources (plugin_id, source_type, url, title) VALUES (?,?,?,?)`)
      .run(rivalA, 'youtube', 'https://youtube.com/watch?v=' + Date.now(), 'What is new').lastInsertRowid;

    // Bravo is unscored for this plugin: flagging must not invent a status.
    await post(`/research/${src2}/flag`, { feature_id: String(F[1]) });
    const flagged = db.prepare('SELECT * FROM plugin_features WHERE plugin_id=? AND feature_id=?').get(rivalA, F[1]);
    check('flag on an unscored feature asserts nothing',
      flagged.needs_verification === 1 && flagged.status === 'unknown', JSON.stringify(flagged));

    // Hotel is already 'partial': flagging means "re-check", so the status stands.
    const wasPartial = db.prepare('SELECT * FROM plugin_features WHERE plugin_id=? AND feature_id=?').get(rivalA, F[7]);
    await post(`/research/${src2}/flag`, { feature_id: String(F[7]) });
    const reflagged = db.prepare('SELECT * FROM plugin_features WHERE plugin_id=? AND feature_id=?').get(rivalA, F[7]);
    check('flag on a scored feature keeps the status and sets the flag',
      wasPartial.status === 'partial' && reflagged.status === 'partial' && reflagged.needs_verification === 1,
      JSON.stringify(reflagged));

    r = await post(`/research/${srcId}/apply`, { feature_id: '', status: 'supported' });
    check('apply requires a feature', (r.headers.get('location') || '').includes('tab=research'));

    console.log('\n8. Evidence scanner never overwrites a human status');
    const { scanPlugin } = require('../src/services/evidence');
    const humanRow = db.prepare('SELECT * FROM plugin_features WHERE plugin_id=? AND feature_id=?').get(primaryId, F[0]);
    // Neither a slug nor a website means there is nothing to read.
    const blankId = db.prepare('INSERT INTO plugins (name, slug, url, is_ours, category) VALUES (?, NULL, NULL, 0, ?)')
      .run('__test__ No Sources', CATEGORY).lastInsertRowid;
    ids.pluginIds.push(blankId);
    const blankResult = await scanPlugin(db.prepare('SELECT * FROM plugins WHERE id=?').get(blankId));
    check('scan refuses a plugin with no sources at all', blankResult.ok === false, JSON.stringify(blankResult));

    // The fixture has a website but no slug: the scan may run, but must find
    // nothing on example.com and must not invent statuses.
    const scanResult = await scanPlugin(db.prepare('SELECT * FROM plugins WHERE id=?').get(primaryId), { deep: false });
    check('scan without a slug records nothing from an empty site',
      scanResult.ok === true && scanResult.recorded === 0, JSON.stringify(scanResult));
    const afterScan = db.prepare('SELECT * FROM plugin_features WHERE plugin_id=? AND feature_id=?').get(primaryId, F[0]);
    check('human-verified status untouched', afterScan.status === humanRow.status && afterScan.notes === humanRow.notes);

    console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} passed, ${fail} failed`);
  } catch (err) {
    console.error('THREW:', err);
    fail++;
  } finally {
    if (ids) dropFixtures(ids);
    server.close();
    process.exit(fail ? 1 : 0);
  }
});
