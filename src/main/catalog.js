const { normalizeTitle } = require('./db');
const { fromCatalogRow, paged } = require('./movies');
const { imageUrl } = require('./tmdb');

const IN_PLEX_SQL = `EXISTS (SELECT 1 FROM u.plex_movies p WHERE p.tmdb_id = m.tmdb_id
  OR (p.tmdb_id IS NULL AND p.title_normalized = m.title_normalized AND p.year = m.year))`;
const IN_WATCHLIST_SQL = 'EXISTS (SELECT 1 FROM u.watchlist w WHERE w.tmdb_id = m.tmdb_id)';
const MOVIE_COLUMNS = `m.tmdb_id, m.title, m.year, m.poster_path, m.vote_average, m.runtime,
  ${IN_PLEX_SQL} AS in_plex, ${IN_WATCHLIST_SQL} AS in_watchlist`;

const RUNTIME_BUCKETS = {
  short: ['m.runtime < ?', [100]],
  medium: ['m.runtime BETWEEN ? AND ?', [100, 120]],
  long: ['m.runtime > ? AND m.runtime <= ?', [120, 180]],
  epic: ['m.runtime > ?', [180]],
};

const SORTS = {
  year_desc: 'm.year DESC, m.title',
  year_asc: 'm.year ASC, m.title',
  rating: 'm.vote_average DESC, m.title',
  title: 'm.title_normalized',
};

function escapeLike(s) {
  return s.replace(/[\\%_]/g, (c) => '\\' + c);
}

class Catalog {
  constructor(db) {
    this.db = db;
  }

  /** Title search with optional filters. */
  search({ query = '', filters = {}, sort, page = 1, perPage = 48 }) {
    const q = normalizeTitle(query);
    const terms = q.split(' ').filter(Boolean);
    const where = [];
    const params = [];
    let joins = '';

    for (const t of terms) {
      where.push(`m.title_normalized LIKE ? ESCAPE '\\'`);
      params.push(`%${escapeLike(t)}%`);
    }
    if (filters.year) {
      where.push('m.year = ?');
      params.push(Number(filters.year));
    }
    if (filters.genre) {
      joins += ' JOIN movie_genres mg ON mg.tmdb_id = m.tmdb_id JOIN genres g ON g.id = mg.genre_id';
      where.push('g.name = ?');
      params.push(filters.genre);
    }
    if (filters.runtime && RUNTIME_BUCKETS[filters.runtime]) {
      const [sql, p] = RUNTIME_BUCKETS[filters.runtime];
      where.push(sql);
      params.push(...p);
    }
    if (filters.minRating) {
      where.push('m.vote_average >= ?');
      params.push(Number(filters.minRating));
    }
    if (filters.plex === 'in') where.push(IN_PLEX_SQL);
    if (filters.plex === 'not') where.push(`NOT ${IN_PLEX_SQL}`);
    if (filters.watchlist === 'in') where.push(IN_WATCHLIST_SQL);
    if (filters.watchlist === 'not') where.push(`NOT ${IN_WATCHLIST_SQL}`);

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    let orderSql = SORTS[sort] || (q ? null : SORTS.year_desc);
    const orderParams = [];
    if (!orderSql) {
      orderSql = `(m.title_normalized = ?) DESC, (m.title_normalized LIKE ? ESCAPE '\\') DESC, m.year DESC, m.title`;
      orderParams.push(q, `${escapeLike(q)}%`);
    }

    const total = this.db
      .prepare(`SELECT COUNT(DISTINCT m.tmdb_id) AS n FROM movies m ${joins} ${whereSql}`)
      .get(...params).n;
    const rows = this.db
      .prepare(
        `SELECT DISTINCT ${MOVIE_COLUMNS} FROM movies m ${joins} ${whereSql}
         ORDER BY ${orderSql} LIMIT ? OFFSET ?`
      )
      .all(...params, ...orderParams, perPage, (page - 1) * perPage);

    return paged(rows.map(fromCatalogRow), { total, page, perPage });
  }

