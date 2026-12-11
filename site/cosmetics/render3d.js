// WebGL viewer for the cosmetic builder. A real depth buffer (no painter's sort), the game's own cubes
// from scene.js, a plain player to wear them, drag to turn, wheel or pinch to zoom.
import {
  VERT, armorFaces, headFaces, pack, palette, playerFaces,
} from './scene.js';

const EDGE_ON = '0.3'; // cosine of the angle between the view ray and a face below which the face is dropped
const VS = `
attribute vec3 aPos; attribute vec3 aCol; attribute vec2 aUv; attribute float aShade; attribute vec3 aNrm;
uniform mat4 uView; uniform mat4 uProj;
varying vec3 vCol; varying vec2 vUv; varying float vShade; varying vec3 vPos; varying vec3 vNrm;
void main() {
  vCol = aCol; vUv = aUv; vShade = aShade;
  vec4 v = uView * vec4(aPos, 1.0);
  vPos = v.xyz;
  vNrm = (uView * vec4(aNrm, 0.0)).xyz;
  gl_Position = uProj * v;
}`;
// A face seen almost edge-on is under a pixel thick and rasterises as a dotted sliver floating
// beside the model (the skin's outer layer and the armor's rim at eye level), so those fragments go.
const FS = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vCol; varying vec2 vUv; varying float vShade; varying vec3 vPos; varying vec3 vNrm;
uniform sampler2D uTex; uniform float uUseTex;
void main() {
  if (abs(dot(normalize(vNrm), normalize(vPos))) < ${EDGE_ON}) discard;
  vec4 t = uUseTex > 0.5 ? texture2D(uTex, vUv) : vec4(1.0);
  if (t.a < 0.5) discard;
  gl_FragColor = vec4(t.rgb * vCol * (0.35 + 0.65 * vShade), 1.0);
}`;

// ---------- 4x4 column-major matrices ----------
function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function orbit(yaw, pitch, dist, target) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  // view = T(0,0,-dist) * Rx(pitch) * Ry(-yaw) * T(-target)
  const ry = [cy, 0, sy, 0, 0, 1, 0, 0, -sy, 0, cy, 0, 0, 0, 0, 1];
  const rx = [1, 0, 0, 0, 0, cp, -sp, 0, 0, sp, cp, 0, 0, 0, 0, 1];
  const t = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -target[0], -target[1], -target[2], 1];
  const d = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -dist, 1];
  return mul(d, mul(rx, mul(ry, t)));
}

/** Where the camera looks and how far it starts, by what is worn and whether the player shows. */
export function framing(kind, showPlayer) {
  if (kind === 'armor') return showPlayer ? { target: [0, -8, 0], dist: 96 } : { target: [0, -6, 0], dist: 62 };
  return showPlayer ? { target: [0, 4, 0], dist: 96 } : { target: [0, 5, 0], dist: 68 };
}

function loadImage(url) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('image ' + url));
    im.src = url;
  });
}

/** Loads a cosmetic's assets once: the head parts JSON, or the armor material map PNG. */
export async function loadModel(id, base = '') {
  if (id.startsWith('samurai-chestplate')) {
    const im = await loadImage(`${base}models/${id}.png`);
    const c = document.createElement('canvas');
    c.width = im.width; c.height = im.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(im, 0, 0);
    const [materials] = await Promise.all([fetch(`${base}models/materials.json`).then((r) => r.json())]);
    const map = g.getImageData(0, 0, c.width, c.height);
    const used = new Set();
    for (let i = 0; i < map.data.length; i += 4) if (map.data[i + 3] >= 128) used.add(materials[Math.round(map.data[i] / 32)]);
    return { kind: 'armor', id, map, materials, colors: colorKeys(used) };
  }
  const model = await fetch(`${base}models/${id}.json`).then((r) => r.json());
  return { kind: 'head', id, model, colors: colorKeys(new Set(model.parts.map((p) => p.m))) };
}

const MATERIAL_COLOR = { lacquer: 'main', lacquer_hi: 'main', dark_seam: 'seam', gold: 'trim', gold_dark: 'trim', cord: 'cord', teeth: 'teeth' };
/** The spec colours a model actually shows, so the page only offers swatches that change something. */
const colorKeys = (materials) => [...new Set([...materials].map((m) => MATERIAL_COLOR[m]).filter(Boolean))];

/** The armor sheet recoloured from the material map with the spec's palette. */
function armorCanvas(model, spec) {
  const pal = palette(spec);
  const { map, materials } = model;
  const c = document.createElement('canvas');
  c.width = map.width; c.height = map.height;
  const g = c.getContext('2d');
  const out = g.createImageData(map.width, map.height);
  for (let i = 0; i < map.data.length; i += 4) {
    if (map.data[i + 3] < 128) continue;
    const base = pal[materials[Math.round(map.data[i] / 32)]] || [255, 0, 255];
    const f = map.data[i + 1] / 100;
    out.data[i] = Math.min(255, base[0] * f);
    out.data[i + 1] = Math.min(255, base[1] * f);
    out.data[i + 2] = Math.min(255, base[2] * f);
    out.data[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  return c;
}

// ---------- the plain player's skin ----------
function skinCanvas() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const R = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  const SKIN = '#c08a64', HAIR = '#3a2716', SHIRT = '#2f9aa8', SHIRT2 = '#278391', PANTS = '#3a3f9a', SHOE = '#5a5a5e';
  // head: right, front, left, back at y 8; top and bottom at y 0
  R(SKIN, 0, 8, 32, 8); R(HAIR, 8, 0, 8, 8); R(SKIN, 16, 0, 8, 8);
  R(HAIR, 0, 8, 32, 2); R(HAIR, 24, 8, 8, 8); R(HAIR, 0, 8, 1, 4); R(HAIR, 15, 8, 1, 4); R(HAIR, 16, 8, 1, 4); R(HAIR, 23, 8, 1, 4);
  R('#fff', 9, 12, 2, 1); R('#fff', 13, 12, 2, 1); R('#4d56b3', 10, 12, 1, 1); R('#4d56b3', 13, 12, 1, 1);
  R('#8a4b3b', 11, 14, 2, 1);
  // body 16,16: right, front, left, back
  R(SHIRT, 16, 20, 24, 12); R(SHIRT, 20, 16, 16, 4); R(SHIRT2, 20, 28, 8, 1);
  // arms: right 40,16 and left 32,48
  for (const [x, y] of [[40, 16], [32, 48]]) {
    R(SKIN, x, y + 4, 16, 12); R(SKIN, x + 4, y, 8, 4); R(SHIRT, x, y + 4, 16, 4); R(SHIRT, x + 4, y, 4, 4);
  }
  // legs: right 0,16 and left 16,48
  for (const [x, y] of [[0, 16], [16, 48]]) {
    R(PANTS, x, y + 4, 16, 12); R(PANTS, x + 4, y, 8, 4); R(SHOE, x, y + 14, 16, 2); R(SHOE, x + 8, y, 4, 4);
  }
  return c;
}

// ---------- a real player's skin ----------

const SKIN_URL = (name) => `https://mc-heads.net/skin/${encodeURIComponent(name)}`; // the site's own skin/avatar host

