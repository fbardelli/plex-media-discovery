const { transaction } = require('./db');

function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Local watchlist (the "star" action), with optional Plex Watchlist mirroring. */
class Watchlist {
  constructor({ user, library, getPlexWatchlist, catalog, online }) {
    this.user = user;
    this.library = library;
    this.getPlexWatchlist = getPlexWatchlist; // () => PlexWatchlist | null
    this.catalog = catalog;
    this.online = online;
  }

  ids() {
    return this.user.prepare('SELECT tmdb_id FROM watchlist').all().map((r) => r.tmdb_id);
  }

  list(sort = 'added') {
    const order = { added: 'added_at DESC', title: 'title COLLATE NOCASE', year: 'year DESC, title' }[sort] || 'added_at DESC';
    const rows = this.user
      .prepare(`SELECT tmdb_id, title, year, poster_path, added_at, plex_synced FROM watchlist ORDER BY ${order}`)
      .all();
    const movies = rows.map((r) => ({
      tmdbId: r.tmdb_id, title: r.title, year: r.year, posterPath: r.poster_path,
      addedAt: r.added_at, plexSynced: Boolean(r.plex_synced),
    }));
    return this.library.decorate(movies);
  }

  async add({ tmdbId, title, year, posterPath }) {
    if (!tmdbId || !title) throw new Error('Movie id and title are required.');
    this.user
      .prepare('INSERT OR IGNORE INTO watchlist (tmdb_id, title, year, poster_path) VALUES (?, ?, ?, ?)')
      .run(tmdbId, title, year ?? null, posterPath ?? null);
    return this._mirror(tmdbId, title, year, 'add');
  }

  async remove(tmdbId) {
    const row = this.user.prepare('SELECT title, year, plex_synced FROM watchlist WHERE tmdb_id = ?').get(tmdbId);
    this.user.prepare('DELETE FROM watchlist WHERE tmdb_id = ?').run(tmdbId);
    if (row?.plex_synced) return this._mirror(tmdbId, row.title, row.year, 'remove');
    return { plex: 'skipped' };
  }

  async _mirror(tmdbId, title, year, action, plex = this.getPlexWatchlist()) {
    if (!plex) return { plex: 'skipped' };
    try {
      const hit = await plex.find(title, year);
      if (!hit) return { plex: 'not-found' };
      if (action === 'add') {
        await plex.add(hit.ratingKey);
        this.user.prepare('UPDATE watchlist SET plex_synced = 1 WHERE tmdb_id = ?').run(tmdbId);
      } else {
        await plex.remove(hit.ratingKey);
      }
      return { plex: 'ok' };
    } catch (err) {
      return { plex: 'error', message: err.message };
    }
  }

  /** Two-way sync: pull Plex Watchlist items into the local list, then push local-only items. */
  async syncWithPlex() {
    const plex = this.getPlexWatchlist({ force: true });
    if (!plex) throw new Error('Add a Plex token in Settings to sync.');
    const summary = { pulled: 0, pushed: 0, unmatched: [] };

    const remote = await plex.list();
    const remoteTitles = new Set();
    for (const r of remote) {
      remoteTitles.add(`${r.title}|${r.year}`);
      let movie = this.catalog.findByTitleYear(r.title, r.year);
      if (!movie && this.online.tmdb.configured) {
        try {
          movie = await this.online.resolve(r.title, r.year);
        } catch {
          // fall through to unmatched
        }
      }
      if (!movie) {
        summary.unmatched.push(`${r.title} (${r.year ?? '?'})`);
        continue;
      }
      const res = this.user
        .prepare('INSERT OR IGNORE INTO watchlist (tmdb_id, title, year, poster_path, plex_synced) VALUES (?, ?, ?, ?, 1)')
        .run(movie.tmdbId, movie.title, movie.year, movie.posterPath);
      if (res.changes) summary.pulled++;
      else this.user.prepare('UPDATE watchlist SET plex_synced = 1 WHERE tmdb_id = ?').run(movie.tmdbId);
    }

    const local = this.user.prepare('SELECT tmdb_id, title, year FROM watchlist WHERE plex_synced = 0').all();
    for (const m of local) {
      const result = await this._mirror(m.tmdb_id, m.title, m.year, 'add', plex);
      if (result.plex === 'ok') summary.pushed++;
      else if (result.plex === 'not-found') summary.unmatched.push(`${m.title} (${m.year ?? '?'})`);
    }
    return summary;
  }

  export(format = 'csv') {
    const rows = this.user
      .prepare('SELECT tmdb_id, title, year, added_at FROM watchlist ORDER BY added_at DESC')
      .all();
    if (format === 'json') return JSON.stringify(rows, null, 2);
    return ['tmdb_id,title,year,added_at', ...rows.map((r) => [r.tmdb_id, r.title, r.year, r.added_at].map(csvCell).join(','))].join('\n');
  }

  clear() {
    transaction(this.user, () => this.user.exec('DELETE FROM watchlist'));
  }
}

module.exports = { Watchlist };
