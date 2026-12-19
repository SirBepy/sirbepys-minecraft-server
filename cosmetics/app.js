import { createViewer, loadModel, loadSkin } from './render3d.js';
import { createStore, isMock } from './store.js';
import {
  COLOR_KEYS, DEFAULT_SPEC, MAX_IMAGES, MAX_ROUNDS, RECOMMENDED_ROUNDS, changedKeys, cleanSpec, createHistory, dropNoopStep,
  fitSize, hexToHsv, hsvToHex, modelFor, normalizeHex, parseKey, roundsLeft, sameSpec, sortVersions, validateRequest,
} from './logic.js';

const $ = (id) => document.getElementById(id);
const PRESETS = {
  main: ['#1a1a1f', '#7a1f24', '#1f3a7a', '#2a2a2e', '#3f7a2a', '#e8e4da'],
  trim: ['#d4af37', '#f5c35b', '#c0c6cf', '#b86b3a', '#e8e4da', '#7a1f24'],
  seam: ['#0d0d0f', '#3d1012', '#0f1d3d', '#151517', '#1f3d15', '#74726d'],
  cord: ['#620a16', '#a01428', '#1a1a1f', '#d4af37', '#e8e4da', '#1f3a7a'],
  teeth: ['#e8e0c8', '#ffffff', '#c0c6cf', '#d4af37', '#1a1a1f', '#7a1f24'],
};
const FMT = { size: (v) => v + '%', h: (v) => (v > 0 ? '+' : '') + v, t: (v) => v + '°' };
for (const k of COLOR_KEYS) FMT[k] = (v) => v;
const POLL_MS = 6000;
const SAVE_MS = 700;

const key = parseKey(location.search);
const store = createStore();

// null = nothing loaded yet. item/versions mirror the server; everything else is page state.
let item = null;
let versions = [];
let sel = 0; // the version being looked at
let hist = createHistory(DEFAULT_SPEC);
let images = [];
let busy = false; // compressing images or sending
let pendingN = 0; // version number we expect Claude to build after a send
let pendingBase = 0; // rounds before that send
let pollTimer = 0;
let saveTimer = 0;
let saveChain = Promise.resolve();
let approveSent = false; // the approve request exists; a retry only needs the status flip
let editBefore = null;
let viewer = null;
let shownModel = '';
const models = new Map(); // id -> Promise of loaded model

const latestDone = () => versions.filter((v) => !v.building).reduce((m, v) => Math.max(m, v.n), 0);
const roundsUsed = () => Math.max(Number(item.rounds) || 0, pendingN > latestDone() ? pendingBase + 1 : 0);
const approved = () => item.status === 'approved';
const editable = () => !approved() && sel === latestDone() && sel > 0;
const claudeSpec = () => cleanSpec(versions.find((v) => v.n === latestDone())?.spec ?? item.claudeSpec);
// A failed load is forgotten so the next call retries instead of replaying the same rejection.
const getModel = (id) => {
  if (!models.has(id)) models.set(id, loadModel(id).catch((e) => { models.delete(id); throw e; }));
  return models.get(id);
};

function allVersions() {
  const list = [...versions];
  if (pendingN > Math.max(0, ...list.map((v) => v.n))) list.push({ n: pendingN, note: '', building: true });
  return sortVersions(list);
}

// ---------- boot ----------
async function boot() {
  let data = null;
  if (key) {
    try { data = await store.load(key); } catch { data = null; }
  }
  $('loading').hidden = true;
  if (!data) { $('missing').hidden = false; return; }
  item = data.item;
  versions = data.versions;
  sel = latestDone() || Math.max(0, ...versions.map((v) => v.n));
  hist = createHistory(cleanSpec(item.tweaks, claudeSpec()));
  $('app').hidden = false;
  $('title').textContent = item.name || 'Your cosmetic';
  document.title = `${item.name || 'Cosmetic'} · The Claude SMP`;
  viewer = createViewer($('stage'));
  $('noGl').hidden = !!viewer;
  bindControls();
  renderAll();
  schedulePoll();
  useSkin();
}

