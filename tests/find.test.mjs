import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodePlayerDoc, isImageUrl, playerKey, previewSlugsFor, previewTitle, safeUrl, statusText } from '../site/cosmetics/find/logic.js';

const str = (stringValue) => ({ stringValue });
const doc = (items) => ({
  fields: {
    player: str('ImMijo'),
    items: { arrayValue: { values: items.map((fields) => ({ mapValue: { fields } })) } },
  },
});

test('playerKey matches any capitalization and folds Bedrock names', () => {
  assert.equal(playerKey('ImMijo'), 'immijo');
  assert.equal(playerKey('  IMMIJO '), 'immijo');
  assert.equal(playerKey('.Some Guy'), 'some_guy');
  assert.equal(playerKey('../items/abc'), 'items_abc');
  assert.equal(playerKey(''), '');
  assert.equal(playerKey(null), '');
});

test('decodePlayerDoc reads the player doc and keeps only known fields', () => {
  const d = decodePlayerDoc(doc([
    {
      name: str('Samurai Kabuto'), status: str('approved'), version: { integerValue: '3' },
      previewUrl: str('https://mc.sirbepy.dev/preview/immijo_helmet/final.png'), building: { booleanValue: false },
      k: str('SECRETKEY'),
    },
    { name: str('Chestplate'), status: str('active'), version: { integerValue: '0' }, previewUrl: str(''), building: { booleanValue: true } },
  ]));
  assert.equal(d.player, 'ImMijo');
  assert.deepEqual(d.items[0], { name: 'Samurai Kabuto', status: 'approved', version: 3, previewUrl: 'https://mc.sirbepy.dev/preview/immijo_helmet/final.png', building: false });
  assert.deepEqual(d.items[1], { name: 'Chestplate', status: 'active', version: 0, previewUrl: '', building: true });
  // A key that somehow lands in the doc is dropped, never rendered.
  assert.ok(!JSON.stringify(d).includes('SECRETKEY'));
});

test('decodePlayerDoc survives a missing or odd doc', () => {
  assert.deepEqual(decodePlayerDoc(null), { player: '', items: [] });
  assert.deepEqual(decodePlayerDoc({ fields: {} }), { player: '', items: [] });
  const d = decodePlayerDoc(doc([{ status: str('weird') }]));
  assert.deepEqual(d.items, [{ name: 'Unnamed cosmetic', status: 'active', version: 0, previewUrl: '', building: false }]);
});

test('safeUrl only lets https and site-relative links through', () => {
  assert.equal(safeUrl('https://a.b/c.png'), 'https://a.b/c.png');
  assert.equal(safeUrl('/preview/x/'), '/preview/x/');
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl('data:image/png;base64,AAAA'), '');
  assert.equal(safeUrl('//evil.example/x'), '');
  assert.equal(safeUrl('/\\evil.example/x'), '');
  assert.equal(safeUrl('http://insecure.example/x'), '');
  assert.equal(safeUrl(undefined), '');
});

test('isImageUrl and statusText', () => {
  assert.ok(isImageUrl('https://x/a.PNG?v=2'));
  assert.ok(!isImageUrl('https://x/preview/immijo_helmet/'));
  assert.equal(statusText({ status: 'approved', version: 2 }), 'Approved');
  assert.equal(statusText({ status: 'active', version: 2 }), 'Active');
  assert.equal(statusText({ status: 'active', version: 0 }), 'Waiting for Claude');
});

test('previewSlugsFor finds only that player\'s preview folders', () => {
  const html = '<a href="coffiebagsupreme_scythe/">x</a><a href="immijo_chestplate/">x</a><a href="immijo_helmet/">x</a><a href="../">back</a><a href="immijo_helmet/">dup</a>';
  assert.deepEqual(previewSlugsFor(html, 'immijo'), ['immijo_chestplate', 'immijo_helmet']);
  assert.deepEqual(previewSlugsFor(html, 'immi'), []);
  assert.deepEqual(previewSlugsFor(html, ''), []);
  assert.equal(previewTitle('immijo_helmet'), 'helmet');
});

test('the real /preview/ index lists ImMijo\'s pages', () => {
  const html = readFileSync(new URL('../site/preview/index.html', import.meta.url), 'utf8');
  assert.ok(previewSlugsFor(html, 'immijo').includes('immijo_helmet'));
});

test('the lookup never touches an item key or the items collection', () => {
  for (const f of ['find.js', 'logic.js', 'index.html']) {
    const src = readFileSync(new URL(`../site/cosmetics/find/${f}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    assert.ok(!/\bitems\//.test(src), `${f} must not read the items collection`);
    assert.ok(!/[?&]k=/.test(src), `${f} must not build an edit link`);
  }
});

test('firestore rules: players are readable by exact name only, never written, items stay unlisted', () => {
  const rules = readFileSync(new URL('../firebase/firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /match \/players\/\{p\} \{\s*allow get: if true;\s*allow list, write: if false;\s*\}/);
  assert.match(rules, /match \/items\/\{k\} \{\s*allow get: if true;\s*allow list: if false;/);
});

test('the site links to the lookup from home and from the builder page', () => {
  const home = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  const builder = readFileSync(new URL('../site/cosmetics/index.html', import.meta.url), 'utf8');
  assert.match(home, /href="cosmetics\/find\/"/);
  assert.match(builder, /href="find\/"/);
});