/** Old 64x32 skins have no left limbs: mirror the right ones in, face by face, into the 64x64 layout. */
function mirrorLimb(g, sx, sy, dx, dy, w, d) {
  const flip = (x, y, dX, dY, rw, rh) => {
    g.save();
    g.translate(dX + rw, dY);
    g.scale(-1, 1);
    g.drawImage(g.canvas, x, y, rw, rh, 0, 0, rw, rh);
    g.restore();
  };
  const h = 12;
  flip(sx + d, sy, dx + d, dy, w, d); // top
  flip(sx + d + w, sy, dx + d + w, dy, w, d); // bottom
  flip(sx, sy + d, dx + d + w, dy + d, d, h); // right face becomes the left face
  flip(sx + d, sy + d, dx + d, dy + d, w, h); // front
  flip(sx + d + w, sy + d, dx, dy + d, d, h); // left face becomes the right face
  flip(sx + d * 2 + w, sy + d, dx + d * 2 + w, dy + d, w, h); // back
}

/** Fetches a player's skin by name: {canvas 64x64, slim}, or null when it cannot be had. */
export async function loadSkin(name) {
  if (!name) return null;
  try {
    const r = await fetch(SKIN_URL(name), { mode: 'cors' });
    if (!r.ok) return null;
    const bmp = await createImageBitmap(await r.blob());
    if (bmp.width !== 64 || (bmp.height !== 64 && bmp.height !== 32)) return null;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    if (bmp.height === 32) {
      mirrorLimb(g, 0, 16, 16, 48, 4, 4); // leg
      mirrorLimb(g, 40, 16, 32, 48, 4, 4); // arm
      // Old skins paint the hat area opaque (background colour); the game ignores it, so a solid slab must not be drawn.
      const hat = g.getImageData(32, 0, 32, 16).data;
      if (hat.every((v, i) => i % 4 !== 3 || v === 255)) g.clearRect(32, 0, 32, 16);
      return { canvas: c, slim: false };
    }
    // The slim model leaves the arm's last front column empty.
    const col = g.getImageData(47, 20, 1, 12).data;
    const slim = [3, 7, 11, 15, 19, 23, 27, 31, 35, 39, 43, 47].every((i) => col[i] === 0);
    return { canvas: c, slim };
  } catch { return null; }
}

/**
 * Draws the scene into `canvas`. `getModel()` hands over the loaded cosmetic once it is ready.
 * Interaction: drag turns, wheel/pinch zooms, double click resets.
 */
