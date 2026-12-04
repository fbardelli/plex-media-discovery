/* Movie grid, cards, pagination and the shared watchlist toggle. */

const watchState = { ids: new Set(), onChange: () => {} };

function syncStars(tmdbId, on) {
  document.querySelectorAll(`[data-star="${tmdbId}"]`).forEach((node) => {
    node.textContent = on ? '★' : '☆';
    node.classList.toggle('on', on);
    node.title = on ? 'Remove from watchlist' : 'Add to watchlist';
  });
}

async function toggleWatchlist(movie) {
  if (!movie.tmdbId) return;
  const on = !watchState.ids.has(movie.tmdbId);
  const result = await safe(
    on
      ? window.api.watchlist.add({ tmdbId: movie.tmdbId, title: movie.title, year: movie.year, posterPath: movie.posterPath })
      : window.api.watchlist.remove(movie.tmdbId)
  );
  if (result === undefined) return;
  if (on) watchState.ids.add(movie.tmdbId);
  else watchState.ids.delete(movie.tmdbId);
  movie.inWatchlist = on;
  syncStars(movie.tmdbId, on);
  watchState.onChange();
  if (result.plex === 'error') toast(`Saved locally, but Plex sync failed: ${result.message}`, 'warn');
  else if (result.plex === 'not-found') toast('Saved locally. Could not find this title in the Plex catalog.', 'warn');
}

function starButton(movie) {
  const on = watchState.ids.has(movie.tmdbId);
  return h(
    'button',
    {
      class: `star ${on ? 'on' : ''}`,
      dataset: { star: movie.tmdbId },
      title: on ? 'Remove from watchlist' : 'Add to watchlist',
      onclick: (e) => {
        e.stopPropagation();
        toggleWatchlist(movie);
      },
    },
    on ? '★' : '☆'
  );
}

function movieCard(movie, { onOpen, showRank = false } = {}) {
  const poster = movie.posterUrl
    ? h('img', { class: 'poster', src: movie.posterUrl, alt: '', loading: 'lazy' })
    : h('div', { class: 'poster placeholder' }, movie.title);
  const meta = [movie.year, movie.runtime && formatRuntime(movie.runtime)].filter(Boolean).join(' · ');
  const card = h(
    'article',
    { class: `card ${movie.tmdbId ? '' : 'disabled'}`, tabIndex: movie.tmdbId ? 0 : -1 },
    h('div', { class: 'poster-wrap' },
      poster,
      movie.tmdbId && starButton(movie),
      movie.inPlex && h('span', { class: 'badge plex' }, 'In Plex'),
      movie.rating && h('span', { class: 'badge rating' }, `★ ${movie.rating}`)
    ),
    h('div', { class: 'card-body' },
      h('div', { class: 'card-title', title: movie.title }, showRank && movie.rank ? `${movie.rank}. ${movie.title}` : movie.title),
      h('div', { class: 'card-meta' }, meta, movie.character ? ` · ${movie.character}` : '')
    )
  );
  if (movie.tmdbId) {
    const open = () => onOpen(movie);
    card.addEventListener('click', open);
    card.addEventListener('keydown', (e) => e.key === 'Enter' && open());
  }
  return card;
}

function renderGrid(container, movies, opts = {}) {
  clear(container);
  if (!movies.length) {
    container.append(h('div', { class: 'empty' }, opts.emptyText || 'No movies found.'));
    return;
  }
  const grid = h('div', { class: 'grid' }, movies.map((m) => movieCard(m, opts)));
  container.append(grid);
}

function pager(page, totalPages, total, onChange) {
  if (totalPages <= 1) return h('div', { class: 'pager' }, h('span', { class: 'muted' }, `${total} result${total === 1 ? '' : 's'}`));
  const go = (p) => () => onChange(p);
  return h('div', { class: 'pager' },
    h('button', { disabled: page <= 1, onclick: go(1) }, '«'),
    h('button', { disabled: page <= 1, onclick: go(page - 1) }, '‹ Prev'),
    h('span', {}, `Page ${page} of ${totalPages} · ${total} results`),
    h('button', { disabled: page >= totalPages, onclick: go(page + 1) }, 'Next ›'),
    h('button', { disabled: page >= totalPages, onclick: go(totalPages) }, '»')
  );
}
