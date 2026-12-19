// Data access. Real mode talks to Firestore over its REST API (no SDK, no Storage); mock mode
// keeps one fake item in memory so the page works without a backend (?mock=1 or no config).
import { firebaseConfig } from './firebase-config.js';
import { DEFAULT_SPEC, newId } from './logic.js';

const configured = !!(firebaseConfig.projectId && firebaseConfig.apiKey && !firebaseConfig.projectId.startsWith('YOUR_'));

export const isMock = () => !configured || new URLSearchParams(location.search).has('mock');

// ---------- Firestore typed-value codec ----------
function enc(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  return { mapValue: { fields: encFields(v) } };
}
const encFields = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, enc(v)]));

function dec(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return decFields(v.mapValue.fields || {});
  return null;
}
const decFields = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, dec(v)]));

// ---------- real Firestore ----------
function firestore() {
  const base = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`;
  const key = `key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  async function get(path) {
    const r = await fetch(`${base}/${path}?${key}`);
    if (r.status === 404) return null; // only a truly missing doc; a denial or outage must not read as "no such item"
    if (!r.ok) throw new Error('Firestore ' + r.status);
    return decFields((await r.json()).fields || {});
  }
  async function send(url, method, body) {
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: encFields(body) }) });
    if (!r.ok) throw new Error('Firestore ' + r.status);
  }
  return {
    async load(k) {
      const item = await get(`items/${k}`);
      if (!item) return null;
      const top = Math.max(Number(item.currentVersion) || 0, 0) + 1; // +1: a version still being built
      const got = await Promise.all(Array.from({ length: top }, (_, i) => get(`items/${k}/versions/${i + 1}`)));
      return { item, versions: got.filter(Boolean) };
    },
    saveTweaks: (k, tweaks) => send(`${base}/items/${k}?updateMask.fieldPaths=tweaks&${key}`, 'PATCH', { tweaks }),
    sendRequest: (k, req) => send(`${base}/items/${k}/requests?documentId=${newId()}&${key}`, 'POST', req),
    markApproved: (k) => send(`${base}/items/${k}?updateMask.fieldPaths=status&${key}`, 'PATCH', { status: 'approved' }),
  };
}

// ---------- mock ----------
function mock() {
  const claude = (o) => ({ ...DEFAULT_SPEC, ...o });
  const state = {
    item: {
      name: new URLSearchParams(location.search).get('name') || 'Samurai Kabuto', player: 'ImMijo', status: 'active', rounds: 3,
      claudeSpec: claude({ size: 100, h: 0 }), tweaks: claude({ size: 110, h: 4 }), currentVersion: 3,
    },
    versions: [
      { n: 1, note: 'First build', spec: claude({ size: 95 }), building: false },
      { n: 2, note: 'Gold trim', spec: claude({ size: 100, trim: '#d9a520' }), building: false },
      { n: 3, note: 'Bigger crest', spec: claude({ size: 100 }), building: false },
    ],
  };
  const delay = (v) => new Promise((r) => setTimeout(() => r(v), 120));
  return {
    load: () => delay(structuredClone(state)),
    async saveTweaks(_k, tweaks) { state.item.tweaks = tweaks; await delay(); },
    async sendRequest(_k, req) {
      if (req.approve) return delay();
      state.item.rounds += 1;
      const n = state.versions.length + 1;
      state.versions.push({ n, note: (req.text || 'Your images').slice(0, 40), spec: structuredClone(req.tweaks), building: true });
      state.item.currentVersion = n - 1;
      setTimeout(() => { // pretend Claude finished
        const v = state.versions.find((x) => x.n === n);
        v.building = false;
        state.item.currentVersion = n;
        state.item.claudeSpec = structuredClone(v.spec);
      }, 6000);
      await delay();
    },
    async markApproved() { state.item.status = 'approved'; await delay(); },
  };
}

export const createStore = () => (isMock() ? mock() : firestore());
