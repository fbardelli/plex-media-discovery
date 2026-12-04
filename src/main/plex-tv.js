const { normalizeTitle } = require('./db');

const DISCOVER = 'https://discover.provider.plex.tv';

/**
 * Client for the Plex account Watchlist (plex.tv discover service).
 * Endpoints follow the publicly documented behavior used by python-plexapi.
 */
class PlexWatchlist {
  constructor({ token, fetchImpl = fetch }) {
    if (!token) throw new Error('A Plex token is required for Watchlist sync.');
    this.token = token;
    this.fetch = fetchImpl;
  }

  async request(path, { method = 'GET' } = {}) {
    const res = await this.fetch(DISCOVER + path, {
      method,
      headers: {
        Accept: 'application/json',
        'X-Plex-Token': this.token,
        'X-Plex-Client-Identifier': 'plex-media-discovery',
        'X-Plex-Product': 'Plex Media Discovery',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 401) throw new Error('Plex rejected the token (401).');
    if (!res.ok) throw new Error(`Plex Watchlist request failed (${res.status}).`);
    const text = await res.text();
    return text ? JSON.parse(text) : {};
  }

  async list() {
    const out = [];
    const size = 100;
    for (let start = 0; start < 2000; start += size) {
      const data = await this.request(
        `/library/sections/watchlist/all?includeCollections=1&includeExternalMedia=1&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${size}`
      );
      const items = data.MediaContainer?.Metadata || [];
      for (const m of items) {
        if (m.type === 'movie') out.push({ title: m.title, year: m.year ?? null, ratingKey: ratingKeyOf(m) });
      }
      if (items.length < size) break;
    }
    return out;
  }

  /** Find the Plex catalog entry for a movie (title and year must match). */
  async find(title, year) {
    const q = new URLSearchParams({
      query: title, limit: '15', searchTypes: 'movies', searchProviders: 'discover', includeMetadata: '1',
    });
    const data = await this.request(`/library/search?${q}`);
    const results = (data.MediaContainer?.SearchResults || []).find((s) => s.id === 'external')?.SearchResult || [];
    const wanted = normalizeTitle(title);
    const hit = results
      .map((r) => r.Metadata)
      .find((m) => m && m.type === 'movie' && normalizeTitle(m.title) === wanted && (!year || !m.year || m.year === year));
    return hit ? { title: hit.title, year: hit.year ?? null, ratingKey: ratingKeyOf(hit) } : null;
  }

  add(ratingKey) {
    return this.request(`/actions/addToWatchlist?ratingKey=${encodeURIComponent(ratingKey)}`, { method: 'PUT' });
  }

  remove(ratingKey) {
    return this.request(`/actions/removeFromWatchlist?ratingKey=${encodeURIComponent(ratingKey)}`, { method: 'PUT' });
  }
}

function ratingKeyOf(metadata) {
  return metadata.ratingKey || String(metadata.guid || '').split('/').pop();
}

module.exports = { PlexWatchlist };
