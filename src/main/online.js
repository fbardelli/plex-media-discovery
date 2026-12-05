const { fromTmdb, paged, yearOf } = require('./movies');
const { imageUrl, TmdbError } = require('./tmdb');

const PER_PAGE = 20; // TMDB fixed page size

const RUNTIME_RANGES = {
  short: { 'with_runtime.lte': 99 },
  medium: { 'with_runtime.gte': 100, 'with_runtime.lte': 120 },
  long: { 'with_runtime.gte': 121, 'with_runtime.lte': 180 },
  epic: { 'with_runtime.gte': 181 },
};

const FEEDS = {
  trending: '/trending/movie/week',
  popular: '/movie/popular',
  top_rated: '/movie/top_rated',
  now_playing: '/movie/now_playing',
  upcoming: '/movie/upcoming',
};

function tmdbPage(data, page) {
  const results = (data.results || []).filter((r) => !r.adult).map(fromTmdb);
  return paged(results, {
    total: data.total_results ?? results.length,
    page,
    perPage: PER_PAGE,
  });
}

/** TMDB-backed discovery, search, and detail lookups. */
class Online {
  constructor({ tmdb, catalog, getRegion }) {
    this.tmdb = tmdb;
    this.catalog = catalog;
    this.getRegion = getRegion;
  }

  async genreIds() {
    const data = await this.tmdb.get('/genre/movie/list', {}, { ttl: 30 * 24 * 3600 * 1000 });
    return Object.fromEntries(data.genres.map((g) => [g.name, g.id]));
  }

  async searchMovies({ query = '', filters = {}, sort, page = 1 }) {
    const q = query.trim();
    if (q) {
      const data = await this.tmdb.get('/search/movie', {
        query: q, page, include_adult: false, year: filters.year,
      });
      const genre = filters.genre ? (await this.genreIds())[filters.genre] : null;
      if (genre || filters.minRating) {
        data.results = data.results.filter(
          (r) => (!genre || (r.genre_ids || []).includes(genre)) && (!filters.minRating || r.vote_average >= filters.minRating)
        );
      }
      return tmdbPage(data, page);
    }

    const params = {
      page,
      include_adult: false,
      primary_release_year: filters.year,
      with_genres: filters.genre ? (await this.genreIds())[filters.genre] : undefined,
      'vote_average.gte': filters.minRating,
      'vote_count.gte': filters.minRating ? 100 : 20,
      sort_by:
        { year_desc: 'primary_release_date.desc', year_asc: 'primary_release_date.asc', rating: 'vote_average.desc', title: 'original_title.asc' }[sort] ||
        'popularity.desc',
      ...(RUNTIME_RANGES[filters.runtime] || {}),
    };
    return tmdbPage(await this.tmdb.get('/discover/movie', params), page);
  }

  async feed(kind, page = 1) {
    const path = FEEDS[kind];
    if (!path) throw new Error(`Unknown feed: ${kind}`);
    return tmdbPage(await this.tmdb.get(path, { page, region: this.getRegion() }, { ttl: 3600 * 1000 }), page);
  }

  async watchProviders(region) {
    const data = await this.tmdb.get('/watch/providers/movie', { watch_region: region }, { ttl: 7 * 24 * 3600 * 1000 });
    return data.results
      .sort((a, b) => (a.display_priority ?? 99) - (b.display_priority ?? 99))
      .map((p) => ({ id: p.provider_id, name: p.provider_name, logoUrl: imageUrl(p.logo_path, 'w92') }));
  }

  async streaming({ region, provider, genre, page = 1 }) {
    const params = {
      page,
      include_adult: false,
      watch_region: region,
      with_watch_monetization_types: 'flatrate',
      with_watch_providers: provider,
      with_genres: genre ? (await this.genreIds())[genre] : undefined,
      sort_by: 'popularity.desc',
    };
    return tmdbPage(await this.tmdb.get('/discover/movie', params, { ttl: 3600 * 1000 }), page);
  }

