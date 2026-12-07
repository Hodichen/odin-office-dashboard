// ODIN 黏土辦公室 3D：手捏微縮場景 + 會走動的 Bot
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/* ============================== 基本工具 ============================== */
const rand = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
const lerp = (a, b, t) => a + (b - a) * t;
function hash3(x, y, z) { let h = x * 374761393 + y * 668265263 + z * 2147483647; h = (h ^ (h >> 13)) * 1274126177; return ((h ^ (h >> 16)) & 0xffff) / 0xffff; }
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const s = t => t * t * (3 - 2 * t), u = s(xf), v = s(yf), w = s(zf);
  const c = (a, b, d) => hash3(xi + a, yi + b, zi + d);
  return lerp(lerp(lerp(c(0,0,0), c(1,0,0), u), lerp(c(0,1,0), c(1,1,0), u), v),
              lerp(lerp(c(0,0,1), c(1,0,1), u), lerp(c(0,1,1), c(1,1,1), u), v), w) * 2 - 1;
}
// 手捏感：沿著「離中心的方向」做小幅不規則位移（同位置同位移，不會裂開）
function wobble(geo, amp = 0.012, freq = 3.2, seed = 0) {
  geo.computeBoundingBox();
  const c = new THREE.Vector3(); geo.boundingBox.getCenter(c);
  const p = geo.attributes.position, v = new THREE.Vector3(), d = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = vnoise(v.x * freq + seed, v.y * freq + seed * 1.7, v.z * freq - seed) * 0.7 + vnoise(v.x * freq * 2.7, v.y * freq * 2.7, v.z * freq * 2.7 + seed) * 0.3;
    d.copy(v).sub(c); const len = d.length() || 1; d.divideScalar(len);
    v.addScaledVector(d, n * amp);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return boxUV(geo);
}
function boxUV(geo, s = 1.3) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ax >= ay && ax >= az) { u = p.getZ(i); v = p.getY(i); } else if (ay >= az) { u = p.getX(i); v = p.getZ(i); } else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u * s; uv[i * 2 + 1] = v * s;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
// 黏土表面（指紋、壓痕）用的噪點貼圖
function noiseCanvas(size, scale, octaves = 4) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let n = 0, a = 1, f = scale, tot = 0;
    for (let o = 0; o < octaves; o++) {
      // 平鋪：在環面上取樣
      const ax = x / size * Math.PI * 2, ay = y / size * Math.PI * 2;
      n += vnoise(Math.cos(ax) * f, Math.sin(ax) * f, Math.cos(ay) * f + Math.sin(ay) * f * .7) * a;
      tot += a; a *= .5; f *= 2.1;
    }
    const g = 128 + (n / tot) * 110, i = (y * size + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = g; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
const clayBump = new THREE.CanvasTexture(noiseCanvas(256, 2.2, 5));
clayBump.wrapS = clayBump.wrapT = THREE.RepeatWrapping;

const matCache = new Map();
function clay(color, o = {}) {
  const k = color + JSON.stringify(o);
  if (matCache.has(k)) return matCache.get(k);
  const m = new THREE.MeshStandardMaterial({color, roughness: o.rough ?? .88, metalness: 0, bumpMap: o.noBump ? null : clayBump, bumpScale: o.bump ?? 1.6, ...(o.extra || {})});
  matCache.set(k, m); return m;
}
function mesh(geo, mat, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
  if (parent) parent.add(m); return m;
}
const rbox = (w, h, d, r = .06, amp = .01) => wobble(new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2.2, h / 2.2, d / 2.2)), amp, 2.5, rand() * 50);
const cyl = (rt, rb, h, seg = 28, amp = .008) => wobble(new THREE.CylinderGeometry(rt, rb, h, seg, 3), amp, 3, rand() * 50);

/* ============================== 場景 ============================== */
const W = 16.5, D = 11, X0 = -W / 2, Z0 = -D / 2;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#E8D8C3');
const statics = new THREE.Group(); scene.add(statics);

// ---------- 地板：黏土磚 ----------
function floorTexture() {
  const T = 1024, tiles = 4, cv = document.createElement('canvas'); cv.width = cv.height = T;
  const ctx = cv.getContext('2d'), s = T / tiles;
  ctx.fillStyle = '#B88E68'; ctx.fillRect(0, 0, T, T);
  const bcv = document.createElement('canvas'); bcv.width = bcv.height = T; const b = bcv.getContext('2d');
  b.fillStyle = '#202020'; b.fillRect(0, 0, T, T);
  for (let i = 0; i < tiles; i++) for (let j = 0; j < tiles; j++) {
    const g = 6 + rand() * 3, x = i * s + g, y = j * s + g, w = s - g * 2, r = 14;
    const base = [214 + rand() * 14, 176 + rand() * 12, 134 + rand() * 10];
    ctx.fillStyle = `rgb(${base.map(Math.round).join(',')})`;
    ctx.beginPath(); ctx.roundRect(x, y, w, w, r); ctx.fill();
    // 鼓起的邊緣（bump 用）
    const grad = b.createRadialGradient(x + w / 2, y + w / 2, w * .2, x + w / 2, y + w / 2, w * .75);
    grad.addColorStop(0, '#d8d8d8'); grad.addColorStop(1, '#9a9a9a');
    b.fillStyle = grad; b.beginPath(); b.roundRect(x, y, w, w, r); b.fill();
  }
  // 細小斑點
  const n = noiseCanvas(256, 6, 3);
  ctx.globalAlpha = .18; ctx.globalCompositeOperation = 'multiply';
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) ctx.drawImage(n, i * 256, j * 256);
  b.globalAlpha = .35; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) b.drawImage(n, i * 256, j * 256);
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace;
  const bump = new THREE.CanvasTexture(bcv);
  for (const t of [map, bump]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(W / 3.2, D / 3.2); t.anisotropy = 8; }
  return {map, bump};
}
{
  const ft = floorTexture();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({map: ft.map, bumpMap: ft.bump, bumpScale: 3, roughness: .95}));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; statics.add(floor);
  // 底座
  mesh(rbox(W + 1.2, .6, D + 1.2, .12, .02), clay('#B98B63'), 0, -.31, 0, statics);
}
// ---------- 牆 ----------
{
  const wallM = clay('#D9B996', {bump: 2.2}), capM = clay('#B46A52'), H = 2.9, T = .45;
  mesh(rbox(W + T * 2, H, T, .1, .03), wallM, 0, H / 2, Z0 - T / 2, statics);                 // 後牆
  mesh(rbox(T, H, D + T, .1, .03), wallM, X0 - T / 2, H / 2, -T / 2 + .0, statics);          // 左牆
  mesh(rbox(T, H, D + T, .1, .03), wallM, -X0 + T / 2, H / 2, -T / 2, statics);              // 右牆
  mesh(rbox(W + T * 2 + .1, .18, T + .14, .07), capM, 0, H + .05, Z0 - T / 2, statics);
  mesh(rbox(T + .14, .18, D + T, .07), capM, X0 - T / 2, H + .05, -T / 2, statics);
  mesh(rbox(T + .14, .18, D + T, .07), capM, -X0 + T / 2, H + .05, -T / 2, statics);
  // 前方矮牆
  const lowM = clay('#D2AE88');
  mesh(rbox(W + T * 2, .5, T, .12, .03), lowM, 0, .25, -Z0 + T / 2, statics);
  // 踢腳線
  const base = clay('#C08F6C');
  mesh(rbox(W, .14, .06, .03), base, 0, .07, Z0 + .03, statics);
  mesh(rbox(.06, .14, D, .03), base, X0 + .03, .07, 0, statics);
  mesh(rbox(.06, .14, D, .03), base, -X0 - .03, .07, 0, statics);
}

/* ---------- 家具 ---------- */
const obstacles = [];   // 導航用：{x0,z0,x1,z1} 或 {cx,cz,r}
const addRect = (cx, cz, w, d) => obstacles.push({x0: cx - w / 2, z0: cz - d / 2, x1: cx + w / 2, z1: cz + d / 2});
const addCirc = (cx, cz, r) => obstacles.push({cx, cz, r});
const BOOK_COLORS = ['#3F6E8C','#C9584E','#6E8F4E','#E3BE45','#8E6BB0','#D98B5F','#4DA6A0','#E8E0D0','#A0523D','#5B7FB8','#C98478'];

