# Plugin Feature Comparison

Internal WPDeveloper tool for comparing one of our plugins against competitors and producing a feature-gap report.

Single Node process: Express + EJS + SQLite. No build step, no external database.

## Quick start

```bash
npm install
npm run seed      # WPDeveloper plugins, their competitors, and feature lists per category
npm run scan      # gather feature statuses from each plugin's own documentation
npm start         # http://localhost:3000
```

`npm run scan` is not optional on a new install. **The database is not in the repo**, so a
fresh clone or deploy has the plugin and feature lists but every cell reads `unknown` until
a scan gathers the evidence. If you'd rather not use a shell, the dashboard offers the same
thing as a button whenever nothing is scored yet, and runs it in the background with a
progress bar.

Optional API keys go in `.env` — copy `.env.example`. Everything works without them; the
features that need a key say so in the UI instead of failing.

## How it's meant to be used

1. **Plugins** — add the plugin (a wordpress.org slug auto-fills installs, rating, version and changelog).
2. **Research feed** — hit *Refresh research* to pull leads from the plugin's site, blog, YouTube and wp.org.
3. **Verify** — open a lead, confirm the feature really exists, and record the status. The app attaches the lead's URL as the evidence.
4. **New comparison** — pick your plugin plus competitors (manual) or a category (market), and read the table and gap summary.
5. **Export** — download the table and gap summary as CSV or XLSX.

### Where statuses come from

Three routes, in increasing order of trust:

**1. Evidence scan (`npm run scan`, or *Scan evidence* on a plugin page).** Reads everything the
plugin publishes about itself and records `supported` for the features that material supports,
storing the page that proves it as the `source_url`. Sources, strongest first:

| Source | How it's found | Counts as |
| --- | --- | --- |
| Documentation pages | `sitemap-docs.xml`, plus `docs.` / `help.` / `support.` / `kb.` subdomains | proof |
| Site feature/pricing pages | `/`, `/features/`, `/pricing/`, `/blocks/`, … | proof |
| wordpress.org description + tags | plugin API | proof |
| Site search (`/?s=…`) | second pass, only for features nothing else covered | proof if the hit is a docs page |
| Changelog, blog posts | plugin API, site search | flag only |

Docs subdomains matter more than they sound: several competitors keep all their documentation on
one (`docs.kadencewp.com`, `docs.generateblocks.com`). Skipping them made rivals look thinner
than they are — a bias pointing the wrong way, in our own favour.

Site search needs one guard: WordPress search returns loosely related posts for any query, so a
result only counts when its *title* matches the feature. Searching essential-blocks.com for
"custom css" returns five unrelated articles, and correctly proves nothing.

Three rules keep the rest honest:

- Every auto-recorded status is flagged **needs verification** and shown with a `*` in the
  table. A docs page is strong evidence, not a guarantee: vendors list Pro-only and roadmap
  features alongside shipped ones, so notes that smell Pro are prefixed *"May be Pro-only"*.
- A match found **only in the changelog** never sets a status. Changelog wording is unreliable
  for parity judgements, so it is filed as a flag for a human instead.
- **Silence is not evidence.** A feature nobody documents stays `unknown`, never
  `not_supported` — plenty of real features are simply undocumented. Essential Blocks has custom
  CSS per block; neither essential-blocks.com nor wpdeveloper.com says so anywhere public, so the
  scan leaves it blank for a human. The scanner under-reports rather than over-claims.

**2. Research feed.** Leads from the plugin's site, blog and YouTube. These never write a
status on their own; you either **Record** one (your choice of status, lead URL attached as
`source_url`) or hit **Needs check** to flag it.

**3. A person.** Setting a status by hand on the plugin page clears the verification flag and
stamps `verified_at`. The scanner will never overwrite it on a later run.

So the `*` marks are the work queue: they show exactly which cells still need a human.

## Pages

| Page | What it does |
| --- | --- |
| `/` | Past comparisons, scoring progress per plugin, counts of what needs attention |
| `/plugins` | Plugin list, add/edit, refresh WP.org data |
| `/plugins/:id` | Feature scoring table + research feed for one plugin |
| `/features` | Manage the shared feature list for each category |
| `/comparisons/new` | Manual or market picker |
| `/comparisons/:id` | Comparison table, gap summary, export buttons |

## How comparison works

Plugins are scored against the **shared feature list for their category**, so every plugin in
"Blocks / Page Builder" answers the same 20 rows and the columns are comparable.

The **gap summary** lists features where our status is `not_supported` or `unknown` *and* at
least one competitor is `supported` or `partial`, ranked by how many competitors ship it. If
some of our own features are still unscored, the summary says so — an unscored row can hide a
real gap.

## Optional integrations

| Integration | Env | Without it |
| --- | --- | --- |
| Web search | `SERPAPI_KEY`, or `GOOGLE_CSE_KEY` + `GOOGLE_CSE_ID`, or `BING_SEARCH_KEY` | Blog leads come from RSS only |
| YouTube | `YOUTUBE_API_KEY` | No video leads |

## Fetching is always manual

Nothing polls. WP.org data and the research feed refresh only when someone clicks the button
(or runs `npm run refresh`), and results are cached with a timestamp shown in the UI. This
keeps us well clear of rate limits on the wp.org, search and YouTube APIs.

## Tests

```bash
npm test          # test/e2e.js (offline) then test/live.js (hits wp.org and plugin sites)
```

`test/e2e.js` runs against throwaway fixtures — its own category, features and plugins — so it
never reads or destroys real tracked data. It covers scoring, the feature-id round trip, the gap
engine, exports, validation, the research→feature path and the scanner's refusal to overwrite a
human status. `test/live.js` covers the wp.org lookup, add/refresh, market mode and a real
research refresh.

## Layout

```
src/
  server.js            Express app
  db/                  schema.sql, connection, seed, bulk refresh, bulk scan, note tidy
  routes/              dashboard, plugins, features, comparisons, research
  services/
    wporg.js           WordPress.org plugin + query APIs
    research.js        orchestrates every source into research_sources rows
    scrape.js          cheerio site scrape + RSS auto-discovery
    rss.js, search.js, youtube.js
    corpus.js          gathers docs/site/wp.org text with the URL each line came from
    evidence.js        matches the corpus to features (flagged for review)
    exporters/         tabular (shared row model), xlsx
  lib/comparison.js    table + gap summary
  lib/feature-patterns.js  evidence patterns per feature
  views/               EJS templates (Tailwind via CDN)
```

## Notes

- Tailwind is loaded from the Play CDN, which prints a console warning and compiles in the
  browser. Fine for an internal tool; swap in a built stylesheet if this is ever exposed.
- There is no authentication. Run it behind the VPN or on localhost.
- `data/comparison.db` is gitignored — the seed reproduces a working database from scratch.
