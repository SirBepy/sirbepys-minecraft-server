// Geometry for the cosmetic builder: the real cosmetic cubes plus a plain player to wear them on.
// Pure (no DOM, no GL) so node can test it. Models are authored in the game's head-pivot frame
// (x right as seen from the front, y DOWN, front of the face is -z, head box -4..4 x -8..0 x -4..4,
// one unit = one model pixel); every point is flipped to y-up/z-toward-viewer on the way out, which is
// a rotation, so winding and handedness are preserved.

export const VERT = 12; // x y z, r g b, u v, shade, nx ny nz

// ---------- small maths ----------
const rad = (d) => (d * Math.PI) / 180;
const toWorld = (p) => [p[0], -p[1], -p[2]];

function rotXYZ(p, o, [rx, ry, rz]) {
  let [x, y, z] = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
  if (rx) { const c = Math.cos(rad(rx)), s = Math.sin(rad(rx)); [y, z] = [y * c - z * s, y * s + z * c]; }
  if (ry) { const c = Math.cos(rad(ry)), s = Math.sin(rad(ry)); [x, z] = [x * c + z * s, -x * s + z * c]; }
  if (rz) { const c = Math.cos(rad(rz)), s = Math.sin(rad(rz)); [x, y] = [x * c - y * s, x * s + y * c]; }
  return [x + o[0], y + o[1], z + o[2]];
}

/** Game-style face shading by world normal: top 1, bottom .5, x sides .6, z sides .8. */
export function faceShade([x, y, z]) {
  return 0.6 * x * x + 0.8 * z * z + (y >= 0 ? 1 : 0.5) * y * y;
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
export const rgbToHex = (c) => '#' + c.map((v) => clamp255(v).toString(16).padStart(2, '0')).join('');

/** Material name -> [r,g,b] 0..255. main = the lacquer family, trim = the gold family. */
export function palette(spec) {
  const main = hexToRgb(spec.main);
  const trim = hexToRgb(spec.trim);
  return {
    lacquer: main,
    lacquer_hi: main.map((c) => clamp255(c * 1.3 + 14)),
    gold: trim,
    gold_dark: trim.map((c) => clamp255(c * 0.72)),
    cord: hexToRgb(spec.cord || '#620a16'),
    teeth: hexToRgb(spec.teeth || '#e8e0c8'),
    dark_seam: hexToRgb(spec.seam || rgbToHex(main.map((c) => clamp255(c * 0.5)))),
  };
}

// ---------- quads ----------
// A face is {pts:[4 world points], n:[world normal], tag, uv?:[4 [u,v]], col?:[r,g,b] 0..1}.

const CORNER = (a, b) => [
  [a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]],
  [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]],
];
// Corner indices per face of a cuboid (head frame), with the frame's outward normal.
const CUBE_FACES = [
  { n: [0, 0, -1], i: [0, 1, 2, 3] }, // front (-z)
  { n: [0, 0, 1], i: [5, 4, 7, 6] }, // back
  { n: [-1, 0, 0], i: [4, 0, 3, 7] }, // -x
  { n: [1, 0, 0], i: [1, 5, 6, 2] }, // +x
  { n: [0, -1, 0], i: [4, 5, 1, 0] }, // top (-y)
  { n: [0, 1, 0], i: [3, 2, 6, 7] }, // bottom
];

/** Linear part of a head-frame transform applied to a direction, returned as a world unit vector. */
function dirToWorld(xf, n) {
  const base = xf([0, 0, 0]);
  const tip = xf(n);
  return toWorldVec([tip[0] - base[0], tip[1] - base[1], tip[2] - base[2]]);
}

/** Faces of one plain-coloured cuboid, rotated about `rot.o` and moved by `xf`. */
export function cuboidFaces(el, xf, color, tag) {
  const cs = CORNER(el.f, el.t).map((p) => xf(el.r ? rotXYZ(p, el.r.o, el.r.a) : p));
  return CUBE_FACES.map((f) => ({
    pts: f.i.map((k) => toWorld(cs[k])),
    n: dirToWorld(xf, el.r ? rotXYZ(f.n, [0, 0, 0], el.r.a) : f.n),
    tag,
    col: color,
  }));
}
const toWorldVec = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, -v[1] / l, -v[2] / l];
};

/**
 * Cosmetic parts as faces. The spec's size/height/tilt move the whole cosmetic about `pivot`
 * (head-frame point) the way the game's per-item scale and offset would.
 */
export function cosmeticTransform(spec, pivot) {
  const s = spec.size / 100;
  const c = Math.cos(rad(spec.t)), sn = Math.sin(rad(spec.t));
  const lift = -spec.h * 0.35; // head frame is y-down
  return (p) => {
    let x = (p[0] - pivot[0]) * s, y = (p[1] - pivot[1]) * s, z = (p[2] - pivot[2]) * s;
    [x, y] = [x * c - y * sn, x * sn + y * c];
    return [x + pivot[0], y + pivot[1] + lift, z + pivot[2]];
  };
}

