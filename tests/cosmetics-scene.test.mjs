import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_SPEC } from '../site/cosmetics/logic.js';
import {
  VERT, armorFaces, coplanarOverlaps, faceShade, headFaces, hexToRgb, pack, palette, playerBoxes, playerFaces, rgbToHex,
} from '../site/cosmetics/scene.js';

const kabuto = JSON.parse(readFileSync(new URL('../site/cosmetics/models/samurai-kabuto.json', import.meta.url), 'utf8'));
const materials = JSON.parse(readFileSync(new URL('../site/cosmetics/models/materials.json', import.meta.url), 'utf8'));

// Tie-break growth is 0.0004 px per part, so anything closer than 0.0002 would still flicker.
const EPS = 0.0002;
const SPECS = [DEFAULT_SPEC, { size: 140, h: 12, t: 20, main: '#2244aa', trim: '#ffffff' }, { size: 60, h: -20, t: -30, main: '#000000', trim: '#ff00ff' }];

test('the helmet model has parts and every material it names is exported', () => {
  assert.equal(kabuto.kind, 'head');
  assert.ok(kabuto.parts.length > 20);
  for (const p of kabuto.parts) assert.ok(materials.includes(p.m), p.m);
});

test('the helmet has no coplanar overlapping faces, bare or on the player, at any tweak', () => {
  for (const spec of SPECS) {
    assert.deepEqual(coplanarOverlaps(headFaces(kabuto, spec), EPS), []);
    assert.deepEqual(coplanarOverlaps([...headFaces(kabuto, spec), ...playerFaces()], EPS), []);
  }
});

test('the chestplate layer has no coplanar overlapping faces on the player', () => {
  for (const spec of SPECS) {
    assert.deepEqual(coplanarOverlaps([...armorFaces(spec), ...playerFaces()], EPS), []);
  }
});

test('the player, classic and slim, with outer layers, has no coplanar overlaps and slim arms are narrower', () => {
  for (const slim of [false, true]) {
    assert.deepEqual(coplanarOverlaps(playerFaces({ slim }), EPS), []);
    assert.deepEqual(coplanarOverlaps([...armorFaces(DEFAULT_SPEC), ...playerFaces({ slim })], EPS), []);
    assert.deepEqual(coplanarOverlaps([...headFaces(kabuto, DEFAULT_SPEC), ...playerFaces({ slim })], EPS), []);
  }
  const width = (slim) => {
    const arm = playerBoxes({ slim }).find((b) => b.name === 'rarm');
    return arm.max[0] - arm.min[0];
  };
  assert.equal(width(false), 4);
  assert.equal(width(true), 3);
  assert.equal(playerFaces({ layers: false }).length * 2, playerFaces().length);
});

test('optional colours reach the palette, and the seam defaults to half of main', () => {
  const p = palette({ ...DEFAULT_SPEC, main: '#800000', seam: undefined, cord: '#112233', teeth: '#ffffff' });
  assert.deepEqual(p.dark_seam, [64, 0, 0]);
  assert.deepEqual(p.cord, [17, 34, 51]);
  assert.deepEqual(p.teeth, [255, 255, 255]);
  assert.deepEqual(palette({ ...DEFAULT_SPEC, seam: '#0a0b0c' }).dark_seam, [10, 11, 12]);
});

test('the checker does flag two coplanar faces (it is not vacuous)', () => {
  const quad = (tag) => ({ tag, n: [0, 0, 1], pts: [[0, 0, 5], [4, 0, 5], [4, 4, 5], [0, 4, 5]] });
  assert.equal(coplanarOverlaps([quad('a'), quad('b')], EPS).length, 1);
  assert.equal(coplanarOverlaps([quad('a'), quad('a')], EPS).length, 0);
});

test('size and height tweaks move the helmet', () => {
  const top = (spec) => Math.min(...headFaces(kabuto, spec).flatMap((f) => f.pts.map((p) => p[1])));
  const maxY = (spec) => Math.max(...headFaces(kabuto, spec).flatMap((f) => f.pts.map((p) => p[1])));
  assert.ok(maxY({ ...DEFAULT_SPEC, size: 150 }) - top({ ...DEFAULT_SPEC, size: 150 }) > maxY(DEFAULT_SPEC) - top(DEFAULT_SPEC));
  assert.notEqual(top({ ...DEFAULT_SPEC, h: 10 }), top(DEFAULT_SPEC));
});

test('pack writes VERT floats for 6 vertices per face with the game-style shade', () => {
  const faces = playerFaces();
  const data = pack(faces);
  assert.equal(data.length, faces.length * 6 * VERT);
  assert.equal(faceShade([0, 1, 0]), 1);
  assert.equal(faceShade([0, -1, 0]), 0.5);
  assert.ok(faceShade([1, 0, 0]) < faceShade([0, 0, 1]));
  assert.ok(data.every((v) => Number.isFinite(v)));
  const growth = (name) => { const b = playerBoxes().find((x) => x.name === name), o = playerBoxes({ layer2: true }).find((x) => x.name === name + '2'); return o.grow - (b.grow || 0); };
  assert.ok(growth('rarm') < 0.3 && growth('head') > 0.45);
});

test('textured faces sample inside their texture region, never on a texel border', () => {
  // On the border a NEAREST lookup bleeds into the neighbouring opaque row and draws dotted outlines on empty faces.
  const onBorder = (f) => f.uv.some(([u, v]) => Number.isInteger(+(u * 64).toFixed(6)) || Number.isInteger(+(v * 32).toFixed(6)));
  const faces = armorFaces(DEFAULT_SPEC).filter((f) => f.uv);
  assert.ok(faces.length > 0);
  assert.deepEqual(faces.filter(onBorder).length, 0);
});

test('player and armour faces wind clockwise seen from outside, which the viewer culls on', () => {
  for (const f of [...playerFaces({ layers: true }), ...armorFaces(DEFAULT_SPEC)]) {
    const [a, b, c] = f.pts;
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    assert.ok(cross[0] * f.n[0] + cross[1] * f.n[1] + cross[2] * f.n[2] < 0, f.tag);
  }
});

test('colours: hex <-> rgb and the spec palette tint the right materials', () => {
  assert.deepEqual(hexToRgb('#7a1f24'), [122, 31, 36]);
  assert.equal(rgbToHex([122, 31, 36]), '#7a1f24');
  const a = palette({ ...DEFAULT_SPEC, main: '#ff0000', trim: '#00ff00' });
  const b = palette({ ...DEFAULT_SPEC, main: '#0000ff', trim: '#00ff00' });
  assert.notDeepEqual(a.lacquer, b.lacquer);
  assert.deepEqual(a.gold, b.gold);
});