// ---------- polling ----------
const anyBuilding = () => versions.some((v) => v.building) || pendingN > latestDone();
function schedulePoll() {
  clearTimeout(pollTimer);
  if (!anyBuilding() || approved()) return;
  pollTimer = setTimeout(poll, POLL_MS);
}
async function poll() {
  try {
    const data = await store.load(key);
    if (data) {
      const prevDone = latestDone();
      item = data.item;
      versions = data.versions;
      if (latestDone() > prevDone) { // Claude finished: jump to it, tweaks carry over from the server copy
        sel = latestDone();
        hist.reset(cleanSpec(item.tweaks, claudeSpec()));
        editBefore = null;
      }
      renderAll();
    }
  } catch { /* try again next tick */ }
  schedulePoll();
}

// ---------- rendering ----------
function renderAll() {
  renderVersions();
  renderTweaks();
  renderAsk();
  $('approved').hidden = !approved();
  const ed = editable();
  for (const el of document.querySelectorAll('#tweaks input, #tweaks .cb__sw')) el.disabled = !ed;
  $('tweaks').querySelector('.cb__ctl').classList.toggle('is-locked', !ed);
  if (!ed) closePop();
  else syncPop();
}

function currentSpec() {
  if (editable()) return hist.state;
  const v = versions.find((x) => x.n === sel);
  return cleanSpec(v?.spec, claudeSpec());
}

const selVersion = () => versions.find((v) => v.n === sel);

// One offscreen viewer draws every version thumbnail; results are cached by model + spec.
const thumbCache = new Map();
let thumbViewer = null;
async function thumbUrl(v, spec) {
  const id = modelFor(item, v);
  const k = id + JSON.stringify(spec);
  if (thumbCache.has(k)) return thumbCache.get(k);
  const model = await getModel(id);
  if (!thumbViewer) {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    thumbViewer = createViewer(c, { interactive: false, preserve: true, fixedSize: true });
    if (thumbViewer) thumbViewer.canvas = c;
  }
  if (!thumbViewer) return '';
  if (thumbViewer.skin !== skin) { thumbViewer.setSkin(skin); thumbViewer.skin = skin; }
  thumbViewer.setModel(model);
  thumbViewer.setSpec(spec);
  thumbViewer.setCamera({ yaw: -0.5, pitch: -0.12, zoom: 0.8 });
  thumbViewer.drawNow();
  const url = thumbViewer.canvas.toDataURL();
  if (thumbCache.size > 80) thumbCache.clear();
  thumbCache.set(k, url);
  return url;
}

function renderVersions() {
  const ol = $('versions');
  ol.textContent = '';
  for (const v of allVersions()) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cb__ver';
    b.setAttribute('aria-current', String(v.n === sel));
    const th = document.createElement('div');
    th.className = 'cb__thumb';
    if (v.building) {
      th.classList.add('is-wait');
      th.innerHTML = '<i class="ph-bold ph-hammer"></i>';
    } else {
      const img = document.createElement('img');
      img.alt = '';
      th.append(img);
      thumbUrl(v, cleanSpec(v.n === latestDone() && editable() ? hist.state : v.spec, claudeSpec())).then((u) => { if (u) img.src = u; }).catch(() => {});
    }
    const txt = document.createElement('div');
    txt.innerHTML = '<b></b><small></small>';
    txt.firstChild.textContent = 'v' + v.n;
    txt.lastChild.textContent = v.building ? 'Claude is building' : v.note || '';
    b.append(th, txt);
    b.onclick = () => select(v.n);
    li.append(b);
    ol.append(li);
  }
  const used = roundsUsed();
  const note = $('roundsNote');
  note.textContent = used >= MAX_ROUNDS ? `All ${MAX_ROUNDS} rounds used` : used > RECOMMENDED_ROUNDS ? `${used} of ${RECOMMENDED_ROUNDS} recommended (max ${MAX_ROUNDS})` : `${used} of ${RECOMMENDED_ROUNDS} recommended`;
  note.classList.toggle('is-over', used > RECOMMENDED_ROUNDS);
}

function select(n) {
  const v = allVersions().find((x) => x.n === n);
  if (!v) return;
  sel = n;
  renderAll();
}

async function showModel(id) {
  if (!viewer || id === shownModel) return;
  shownModel = id;
  try {
    const m = await getModel(id);
    if (shownModel === id) { viewer.setModel(m); shownColorKeys = m.colors; renderTweaks(); }
  } catch { shownModel = ''; }
}
// Only the colours the shown model really uses get a swatch (the chestplate has no teeth, say).
let shownColorKeys = null;
const shownColors = () => shownColorKeys || ['main', 'trim'];

