// ODIN 黏土辦公室 3D：手捏微縮場景 + 會走動的 Bot
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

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
// 懶骨頭會「吃」人：有人坐下就凹陷、四周鼓起包住角色，帶一點回彈
const bags = [];
function deformBag(b) {
  const p = b.geo.attributes.position, B = b.base, w = b.w;
  for (let i = 0; i < p.count; i++) {
    const x = B[i * 3], y = B[i * 3 + 1], z = B[i * 3 + 2];
    const r2 = x * x + (z - .05) * (z - .05), r = Math.sqrt(r2);
    const up = Math.max(0, y - .25);
    const dent = Math.exp(-r2 / .2) * up * .55;                       // 中間被坐下去
    const rim = Math.exp(-((r - .62) * (r - .62)) / .06);             // 外圈鼓起
    const k = 1 + .085 * w * rim + .03 * w;
    p.setXYZ(i, x * k, y - w * dent + w * rim * .05 * up - w * .04 * up, z * k);
  }
  p.needsUpdate = true; b.geo.computeVertexNormals();
}
function updateBags(dt) {
  for (const b of bags) {
    // 彈簧：坐下時往下沉還會晃一下
    for (let left = Math.min(dt, .5); left > 0; left -= .008) {
      const h = Math.min(.008, left), acc = (b.target - b.w) * 70 - b.vel * 9;
      b.vel += acc * h; b.w += b.vel * h;
    }
    b.w = Math.max(-.3, Math.min(1.4, b.w));
    if (Math.abs(b.w - b.shown) > .002) { deformBag(b); b.shown = b.w; }
  }
}
function beanBag(id, x, z, color, rotY = 0, name) {
  const geo = new THREE.SphereGeometry(.78, 48, 32), p = geo.attributes.position, v = new THREE.Vector3();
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
  const bag = {geo, base: Float32Array.from(p.array), w: 0, vel: 0, target: 0, shown: -1};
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
bookshelf(1.05, Z0 + .35, 1.9, 2.5, .6, 0, 4);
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
const CELL = .2, GX = Math.round(W / CELL), GZ = Math.round(D / CELL), PAD = .32;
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
    this.pos = new THREE.Vector3(); this.heading = 0; this.path = []; this.target = null; this.pose = 'stand'; this.sitT = 0;
    this.t0 = rand() * 10; this.idleHeading = (rand() - .5) * .9; this.nextWander = performance.now() + 12000 + rand() * 30000;
    this.applyStatusLook();
  }
  applyStatusLook() {
    const off = this.a.status === 'offline';
    this.mat.color.set(off ? new THREE.Color(this.color).lerp(new THREE.Color('#B9B2AA'), .65) : this.color);
  }
  goTo(target, instant) {
    this.target = target;
    const dest = target.seat ? [target.seat.pos.x, target.seat.pos.z] : target.spot;
    if (instant) {
      this.pos.set(dest[0], 0, dest[1]); this.path = [];
      this.heading = target.seat ? target.seat.rotY : this.idleHeading; this.sitT = target.seat ? 1 : 0;
      return;
    }
    const start = [this.pos.x, this.pos.z];
    // 先站起來，再走到座位旁邊，最後滑進座位
    const via = target.seat ? target.seat.approach : dest;
    const leave = this.seatLeave || null;
    this.path = [...(leave ? [leave] : []), ...findPath(leave || start, via)];
    if (target.seat) this.path.push(dest);
    this.seatLeave = null;
  }
  update(dt, t) {
    const walking = this.path.length > 0;
    if (walking) {
      if (this.sitT > 0) { this.sitT = Math.max(0, this.sitT - dt * 3); }
      else {
        const p = this.path[0], dx = p[0] - this.pos.x, dz = p[1] - this.pos.z, d = Math.hypot(dx, dz), step = 1.25 * dt;
        if (d <= step) { this.pos.x = p[0]; this.pos.z = p[1]; this.path.shift(); }
        else { this.pos.x += dx / d * step; this.pos.z += dz / d * step; }
        if (d > .01) { const h = Math.atan2(dx, dz); let dh = h - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); this.heading += dh * Math.min(1, dt * 10); }
        if (!this.path.length && this.target && this.target.seat) this.seatLeave = this.target.seat.approach;
      }
    } else if (this.target && !this.target.seat) {
      let dh = this.idleHeading - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); this.heading += dh * Math.min(1, dt * 4);
    } else if (this.target && this.target.seat) {
      this.sitT = Math.min(1, this.sitT + dt * 3);
      let dh = this.target.seat.rotY - this.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); this.heading += dh * Math.min(1, dt * 8);
    }
    const st = this.a.status, seat = !walking && this.target && this.target.seat;
    const kind = seat ? this.target.seat.kind : null;
    const tt = t + this.t0;
    // 位置與高度
    const bagSeat = this.target && this.target.seat && this.target.seat.bag;
    if (bagSeat) bagSeat.target = Math.max(bagSeat.target, this.sitT * (this.path.length ? 0 : 1));
    const sitH = seat ? this.target.seat.pos.y - (bagSeat ? Math.max(0, bagSeat.w) * .2 : 0) : 0;
    const standLift = .17 * CH;
    const y = lerp(standLift, sitH, this.sitT);
    this.root.position.set(this.pos.x, y, this.pos.z);
    this.root.rotation.y = this.heading;
    // 姿勢
    let bob = 0, sq = 0, tiltX = 0, tiltZ = 0;
    const L = this.legs, A = this.arms;
    if (walking && this.sitT === 0) {
      const ph = tt * 9;
      bob = Math.abs(Math.sin(ph)) * .05;
      L[0].rotation.x = Math.sin(ph) * .6; L[1].rotation.x = -Math.sin(ph) * .6;
      A[0].rotation.x = -Math.sin(ph) * .5; A[1].rotation.x = Math.sin(ph) * .5;
      A[0].rotation.z = -.45; A[1].rotation.z = .45;
      tiltX = .06;
    } else {
      const s = this.sitT;
      L[0].rotation.x = L[1].rotation.x = lerp(0, -1.45, s);
      if (st === 'busy' && seat) {
        const k = Math.sin(tt * 18) * .12;
        A[0].rotation.x = -1.15 + k; A[1].rotation.x = -1.15 - k; A[0].rotation.z = -.15; A[1].rotation.z = .15;
        bob = Math.abs(Math.sin(tt * 9)) * .008;
      } else if (st === 'offline') {
        A[0].rotation.x = A[1].rotation.x = -.3; A[0].rotation.z = -.25; A[1].rotation.z = .25;
        tiltX = .22 * s; tiltZ = .1 * s; sq = Math.sin(tt * 1.2) * .02;
      } else if (kind === 'bag') {
        A[0].rotation.x = A[1].rotation.x = -.6; A[0].rotation.z = -.5; A[1].rotation.z = .5;
        tiltX = -.18 * s; sq = Math.sin(tt * 1.7) * .025 + (bagSeat ? Math.max(0, bagSeat.w) * .06 : 0);
      } else {
        // 站著或坐著聊天：偶爾揮手
        const wave = Math.max(0, Math.sin(tt * .7)) > .97;
        A[0].rotation.x = -.15 * s; A[1].rotation.x = wave ? -2.4 + Math.sin(tt * 14) * .3 : -.15 * s;
        A[0].rotation.z = -.45; A[1].rotation.z = wave ? .7 : .45;
        sq = Math.sin(tt * 1.7) * .025;
      }
    }
    this.hip.position.y = bob;
    this.hip.scale.set(1 + sq, 1 - sq, 1 + sq);
    this.hip.rotation.set(tiltX, 0, tiltZ);
    // 眨眼 / 睡覺
    const blink = (tt % 5.3) < .12;
    const closed = st === 'offline';
    this.eyes.forEach(e => e.scale.y = closed ? .18 : blink ? .15 : 1.1);
    this.ring.visible = st === 'busy' && !!seat && this.sitT > .9;
    if (this.ring.visible) { this.ring.position.set(this.pos.x, .04, this.pos.z); const k = 1 + (tt * .8 % 1) * .3; this.ring.scale.set(k, k, k); this.ring.material.opacity = .9 * (1 - (tt * .8 % 1)); }
    if (seat && seat.glow) {}
    if (this.target && this.target.seat && this.target.seat.glow) this.target.seat.glow.material.opacity = st === 'busy' && seat ? .55 + Math.sin(tt * 3) * .1 : 0;
  }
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
camera.lookAt(.2, -.45, .1);

