/* Movie details modal with an in-modal history for "similar movies" browsing. */

const movieModal = (() => {
  const root = document.getElementById('movieModal');
  const body = document.getElementById('movieModalBody');
  let history = [];
  let token = 0;

  function close() {
    root.classList.remove('active');
    history = [];
    clear(body);
  }

  function personLink(name, role) {
    return h('button', { class: 'link', onclick: () => { close(); nav.searchPerson(name, role); } }, name);
  }

  function linkList(names, role) {
    const out = [];
    names.forEach((n, i) => {
      if (i) out.push(', ');
      out.push(personLink(n, role));
    });
    return out;
  }

  function section(title, ...content) {
    return h('section', { class: 'detail-section' }, h('h3', {}, title), ...content);
  }

  function providerRow(label, list) {
    if (!list.length) return null;
    return h('div', { class: 'providers-row' },
      h('span', { class: 'muted' }, label),
      list.map((p) => h('span', { class: 'provider', title: p.name },
        p.logoUrl ? h('img', { src: p.logoUrl, alt: p.name, loading: 'lazy' }) : p.name))
    );
  }

  function render(d) {
    const showBack = history.length > 1;
    root.querySelector('.movie-modal-content').style.backgroundImage = d.backdropUrl ? `url(${JSON.stringify(d.backdropUrl)})` : 'none';

    const on = watchState.ids.has(d.tmdbId);
    const meta = [d.year, formatRuntime(d.runtime), d.rating && `★ ${d.rating}`, d.genres?.join(', ')].filter(Boolean).join('  ·  ');
    const money = [d.budget && `Budget ${formatMoney(d.budget)}`, d.revenue && `Revenue ${formatMoney(d.revenue)}`].filter(Boolean).join('  ·  ');

    const header = h('div', { class: 'detail-header' },
      d.posterUrl ? h('img', { class: 'detail-poster', src: d.posterUrl, alt: '' }) : h('div', { class: 'detail-poster placeholder' }, d.title),
      h('div', { class: 'detail-main' },
        showBack && h('button', { class: 'link back', onclick: back }, '← Back'),
        h('h2', {}, `${d.title} `, h('span', { class: 'muted' }, d.year ? `(${d.year})` : ''),
          h('button', {
            class: `star big ${on ? 'on' : ''}`, dataset: { star: d.tmdbId },
            title: on ? 'Remove from watchlist' : 'Add to watchlist',
            onclick: () => toggleWatchlist(d),
          }, on ? '★' : '☆')),
        d.inPlex && h('span', { class: 'badge plex inline' }, 'In your Plex library'),
        d.tagline && h('p', { class: 'tagline' }, d.tagline),
        h('p', { class: 'muted' }, meta),
        d.overview && h('p', {}, d.overview),
        money && h('p', { class: 'muted' }, money),
        d.collection && h('p', {}, 'Part of ',
          h('button', { class: 'link', onclick: () => { close(); nav.openCollection(d.collection.id, d.collection.name); } }, d.collection.name)),
        h('p', { class: 'ext-links' },
          d.tmdbId && h('button', { class: 'link', onclick: () => openExternal(`https://www.themoviedb.org/movie/${d.tmdbId}`) }, 'TMDB'),
          d.imdbId && h('button', { class: 'link', onclick: () => openExternal(`https://www.imdb.com/title/${d.imdbId}/`) }, 'IMDb'))
      )
    );

    const crewBits = [
      d.directors?.length && h('div', {}, h('span', { class: 'muted' }, 'Directed by '), linkList(d.directors, 'director')),
      d.writers?.length && h('div', {}, h('span', { class: 'muted' }, 'Written by '), linkList(d.writers.slice(0, 6), 'writer')),
      d.cinematographers?.length && h('div', {}, h('span', { class: 'muted' }, 'Cinematography '), linkList(d.cinematographers, 'dp')),
    ].filter(Boolean);

    const streaming = d.streaming && (d.streaming.stream.length || d.streaming.rent.length || d.streaming.buy.length)
      ? section(`Where to watch (${d.streaming.region})`,
          providerRow('Stream', d.streaming.stream), providerRow('Rent', d.streaming.rent), providerRow('Buy', d.streaming.buy),
          h('p', { class: 'muted small' }, 'Streaming data provided by JustWatch.'))
      : null;

    const cast = d.cast?.length
      ? section('Cast', h('div', { class: 'cast-grid' }, d.cast.map((c) =>
          h('button', { class: 'cast-chip', onclick: () => { close(); nav.searchPerson(c.name, 'cast'); } },
            c.profileUrl ? h('img', { src: c.profileUrl, alt: '', loading: 'lazy' }) : h('div', { class: 'avatar' }, c.name[0]),
            h('span', { class: 'cast-name' }, c.name),
            h('span', { class: 'cast-role muted' }, c.character || '')))))
      : null;

    const trailers = d.trailers?.length
      ? section('Trailers', h('div', { class: 'trailers' }, d.trailers.slice(0, 4).map((t) =>
          h('button', { class: 'trailer', title: t.name, onclick: () => openExternal(`https://www.youtube.com/watch?v=${encodeURIComponent(t.key)}`) },
            h('img', { src: `https://i.ytimg.com/vi/${encodeURIComponent(t.key)}/mqdefault.jpg`, alt: '', loading: 'lazy' }),
            h('span', {}, t.name)))))
      : null;

    const similar = d.similar?.length
      ? section('Similar movies', h('div', { class: 'similar' }, d.similar.map((m) => movieCard(m, { onOpen: (x) => open(x.tmdbId) }))))
      : null;

    clear(body).append(
      ...[
        d.warning && h('div', { class: 'banner' }, d.warning),
        header,
        crewBits.length ? section('Crew', ...crewBits) : null,
        streaming, cast, trailers, similar,
      ].filter(Boolean)
    );
    body.scrollTop = 0;
    root.classList.add('active');
  }

  async function open(tmdbId, { push = true } = {}) {
    const mine = ++token;
    root.classList.add('active');
    clear(body).append(h('div', { class: 'loading' }, 'Loading…'));
    const details = await safe(window.api.movie.details(tmdbId));
    if (mine !== token) return;
    if (!details) {
      if (!history.length) close();
      else render(history[history.length - 1].details);
      return;
    }
    if (push) history.push({ tmdbId, details });
    render(details);
  }

  function back() {
    history.pop();
    const prev = history[history.length - 1];
    if (prev) render({ ...prev.details, inWatchlist: watchState.ids.has(prev.tmdbId) });
  }

  root.addEventListener('click', (e) => e.target === root && close());
  document.addEventListener('keydown', (e) => e.key === 'Escape' && root.classList.contains('active') && close());
  document.getElementById('movieModalClose').addEventListener('click', close);

  return { open, close };
})();
