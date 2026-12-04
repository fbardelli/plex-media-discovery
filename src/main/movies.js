const { imageUrl } = require('./tmdb');
const { normalizeTitle } = require('./db');

function yearOf(dateString) {
  const y = parseInt(String(dateString || '').slice(0, 4), 10);
  return Number.isFinite(y) ? y : null;
}

/** Shape a catalog row (movies table) for the renderer. */
function fromCatalogRow(row) {
  return {
    tmdbId: row.tmdb_id,
    title: row.title,
    year: row.year ?? null,
    posterPath: row.poster_path ?? null,
    rating: row.vote_average ? Math.round(row.vote_average * 10) / 10 : null,
    runtime: row.runtime || null,
    inPlex: Boolean(row.in_plex),
    inWatchlist: Boolean(row.in_watchlist),
    role: row.role,
    character: row.character,
  };
}

/** Shape a TMDB list/search/discover result. */
function fromTmdb(item) {
  return {
    tmdbId: item.id,
    title: item.title || item.name || item.original_title,
    year: yearOf(item.release_date),
    posterPath: item.poster_path || null,
    rating: item.vote_average ? Math.round(item.vote_average * 10) / 10 : null,
    runtime: item.runtime || null,
    overview: item.overview || null,
  };
}

/**
 * Adds posterUrl plus in-Plex / on-watchlist flags to movie objects.
 * State is read fresh on each call so scans and watchlist edits show up immediately.
 */
class Library {
  constructor(user) {
    this.user = user;
  }

  state() {
    const plexIds = new Set();
    const plexTitles = new Set();
    for (const r of this.user.prepare('SELECT tmdb_id, title_normalized, year FROM plex_movies').all()) {
      if (r.tmdb_id) plexIds.add(r.tmdb_id);
      else plexTitles.add(`${r.title_normalized}|${r.year}`);
    }
    const watch = new Set(this.user.prepare('SELECT tmdb_id FROM watchlist').all().map((r) => r.tmdb_id));
    return { plexIds, plexTitles, watch };
  }

  decorate(movies) {
    const { plexIds, plexTitles, watch } = this.state();
    return movies.map((m) => ({
      ...m,
      posterUrl: imageUrl(m.posterPath),
      inPlex: Boolean(m.inPlex) || plexIds.has(m.tmdbId) || plexTitles.has(`${normalizeTitle(m.title)}|${m.year}`),
      inWatchlist: Boolean(m.inWatchlist) || watch.has(m.tmdbId),
    }));
  }
}

function paged(movies, { total, page, perPage }) {
  return { movies, total, page, perPage, totalPages: Math.max(1, Math.ceil(total / perPage)) };
}

module.exports = { fromCatalogRow, fromTmdb, Library, paged, yearOf };