function pencilCup(g, x, y, z) {
  mesh(cyl(.075, .065, .17), clay('#7FA27A'), x, y + .085, z, g);
  ['#E3BE45', '#C9584E', '#3F6E8C', '#6E8F4E'].forEach((c, i) => {
    const p = mesh(new THREE.CylinderGeometry(.013, .013, .26, 6), clay(c, {noBump: true}), x + (i - 1.5) * .025, y + .2, z + (i % 2 ? .02 : -.02), g);
    p.rotation.z = (i - 1.5) * .12; p.rotation.x = (i % 2 ? .1 : -.1);
  });
}
function mug(g, x, y, z, c = '#EDE3D3') {
  mesh(cyl(.08, .07, .15), clay(c), x, y + .075, z, g);
  const h = mesh(new THREE.TorusGeometry(.045, .015, 8, 16), clay(c), x + .085, y + .08, z, g); h.rotation.y = 0;
  mesh(new THREE.CylinderGeometry(.065, .065, .01, 20), clay('#6B4430', {noBump: true}), x, y + .145, z, g);
}
function succulent(g, x, y, z, s = 1) {
  mesh(cyl(.12 * s, .09 * s, .16 * s), clay('#B9B3A6'), x, y + .08 * s, z, g);
  for (let i = 0; i < 9; i++) {
    const a = i / 9 * Math.PI * 2, r = i < 6 ? .07 : .02;
    const l = mesh(wobble(new THREE.SphereGeometry(.05 * s, 12, 10), .004), clay(i % 2 ? '#6E9B57' : '#5E8A4A'), x + Math.cos(a) * r * s, y + (.2 + (i >= 6 ? .07 : 0)) * s, z + Math.sin(a) * r * s, g);
    l.scale.set(.75, 1.5, .75); l.rotation.z = Math.cos(a) * .5; l.rotation.x = -Math.sin(a) * .5;
  }
}
function plant(x, z, s = 1, potC = '#A9614A') {
  const g = new THREE.Group(); g.position.set(x, 0, z); statics.add(g);
  mesh(cyl(.36 * s, .27 * s, .55 * s, 32, .015), clay(potC), 0, .275 * s, 0, g);
  mesh(new THREE.TorusGeometry(.35 * s, .05 * s, 10, 32), clay(potC), 0, .55 * s, 0, g).rotation.x = Math.PI / 2;
  mesh(new THREE.CylinderGeometry(.32 * s, .32 * s, .02, 24), clay('#5B3E2C'), 0, .53 * s, 0, g);
  const n = 11;
  for (let i = 0; i < n; i++) {
    const piv = new THREE.Group(); piv.position.y = .52 * s; g.add(piv);
    const a = i / n * Math.PI * 2 + rand() * .4, tilt = .35 + rand() * .55 + (i % 3 === 0 ? -.25 : 0), L = (.55 + rand() * .35) * s;
    piv.rotation.y = a; piv.rotation.z = tilt;
    const leafG = wobble(new THREE.SphereGeometry(.5, 16, 12), .02, 4, i);
    const leaf = mesh(leafG, clay(i % 2 ? '#5F8E4B' : '#4E7D3F', {bump: 1.2}), 0, L / 2, 0, piv);
    leaf.scale.set(.22 * s * 1.6, L, .05);
    // 葉脈
    const vein = mesh(new THREE.CylinderGeometry(.008, .012, L * .85, 5), clay('#7FA96A', {noBump: true}), 0, L / 2, .02, piv); vein.castShadow = false;
  }
  addCirc(x, z, .45 * s);
  return g;
}
function bookshelf(x, z, w, h, d, rotY = 0, rows = 3) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY; statics.add(g);
  const M = clay('#9C5A43'), Min = clay('#7A4232'), t = .07;
  mesh(rbox(t, h, d, .03), M, -w / 2 + t / 2, h / 2, 0, g);
  mesh(rbox(t, h, d, .03), M, w / 2 - t / 2, h / 2, 0, g);
  mesh(rbox(w, t, d, .03), M, 0, h - t / 2, 0, g);
  mesh(rbox(w, t * 1.4, d, .03), M, 0, t * .7, 0, g);
  mesh(rbox(w - t, h - t, .04, .02), Min, 0, h / 2, -d / 2 + .03, g);
  const inner = (h - t * 2.4) / rows;
  for (let r = 0; r < rows; r++) {
    const y0 = t * 1.4 + r * inner;
    if (r > 0) mesh(rbox(w - t, .05, d - .02, .02), M, 0, y0, 0, g);
    let bx = -w / 2 + t + .02;
    while (bx < w / 2 - t - .1) {
      const bw = .06 + rand() * .06, bh = inner * (.62 + rand() * .3), lean = rand() < .08;
      if (rand() < .1) { bx += .12; continue; }
      const c = BOOK_COLORS[Math.floor(rand() * BOOK_COLORS.length)];
      const b = mesh(rbox(bw, bh, d * .78, .015, .004), clay(c, {bump: .8}), bx + bw / 2, y0 + .03 + bh / 2, .02, g);
      if (lean) b.rotation.z = -.25;
      bx += bw + .008;
    }
  }
  // 導航障礙（考慮旋轉）
  const ww = Math.abs(Math.cos(rotY)) * w + Math.abs(Math.sin(rotY)) * d, dd = Math.abs(Math.sin(rotY)) * w + Math.abs(Math.cos(rotY)) * d;
  addRect(x, z, ww, dd);
  return g;
}
function officeChair(parent, x, z, c, rotY = 0) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY; parent.add(g);
  mesh(new THREE.CylinderGeometry(.04, .04, .35, 10), clay('#4B4B52'), 0, .2, 0, g);
  mesh(cyl(.28, .3, .05, 24), clay('#4B4B52'), 0, .03, 0, g);
  mesh(rbox(.62, .12, .58, .06), clay(c), 0, .43, 0, g);
  mesh(rbox(.6, .62, .12, .06, .012), clay(c), 0, .8, -.29, g).rotation.x = -.08;
  return g;
}
const seats = [];      // {id, kind, pos:Vector3, rotY, h, approach:[x,z], name}
function desk(id, x, z, chairC, opts = {}) {
  const g = new THREE.Group(); g.position.set(x, 0, z); statics.add(g);
  const top = clay('#DCC3A0', {bump: 1.4}), side = clay('#D3B793');
  mesh(rbox(2.3, .12, 1.15, .06, .012), top, 0, .74, 0, g);
  mesh(rbox(.14, .7, 1.0, .05), side, -1.02, .35, 0, g);
  mesh(rbox(.75, .7, 1.05, .06), side, .72, .35, 0, g);
  for (let i = 0; i < 2; i++) {
    mesh(rbox(.64, .27, .05, .04), clay('#CDB08A'), .72, .5 - i * .31, .53, g);
    mesh(rbox(.16, .035, .04, .015), clay('#A2835E'), .72, .52 - i * .31, .57, g);
  }
  // 螢幕（背面朝鏡頭，跟參考圖一樣）
  const monX = opts.monLeft ? -.45 : .3;
  mesh(rbox(.34, .03, .2, .015), clay('#3F3F46'), monX, .81, .12, g);
  mesh(rbox(.08, .24, .06, .02), clay('#3F3F46'), monX, .93, .15, g);
  const scr = mesh(rbox(.78, .5, .08, .05, .006), clay('#4A4A52', {rough: .6}), monX, 1.18, .1, g);
  scr.rotation.x = .06;
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(.7, .42), new THREE.MeshBasicMaterial({color: '#BFE9FF', transparent: true, opacity: 0}));
  glow.position.set(monX, 1.18, .05); glow.rotation.y = Math.PI; g.add(glow);
  // 鍵盤、紙、杯子、筆筒
  mesh(rbox(.48, .035, .16, .015), clay('#55555D'), opts.monLeft ? .05 : -.25, .82, -.2, g);
  mesh(rbox(.36, .03, .26, .01), clay('#F1ECE2', {bump: .5}), opts.monLeft ? .55 : -.75, .815, .15, g).rotation.y = .2;
  if (opts.mug !== false) mug(g, opts.monLeft ? .85 : -.95, .8, -.15, opts.mugC || '#C98478');
  pencilCup(g, opts.monLeft ? -.95 : .9, .8, -.2);
  if (opts.succ) succulent(g, opts.monLeft ? .9 : -.95, .8, .3);
  // 椅子（在書桌後面，角色面向鏡頭）
  const sx = opts.monLeft ? .35 : -.3;
  officeChair(g, sx, -.95, chairC);
  addRect(x, z, 2.3, 1.15);
  seats.push({id, kind: 'desk', pos: new THREE.Vector3(x + sx, .5, z - .9), rotY: 0, approach: [x + sx + (opts.appR ? 1.6 : -1.75), z - 1.0], name: opts.name || '書桌', glow});
  return g;
}
// 懶骨頭：有人坐下時依身體形狀往下凹、四周鼓起，不會跟角色互相穿插
const bags = [], BAG_SINK = .44;
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * .25; };
function landY(s) { return s.kind === 'bag' ? s.bag.topY + .02 : s.kind === 'meet' ? .42 : .5; }
function deformBag(b) {
  const p = b.geo.attributes.position, B = b.base, pr = b.press, j = b.w - b.press, Yb = b.yb;
  for (let i = 0; i < p.count; i++) {
    const x = B[i * 3], y = B[i * 3 + 1], z = B[i * 3 + 2];
    const dz = z - b.cz, r = Math.hypot(x, dz), up = Math.max(0, y - .3);
    // 被擠開的黏土堆到外圈
    const rim = Math.exp(-((r - .7) * (r - .7)) / .05) * Math.min(1, up * 5);
    const k = 1 + (.07 * pr + .18 * j) * rim;
    let ny = y + (pr * .07 + j * .2) * rim * Math.min(1, up * 4);
    // 身體佔住的地方不能有黏土：前面多留一條放腳的空間
    if (Yb < 9) {
      const front = dz > 0 ? Math.min(1, dz / .3) : 0;
      const rIn = .3 + .1 * front, rOut = .62 + .12 * front;
      const q = Math.min(1, Math.max(0, (r - rIn) / (rOut - rIn)));
      const allow = Yb - .035 + q * q * (3 - 2 * q) * .42;
      ny = smin(ny, allow, .12);
    }
    p.setXYZ(i, x * k, ny, z * k);
  }
  p.needsUpdate = true; b.geo.computeVertexNormals();
}
function updateBags(dt) {
  for (const b of bags) {
    for (let left = Math.min(dt, .5); left > 0; left -= .008) {
      const h = Math.min(.008, left), acc = (b.press - b.w) * 70 - b.vel * 7;
      b.vel += acc * h; b.w += b.vel * h;
    }
    const sig = b.press.toFixed(3) + '|' + b.w.toFixed(3) + '|' + (b.yb < 9 ? b.yb.toFixed(3) : 'x');
    if (sig !== b.sig) { deformBag(b); b.sig = sig; }
  }
}
function beanBag(id, x, z, color, rotY = 0, name) {
  const geo = new THREE.SphereGeometry(.78, 80, 56), p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let y = v.y * .62;
    if (v.y < -.2) y = lerp(y, -.48, .55);                          // 底部壓平
    y += Math.max(0, -v.z) * .28 * Math.max(0, v.y + .3);            // 後面高起當靠背
    y -= Math.exp(-((v.x * v.x) + (v.z - .1) * (v.z - .1)) / .12) * .22 * Math.max(0, v.y + .1); // 座位凹陷
    const n = vnoise(v.x * 3 + x, v.y * 3, v.z * 3 + z) * .035;
    p.setXYZ(i, v.x * (1 + n), y + .48, v.z * (1 + n));
  }
  geo.computeVertexNormals();
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY; statics.add(g);
  mesh(geo, clay(color, {bump: 2.6, rough: .95}), 0, 0, 0, g);
  addCirc(x, z, .7);
  const dir = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY));
  const bag = {geo, base: Float32Array.from(p.array), w: 0, vel: 0, press: 0, yb: 99, cz: -.08, sig: ''};
  { let top = 0; for (let i = 0; i < p.count; i++) { const bx = p.getX(i), bz = p.getZ(i) + .08; if (bx * bx + bz * bz < .35 * .35) top = Math.max(top, p.getY(i)); } bag.topY = top; }
  bags.push(bag);
  seats.push({id, kind: 'bag', pos: new THREE.Vector3(x - dir.x * .08, .5, z - dir.z * .08), rotY, approach: [x + dir.x * 1.15, z + dir.z * 1.15], name, bag});
}
function coffeeTable(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z); statics.add(g);
  mesh(cyl(.38, .36, .09, 32, .01), clay('#8E5B45'), 0, .44, 0, g);
  for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2; mesh(cyl(.05, .045, .42, 10), clay('#7E4E3A'), Math.cos(a) * .2, .21, Math.sin(a) * .2, g); }
  mug(g, -.05, .485, .05, '#EDE3D3');
  addCirc(x, z, .4);
}
function chartTexture() {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 360; const c = cv.getContext('2d');
  c.fillStyle = '#F3EEE4'; c.fillRect(0, 0, 512, 360);
  c.strokeStyle = '#4C78B5'; c.lineWidth = 9; c.beginPath(); c.arc(190, 180, 110, 0, Math.PI * 2); c.stroke();
  c.fillStyle = 'rgba(76,120,181,.18)'; c.beginPath(); c.moveTo(190, 180); c.arc(190, 180, 105, -Math.PI / 2, .35); c.fill();
  c.beginPath(); c.moveTo(190, 180); c.lineTo(190, 70); c.moveTo(190, 180); c.lineTo(190 + Math.cos(.35) * 110, 180 + Math.sin(.35) * 110); c.stroke();
  c.fillStyle = '#E3BE45'; [[340, 250, 26, 50], [380, 220, 26, 80], [420, 180, 26, 120]].forEach(r => c.fillRect(...r));
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function meetingTable(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z); statics.add(g);
  const M = clay('#9E6A50');
  mesh(rbox(2.5, .13, 1.6, .08, .015), M, 0, .74, 0, g);
  [[-1.05, -.6], [1.05, -.6], [-1.05, .6], [1.05, .6]].forEach(([a, b]) => mesh(rbox(.14, .7, .14, .05), M, a, .35, b, g));
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(1.05, .74), new THREE.MeshStandardMaterial({map: chartTexture(), roughness: .9}));
  paper.rotation.x = -Math.PI / 2; paper.rotation.z = .06; paper.position.set(-.05, .812, .05); paper.receiveShadow = true; g.add(paper);
  mesh(rbox(.16, .05, .07, .02), clay('#5BA3B5'), .75, .83, -.4, g).rotation.y = .4;
  mesh(rbox(.1, .05, .06, .02), clay('#E8E0D0'), .8, .83, .2, g);
  addRect(x, z, 2.5, 1.6);
}
function armchair(id, x, z, c, rotY, name) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rotY; statics.add(g);
  const M = clay(c);
  mesh(rbox(.78, .38, .72, .1, .015), M, 0, .22, 0, g);
  mesh(rbox(.78, .78, .18, .09, .015), M, 0, .55, -.36, g);
  mesh(rbox(.14, .52, .66, .07), M, -.39, .3, 0, g);
  mesh(rbox(.14, .52, .66, .07), M, .39, .3, 0, g);
  const dir = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY));
  seats.push({id, kind: 'meet', pos: new THREE.Vector3(x + dir.x * .02, .42, z + dir.z * .02), rotY, approach: [x, z - 1.05], name});
  addRect(x, z, .8, .8);
}
function waterCooler(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z); statics.add(g);
  mesh(rbox(.62, 1.05, .6, .08, .012), clay('#E9E5DF'), 0, .525, 0, g);
  mesh(rbox(.22, .12, .05, .03), clay('#C9C4BC'), 0, .78, .31, g);
  mesh(cyl(.035, .035, .08, 10), clay('#5B8FD6'), -.06, .76, .34, g).rotation.x = Math.PI / 2;
  mesh(cyl(.035, .035, .08, 10), clay('#D9645A'), .06, .76, .34, g).rotation.x = Math.PI / 2;
  const bottle = clay('#6FA9DE', {rough: .35, bump: .3});
  mesh(cyl(.27, .27, .5, 32, .01), bottle, 0, 1.33, 0, g);
  mesh(wobble(new THREE.SphereGeometry(.27, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), .006), bottle, 0, 1.58, 0, g);
  mesh(new THREE.TorusGeometry(.27, .025, 8, 32), bottle, 0, 1.3, 0, g).rotation.x = Math.PI / 2;
  mesh(new THREE.TorusGeometry(.27, .025, 8, 32), bottle, 0, 1.45, 0, g).rotation.x = Math.PI / 2;
  addRect(x, z, .7, .7);
}
function sideTable(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z); statics.add(g);
  mesh(rbox(.6, .65, .6, .07), clay('#A2684F'), 0, .325, 0, g);
  mug(g, 0, .65, 0, '#EDE3D3');
  addRect(x, z, .65, .65);
}

