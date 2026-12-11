import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COLOR_KEYS, DEFAULT_SPEC, MAX_IMAGE_CHARS, MAX_ROUNDS, MAX_TOTAL_CHARS, RECOMMENDED_ROUNDS, changedKeys, cleanSpec, createHistory,
  dropNoopStep, fitSize, hexToHsv, hsvToHex, isFirstBuild, modelFor, normalizeHex, parseKey, roundsLeft, seamOf, sortVersions,
  validateRequest,
} from '../site/cosmetics/logic.js';

const img = (n) => 'data:image/jpeg;base64,' + 'A'.repeat(n);

test('normalizeHex accepts short, bare and uppercase colours and rejects junk', () => {
  assert.equal(normalizeHex('#ABC'), '#aabbcc');
  assert.equal(normalizeHex('7a1f24'), '#7a1f24');
  assert.equal(normalizeHex(' #F5C35B '), '#f5c35b');
  assert.equal(normalizeHex('#12345'), null);
  assert.equal(normalizeHex('red'), null);
  assert.equal(normalizeHex(5), null);
});

test('cleanSpec clamps ranges and falls back for bad colours', () => {
  const s = cleanSpec({ size: 500, h: -99, t: 'x', main: 'nope', trim: '#fff' });
  assert.deepEqual(s, { ...DEFAULT_SPEC, size: 150, h: -20, t: 0, trim: '#ffffff' });
  assert.deepEqual(cleanSpec(null), DEFAULT_SPEC);
});

test('cleanSpec fills the optional colours, and a spec without a seam gets half its own main', () => {
  assert.equal(seamOf(DEFAULT_SPEC.main), DEFAULT_SPEC.seam);
  assert.equal(seamOf('#1a1a1f'), '#0d0d10');
  // An item stored before seam/cord/teeth existed: its own dark main, not the default red's seam.
  const old = cleanSpec({ size: 100, h: 0, t: 0, main: '#1a1a1f', trim: '#d4af37' });
  assert.equal(old.seam, '#0d0d10');
  assert.equal(old.cord, DEFAULT_SPEC.cord);
  assert.equal(old.teeth, DEFAULT_SPEC.teeth);
  // Tweaks that never saved a seam follow Claude's pick rather than recomputing it.
  assert.equal(cleanSpec({ main: '#ffffff' }, { ...old }).seam, old.seam);
  assert.equal(cleanSpec({ seam: '#abc' }).seam, '#aabbcc');
  assert.deepEqual(COLOR_KEYS, ['main', 'trim', 'seam', 'cord', 'teeth']);
});

test('changedKeys lists only properties that differ from Claude\'s pick', () => {
  const claude = { ...DEFAULT_SPEC };
  assert.deepEqual(changedKeys(claude, claude), []);
  assert.deepEqual(changedKeys({ ...claude, size: 110, trim: '#000000' }, claude), ['size', 'trim']);
});

test('history: change, undo, redo', () => {
  const h = createHistory(DEFAULT_SPEC);
  h.change({ size: 120 });
  h.change({ main: '#112233' });
  assert.equal(h.state.size, 120);
  h.undo();
  assert.equal(h.state.main, DEFAULT_SPEC.main);
  assert.equal(h.state.size, 120);
  h.undo();
  assert.equal(h.state.size, 100);
  assert.equal(h.canUndo, false);
  h.redo();
  assert.equal(h.state.size, 120);
  assert.equal(h.canRedo, true);
});

test('history: a new edit clears redo, and an unchanged edit makes no step', () => {
  const h = createHistory(DEFAULT_SPEC);
  h.change({ size: 120 });
  h.undo();
  h.change({ size: 130 });
  assert.equal(h.canRedo, false);
  h.change({ size: 130 });
  h.undo();
  assert.equal(h.state.size, 100);
});

test('history: a slider drag is one undo step', () => {
  const h = createHistory(DEFAULT_SPEC);
  h.begin();
  h.set({ size: 101 });
  h.set({ size: 110 });
  h.set({ size: 125 });
  h.end();
  assert.equal(h.state.size, 125);
  h.undo();
  assert.equal(h.state.size, 100);
  assert.equal(h.canUndo, false);
});

test('history: a drag that ends where it began leaves no step', () => {
  const h = createHistory(DEFAULT_SPEC);
  h.begin();
  h.end();
  dropNoopStep(h, DEFAULT_SPEC);
  assert.equal(h.canUndo, false);
  assert.equal(h.canRedo, false);
});

test('history: reset to Claude\'s pick is undoable via change()', () => {
  const claude = { ...DEFAULT_SPEC };
  const h = createHistory({ ...claude, size: 130, trim: '#000000' });
  h.change({ ...claude });
  assert.deepEqual(changedKeys(h.state, claude), []);
  h.undo();
  assert.deepEqual(changedKeys(h.state, claude), ['size', 'trim']);
});

