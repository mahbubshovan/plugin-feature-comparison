/** Exercises the flows that hit the network: wp.org lookup, market mode, research refresh. */
const app = require('../src/server');
const db = require('../src/db');

const BASE = 'http://localhost:3402';
const encode = (b) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(b)) Array.isArray(v) ? v.forEach((i) => p.append(k, i)) : p.append(k, v); return p; };
const post = (path, body) => fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: encode(body), redirect: 'manual' });
let pass = 0, fail = 0;
const check = (n, c, e = '') => { c ? (pass++, console.log('  ✓', n)) : (fail++, console.log('  ✗', n, e)); };

const server = app.listen(3402, async () => {
  const created = [];
  const preExistingSlugs = new Set(db.prepare('SELECT slug FROM plugins WHERE slug IS NOT NULL').all().map((r) => r.slug));
  try {
    console.log('\n1. wp.org lookup endpoint');
    let r = await fetch(`${BASE}/plugins/lookup?slug=betterdocs`);
    let j = await r.json();
    check('returns live plugin data', r.status === 200 && j.slug === 'betterdocs' && j.active_installs > 0, JSON.stringify(j).slice(0, 120));
    check('rating normalised to 0-5 stars', j.rating > 0 && j.rating <= 5, j.rating);
    check('changelog text extracted', typeof j.changelog === 'string' && j.changelog.length > 50);
    r = await fetch(`${BASE}/plugins/lookup?slug=this-plugin-does-not-exist-xyz`);
    check('unknown slug returns 404 not a crash', r.status === 404);

    console.log('\n2. Add a plugin by full wp.org URL');
    // Pick a candidate that isn't tracked yet, so a previous run can't break this.
    const candidate = ['otter-blocks', 'blocksy-companion', 'ultimate-blocks', 'gutenverse', 'greenshift-animation-and-page-builder-blocks']
      .find((slug) => !preExistingSlugs.has(slug));
    check('found an untracked slug to add', Boolean(candidate));
    r = await post('/plugins', { slug: `https://wordpress.org/plugins/${candidate}/`, category: 'Blocks / Page Builder' });
    const newId = Number((r.headers.get('location') || '').match(/plugins\/(\d+)/)?.[1]);
    check('URL accepted and slug extracted', Boolean(newId), r.headers.get('location'));
    if (newId) {
      created.push(newId);
      const row = db.prepare('SELECT * FROM plugins WHERE id=?').get(newId);
      check('auto-filled from wp.org', row.slug === candidate && row.active_installs > 0 && Boolean(row.version), JSON.stringify(row).slice(0, 160));
      check('name pulled when left blank', Boolean(row.name) && row.name !== 'otter-blocks');
    }
    r = await post('/plugins', { slug: candidate, category: 'Blocks / Page Builder' });
    check('duplicate slug rejected', (r.headers.get('location') || '').includes('/plugins/new'));

    console.log('\n3. Refresh a plugin from wp.org');
    const eb = db.prepare("SELECT * FROM plugins WHERE slug='essential-blocks'").get();
    db.prepare('UPDATE plugins SET last_fetched_at=NULL, version=NULL WHERE id=?').run(eb.id);
    r = await post(`/plugins/${eb.id}/refresh`, {});
    const refreshed = db.prepare('SELECT * FROM plugins WHERE id=?').get(eb.id);
    check('refresh repopulates cached fields', Boolean(refreshed.version && refreshed.last_fetched_at), JSON.stringify({ v: refreshed.version, at: refreshed.last_fetched_at }));

    // A plugin with no wp.org slug — created here so the test doesn't depend on
    // one existing in the seed.
    const noSlugId = db.prepare("INSERT INTO plugins (name, slug, url, is_ours, category) VALUES (?, NULL, ?, 0, ?)")
      .run('Test Off-WPorg Product', 'https://example.com', 'Blocks / Page Builder').lastInsertRowid;
    created.push(noSlugId);
    r = await post(`/plugins/${noSlugId}/refresh`, {});
    check('refresh on a non-wp.org plugin fails gracefully', r.status === 302);
    check('  ...and says why', decodeURIComponent(r.headers.get('location') || '').includes('f='));

    console.log('\n4. Market mode — top plugins by installs');
    r = await post('/comparisons/market', { primary_plugin_id: String(eb.id), market_term: 'gutenberg-blocks', limit: '6' });
    let html = await r.text();
    check('market scan renders results', r.status === 200 && html.includes('Pick who to include'), r.status);
    const slugs = [...html.matchAll(/name="slugs" value="([^"]+)"/g)].map((m) => m[1]);
    check('returned several candidates', slugs.length >= 3, slugs.join(','));
    check('marks plugins we already track', html.includes('already tracked'));

    const installMatches = [...html.matchAll(/>(\d+(?:\.\d+)?[KM]\+)</g)].map((m) => m[1]);
    check('results carry install counts', installMatches.length >= 3, installMatches.join(','));

    console.log('\n5. Market mode — import picks and build the comparison');
    r = await post('/comparisons/market/import', {
      primary_plugin_id: String(eb.id),
      slugs: slugs.slice(0, 3),
      feature_category: 'Blocks / Page Builder',
    });
    const compId = Number((r.headers.get('location') || '').match(/comparisons\/(\d+)/)?.[1]);
    check('comparison created from market picks', Boolean(compId), r.headers.get('location'));
    if (compId) {
      const rec = db.prepare('SELECT * FROM comparisons WHERE id=?').get(compId);
      check('saved as market mode', rec.mode === 'market');
      check('competitor ids stored as JSON', JSON.parse(rec.competitor_plugin_ids).length === 3, rec.competitor_plugin_ids);
      const page = await fetch(`${BASE}/comparisons/${compId}`);
      check('market comparison page renders', page.status === 200);
      // Only remove plugins this test actually introduced — the market scan
      // returns already-seeded plugins too, and deleting those would wipe real data.
      for (const s of slugs.slice(0, 3)) {
        if (preExistingSlugs.has(s)) continue;
        const row = db.prepare('SELECT * FROM plugins WHERE slug=?').get(s);
        if (row) created.push(row.id);
      }
      db.prepare('DELETE FROM comparisons WHERE id=?').run(compId);
    }

    console.log('\n6. Research refresh (scrape + RSS + wp.org; search/YouTube unconfigured)');
    const before = db.prepare('SELECT COUNT(*) c FROM research_sources WHERE plugin_id=?').get(eb.id).c;
    const reviewedBefore = db.prepare('SELECT COUNT(*) c FROM research_sources WHERE plugin_id=? AND reviewed=1').get(eb.id).c;
    const startedAt = new Date(Date.now() - 5000).toISOString().replace('T', ' ').slice(0, 19);
    // Statuses may already exist from an evidence scan; what matters is that a
    // research refresh does not change any of them.
    const statusesBefore = db.prepare("SELECT COUNT(*) c FROM plugin_features WHERE plugin_id=? AND status<>'unknown'").get(eb.id).c;
    const digestBefore = db.prepare("SELECT COALESCE(GROUP_CONCAT(feature_id || ':' || status), '') d FROM plugin_features WHERE plugin_id=?").get(eb.id).d;
    r = await post(`/plugins/${eb.id}/research`, {});
    check('research refresh redirects to the feed', (r.headers.get('location') || '').includes('tab=research'), r.headers.get('location'));
    const after = db.prepare('SELECT * FROM research_sources WHERE plugin_id=?').all(eb.id);
    // Re-running is an upsert, so the count only grows the first time. What must
    // hold every time is that leads came back and were re-stamped.
    check('research feed populated', after.length > 0, `${before} -> ${after.length}`);
    check('fetched_at re-stamped', after.some((s) => s.fetched_at >= startedAt), `${after[0] && after[0].fetched_at} vs ${startedAt}`);
    const types = [...new Set(after.map((s) => s.source_type))];
    check('includes a wp.org changelog lead', types.includes('wp_org_changelog'), types.join(','));
    check('includes blog posts via RSS', types.includes('blog'), types.join(','));
    check('refresh did not touch reviewed flags',
      after.filter((s) => s.reviewed).length === reviewedBefore, `${reviewedBefore} reviewed before`);
    const digestAfter = db.prepare("SELECT COALESCE(GROUP_CONCAT(feature_id || ':' || status), '') d FROM plugin_features WHERE plugin_id=?").get(eb.id).d;
    check('research changed no feature status', digestAfter === digestBefore,
      `${statusesBefore} scored before; digest ${digestBefore === digestAfter ? 'same' : 'CHANGED'}`);
    const feedRow = db.prepare('SELECT rss_url FROM plugins WHERE id=?').get(eb.id);
    check('discovered RSS feed saved for next time', Boolean(feedRow.rss_url), feedRow.rss_url);

    const feedPage = await (await fetch(`${BASE}/plugins/${eb.id}?tab=research`)).text();
    check('feed renders the leads', /leads, not conclusions/i.test(feedPage) && feedPage.includes('Record'));

    console.log('\n7. Cleanup');
    // Research rows are left in place: they are real pulled leads, and some may
    // already be reviewed by a person.
    for (const id of created) db.prepare('DELETE FROM plugins WHERE id=?').run(id);
    console.log(`  removed ${created.length} plugin(s) added during the test`);

    console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'}: ${pass} passed, ${fail} failed`);
  } catch (err) {
    console.error('THREW:', err);
    fail++;
  } finally {
    server.close();
    process.exit(fail ? 1 : 0);
  }
});