export function createViewer(canvas, { interactive = true, preserve = false, fixedSize = false } = {}) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, preserveDrawingBuffer: preserve });
  if (!gl) return null;
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const loc = {
    pos: gl.getAttribLocation(prog, 'aPos'), col: gl.getAttribLocation(prog, 'aCol'),
    uv: gl.getAttribLocation(prog, 'aUv'), shade: gl.getAttribLocation(prog, 'aShade'), nrm: gl.getAttribLocation(prog, 'aNrm'),
    view: gl.getUniformLocation(prog, 'uView'), proj: gl.getUniformLocation(prog, 'uProj'), tex: gl.getUniformLocation(prog, 'uTex'), useTex: gl.getUniformLocation(prog, 'uUseTex'),
  };
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);

  const mkTex = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const upload = (tex, source) => {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  };
  const skinTex = mkTex();
  upload(skinTex, skinCanvas());
  const armorTex = mkTex();
  const groups = { solid: { buf: gl.createBuffer(), n: 0 }, skin: { buf: gl.createBuffer(), n: 0 }, armor: { buf: gl.createBuffer(), n: 0 } };
  const fill = (g, faces) => {
    const data = pack(faces);
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    g.n = data.length / VERT;
  };
  fill(groups.skin, playerFaces());

  let model = null, spec = null, showPlayer = true;
  let yaw = -0.5, pitch = 0.17, zoom = 1;
  let raf = 0;

  function rebuild() {
    if (!model || !spec) return;
    if (model.kind === 'armor') {
      upload(armorTex, armorCanvas(model, spec));
      fill(groups.armor, armorFaces(spec));
      groups.solid.n = 0;
    } else {
      fill(groups.solid, headFaces(model.model, spec));
      groups.armor.n = 0;
    }
  }

  function resize() {
    if (fixedSize) return; // an offscreen thumbnail canvas keeps the size its owner gave it
    const r = canvas.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  function bind(g, tex) {
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
    const S = VERT * 4;
    for (const [l, n, off] of [[loc.pos, 3, 0], [loc.col, 3, 12], [loc.uv, 2, 24], [loc.shade, 1, 32], [loc.nrm, 3, 36]]) {
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, n, gl.FLOAT, false, S, off);
    }
    gl.uniform1f(loc.useTex, tex ? 1 : 0);
    if (tex) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc.tex, 0); }
    gl.drawArrays(gl.TRIANGLES, 0, g.n);
  }

  function draw() {
    raf = 0;
    resize();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!model) return;
    const fr = framing(model.kind, showPlayer);
    const aspect = canvas.width / canvas.height;
    // Keep the subject inside a narrow canvas: widen the distance when the view is portrait.
    const fit = aspect < 1 ? 1 / aspect : 1;
    gl.uniformMatrix4fv(loc.proj, false, new Float32Array(perspective(0.49, aspect, 8, 500)));
    gl.uniformMatrix4fv(loc.view, false, new Float32Array(orbit(yaw, pitch, fr.dist * fit * zoom, fr.target)));
    if (showPlayer) bind(groups.skin, skinTex);
    if (groups.solid.n) bind(groups.solid, null);
    if (groups.armor.n) bind(groups.armor, armorTex);
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(draw); };

  if (interactive) {
    const pts = new Map();
    let pinch = 0;
    canvas.addEventListener('pointerdown', (e) => { pts.set(e.pointerId, [e.clientX, e.clientY]); canvas.setPointerCapture(e.pointerId); pinch = 0; });
    canvas.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      const prev = pts.get(e.pointerId);
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 1) {
        yaw -= (e.clientX - prev[0]) * 0.011;
        pitch = Math.max(-0.9, Math.min(1.2, pitch - (e.clientY - prev[1]) * 0.008));
      } else if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) zoom = Math.max(0.3, Math.min(2.4, zoom * (pinch / d)));
        pinch = d;
      }
      schedule();
    });
    const up = (e) => { pts.delete(e.pointerId); pinch = 0; };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoom = Math.max(0.3, Math.min(2.4, zoom * Math.exp(e.deltaY * 0.0012)));
      schedule();
    }, { passive: false });
    canvas.addEventListener('dblclick', () => { yaw = -0.5; pitch = 0.17; zoom = 1; schedule(); });
  }
  if (!fixedSize) new ResizeObserver(schedule).observe(canvas);

  return {
    setModel(m) { model = m; rebuild(); schedule(); },
    setSpec(s) { spec = s; rebuild(); schedule(); },
    setPlayer(on) { showPlayer = on; schedule(); },
    /** A real skin ({canvas, slim} from loadSkin), or null for the plain default player. */
    setSkin(skin) {
      upload(skinTex, skin ? skin.canvas : skinCanvas());
      fill(groups.skin, playerFaces({ slim: !!skin?.slim }));
      schedule();
    },
    setCamera({ yaw: y, pitch: p, zoom: z }) { if (y !== undefined) yaw = y; if (p !== undefined) pitch = p; if (z !== undefined) zoom = z; schedule(); },
    get camera() { return { yaw, pitch, zoom }; },
    /** Synchronous redraw, so a thumbnail can be copied right after. */
    drawNow() { if (raf) cancelAnimationFrame(raf); draw(); },
  };
}