  get(tmdbId) {
    const row = this.db.prepare(`SELECT ${MOVIE_COLUMNS} FROM movies m WHERE m.tmdb_id = ?`).get(tmdbId);
    return row ? fromCatalogRow(row) : null;
  }

  getMany(ids) {
    if (!ids.length) return [];
    const marks = ids.map(() => '?').join(',');
    return this.db
      .prepare(`SELECT ${MOVIE_COLUMNS} FROM movies m WHERE m.tmdb_id IN (${marks})`)
      .all(...ids)
      .map(fromCatalogRow);
  }

  findByTitleYear(title, year) {
    const row = this.db
      .prepare(`SELECT ${MOVIE_COLUMNS} FROM movies m WHERE m.title_normalized = ? AND m.year = ? LIMIT 1`)
      .get(normalizeTitle(title), year);
    return row ? fromCatalogRow(row) : null;
  }

  upsertMovie(m) {
    this.db
      .prepare(
        `INSERT INTO movies (tmdb_id, title, title_normalized, year, poster_path, vote_average, runtime, revenue, budget, collection_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tmdb_id) DO UPDATE SET title = excluded.title, title_normalized = excluded.title_normalized,
           year = excluded.year, poster_path = COALESCE(excluded.poster_path, poster_path),
           vote_average = COALESCE(excluded.vote_average, vote_average), runtime = COALESCE(excluded.runtime, runtime),
           revenue = COALESCE(excluded.revenue, revenue), budget = COALESCE(excluded.budget, budget),
           collection_id = COALESCE(excluded.collection_id, collection_id)`
      )
      .run(
        m.tmdbId, m.title, normalizeTitle(m.title), m.year ?? null, m.posterPath ?? null,
        m.rating ?? null, m.runtime ?? null, m.revenue ?? null, m.budget ?? null, m.collectionId ?? null
      );
  }

  genres() {
    return this.db.prepare('SELECT id, name FROM genres ORDER BY name').all();
  }

  yearRange() {
    return this.db.prepare('SELECT MIN(year) AS min, MAX(year) AS max FROM movies WHERE year IS NOT NULL').get();
  }

