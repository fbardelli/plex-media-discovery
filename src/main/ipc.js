const { ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');

function registerIpc(services, getWindow) {
  const send = (channel, payload) => getWindow()?.webContents.send(channel, payload);

  // Handlers return { ok, data } / { ok: false, error } so the renderer sees clean messages.
  const handle = (channel, fn) =>
    ipcMain.handle(channel, async (_event, arg) => {
      try {
        return { ok: true, data: await fn(arg) };
      } catch (err) {
        console.error(`[ipc] ${channel}:`, err);
        return { ok: false, error: err.message || String(err) };
      }
    });

  handle('settings:get', () => services.settings.load());
  handle('settings:save', (partial) => services.settings.save(partial));

  handle('meta:filters', () => services.filters());
  handle('meta:providers', ({ region }) => services.providers(region));
  handle('suggest', (arg) => services.suggest(arg));

  handle('browse:titles', (arg) => services.browseTitles(arg));
  handle('browse:person', (arg) => services.browsePerson(arg));
  handle('browse:feed', (arg) => services.browseFeed(arg));
  handle('browse:streaming', (arg) => services.browseStreaming(arg));
  handle('collections:search', (arg) => services.searchCollections(arg));
  handle('collections:movies', (arg) => services.collectionMovies(arg));
  handle('lists:search', (arg) => services.searchLists(arg?.query || ''));
  handle('lists:get', (arg) => services.getList(arg));
  handle('lists:delete', ({ id }) => services.lists.remove(id));
  handle('movie:details', (arg) => services.movieDetails(arg));

  handle('watchlist:list', (arg) => services.watchlist.list(arg?.sort));
  handle('watchlist:ids', () => services.watchlist.ids());
  handle('watchlist:add', (movie) => services.watchlist.add(movie));
  handle('watchlist:remove', ({ tmdbId }) => services.watchlist.remove(tmdbId));
  handle('watchlist:sync-plex', () => services.watchlist.syncWithPlex());
  handle('watchlist:export', async ({ format = 'csv' }) => {
    const result = await dialog.showSaveDialog(getWindow(), {
      defaultPath: `watchlist.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    fs.writeFileSync(result.filePath, services.watchlist.export(format), 'utf8');
    return { path: result.filePath };
  });

  handle('lists:import-csv', async (arg) => {
    const target = arg?.target || 'list';
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Import movies from CSV (for example a Letterboxd export)',
      properties: ['openFile'],
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (result.canceled || !result.filePaths[0]) return { cancelled: true };
    const file = result.filePaths[0];
    const text = fs.readFileSync(file, 'utf8');
    return services.lists.importCsv(
      { text, filename: path.basename(file), target },
      { onProgress: (done, total) => send('import:progress', { done, total }), watchlist: services.watchlist }
    );
  });

  handle('plex:test', () => services.plexTest());
  handle('plex:scan', async (arg) => {
    const result = await services.plexScan(arg);
    send('plex:scanned', result);
    return result;
  });
  handle('plex:status', () => services.plexStatus());

  handle('data:stats', () => services.dataStats());
  handle('data:clear-cache', () => services.tmdb.clearCache());
  handle('catalog:update', () => services.updateCatalog((p) => send('catalog:progress', p)));
  handle('catalog:cancel', () => services.cancelCatalogUpdate());

  handle('shell:open', async ({ url }) => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw new Error('Only https links can be opened.');
    await shell.openExternal(parsed.href);
  });

  handle('app:info', () => ({ version: require('../../package.json').version }));
}

module.exports = { registerIpc };
