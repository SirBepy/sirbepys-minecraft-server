// Cosmetics lookup page: type a character name, see that player's cosmetics (read only).
import { firebaseConfig } from '../firebase-config.js';
import { decodePlayerDoc, isImageUrl, playerKey, previewSlugsFor, previewTitle, statusText } from './logic.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const input = $('name');
const out = $('result');

const base = () => `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`;

/** The player's public doc, or null when there is none (404). Any other failure throws. */
async function loadPlayer(key) {
  const r = await fetch(`${base()}/players/${encodeURIComponent(key)}?key=${encodeURIComponent(firebaseConfig.apiKey)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Firestore ${r.status}`);
  return decodePlayerDoc(await r.json());
}

/** Preview pages named after the player; a missing index just means none are shown. */
async function loadPreviewPages(key) {
  try {
    const r = await fetch('../../preview/');
    return r.ok ? previewSlugsFor(await r.text(), key) : [];
  } catch {
    return [];
  }
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function note(text) {
  const p = el('p', 'fd__msg', text);
  out.replaceChildren(p);
}

function itemCard(item) {
  const li = el('li', 'gui-panel fd__item');
  const pic = el('div', 'fd__pic slot');
  if (item.previewUrl && isImageUrl(item.previewUrl)) {
    const img = el('img');
    img.src = item.previewUrl;
    img.alt = `Latest preview of ${item.name}`;
    img.loading = 'lazy';
    img.decoding = 'async';
    pic.append(img);
  } else {
    pic.append(el('i', 'ph-bold ph-cube'));
  }
  const body = el('div', 'fd__body');
  body.append(el('h2', 'mc-text fd__name', item.name));
  const meta = el('p', 'fd__meta');
  meta.append(el('span', `fd__chip fd__chip--${item.status}`, statusText(item)));
  if (item.version > 0) meta.append(el('span', 'fd__ver', `Version ${item.version}`));
  if (item.building) meta.append(el('span', 'fd__ver fd__ver--building', 'Claude is building'));
  body.append(meta);
  if (item.previewUrl && !isImageUrl(item.previewUrl)) {
    const a = el('a', 'fd__link', 'Open the latest preview');
    a.href = item.previewUrl;
    a.rel = 'noopener';
    body.append(a);
  }
  li.append(pic, body);
  return li;
}

function render(data, slugs) {
  const frag = [];
  const head = el('h2', 'mc-text fd__h', `${data.player}'s cosmetics`);
  frag.push(head);
  const list = el('ul', 'fd__list');
  for (const item of data.items) list.append(itemCard(item));
  frag.push(list);
  if (slugs.length) {
    const box = el('div', 'gui-panel fd__pages');
    box.append(el('h3', 'fd__h3', 'Preview pages'));
    const ul = el('ul', 'fd__pagelist');
    for (const slug of slugs) {
      const li = el('li');
      const a = el('a', 'fd__link', `${previewTitle(slug)} (all variants)`);
      a.href = `../../preview/${slug}/`;
      li.append(a);
      ul.append(li);
    }
    box.append(ul);
    frag.push(box);
  }
  out.replaceChildren(...frag);
}

async function lookup(raw) {
  const key = playerKey(raw);
  if (!key) {
    note('Type your Minecraft character name first.');
    return;
  }
  note('Looking...');
  try {
    const [data, slugs] = await Promise.all([loadPlayer(key), loadPreviewPages(key)]);
    if (!data || data.items.length === 0) {
      note(`No cosmetics found for "${raw.trim()}". Check the spelling of your character name. If you have not asked Claude for a cosmetic yet, do that in game first.`);
      return;
    }
    render(data, slugs);
  } catch {
    note('Could not reach the cosmetics list right now. Try again in a minute.');
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = input.value;
  const url = new URL(location.href);
  if (playerKey(name)) url.searchParams.set('name', name.trim());
  else url.searchParams.delete('name');
  history.replaceState(null, '', url);
  lookup(name);
});

const initial = new URLSearchParams(location.search).get('name');
if (initial) {
  input.value = initial;
  lookup(initial);
}
