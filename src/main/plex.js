const { normalizeTitle, transaction } = require('./db');

const CLIENT_ID = 'plex-media-discovery';

function validHost(host) {
  return /^[a-zA-Z0-9.\-:\[\]]+$/.test(host || '');
}

/** Client for a local Plex Media Server (library listing and scans). */
class PlexServer {
  constructor({ host, port = '32400', token, https = false, fetchImpl = fetch }) {
    if (!host || !token) throw new Error('Plex host and token are required.');
    if (!validHost(host)) throw new Error('Plex host contains invalid characters.');
    this.base = `${https ? 'https' : 'http'}://${host}:${port}`;
    this.token = token;
    this.fetch = fetchImpl;
  }

  async request(path, { method = 'GET', timeout = 20000 } = {}) {
    const res = await this.fetch(this.base + path, {
      method,
      headers: {
        Accept: 'application/json',
        'X-Plex-Token': this.token,
        'X-Plex-Client-Identifier': CLIENT_ID,
        'X-Plex-Product': 'Plex Media Discovery',
      },
      signal: AbortSignal.timeout(timeout),
    });
    if (res.status === 401) throw new Error('Plex rejected the token (401).');
    if (!res.ok) throw new Error(`Plex request failed (${res.status}).`);
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }

  async test() {
    const data = await this.request('/identity');
    const sections = await this.movieSections();
    return { serverId: data.MediaContainer?.machineIdentifier, movieLibraries: sections.map((s) => s.title) };
  }

  async movieSections() {
    const data = await this.request('/library/sections');
    return (data.MediaContainer?.Directory || []).filter((d) => d.type === 'movie');
  }

  async allMovies() {
    const movies = [];
    for (const section of await this.movieSections()) {
      const data = await this.request(`/library/sections/${encodeURIComponent(section.key)}/all?includeGuids=1`, { timeout: 120000 });
      for (const m of data.MediaContainer?.Metadata || []) {
        const tmdb = (m.Guid || []).find((g) => g.id?.startsWith('tmdb://'));
        movies.push({
          title: m.title,
          year: m.year ?? null,
          tmdbId: tmdb ? Number(tmdb.id.slice('tmdb://'.length)) : null,
        });
      }
    }
    return movies;
  }

  async scan() {
    for (const section of await this.movieSections()) {
      await this.request(`/library/sections/${encodeURIComponent(section.key)}/refresh`);
    }
  }
}

/** Replace the cached copy of the Plex library. */
function saveLibrary(userDb, movies) {
  transaction(userDb, () => {
    userDb.exec('DELETE FROM plex_movies');
    const ins = userDb.prepare('INSERT INTO plex_movies (tmdb_id, title_normalized, year, title) VALUES (?, ?, ?, ?)');
    for (const m of movies) ins.run(m.tmdbId, normalizeTitle(m.title), m.year, m.title);
    userDb
      .prepare(`INSERT OR REPLACE INTO kv (key, value) VALUES ('plex_scanned_at', ?)`)
      .run(new Date().toISOString());
  });
  return movies.length;
}

function libraryStatus(userDb) {
  const count = userDb.prepare('SELECT COUNT(*) AS n FROM plex_movies').get().n;
  const row = userDb.prepare(`SELECT value FROM kv WHERE key = 'plex_scanned_at'`).get();
  return { count, scannedAt: row ? row.value : null };
}

module.exports = { PlexServer, saveLibrary, libraryStatus };