// The item's player's real skin, when it can be fetched; otherwise the plain default player stays.
let skin = null;
async function useSkin() {
  skin = await loadSkin(item.player);
  if (!skin) return;
  viewer?.setSkin(skin);
  thumbCache.clear();
  renderVersions();
}

function renderTweaks() {
  const s = currentSpec();
  const claude = claudeSpec();
  showModel(modelFor(item, selVersion()));
  viewer?.setSpec(s);
  $('size').value = s.size; $('h').value = s.h; $('t').value = s.t;
  $('oSize').textContent = FMT.size(s.size); $('oH').textContent = FMT.h(s.h); $('oT').textContent = FMT.t(s.t);
  const shown = shownColors();
  for (const c of COLOR_KEYS) {
    document.querySelector(`.cb__sw[data-c="${c}"]`).style.setProperty('--swatch', s[c]);
    document.querySelector(`.cb__row[data-k="${c}"]`).hidden = !shown.includes(c);
  }
  // A poll can bring a version on another model: an open popover must not keep editing a row that just hid.
  if (popKey && !shown.includes(popKey)) closePop();
  const ed = editable();
  const diff = ed ? changedKeys(s, claude) : [];
  document.querySelectorAll('.cb__rv').forEach((b) => {
    const k = b.dataset.k;
    const on = diff.includes(k);
    b.hidden = !on;
    if (on) {
      b.dataset.tip = `Back to Claude's pick (${FMT[k](claude[k])})`;
      b.dataset.tipPos = 'left';
    }
  });
  $('resetAll').hidden = !(ed && diff.length >= 2);
  $('undo').disabled = !ed || !hist.canUndo;
  $('redo').disabled = !ed || !hist.canRedo;
  $('oldNote').hidden = ed || approved() || !sel;
  const building = allVersions().find((v) => v.n === sel)?.building;
  $('building').hidden = !building;
}

function renderAsk() {
  const left = roundsLeft(roundsUsed());
  const has = !!($('msg').value.trim() || images.length);
  const done = approved();
  const ap = $('approve'), sd = $('send');
  ap.textContent = sel ? `Approve v${latestDone() || sel}` : 'Approve';
  sd.hidden = !has;
  ap.classList.toggle('btn--green', !has);
  ap.classList.toggle('is-secondary', has);
  sd.classList.toggle('btn--green', has);
  // Approving while a build is queued would leave the build to fail on an approved item.
  ap.disabled = done || busy || !latestDone() || anyBuilding();
  sd.disabled = done || busy || left === 0;
  sd.title = left === 0 ? `All ${MAX_ROUNDS} rounds are used` : '';
  $('msg').disabled = done;
  $('clip').disabled = done;
}

// ---------- tweaks ----------
function afterEdit() {
  renderAll();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveNow().catch(() => {}), SAVE_MS);
}
// Saves run one after another so an older PATCH can never land after a newer one.
function saveNow() {
  saveChain = saveChain.catch(() => {}).then(() => {
    const tweaks = { ...hist.state };
    return store.saveTweaks(key, tweaks).then(() => { item.tweaks = tweaks; });
  });
  return saveChain;
}
function dragStart() { if (editBefore === null) editBefore = { ...hist.state }; hist.begin(); }
function dragEnd() {
  hist.end();
  if (editBefore) dropNoopStep(hist, editBefore);
  editBefore = null;
  afterEdit();
}

// ---------- colour popover ----------
const pop = $('pop');
let popKey = null;
let popHsv = { h: 0, s: 0, v: 0 };

function openPop(c) {
  if (!editable()) return;
  popKey = c;
  popPresets();
  const sw = document.querySelector(`.cb__sw[data-c="${c}"]`);
  document.querySelectorAll('.cb__sw').forEach((b) => b.setAttribute('aria-expanded', String(b === sw)));
  pop.hidden = false;
  const r = sw.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left + scrollX, document.documentElement.clientWidth - pop.offsetWidth - 8));
  pop.style.left = left + 'px';
  pop.style.top = r.bottom + scrollY + 10 + 'px';
  popHsv = hexToHsv(currentSpec()[c]);
  syncPop();
}
function closePop() {
  popKey = null;
  pop.hidden = true;
  document.querySelectorAll('.cb__sw').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}
