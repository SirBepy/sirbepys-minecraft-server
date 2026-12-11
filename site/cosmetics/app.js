import { createViewer } from './render3d.js';
import { createStore, isMock } from './store.js';
import {
  DEFAULT_SPEC, MAX_IMAGES, MAX_ROUNDS, changedKeys, cleanSpec, createHistory, dropNoopStep, fitSize,
  isHex, normalizeHex, parseKey, roundsLeft, sameSpec, sortVersions, validateRequest,
} from './logic.js';

const $ = (id) => document.getElementById(id);
const PRESETS = {
  main: ['#7a1f24', '#1f3a7a', '#2a2a2e', '#3f7a2a', '#e8e4da'],
  trim: ['#f5c35b', '#c0c6cf', '#b86b3a', '#e8e4da'],
};
const FMT = { size: (v) => v + '%', h: (v) => (v > 0 ? '+' : '') + v, t: (v) => v + '°', main: () => 'color', trim: () => 'color' };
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
let viewer;

const latestDone = () => versions.filter((v) => !v.building).reduce((m, v) => Math.max(m, v.n), 0);
const roundsUsed = () => Math.max(Number(item.rounds) || 0, pendingN > latestDone() ? pendingBase + 1 : 0);
const approved = () => item.status === 'approved';
const editable = () => !approved() && sel === latestDone() && sel > 0;
const claudeSpec = () => cleanSpec(versions.find((v) => v.n === latestDone())?.spec ?? item.claudeSpec);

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
  bindControls();
  renderAll();
  schedulePoll();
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
  for (const el of document.querySelectorAll('#tweaks input, #tweaks button.cb__sw, #tweaks .cb__sw i')) {
    el.disabled = !editable();
  }
  $('tweaks').querySelector('.cb__ctl').classList.toggle('is-locked', !editable());
}

function currentSpec() {
  if (editable()) return hist.state;
  const v = versions.find((x) => x.n === sel);
  return cleanSpec(v?.spec, claudeSpec());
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
    if (v.building) {
      th.className = 'cb__wait';
      th.innerHTML = '<i class="ph-bold ph-hammer"></i>';
    } else {
      const c = document.createElement('canvas');
      c.width = c.height = 88;
      th.append(c);
      createViewer(c, { interactive: false }).setSpec(cleanSpec(v.n === latestDone() && editable() ? hist.state : v.spec));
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
  $('roundsNote').textContent = `Rounds used: ${roundsUsed()} of ${MAX_ROUNDS}.`;
}

function select(n) {
  const v = allVersions().find((x) => x.n === n);
  if (!v) return;
  sel = n;
  renderAll();
}

function renderTweaks() {
  const s = currentSpec();
  const claude = claudeSpec();
  viewer.setSpec(s);
  $('size').value = s.size; $('h').value = s.h; $('t').value = s.t;
  $('oSize').textContent = FMT.size(s.size); $('oH').textContent = FMT.h(s.h); $('oT').textContent = FMT.t(s.t);
  for (const c of ['main', 'trim']) {
    const box = document.querySelector(`.cb__color[data-c="${c}"]`);
    box.querySelectorAll('.cb__sw i').forEach((i) => i.setAttribute('aria-pressed', String(i.dataset.c === s[c])));
    box.querySelector('input[type=color]').value = s[c];
    const txt = box.querySelector('input[type=text]');
    if (document.activeElement !== txt) { txt.value = s[c]; txt.classList.remove('bad'); }
  }
  const ed = editable();
  const diff = ed ? changedKeys(s, claude) : [];
  document.querySelectorAll('.cb__rv').forEach((b) => {
    const k = b.dataset.k;
    const on = diff.includes(k);
    b.hidden = !on;
    if (on) b.textContent = `Back to Claude's pick (${FMT[k](claude[k])})`;
  });
  $('resetAll').hidden = !(ed && diff.length >= 2);
  $('undo').disabled = !ed || !hist.canUndo;
  $('redo').disabled = !ed || !hist.canRedo;
  $('oldNote').hidden = ed || approved() || !sel;
  const building = allVersions().find((v) => v.n === sel)?.building;
  $('building').hidden = !building;
  const label = sel ? 'v' + sel : '';
  $('tag').textContent = !ed ? `${label}${approved() ? ', approved' : ', older version'}` : diff.length ? `${label} with ${diff.length} of your tweaks` : `${label}, Claude's version`;
}

function renderAsk() {
  const left = roundsLeft(roundsUsed());
  const has = !!($('msg').value.trim() || images.length);
  const done = approved();
  $('rounds').textContent = `Rounds used: ${roundsUsed()} of ${MAX_ROUNDS}`;
  const ap = $('approve'), sd = $('send');
  ap.textContent = sel ? `Approve v${latestDone() || sel}` : 'Approve';
  sd.hidden = !has;
  ap.classList.toggle('btn--green', !has);
  ap.classList.toggle('is-secondary', has);
  sd.classList.toggle('btn--green', has);
  ap.disabled = done || busy || !latestDone();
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

function bindControls() {
  for (const k of ['size', 'h', 't']) {
    const el = $(k);
    el.addEventListener('input', () => { if (!editable()) return; dragStart(); hist.set({ [k]: +el.value }); renderAll(); });
    el.addEventListener('change', dragEnd);
  }
  for (const c of ['main', 'trim']) {
    const box = document.querySelector(`.cb__color[data-c="${c}"]`);
    const sw = box.querySelector('.cb__sw');
    for (const col of PRESETS[c]) {
      const i = document.createElement('i');
      i.dataset.c = col;
      i.style.background = col;
      i.title = col;
      i.role = 'button';
      i.tabIndex = 0;
      const pick = () => { if (editable()) { hist.change({ [c]: col }); afterEdit(); } };
      i.onclick = pick;
      i.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
      sw.append(i);
    }
    const color = box.querySelector('input[type=color]');
    color.addEventListener('input', () => { if (!editable()) return; dragStart(); hist.set({ [c]: color.value }); renderAll(); });
    color.addEventListener('change', dragEnd);
    const txt = box.querySelector('input[type=text]');
    txt.addEventListener('input', () => txt.classList.toggle('bad', !normalizeHex(txt.value)));
    txt.addEventListener('change', () => {
      const v = normalizeHex(txt.value);
      if (v && editable()) { hist.change({ [c]: v }); afterEdit(); } else { txt.value = currentSpec()[c]; txt.classList.remove('bad'); }
    });
  }
  document.querySelectorAll('.cb__rv').forEach((b) => (b.onclick = () => { hist.change({ [b.dataset.k]: claudeSpec()[b.dataset.k] }); afterEdit(); }));
  $('resetAll').onclick = () => { hist.change(claudeSpec()); afterEdit(); };
  $('undo').onclick = () => { hist.undo(); afterEdit(); };
  $('redo').onclick = () => { hist.redo(); afterEdit(); };
  $('toLatest').onclick = () => select(latestDone());
  addEventListener('keydown', (e) => {
    const t = e.target.tagName;
    if (!e.ctrlKey && !e.metaKey) return;
    if (t === 'TEXTAREA' || (t === 'INPUT' && e.target.type === 'text')) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); $('undo').click(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); $('redo').click(); }
  });
  $('views').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    $('views').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    viewer.setView(b.dataset.v);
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
