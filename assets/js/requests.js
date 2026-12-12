// Renders requests/requests.json (newest first) with one filter chip per player.
const list = document.getElementById('rq-list');
const filters = document.getElementById('rq-filters');
const LABEL = { done: 'Done', building: 'Building', queued: 'Queued' };

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}

function avatar(who) {
  const img = el('img', {
    src: `https://mc-heads.net/avatar/${encodeURIComponent(who)}/64`,
    alt: '', loading: 'lazy', width: 40, height: 40,
  });
  img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
  return img;
}

function row(r) {
  return el('li', { className: 'extra rq', dataset: { who: r.who } },
    avatar(r.who),
    el('div', {},
      el('div', { className: 'rq__who mc-text' }, r.who),
      el('p', { className: 'rq__what' }, r.what),
      el('div', { className: 'rq__meta' }, `${r.kind} · ${r.date}`)),
    el('span', { className: `rq__status rq__status--${r.status} mc-text` }, LABEL[r.status] || r.status));
}

function show(who) {
  for (const li of list.children) li.hidden = who !== 'all' && li.dataset.who !== who;
  for (const b of filters.children) b.setAttribute('aria-pressed', String(b.dataset.who === who));
}

try {
  const data = (await (await fetch('../requests/requests.json', { cache: 'no-cache' })).json())
    .sort((a, b) => b.date.localeCompare(a.date));
  list.replaceChildren(...data.map(row));
  const players = [...new Set(data.map((r) => r.who))];
  filters.replaceChildren(
    el('button', { type: 'button', className: 'rq-chip mc-text', textContent: 'Everyone', dataset: { who: 'all' } }),
    ...players.map((p) => el('button', { type: 'button', className: 'rq-chip mc-text', dataset: { who: p } }, avatar(p), p)));
  filters.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) show(b.dataset.who);
  });
  show('all');
} catch {
  list.replaceChildren(el('li', { className: 'rq-empty' }, 'Could not load the requests right now.'));
}
