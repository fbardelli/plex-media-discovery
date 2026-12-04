const BASE = 'https://api.themoviedb.org/3';
const IMG_BASE = 'https://image.tmdb.org/t/p';

const DAY = 24 * 60 * 60 * 1000;

function imageUrl(p, size = 'w342') {
  return p ? `${IMG_BASE}/${size}${p}` : null;
}

class TmdbError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * Minimal TMDB v3 client with an on-disk response cache and usage counters.
 * Accepts either a v3 API key or a v4 read access token.
 */
class TmdbClient {
  constructor({ userDb, getApiKey, fetchImpl = fetch }) {
    this.db = userDb;
    this.getApiKey = getApiKey;
    this.fetch = fetchImpl;
  }

  get configured() {
    return Boolean(this.getApiKey());
  }

  async get(path, params = {}, { ttl = DAY } = {}) {
    const key = this.getApiKey();
    if (!key) throw new TmdbError('TMDB API key is not configured. Add it in Settings.', 401);

    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const headers = { Accept: 'application/json' };
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    else url.searchParams.set('api_key', key);

    const cacheKey = url.pathname + '?' + [...url.searchParams].filter(([k]) => k !== 'api_key').sort().join('&');
    if (ttl > 0) {
      const hit = this.db.prepare('SELECT body, fetched_at FROM tmdb_cache WHERE key = ?').get(cacheKey);
      if (hit && Date.now() - hit.fetched_at < ttl) return JSON.parse(hit.body);
    }

    let res;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await this.fetch(url, { headers });
      this._count();
      if (res.status !== 429) break;
      const wait = Number(res.headers.get('retry-after')) || 1;
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
    if (!res.ok) {
      let message = `TMDB request failed (${res.status})`;
      try {
        const body = await res.json();
        if (body.status_message) message = body.status_message;
      } catch {
        // keep generic message
      }
      throw new TmdbError(message, res.status);
    }
    const text = await res.text();
    if (ttl > 0) {
      this.db
        .prepare('INSERT OR REPLACE INTO tmdb_cache (key, body, fetched_at) VALUES (?, ?, ?)')
        .run(cacheKey, text, Date.now());
    }
    return JSON.parse(text);
  }

  _count() {
    const day = new Date().toISOString().slice(0, 10);
    this.db
      .prepare('INSERT INTO api_stats (day, calls) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET calls = calls + 1')
      .run(day);
  }

  stats() {
    const daily = this.db.prepare('SELECT day, calls FROM api_stats ORDER BY day DESC LIMIT 30').all();
    const cache = this.db
      .prepare('SELECT COUNT(*) AS entries, COALESCE(SUM(LENGTH(body)), 0) AS bytes FROM tmdb_cache')
      .get();
    return { daily, cache };
  }

  clearCache() {
    this.db.exec('DELETE FROM tmdb_cache');
  }
}

module.exports = { TmdbClient, TmdbError, imageUrl, IMG_BASE };