export const HEAD_PIVOT = [0, -4, 0];
export const BODY_PIVOT = [0, 6, 0];

// A depth buffer cannot order two coplanar faces, so they flicker. The authored parts have a few
// (stepped bowls, laced lames sharing a plane), and the game itself breaks the tie arbitrarily.
// Growing every part by a hair more than the one before it makes the later part win, always, the
// way a painter would; 0.0004 px is far above depth precision at the camera distances used here and
// far below anything visible.
export const TIE_BREAK = 0.0004;
export const UV_INSET = 0.05; // texels

export function headFaces(model, spec) {
  const pal = palette(spec);
  const xf = cosmeticTransform(spec, HEAD_PIVOT);
  const faces = [];
  model.parts.forEach((el, i) => {
    const lo = [0, 1, 2].map((k) => Math.min(el.f[k], el.t[k]) - (i + 1) * TIE_BREAK);
    const hi = [0, 1, 2].map((k) => Math.max(el.f[k], el.t[k]) + (i + 1) * TIE_BREAK);
    const c = pal[el.m].map((v) => v / 255);
    faces.push(...cuboidFaces({ ...el, f: lo, t: hi }, xf, c, 'p' + i));
  });
  return faces;
}

// ---------- textured boxes (the player and the armor sheet) ----------

/**
 * A cuboid in the usual skin layout. `u,v` is the box's texture origin, `w,h,d` its unflated size in
 * texels; `grow` inflates the geometry (armor sits 1 px outside the body). `mirror` is the left arm
 * reusing the right arm's texels.
 */
export function texBoxFaces({ min, max, u, v, w, h, d, grow = 0, mirror = false, texW, texH, tag, xf = (p) => p }) {
  const a = [min[0] - grow, min[1] - grow, min[2] - grow];
  const b = [max[0] + grow, max[1] + grow, max[2] + grow];
  const [x0, y0, z0] = a, [x1, y1, z1] = b;
  const reg = (rx, ry, rw, rh, flip) => {
    // Pulled in by a hair: NEAREST sampling exactly on a region's border can land on the neighbouring
    // region, and where that one is opaque and this one empty (the top and bottom of armor boxes) the
    // border shows up as a dotted outline floating around the model.
    const l = (rx + UV_INSET) / texW, r = (rx + rw - UV_INSET) / texW, t = (ry + UV_INSET) / texH, bt = (ry + rh - UV_INSET) / texH;
    return flip ? [[r, t], [l, t], [l, bt], [r, bt]] : [[l, t], [r, t], [r, bt], [l, bt]];
  };
  const m = mirror;
  const faces = [
    { n: [0, 0, -1], p: [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], uv: reg(u + d, v + d, w, h, m) },
    { n: [0, 0, 1], p: [[x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1]], uv: reg(u + 2 * d + w, v + d, w, h, m) },
    { n: [-1, 0, 0], p: [[x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1]], uv: m ? reg(u + d + w, v + d, d, h, true) : reg(u, v + d, d, h, false) },
    { n: [1, 0, 0], p: [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], uv: m ? reg(u, v + d, d, h, true) : reg(u + d + w, v + d, d, h, false) },
    { n: [0, -1, 0], p: [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]], uv: reg(u + d, v, w, d, m) },
    { n: [0, 1, 0], p: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], uv: reg(u + d + w, v, w, d, m) },
  ];
  return faces.map((f) => ({ pts: f.p.map((p) => toWorld(xf(p))), n: dirToWorld(xf, f.n), uv: f.uv, tag }));
}

/**
 * The player's six boxes on the 64x64 skin layout. `slim` is the 3 px arm model (Alex); `layer2` is the
 * outer layer (hat, jacket, sleeves, pants), which the skin paints on its own rows.
 */
export function playerBoxes({ slim = false, layer2 = false } = {}) {
  const aw = slim ? 3 : 4;
  const base = [
    { name: 'head', min: [-4, -8, -4], max: [4, 0, 4], u: 0, v: 0, w: 8, h: 8, d: 8 },
    { name: 'body', min: [-4, 0, -2], max: [4, 12, 2], u: 16, v: 16, w: 8, h: 12, d: 4 },
    { name: 'rarm', min: [-4 - aw, 0, -2], max: [-4, 12, 2], u: 40, v: 16, w: aw, h: 12, d: 4 },
    { name: 'larm', min: [4, 0, -2], max: [4 + aw, 12, 2], u: 32, v: 48, w: aw, h: 12, d: 4 },
    { name: 'rleg', min: [-4, 12, -2], max: [0, 24, 2], u: 0, v: 16, w: 4, h: 12, d: 4 },
    { name: 'lleg', min: [0, 12, -2], max: [4, 24, 2], u: 16, v: 48, w: 4, h: 12, d: 4 },
  ];
  if (!layer2) return base;
  // Outer-layer texture origins; the geometry is the same box grown as in the game (the hat half a texel, jacket, sleeves and pants a quarter). Neighbouring
  // layers (jacket and sleeves, the two legs) share planes where they meet, so each grows a hair more
  // than the one before, like the helmet's parts.
  const uv2 = { head: [32, 0], body: [16, 32], rarm: [40, 32], larm: [48, 48], rleg: [0, 32], lleg: [0, 48] };
  return base.map((b, i) => ({ ...b, name: b.name + '2', u: uv2[b.name][0], v: uv2[b.name][1], grow: (b.name === 'head' ? 0.5 : 0.25) + (i + 1) * TIE_BREAK }));
}
export const PLAYER_BOXES = playerBoxes();

