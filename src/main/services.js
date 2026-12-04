const path = require('path');
const { openAll } = require('./db');
const { Settings } = require('./settings');
const { TmdbClient } = require('./tmdb');
const { Catalog } = require('./catalog');
const { Library, paged } = require('./movies');
const { Online } = require('./online');
const { Watchlist } = require('./watchlist');
const { UserLists } = require('./lists');
const { PlexServer, saveLibrary, libraryStatus } = require('./plex');
const { PlexWatchlist } = require('./plex-tv');
const { updateCatalog } = require('./catalog-update');

const DEFAULT_PER_PAGE = 48;

function needsTmdb(services) {
  if (!services.tmdb.configured) throw new Error('This needs a TMDB API key. Add one in Settings (it is free).');
}

/** Wires up all app services. Free of Electron imports so it can be tested with plain Node. */
function createServices({ dataDir, seedFile, cipher = null, fetchImpl = fetch }) {
  const { catalog: catalogDb, user: userDb } = openAll(dataDir, seedFile);

  const settings = new Settings(path.join(dataDir, 'settings.json'), cipher);
  const tmdb = new TmdbClient({ userDb, getApiKey: () => settings.load().tmdbApiKey, fetchImpl });
  const catalog = new Catalog(catalogDb);
  const library = new Library(userDb);
  const online = new Online({ tmdb, catalog, getRegion: () => settings.load().region || 'US' });

  const getPlexWatchlist = ({ force = false } = {}) => {
    const s = settings.load();
    if (!s.plexToken || !(force || s.plexWatchlistSync)) return null;
    return new PlexWatchlist({ token: s.plexToken, fetchImpl });
  };
  const watchlist = new Watchlist({ user: userDb, library, getPlexWatchlist, catalog, online });
  const lists = new UserLists({ user: userDb, catalog, online });

  const plexServer = () => {
    const s = settings.load();
    return new PlexServer({ host: s.plexHost, port: s.plexPort, token: s.plexToken, https: s.plexUseHttps, fetchImpl });
  };

  let updating = null;

  const services = {
    settings, tmdb, catalog, library, online, watchlist, lists, userDb, catalogDb,

    // ---- browsing ----
    async browseTitles({ query = '', filters = {}, sort, page = 1, perPage = DEFAULT_PER_PAGE, source = 'offline' }) {
      if (source === 'online') {
        needsTmdb(services);
        const result = await online.searchMovies({ query, filters, sort, page });
        let movies = library.decorate(result.movies);
        if (filters.plex === 'in') movies = movies.filter((m) => m.inPlex);
        if (filters.plex === 'not') movies = movies.filter((m) => !m.inPlex);
        if (filters.watchlist === 'in') movies = movies.filter((m) => m.inWatchlist);
        if (filters.watchlist === 'not') movies = movies.filter((m) => !m.inWatchlist);
        return { ...result, movies };
      }
      const result = catalog.search({ query, filters, sort, page, perPage });
      return { ...result, movies: library.decorate(result.movies) };
    },

    async browsePerson({ name, source = 'offline', page = 1, perPage = DEFAULT_PER_PAGE, role = '' }) {
      let result;
      if (source === 'online') {
        needsTmdb(services);
        result = await online.filmography(name);
      } else {
        result = catalog.filmography(name);
      }
      if (!result) return { person: null, ...paged([], { total: 0, page, perPage }) };
      const all = role ? result.movies.filter((m) => (m.roles || [m.role]).includes(role)) : result.movies;
      const slice = all.slice((page - 1) * perPage, page * perPage);
      return { person: result.person, ...paged(library.decorate(slice), { total: all.length, page, perPage }) };
    },

    async browseFeed({ kind, page = 1 }) {
      needsTmdb(services);
      const result = await online.feed(kind, page);
      return { ...result, movies: library.decorate(result.movies) };
    },

    async browseStreaming({ region, provider, genre, page = 1 }) {
      needsTmdb(services);
      const result = await online.streaming({ region, provider, genre, page });
      return { ...result, movies: library.decorate(result.movies) };
    },

    async providers(region) {
      needsTmdb(services);
      return online.watchProviders(region);
    },

    async searchCollections({ query = '', page = 1, source = 'offline' }) {
      if (source === 'online') {
        needsTmdb(services);
        return online.searchCollections(query, page);
      }
      return catalog.searchCollections(query, page);
    },

    async collectionMovies({ id, source = 'offline' }) {
      let result;
      if (source === 'online') {
        needsTmdb(services);
        result = await online.collectionMovies(id);
      } else {
        result = catalog.collectionMovies(id);
      }
      return { ...result, movies: library.decorate(result.movies) };
    },

    searchLists(query) {
      return catalog.searchLists(query);
    },

    async getList({ id, idOrUrl, page }) {
      const result = idOrUrl
        ? (needsTmdb(services), await online.tmdbList(idOrUrl, page))
        : catalog.listItems(id);
      if (!result) throw new Error('List not found.');
      return { ...result, movies: library.decorate(result.movies) };
    },

    async suggest({ mode, query }) {
      if (!query || query.trim().length < 2) return [];
      if (mode === 'people') return catalog.suggestPeople(query);
      if (mode === 'collection') return catalog.suggestCollections(query);
      if (mode === 'lists') return catalog.searchLists(query).map((l) => l.name).slice(0, 15);
      return catalog.suggestTitles(query);
    },

    filters() {
      const range = catalog.yearRange();
      const s = settings.load();
      return {
        genres: catalog.genres().map((g) => g.name),
        years: range,
        region: s.region,
        hasTmdb: Boolean(s.tmdbApiKey),
        hasPlex: Boolean(s.plexHost && s.plexToken),
      };
    },

    // ---- details ----
    async movieDetails({ tmdbId }) {
      let details;
      if (tmdb.configured) {
        try {
          details = await online.details(tmdbId);
        } catch (err) {
          details = online.offlineDetails(tmdbId);
          if (!details) throw err;
          details.warning = err.message;
        }
      } else {
        details = online.offlineDetails(tmdbId);
        if (!details) throw new Error('Details for this title need a TMDB API key. Add one in Settings.');
        details.warning = 'Showing offline data. Add a TMDB API key in Settings for trailers, streaming info, and more.';
      }
      const [decorated] = library.decorate([details]);
      return { ...details, inPlex: decorated.inPlex, inWatchlist: decorated.inWatchlist, similar: library.decorate(details.similar || []) };
    },

    // ---- plex ----
    async plexTest() {
      return plexServer().test();
    },

    async plexScan({ refresh = false } = {}) {
      const server = plexServer();
      if (refresh) {
        await server.scan();
        await new Promise((r) => setTimeout(r, 2000));
      }
      const count = saveLibrary(userDb, await server.allMovies());
      return { count };
    },

    plexStatus() {
      return libraryStatus(userDb);
    },

    // ---- catalog maintenance ----
    async updateCatalog(onProgress) {
      needsTmdb(services);
      if (updating) throw new Error('A catalog update is already running.');
      updating = { cancelled: false };
      try {
        return await updateCatalog({ tmdb, db: catalogDb, onProgress, shouldCancel: () => updating.cancelled });
      } finally {
        updating = null;
      }
    },

    cancelCatalogUpdate() {
      if (updating) updating.cancelled = true;
    },

    dataStats() {
      return { tmdb: tmdb.stats(), catalog: catalog.stats(), plex: libraryStatus(userDb) };
    },

    close() {
      catalogDb.close();
      userDb.close();
    },
  };
  return services;
}

module.exports = { createServices };