/* ---------- 擺設（對照參考圖） ---------- */
bookshelf(-6.6, Z0 + .35, 2.3, 2.3, .6);
bookshelf(-2.75, Z0 + .35, 1.7, 2.1, .6);
bookshelf(2.05, Z0 + .35, 1.8, 2.5, .6, 0, 4);
bookshelf(-X0 - .35, -2.7, 1.6, 2.2, .55, -Math.PI / 2);
plant(X0 + .75, -2.8, 1.2);
plant(5.3, Z0 + .65, 1.3);
plant(-X0 - .55, Z0 + .9, .7, '#7FA9C9');
plant(5.5, .15, 1.1);
plant(X0 + .8, 3.3, 1.0);
waterCooler(-X0 - .55, -.5);
sideTable(-X0 - .5, .6);

desk('d1', -5.05, -2.8, '#4C6FA8', {name: '書桌（左上）', succ: true, mugC: '#EDE3D3'});
desk('d2', -1.0, -3.75, '#4C6FA8', {name: '書桌（上方）', mugC: '#B97A8A', appR: true});
desk('d3', -6.9, .42, '#5E8A5E', {name: '書桌（左側）', mug: false, appR: true});
desk('d4', -4.15, 1.6, '#5E8A5E', {name: '書桌（左中）', appR: true});
desk('d5', 3.1, .85, '#4C6FA8', {name: '書桌（右中）', appR: true});
desk('d6', 6.25, 3.05, '#4C6FA8', {name: '書桌（右側）', succ: true, mug: false});

// 地毯 + 懶骨頭
{
  const rug = mesh(wobble(new THREE.CylinderGeometry(2.25, 2.25, .05, 72, 1), .02, 2), clay('#A47452', {bump: 2.8, rough: 1}), -.32, .025, .42, statics);
  rug.castShadow = false;
  mesh(new THREE.TorusGeometry(2.23, .045, 8, 96), clay('#8E5F42'), -.32, .05, .42, statics).rotation.x = Math.PI / 2;
}
beanBag('b1', 2.8, -3.4, '#E3BE45', -.25, '黃色懶骨頭');
beanBag('b2', 4.75, -3.1, '#5B7FB8', -.4, '藍色懶骨頭');
beanBag('b3', -1.5, -.17, '#6E8F4E', .35, '綠色懶骨頭');
beanBag('b4', 1.0, .05, '#C98478', -.45, '粉色懶骨頭');
coffeeTable(3.8, -2.4);
coffeeTable(-.2, 1.05);
meetingTable(-4.15, 4.25);
armchair('m1', -5.95, 4.25, '#4C6FA8', Math.PI / 2, '會議桌（左）');
armchair('m2', -2.35, 4.25, '#9A5E4A', -Math.PI / 2, '會議桌（右）');
bookshelf(1.5, 4.25, 2.1, 1.25, .6, 0, 2);
succulent(statics, 2.05, 1.25, 4.25, 1.6);
succulent(statics, 2.85, 0, 4.7, 1.8);

/* ============================== 導航（格子 A*）============================== */
const CELL = .2, GX = Math.round(W / CELL), GZ = Math.round(D / CELL), PAD = .46;
const grid = new Uint8Array(GX * GZ);
const toCell = (x, z) => [Math.max(0, Math.min(GX - 1, Math.floor((x - X0) / CELL))), Math.max(0, Math.min(GZ - 1, Math.floor((z - Z0) / CELL)))];
const toWorld = (i, j) => [X0 + (i + .5) * CELL, Z0 + (j + .5) * CELL];
for (let j = 0; j < GZ; j++) for (let i = 0; i < GX; i++) {
  const [x, z] = toWorld(i, j);
  let blocked = x < X0 + .35 || x > -X0 - .35 || z < Z0 + .35 || z > -Z0 - .35;
  for (const o of obstacles) {
    if (blocked) break;
    if (o.r != null) blocked = Math.hypot(x - o.cx, z - o.cz) < o.r + PAD;
    else blocked = x > o.x0 - PAD && x < o.x1 + PAD && z > o.z0 - PAD && z < o.z1 + PAD;
  }
  grid[j * GX + i] = blocked ? 1 : 0;
}
const free = (i, j) => i >= 0 && j >= 0 && i < GX && j < GZ && !grid[j * GX + i];
function nearestFree(x, z) {
  let [ci, cj] = toCell(x, z);
  if (free(ci, cj)) return [ci, cj];
  for (let r = 1; r < 30; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++)
    if (Math.max(Math.abs(di), Math.abs(dj)) === r && free(ci + di, cj + dj)) return [ci + di, cj + dj];
  return [ci, cj];
}
function lineFree(a, b) {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL * .5));
  for (let k = 0; k <= n; k++) { const [i, j] = toCell(lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n)); if (!free(i, j)) return false; }
  return true;
}
function findPath(from, to) {
  const s = nearestFree(from[0], from[1]), t = nearestFree(to[0], to[1]);
  const key = (i, j) => j * GX + i, open = new Map(), came = new Map(), gS = new Map();
  const h = (i, j) => Math.hypot(i - t[0], j - t[1]);
  open.set(key(...s), {i: s[0], j: s[1], f: h(...s)}); gS.set(key(...s), 0);
  let found = false, guard = 0, best = s, bestH = h(...s);
  while (open.size && guard++ < 20000) {
    let cur = null; for (const n of open.values()) if (!cur || n.f < cur.f) cur = n;
    if (cur.i === t[0] && cur.j === t[1]) { found = true; break; }
    const ch = h(cur.i, cur.j); if (ch < bestH) { bestH = ch; best = [cur.i, cur.j]; }
    open.delete(key(cur.i, cur.j));
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = cur.i + di, nj = cur.j + dj;
      if (!free(ni, nj) || (di && dj && (!free(cur.i + di, cur.j) || !free(cur.i, cur.j + dj)))) continue;
      const g = gS.get(key(cur.i, cur.j)) + (di && dj ? 1.414 : 1), k = key(ni, nj);
      if (g < (gS.get(k) ?? Infinity)) { gS.set(k, g); came.set(k, key(cur.i, cur.j)); open.set(k, {i: ni, j: nj, f: g + h(ni, nj)}); }
    }
  }
  const end = found ? t : best;
  const cells = []; let k = key(...end);
  while (k !== undefined) { cells.unshift([k % GX, Math.floor(k / GX)]); k = came.get(k); }
  let pts = cells.map(([i, j]) => toWorld(i, j));
  // 拉直路徑
  const out = [pts[0]]; let a = 0;
  while (a < pts.length - 1) { let b = pts.length - 1; while (b > a + 1 && !lineFree(pts[a], pts[b])) b--; out.push(pts[b]); a = b; }
  out.push(to);
  return out;
}
const HANGOUTS = [[-2.6, -1.4], [2.0, -2.0], [5.6, -1.2], [6.8, -1.6], [-5.9, -1.0], [-1.3, 2.7], [1.2, 2.6], [4.3, 3.4], [-1.4, 3.7], [6.9, 1.2], [-2.5, -2.6], [4.2, -1.1], [-6.9, 2.4], [0.4, -2.4]]
  .map(([x, z]) => { const [i, j] = nearestFree(x, z); return toWorld(i, j); });

/* ============================== 黏土角色 ============================== */
function bodyGeo() {
  const pts = [[0, 0], [.3, .015], [.4, .1], [.43, .3], [.425, .55], [.39, .76], [.32, .93], [.21, 1.04], [.1, 1.1], [0, 1.12]].map(([x, y]) => new THREE.Vector2(x, y));
  const curve = new THREE.SplineCurve(pts);
  return boxUV(wobble(new THREE.LatheGeometry(curve.getPoints(40), 48), .014, 3.2, rand() * 40), .55);
}
const SHARED = {body: bodyGeo(), body2: bodyGeo(), limb: new THREE.CapsuleGeometry(.095, .24, 6, 12), leg: new THREE.CapsuleGeometry(.11, .12, 6, 12),
  eye: new THREE.SphereGeometry(.042, 14, 10), mouth: new THREE.TorusGeometry(.065, .013, 8, 20, Math.PI * .75)};
const eyeMat = new THREE.MeshStandardMaterial({color: '#141010', roughness: .35});
function accessory(kind, color) {
  const g = new THREE.Group();
  const add = (geo, c, x, y, z, o = {}) => { const m = mesh(geo, clay(c, o), x, y, z, g); return m; };
  if (kind === 'cap') {
    add(new THREE.SphereGeometry(.34, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), '#4C6FB0', 0, .7, 0).scale.set(1.08, .75, 1.08);
    const b = add(new THREE.CylinderGeometry(.42, .42, .03, 32), '#3D5A93', 0, .71, .12); b.scale.set(1, 1, .9);
  } else if (kind === 'crown') {
    add(new THREE.CylinderGeometry(.19, .21, .14, 20, 1, true), '#E9B949', 0, .89, 0, {extra: {side: THREE.DoubleSide}});
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; add(new THREE.ConeGeometry(.045, .12, 8), '#E9B949', Math.cos(a) * .19, 1.0, Math.sin(a) * .19); }
    add(new THREE.SphereGeometry(.035, 10, 8), '#D9645A', 0, .9, .21);
  } else if (kind === 'bow') {
    const L = add(new THREE.SphereGeometry(.11, 16, 12), '#D9647F', -.1, .82, .12); L.scale.set(1.2, .8, .5);
    const R = add(new THREE.SphereGeometry(.11, 16, 12), '#D9647F', .1, .82, .12); R.scale.set(1.2, .8, .5);
    add(new THREE.SphereGeometry(.05, 12, 10), '#B94D68', 0, .82, .15); g.rotation.z = -.35; g.position.x = .12;
  } else if (kind === 'glasses') {
    [-1, 1].forEach(s => add(new THREE.TorusGeometry(.085, .014, 8, 24), '#2E2420', s * .13, .53, .385, {noBump: true}));
    add(new THREE.CylinderGeometry(.01, .01, .09, 6), '#2E2420', 0, .53, .39, {noBump: true}).rotation.z = Math.PI / 2;
  } else if (kind === 'hardhat') {
    add(new THREE.SphereGeometry(.33, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), '#E9B949', 0, .7, 0).scale.set(1.1, .8, 1.1);
    add(new THREE.CylinderGeometry(.43, .43, .035, 32), '#C9962F', 0, .7, 0);
  } else if (kind === 'headphones') {
    add(new THREE.TorusGeometry(.4, .03, 8, 32, Math.PI), '#3E3F52', 0, .5, 0);
    [-1, 1].forEach(s => add(new THREE.CylinderGeometry(.1, .1, .08, 20), '#565870', s * .41, .5, 0).rotation.z = Math.PI / 2);
  } else if (kind === 'sunhat') {
    add(new THREE.CylinderGeometry(.5, .5, .03, 40), '#D9BC84', 0, .72, 0);
    add(new THREE.SphereGeometry(.26, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), '#E2C898', 0, .72, 0).scale.set(1, .8, 1);
    add(new THREE.TorusGeometry(.26, .03, 8, 32), '#C9584E', 0, .75, 0).rotation.x = Math.PI / 2;
  }
  return g;
}
function accessoryFor(a) {
  if (a.accessory) return a.accessory;
  const n = (a.name || '').toUpperCase();
  if (n === 'ODIN-MASTER') return 'crown';
  if (n.includes('OFFICE')) return 'bow';
  if (n.includes('MASTER')) return 'cap';
  if (/AUDIT|-FA$|RCA/.test(n)) return 'glasses';
  if (/ENG/.test(n)) return 'hardhat';
  if (/-AI$/.test(n)) return 'headphones';
  if (/TRAVEL/.test(n)) return 'sunhat';
  return '';
}
const CH = 1.0;
const PALETTE = ['#E07A3E','#C98478','#4F7FC0','#6E8F4E','#7D62A8','#E3BE45','#C57A6A','#4DB6AC','#D9645A','#86B4E6','#A8C25A','#EF9FC6','#B98B5E','#6F9E8F','#9A7BD0','#F2A25C','#59A5C9'];

