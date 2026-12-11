// Pure logic for the cosmetic brief builder: no DOM, no network, so node can test it.

export const MAX_ROUNDS = 5;
export const MAX_IMAGES = 5;
export const MAX_TEXT = 4000;
// Same numbers as firebase/firestore.rules. Keep both in step.
export const MAX_IMAGE_CHARS = 180000;
export const MAX_TOTAL_CHARS = 900000;

export const RANGES = {
  size: { min: 50, max: 150 },
  h: { min: -20, max: 20 },
  t: { min: -30, max: 30 },
};

export const DEFAULT_SPEC = { size: 100, h: 0, t: 0, main: '#7a1f24', trim: '#f5c35b' };

const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (v) => typeof v === 'string' && HEX.test(v);

/** Expands #abc, adds a missing #, lowercases. Returns null when it is not a colour. */
export function normalizeHex(v) {
  if (typeof v !== 'string') return null;
  let s = v.trim().toLowerCase();
  if (!s.startsWith('#')) s = '#' + s;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + [...s.slice(1)].map((c) => c + c).join('');
  return HEX.test(s) ? s : null;
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Coerces anything into a valid spec, filling gaps from `base`. */
export function cleanSpec(spec, base = DEFAULT_SPEC) {
  const s = spec && typeof spec === 'object' ? spec : {};
  const out = {};
  for (const k of Object.keys(RANGES)) {
    const n = Number(s[k]);
    out[k] = Number.isFinite(n) ? Math.round(clamp(n, RANGES[k].min, RANGES[k].max)) : base[k];
  }
  for (const k of ['main', 'trim']) out[k] = normalizeHex(s[k]) || base[k];
  return out;
}

export const sameSpec = (a, b) => Object.keys(DEFAULT_SPEC).every((k) => a[k] === b[k]);

/** Keys where `spec` differs from Claude's pick. */
export function changedKeys(spec, claude) {
  return Object.keys(DEFAULT_SPEC).filter((k) => spec[k] !== claude[k]);
}

/**
 * Undo/redo for slider and colour edits. A drag is one step: call `begin()` on pointer-down
 * (snapshots once) and `set()` while dragging. A one-shot edit (swatch, revert) uses `change()`.
 */
export function createHistory(initial) {
  let cur = { ...initial };
  let past = [];
  let future = [];
  let pending = false;
  return {
    get state() { return cur; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    begin() {
      if (pending) return;
      past.push({ ...cur });
      future = [];
      pending = true;
    },
    end() { pending = false; },
    set(patch) { cur = { ...cur, ...patch }; return cur; },
    change(patch) {
      const next = { ...cur, ...patch };
      if (sameSpec(next, cur)) return cur;
      past.push({ ...cur });
      future = [];
      cur = next;
      return cur;
    },
    undo() {
      if (!past.length) return cur;
      future.push({ ...cur });
      cur = past.pop();
      return cur;
    },
    /** Forget the newest undo step without offering it as a redo (a drag that changed nothing). */
    dropLast() { past.pop(); },
    redo() {
      if (!future.length) return cur;
      past.push({ ...cur });
      cur = future.pop();
      return cur;
    },
    /** Replace the whole state without making an undo step (a new version arrived). */
    reset(next) { cur = { ...next }; past = []; future = []; pending = false; },
  };
}

/**
 * Collapses an `end()`ed drag that changed nothing so it does not leave an empty undo step.
 */
export function dropNoopStep(h, before) {
  if (sameSpec(h.state, before) && h.canUndo) h.dropLast();
}

export const roundsLeft = (rounds) => Math.max(0, MAX_ROUNDS - (Number(rounds) || 0));

/** Why a request cannot be sent, or null when it can. */
export function validateRequest({ text = '', images = [], approve = false, rounds = 0 }) {
  if (approve) return null;
  const t = String(text).trim();
  if (!t && !images.length) return 'Write what to change or add an image.';
  if (t.length > MAX_TEXT) return `Keep it under ${MAX_TEXT} characters.`;
  if (images.length > MAX_IMAGES) return `At most ${MAX_IMAGES} images.`;
  let total = 0;
  for (const im of images) {
    if (typeof im !== 'string' || !im.startsWith('data:image/')) return 'One image could not be read.';
    if (im.length > MAX_IMAGE_CHARS) return 'One image is too big.';
    total += im.length;
  }
  if (total > MAX_TOTAL_CHARS) return 'The images are too big together.';
  if (roundsLeft(rounds) === 0) return `All ${MAX_ROUNDS} rounds are used.`;
  return null;
}

/** Fit a w x h image inside `max` px on its longest side, never upscaling. */
export function fitSize(w, h, max) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** The secret id from ?k=. Rejects anything that is not a plain token. */
export function parseKey(search) {
  const k = new URLSearchParams(search).get('k');
  return k && /^[A-Za-z0-9_-]{8,64}$/.test(k) ? k : null;
}

export function newId() {
  const a = new Uint8Array(10);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Orders versions newest first and marks which one is still building. */
export function sortVersions(list) {
  return [...list].sort((a, b) => b.n - a.n);
}
