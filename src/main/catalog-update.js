const { transaction, normalizeTitle } = require('./db');

const CONCURRENCY = 5;
const PAGES_PER_MONTH = 5;
const MIN_VOTES = 30;

function monthWindows(from, to) {
  const windows = [];
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (cursor <= to) {
    const start = new Date(cursor);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    const end = new Date(Math.min(cursor.getTime() - 86400000, to.getTime()));
    windows.push([start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)]);
  }
  return windows;
}

function storeMovie(db, d) {
  const insertPerson = db.prepare('INSERT OR IGNORE INTO people (name, profile_path) VALUES (?, ?)');
  const personId = db.prepare('SELECT id FROM people WHERE name = ?');
  const credit = db.prepare('INSERT OR IGNORE INTO movie_credits (tmdb_id, person_id, role, character, billing_order) VALUES (?, ?, ?, ?, ?)');

  const year = parseInt((d.release_date || '').slice(0, 4), 10) || null;
  const title = d.title || d.original_title;

  db.prepare(
    `INSERT INTO movies (tmdb_id, title, title_normalized, year, poster_path, vote_average, runtime, revenue, budget, collection_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(tmdb_id) DO UPDATE SET title = excluded.title, title_normalized = excluded.title_normalized, year = excluded.year,
       poster_path = excluded.poster_path, vote_average = excluded.vote_average, runtime = excluded.runtime,
       revenue = excluded.revenue, budget = excluded.budget, collection_id = excluded.collection_id`
  ).run(d.id, title, normalizeTitle(title), year, d.poster_path, d.vote_average, d.runtime, d.revenue, d.budget, d.belongs_to_collection?.id ?? null);

  if (d.belongs_to_collection) {
    const c = d.belongs_to_collection;
    db.prepare('INSERT OR IGNORE INTO collections (id, name, poster_path, backdrop_path) VALUES (?, ?, ?, ?)').run(c.id, c.name, c.poster_path, c.backdrop_path);
  }
  const insertGenre = db.prepare('INSERT OR IGNORE INTO genres (id, name) VALUES (?, ?)');
  const link = db.prepare('INSERT OR IGNORE INTO movie_genres (tmdb_id, genre_id) VALUES (?, ?)');
  for (const g of d.genres || []) {
    insertGenre.run(g.id, g.name);
    link.run(d.id, g.id);
  }

  const addCredit = (p, role, character, order) => {
    insertPerson.run(p.name, p.profile_path ?? null);
    const row = personId.get(p.name);
    if (row) credit.run(d.id, row.id, role, character ?? null, order ?? null);
  };
  const credits = d.credits || {};
  (credits.cast || []).slice(0, 15).forEach((p, i) => addCredit(p, 'cast', p.character, i));
  for (const p of credits.crew || []) {
    if (p.job === 'Director') addCredit(p, 'director');
    else if (p.department === 'Writing') addCredit(p, 'writer');
    else if (p.job === 'Director of Photography') addCredit(p, 'dp');
  }
}

/**
 * Top up the catalog with newer, notable releases from TMDB. Walks month by
 * month so TMDB's 500-page discover cap is never hit.
 */
async function updateCatalog({ tmdb, db, onProgress = () => {}, shouldCancel = () => false, now = new Date() }) {
  const row = db.prepare(`SELECT value FROM meta WHERE key = 'last_updated'`).get();
  const maxYear = db.prepare('SELECT MAX(year) AS y FROM movies').get().y || now.getUTCFullYear() - 1;
  const from = row ? new Date(row.value) : new Date(Date.UTC(maxYear + 1, 0, 1));
  if (from > now) return { added: 0, checked: 0, from: from.toISOString().slice(0, 10) };

  const known = new Set(db.prepare('SELECT tmdb_id FROM movies').all().map((r) => r.tmdb_id));
  const windows = monthWindows(from, now);
  let added = 0;
  let checked = 0;

  for (const [index, [gte, lte]] of windows.entries()) {
    if (shouldCancel()) break;
    onProgress({ phase: 'discover', window: `${gte} – ${lte}`, step: index + 1, steps: windows.length, added });

    const ids = [];
    for (let page = 1; page <= PAGES_PER_MONTH; page++) {
      const data = await tmdb.get('/discover/movie', {
        'primary_release_date.gte': gte, 'primary_release_date.lte': lte,
        'vote_count.gte': MIN_VOTES, sort_by: 'popularity.desc', include_adult: false, page,
      }, { ttl: 0 });
      for (const m of data.results) if (!m.adult && !known.has(m.id)) ids.push(m.id);
      if (page >= data.total_pages) break;
    }

    const details = [];
    const queue = [...new Set(ids)];
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (queue.length && !shouldCancel()) {
          const id = queue.shift();
          try {
            const d = await tmdb.get(`/movie/${id}`, { append_to_response: 'credits' }, { ttl: 0 });
            checked++;
            if (!d.adult) details.push(d);
          } catch {
            // skip titles that fail; they'll be retried next update window
          }
        }
      })
    );

    transaction(db, () => {
      for (const d of details) {
        storeMovie(db, d);
        known.add(d.id);
        added++;
      }
    });
  }

  if (!shouldCancel()) {
    db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('last_updated', ?)`).run(now.toISOString().slice(0, 10));
  }
  return { added, checked, from: from.toISOString().slice(0, 10) };
}

module.exports = { updateCatalog, monthWindows, storeMovie };