function syncPop() {
  if (pop.hidden || !popKey) return;
  const cur = currentSpec()[popKey];
  if (hsvToHex(popHsv) !== cur) {
    const next = hexToHsv(cur);
    popHsv = { h: next.s === 0 || next.v === 0 ? popHsv.h : next.h, s: next.s, v: next.v }; // grays keep the hue
  }
  pop.style.setProperty('--hue', popHsv.h);
  $('popSvKnob').style.left = popHsv.s * 100 + '%';
  $('popSvKnob').style.top = (1 - popHsv.v) * 100 + '%';
  $('popHueKnob').style.left = (popHsv.h / 360) * 100 + '%';
  const hex = $('popHex');
  if (document.activeElement !== hex) { hex.value = cur; hex.parentElement.classList.remove('bad'); }
  $('popPresets').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c === cur)));
}
function popPresets() {
  const box = $('popPresets');
  box.textContent = '';
  for (const col of PRESETS[popKey]) {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.c = col; b.style.background = col; b.title = col; b.setAttribute('aria-label', col);
    b.onclick = () => { if (editable()) { hist.change({ [popKey]: col }); popHsv = hexToHsv(col); afterEdit(); } };
    box.append(b);
  }
}
/** Drag inside the popover as one undo step; `fn(rect, event)` turns the pointer into a new hsv. */
function dragIn(el, fn) {
  el.addEventListener('pointerdown', (e) => {
    if (!editable()) return;
    el.setPointerCapture(e.pointerId);
    dragStart();
    const move = (ev) => {
      popHsv = fn(el.getBoundingClientRect(), ev);
      hist.set({ [popKey]: hsvToHex(popHsv) });
      renderAll();
    };
    move(e);
    el.onpointermove = move;
    el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; dragEnd(); };
  });
}
const unit = (v) => Math.max(0, Math.min(1, v));

function bindPopover() {
  dragIn($('popSv'), (r, e) => ({ ...popHsv, s: unit((e.clientX - r.left) / r.width), v: 1 - unit((e.clientY - r.top) / r.height) }));
  dragIn($('popHue'), (r, e) => ({ ...popHsv, h: unit((e.clientX - r.left) / r.width) * 360 }));
  const hex = $('popHex');
  hex.addEventListener('input', () => hex.parentElement.classList.toggle('bad', !normalizeHex(hex.value)));
  hex.addEventListener('change', () => {
    const v = normalizeHex(hex.value);
    if (v && editable()) { hist.change({ [popKey]: v }); popHsv = hexToHsv(v); afterEdit(); }
    else { hex.value = currentSpec()[popKey]; hex.parentElement.classList.remove('bad'); }
  });
  document.querySelectorAll('.cb__sw').forEach((b) => (b.onclick = () => togglePop(b.dataset.c)));
  addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target) && !e.target.closest('.cb__sw')) closePop(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });
}
function togglePop(c) {
  if (!pop.hidden && popKey === c) closePop();
  else openPop(c);
}