class Bot {
  constructor(a, i) {
    this.a = a; this.i = i; this.color = a.color || PALETTE[i % PALETTE.length];
    this.root = new THREE.Group(); this.root.scale.setScalar(CH); scene.add(this.root);
    this.mat = clay(this.color, {bump: 1.1, rough: .82}).clone();
    this.root.userData.botId = a.id;
    this.hip = new THREE.Group(); this.root.add(this.hip);
    this.body = mesh(i % 2 ? SHARED.body : SHARED.body2, this.mat, 0, 0, 0, this.hip);
    this.face = new THREE.Group(); this.hip.add(this.face);
    this.eyes = [-1, 1].map(s => { const e = mesh(SHARED.eye, eyeMat, s * .125, .74, .37, this.face); e.scale.set(.85, 1.15, .55); return e; });
    const m = mesh(SHARED.mouth, eyeMat, 0, .63, .395, this.face); m.rotation.z = Math.PI + Math.PI * .125; m.scale.set(1, .8, .6); m.castShadow = false;
    // 手
    this.arms = [-1, 1].map(s => { const p = new THREE.Group(); p.position.set(s * .41, .58, .04); this.hip.add(p); const l = mesh(SHARED.limb, this.mat, 0, -.17, 0, p); p.rotation.z = s * .45; return p; });
    // 腳
    this.legs = [-1, 1].map(s => { const p = new THREE.Group(); p.position.set(s * .19, .08, .08); this.root.add(p); mesh(SHARED.leg, this.mat, 0, -.06, .0, p); return p; });
    const acc = accessoryFor(a); if (acc) { const ag = accessory(acc); ag.position.y += acc === 'glasses' ? .2 : acc === 'headphones' ? .22 : .26; this.hip.add(ag); }
    // 工作中光圈
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(.7, .04, 8, 48), new THREE.MeshBasicMaterial({color: '#FF8A4C', transparent: true, opacity: .9}));
    this.ring.rotation.x = Math.PI / 2; this.ring.visible = false; scene.add(this.ring);
    this.pos = new THREE.Vector3(); this.heading = 0; this.path = []; this.target = null; this.sitT = 0; this.phase = 'idle'; this.curSeat = null; this.greet = null; this.greetCD = 0;
    this.t0 = rand() * 10; this.idleHeading = (rand() - .5) * .9; this.nextWander = performance.now() + 12000 + rand() * 30000;
    this.applyStatusLook();
  }
  applyStatusLook() {
    const off = this.a.status === 'offline';
    this.mat.color.set(off ? new THREE.Color(this.color).lerp(new THREE.Color('#B9B2AA'), .65) : this.color);
  }
  // 目前坐著（或正在坐下）時，要先起身、跳下來才能走
  get seated() { return this.phase === 'sitting' || this.phase === 'hopIn' || this.phase === 'rising'; }
  goTo(target, instant) {
    const prev = this.target;
    this.target = target;
    if (instant) {
      const dest = target.seat ? [target.seat.pos.x, target.seat.pos.z] : target.spot;
      this.pos.set(dest[0], 0, dest[1]); this.path = [];
      this.heading = target.seat ? target.seat.rotY : this.idleHeading;
      this.phase = target.seat ? 'sitting' : 'idle'; this.sitT = target.seat ? 1 : 0; this.curSeat = target.seat || null;
      return;
    }
    if (this.curSeat && (this.phase === 'sitting' || this.phase === 'hopIn')) {
      if (target.seat && target.seat === this.curSeat) return;
      this.phase = 'rising'; this.path = []; return;           // 起身後再出發（見 update）
    }
    if (this.phase === 'rising' || this.phase === 'hopOut') return;  // 跳下來之後自動前往新目標
    this.planPath();
  }
  planPath() {
    const t = this.target, via = t.seat ? t.seat.approach : t.spot;
    this.path = findPath([this.pos.x, this.pos.z], via);
    this.phase = 'walk';
  }
  startHop(from, to, y0, y1, h, dur, next) { this.hop = {from, to, y0, y1, h, u: 0, dur, next}; }
  update(dt, t, others) {
    const st = this.a.status, tt = t + this.t0, standY = .17 * CH;
    let y = standY, walkingAnim = false;
    // ---------- 打招呼：停下來、轉向對方 ----------
    if (this.greet) {
      if (performance.now() > this.greet.until) { this.greet = null; }
      else {
        const o = this.greet.other; const h = Math.atan2(o.pos.x - this.pos.x, o.pos.z - this.pos.z);
        let dh = h - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); this.heading += dh * Math.min(1, dt * 8);
      }
    }
    // ---------- 狀態機 ----------
    const seat = this.curSeat;
    switch (this.phase) {
      case 'walk': {
        if (this.greet) break;
        if (!this.path.length) {
          if (this.target && this.target.seat) {
            const s = this.target.seat; this.curSeat = s;
            this.phase = 'hopIn';
            this.startHop([this.pos.x, this.pos.z], [s.pos.x, s.pos.z], standY, landY(s), s.kind === 'bag' ? .55 : .35, .6);
          } else this.phase = 'idle';
          break;
        }
        walkingAnim = true;
        const p = this.path[0]; let dx = p[0] - this.pos.x, dz = p[1] - this.pos.z; const d = Math.hypot(dx, dz), step = 1.25 * dt;
        if (d <= step) { this.pos.x = p[0]; this.pos.z = p[1]; this.path.shift(); break; }
        dx /= d; dz /= d;
        // 閃開旁邊的人（不穿過彼此）
        let px = 0, pz = 0;
        for (const o of others) {
          if (o === this) continue;
          const ox = this.pos.x - o.pos.x, oz = this.pos.z - o.pos.z, od = Math.hypot(ox, oz);
          if (od < 1.0 && od > .001) { const k = (1.0 - od) / od; px += ox * k; pz += oz * k; }
        }
        let mx = dx + px * 1.6, mz = dz + pz * 1.6; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
        const nx = this.pos.x + mx * step, nz = this.pos.z + mz * step;
        const [ci, cj] = toCell(nx, nz);
        if (free(ci, cj)) { this.pos.x = nx; this.pos.z = nz; } else { this.pos.x += dx * step; this.pos.z += dz * step; }
        const h = Math.atan2(mx, mz); let dh = h - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); this.heading += dh * Math.min(1, dt * 10);
        break;
      }
      case 'hopIn': case 'hopOut': {
        const H = this.hop; H.u = Math.min(1, H.u + dt / H.dur);
        const u = H.u, e = u * u * (3 - 2 * u);
        this.pos.x = lerp(H.from[0], H.to[0], e); this.pos.z = lerp(H.from[1], H.to[1], e);
        y = lerp(H.y0, H.y1, e) + Math.sin(Math.PI * u) * H.h;
        const want = this.phase === 'hopIn' ? seat.rotY : Math.atan2(H.to[0] - H.from[0], H.to[1] - H.from[1]);
        let dh = want - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); this.heading += dh * Math.min(1, dt * 9);
        this.sitT = this.phase === 'hopIn' ? 0 : 0;
        if (u >= 1) {
          if (this.phase === 'hopIn') { this.phase = 'sitting'; this.sitT = 0; }
          else { this.curSeat = null; this.planPath(); }
        }
        break;
      }
      case 'sitting': {
        this.sitT = Math.min(1, this.sitT + dt * 2.2);
        let dh = seat.rotY - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); this.heading += dh * Math.min(1, dt * 8);
        break;
      }
      case 'rising': {
        this.sitT = Math.max(0, this.sitT - dt * 2.6);
        if (this.sitT <= 0) {
          this.phase = 'hopOut';
          this.startHop([this.pos.x, this.pos.z], seat.approach, landY(seat), standY, seat.kind === 'bag' ? .45 : .3, .55);
        }
        break;
      }
      default: { // idle 站著
        if (!this.greet) { let dh = this.idleHeading - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); this.heading += dh * Math.min(1, dt * 4); }
      }
    }
    // ---------- 高度：坐著時跟著懶骨頭陷下去 ----------
    const sitting = this.phase === 'sitting' || this.phase === 'rising';
    if (sitting) {
      const s = seat, e = 1 - Math.pow(1 - this.sitT, 3);
      if (s.kind === 'bag') {
        const bag = s.bag, jig = bag.w - bag.press;       // 彈簧回彈
        y = lerp(landY(s), BAG_SINK, e) - jig * .12;
        bag.press = Math.max(bag.press, this.sitT); bag.yb = Math.min(bag.yb, y);
      } else y = landY(s);
    } else if (this.phase === 'hopIn' || this.phase === 'hopOut') {
      if (seat && seat.bag) { seat.bag.yb = Math.min(seat.bag.yb, y); }
    }
    this.root.position.set(this.pos.x, y, this.pos.z);
    this.root.rotation.y = this.heading;
    // ---------- 姿勢 ----------
    let bob = 0, sq = 0, tiltX = 0, tiltZ = 0;
    const L = this.legs, A = this.arms, kind = sitting && seat ? seat.kind : null;
    const hopping = this.phase === 'hopIn' || this.phase === 'hopOut';
    if (walkingAnim) {
      const ph = tt * 9;
      bob = Math.abs(Math.sin(ph)) * .05;
      L[0].rotation.x = Math.sin(ph) * .6; L[1].rotation.x = -Math.sin(ph) * .6;
      A[0].rotation.x = -Math.sin(ph) * .5; A[1].rotation.x = Math.sin(ph) * .5;
      A[0].rotation.z = -.45; A[1].rotation.z = .45;
      tiltX = .06;
    } else if (hopping) {
      const u = this.hop.u;
      L[0].rotation.x = L[1].rotation.x = -.9 * Math.sin(Math.PI * u);
      A[0].rotation.x = A[1].rotation.x = -.4; A[0].rotation.z = -1.0 * Math.sin(Math.PI * u) - .45; A[1].rotation.z = 1.0 * Math.sin(Math.PI * u) + .45;
      sq = -Math.sin(Math.PI * u) * .06;
    } else {
      const s = sitting ? this.sitT : 0;
      L[0].rotation.x = L[1].rotation.x = lerp(0, kind === 'bag' ? -1.3 : -1.45, s);
      if (this.greet) {
        // 揮手 / 擊掌
        const k = Math.sin(tt * 14) * .35;
        A[0].rotation.x = -.2; A[0].rotation.z = -.45;
        A[1].rotation.x = this.greet.five ? -1.7 : -2.5 + k; A[1].rotation.z = this.greet.five ? .9 : .75;
        sq = Math.sin(tt * 6) * .03;
      } else if (st === 'busy' && sitting) {
        const k = Math.sin(tt * 18) * .12;
        A[0].rotation.x = -1.15 + k; A[1].rotation.x = -1.15 - k; A[0].rotation.z = -.15; A[1].rotation.z = .15;
        bob = Math.abs(Math.sin(tt * 9)) * .008;
      } else if (st === 'offline') {
        A[0].rotation.x = A[1].rotation.x = -.5; A[0].rotation.z = -.2; A[1].rotation.z = .2;
        tiltX = (kind === 'bag' ? .1 : .22) * s; tiltZ = .08 * s; sq = Math.sin(tt * 1.2) * .015;
      } else if (kind === 'bag') {
        // 手放在肚子上，不會插進懶骨頭
        A[0].rotation.x = A[1].rotation.x = -.95; A[0].rotation.z = -.12; A[1].rotation.z = .12;
        tiltX = -.08 * s; sq = Math.sin(tt * 1.7) * .015;
      } else {
        const wave = Math.max(0, Math.sin(tt * .7)) > .97;
        A[0].rotation.x = -.15 * s; A[1].rotation.x = wave ? -2.4 + Math.sin(tt * 14) * .3 : -.15 * s;
        A[0].rotation.z = -.45; A[1].rotation.z = wave ? .7 : .45;
        sq = Math.sin(tt * 1.7) * .025;
      }
    }
    this.hip.position.y = bob;
    this.hip.scale.set(1 + sq, 1 - sq, 1 + sq);
    this.hip.rotation.set(tiltX, 0, tiltZ);
    const blink = (tt % 5.3) < .12;
    this.eyes.forEach(e => e.scale.y = st === 'offline' ? .18 : blink ? .15 : 1.1);
    const working = st === 'busy' && sitting && this.sitT > .9;
    this.ring.visible = working;
    if (working) { this.ring.position.set(this.pos.x, .04, this.pos.z); const k = 1 + (tt * .8 % 1) * .3; this.ring.scale.set(k, k, k); this.ring.material.opacity = .9 * (1 - (tt * .8 % 1)); }
    if (seat && seat.glow) seat.glow.material.opacity = working ? .55 + Math.sin(tt * 3) * .1 : 0;
    // 起身跳下後若還沒有新的目的地，就前往原本設定的目標
  }
  get path_() { return this.path; }
  headWorld(v) { return v.set(this.pos.x, this.root.position.y + (1.18 + (accessoryFor(this.a) ? .1 : 0)) * CH, this.pos.z); }
}

