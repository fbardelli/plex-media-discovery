const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServices } = require('../src/main/services');
const { saveLibrary } = require('../src/main/plex');

const seedFile = path.join(__dirname, '..', 'data', 'seed.db');

function fixture(fetchImpl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pmd-test-'));
  const services = createServices({ dataDir: dir, seedFile, fetchImpl });
  return { services, dir, cleanup: () => { services.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('title search ranks exact matches first and paginates', (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  const page = services.catalog.search({ query: 'alien', perPage: 5 });
  assert.ok(page.total > 5);
  assert.equal(page.movies.length, 5);
  assert.equal(page.movies[0].title.toLowerCase(), 'alien');
});

test('filters combine: genre, year and runtime', (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  const { movies } = services.catalog.search({ filters: { genre: 'Horror', year: 1980, runtime: 'medium' }, perPage: 50 });
  assert.ok(movies.length > 0);
  for (const m of movies) {
    assert.equal(m.year, 1980);
    assert.ok(m.runtime >= 100 && m.runtime <= 120);
  }
});

test('watchlist add/remove is reflected in search flags and export', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  await services.watchlist.add({ tmdbId: 603, title: 'The Matrix', year: 1999, posterPath: '/p.jpg' });
  const flagged = await services.browseTitles({ query: 'the matrix', filters: { watchlist: 'in' } });
  assert.deepEqual(flagged.movies.map((m) => m.tmdbId), [603]);
  assert.match(services.watchlist.export('csv'), /603,The Matrix,1999/);
  assert.deepEqual(JSON.parse(services.watchlist.export('json')).map((r) => r.tmdb_id), [603]);
  await services.watchlist.remove(603);
  assert.equal(services.watchlist.ids().length, 0);
});

test('Plex library matching uses tmdb ids, falling back to title and year', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  saveLibrary(services.userDb, [
    { title: 'The Matrix', year: 1999, tmdbId: 603 },
    { title: 'Alien', year: 1979, tmdbId: null },
  ]);
  const inPlex = await services.browseTitles({ filters: { plex: 'in' }, perPage: 50 });
  assert.deepEqual(inPlex.movies.map((m) => m.title).sort(), ['Alien', 'The Matrix']);
  assert.ok(inPlex.movies.every((m) => m.inPlex));
  const notInPlex = await services.browseTitles({ query: 'alien', filters: { plex: 'not' } });
  assert.ok(notInPlex.movies.every((m) => m.title !== 'Alien' || m.year !== 1979));
});

test('bundled lists resolve to catalog movies in rank order', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  const lists = services.catalog.searchLists('AFI');
  assert.ok(lists.length >= 5);
  const result = await services.getList({ id: lists[0].id });
  assert.ok(result.movies.length > 0);
  assert.ok(result.movies[0].rank <= result.movies[1].rank);
});

test('list entries without IDs match catalog titles and years', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  services.userDb.prepare('INSERT INTO user_lists (id, name, source) VALUES (?, ?, ?)').run('user-test', 'Test', 'CSV import');
  const insert = services.userDb.prepare('INSERT INTO user_list_items (list_id, rank, title, year, tmdb_id) VALUES (?, ?, ?, ?, ?)');
  insert.run('user-test', 1, "Singin' in the Rain", 1952, null);
  insert.run('user-test', 2, 'No Country for Old Men', 2007, null);
  insert.run('user-test', 3, 'No Country for Old Men', 2008, null);
  const { movies } = await services.getList({ id: 'user-test' });
  assert.deepEqual(movies.map((movie) => movie.tmdbId), [872, 6977, null]);
  assert.deepEqual(movies.map((movie) => movie.rank), [1, 2, 3]);
  assert.ok(movies[0].posterUrl);
});

test('filmography lists each movie once, merging roles', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  const result = await services.browsePerson({ name: 'Clint Eastwood', perPage: 500 });
  const ids = result.movies.map((m) => m.tmdbId);
  assert.ok(ids.length > 10);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(result.movies.some((m) => m.roles.includes('director') && m.roles.includes('cast')));
  const directing = await services.browsePerson({ name: 'Clint Eastwood', role: 'director', perPage: 500 });
  assert.ok(directing.total < result.total);
});

test('offline details work without a TMDB key', async (t) => {
  const { services, cleanup } = fixture();
  t.after(cleanup);
  const d = await services.movieDetails({ tmdbId: 603 });
  assert.equal(d.title, 'The Matrix');
  assert.equal(d.source, 'offline');
  assert.ok(d.cast.length > 0);
  assert.match(d.warning, /TMDB API key/);
});

test('the seed contains only TMDB metadata, with no release-name or download columns', () => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(seedFile, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  for (const t of tables) {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    assert.ok(!cols.some((c) => /hash|resolution|downloaded|release_group|language/i.test(c)), `${t} has a disallowed column`);
  }
  const bad = db.prepare(`SELECT COUNT(*) AS n FROM movies WHERE title LIKE '%1080p%' OR title LIKE '%BluRay%' OR title LIKE '%x264%' OR title LIKE '%x265%'`).get();
  assert.equal(bad.n, 0);
  db.close();
});
