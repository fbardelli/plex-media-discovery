const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCsv, parseMovieCsv } = require('../src/main/lists');

test('parseCsv handles quotes, escaped quotes and embedded newlines', () => {
  const rows = parseCsv('a,b\n"x, y","say ""hi"""\n"multi\nline",z\n');
  assert.deepEqual(rows, [['a', 'b'], ['x, y', 'say "hi"'], ['multi\nline', 'z']]);
});

test('parses a Letterboxd list export with a metadata block', () => {
  const csv = [
    'Letterboxd list export v7',
    'Date,Name,Tags,URL,Description',
    '2024-01-01,My Favourites,,https://boxd.it/abc,"Best, of"',
    '',
    'Position,Name,Year,URL,Description',
    '1,Alien,1979,https://boxd.it/1,',
    '2,"Amélie",2001,https://boxd.it/2,',
  ].join('\n');
  const parsed = parseMovieCsv(csv, 'favourites.csv');
  assert.equal(parsed.name, 'My Favourites');
  assert.equal(parsed.description, 'Best, of');
  assert.deepEqual(parsed.items, [
    { rank: 1, title: 'Alien', year: 1979 },
    { rank: 2, title: 'Amélie', year: 2001 },
  ]);
});

test('parses a Letterboxd watchlist export and names it after the file', () => {
  const csv = 'Date,Name,Year,Letterboxd URI\n2024-02-02,Heat,1995,https://boxd.it/h\n';
  const parsed = parseMovieCsv(csv, 'watchlist.csv');
  assert.equal(parsed.name, 'watchlist');
  assert.deepEqual(parsed.items, [{ rank: 1, title: 'Heat', year: 1995 }]);
});

test('accepts generic Title/Year CSVs and rejects files without them', () => {
  assert.equal(parseMovieCsv('Title,Year\nHeat,1995\n').items.length, 1);
  assert.throws(() => parseMovieCsv('foo,bar\n1,2\n'), /Name and Year/);
});