/* ============================== 燈光、相機、算圖 ============================== */
const hemi = new THREE.HemisphereLight('#FFEBD2', '#8A6446', .95); scene.add(hemi);
const sun = new THREE.DirectionalLight('#FFDDB5', 2.9);
sun.position.set(-6, 13, 8); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.left = -13; sun.shadow.camera.right = 13; sun.shadow.camera.top = 10; sun.shadow.camera.bottom = -10;
sun.shadow.camera.near = 2; sun.shadow.camera.far = 40; sun.shadow.bias = -.0006; sun.shadow.normalBias = .02; sun.shadow.radius = 5; sun.shadow.blurSamples = 16;
scene.add(sun); scene.add(sun.target);
const fill = new THREE.DirectionalLight('#FFD3A6', .4); fill.position.set(9, 6, 6); scene.add(fill);

const ASPECT = 1271 / 732;
const camera = new THREE.PerspectiveCamera(17, ASPECT, .5, 160);
camera.position.set(-1.3, 25.5, 24.5);


const canvas = document.getElementById('c3d');
const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
let composer = null, gtao = null;
// 視角：拖曳旋轉、滾輪/雙指縮放、右鍵平移（有範圍限制）
const controls = new OrbitControls(camera, canvas);
controls.target.set(.2, -.45, .1);
controls.enableDamping = true; controls.dampingFactor = .08;
controls.minPolarAngle = .25; controls.maxPolarAngle = 1.18;
controls.minAzimuthAngle = -1.2; controls.maxAzimuthAngle = 1.2;
controls.minDistance = 5; controls.maxDistance = 46;
controls.zoomSpeed = .8; controls.rotateSpeed = .6; controls.panSpeed = .7;
controls.update(); controls.saveState();
controls.addEventListener('change', () => {
  const T = controls.target; T.x = Math.max(-7, Math.min(7, T.x)); T.z = Math.max(-4.5, Math.min(4.5, T.z)); T.y = Math.max(-1, Math.min(1.5, T.y));
});
const params = new URLSearchParams(location.search);
const useAO = !params.has('noao') && !/Mobi|Android/i.test(navigator.userAgent);
function setupComposer(w, h) {
  if (!useAO) return;
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  gtao = new GTAOPass(scene, camera, w, h);
  gtao.output = GTAOPass.OUTPUT.Default;
  gtao.blendIntensity = 1.0;
  gtao.updateGtaoMaterial({radius: .45, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 16});
  gtao.updatePdMaterial({lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16});
  composer.addPass(gtao);
  composer.addPass(new OutputPass());
}
const wrap = document.getElementById('wrap3d'), overlay = document.getElementById('overlay');
function resize() {
  const w = wrap.clientWidth, h = Math.round(w / ASPECT);
  wrap.style.height = h + 'px';
  renderer.setSize(w, h, false);
  if (!composer) setupComposer(w, h); else composer.setSize(w, h);
  view.w = w; view.h = h;
}
const view = {w: 1, h: 1};
window.addEventListener('resize', resize);

// 靜態物件不用每一幀更新矩陣
statics.traverse(o => { o.updateMatrix(); o.matrixAutoUpdate = false; });
statics.updateMatrixWorld(true);

/* ============================== 狀態 → 目的地 ============================== */
const GROUPS = {ODIN: {name:'ODIN 核心', c:'#C9736A'}, FPAI: {name:'FPAI 投研', c:'#6E9D5F'}, MGC: {name:'MGC 工程', c:'#D19A3E'}, INT: {name:'INT 興趣', c:'#8E7CC3'}};
const OTHER = {name:'其他', c:'#9C8676'};
const GROUP_ORDER = ['ODIN','FPAI','MGC','INT'];
const STATUS_TXT = {busy:'工作中', idle:'閒置', offline:'離線'};
const DEMO_TASKS = ['整理今日報表','掃描盤後新聞','回測新策略','撰寫週報','比對稽核清單','分析籌碼變化','調整辦公室配色','整理旅遊行程','追蹤 AI 論文'];
const SHORT = ['好喔！','收到～','讚！','好主意！','沒問題','嗯嗯','同意！','來喝茶','哈哈','真不錯','我也是','辛苦了'];
const state = {data: null, agents: [], labels: true, demo: false, sel: null, fromFallback: false};
const bots = new Map(), claims = new Map();
const seatFree = (id, b) => { const c = claims.get(id); return !c || c === b.a.id; };
const claim = (id, b) => { for (const [k, v] of claims) if (v === b.a.id) claims.delete(k); claims.set(id, b.a.id); };
const tKey = t => t.seat ? t.seat.id : 'spot:' + t.spot.join(',');
function chooseTarget(b) {
  const st = b.a.status;
  const freeSeats = kinds => seats.filter(s => kinds.includes(s.kind) && seatFree(s.id, b));
  const pref = list => list.find(s => s.id === b.a.home) || list[b.i % Math.max(1, list.length)];
  if (st === 'busy') {
    const cur = b.target && b.target.seat && b.target.seat.kind === 'desk' && seatFree(b.target.seat.id, b) ? b.target.seat : null;
    const s = cur || pref(freeSeats(['desk'])) || pref(freeSeats(['meet'])) || pref(freeSeats(['bag']));
    if (s) return {seat: s};
  }
  if (st === 'offline') {
    const s = (b.target && b.target.seat && seatFree(b.target.seat.id, b) && b.target.seat) || pref(freeSeats(['bag', 'meet', 'desk']));
    if (s) return {seat: s};
  }
  const opts = [...freeSeats(['bag', 'meet']).map(s => ({seat: s})), ...HANGOUTS.filter(p => seatFree('spot:' + p.join(','), b)).map(p => ({spot: p}))];
  return opts.length ? opts[Math.floor(rand() * opts.length)] : {spot: HANGOUTS[0]};
}
function assignAll(instant) {
  const rank = {busy: 0, offline: 1, idle: 2};
  const order = [...bots.values()].sort((a, b) => rank[a.a.status] - rank[b.a.status]);
  claims.clear();
  for (const b of order) {
    const keep = b.target && b.a.status === b.lastStatus && seatFree(tKey(b.target), b);
    const t = keep ? b.target : chooseTarget(b);
    claim(tKey(t), b);
    if (!keep || instant) b.goTo(t, instant);
    b.lastStatus = b.a.status;
  }
}
function wander(now) {
  for (const b of bots.values()) {
    if (b.a.status !== 'idle' || !(b.phase === 'idle' || b.phase === 'sitting') || b.greet || now < b.nextWander) continue;
    b.nextWander = now + 18000 + rand() * 40000;
    if (rand() < .45) continue;
    const t = chooseTarget(b); claim(tKey(t), b); b.goTo(t); bubbleText.delete(b.a.id);
  }
}

/* ============================== 泡泡、名牌（HTML 疊層）============================== */
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const bubbleText = new Map(); let shown = new Set();
function pickText(a) {
  if (a.status === 'busy') return '⌨ ' + (a.activity || '專心工作中');
  if (a.status === 'offline') return 'zZ…';
  const chatter = (state.data && state.data.chatter) || [];
  const pool = [...(a.bubbles || []), ...(a.bubbles || []), ...chatter, ...SHORT].filter(t => t.length <= 10);
  return pool[Math.floor(rand() * pool.length)] || '…';
}
function rotateBubbles() {
  const c = [...bots.values()].filter(b => b.phase === 'idle' || b.phase === 'sitting');
  const busy = c.filter(b => b.a.status === 'busy'), off = c.filter(b => b.a.status === 'offline');
  const idle = c.filter(b => b.a.status === 'idle').sort(() => rand() - .5).slice(0, 5);
  const want = new Set([...busy, ...off, ...idle].map(b => b.a.id));
  for (const id of want) if (!shown.has(id) || rand() < .4) bubbleText.set(id, pickText(bots.get(id).a));
  shown = want;
}
const ui = new Map();   // id -> {label, bubble}
function ensureUI(b) {
  if (ui.has(b.a.id)) return ui.get(b.a.id);
  const label = document.createElement('div'); label.className = 'lbl'; label.dataset.id = b.a.id;
  const bubble = document.createElement('div'); bubble.className = 'bbl'; bubble.dataset.id = b.a.id;
  overlay.append(label, bubble);
  const u = {label, bubble, txt: '', lab: ''}; ui.set(b.a.id, u); return u;
}
const tmpV = new THREE.Vector3();
function project(v) { v.project(camera); return [(v.x + 1) / 2 * view.w, (1 - v.y) / 2 * view.h]; }
function drawOverlay() {
  const placed = [];
  const list = [...bots.values()].sort((x, y) => (y.a.status === 'busy') - (x.a.status === 'busy'));
  for (const b of list) {
    const u = ensureUI(b);
    const [hx, hy] = project(b.headWorld(tmpV));
    const [fx, fy] = project(tmpV.set(b.pos.x, 0, b.pos.z + .45));
    const lab = `<i class="dot d-${b.a.status}"></i>${esc(b.a.name)}`;
    if (u.lab !== lab) { u.label.innerHTML = lab; u.lab = lab; }
    u.label.style.transform = `translate(${fx}px,${fy}px) translate(-50%,0)`;
    u.label.style.display = state.labels ? '' : 'none';
    const txt = b.greet ? greetText.get(b.a.id) : (shown.has(b.a.id) && (b.phase === 'idle' || b.phase === 'sitting') ? bubbleText.get(b.a.id) : '');
    let vis = false;
    if (txt) {
      const w = u.bubble.offsetWidth || 120, h = 34, r = {x: hx - w / 2, y: hy - h - 14, w, h};
      vis = !placed.some(q => !(r.x + r.w < q.x || q.x + q.w < r.x || r.y + r.h < q.y || q.y + q.h < r.y));
      if (vis) placed.push(r);
    }
    if (txt && u.txt !== txt) { u.bubble.textContent = txt; u.txt = txt; u.bubble.classList.toggle('busy', b.a.status === 'busy'); u.bubble.classList.remove('pop'); void u.bubble.offsetWidth; u.bubble.classList.add('pop'); }
    u.bubble.style.display = vis ? '' : 'none';
    u.bubble.style.transform = `translate(${hx}px,${hy}px) translate(-50%,-100%)`;
    u.label.classList.toggle('sel', state.sel === b.a.id);
  }
}