  async details(tmdbId) {
    const d = await this.tmdb.get(`/movie/${tmdbId}`, {
      append_to_response: 'credits,videos,recommendations,similar,watch/providers,external_ids',
    });
    if (d.adult) throw new TmdbError('This title is not available.', 404);

    const region = this.getRegion();
    const providers = d['watch/providers']?.results?.[region] || {};
    const mapProviders = (list) => (list || []).map((p) => ({ name: p.provider_name, logoUrl: imageUrl(p.logo_path, 'w92') }));
    const crew = d.credits?.crew || [];
    const movie = fromTmdb(d);
    const recommendations = (d.recommendations?.results || []).filter((r) => !r.adult);
    const similar = (d.similar?.results || []).filter((r) => !r.adult);

    // Remember what we've seen so it's searchable offline next time.
    this.catalog.upsertMovie({
      ...movie,
      revenue: d.revenue || null,
      budget: d.budget || null,
      collectionId: d.belongs_to_collection?.id ?? null,
    });
    if (d.belongs_to_collection) {
      this.catalog.db
        .prepare('INSERT OR IGNORE INTO collections (id, name, overview, poster_path, backdrop_path) VALUES (?, ?, NULL, ?, ?)')
        .run(d.belongs_to_collection.id, d.belongs_to_collection.name, d.belongs_to_collection.poster_path, d.belongs_to_collection.backdrop_path);
    }

    return {
      ...movie,
      tagline: d.tagline || null,
      releaseDate: d.release_date || null,
      status: d.status,
      voteCount: d.vote_count,
      budget: d.budget || null,
      revenue: d.revenue || null,
      genres: (d.genres || []).map((g) => g.name),
      posterUrl: imageUrl(d.poster_path, 'w500'),
      backdropUrl: imageUrl(d.backdrop_path, 'w1280'),
      imdbId: d.external_ids?.imdb_id || null,
      collection: d.belongs_to_collection
        ? { id: d.belongs_to_collection.id, name: d.belongs_to_collection.name }
        : null,
      cast: (d.credits?.cast || []).slice(0, 20).map((c) => ({
        name: c.name, character: c.character, profileUrl: imageUrl(c.profile_path, 'w185'),
      })),
      directors: crew.filter((c) => c.job === 'Director').map((c) => c.name),
      writers: [...new Set(crew.filter((c) => c.department === 'Writing').map((c) => c.name))],
      cinematographers: crew.filter((c) => c.job === 'Director of Photography').map((c) => c.name),
      trailers: (d.videos?.results || [])
        .filter((v) => v.site === 'YouTube' && v.type === 'Trailer')
        .map((v) => ({ key: v.key, name: v.name })),
      similar: (recommendations.length ? recommendations : similar).slice(0, 12).map(fromTmdb),
      streaming: {
        region,
        stream: mapProviders(providers.flatrate),
        rent: mapProviders(providers.rent),
        buy: mapProviders(providers.buy),
        link: providers.link || null,
      },
      source: 'tmdb',
    };
  }