  stats() {
    const n = (sql) => this.db.prepare(sql).get().n;
    const meta = Object.fromEntries(this.db.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
    return {
      movies: n('SELECT COUNT(*) AS n FROM movies'),
      people: n('SELECT COUNT(*) AS n FROM people'),
      collections: n('SELECT COUNT(*) AS n FROM collections'),
      builtAt: meta.built_at,
      lastUpdated: meta.last_updated || null,
    };
  }

  // ---- people ----

  suggestPeople(query, limit = 15) {
    return this.db
      .prepare(`SELECT name FROM people WHERE name LIKE ? ESCAPE '\\' ORDER BY name LIMIT ?`)
      .all(`%${escapeLike(query.trim())}%`, limit)
      .map((r) => r.name);
  }

  filmography(name) {
    const person = this.db.prepare('SELECT id, name, profile_path FROM people WHERE name = ? COLLATE NOCASE').get(name.trim());
    if (!person) return null;
    const rows = this.db
      .prepare(
        `SELECT ${MOVIE_COLUMNS}, mc.role, mc.character
         FROM movie_credits mc JOIN movies m ON m.tmdb_id = mc.tmdb_id
         WHERE mc.person_id = ? ORDER BY m.year DESC, m.title`
      )
      .all(person.id);
    const byId = new Map();
    for (const row of rows) {
      const existing = byId.get(row.tmdb_id);
      if (existing) existing.roles.push(row.role);
      else byId.set(row.tmdb_id, { ...fromCatalogRow(row), roles: [row.role] });
    }
    return {
      person: { name: person.name, profileUrl: imageUrl(person.profile_path, 'w185') },
      movies: [...byId.values()],
    };
  }

  // ---- collections ----

  suggestCollections(query, limit = 15) {
    return this.db
      .prepare(`SELECT name FROM collections WHERE name LIKE ? ESCAPE '\\' ORDER BY name LIMIT ?`)
      .all(`%${escapeLike(query.trim())}%`, limit)
      .map((r) => r.name);
  }

  searchCollections(query, page = 1, perPage = 48) {
    const like = `%${escapeLike(query.trim())}%`;
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM collections WHERE name LIKE ? ESCAPE '\\'`).get(like).n;
    const rows = this.db
      .prepare(
        `SELECT c.id, c.name, c.overview, c.poster_path,
           (SELECT COUNT(*) FROM movies m WHERE m.collection_id = c.id) AS movie_count
         FROM collections c WHERE c.name LIKE ? ESCAPE '\\' ORDER BY c.name LIMIT ? OFFSET ?`
      )
      .all(like, perPage, (page - 1) * perPage);
    return {
      collections: rows.map((r) => ({
        id: r.id, name: r.name, overview: r.overview, posterUrl: imageUrl(r.poster_path), movieCount: r.movie_count,
      })),
      total, page, perPage, totalPages: Math.max(1, Math.ceil(total / perPage)),
    };
  }

  collectionMovies(id) {
    const collection = this.db.prepare('SELECT id, name, overview, poster_path FROM collections WHERE id = ?').get(id);
    const rows = this.db
      .prepare(`SELECT ${MOVIE_COLUMNS} FROM movies m WHERE m.collection_id = ? ORDER BY m.year, m.title`)
      .all(id);
    return {
      collection: collection && { id: collection.id, name: collection.name, overview: collection.overview, posterUrl: imageUrl(collection.poster_path) },
      movies: rows.map(fromCatalogRow),
    };
  }

  // ---- title suggestions ----

  suggestTitles(query, limit = 15) {
    const q = normalizeTitle(query);
    if (!q) return [];
    return this.db
      .prepare(
        `SELECT title FROM movies WHERE title_normalized LIKE ? ESCAPE '\\'
         ORDER BY (title_normalized LIKE ? ESCAPE '\\') DESC, vote_average DESC LIMIT ?`
      )
      .all(`%${escapeLike(q)}%`, `${escapeLike(q)}%`, limit)
      .map((r) => r.title);
  }

  // ---- lists (bundled + user-imported) ----

  searchLists(query = '') {
    const like = `%${escapeLike(query.trim())}%`;
    return this.db
      .prepare(
        `SELECT id, name, description, source, 0 AS user_list,
                (SELECT COUNT(*) FROM list_items i WHERE i.list_id = l.id) AS item_count
           FROM lists l WHERE name LIKE ? ESCAPE '\\'
         UNION ALL
         SELECT id, name, description, source, 1,
                (SELECT COUNT(*) FROM u.user_list_items i WHERE i.list_id = l.id)
           FROM u.user_lists l WHERE name LIKE ? ESCAPE '\\'
         ORDER BY user_list DESC, name`
      )
      .all(like, like)
      .map((r) => ({
        id: r.id, name: r.name, description: r.description, source: r.source,
        isUserList: Boolean(r.user_list), itemCount: r.item_count,
      }));
  }

  listItems(id) {
    const user = this.db.prepare('SELECT id, name, description, source FROM u.user_lists WHERE id = ?').get(id);
    const list = user || this.db.prepare('SELECT id, name, description, source FROM lists WHERE id = ?').get(id);
    if (!list) return null;
    const table = user ? 'u.user_list_items' : 'list_items';
    const rows = this.db
      .prepare(
        `SELECT i.rank, i.title AS list_title, i.year AS list_year, ${MOVIE_COLUMNS}
           FROM ${table} i LEFT JOIN movies m ON m.tmdb_id = i.tmdb_id
          WHERE i.list_id = ? ORDER BY i.rank`
      )
      .all(id);
    return {
      list: { ...list, isUserList: Boolean(user) },
      movies: rows.map((r) => {
        const movie = r.tmdb_id ? fromCatalogRow(r) : r.list_year ? this.findByTitleYear(r.list_title, r.list_year) : null;
        return movie
          ? { ...movie, rank: r.rank }
          : { tmdbId: null, title: r.list_title, year: r.list_year, rank: r.rank, posterPath: null, inPlex: false, inWatchlist: false };
      }),
    };
  }
}

module.exports = { Catalog };