/* ============================== 面板 / 頁首 / 名冊 ============================== */
function rel(t) { const ms = Date.now() - Date.parse(t); if (!isFinite(ms)) return '—'; const m = Math.round(ms / 60000); if (m < 1) return '剛剛'; if (m < 60) return m + ' 分鐘前'; const h = Math.floor(m / 60); if (h < 24) return h + ' 小時前'; return Math.floor(h / 24) + ' 天前'; }
const fmt = t => { const d = new Date(t); return isNaN(d) ? '—' : d.toLocaleString('zh-TW', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false}); };
function whereText(b) { if (!b) return '—'; if (b.greet) return '跟 ' + b.greet.other.a.name + ' 打招呼'; if (b.phase === 'walk' || b.phase.startsWith('hop') || b.phase === 'rising') return '走動中'; if (b.curSeat) return b.curSeat.name; return '站著聊天'; }
let panelFor = null;
function infoHTML(a) {
  const b = bots.get(a.id), gc = GROUPS[a.group] || OTHER, lv = a._live || {};
  const cmd = lv.lastCommand, rep = lv.lastReply;
  return `<dl class="kv">
      <dt>狀態</dt><dd><span class="dot d-${a.status}"></span> ${STATUS_TXT[a.status] || a.status}</dd>
      <dt>正在做</dt><dd>${esc(a.activity || (a.status === 'busy' ? '工作中' : '—'))}${a.status === 'busy' && a.busyUntil ? `（預計 ${fmt(a.busyUntil)} 完成）` : ''}</dd>
      <dt>團隊</dt><dd><span class="dot" style="background:${gc.c}"></span> ${esc(gc.name)}</dd>
      <dt>目前位置</dt><dd>${whereText(b)}</dd>
      <dt>最後活動</dt><dd>${(Date.now() - Date.parse(a.lastActiveAt)) / 864e5 >= 7 ? '久未回報・' : ''}${rel(a.lastActiveAt)}（${fmt(a.lastActiveAt)}）</dd>
    </dl>
    ${cmd || rep ? `<h4>最近的命令與回覆</h4><div class="says">
      ${cmd ? `<span class="me">你：${esc(cmd.message)}<small>${fmt(cmd.at)}${cmd.ok === false ? '・送出失敗' : ''}</small></span>` : ''}
      ${rep && (!cmd || rep.job_id === cmd.job_id || Date.parse(rep.at) > Date.parse(cmd.at)) ? `<span class="reply${rep.error ? ' err' : ''}">${esc(rep.text)}<small>${fmt(rep.at)}</small></span>` : cmd ? `<span class="wait">等待 ${esc(a.name)} 回覆…</span>` : ''}
    </div>` : ''}
    ${(a.bubbles || []).length ? `<h4>最近在聊</h4><div class="says">${a.bubbles.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''}`;
}
function openPanel(id, refresh) {
  const a = state.agents.find(x => x.id === id); if (!a) return;
  if (refresh && panelFor === id && document.getElementById('pinfo')) { document.getElementById('pinfo').innerHTML = infoHTML(a); return; }
  state.sel = id; panelFor = id;
  const b = bots.get(id), c = b ? b.color : '#C9A27E';
  const sh = (hex, t) => { const C = new THREE.Color(hex); C.lerp(new THREE.Color(t > 0 ? '#FFF8EE' : '#2B1A12'), Math.abs(t)); return '#' + C.getHexString(); };
  document.getElementById('pbody').innerHTML = `
    <div class="ava" style="background:radial-gradient(circle at 35% 28%, ${sh(c,.35)}, ${c} 55%, ${sh(c,-.25)})">${esc(a.emoji || '🙂')}</div>
    <h2>${esc(a.name)}</h2><div class="role">${esc(a.role || '')}</div>
    ${API ? `<h4>下命令給 ${esc(a.name)}</h4>
      <div class="cmd">
        <textarea id="cmdIn" rows="3" maxlength="2000" placeholder="例如：幫我查 2330 這週的籌碼變化"></textarea>
        <div class="cmdrow"><button type="button" id="cmdSend" class="save">送出命令</button><span id="cmdMsg"></span></div>
      </div>` : ''}
    <div id="pinfo">${infoHTML(a)}</div>
    ${ghToken() ? `<h4>手動更新狀態</h4>
      <div class="stctl">
        <div class="seg">${['busy', 'idle', 'offline'].map(k => `<button type="button" data-st="${k}" class="${a.status === k && !a._auto ? 'on' : ''}">${STATUS_TXT[k]}</button>`).join('')}</div>
        <input id="actIn" maxlength="40" placeholder="正在做什麼（例如：7892 財報估值）" value="${esc(a._auto ? '' : a.activity || '')}">
        <label>預計做多久 <select id="untilIn"><option value="30">30 分鐘</option><option value="60" selected>1 小時</option><option value="120">2 小時</option><option value="240">4 小時</option><option value="0">不設時間</option></select></label>
        <button type="button" id="saveSt" class="save">儲存並同步</button><span id="saveMsg"></span>
      </div>` : ''}
    <div class="idtxt">ID：${esc(a.id)}</div>`;
  const cbox = document.querySelector('#pbody .cmd');
  if (cbox) {
    const ta = cbox.querySelector('#cmdIn'), msg = cbox.querySelector('#cmdMsg'), btn = cbox.querySelector('#cmdSend');
    const send = async () => {
      const text = ta.value.trim(); if (!text) { ta.focus(); return; }
      btn.disabled = true; msg.textContent = '送出中…';
      try { await sendCommand(a, text); ta.value = ''; msg.textContent = `✓ 已送達，${a.name} 開工後會走回書桌`; }
      catch (e) { msg.textContent = '失敗：' + e.message; }
      btn.disabled = false;
    };
    btn.onclick = send;
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } });
  }
  const box = document.querySelector('#pbody .stctl');
  if (box) {
    let pick = a._auto ? 'busy' : a.status;
    box.querySelectorAll('[data-st]').forEach(btn => btn.onclick = () => { pick = btn.dataset.st; box.querySelectorAll('[data-st]').forEach(x => x.classList.toggle('on', x === btn)); });
    box.querySelector('#saveSt').onclick = async () => {
      const msg = box.querySelector('#saveMsg'); msg.textContent = '同步中…';
      try {
        await ghUpdate(a.name, {status: pick, activity: box.querySelector('#actIn').value.trim(), minutes: +box.querySelector('#untilIn').value});
        apply(); msg.textContent = '✓ 已同步';
      } catch (e) { msg.textContent = '失敗：' + e.message; }
    };
  }
  const p = document.getElementById('panel'); p.classList.add('open'); p.setAttribute('aria-hidden', 'false');
}
function closePanel() { state.sel = null; panelFor = null; const p = document.getElementById('panel'); p.classList.remove('open'); p.setAttribute('aria-hidden', 'true'); }
function renderChrome() {
  const A = state.agents, n = A.length;
  const busy = A.filter(a => a.status === 'busy'), idle = A.filter(a => a.status === 'idle'), off = A.filter(a => a.status === 'offline');
  const stamp = state.data._newest || state.data.updatedAt;
  const ageMin = (Date.now() - Date.parse(stamp)) / 60000;
  const planned = A.some(a => a.busyUntil && Date.parse(a.busyUntil) > Date.now());
  const stuck = busy.filter(a => {
    const age = (Date.now() - Date.parse(a.lastActiveAt)) / 60000;
    const untilOk = a.busyUntil && Date.parse(a.busyUntil) > Date.now();
    return isFinite(age) && age >= 360 && !untilOk;
  });
  let v;
  if (!busy.length) v = `全員閒置｜最後回報 ${fmt(stamp)}（${rel(stamp)}）${off.length ? `｜${off.length} 位離線` : ''}`;
  else v = `${busy.length} 位工作中：${busy.slice(0, 4).map(a => a.name).join('、')}${busy.length > 4 ? ' 等' : ''}｜${idle.length} 位閒置${off.length ? `｜${off.length} 位離線` : ''}${stuck.length ? `｜${stuck.map(a => a.name).join('、')} 回報已逾 6 小時，可能卡住` : ''}`;
  // 全員閒置且 24 小時內有回報是正常的（Bot 只在開工／收工時寫狀態）。超過 24 小時沒人回報，或讀不到狀態檔，才警告。
  const stale = !state.demo && (state.fromFallback || (!planned && (!isFinite(ageMin) || ageMin >= 24 * 60)));
  const vEl = document.getElementById('verdict');
  vEl.textContent = (state.demo ? '【示範】' : '') + (stale ? `⚠ 狀態資料停在 ${fmt(stamp)}（${rel(stamp)}），畫面不是即時狀態` : v);
  vEl.classList.toggle('stale', stale);
  document.getElementById('meta').textContent = `資料更新：${fmt(stamp)}（${rel(stamp)}）${stale ? '｜Bot 還沒回報：請在 Grok 連上 GitHub 並貼上 README 的「Bot 指令」' : ''}${state.fromFallback ? '｜讀不到 status.json，顯示內建資料' : ''}`;
  document.getElementById('pills').innerHTML =
    `<span class="pill"><span class="dot d-busy"></span>工作中 <b>${busy.length}</b></span>` +
    `<span class="pill"><span class="dot d-idle"></span>閒置 <b>${idle.length}</b></span>` +
    `<span class="pill"><span class="dot d-offline"></span>離線 <b>${off.length}</b></span>`;
  const groups = [...new Set(A.map(a => a.group))].sort((a, b) => (GROUP_ORDER.indexOf(a) + 99) % 99 - (GROUP_ORDER.indexOf(b) + 99) % 99);
  document.getElementById('roster').innerHTML = groups.map(g => {
    const gc = GROUPS[g] || OTHER, m = A.filter(a => a.group === g);
    return `<div class="team"><h3><span class="dot" style="background:${gc.c};width:13px;height:13px"></span>${esc(gc.name)} <small>${m.length} 位・工作中 ${m.filter(a => a.status === 'busy').length}</small></h3><div class="chips">` +
      m.map(a => `<button class="chip st-${a.status}" data-id="${esc(a.id)}"><span class="dot d-${a.status}"></span>${esc(a.emoji || '')} ${esc(a.name)}</button>`).join('') + `</div></div>`;
  }).join('');
}

/* ============================== 資料 ============================== */
const rndI = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
/* ---------- 即時服務（Cloudflare）：WebSocket 推播、下命令 ---------- */
let API = '';
const liveOv = new Map();   // slug -> {status, activity, until, at, lastCommand, lastReply}
let ws = null, wsOk = false, liveReady = false;
async function initLive() {
  try { const c = await (await fetch('./config.json?t=' + Date.now(), {cache: 'no-store'})).json(); API = String(c.api || '').replace(/\/+$/, ''); } catch (e) {}
  if (!API) return;
  connectWS();
  setInterval(() => { if (ws && ws.readyState === 1) ws.send('ping'); }, 25000);
  setInterval(async () => { if (wsOk || document.hidden) return; try { onLive(await (await fetch(API + '/api/state', {cache: 'no-store'})).json()); } catch (e) {} }, 10000);
}
function connectWS() {
  try { ws = new WebSocket(API.replace(/^http/, 'ws') + '/api/ws'); } catch (e) { return; }
  ws.onopen = () => { wsOk = true; liveBadge(); };
  ws.onmessage = e => { if (e.data === 'pong') return; try { onLive(JSON.parse(e.data)); } catch (err) {} };
  ws.onclose = () => { wsOk = false; liveBadge(); setTimeout(connectWS, 3000); };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}
function liveBadge() { const el = document.getElementById('liveBadge'); if (el) { el.hidden = !API; el.classList.toggle('on', wsOk); el.textContent = wsOk ? '● 即時連線中' : '○ 重新連線中…'; } }
function onLive(d) {
  for (const [k, b] of Object.entries(d.bots || {})) {
    const prev = liveOv.get(k);
    liveOv.set(k, b);
    const r = b.lastReply;
    if (liveReady && r && (!prev || !prev.lastReply || prev.lastReply.at !== r.at)) toast(b.name, r.text);
  }
  liveReady = true;
  if (state.data) apply();
}
function toast(name, text) {
  const el = document.getElementById('toast'); if (!el) return;
  el.innerHTML = `<b>💬 ${esc(name)} 回覆了</b><span>${esc(String(text).slice(0, 80))}${String(text).length > 80 ? '…' : ''}</span>`;
  el.hidden = false; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  el.onclick = () => { const a = state.agents.find(x => slug(x.name) === slug(name)); if (a) openPanel(a.id); el.hidden = true; };
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 12000);
}
async function sendCommand(a, text) {
  let pw = ''; try { pw = localStorage.getItem('odinPass') || ''; } catch (e) {}
  if (!pw) { pw = prompt('輸入辦公室的命令密碼（Cloudflare 上設定的 ADMIN_PASSWORD）\n只會存在這台電腦的瀏覽器裡。') || ''; if (!pw) throw new Error('沒有輸入密碼'); try { localStorage.setItem('odinPass', pw); } catch (e) {} }
  const r = await fetch(API + '/api/command', {method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + pw}, body: JSON.stringify({bot: a.name, message: text})});
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { try { localStorage.removeItem('odinPass'); } catch (e) {} throw new Error('密碼錯誤，再按一次送出重新輸入'); }
  if (!r.ok) throw new Error(j.error || j.detail || ('HTTP ' + r.status));
  return j;
}

/* ---------- 每個 Bot 自己的狀態小檔：status/<名字>.json（Bot 用 Grok 的 GitHub 連接器寫）---------- */
const slug = n => String(n || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
const overrides = new Map();   // slug -> {status, activity, until, at}
function toStatus(v) {
  const t = String(v || '').toLowerCase();
  if (/busy|work|工作|忙|處理|進行|執行|規劃|研究|分析/.test(t)) return 'busy';
  if (/off|離線|下線|休息中/.test(t)) return 'offline';
  if (/idle|閒|完成|done|free|待命|空/.test(t)) return 'idle';
  return null;
}
function parseOverride(txt) {
  if (!txt) return null;
  let o = null;
  try { o = JSON.parse(txt.replace(/^\uFEFF/, '').replace(/^```(json)?|```$/gm, '')); } catch (e) {
    // 寫壞的 JSON 也盡量讀：抓 "key": "value"
    o = {}; for (const m of txt.matchAll(/"?(status|activity|until|at|updatedAt)"?\s*[:：]\s*"([^"]*)"/g)) o[m[1]] = m[2];
  }
  if (!o) return null;
  const st = toStatus(o.status); if (!st) return null;
  const fixTime = v => { if (!v) return null; if (/^\d{1,2}:\d{2}$/.test(v)) { const d = new Date(); const [h, m] = v.split(':'); d.setHours(+h, +m, 0, 0); return d.toISOString(); } return isNaN(Date.parse(v)) ? null : v; };
  return {status: st, activity: o.activity || o.task || '', until: fixTime(o.until || o.busyUntil), at: fixTime(o.at || o.updatedAt || o.time) || null};
}
async function loadOverrides(agents) {
  const tok = ghToken();
  if (tok) {
    // 有連結 GitHub：直接讀 API，不用等網站重新部署
    try {
      const r = await fetch(`https://api.github.com/repos/${GH.repo}/contents/status?ref=${GH.branch}&t=${Date.now()}`, {headers: {Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json'}, cache: 'no-store'});
      if (r.ok) {
        const list = await r.json();
        await Promise.all(list.filter(f => f.name.endsWith('.json')).map(async f => {
          const k = f.name.replace(/\.json$/, ''), cur = overrides.get(k);
          if (cur && cur._sha === f.sha) return;
          const fr = await fetch(f.url, {headers: {Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github.raw+json'}, cache: 'no-store'});
          const o = parseOverride(fr.ok ? await fr.text() : null); if (o) { o._sha = f.sha; overrides.set(k, o); }
        }));
        return;
      }
    } catch (e) { /* 改讀網站上的檔案 */ }
  }
  await Promise.all(agents.map(async a => {
    try { const r = await fetch(`./status/${slug(a.name)}.json?t=${Date.now()}`, {cache: 'no-store'}); if (!r.ok) return; const o = parseOverride(await r.text()); if (o) overrides.set(slug(a.name), o); } catch (e) {}
  }));
}
function normalize(data) {
  const agents = (data.agents || []).map((a, i) => ({...a, status: ['busy', 'idle', 'offline'].includes(a.status) ? a.status : 'idle', group: a.group || 'OTHER', _i: i}));
  let newest = Date.parse(data.updatedAt) || 0;
  for (const a of agents) {
    const of = overrides.get(slug(a.name)), lv = liveOv.get(slug(a.name));
    if (lv) a._live = lv;
    const o = lv && lv.status && (!of || (Date.parse(lv.at) || 0) >= (Date.parse(of.at) || 0)) ? lv : of;
    if (!o || !o.status) continue;
    const t = Date.parse(o.at) || 0;
    if (t && t + 1000 < (Date.parse(a.lastActiveAt) || 0)) continue;   // 總表比較新就用總表
    a.status = o.status; a.activity = o.status === 'busy' ? (o.activity || '工作中') : '';
    if (o.until) a.busyUntil = o.until; else delete a.busyUntil;
    if (t) { a.lastActiveAt = o.at; newest = Math.max(newest, t); }
    a._self = true;
  }
  if (newest) data._newest = new Date(newest).toISOString();
  // 心跳規則：寫著閒置、但 lastActiveAt 在 5 分鐘內 → 視為正在工作（只要更新時間戳就會亮起來）
  for (const a of agents) {
    // busyUntil：工作預計到幾點；過了還沒人更新就自動回到閒置
    if (a.status === 'busy' && a.busyUntil && Date.now() > Date.parse(a.busyUntil)) { a.status = 'idle'; a.activity = ''; }
    const age = (Date.now() - Date.parse(a.lastActiveAt)) / 60000;
    if (!a._self && a.status === 'idle' && age >= 0 && age < 5) { a.status = 'busy'; a.activity = a.activity || '對話中'; a._auto = true; }
  }
  if (state.demo) {
    const pick = [...agents].sort((a, b) => rndI(a._i + 41) - rndI(b._i + 41));
    pick.slice(0, 6).forEach((a, k) => { a.status = 'busy'; a.activity = DEMO_TASKS[k % DEMO_TASKS.length]; });
    pick[6] && (pick[6].status = 'offline');
  }
  return agents;
}
let first = true;
/* ---------- 直接在網頁更新狀態（GitHub API；token 只存在這台電腦的瀏覽器）---------- */
const GH = {repo: 'Hodichen/odin-office-dashboard', path: 'status.json', branch: 'main'};
const ghToken = () => { try { return localStorage.getItem('odinToken') || ''; } catch (e) { return ''; } };
const b64dec = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\n/g, '')), c => c.charCodeAt(0)));
const b64enc = str => { const by = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < by.length; i += 0x8000) s += String.fromCharCode(...by.subarray(i, i + 0x8000)); return btoa(s); };
async function ghGet() {
  const r = await fetch(`https://api.github.com/repos/${GH.repo}/contents/${GH.path}?ref=${GH.branch}&t=${Date.now()}`, {headers: {Authorization: 'Bearer ' + ghToken(), Accept: 'application/vnd.github+json'}, cache: 'no-store'});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json(); return {sha: j.sha, data: JSON.parse(b64dec(j.content))};
}
async function ghUpdate(name, change) {
  const path = `status/${slug(name)}.json`, url = `https://api.github.com/repos/${GH.repo}/contents/${path}`;
  const H = {Authorization: 'Bearer ' + ghToken(), Accept: 'application/vnd.github+json'};
  const tz = d => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 19) + '+08:00', now = new Date();
  const body = {name, status: change.status, activity: change.status === 'busy' ? (change.activity || '工作中') : '',
    until: change.status === 'busy' && change.minutes ? tz(new Date(now.getTime() + change.minutes * 60000)) : '', at: tz(now)};
  for (let k = 0; k < 3; k++) {
    const g = await fetch(`${url}?ref=${GH.branch}&t=${Date.now()}`, {headers: H, cache: 'no-store'});
    const sha = g.ok ? (await g.json()).sha : undefined;
    const r = await fetch(url, {method: 'PUT', headers: {...H, 'Content-Type': 'application/json'},
      body: JSON.stringify({message: `status: ${name} → ${body.status} ${body.activity}`.trim(), content: b64enc(JSON.stringify(body, null, 2) + '\n'), sha, branch: GH.branch})});
    if (r.ok) { const o = parseOverride(JSON.stringify(body)); o._sha = 'local'; overrides.set(slug(name), o); return state.data; }
    if (r.status !== 409 && r.status !== 422) throw new Error('HTTP ' + r.status);
  }
  throw new Error('一直有衝突，請再試一次');
}
function syncTokenBtn() { const b = document.getElementById('btnToken'); if (b) { b.textContent = ghToken() ? '🔑 已連結 GitHub' : '🔑 連結 GitHub'; b.setAttribute('aria-pressed', !!ghToken()); } }
document.getElementById('btnToken').onclick = async () => {
  if (ghToken()) { if (confirm('要取消這台電腦和 GitHub 的連結嗎？（會刪掉存在瀏覽器裡的 token）')) { localStorage.removeItem('odinToken'); syncTokenBtn(); if (state.sel) openPanel(state.sel); } return; }
  const t = prompt('貼上 GitHub fine-grained token（只勾這個 repo、Contents: Read and write）\n它只會存在這台電腦的瀏覽器裡。');
  if (!t) return;
  localStorage.setItem('odinToken', t.trim());
  try { await ghGet(); alert('連結成功！點任何一位 Bot，就能在右邊面板更新狀態。'); load(); }
  catch (e) { localStorage.removeItem('odinToken'); alert('token 無法讀取 status.json（' + e.message + '），請確認權限。'); }
  syncTokenBtn(); if (state.sel) openPanel(state.sel);
};
syncTokenBtn();