  /** Offline fallback built from the bundled catalog. */
  offlineDetails(tmdbId) {
    const db = this.catalog.db;
    const movie = this.catalog.get(tmdbId);
    if (!movie) return null;
    const row = db.prepare('SELECT revenue, budget, collection_id FROM movies WHERE tmdb_id = ?').get(tmdbId);
    const credits = db
      .prepare(
        `SELECT p.name, p.profile_path, mc.role, mc.character FROM movie_credits mc
         JOIN people p ON p.id = mc.person_id WHERE mc.tmdb_id = ? ORDER BY mc.billing_order`
      )
      .all(tmdbId);
    const names = (role) => credits.filter((c) => c.role === role).map((c) => c.name);
    const collection = row.collection_id
      ? db.prepare('SELECT id, name FROM collections WHERE id = ?').get(row.collection_id)
      : null;
    return {
      ...movie,
      posterUrl: imageUrl(movie.posterPath, 'w500'),
      budget: row.budget || null,
      revenue: row.revenue || null,
      genres: db
        .prepare('SELECT g.name FROM movie_genres mg JOIN genres g ON g.id = mg.genre_id WHERE mg.tmdb_id = ?')
        .all(tmdbId)
        .map((g) => g.name),
      collection: collection || null,
      cast: credits.filter((c) => c.role === 'cast').slice(0, 20).map((c) => ({
        name: c.name, character: c.character, profileUrl: imageUrl(c.profile_path, 'w185'),
      })),
      directors: names('director'),
      writers: names('writer'),
      cinematographers: names('dp'),
      trailers: [],
      similar: [],
      source: 'offline',
    };
  }

  async filmography(name) {
    const search = await this.tmdb.get('/search/person', { query: name, include_adult: false });
    const person = search.results?.[0];
    if (!person) return null;
    const credits = await this.tmdb.get(`/person/${person.id}/movie_credits`);
    const byId = new Map();
    const add = (item, role, character) => {
      if (item.adult || !(item.release_date || '').trim()) return;
      const existing = byId.get(item.id);
      if (existing) {
        if (!existing.roles.includes(role)) existing.roles.push(role);
        return;
      }
      byId.set(item.id, { ...fromTmdb(item), roles: [role], character });
    };
    for (const c of credits.cast || []) add(c, 'cast', c.character);
    for (const c of credits.crew || []) {
      if (c.job === 'Director') add(c, 'director');
      else if (c.department === 'Writing') add(c, 'writer');
      else if (c.job === 'Director of Photography') add(c, 'dp');
    }
    const movies = [...byId.values()]
      .map((m) => ({ ...m, role: m.roles[0] }))
      .sort((a, b) => (b.year || 0) - (a.year || 0));
    return { person: { name: person.name, profileUrl: imageUrl(person.profile_path, 'w185') }, movies };
  }

  async searchCollections(query, page = 1) {
    const data = await this.tmdb.get('/search/collection', { query, page, include_adult: false });
    return {
      collections: data.results.map((c) => ({
        id: c.id, name: c.name, overview: c.overview, posterUrl: imageUrl(c.poster_path), movieCount: null,
      })),
      total: data.total_results, page, perPage: PER_PAGE, totalPages: Math.max(1, data.total_pages),
    };
  }

  async collectionMovies(id) {
    const c = await this.tmdb.get(`/collection/${id}`);
    return {
      collection: { id: c.id, name: c.name, overview: c.overview, posterUrl: imageUrl(c.poster_path) },
      movies: (c.parts || []).filter((p) => !p.adult).map(fromTmdb).sort((a, b) => (a.year || 0) - (b.year || 0)),
    };
  }

  /** Open a public TMDB list by numeric ID or URL. */
  async tmdbList(idOrUrl, page = 1) {
    const id = String(idOrUrl).match(/(\d{3,})/)?.[1];
    if (!id) throw new Error('Enter a TMDB list URL or numeric ID.');
    const l = await this.tmdb.get(`/list/${id}`, { page });
    return {
      list: { id: `tmdb:${l.id}`, name: l.name, description: l.description, source: 'TMDB', isUserList: false },
      movies: (l.items || []).filter((i) => (i.media_type || 'movie') === 'movie' && !i.adult).map(fromTmdb),
    };
  }

  /** Resolve a title/year pair to a TMDB movie (used when importing lists). */
  async resolve(title, year) {
    const data = await this.tmdb.get('/search/movie', { query: title, year, include_adult: false }, { ttl: 30 * 24 * 3600 * 1000 });
    const hit = data.results?.[0];
    return hit ? { ...fromTmdb(hit), year: yearOf(hit.release_date) } : null;
  }
}

module.exports = { Online, FEEDS };