const canvas = document.getElementById('c3d');
const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
let composer = null, gtao = null;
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
    if (b.a.status !== 'idle' || b.path.length || now < b.nextWander) continue;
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
  const c = [...bots.values()].filter(b => !b.path.length);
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
    const txt = shown.has(b.a.id) && !b.path.length ? bubbleText.get(b.a.id) : '';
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
function whereText(b) { if (!b) return '—'; if (b.path.length) return '走動中'; if (b.target && b.target.seat) return b.target.seat.name; return '站著聊天'; }
function openPanel(id) {
  const a = state.agents.find(x => x.id === id); if (!a) return;
  state.sel = id;
  const b = bots.get(id), gc = GROUPS[a.group] || OTHER, c = b ? b.color : '#C9A27E';
  const sh = (hex, t) => { const C = new THREE.Color(hex); C.lerp(new THREE.Color(t > 0 ? '#FFF8EE' : '#2B1A12'), Math.abs(t)); return '#' + C.getHexString(); };
  document.getElementById('pbody').innerHTML = `
    <div class="ava" style="background:radial-gradient(circle at 35% 28%, ${sh(c,.35)}, ${c} 55%, ${sh(c,-.25)})">${esc(a.emoji || '🙂')}</div>
    <h2>${esc(a.name)}</h2><div class="role">${esc(a.role || '')}</div>
    <dl class="kv">
      <dt>狀態</dt><dd><span class="dot d-${a.status}"></span> ${STATUS_TXT[a.status] || a.status}</dd>
      <dt>正在做</dt><dd>${esc(a.activity || (a.status === 'busy' ? '工作中' : '—'))}</dd>
      <dt>團隊</dt><dd><span class="dot" style="background:${gc.c}"></span> ${esc(gc.name)}</dd>
      <dt>目前位置</dt><dd>${whereText(b)}</dd>
      <dt>最後活動</dt><dd>${rel(a.lastActiveAt)}（${fmt(a.lastActiveAt)}）</dd>
    </dl>
    ${(a.bubbles || []).length ? `<h4>最近在聊</h4><div class="says">${a.bubbles.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
    <div class="idtxt">ID：${esc(a.id)}</div>`;
  const p = document.getElementById('panel'); p.classList.add('open'); p.setAttribute('aria-hidden', 'false');
}
function closePanel() { state.sel = null; const p = document.getElementById('panel'); p.classList.remove('open'); p.setAttribute('aria-hidden', 'true'); }
function renderChrome() {
  const A = state.agents, n = A.length;
  const busy = A.filter(a => a.status === 'busy'), idle = A.filter(a => a.status === 'idle'), off = A.filter(a => a.status === 'offline');
  let v;
  if (!busy.length && !off.length) v = `${n} 位 Bot 全部閒置，大家在辦公室裡晃來晃去聊天。`;
  else if (busy.length) v = `${busy.length} 位工作中：${busy.slice(0, 4).map(a => a.name).join('、')}${busy.length > 4 ? ' 等' : ''}｜${idle.length} 位閒置${off.length ? `｜${off.length} 位離線` : ''}`;
  else v = `沒有人在工作｜${idle.length} 位閒置｜${off.length} 位離線`;
  document.getElementById('verdict').textContent = (state.demo ? '【示範】' : '') + v;
  document.getElementById('meta').textContent = `資料更新：${fmt(state.data.updatedAt)}（${rel(state.data.updatedAt)}）${state.fromFallback ? '｜讀不到 status.json，顯示內建資料' : ''}`;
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
function normalize(data) {
  const agents = (data.agents || []).map((a, i) => ({...a, status: ['busy', 'idle', 'offline'].includes(a.status) ? a.status : 'idle', group: a.group || 'OTHER', _i: i}));
  if (state.demo) {
    const pick = [...agents].sort((a, b) => rndI(a._i + 41) - rndI(b._i + 41));
    pick.slice(0, 6).forEach((a, k) => { a.status = 'busy'; a.activity = DEMO_TASKS[k % DEMO_TASKS.length]; });
    pick[6] && (pick[6].status = 'offline');
  }
  return agents;
}
let first = true;
async function load() {
  let data;
  try { const r = await fetch('./status.json?t=' + Date.now(), {cache: 'no-store'}); if (!r.ok) throw 0; data = await r.json(); state.fromFallback = false; }
  catch (e) { data = JSON.parse(document.getElementById('fallback').textContent); state.fromFallback = true; }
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
  if (state.sel) openPanel(state.sel);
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
canvas.addEventListener('click', ev => { const b = pickBot(ev); if (b) { openPanel(b.a.id); ev.stopPropagation(); } });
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

/* ============================== 主迴圈 ============================== */
const timer = new THREE.Timer(); timer.connect(document);
const SPEEDUP = +(params.get('speed') || 1);
let ovT = 0, useAOnow = true; const perf = {n: 0, acc: 0};
function frame() {
  timer.update(); const dt = Math.min(.05, timer.getDelta()) * SPEEDUP, t = timer.getElapsed() * SPEEDUP, now = performance.now() * SPEEDUP;
  wander(now);
  for (const bg of bags) bg.target = 0;
  for (const b of bots.values()) b.update(dt, t);
  updateBags(dt);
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
load().then(() => { requestAnimationFrame(frame); document.body.classList.add('ready'); });
setInterval(rotateBubbles, 4500);
setInterval(load, 60000);
window.__odin = {scene, camera, bots, seats, HANGOUTS, findPath, nearestFree, toWorld};
