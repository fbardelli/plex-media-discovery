const { contextBridge, ipcRenderer } = require('electron');

// Every main-process handler replies { ok, data } or { ok: false, error }.
async function call(channel, arg) {
  const res = await ipcRenderer.invoke(channel, arg);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

function listen(channel, callback) {
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('api', {
  settings: {
    get: () => call('settings:get'),
    save: (partial) => call('settings:save', partial),
  },
  meta: {
    filters: () => call('meta:filters'),
    providers: (region) => call('meta:providers', { region }),
    suggest: (mode, query) => call('suggest', { mode, query }),
    appInfo: () => call('app:info'),
  },
  browse: {
    titles: (arg) => call('browse:titles', arg),
    person: (arg) => call('browse:person', arg),
    feed: (arg) => call('browse:feed', arg),
    streaming: (arg) => call('browse:streaming', arg),
  },
  collections: {
    search: (arg) => call('collections:search', arg),
    movies: (arg) => call('collections:movies', arg),
  },
  lists: {
    search: (query) => call('lists:search', { query }),
    get: (arg) => call('lists:get', arg),
    remove: (id) => call('lists:delete', { id }),
    importCsv: (target) => call('lists:import-csv', { target }),
  },
  movie: {
    details: (tmdbId) => call('movie:details', { tmdbId }),
  },
  watchlist: {
    list: (sort) => call('watchlist:list', { sort }),
    ids: () => call('watchlist:ids'),
    add: (movie) => call('watchlist:add', movie),
    remove: (tmdbId) => call('watchlist:remove', { tmdbId }),
    syncPlex: () => call('watchlist:sync-plex'),
    export: (format) => call('watchlist:export', { format }),
  },
  plex: {
    test: () => call('plex:test'),
    scan: (refresh) => call('plex:scan', { refresh }),
    status: () => call('plex:status'),
  },
  data: {
    stats: () => call('data:stats'),
    clearCache: () => call('data:clear-cache'),
    updateCatalog: () => call('catalog:update'),
    cancelCatalogUpdate: () => call('catalog:cancel'),
  },
  openExternal: (url) => call('shell:open', { url }),
  on: {
    menuAction: (cb) => listen('menu:action', cb),
    importProgress: (cb) => listen('import:progress', cb),
    catalogProgress: (cb) => listen('catalog:progress', cb),
    plexScanned: (cb) => listen('plex:scanned', cb),
  },
});
