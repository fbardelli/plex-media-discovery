const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { openUserDb } = require('../src/main/db');
const { TmdbClient } = require('../src/main/tmdb');
const { PlexServer } = require('../src/main/plex');
const { PlexWatchlist } = require('../src/main/plex-tv');
const { Settings } = require('../src/main/settings');
const { monthWindows } = require('../src/main/catalog-update');

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-unit-'));
}

test('TmdbClient caches responses, counts calls and supports v4 tokens', async () => {
  const db = openUserDb(tmpDir());
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url: String(url), headers: opts.headers });
    return json({ ok: true });
  };
  let key = 'abc123';
  const tmdb = new TmdbClient({ userDb: db, getApiKey: () => key, fetchImpl });

  await tmdb.get('/search/movie', { query: 'heat' });
  await tmdb.get('/search/movie', { query: 'heat' });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api_key=abc123/);
  assert.equal(tmdb.stats().daily[0].calls, 1);

  key = 'eyJtoken';
  await tmdb.get('/movie/1');
  assert.equal(calls[1].headers.Authorization, 'Bearer eyJtoken');
  assert.ok(!calls[1].url.includes('api_key'));

  tmdb.clearCache();
  await tmdb.get('/search/movie', { query: 'heat' });
  assert.equal(calls.length, 3);
});

test('TmdbClient surfaces API error messages and a helpful missing-key error', async () => {
  const db = openUserDb(tmpDir());
  const tmdb = new TmdbClient({ userDb: db, getApiKey: () => 'k', fetchImpl: async () => json({ status_message: 'Invalid API key' }, 401) });
  await assert.rejects(tmdb.get('/movie/1'), /Invalid API key/);
  const none = new TmdbClient({ userDb: db, getApiKey: () => '' });
  await assert.rejects(none.get('/movie/1'), /API key is not configured/);
});

test('PlexServer reads tmdb guids from the library listing', async () => {
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.endsWith('/library/sections')) return json({ MediaContainer: { Directory: [{ key: '1', type: 'movie', title: 'Movies' }, { key: '2', type: 'show', title: 'TV' }] } });
    assert.match(u, /\/library\/sections\/1\/all\?includeGuids=1/);
    return json({ MediaContainer: { Metadata: [
      { title: 'Heat', year: 1995, Guid: [{ id: 'imdb://tt0113277' }, { id: 'tmdb://949' }] },
      { title: 'Old Film', year: 1950 },
    ] } });
  };
  const plex = new PlexServer({ host: '10.0.0.2', token: 't', fetchImpl });
  assert.deepEqual(await plex.allMovies(), [
    { title: 'Heat', year: 1995, tmdbId: 949 },
    { title: 'Old Film', year: 1950, tmdbId: null },
  ]);
  assert.throws(() => new PlexServer({ host: 'bad host/../', token: 't' }), /invalid/);
});

test('PlexWatchlist finds titles by name and year and derives rating keys', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push({ url: String(url), method: opts.method });
    if (String(url).includes('/library/search')) {
      return json({ MediaContainer: { SearchResults: [{ id: 'external', SearchResult: [
        { Metadata: { type: 'movie', title: 'Heat', year: 2020, ratingKey: 'wrong' } },
        { Metadata: { type: 'movie', title: 'Heat', year: 1995, guid: 'plex://movie/5d776abc' } },
      ] }] } });
    }
    return json({});
  };
  const wl = new PlexWatchlist({ token: 't', fetchImpl });
  const hit = await wl.find('Heat', 1995);
  assert.equal(hit.ratingKey, '5d776abc');
  await wl.add(hit.ratingKey);
  assert.equal(seen.at(-1).method, 'PUT');
  assert.match(seen.at(-1).url, /actions\/addToWatchlist\?ratingKey=5d776abc/);
  assert.equal(await wl.find('Missing Movie', 1999), null);
});

test('Settings encrypt secrets at rest and decrypt on load', () => {
  const dir = tmpDir();
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s.split('').reverse().join('')),
    decryptString: (b) => b.toString().split('').reverse().join(''),
  };
  const settings = new Settings(path.join(dir, 'settings.json'), cipher);
  settings.save({ tmdbApiKey: 'secret-key', plexHost: 'nas' });
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  assert.match(raw.tmdbApiKey, /^enc:/);
  assert.ok(!JSON.stringify(raw).includes('secret-key'));
  assert.equal(raw.plexHost, 'nas');
  assert.equal(settings.load().tmdbApiKey, 'secret-key');
});

test('monthWindows covers the range without overlap', () => {
  const w = monthWindows(new Date('2024-01-15T00:00:00Z'), new Date('2024-03-10T00:00:00Z'));
  assert.deepEqual(w, [['2024-01-01', '2024-01-31'], ['2024-02-01', '2024-02-29'], ['2024-03-01', '2024-03-10']]);
});
