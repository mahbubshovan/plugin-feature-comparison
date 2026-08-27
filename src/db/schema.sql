-- Plugin Comparison App schema. Applied idempotently on every boot.

CREATE TABLE IF NOT EXISTS plugins (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT    NOT NULL,
  slug              TEXT    UNIQUE,                      -- wordpress.org slug, NULL if not on wp.org
  url               TEXT,                                -- official site (not the wp.org listing)
  is_ours           INTEGER NOT NULL DEFAULT 0,
  category          TEXT    NOT NULL DEFAULT 'Uncategorized',
  -- cached wordpress.org data
  active_installs   INTEGER,
  rating            REAL,                                -- 0-5 stars
  num_ratings       INTEGER,
  version           TEXT,
  last_updated      TEXT,
  short_description TEXT,
  changelog         TEXT,                                -- plain-text changelog snapshot, for reference only
  last_fetched_at   TEXT,
  -- research feed inputs
  rss_url           TEXT,
  twitter_url       TEXT,
  facebook_url      TEXT,
  linkedin_url      TEXT,
  last_research_at  TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS features (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  description TEXT,
  category    TEXT NOT NULL,                             -- shared feature list key, e.g. "Blocks / Page Builder"
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (category, name)
);

CREATE TABLE IF NOT EXISTS plugin_features (
  plugin_id  INTEGER NOT NULL REFERENCES plugins(id)  ON DELETE CASCADE,
  feature_id INTEGER NOT NULL REFERENCES features(id) ON DELETE CASCADE,
  status     TEXT    NOT NULL DEFAULT 'unknown'
             CHECK (status IN ('supported','partial','not_supported','unknown')),
  notes      TEXT,
  source_url TEXT,
  -- set when the research feed surfaced a lead but a human has not confirmed it yet.
  needs_verification INTEGER NOT NULL DEFAULT 0,
  verified_at TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (plugin_id, feature_id)
);

CREATE TABLE IF NOT EXISTS research_sources (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  plugin_id    INTEGER NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
  source_type  TEXT NOT NULL
               CHECK (source_type IN ('official_site','blog','youtube','social','wp_org_changelog','web_search')),
  url          TEXT NOT NULL,
  title        TEXT,
  snippet      TEXT,
  published_at TEXT,
  fetched_at   TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (plugin_id, url)
);

CREATE TABLE IF NOT EXISTS comparisons (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  title                  TEXT,
  mode                   TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual','market')),
  primary_plugin_id      INTEGER NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
  competitor_plugin_ids  TEXT NOT NULL DEFAULT '[]',     -- JSON array of plugin ids
  feature_category       TEXT,                           -- which shared feature list the table was built from
  created_at             TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_features_category    ON features(category, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_research_plugin      ON research_sources(plugin_id, reviewed, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_comparisons_created  ON comparisons(created_at DESC);
