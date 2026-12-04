/* App shell: tabs, watchlist view, settings, and startup. */

const tabs = { browse: document.getElementById('browseView'), watchlist: document.getElementById('watchlistView') };

function setTab(name) {
  for (const [key, node] of Object.entries(tabs)) {
    node.hidden = key !== name;
    document.querySelector(`[data-tab="${key}"]`).classList.toggle('active', key === name);
  }
  if (name === 'watchlist') watchlistView.refresh();
}

function updateWatchCount() {
  document.getElementById('watchCount').textContent = watchState.ids.size;
}

/** Electron has no window.prompt, so use a small modal. */
function promptDialog(title, label) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', class: 'wide' });
    const overlay = h('div', { class: 'modal active' });
    const done = (value) => {
      overlay.remove();
      resolve(value);
    };
    overlay.append(
      h('div', { class: 'dialog' },
        h('h3', {}, title),
        h('label', {}, label, input),
        h('div', { class: 'dialog-actions' },
          h('button', { onclick: () => done(null) }, 'Cancel'),
          h('button', { class: 'primary', onclick: () => done(input.value.trim()) }, 'Open')))
    );
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') done(input.value.trim());
      if (e.key === 'Escape') done(null);
    });
    document.body.append(overlay);
    input.focus();
  });
}

const watchlistView = (() => {
  const box = document.getElementById('watchlistBody');
  let sort = 'added';

  async function refresh(silent = false) {
    const movies = await safe(window.api.watchlist.list(sort));
    if (!movies) return;
    watchState.ids = new Set(movies.map((m) => m.tmdbId));
    updateWatchCount();
    if (silent && tabs.watchlist.hidden) return;

    clear(box).append(
      h('div', { class: 'heading' },
        h('h2', {}, `Watchlist (${movies.length})`),
        h('label', { class: 'filter' }, 'Sort',
          h('select', { onchange: (e) => { sort = e.target.value; refresh(); } },
            [['added', 'Recently added'], ['title', 'Title'], ['year', 'Year']].map(([v, t]) => h('option', { value: v, selected: v === sort }, t)))),
        h('button', { onclick: () => exportList('csv') }, 'Export CSV'),
        h('button', { onclick: () => exportList('json') }, 'Export JSON'),
        h('button', { onclick: () => browse.importCsv('watchlist') }, 'Import CSV…'),
        h('button', { onclick: syncPlex }, 'Sync with Plex')
      ),
      h('div', { id: 'watchGrid' })
    );
    renderGrid(document.getElementById('watchGrid'), movies, {
      onOpen: (m) => movieModal.open(m.tmdbId),
      emptyText: 'Nothing here yet. Click the ☆ on any movie to add it.',
    });
  }

  async function exportList(format) {
    const result = await safe(window.api.watchlist.export(format));
    if (result && !result.cancelled) toast(`Saved to ${result.path}`, 'success');
  }

  async function syncPlex() {
    toast('Syncing with your Plex Watchlist…');
    const r = await safe(window.api.watchlist.syncPlex());
    if (!r) return;
    toast(`Plex sync done: ${r.pulled} added here, ${r.pushed} sent to Plex${r.unmatched.length ? `, ${r.unmatched.length} unmatched` : ''}.`, r.unmatched.length ? 'warn' : 'success', 7000);
    refresh();
  }

  return { refresh, syncPlex };
})();

