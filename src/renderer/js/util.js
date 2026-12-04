/* Small DOM helpers. All dynamic content goes through textContent, never innerHTML. */

function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === false || value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function clear(node) {
  node.replaceChildren();
  return node;
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function toast(message, kind = 'info', ms = 4000) {
  const box = document.getElementById('toasts');
  const node = h('div', { class: `toast ${kind}` }, message);
  box.append(node);
  setTimeout(() => node.remove(), ms);
}

/** Await an API call, surfacing failures as toasts. Resolves to undefined on error. */
async function safe(promise, { quiet = false } = {}) {
  try {
    return await promise;
  } catch (err) {
    if (!quiet) toast(err.message, 'error', 6000);
    return undefined;
  }
}

function formatRuntime(min) {
  if (!min) return '';
  const hrs = Math.floor(min / 60);
  const mins = min % 60;
  return hrs ? `${hrs}h ${mins}m` : `${mins}m`;
}

function formatMoney(n) {
  return n ? '$' + n.toLocaleString('en-US') : '';
}

function openExternal(url) {
  return safe(window.api.openExternal(url));
}
