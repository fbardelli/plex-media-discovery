const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServices } = require('../src/main/services');
const { updateCatalog } = require('../src/main/catalog-update');

const seedFile = path.join(__dirname, '..', 'data', 'seed.db');
const json = (body) => new Response(JSON.stringify(body), { status: 200 });

const MOVIE = {
  id: 999001, title: 'Test Film', release_date: '2025-03-04', runtime: 101, vote_average: 7.26, adult: false,
  overview: 'A test.', tagline: 'Tag', poster_path: '/p.jpg', backdrop_path: '/b.jpg',
  genres: [{ id: 18, name: 'Drama' }], budget: 5, revenue: 10,
  belongs_to_collection: { id: 777001, name: 'Test Collection', poster_path: '/c.jpg', backdrop_path: null },
  credits: {
    cast: [{ name: 'Ann Actor', character: 'Lead', profile_path: '/a.jpg' }],
    crew: [{ name: 'Dee Director', job: 'Director', department: 'Directing' }],
  },
  videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'abc', name: 'Official' }, { site: 'Vimeo', type: 'Trailer', key: 'x' }] },
  recommendations: { results: [{ id: 5, title: 'Other', release_date: '2020-01-01', poster_path: '/other.jpg' }, { id: 7, title: 'No Poster', release_date: '2021-01-01' }, { id: 6, title: 'Hidden', adult: true }] },
  similar: { results: [{ id: 8, title: 'Fallback', release_date: '2019-01-01' }, { id: 9, title: 'Hidden fallback', adult: true }] },
  'watch/providers': { results: { US: { flatrate: [{ provider_name: 'StreamCo', logo_path: '/s.jpg' }] } } },
  external_ids: { imdb_id: 'tt1' },
};

function fakeTmdb() {
  const requests = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    requests.push(u.pathname + u.search);
    if (u.pathname === '/3/movie/999001') return json(MOVIE);
    if (u.pathname === '/3/movie/999002') return json({ ...MOVIE, id: 999002, recommendations: { results: [{ id: 6, adult: true }] } });
    if (u.pathname === '/3/movie/999666') return json({ ...MOVIE, id: 999666, adult: true });
    if (u.pathname === '/3/search/movie') return json({ results: [{ id: 999001, title: 'Test Film', release_date: '2025-03-04' }, { id: 1, title: 'Bad', adult: true }], total_results: 2, total_pages: 1 });
    if (u.pathname === '/3/discover/movie') return json({ results: [{ id: 999001 }], total_pages: 1, total_results: 1 });
    if (u.pathname === '/3/genre/movie/list') return json({ genres: [{ id: 18, name: 'Drama' }] });
    throw new Error('Unexpected request ' + u.pathname);
  };
  return { fetchImpl, requests };
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-online-'));
  const { fetchImpl, requests } = fakeTmdb();
  const services = createServices({ dataDir: dir, seedFile, fetchImpl });
  services.settings.save({ tmdbApiKey: 'key' });
  return { services, requests, cleanup: () => { services.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('online details map TMDB data and remember the movie in the catalog', async (t) => {
  const { services, requests, cleanup } = fixture();
  t.after(cleanup);
  const d = await services.movieDetails({ tmdbId: 999001 });
  assert.equal(d.source, 'tmdb');
  assert.equal(d.year, 2025);
  assert.equal(d.rating, 7.3);
  assert.deepEqual(d.directors, ['Dee Director']);
  assert.equal(d.cast[0].profileUrl, 'https://image.tmdb.org/t/p/w185/a.jpg');
  assert.deepEqual(d.trailers, [{ key: 'abc', name: 'Official' }]);
  assert.deepEqual(d.similar.map((m) => m.title), ['Other', 'No Poster']);
  assert.equal(d.similar[0].posterUrl, 'https://image.tmdb.org/t/p/w342/other.jpg');
  assert.equal(d.similar[1].posterUrl, null);
  assert.match(requests[0], /recommendations/);
  assert.equal(d.streaming.stream[0].name, 'StreamCo');
  assert.equal(d.backdropUrl, 'https://image.tmdb.org/t/p/w1280/b.jpg');

  assert.equal(services.catalog.get(999001).title, 'Test Film');
  assert.ok(services.catalog.search({ query: 'test film' }).movies.some((m) => m.tmdbId === 999001));
  assert.equal(services.catalog.collectionMovies(777001).movies.length, 1);
});

test('online details fall back to non-adult similar movies when recommendations are unavailable', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  const d = await services.movieDetails({ tmdbId: 999002 });
  assert.deepEqual(d.similar.map((movie) => movie.title), ['Fallback']);
});

test('adult-flagged titles are refused', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  await assert.rejects(services.online.details(999666), /not available/);
});

test('online title search drops adult results and decorates with watchlist state', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  await services.watchlist.add({ tmdbId: 999001, title: 'Test Film', year: 2025 });
  const r = await services.browseTitles({ query: 'test', source: 'online' });
  assert.deepEqual(r.movies.map((m) => [m.tmdbId, m.inWatchlist]), [[999001, true]]);
});

test('online browsing without a key explains what to do', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-nokey-'));
  const services = createServices({ dataDir: dir, seedFile });
  await assert.rejects(services.browseTitles({ query: 'x', source: 'online' }), /TMDB API key/);
  services.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('catalog update adds new releases once and records the sync date', async (t) => {
  const { services, requests, cleanup } = fixture();
  t.after(cleanup);
  const now = new Date('2024-02-10T00:00:00Z');
  const first = await updateCatalog({ tmdb: services.tmdb, db: services.catalogDb, now });
  assert.equal(first.added, 1);
  assert.equal(services.catalog.get(999001).title, 'Test Film');
  const people = services.catalogDb.prepare(`SELECT COUNT(*) AS n FROM people WHERE name = 'Ann Actor'`).get().n;
  assert.equal(people, 1);
  assert.equal(services.catalog.stats().lastUpdated, '2024-02-10');

  const before = requests.length;
  const second = await updateCatalog({ tmdb: services.tmdb, db: services.catalogDb, now });
  assert.equal(second.added, 0);
  assert.ok(requests.length - before <= 4);
});
