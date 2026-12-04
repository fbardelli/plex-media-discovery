const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function normalizeTitle(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readMeta(db, key) {
  try {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? row.value : null;
  } catch {
    return null;
  }
}

/**
 * The catalog is a writable copy of the bundled seed so it can be topped up
 * from TMDB. It is replaced when a newer seed ships with the app.
 */
function openCatalog(dataDir, seedFile) {
  const target = path.join(dataDir, 'catalog.db');
  fs.mkdirSync(dataDir, { recursive: true });

  let needsCopy = !fs.existsSync(target);
  if (!needsCopy && fs.existsSync(seedFile)) {
    const seed = new DatabaseSync(seedFile, { readOnly: true });
    const current = new DatabaseSync(target, { readOnly: true });
    try {
      const seedBuilt = readMeta(seed, 'built_at') || '';
      const currentSeed = readMeta(current, 'seed_built_at') || readMeta(current, 'built_at') || '';
      needsCopy = seedBuilt > currentSeed;
    } finally {
      seed.close();
      current.close();
    }
  }

  if (needsCopy) {
    if (!fs.existsSync(seedFile)) throw new Error(`Seed database not found at ${seedFile}`);
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(target + suffix, { force: true });
    fs.copyFileSync(seedFile, target);
    const db = new DatabaseSync(target);
    db.prepare(`INSERT OR REPLACE INTO meta VALUES ('seed_built_at', (SELECT value FROM meta WHERE key = 'built_at'))`).run();
    db.close();
  }

  const db = new DatabaseSync(target);
  db.exec('PRAGMA journal_mode = WAL');
  return db;
}

function openUserDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'user.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS watchlist (
      tmdb_id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      year INTEGER,
      poster_path TEXT,
      added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      plex_synced INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS plex_movies (
      tmdb_id INTEGER,
      title_normalized TEXT NOT NULL,
      year INTEGER,
      title TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_plex_tmdb ON plex_movies(tmdb_id);
    CREATE INDEX IF NOT EXISTS idx_plex_title ON plex_movies(title_normalized, year);
    CREATE TABLE IF NOT EXISTS user_lists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      source TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS user_list_items (
      list_id TEXT NOT NULL REFERENCES user_lists(id) ON DELETE CASCADE,
      rank INTEGER,
      title TEXT NOT NULL,
      year INTEGER,
      tmdb_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_user_list_items ON user_list_items(list_id, rank);
    CREATE TABLE IF NOT EXISTS tmdb_cache (
      key TEXT PRIMARY KEY,
      body TEXT NOT NULL,
      fetched_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS api_stats (
      day TEXT PRIMARY KEY,
      calls INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
    PRAGMA foreign_keys = ON;
  `);
  return db;
}

/**
 * Opens both databases. The user DB is attached to the catalog connection as
 * `u` so catalog queries can filter on Plex/watchlist state in plain SQL.
 */
function openAll(dataDir, seedFile) {
  const user = openUserDb(dataDir);
  const catalog = openCatalog(dataDir, seedFile);
  catalog.prepare('ATTACH DATABASE ? AS u').run(path.join(dataDir, 'user.db'));
  return { catalog, user };
}

/** Run fn inside a transaction. */
function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { normalizeTitle, openCatalog, openUserDb, openAll, transaction };