async function load() {
  let data;
  if (ghToken()) { try { data = (await ghGet()).data; state.fromFallback = false; await loadOverrides(data.agents || []); state.data = data; apply(); return; } catch (e) { /* 失敗就改讀網站上的檔案 */ } }
  try { const r = await fetch('./status.json?t=' + Date.now(), {cache: 'no-store'}); if (!r.ok) throw 0; data = await r.json(); state.fromFallback = false; }
  catch (e) { data = JSON.parse(document.getElementById('fallback').textContent); state.fromFallback = true; }
  await loadOverrides(data.agents || []);
  state.data = data; apply();
}
function apply() {
  state.agents = normalize(state.data);
  const ids = new Set(state.agents.map(a => a.id));
  for (const [id, b] of bots) if (!ids.has(id)) { scene.remove(b.root, b.ring); bots.delete(id); const u = ui.get(id); if (u) { u.label.remove(); u.bubble.remove(); ui.delete(id); } }
  state.agents.forEach((a, i) => {
    let b = bots.get(a.id);
    if (!b) { b = new Bot(a, i); bots.set(a.id, b); }
    const changed = b.a.status !== a.status || b.a.activity !== a.activity;
    b.a = a; if (changed) { bubbleText.delete(a.id); b.applyStatusLook(); }
  });
  assignAll(first);
  if (first) { first = false; rotateBubbles(); }
  renderChrome();
  if (state.sel) openPanel(state.sel, true);
}

