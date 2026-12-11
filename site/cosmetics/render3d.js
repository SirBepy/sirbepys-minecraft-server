// Tiny orthographic box renderer on a 2D canvas (no libraries). Cosmetics here are cube-built like
// the in-game models, so a painter's-algorithm sort of box faces draws them correctly.

// +x right, +y up, +z toward the viewer's front. Units are model pixels; a head is 8 wide.
const IRON = '#2a2a2e';
const BONE = '#e8e4da';

function kabuto() {
  const b = [];
  const box = (cx, cy, cz, sx, sy, sz, col) => b.push({ c: [cx, cy, cz], s: [sx, sy, sz], col });
  box(0, 3.4, 0, 9, 5, 9, 'main'); // dome
  box(0, 6.4, 0, 7, 1.2, 7, 'main');
  box(0, 0.6, 0, 9.6, 1.4, 9.6, IRON); // headband
  box(0, 2.2, 4.7, 9.4, 0.7, 0.7, 'trim'); // brow trim
  box(0, 5.9, 4.6, 1.4, 2.4, 0.7, 'trim'); // front crest plate
  for (let i = 0; i < 5; i++) { // V horns rising from the brow
    for (const sx of [-1, 1]) box(sx * (2 + i * 1.15), 7.4 + i * 1.25, 3.2, 0.9, 1.5, 0.9, 'trim');
  }
  // neck guard: open at the front, three layers fanning out
  for (let i = 0; i < 3; i++) {
    const y = -0.5 - i * 1.5, w = 10.6 + i * 1.4, d = 3.5 + i * 1.2;
    box(0, y, -4.4 - i * 0.6, w, 1.3, 1.6, i === 2 ? 'trim' : IRON);
    for (const sx of [-1, 1]) box(sx * (w / 2 - 0.8), y, -0.8 - i * 0.2, 1.6, 1.3, d + 3, IRON);
  }
  box(0, -1.9, 4.3, 6, 3.4, 1.2, BONE); // face mask
  box(-1.6, -1.2, 4.95, 1.4, 0.5, 0.2, '#111');
  box(1.6, -1.2, 4.95, 1.4, 0.5, 0.2, '#111');
  return b;
}

export const MODELS = { kabuto };

const FACES = [
  { n: [0, 0, 1], v: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], l: 0.92 },
  { n: [0, 0, -1], v: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]], l: 0.62 },
  { n: [1, 0, 0], v: [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]], l: 0.78 },
  { n: [-1, 0, 0], v: [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]], l: 0.7 },
  { n: [0, 1, 0], v: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]], l: 1 },
  { n: [0, -1, 0], v: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]], l: 0.5 },
];

export const VIEWS = {
  '3/4': { yaw: 35, pitch: 14 },
  Front: { yaw: 0, pitch: 6 },
  Side: { yaw: 90, pitch: 6 },
  Back: { yaw: 180, pitch: 10 },
};

const rad = (d) => (d * Math.PI) / 180;

function shade(hex, k) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** Everything the draw needs, so tests or callers can inspect it without a canvas. */
export function buildFaces(boxes, spec, view) {
  const sc = spec.size / 100;
  const ct = Math.cos(rad(spec.t)), st = Math.sin(rad(spec.t));
  const cy = Math.cos(rad(view.yaw)), sy = Math.sin(rad(view.yaw));
  const cp = Math.cos(rad(view.pitch)), sp = Math.sin(rad(view.pitch));
  const xf = (p) => {
    let [x, y, z] = [p[0] * sc, p[1] * sc + spec.h * 0.35, p[2] * sc];
    [x, y] = [x * ct - y * st, x * st + y * ct]; // tilt (roll)
    [x, z] = [x * cy + z * sy, -x * sy + z * cy]; // yaw
    [y, z] = [y * cp - z * sp, y * sp + z * cp]; // pitch
    return [x, y, z];
  };
  const faces = [];
  for (const bx of boxes) {
    const color = bx.col === 'main' ? spec.main : bx.col === 'trim' ? spec.trim : bx.col;
    for (const f of FACES) {
      const nx = xf([f.n[0], f.n[1], f.n[2]]).map((v, i) => v - xf([0, 0, 0])[i]);
      if (nx[2] <= 0.001) continue; // faces turned away from the camera
      const pts = f.v.map((v) => xf([bx.c[0] + (v[0] * bx.s[0]) / 2, bx.c[1] + (v[1] * bx.s[1]) / 2, bx.c[2] + (v[2] * bx.s[2]) / 2]));
      faces.push({ pts, z: pts.reduce((a, p) => a + p[2], 0) / 4, fill: shade(color, f.l) });
    }
  }
  return faces.sort((a, b) => a.z - b.z);
}

/** Draws into a canvas and tweens between views. Returns a small controller. */
export function createViewer(canvas, { model = 'kabuto', interactive = true } = {}) {
  const ctx = canvas.getContext('2d');
  const boxes = (MODELS[model] || kabuto)();
  let spec = { size: 100, h: 0, t: 0, main: '#7a1f24', trim: '#f5c35b' };
  let cur = { ...VIEWS['3/4'] }, goal = { ...cur }, raf = 0;

  function resize() {
    const r = canvas.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(r.width * d));
    canvas.height = Math.max(1, Math.round(r.height * d));
  }

  function draw() {
    const W = canvas.width, H = canvas.height, k = Math.min(W, H) / 34;
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2, H * 0.58);
    // ground shadow
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.beginPath();
    ctx.ellipse(0, k * 9.5, k * 8, k * 1.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineJoin = 'round';
    for (const f of buildFaces(boxes, spec, cur)) {
      ctx.beginPath();
      f.pts.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](p[0] * k, -p[1] * k));
      ctx.closePath();
      ctx.fillStyle = f.fill;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.45)';
      ctx.lineWidth = Math.max(1, k * 0.09);
      ctx.stroke();
    }
    ctx.restore();
  }

  function tick() {
    // Shortest way round for yaw so Back to Front does not spin the long way.
    let dy = ((goal.yaw - cur.yaw + 540) % 360) - 180;
    const dp = goal.pitch - cur.pitch;
    if (Math.abs(dy) < 0.4 && Math.abs(dp) < 0.4) { cur = { ...goal }; draw(); raf = 0; return; }
    cur = { yaw: cur.yaw + dy * 0.22, pitch: cur.pitch + dp * 0.22 };
    draw();
    raf = requestAnimationFrame(tick);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(tick); };

  // Drag to turn it by hand (the small version thumbnails stay fixed).
  if (interactive) {
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: cur.yaw, pitch: cur.pitch }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      cur = { yaw: drag.yaw + (e.clientX - drag.x) * 0.6, pitch: Math.max(-30, Math.min(50, drag.pitch + (e.clientY - drag.y) * 0.4)) };
      goal = { ...cur };
      draw();
    });
    const stop = () => { drag = null; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
  }
  new ResizeObserver(() => { resize(); draw(); }).observe(canvas);
  resize();
  draw();

  return {
    setSpec(s) { spec = s; draw(); },
    setView(name) { goal = { ...VIEWS[name] }; kick(); },
  };
}
