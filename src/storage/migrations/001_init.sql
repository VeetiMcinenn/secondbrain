-- 001: initial schema. Items, tags, typed links, full-text index, file mirror, settings.

CREATE TABLE items (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  title        TEXT NOT NULL,
  title_key    TEXT NOT NULL,              -- normalised title for case-insensitive [[link]] matching
  body         TEXT NOT NULL DEFAULT '',   -- copy of the markdown body (the .md file is the readable original)
  status       TEXT,
  priority     INTEGER NOT NULL DEFAULT 0,
  due          TEXT,                       -- 'YYYY-MM-DD' or 'YYYY-MM-DDTHH:mm', local time
  start        TEXT,
  "end"        TEXT,
  rrule        TEXT,
  exdates      TEXT NOT NULL DEFAULT '[]', -- JSON array
  reminders    TEXT NOT NULL DEFAULT '[]', -- JSON array of minutes
  inbox        INTEGER NOT NULL DEFAULT 0,
  tags         TEXT NOT NULL DEFAULT '[]', -- explicit tags, JSON array
  props        TEXT NOT NULL DEFAULT '{}', -- JSON object
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  completed_at TEXT,
  deleted_at   TEXT
);
CREATE INDEX items_type ON items(type);
CREATE INDEX items_title_key ON items(title_key);
CREATE INDEX items_due ON items(due) WHERE due IS NOT NULL;
CREATE INDEX items_start ON items(start) WHERE start IS NOT NULL;
CREATE INDEX items_updated ON items(updated_at);

-- All tags of an item: explicit tags plus inline #tags from the body.
CREATE TABLE item_tags (
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  tag     TEXT NOT NULL,
  PRIMARY KEY (item_id, tag)
);
CREATE INDEX item_tags_tag ON item_tags(tag);

-- Typed links. target_id is NULL for a "ghost" link to an item that does not
-- exist yet; it resolves automatically when an item with that title appears.
-- target_key is the target id, or '?' + normalised title for ghosts.
CREATE TABLE links (
  source_id    TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  type         TEXT NOT NULL,
  target_id    TEXT,
  target_title TEXT NOT NULL,
  target_key   TEXT NOT NULL,
  PRIMARY KEY (source_id, type, target_key)
);
CREATE INDEX links_target ON links(target_id);
CREATE INDEX links_target_key ON links(target_key);
CREATE UNIQUE INDEX links_one_parent ON links(source_id) WHERE type = 'parent';

-- Full-text search. remove_diacritics 0 keeps ä/ö/å distinct from a/o.
CREATE VIRTUAL TABLE items_fts USING fts5(
  item_id UNINDEXED,
  title,
  body,
  tags,
  tokenize = "unicode61 remove_diacritics 0"
);

-- Where each item's markdown file lives (relative to the vault) and the hash
-- of the content last written or read, used to detect edits made outside the app.
CREATE TABLE item_files (
  item_id  TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  path     TEXT NOT NULL,
  path_key TEXT NOT NULL UNIQUE,  -- lowercased path: file systems may be case-insensitive
  hash     TEXT NOT NULL
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL             -- JSON
);