test('history.reset swaps state and drops undo/redo', () => {
  const h = createHistory(DEFAULT_SPEC);
  h.change({ size: 120 });
  h.reset({ ...DEFAULT_SPEC, t: 5 });
  assert.equal(h.canUndo, false);
  assert.equal(h.state.t, 5);
});

test('validateRequest: approve needs nothing, send needs text or an image', () => {
  assert.equal(validateRequest({ approve: true }), null);
  assert.match(validateRequest({ text: '  ' }), /Write what/);
  assert.equal(validateRequest({ text: 'taller crest' }), null);
  assert.equal(validateRequest({ images: [img(100)] }), null);
});

test('validateRequest: size limits', () => {
  assert.match(validateRequest({ text: 'x'.repeat(4001) }), /4000/);
  assert.match(validateRequest({ images: Array(6).fill(img(10)) }), /At most 5/);
  assert.match(validateRequest({ images: [img(MAX_IMAGE_CHARS)] }), /too big/);
  const big = img(MAX_IMAGE_CHARS - 100);
  assert.equal(MAX_IMAGE_CHARS * 5 <= MAX_TOTAL_CHARS, true);
  assert.equal(validateRequest({ images: Array(5).fill(big) }), null);
  assert.match(validateRequest({ images: ['http://x/y.png'] }), /could not be read/);
});

test('validateRequest: stops at the round cap', () => {
  assert.equal(MAX_ROUNDS, 8);
  assert.equal(RECOMMENDED_ROUNDS, 5);
  assert.equal(roundsLeft(3), 5);
  assert.equal(roundsLeft(20), 0);
  assert.equal(validateRequest({ text: 'hi', rounds: 7 }), null);
  assert.match(validateRequest({ text: 'hi', rounds: 8 }), /All 8 rounds are used/);
  assert.equal(validateRequest({ approve: true, rounds: 8 }), null);
});

test('colour picker maths round-trips', () => {
  for (const hex of ['#7a1f24', '#f5c35b', '#000000', '#ffffff', '#808080', '#12ab9f']) {
    assert.equal(hsvToHex(hexToHsv(hex)), hex);
  }
  const red = hexToHsv('#ff0000');
  assert.deepEqual([red.h, red.s, red.v], [0, 1, 1]);
  assert.equal(hsvToHex({ h: 120, s: 1, v: 1 }), '#00ff00');
});

test('modelFor prefers a version model, then the item model, then the name', () => {
  assert.equal(modelFor({ name: 'Samurai Kabuto' }, null), 'samurai-kabuto');
  assert.equal(modelFor({ name: 'Samurai Chestplate' }, null), 'samurai-chestplate-shogun');
  assert.equal(modelFor({ name: 'x', model: 'samurai-chestplate-lacing' }, null), 'samurai-chestplate-lacing');
  assert.equal(modelFor({ name: 'x', model: 'samurai-chestplate-lacing' }, { model: 'samurai-kabuto' }), 'samurai-kabuto');
  assert.equal(modelFor({ name: 'x', model: '../etc/passwd' }, { model: 'nope' }), 'samurai-kabuto');
});

test('isFirstBuild is only true while every version is still building', () => {
  assert.equal(isFirstBuild([]), false);
  assert.equal(isFirstBuild([{ building: true }]), true);
  assert.equal(isFirstBuild([{ building: true }, { building: false }]), false);
});

test('fitSize never upscales and keeps the aspect ratio', () => {
  assert.deepEqual(fitSize(100, 50, 800), { w: 100, h: 50 });
  assert.deepEqual(fitSize(1600, 800, 800), { w: 800, h: 400 });
});

test('parseKey only takes plain tokens', () => {
  assert.equal(parseKey('?k=abcdef0123456789'), 'abcdef0123456789');
  assert.equal(parseKey('?k=short'), null);
  assert.equal(parseKey('?k=../../etc/passwd'), null);
  assert.equal(parseKey(''), null);
});

test('sortVersions puts the newest first', () => {
  assert.deepEqual(sortVersions([{ n: 1 }, { n: 3 }, { n: 2 }]).map((v) => v.n), [3, 2, 1]);
});

// The client lets Approve through at 8 of 8 rounds (validateRequest above), so the rules'
// round cap must not reject the approve request. There is no rules emulator in this repo.
test('firestore rules: a spec needs the five core keys and allows exactly the optional colours', () => {
  const rules = readFileSync(new URL('../firebase/firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /hasAll\(\['size', 'h', 't', 'main', 'trim'\]\)/);
  assert.match(rules, /hasOnly\(\['size', 'h', 't', 'main', 'trim', 'seam', 'cord', 'teeth'\]\)/);
  for (const k of COLOR_KEYS.filter((c) => !['main', 'trim'].includes(c))) assert.match(rules, new RegExp(`optHex\\(s, '${k}'\\)`));
});

test('firestore rules: the round cap matches MAX_ROUNDS and exempts the approve request', () => {
  const rules = readFileSync(new URL('../firebase/firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, new RegExp(`get\\('approve', false\\) == true\\s*\\|\\|[^;]*\\.data\\.rounds < ${MAX_ROUNDS}\\b`));
});
