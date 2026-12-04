# Plex Media Discovery

A desktop app (Electron) for discovering movies, keeping a watchlist, and seeing at a glance what is already in your [Plex](https://www.plex.tv) library.

- **Browse offline.** A bundled catalog of ~43,000 notable films (early cinema through 2023) with genres, cast and crew, collections, and curated lists. No account or network needed.
- **Go online with TMDB.** Add a free [TMDB](https://www.themoviedb.org/settings/api) API key for newer releases, trailers, similar movies, and where-to-watch info.
- **Know what you already own.** Scan your Plex server and every grid, filter, and detail view shows an **In Plex** badge. Filter to *In Plex* or *Not in Plex*.
- **Watchlist.** Click the ☆ on any movie to add it to your local watchlist. Export it as CSV or JSON, and optionally sync it with your Plex account Watchlist.
- **Lists.** Browse bundled rankings (AFI, NYT, Sight and Sound), open a public TMDB list, or import a CSV such as a [Letterboxd export](https://letterboxd.com/data/export/).
- **Search every way.** Title, cast/crew filmography, collections, lists, trending/popular feeds, and streaming-service discovery by country.

## Getting started

Requires Node.js 22 or newer.

```bash
npm install
npm start
```

Open **Settings** (⚙) and add:

| Setting | Why | Where to get it |
| --- | --- | --- |
| TMDB API key *(optional)* | Online search, trailers, streaming info, catalog updates | [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api) (v3 key or v4 read token) |
| Plex host, port, token *(optional)* | "In Plex" badges and Watchlist sync | Your server's address, and an [X-Plex-Token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/) |

Secrets are encrypted with your operating system's keychain (Electron `safeStorage`) when it is available.

### Plex Watchlist sync

With a Plex token saved you can turn on *Mirror watchlist changes to my Plex account Watchlist* in Settings, or press **Sync with Plex** on the Watchlist tab for a one-time two-way sync. Titles are matched to Plex's catalog by title and year; anything that cannot be matched stays local and is reported.

### Keeping the catalog fresh

- **In the app:** Settings → *Update catalog from TMDB* adds notable releases since the last update.
- **For maintainers:** `TMDB_API_KEY=… npm run seed:refresh` updates `data/seed.db` the same way. Add `-- --purge-adult` to re-check every title against TMDB and drop anything it flags as adult.

## Data, privacy, and attribution

- Everything you create (watchlist, imported lists, settings, caches) is stored locally in the app's user-data folder.
- Network requests go only to: `api.themoviedb.org` and `image.tmdb.org` (when you configure TMDB), YouTube thumbnails (trailer previews, opened in your browser on click), your own Plex server, and `discover.provider.plex.tv` (only if you use Watchlist sync).
- The bundled catalog contains only TMDB-derived metadata (titles, years, ratings, genres, credits, collections) and a few widely published rankings. It contains no file, download, or release information.
- This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability data is provided by JustWatch via TMDB.
- Not affiliated with or endorsed by Plex Inc.

## Development

```bash
npm test             # unit and integration tests (Node's built-in runner)
npm run dist:mac     # or dist:win / dist:linux — builds installers with electron-builder
```

Layout:

```
src/main/        Electron main process (no UI code)
  services.js      wires everything together; Electron-free so it is easy to test
  catalog.js       offline catalog queries        online.js    TMDB-backed search/details
  plex.js          Plex server client             plex-tv.js   Plex account Watchlist client
  watchlist.js     local watchlist + Plex sync    lists.js     CSV import
src/preload.js   the only bridge exposed to the renderer (window.api)
src/renderer/    plain HTML/CSS/JS UI — no bundler, no framework
data/seed.db     bundled offline catalog (SQLite)
scripts/         maintainer tooling
```

The app uses Node's built-in `node:sqlite`, so there are no native modules to rebuild.

## License

[MIT](LICENSE)
