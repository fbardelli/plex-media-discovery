#!/usr/bin/env node
/**
 * Maintainer tool: refresh the bundled seed catalog (data/seed.db) from TMDB.
 *
 *   TMDB_API_KEY=... node scripts/refresh-seed.js [--db data/seed.db] [--purge-adult]
 *
 * - Adds notable releases since the last update (same logic as the in-app updater).
 * - --purge-adult re-checks every title against TMDB and deletes any flagged adult.
 *   This makes roughly one request per movie, so expect it to take a while.
 */
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { TmdbClient } = require('../src/main/tmdb');
const { updateCatalog } = require('../src/main/catalog-update');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const dbPath = path.resolve(option('--db', path.join(__dirname, '..', 'data', 'seed.db')));
const apiKey = option('--key', process.env.TMDB_API_KEY);
if (!apiKey) {
  console.error('Set TMDB_API_KEY or pass --key.');
  process.exit(1);
}

const db = new DatabaseSync(dbPath);
const scratch = new DatabaseSync(':memory:');
scratch.exec(`
  CREATE TABLE tmdb_cache (key TEXT PRIMARY KEY, body TEXT NOT NULL, fetched_at INTEGER NOT NULL);
  CREATE TABLE api_stats (day TEXT PRIMARY KEY, calls INTEGER NOT NULL DEFAULT 0);
`);
const tmdb = new TmdbClient({ userDb: scratch, getApiKey: () => apiKey });

async function purgeAdult() {
  const ids = db.prepare('SELECT tmdb_id FROM movies').all().map((r) => r.tmdb_id);
  const flagged = [];
  let done = 0;
  const queue = [...ids];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const id = queue.shift();
        try {
          const d = await tmdb.get(`/movie/${id}`, {}, { ttl: 0 });
          if (d.adult) flagged.push(id);
        } catch (err) {
          if (err.status === 404) flagged.push(id); // removed from TMDB
        }
        if (++done % 1000 === 0) console.log(`  checked ${done}/${ids.length}`);
      }
    })
  );
  for (const id of flagged) {
    db.prepare('DELETE FROM movies WHERE tmdb_id = ?').run(id);
    db.prepare('DELETE FROM movie_genres WHERE tmdb_id = ?').run(id);
    db.prepare('DELETE FROM movie_credits WHERE tmdb_id = ?').run(id);
    db.prepare('DELETE FROM list_items WHERE tmdb_id = ?').run(id);
  }
  db.exec('DELETE FROM people WHERE id NOT IN (SELECT DISTINCT person_id FROM movie_credits)');
  console.log(`Removed ${flagged.length} titles.`);
}

(async () => {
  if (flag('--purge-adult')) {
    console.log('Checking titles against TMDB…');
    await purgeAdult();
  }
  console.log('Fetching new releases…');
  const result = await updateCatalog({
    tmdb,
    db,
    onProgress: (p) => process.stdout.write(`\r  ${p.window} (${p.step}/${p.steps}) added ${p.added}   `),
  });
  console.log(`\nAdded ${result.added} movies since ${result.from}.`);
  db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('built_at', ?)`).run(new Date().toISOString());
  db.exec('VACUUM');
  db.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
