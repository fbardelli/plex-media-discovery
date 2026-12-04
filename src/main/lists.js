const path = require('path');
const { normalizeTitle, transaction } = require('./db');

/** RFC 4180-style CSV parser (quoted fields, escaped quotes, embedded newlines). */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        cell += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Parse a Letterboxd export (list, watchlist, watched, ratings...) or any CSV
 * with Name/Title and Year columns.
 */
function parseMovieCsv(text, filename = 'Imported list') {
  const rows = parseCsv(text);
  let name = path.basename(filename, path.extname(filename)).replace(/[-_]+/g, ' ').trim() || 'Imported list';
  let description = null;
  let headerIdx = -1;
  let cols = null;

  for (let i = 0; i < rows.length; i++) {
    const lower = rows[i].map((c) => c.trim().toLowerCase());
    const titleCol = lower.includes('name') ? lower.indexOf('name') : lower.indexOf('title');
    if (titleCol >= 0 && lower.includes('year')) {
      headerIdx = i;
      cols = { title: titleCol, year: lower.indexOf('year'), rank: lower.indexOf('position') };
      break;
    }
    // Letterboxd list exports begin with a metadata block (Date,Name,Tags,URL,Description).
    if (lower.includes('name') && lower.includes('description') && rows[i + 1]) {
      name = rows[i + 1][lower.indexOf('name')] || name;
      description = rows[i + 1][lower.indexOf('description')] || null;
    }
  }
  if (!cols) throw new Error('Could not find Name and Year columns in this CSV.');

  const items = [];
  for (const r of rows.slice(headerIdx + 1)) {
    const title = (r[cols.title] || '').trim();
    if (!title) continue;
    const year = parseInt(r[cols.year], 10);
    const rank = cols.rank >= 0 ? parseInt(r[cols.rank], 10) : NaN;
    items.push({ rank: Number.isFinite(rank) ? rank : items.length + 1, title, year: Number.isFinite(year) ? year : null });
  }
  return { name, description, items };
}

/** Imported-list storage and title resolution. */
class UserLists {
  constructor({ user, catalog, online }) {
    this.user = user;
    this.catalog = catalog;
    this.online = online;
  }

  async resolveItems(items, { onProgress } = {}) {
    const resolved = [];
    const online = this.online?.tmdb.configured ? this.online : null;
    let done = 0;
    const queue = [...items];
    const worker = async () => {
      while (queue.length) {
        const item = queue.shift();
        let hit = item.year ? this.catalog.findByTitleYear(item.title, item.year) : null;
        if (!hit && online) {
          try {
            hit = await online.resolve(item.title, item.year);
            if (hit) this.catalog.upsertMovie(hit);
          } catch {
            // leave unresolved
          }
        }
        resolved.push({ ...item, tmdbId: hit?.tmdbId ?? null, posterPath: hit?.posterPath ?? null });
        onProgress?.(++done, items.length);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return resolved.sort((a, b) => a.rank - b.rank);
  }

  async importCsv({ text, filename, target = 'list' }, { onProgress, watchlist } = {}) {
    const parsed = parseMovieCsv(text, filename);
    if (!parsed.items.length) throw new Error('No movies found in this CSV.');
    const items = await this.resolveItems(parsed.items.slice(0, 2000), { onProgress });
    const matched = items.filter((i) => i.tmdbId).length;

    if (target === 'watchlist') {
      for (const i of items.filter((i) => i.tmdbId)) {
        await watchlist.add({ tmdbId: i.tmdbId, title: i.title, year: i.year, posterPath: i.posterPath });
      }
      return { target, total: items.length, matched };
    }

    const slug = normalizeTitle(parsed.name).replace(/\s+/g, '-').slice(0, 40) || 'list';
    const id = `user-${slug}-${Date.now().toString(36)}`;
    transaction(this.user, () => {
      this.user
        .prepare('INSERT INTO user_lists (id, name, description, source) VALUES (?, ?, ?, ?)')
        .run(id, parsed.name, parsed.description, 'CSV import');
      const ins = this.user.prepare('INSERT INTO user_list_items (list_id, rank, title, year, tmdb_id) VALUES (?, ?, ?, ?, ?)');
      for (const i of items) ins.run(id, i.rank, i.title, i.year, i.tmdbId);
    });
    return { target, id, name: parsed.name, total: items.length, matched };
  }

  remove(id) {
    this.user.prepare('DELETE FROM user_lists WHERE id = ?').run(id);
  }
}

module.exports = { parseCsv, parseMovieCsv, UserLists };