export function playerFaces({ slim = false, layers = true } = {}) {
  const boxes = [...playerBoxes({ slim }), ...(layers ? playerBoxes({ slim, layer2: true }) : [])];
  return boxes.flatMap((b) => texBoxFaces({ ...b, texW: 64, texH: 64, tag: 'skin:' + b.name }));
}

/** The worn chestplate layer: body and both arms, 1 px outside the skin (vanilla's armor inflate). */
export function armorFaces(spec) {
  const xf = cosmeticTransform(spec, BODY_PIVOT);
  const boxes = [
    { name: 'body', min: [-4, 0, -2], max: [4, 12, 2], u: 16, v: 16, w: 8, h: 12, d: 4 },
    { name: 'rarm', min: [-8, 0, -2], max: [-4, 12, 2], u: 40, v: 16, w: 4, h: 12, d: 4 },
    { name: 'larm', min: [4, 0, -2], max: [8, 12, 2], u: 40, v: 16, w: 4, h: 12, d: 4, mirror: true },
  ];
  // The shoulders overlap the body's armor by 2 px; later boxes grow a hair more so they win those planes.
  return boxes.flatMap((b, i) => texBoxFaces({ ...b, grow: 1 + i * TIE_BREAK, texW: 64, texH: 32, tag: 'armor:' + b.name, xf }));
}

// ---------- packing ----------

/** Flattens faces into triangle vertices (VERT floats each). Plain faces take f.col, textured f.uv. */
export function pack(faces) {
  const out = new Float32Array(faces.length * 6 * VERT);
  let o = 0;
  const put = (f, k) => {
    const p = f.pts[k];
    const c = f.col || [1, 1, 1];
    const uv = f.uv ? f.uv[k] : [0, 0];
    out[o++] = p[0]; out[o++] = p[1]; out[o++] = p[2];
    out[o++] = c[0]; out[o++] = c[1]; out[o++] = c[2];
    out[o++] = uv[0]; out[o++] = uv[1];
    out[o++] = f.shade;
    out[o++] = f.n[0]; out[o++] = f.n[1]; out[o++] = f.n[2];
  };
  for (const f of faces) {
    f.shade = faceShade(f.n);
    for (const k of [0, 1, 2, 0, 2, 3]) put(f, k);
  }
  return out;
}

// ---------- z-fighting check ----------

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Do two coplanar quads overlap by area once flattened along `axis`? (bounding boxes: all faces here are axis-aligned) */
function overlap2d(A, B, axis) {
  const [i, j] = [0, 1, 2].filter((k) => k !== axis);
  const box = (Q) => {
    const xs = Q.map((p) => p[i]), ys = Q.map((p) => p[j]);
    return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  };
  const a = box(A), b = box(B);
  const ox = Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
  const oy = Math.min(a[3], b[3]) - Math.max(a[2], b[2]);
  return ox > 0.01 && oy > 0.01;
}

/**
 * Pairs of faces from different elements that lie in the same plane with the same normal and overlap:
 * the pairs that flicker (z-fight) in any depth-buffered renderer. Only axis-aligned planes are tested
 * (rotated parts are too far from each other's planes to matter, and the checker stays exact).
 */
export function coplanarOverlaps(faces, eps = 0.02) {
  const flat = faces.filter((f) => {
    const n = f.n;
    return n.some((v) => Math.abs(Math.abs(v) - 1) < 1e-6);
  });
  const bad = [];
  for (let i = 0; i < flat.length; i++) {
    for (let j = i + 1; j < flat.length; j++) {
      const a = flat[i], b = flat[j];
      if (a.tag === b.tag || dot(a.n, b.n) < 0.999) continue;
      const axis = a.n.findIndex((v) => Math.abs(v) > 0.5);
      const da = dot(a.n, a.pts[0]), db = dot(b.n, b.pts[0]);
      if (Math.abs(da - db) > eps) continue;
      if (overlap2d(a.pts, b.pts, axis)) bad.push([a.tag, b.tag, axis, +da.toFixed(3)]);
    }
  }
  return bad;
}