function bindControls() {
  for (const k of ['size', 'h', 't']) {
    const el = $(k);
    el.addEventListener('input', () => { if (!editable()) return; dragStart(); hist.set({ [k]: +el.value }); renderAll(); });
    el.addEventListener('change', dragEnd);
  }
  bindPopover();
  document.querySelectorAll('.cb__rv').forEach((b) => (b.onclick = () => { hist.change({ [b.dataset.k]: claudeSpec()[b.dataset.k] }); afterEdit(); }));
  $('resetAll').onclick = () => { hist.change(claudeSpec()); afterEdit(); };
  $('undo').onclick = () => { hist.undo(); afterEdit(); };
  $('redo').onclick = () => { hist.redo(); afterEdit(); };
  $('toLatest').onclick = () => select(latestDone());
  $('playerToggle').onclick = (e) => {
    const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
    e.currentTarget.setAttribute('aria-pressed', String(on));
    viewer?.setPlayer(on);
  };
  addEventListener('keydown', (e) => {
    const t = e.target.tagName;
    if (!e.ctrlKey && !e.metaKey) return;
    if (t === 'TEXTAREA' || (t === 'INPUT' && e.target.type === 'text')) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); $('undo').click(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); $('redo').click(); }
  });

  // ask box
  $('msg').addEventListener('input', () => { hideErr(); renderAsk(); });
  const picker = document.createElement('input');
  picker.type = 'file'; picker.accept = 'image/*'; picker.multiple = true;
  picker.onchange = () => { addFiles(picker.files); picker.value = ''; };
  $('clip').onclick = () => picker.click();
  const fld = $('field');
  ['dragenter', 'dragover'].forEach((ev) => fld.addEventListener(ev, (e) => { e.preventDefault(); fld.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => fld.addEventListener(ev, (e) => { e.preventDefault(); fld.classList.remove('drag'); }));
  fld.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
  $('msg').addEventListener('paste', (e) => {
    const fs = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (fs.length) { e.preventDefault(); addFiles(fs); }
  });
  $('send').onclick = () => submit(false);
  $('approve').onclick = () => {
    if (confirm(`Approve v${latestDone()}? Sirbepy will build this one for the server and you cannot ask for more changes.`)) submit(true);
  };
}

// ---------- images ----------
function showErr(m) { $('err').textContent = m; $('err').hidden = false; }
function hideErr() { $('err').hidden = true; }

/** Downscales to a JPEG data URL of at most ~150 KB so five of them fit the request limit. */
async function compress(file) {
  const bmp = await createImageBitmap(file);
  let max = 1100;
  for (let pass = 0; pass < 6; pass++) {
    const { w, h } = fitSize(bmp.width, bmp.height, max);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; // JPEG has no alpha; transparent PNGs would turn black
    g.fillRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    for (const q of [0.85, 0.7, 0.55, 0.4]) {
      const url = c.toDataURL('image/jpeg', q);
      if (url.length <= 150000) return url;
    }
    max = Math.round(max * 0.75);
  }
  throw new Error('too big');
}

async function addFiles(files) {
  const list = [...files].filter((f) => f.type.startsWith('image/'));
  if (!list.length) return;
  hideErr();
  busy = true; renderAsk();
  for (const f of list) {
    if (images.length >= MAX_IMAGES) { showErr(`At most ${MAX_IMAGES} images per request.`); break; }
    try { images.push(await compress(f)); } catch { showErr('One image could not be used.'); }
  }
  busy = false;
  renderChips();
  renderAsk();
}

function renderChips() {
  const ul = $('chips');
  ul.textContent = '';
  images.forEach((url, i) => {
    const li = document.createElement('li');
    const im = document.createElement('img');
    im.src = url; im.alt = '';
    const n = document.createElement('span');
    n.textContent = `image ${i + 1}`;
    const x = document.createElement('button');
    x.type = 'button'; x.title = 'Remove'; x.setAttribute('aria-label', `Remove image ${i + 1}`);
    x.innerHTML = '<i class="ph-bold ph-x"></i>';
    x.onclick = () => { images.splice(i, 1); renderChips(); renderAsk(); };
    li.append(im, n, x);
    ul.append(li);
  });
}

// ---------- submit ----------
async function submit(approve) {
  hideErr();
  const text = $('msg').value.trim();
  const problem = validateRequest({ text, images, approve, rounds: roundsUsed() });
  if (problem) return showErr(problem);
  busy = true; renderAsk();
  clearTimeout(saveTimer);
  try {
    const tweaks = { ...hist.state };
    await saveChain.catch(() => {});
    if (!sameSpec(tweaks, cleanSpec(item.tweaks, tweaks))) await saveNow();
    if (!(approve && approveSent)) {
      await store.sendRequest(key, {
        text: approve ? '' : text, tweaks, images: approve ? [] : images, fromVersion: latestDone(),
        status: 'pending', createdAt: new Date().toISOString(), ...(approve ? { approve: true } : {}),
      });
    }
    if (approve) {
      approveSent = true;
      await store.markApproved(key);
      item.status = 'approved';
    } else {
      pendingBase = roundsUsed();
      pendingN = Math.max(latestDone(), ...versions.map((v) => v.n)) + 1;
      $('msg').value = '';
      images = [];
      renderChips();
      sel = latestDone();
    }
    busy = false;
    renderAll();
    schedulePoll();
  } catch {
    busy = false;
    renderAsk();
    showErr('Could not send that. Check your connection and try again.');
  }
}

boot();
if (isMock()) console.info('Cosmetic builder: mock mode (no Firebase config, or ?mock=1).');
