# Plex Media Discovery

A desktop app for discovering movies, keeping a watchlist, and seeing at a glance what is already in your [Plex](https://www.plex.tv) library. Built with Electron for macOS, Windows, and Linux.

## Features

- **Offline catalog:** Browse roughly 43,000 films with genres, credits, collections, and curated lists. No account or connection is needed for catalog data; poster images require a connection.
- **Search and discover:** Search titles, cast and crew, collections, and lists. Filter titles by year, genre, runtime, rating, Plex library, and watchlist. With TMDB, browse popular and upcoming films or explore streaming availability by country and provider.
- **Movie details:** See cast, crew, ratings, collections, and more. A TMDB API key adds trailers, similar movies, and where-to-watch information when available.
- **Plex library:** Scan your server to mark movies already in Plex and filter results by library status.
- **Watchlist:** Save movies locally, import or export CSV, export JSON, and optionally sync with your Plex account Watchlist.
- **Lists:** Explore bundled AFI, New York Times, and Sight and Sound lists, open public TMDB lists, or import a CSV such as a [Letterboxd export](https://letterboxd.com/data/export/).

## Screenshots

Browse and filter the offline catalog:

![Movie search results and filters](docs/screenshots/browse.png)

Explore movie details, cast, and crew:

![Movie details with cast and crew](docs/screenshots/movie-details.png)

## Getting started

Requires Node.js 22.13 or newer and npm.

```bash
npm install
npm start
```

Open **Settings** (⚙) and add:

| Setting | Why | Where to get it |
| --- | --- | --- |
| TMDB API key *(optional)* | Online search, trailers, streaming info, catalog updates | [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api) (v3 key or v4 read token) |
| Plex host, port, token *(optional)* | "In Plex" badges and Watchlist sync | Your server's address, and an [X-Plex-Token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/) |

Secrets are encrypted with your operating system's keychain (Electron `safeStorage`) when available. If encryption is unavailable, they are stored as plaintext in the local settings file. Plex server connections use HTTP unless **Use HTTPS** is enabled in Settings.

### Plex Watchlist sync

With a Plex token saved you can turn on *Mirror watchlist changes to my Plex account Watchlist* in Settings, or press **Sync with Plex** on the Watchlist tab for a one-time two-way sync. Titles are matched to Plex's catalog by title and year; anything that cannot be matched stays local and is reported.

### Keeping the catalog fresh

- **In the app:** Settings → *Update catalog from TMDB* adds notable releases since the last update.
- **For maintainers:** `TMDB_API_KEY=… npm run seed:refresh` updates `data/seed.db` the same way. Add `-- --purge-adult` to re-check every title against TMDB and drop anything it flags as adult.

## Data, privacy, and attribution

- Everything you create (watchlist, imported lists, settings, caches) is stored locally in the app's user-data folder. Keep that folder and its databases out of public repositories.
- Network requests go to `image.tmdb.org` for available posters and profiles, `api.themoviedb.org` when you configure TMDB, YouTube for trailer thumbnails, your own Plex server, and `discover.provider.plex.tv` when you use Watchlist sync. External links open in your browser.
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
