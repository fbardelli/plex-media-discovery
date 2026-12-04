/* Browse view: search modes, filters, results, and back-navigation. */

const MODES = [
  { id: 'title', label: 'Title', placeholder: 'Search by title…' },
  { id: 'people', label: 'Cast / Crew', placeholder: 'Search by person (e.g. Greta Gerwig)…' },
  { id: 'collection', label: 'Collection', placeholder: 'Search collections (e.g. Star Wars)…' },
  { id: 'lists', label: 'Lists', placeholder: 'Filter lists…' },
  { id: 'discover', label: 'Discover', placeholder: '' },
  { id: 'streaming', label: 'Streaming', placeholder: '' },
];

const FEED_LABELS = {
  trending: 'Trending this week',
  popular: 'Popular',
  top_rated: 'Top rated',
  now_playing: 'Now playing',
  upcoming: 'Upcoming',
};

const REGIONS = {
  US: 'United States', CA: 'Canada', GB: 'United Kingdom', AU: 'Australia', IE: 'Ireland', DE: 'Germany',
  FR: 'France', ES: 'Spain', IT: 'Italy', NL: 'Netherlands', SE: 'Sweden', BR: 'Brazil', MX: 'Mexico', JP: 'Japan', IN: 'India',
};

const browse = (() => {
  const els = {
    mode: document.getElementById('modeSelect'),
    input: document.getElementById('searchInput'),
    suggestions: document.getElementById('suggestions'),
    searchBtn: document.getElementById('searchBtn'),
    filters: document.getElementById('filterBar'),
    context: document.getElementById('context'),
    results: document.getElementById('results'),
    pager: document.getElementById('pagerBox'),
  };

  const state = {
    mode: 'title',
    source: 'offline',
    filters: { year: '', genre: '', runtime: '', minRating: '', plex: '', watchlist: '' },
    sort: '',
    role: '',
    feed: 'trending',
    region: 'US',
    provider: '',
    streamGenre: '',
    meta: { genres: [], years: { min: 1914, max: new Date().getFullYear() }, hasTmdb: false },
    providers: [],
  };

  let stack = []; // earlier views, for the Back button
  let current = null; // { render(page), label }
  let requestId = 0;

  const select = (label, key, options, target = state.filters, { onChange } = {}) =>
    h('label', { class: 'filter' }, label,
      h('select', {
        onchange: (e) => {
          target[key] = e.target.value;
          if (onChange) onChange();
          else run(1);
        },
      }, options.map(([value, text]) => h('option', { value, selected: String(target[key]) === String(value) }, text))));

  function buildFilters() {
    const f = [];
    const mode = state.mode;
    if (['title', 'people', 'collection'].includes(mode)) {
      f.push(select('Source', 'source', [['offline', 'Offline catalog'], ['online', 'TMDB (online)']], state, { onChange: () => { buildFilters(); run(1); } }));
    }
    if (mode === 'title') {
      const years = [['', 'Any']];
      const max = state.source === 'online' ? new Date().getFullYear() + 1 : state.meta.years.max;
      for (let y = max; y >= state.meta.years.min; y--) years.push([y, y]);
      f.push(
        select('Year', 'year', years),
        select('Genre', 'genre', [['', 'Any'], ...state.meta.genres.map((g) => [g, g])]),
        select('Runtime', 'runtime', [['', 'Any'], ['short', '< 100 min'], ['medium', '100–120'], ['long', '120–180'], ['epic', '> 180 min']]),
        select('Rating', 'minRating', [['', 'Any'], ['5', '5+'], ['6', '6+'], ['7', '7+'], ['8', '8+']]),
        select('Plex', 'plex', [['', 'All'], ['in', 'In Plex'], ['not', 'Not in Plex']]),
        select('Watchlist', 'watchlist', [['', 'All'], ['in', 'On watchlist'], ['not', 'Not on watchlist']]),
        select('Sort', 'sort', [['', state.source === 'online' ? 'Popularity' : 'Relevance'], ['year_desc', 'Newest'], ['year_asc', 'Oldest'], ['rating', 'Rating'], ['title', 'Title']], state)
      );
    }
    if (mode === 'people') {
      f.push(select('Role', 'role', [['', 'All roles'], ['cast', 'Acting'], ['director', 'Directing'], ['writer', 'Writing'], ['dp', 'Cinematography']], state));
    }
    if (mode === 'discover') {
      f.push(select('Feed', 'feed', Object.entries(FEED_LABELS), state));
    }
    if (mode === 'streaming') {
      f.push(
        select('Country', 'region', Object.entries(REGIONS), state, { onChange: async () => { await loadProviders(); run(1); } }),
        select('Service', 'provider', [['', 'All services'], ...state.providers.map((p) => [p.id, p.name])], state),
        select('Genre', 'streamGenre', [['', 'Any'], ...state.meta.genres.map((g) => [g, g])], state)
      );
    }
    if (mode === 'lists') {
      f.push(
        h('button', { onclick: () => importCsv('list') }, 'Import CSV list…'),
        h('button', { onclick: openTmdbList }, 'Open TMDB list…')
      );
    }
    clear(els.filters).append(...f);
  }

  async function loadProviders() {
    state.providers = (await safe(window.api.meta.providers(state.region), { quiet: true })) || [];
    buildFilters();
  }

  function updateModeUi() {
    const mode = MODES.find((m) => m.id === state.mode);
    els.input.placeholder = mode.placeholder;
    const hidden = ['discover', 'streaming'].includes(state.mode);
    els.input.hidden = hidden;
    els.searchBtn.textContent = hidden ? 'Refresh' : 'Search';
    buildFilters();
  }

  // ---- result rendering ----

  function heading(...nodes) {
    return h('div', { class: 'heading' }, stack.length > 0 && h('button', { class: 'link back', onclick: back }, '← Back'), ...nodes);
  }

  function showLoading() {
    clear(els.results).append(h('div', { class: 'loading' }, 'Loading…'));
    clear(els.pager);
  }

  async function guard(promise) {
    const mine = ++requestId;
    showLoading();
    try {
      const data = await promise;
      return mine === requestId ? data : undefined;
    } catch (err) {
      if (mine !== requestId) return undefined;
      clear(els.results).append(h('div', { class: 'empty error' }, err.message));
      clear(els.context);
      return undefined;
    }
  }

  function renderMovies(data, { head, showRank, emptyText, onPage }) {
    clear(els.context).append(head || heading());
    renderGrid(els.results, data.movies, { onOpen: (m) => movieModal.open(m.tmdbId), showRank, emptyText });
    clear(els.pager).append(pager(data.page || 1, data.totalPages || 1, data.total ?? data.movies.length, onPage));
    els.results.scrollTop = 0;
  }

  // ---- modes ----

  function setView(label, render) {
    current = { label, render };
    return render(1);
  }

  function pushAndShow(label, render) {
    if (current) stack.push(current);
    return setView(label, render);
  }

  function back() {
    const prev = stack.pop();
    if (prev) setView(prev.label, prev.render);
  }

  function titleView() {
    const query = els.input.value;
    const filters = { ...state.filters };
    return (page) =>
      guard(window.api.browse.titles({ query, filters, sort: state.sort, page, source: state.source })).then((data) => {
        if (!data) return;
        const label = query ? `Results for “${query}”` : state.source === 'online' ? 'Browsing TMDB' : 'Browsing the offline catalog';
        renderMovies(data, { head: heading(h('h2', {}, label)), onPage: (p) => current.render(p), emptyText: 'No matching movies. Try the TMDB (online) source for newer titles.' });
      });
  }

  function personView(name, role = '') {
    const source = state.source;
    return (page) =>
      guard(window.api.browse.person({ name, source, page, role })).then((data) => {
        if (!data) return;
        if (!data.person) {
          clear(els.context).append(heading());
          clear(els.results).append(h('div', { class: 'empty' }, `No one named “${name}” found${source === 'offline' ? ' in the offline catalog. Try the TMDB source.' : '.'}`));
          clear(els.pager);
          return;
        }
        const head = heading(
          data.person.profileUrl && h('img', { class: 'avatar-lg', src: data.person.profileUrl, alt: '' }),
          h('h2', {}, data.person.name),
          h('span', { class: 'muted' }, role ? ` · ${{ cast: 'Acting', director: 'Directing', writer: 'Writing', dp: 'Cinematography' }[role]}` : '')
        );
        renderMovies(data, { head, onPage: (p) => current.render(p) });
      });
  }

  function collectionSearchView(query) {
    const source = state.source;
    return (page) =>
      guard(window.api.collections.search({ query, page, source })).then((data) => {
        if (!data) return;
        clear(els.context).append(heading(h('h2', {}, query ? `Collections matching “${query}”` : 'Collections')));
        clear(els.results);
        if (!data.collections.length) els.results.append(h('div', { class: 'empty' }, 'No collections found.'));
        else els.results.append(h('div', { class: 'grid' }, data.collections.map((c) =>
          h('article', { class: 'card', tabIndex: 0, onclick: () => openCollection(c.id, c.name, source) },
            h('div', { class: 'poster-wrap' }, c.posterUrl ? h('img', { class: 'poster', src: c.posterUrl, alt: '', loading: 'lazy' }) : h('div', { class: 'poster placeholder' }, c.name)),
            h('div', { class: 'card-body' }, h('div', { class: 'card-title' }, c.name), h('div', { class: 'card-meta' }, c.movieCount != null ? `${c.movieCount} in catalog` : ''))))));
        clear(els.pager).append(pager(data.page, data.totalPages, data.total, (p) => current.render(p)));
      });
  }

  function collectionView(id, name, source) {
    return () =>
      guard(window.api.collections.movies({ id, source })).then((data) => {
        if (!data) return;
        renderMovies(data, { head: heading(h('h2', {}, data.collection?.name || name), data.collection?.overview && h('p', { class: 'muted' }, data.collection.overview)), onPage: () => {} });
      });
  }

  function listsView(query) {
    return () =>
      guard(window.api.lists.search(query)).then((lists) => {
        if (!lists) return;
        clear(els.context).append(heading(h('h2', {}, query ? `Lists matching “${query}”` : 'Lists')));
        clear(els.pager);
        clear(els.results).append(lists.length
          ? h('div', { class: 'list-rows' }, lists.map((l) =>
              h('div', { class: 'list-row', tabIndex: 0, onclick: () => openList(l.id) },
                h('div', {}, h('strong', {}, l.name), h('div', { class: 'muted small' }, [l.source, `${l.itemCount} movies`, l.isUserList && 'imported'].filter(Boolean).join(' · '))),
                l.isUserList && h('button', { class: 'danger', onclick: async (e) => {
                  e.stopPropagation();
                  if (confirm(`Delete the list “${l.name}”?`) && (await safe(window.api.lists.remove(l.id))) !== undefined) current.render(1);
                } }, 'Delete'))))
          : h('div', { class: 'empty' }, 'No lists yet. Import a CSV (for example a Letterboxd export) to create one.'));
      });
  }

  function listView(arg) {
    return () =>
      guard(window.api.lists.get(arg)).then((data) => {
        if (!data) return;
        renderMovies(data, {
          head: heading(h('h2', {}, data.list.name), data.list.description && h('p', { class: 'muted' }, data.list.description), h('span', { class: 'muted small' }, data.list.source || '')),
          showRank: !data.list.isUserList && data.list.source !== 'TMDB',
          onPage: () => {},
        });
      });
  }

  function feedView() {
    const kind = state.feed;
    return (page) =>
      guard(window.api.browse.feed({ kind, page })).then((data) => {
        if (data) renderMovies(data, { head: heading(h('h2', {}, FEED_LABELS[kind])), onPage: (p) => current.render(p) });
      });
  }

  function streamingView() {
    const { region, provider, streamGenre } = state;
    return (page) =>
      guard(window.api.browse.streaming({ region, provider, genre: streamGenre, page })).then((data) => {
        if (!data) return;
        const svc = state.providers.find((p) => String(p.id) === String(provider));
        renderMovies(data, {
          head: heading(h('h2', {}, `Popular on ${svc ? svc.name : 'streaming'} (${REGIONS[region] || region})`), h('p', { class: 'muted small' }, 'Streaming data provided by JustWatch.')),
          onPage: (p) => current.render(p),
        });
      });
  }

  // ---- entry points ----

  function run(page = 1) {
    stack = [];
    const query = els.input.value.trim();
    const mode = state.mode;
    const builders = {
      title: () => titleView(),
      people: () => (query ? personView(query, state.role) : null),
      collection: () => collectionSearchView(query),
      lists: () => listsView(query),
      discover: () => feedView(),
      streaming: () => streamingView(),
    };
    const render = builders[mode]();
    if (!render) {
      clear(els.context);
      clear(els.pager);
      clear(els.results).append(h('div', { class: 'empty' }, 'Enter a name to see their filmography.'));
      return;
    }
    current = { label: mode, render };
    render(page);
  }

  function openCollection(id, name, source = state.source) {
    pushAndShow('collection', collectionView(id, name, source));
  }

  function openList(id) {
    pushAndShow('list', listView({ id }));
  }

  async function openTmdbList() {
    const value = await promptDialog('Open a TMDB list', 'Paste a TMDB list URL or ID:');
    if (value) pushAndShow('list', listView({ idOrUrl: value }));
  }

  function searchPerson(name, role = '') {
    setTab('browse');
    state.mode = 'people';
    els.mode.value = 'people';
    state.role = role === 'cast' ? '' : role;
    els.input.value = name;
    state.source = state.meta.hasTmdb ? 'online' : 'offline';
    updateModeUi();
    stack = [];
    current = { label: 'person', render: personView(name, state.role) };
    current.render(1);
  }

  async function importCsv(target) {
    const off = window.api.on.importProgress(({ done, total }) => toast(`Matching titles… ${done}/${total}`, 'info', 1200));
    const result = await safe(window.api.lists.importCsv(target));
    off();
    if (!result || result.cancelled) return;
    toast(`Imported ${result.matched} of ${result.total} titles${result.name ? ` into “${result.name}”` : ' to your watchlist'}.`, 'success');
    if (target === 'watchlist') await watchlistView.refresh(true);
    else if (state.mode === 'lists') run(1);
  }

  async function init(settings) {
    state.region = settings.region || 'US';
    state.meta = await window.api.meta.filters();
    els.mode.replaceChildren(...MODES.map((m) => h('option', { value: m.id }, m.label)));
    els.mode.addEventListener('change', () => {
      state.mode = els.mode.value;
      els.input.value = '';
      updateModeUi();
      if (state.mode === 'streaming') loadProviders().then(() => run(1));
      else run(1);
    });
    els.searchBtn.addEventListener('click', () => run(1));
    els.input.addEventListener('keydown', (e) => e.key === 'Enter' && run(1));
    els.input.addEventListener('input', debounce(async () => {
      const mode = { people: 'people', collection: 'collection', lists: 'lists' }[state.mode] || 'title';
      const names = (await safe(window.api.meta.suggest(mode, els.input.value), { quiet: true })) || [];
      els.suggestions.replaceChildren(...[...new Set(names)].map((n) => h('option', { value: n })));
    }, 200));
    updateModeUi();
    run(1);
  }

  function refreshMeta(meta) {
    state.meta = meta;
    state.region = meta.region || state.region;
    buildFilters();
  }

  const defaultSource = () => (state.meta.hasTmdb ? 'online' : 'offline');

  return { init, run, searchPerson, openCollection, importCsv, refreshMeta, defaultSource };
})();

const nav = {
  searchPerson: (name, role) => browse.searchPerson(name, role),
  openCollection: (id, name) => {
    setTab('browse');
    browse.openCollection(id, name, browse.defaultSource());
  },
};