/* ============================== 互動 ============================== */
function pickBot(ev) {
  const r = canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
  let best = null, bd = 60;
  for (const b of bots.values()) {
    const [cx, cy] = project(tmpV.set(b.pos.x, b.root.position.y + .55, b.pos.z));
    const d = Math.hypot(cx - x, (cy - y) * .8); if (d < bd) { bd = d; best = b; }
  }
  return best;
}
let downAt = null;
canvas.addEventListener('pointerdown', ev => { downAt = [ev.clientX, ev.clientY]; });
canvas.addEventListener('click', ev => {
  if (downAt && Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 6) return;   // 是拖曳不是點擊
  const b = pickBot(ev); if (b) { openPanel(b.a.id); ev.stopPropagation(); }
});
/* ---------- 看得見的視角控制 ---------- */
const sph = new THREE.Spherical(), off = new THREE.Vector3();
let tween = null;
function flyTo(pos, tgt, fov, ms = 650) {
  tween = {t0: performance.now(), ms, p0: camera.position.clone(), t0v: controls.target.clone(), f0: camera.fov,
           p1: new THREE.Vector3(...pos), t1: new THREE.Vector3(...tgt), f1: fov ?? camera.fov};
}
function stepTween() {
  if (!tween) return;
  const u = Math.min(1, (performance.now() - tween.t0) / tween.ms), e = u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
  camera.position.lerpVectors(tween.p0, tween.p1, e); controls.target.lerpVectors(tween.t0v, tween.t1, e);
  camera.fov = lerp(tween.f0, tween.f1, e); camera.updateProjectionMatrix(); syncFov();
  if (u >= 1) tween = null;
}
function orbit(dAz, dPol, zoomK) {
  off.copy(camera.position).sub(controls.target); sph.setFromVector3(off);
  sph.theta = Math.max(controls.minAzimuthAngle, Math.min(controls.maxAzimuthAngle, sph.theta + dAz));
  sph.phi = Math.max(controls.minPolarAngle, Math.min(controls.maxPolarAngle, sph.phi + dPol));
  sph.radius = Math.max(controls.minDistance, Math.min(controls.maxDistance, sph.radius * zoomK));
  off.setFromSpherical(sph);
  flyTo(controls.target.clone().add(off).toArray(), controls.target.toArray(), null, 350);
}
const VIEWS = {
  top:   {pos: [-1.3, 25.5, 24.5], tgt: [.2, -.45, .1], fov: 17},
  front: {pos: [0, 8, 18.5], tgt: [0, .3, .2], fov: 26},
  left:  {pos: [-17, 15, 15], tgt: [-.5, -.3, .3], fov: 20},
  right: {pos: [16, 15, 16], tgt: [.5, -.3, .3], fov: 20},
  bird:  {pos: [0, 32, 9], tgt: [0, 0, .2], fov: 22}
};
const fovEl = document.getElementById('fov');
function syncFov() { if (fovEl && document.activeElement !== fovEl) fovEl.value = Math.round(camera.fov); }
document.getElementById('btnView').onclick = () => flyTo(VIEWS.top.pos, VIEWS.top.tgt, VIEWS.top.fov);
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { const v = VIEWS[b.dataset.view]; flyTo(v.pos, v.tgt, v.fov); });
document.getElementById('zIn').onclick = () => orbit(0, 0, .8);
document.getElementById('zOut').onclick = () => orbit(0, 0, 1.25);
document.getElementById('rL').onclick = () => orbit(-.3, 0, 1);
document.getElementById('rR').onclick = () => orbit(.3, 0, 1);
document.getElementById('tU').onclick = () => orbit(0, -.15, 1);
document.getElementById('tD').onclick = () => orbit(0, .15, 1);
fovEl.oninput = () => { tween = null; camera.fov = +fovEl.value; camera.updateProjectionMatrix(); };
window.addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('input,textarea')) return;
  if (e.key === '+' || e.key === '=') orbit(0, 0, .85);
  else if (e.key === '-') orbit(0, 0, 1.18);
  else if (e.key === 'ArrowLeft') orbit(-.2, 0, 1);
  else if (e.key === 'ArrowRight') orbit(.2, 0, 1);
  else if (e.key === 'ArrowUp') orbit(0, -.1, 1);
  else if (e.key === 'ArrowDown') orbit(0, .1, 1);
  else return;
  e.preventDefault();
});
// 點兩下：拉近到那個位置
canvas.addEventListener('dblclick', ev => {
  const r = canvas.getBoundingClientRect(), ndc = new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1);
  const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, camera);
  const hit = new THREE.Vector3(); if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return;
  hit.x = Math.max(-7, Math.min(7, hit.x)); hit.z = Math.max(-4.5, Math.min(4.5, hit.z));
  const d = camera.position.clone().sub(controls.target).multiplyScalar(.55);
  flyTo(hit.clone().add(d).toArray(), hit.toArray(), null, 600);
});
canvas.addEventListener('mousemove', ev => { canvas.style.cursor = pickBot(ev) ? 'pointer' : 'default'; });
document.addEventListener('click', e => {
  const t = e.target.closest('[data-id]');
  if (t && (t.closest('#overlay') || t.closest('#roster'))) { openPanel(t.getAttribute('data-id')); return; }
  if (!e.target.closest('#panel') && !e.target.closest('.tools') && e.target !== canvas) closePanel();
});
document.getElementById('pclose').onclick = closePanel;
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePanel(); });
document.getElementById('btnLabels').onclick = e => { state.labels = !state.labels; e.currentTarget.setAttribute('aria-pressed', state.labels); };
document.getElementById('btnDemo').onclick = e => { state.demo = !state.demo; e.currentTarget.setAttribute('aria-pressed', state.demo); apply(); };
document.getElementById('btnRefresh').onclick = load;
if (params.has('demo')) { state.demo = true; document.getElementById('btnDemo').setAttribute('aria-pressed', 'true'); }

/* ============================== 路過打招呼 ============================== */
const CHATS = [['嗨！', '嗨嗨！'], ['早安～', '早安！'], ['辛苦啦！', '你也是！'], ['最近好嗎？', '還不錯！'], ['一起喝咖啡？', '好啊～'], ['加油！', '謝啦～'], ['哈囉～', '哈囉！'], ['你今天好可愛', '嘿嘿～'], ['去哪？', '倒杯水～']];
const greetText = new Map();
function greetings(all, now) {
  for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) {
    const a = all[i], b = all[k];
    if (a.greet || b.greet || now < a.greetCD || now < b.greetCD) continue;
    if (a.a.status === 'offline' || b.a.status === 'offline') continue;
    const aw = a.phase === 'walk', bw = b.phase === 'walk';
    if (!aw && !bw) continue;                                   // 至少一個在走路
    if ((!aw && a.phase !== 'idle') || (!bw && b.phase !== 'idle')) continue;
    if (Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) > 1.45) continue;
    if (rand() > .5) { a.greetCD = b.greetCD = now + 6000; continue; }  // 不是每次都打招呼
    const dur = (a.a.status === 'busy' || b.a.status === 'busy') ? 1400 : 2400, five = rand() < .35;
    a.greet = {other: b, until: now + dur, five}; b.greet = {other: a, until: now + dur, five};
    a.greetCD = b.greetCD = now + 25000;
    const c = five ? ['擊掌！', '耶！'] : CHATS[Math.floor(rand() * CHATS.length)];
    greetText.set(a.a.id, c[0]); greetText.set(b.a.id, c[1]);
  }
}

// 身體不重疊：站著/走路的人互相推開，也會被坐著的人推開
function separate(all) {
  const MIN = .98;
  for (let i = 0; i < all.length; i++) for (let k = i + 1; k < all.length; k++) {
    const a = all[i], b = all[k];
    const ma = a.phase === 'walk' || a.phase === 'idle', mb = b.phase === 'walk' || b.phase === 'idle';
    if (!ma && !mb) continue;
    let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz);
    if (d >= MIN) continue;
    if (d < 1e-4) { dx = rand() - .5; dz = rand() - .5; d = Math.hypot(dx, dz); }
    dx /= d; dz /= d;
    const push = MIN - d, sa = ma && mb ? push / 2 : ma ? push : 0, sb = ma && mb ? push / 2 : mb ? push : 0;
    const mv = (o, s, sx, sz) => { if (!s) return; const nx = o.pos.x + sx * s, nz = o.pos.z + sz * s, [ci, cj] = toCell(nx, nz); if (free(ci, cj)) { o.pos.x = nx; o.pos.z = nz; } };
    mv(a, sa, -dx, -dz); mv(b, sb, dx, dz);
  }
}

/* ============================== 主迴圈 ============================== */
const timer = new THREE.Timer(); timer.connect(document);
const SPEEDUP = +(params.get('speed') || 1);
let ovT = 0, useAOnow = true; const perf = {n: 0, acc: 0};
function frame() {
  timer.update(); const dt = Math.min(.05, timer.getDelta()) * SPEEDUP, t = timer.getElapsed() * SPEEDUP, now = performance.now() * SPEEDUP;
  wander(now);
  for (const bg of bags) { bg.press = 0; bg.yb = 99; }
  const all = [...bots.values()];
  greetings(all, now);
  for (const b of all) b.update(dt, t, all);
  separate(all); separate(all);
  updateBags(dt);
  stepTween(); controls.update();
  if (composer && useAOnow) composer.render(); else renderer.render(scene, camera);
  // 太慢就自動降畫質：先關 AO，再降解析度
  perf.n++; perf.acc += dt;
  if (perf.acc > 2.5) { const fps = perf.n / perf.acc; perf.n = 0; perf.acc = 0;
    if (params.has('hq')) {} else if (fps < 28 && useAOnow) useAOnow = false;
    else if (fps < 24 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); resize(); } }
  ovT += dt; if (ovT > .033) { ovT = 0; drawOverlay(); }
  requestAnimationFrame(frame);
}
resize();
load().then(() => { requestAnimationFrame(frame); document.body.classList.add('ready'); initLive(); });
setInterval(rotateBubbles, 4500);
// 連結 GitHub 的電腦：每 10 秒直接問 GitHub（不用等網站部署）；沒連結：每 30 秒讀網站上的檔案
let pollT = 0;
setInterval(() => { pollT += 5; if (document.hidden) return; if (pollT >= (ghToken() ? 10 : 30)) { pollT = 0; load(); } }, 5000);
window.__odin = {scene, camera, bots, seats, HANGOUTS, findPath, nearestFree, toWorld, controls, bags};