const settingsView = (() => {
  const root = document.getElementById('settingsModal');
  const body = document.getElementById('settingsBody');
  let progressOff = null;

  const field = (label, input, hint) =>
    h('label', { class: 'field' }, h('span', {}, label), input, hint && h('small', { class: 'muted' }, hint));

  const secret = (id, value, placeholder) => {
    const input = h('input', { type: 'password', id, value, placeholder, autocomplete: 'off', spellcheck: false });
    const toggle = h('button', { type: 'button', onclick: () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      toggle.textContent = input.type === 'password' ? 'Show' : 'Hide';
    } }, 'Show');
    return h('div', { class: 'secret' }, input, toggle);
  };

  async function open() {
    const [s, stats, plex] = await Promise.all([window.api.settings.get(), window.api.data.stats(), window.api.plex.status()]);
    const v = (id) => document.getElementById(id);

    clear(body).append(
      h('h2', {}, 'Settings'),
      h('fieldset', {},
        h('legend', {}, 'TMDB'),
        field('API key or read access token', secret('s_tmdb', s.tmdbApiKey, 'Paste your TMDB key'),
          'Used for search, details, trailers and streaming info. Free at themoviedb.org/settings/api.'),
        h('button', { type: 'button', class: 'link', onclick: () => openExternal('https://www.themoviedb.org/settings/api') }, 'Get a free key'),
        field('Streaming country',
          h('select', { id: 's_region' }, Object.entries(REGIONS).map(([c, n]) => h('option', { value: c, selected: c === s.region }, n))))
      ),
      h('fieldset', {},
        h('legend', {}, 'Plex'),
        field('Server host', h('input', { id: 's_plexHost', type: 'text', value: s.plexHost, placeholder: '192.168.1.10' })),
        field('Port', h('input', { id: 's_plexPort', type: 'text', value: s.plexPort })),
        h('label', { class: 'check' }, h('input', { id: 's_plexHttps', type: 'checkbox', checked: s.plexUseHttps }), 'Use HTTPS'),
        field('Token', secret('s_plexToken', s.plexToken, 'X-Plex-Token'),
          'Stored encrypted with your OS keychain when available.'),
        h('label', { class: 'check' }, h('input', { id: 's_plexSync', type: 'checkbox', checked: s.plexWatchlistSync }),
          'Mirror watchlist changes to my Plex account Watchlist'),
        h('div', { class: 'row' },
          h('button', { onclick: testPlex }, 'Test connection'),
          h('button', { onclick: scanPlex }, 'Scan library'),
          h('button', { onclick: () => watchlistView.syncPlex() }, 'Sync Plex Watchlist')),
        h('p', { class: 'muted small', id: 'plexStatus' },
          plex.count ? `${plex.count} movies cached from Plex (scanned ${new Date(plex.scannedAt).toLocaleString()}).` : 'Library not scanned yet.')
      ),
      h('fieldset', {},
        h('legend', {}, 'Data'),
        h('p', { class: 'muted small', id: 'catalogStats' }, catalogText(stats)),
        h('div', { class: 'row' },
          h('button', { id: 'updateBtn', onclick: updateCatalog }, 'Update catalog from TMDB'),
          h('button', { id: 'cancelBtn', hidden: true, onclick: () => window.api.data.cancelCatalogUpdate() }, 'Cancel'),
          h('button', { onclick: clearCache }, 'Clear TMDB cache')),
        h('p', { class: 'muted small', id: 'updateStatus' }, '')
      ),
      h('div', { class: 'dialog-actions' },
        h('button', { onclick: close }, 'Close'),
        h('button', { class: 'primary', onclick: save }, 'Save'))
    );
    v('s_tmdb').focus();
    root.classList.add('active');
  }

  function catalogText(stats) {
    const c = stats.catalog;
    const calls = stats.tmdb.daily[0];
    return `Catalog: ${c.movies.toLocaleString()} movies, ${c.people.toLocaleString()} people, ${c.collections.toLocaleString()} collections` +
      `${c.lastUpdated ? ` · last updated ${c.lastUpdated}` : ''}. TMDB cache: ${stats.tmdb.cache.entries} entries` +
      `${calls ? ` · ${calls.calls} API calls on ${calls.day}` : ''}.`;
  }

  function collect() {
    const v = (id) => document.getElementById(id);
    return {
      tmdbApiKey: v('s_tmdb').value.trim(),
      region: v('s_region').value,
      plexHost: v('s_plexHost').value.trim(),
      plexPort: v('s_plexPort').value.trim() || '32400',
      plexUseHttps: v('s_plexHttps').checked,
      plexToken: v('s_plexToken').value.trim(),
      plexWatchlistSync: v('s_plexSync').checked,
    };
  }

  async function save() {
    const saved = await safe(window.api.settings.save(collect()));
    if (!saved) return;
    browse.refreshMeta(await window.api.meta.filters());
    toast('Settings saved.', 'success');
    updateBanner(saved);
    close();
  }

  async function testPlex() {
    await window.api.settings.save(collect());
    const r = await safe(window.api.plex.test());
    if (r) toast(`Connected. Movie libraries: ${r.movieLibraries.join(', ') || 'none found'}.`, 'success');
  }

  async function scanPlex() {
    await window.api.settings.save(collect());
    toast('Scanning Plex library…');
    const r = await safe(window.api.plex.scan(false));
    if (r) {
      toast(`Found ${r.count} movies in Plex.`, 'success');
      const status = document.getElementById('plexStatus');
      if (status) status.textContent = `${r.count} movies cached from Plex.`;
      browse.run(1);
    }
  }

  async function clearCache() {
    await safe(window.api.data.clearCache());
    toast('TMDB cache cleared.', 'success');
  }

  async function updateCatalog() {
    await window.api.settings.save(collect());
    const status = document.getElementById('updateStatus');
    const update = document.getElementById('updateBtn');
    const cancel = document.getElementById('cancelBtn');
    update.disabled = true;
    cancel.hidden = false;
    progressOff = window.api.on.catalogProgress((p) => {
      status.textContent = `Fetching ${p.window} (${p.step}/${p.steps}) · ${p.added} movies added so far…`;
    });
    const r = await safe(window.api.data.updateCatalog());
    progressOff?.();
    update.disabled = false;
    cancel.hidden = true;
    if (r) {
      status.textContent = `Done: ${r.added} new movies added (since ${r.from}).`;
      browse.refreshMeta(await window.api.meta.filters());
    } else {
      status.textContent = '';
    }
  }

  function close() {
    root.classList.remove('active');
  }

  root.addEventListener('click', (e) => e.target === root && close());
  return { open, close };
})();

function updateBanner(settings) {
  document.getElementById('banner').hidden = Boolean(settings.tmdbApiKey);
}

async function startup() {
  const settings = await window.api.settings.get();
  watchState.onChange = updateWatchCount;
  watchState.ids = new Set((await safe(window.api.watchlist.ids())) || []);
  updateWatchCount();
  updateBanner(settings);

  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  document.getElementById('settingsBtn').addEventListener('click', () => settingsView.open());
  document.getElementById('bannerSettings').addEventListener('click', () => settingsView.open());

  window.api.on.menuAction((action) => {
    const actions = {
      settings: () => settingsView.open(),
      'import-csv': () => browse.importCsv('list'),
      'export-watchlist': () => { setTab('watchlist'); },
      'plex-scan': async () => {
        const r = await safe(window.api.plex.scan(true));
        if (r) { toast(`Found ${r.count} movies in Plex.`, 'success'); browse.run(1); }
      },
      'plex-sync': () => watchlistView.syncPlex(),
      'catalog-update': () => settingsView.open(),
    };
    actions[action]?.();
  });

  await browse.init(settings);
}

startup().catch((err) => toast(`Startup failed: ${err.message}`, 'error', 10000));
