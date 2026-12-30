// Procedural coastal city. North is -z, the sea is east (+x).
import * as THREE from 'three';

export function buildWorld() {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const chunks = new Map();
  const colliders = [], rails = [], map = [], signs = [], billboards = [], wheels = [], paths = [], lamps = [], vehicles = [];
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const col = new THREE.Color();

  // Rolling coastal terrain: flat near beach/skate park/airport, smooth hills rising inland!
  const sStep = (e0, e1, v) => { const t = THREE.MathUtils.clamp((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  function terrainY(x, z) {
    if (x >= 38 || z >= 268) return 0;
    const inland = sStep(38, -280, x);
    const southFlat = 1 - sStep(205, 268, z);
    const northFlat = 1 - sStep(-192, -242, z) * sStep(28, 82, x);
    const spaceFlat = sStep(-280, -310, x) * sStep(12, -18, z) * (1 - sStep(-155, -185, z));
    const rolling = (
      inland * 8.2 +
      Math.sin(x * 0.023 + 0.5) * Math.cos(z * 0.021 - 0.3) * 3.1 * sStep(38, -40, x) +
      Math.sin((x - z) * 0.015) * 2.0 * sStep(38, -60, x)
    );
    const raw = Math.max(0, rolling * southFlat * northFlat);
    return THREE.MathUtils.lerp(raw, 9.2, spaceFlat);
  }

  let target = null; // set while building a moving model
  function add(geo, x, y, z, color, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, mat = 'default') {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    M.compose(V(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), V(sx, sy, sz));
    g.applyMatrix4(M);
    const key = Math.floor(x / 140) + ',' + Math.floor(z / 140) + ':' + mat;
    let c = target || chunks.get(key);
    if (!c) chunks.set(key, (c = { p: [], c: [], mat }));
    col.set(color);
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) { c.p.push(p[i], p[i + 1], p[i + 2]); c.c.push(col.r, col.g, col.b); }
    g.dispose();
  }
  const BOX = new THREE.BoxGeometry(1, 1, 1);
  const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 18);
  const TAPER = new THREE.CylinderGeometry(0.36, 0.5, 1, 16);
  const CONE = new THREE.ConeGeometry(0.5, 1, 16);
  const BALL = new THREE.IcosahedronGeometry(0.5, 2);
  const BALL_SM = new THREE.IcosahedronGeometry(0.5, 1);
  const ROCK = new THREE.IcosahedronGeometry(0.5, 2);

  // box with base at y
  function box(x, y, z, w, h, d, color, solid = false, ry = 0, mat = 'default') {
    add(BOX, x, y + h / 2, z, color, 0, ry, 0, w, h, d, mat);
    if (solid) colliders.push({ t: 'box', x, y: y + h / 2, z, hx: w / 2, hy: h / 2, hz: d / 2, ry });
  }
  function hull(pts, color, mat = 'wood') {
    // 8 points: bottom quad (0-3) then top quad (4-7), each in order
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const c = pts.reduce((a, p) => a.add(V(...p)), V(0, 0, 0)).divideScalar(8);
    const pos = [];
    for (const t of f) {
      let [a, b, d] = t.map((i) => V(...pts[i]));
      const n = b.clone().sub(a).cross(d.clone().sub(a));
      if (n.lengthSq() < 1e-9) continue;
      if (n.dot(a.clone().sub(c)) < 0) [b, d] = [d, b];
      pos.push(...a, ...b, ...d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    add(g, 0, 0, 0, color, 0, 0, 0, 1, 1, 1, mat);
    colliders.push({ t: 'hull', pts: new Float32Array(pts.flat()) });
  }
  // ramp rising along direction (dx,dz) from the low edge centre (x,z)
  function ramp(x, z, dx, dz, len, w, h, color, y0 = 0) {
    const px = -dz * w / 2, pz = dx * w / 2, ex = x + dx * len, ez = z + dz * len;
    const low = [[x + px, y0, z + pz], [x - px, y0, z - pz]], hi = [[ex - px, y0, ez - pz], [ex + px, y0, ez + pz]];
    hull([low[0], low[1], hi[0], hi[1],
      [x + px, y0 + 0.02, z + pz], [x - px, y0 + 0.02, z - pz], [ex - px, y0 + h, ez - pz], [ex + px, y0 + h, ez + pz]], color);
  }
  // quarter pipe: starts flat at (x,z), curves up toward (dx,dz)
  function quarter(x, z, dx, dz, w, h, R, color) {
    const max = Math.acos(1 - h / R), N = 20, px = -dz * w / 2, pz = dx * w / 2;
    const at = (i) => { const a = (max * i) / N; return [R * Math.sin(a), R * (1 - Math.cos(a))]; };
    for (let i = 0; i < N; i++) {
      const [d0, y0] = at(i), [d1, y1] = at(i + 1);
      const P = (d, y, s) => [x + dx * d + px * s, y, z + dz * d + pz * s];
      hull([P(d0, 0, 1), P(d0, 0, -1), P(d1, 0, -1), P(d1, 0, 1), P(d0, y0 + 0.01, 1), P(d0, y0 + 0.01, -1), P(d1, y1, -1), P(d1, y1, 1)], color);
    }
    const end = R * Math.sin(max);
    const dw = dx ? 2.6 : w, dd = dx ? w : 2.6;
    box(x + dx * (end + 1.3), 0, z + dz * (end + 1.3), dw, h, dd, '#d9a47c', true);
    const lx = x + dx * end, lz = z + dz * end;
    rail([lx + px, h + 0.05, lz + pz], [lx - px, h + 0.05, lz - pz], false);
  }
  function rail(a, b, posts = true, color = '#d9534f') {
    rails.push({ a: V(...a), b: V(...b) });
    const d = V(...b).sub(V(...a)), len = d.length(), mid = V(...a).add(V(...b)).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize());
    const e = new THREE.Euler().setFromQuaternion(q);
    add(CYL, mid.x, mid.y - 0.05, mid.z, color, e.x, e.y, e.z, 0.12, len, 0.12, 'metal');
    if (posts) for (const t of [0.08, 0.5, 0.92]) {
      const p = V(...a).lerp(V(...b), t);
      add(CYL, p.x, p.y - 0.3, p.z, '#8e96a3', 0, 0, 0, 0.1, 0.55, 0.1, 'metal');
    }
  }
  function palm(x, z, y = null) {
    const gy = y === null ? terrainY(x, z) : y;
    const h = 5 + rnd() * 2.5, lean = (rnd() - 0.5) * 0.9;
    for (let i = 0; i < 6; i++) add(TAPER, x + lean * (i / 6) ** 2, gy + (i + 0.5) * (h / 6), z, i % 2 ? '#b97a4a' : '#a86b40', 0, 0, 0, 0.5 - i * 0.03, h / 6 + 0.05, 0.5 - i * 0.03, 'wood');
    const tx = x + lean, ty = gy + h;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      add(BALL, tx + Math.cos(a) * 1.15, ty - 0.15, z + Math.sin(a) * 1.15, i % 2 ? '#5da44b' : '#77bb52', 0, -a, -0.35, 2.7, 0.35, 0.9, 'leaves');
    }
    add(BALL, tx, ty, z, '#8a5a32', 0, 0, 0, 0.7, 0.7, 0.7, 'wood');
    colliders.push({ t: 'box', x, y: gy + 1.5, z, hx: 0.22, hy: 1.5, hz: 0.22, ry: 0 });
  }
  function pine(x, z, y = null) {
    const gy = y === null ? terrainY(x, z) : y;
    add(TAPER, x, gy + 0.65, z, '#734b2e', 0, 0, 0, 0.42, 1.3, 0.42, 'wood');
    colliders.push({ t: 'box', x, y: gy + 0.65, z, hx: 0.2, hy: 0.65, hz: 0.2, ry: 0 });
    const shades = ['#2c593c', '#356a46', '#417c50', '#4f8f59', '#61a162'];
    const leanX = (rnd() - 0.5) * 0.06, leanZ = (rnd() - 0.5) * 0.06;
    for (let i = 0; i < 5; i++) {
      add(CONE, x + leanX * i, gy + 1.35 + i * 0.68, z + leanZ * i, shades[i], leanZ * 0.4, rnd() * 3.1, -leanX * 0.4, 2.5 - i * 0.38, 1.45 - i * 0.08, 2.5 - i * 0.38, 'leaves');
    }
  }
  function tree(x, z) {
    const gy = terrainY(x, z);
    add(TAPER, x, gy + 0.85, z, '#7a5234', 0, 0, 0, 0.44, 1.7, 0.44, 'wood');
    colliders.push({ t: 'box', x, y: gy + 0.85, z, hx: 0.22, hy: 0.85, hz: 0.22, ry: 0 });
    const baseG = pick(['#508844', '#5c9449', '#4a7f47']);
    const midG = pick(['#6aa44c', '#76b050', '#609c4d']);
    const topG = pick(['#84be56', '#91c95b', '#79b552']);
    // Layered organic multi-lobe canopy instead of a single uniform ball
    add(BALL, x, gy + 2.35, z, baseG, rnd(), rnd(), 0, 2.25, 1.65, 2.25, 'leaves');
    add(BALL, x + 0.65, gy + 2.55, z + 0.45, midG, rnd(), rnd(), 0, 1.55, 1.35, 1.55, 'leaves');
    add(BALL, x - 0.6, gy + 2.45, z - 0.4, midG, rnd(), rnd(), 0, 1.5, 1.3, 1.5, 'leaves');
    add(BALL, x - 0.2, gy + 3.1, z + 0.25, topG, rnd(), rnd(), 0, 1.6, 1.25, 1.6, 'leaves');
  }
  function lamp(x, z, dx) {
    const gy = terrainY(x, z);
    box(x, gy - 0.4, z, 0.22, 5.4, 0.22, '#8b94a3', true, 0, 'metal');
    box(x + dx * 0.6, gy + 4.9, z, 1.4, 0.14, 0.14, '#8b94a3', false, 0, 'metal');
    box(x + dx * 1.3, gy + 4.75, z, 0.6, 0.25, 0.45, '#ffe6a3');
    lamps.push({ x: x + dx * 1.3, y: gy + 4.65, z });
    if (rnd() < 0.4) box(x + dx * 0.5, gy + 2.8, z, 0.8, 1.7, 0.08, '#e05260');
  }
  function bench(x, z, ry = 0) {
    const gy = terrainY(x, z);
    box(x, gy + 0.45, z, 2.2, 0.12, 0.6, '#d9934f', false, ry, 'wood');
    box(x - Math.sin(ry) * 0.3, gy + 0.75, z - Math.cos(ry) * 0.3, 2.2, 0.35, 0.1, '#d9934f', false, ry, 'wood');
    box(x, gy - 0.2, z, 1.9, 0.65, 0.35, '#6b4a3a', true, ry, 'wood');
  }
  function umbrella(x, z) {
    box(x, 0, z, 0.12, 2.4, 0.12, '#f4efe6');
    add(CONE, x, 2.65, z, '#e8504f', 0, 0, 0, 3.2, 0.7, 3.2);
    add(CONE, x, 2.72, z, '#fbf3e8', 0, 0.45, 0, 2.3, 0.68, 2.3);
    box(x + 1.2, 0.2, z, 0.7, 0.15, 1.7, '#c98652');
  }

  const toGeometry = (c, uvScale = 0.28) => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(c.p);
    const cols = new Float32Array(c.c);
    // generate distortion-free triplanar UVs + natural edge/AO/sunlit vertex shading!
    const uv = new Float32Array((pos.length / 3) * 2);
    for (let i = 0, u = 0; i < pos.length; i += 9, u += 6) {
      const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
      const bx = pos[i + 3], by = pos[i + 4], bz = pos[i + 5];
      const cx = pos[i + 6], cy = pos[i + 7], cz = pos[i + 8];
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      const cnx = e1y * e2z - e1z * e2y;
      const cny = e1z * e2x - e1x * e2z;
      const cnz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(cnx, cny, cnz) || 1;
      const fnx = cnx / nLen, fny = cny / nLen, fnz = cnz / nLen;
      const nx = Math.abs(cnx), ny = Math.abs(cny), nz = Math.abs(cnz);
      if (ny >= nx && ny >= nz) {
        uv[u] = ax * uvScale; uv[u + 1] = az * uvScale;
        uv[u + 2] = bx * uvScale; uv[u + 3] = bz * uvScale;
        uv[u + 4] = cx * uvScale; uv[u + 5] = cz * uvScale;
      } else if (nx >= nz) {
        uv[u] = az * uvScale; uv[u + 1] = ay * uvScale;
        uv[u + 2] = bz * uvScale; uv[u + 3] = by * uvScale;
        uv[u + 4] = cz * uvScale; uv[u + 5] = cy * uvScale;
      } else {
        uv[u] = ax * uvScale; uv[u + 1] = ay * uvScale;
        uv[u + 2] = bx * uvScale; uv[u + 3] = by * uvScale;
        uv[u + 4] = cx * uvScale; uv[u + 5] = cy * uvScale;
      }
      // Subtle directional face tint + ground-contact AO on vertical surfaces
      const sunBias = fny > 0.65 ? 1.04 : fny < -0.25 ? 0.82 : (0.95 + (fnx * 0.6 + fnz * 0.4) * 0.06);
      const isVertical = Math.abs(fny) < 0.65;
      for (let v = 0; v < 9; v += 3) {
        const vx = pos[i + v], vy = pos[i + v + 1], vz = pos[i + v + 2];
        const ao = isVertical && vy < 2.2 ? (0.85 + Math.max(0, vy / 2.2) * 0.15) : 1.0;
        const grain = 1 + Math.sin(vx * 0.37 + vz * 0.29 + vy * 0.53) * 0.03;
        const mul = sunBias * ao * grain;
        cols[i + v] = Math.min(1, cols[i + v] * mul * (fny > 0.65 ? 1.02 : 1));
        cols[i + v + 1] = Math.min(1, cols[i + v + 1] * mul);
        cols[i + v + 2] = Math.min(1, cols[i + v + 2] * mul * (fny < 0.2 ? 1.03 : 0.99));
      }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  };

  // ---------- vehicles (+z is forward) ----------
  const PAINT = ['#e8505f', '#f5b72c', '#4f9fd6', '#f4efe6', '#69b58a', '#9a7bc4', '#e8804a', '#4d5270', '#ee8fb0'];
  const SIZE = { sedan: [1.8, 4], taxi: [1.8, 4], van: [1.9, 4.4], bus: [2.3, 8], fueltruck: [2.4, 9.2], police: [1.85, 4.2], icecream: [2.1, 4.8], helicopter: [3.4, 8.6], challenger: [2.0, 4.9], jetski: [1.3, 3.1] };
  const SPEC = {
    sedan:      { name: 'Sedan',               maxSpeed: 28, accel: 17, turn: 2.7, drift: 0.78 },
    taxi:       { name: 'City Taxi',           maxSpeed: 27, accel: 16, turn: 2.7, drift: 0.78 },
    van:        { name: 'Delivery Van',        maxSpeed: 23, accel: 13, turn: 2.3, drift: 0.72 },
    bus:        { name: 'Metro Bus',           maxSpeed: 20, accel: 9.5, turn: 1.7, drift: 0.65 },
    fueltruck:  { name: 'Fuel Tanker Truck',   maxSpeed: 22, accel: 11, turn: 1.8, drift: 0.65 },
    police:     { name: 'Police Cruiser',      maxSpeed: 33, accel: 21, turn: 2.9, drift: 0.82 },
    icecream:   { name: 'Ice Cream Truck',     maxSpeed: 24, accel: 14, turn: 2.3, drift: 0.72 },
    helicopter: { name: 'Coastal Helicopter',  maxSpeed: 36, accel: 22, turn: 2.2, drift: 0.9 },
    challenger: { name: 'Dodge Challenger',    maxSpeed: 42, accel: 27, turn: 3.1, drift: 0.88 },
    jetski:     { name: 'Wave Runner Jet Ski', maxSpeed: 34, accel: 24, turn: 3.1, drift: 0.9 },
  };
  function vehicleParts(type, paint) {
    const [w, l] = SIZE[type], P = []; // x, base y, z, width, height, length, colour
    const b = (...a) => P.push(a);
    const glass = '#5b7fa8';
    if (type === 'tuktuk') {
      b(0, 0.35, -0.3, w, 0.45, 1.7, paint); b(0, 0.35, 0.9, 0.55, 0.75, 0.6, paint);
      for (const x of [-0.62, 0.62]) for (const z of [-1.05, 0.35]) b(x, 0.8, z, 0.08, 1.05, 0.08, '#d9d5de');
      b(0, 1.85, -0.3, w + 0.1, 0.16, 1.85, '#f5c842'); b(0, 0.8, -0.85, w * 0.85, 0.35, 0.45, '#b8404c');
      b(0, 1.1, 1.1, 0.5, 0.35, 0.06, glass); b(0, 0.55, 1.22, 0.22, 0.18, 0.06, '#fff3b0');
    } else {
      const isCop = type === 'police';
      const bodyColor = isCop ? '#242736' : paint;
      const roofColor = isCop ? '#f4f6fa' : paint;
      const tall = type === 'bus' ? 2.1 : (type === 'van' || type === 'icecream') ? 1.25 : 0.62;
      b(0, 0.35, 0, w, type === 'bus' ? 0.75 : 0.62, l, bodyColor);
      if (isCop) b(0, 0.37, -0.1, w + 0.03, 0.56, l * 0.44, '#f4f6fa');
      const cl = type === 'bus' ? l - 0.2 : (type === 'van' || type === 'icecream') ? l * 0.72 : l * 0.5;
      const cz = type === 'bus' ? 0 : (type === 'van' || type === 'icecream') ? -l * 0.12 : -l * 0.06;
      const base = type === 'bus' ? 1.1 : 0.97, gh = type === 'bus' ? 1.05 : tall * 0.82;
      b(0, base, cz, w - 0.16, gh, cl, glass);
      b(0, base + gh, cz, w - 0.08, type === 'bus' ? 0.4 : 0.14, cl + 0.08, roofColor);
      for (let z = -cl / 2; z <= cl / 2 + 0.01; z += cl / Math.round(cl / 1.3)) b(0, base, cz + z, w - 0.1, gh, 0.1, roofColor);
      for (const x of [-w * 0.32, w * 0.32]) { b(x, 0.68, l / 2, 0.38, 0.18, 0.08, '#fff3b0'); b(x, 0.68, -l / 2, 0.38, 0.18, 0.08, '#c4283a'); }
      // front grille & side mirrors for extra vehicle detail
      b(0, 0.56, l / 2 + 0.02, w * 0.42, 0.24, 0.06, '#34323c');
      for (const s of [-1, 1]) b(s * (w / 2 + 0.08), base + 0.14, cz + cl * 0.36, 0.16, 0.12, 0.14, bodyColor);
      b(0, 0.36, l / 2 + 0.04, w * 0.96, 0.2, 0.12, '#cfccd6'); b(0, 0.36, -l / 2 - 0.04, w * 0.96, 0.2, 0.12, '#cfccd6');
      if (type === 'taxi') b(0, base + gh + 0.14, cz, 0.7, 0.28, 0.32, '#fff3b0');
      if (isCop) {
        b(0, base + gh + 0.14, cz + 0.05, 1.12, 0.1, 0.24, '#242736');
        b(-0.34, base + gh + 0.22, cz + 0.05, 0.38, 0.18, 0.22, '#ff3344');
        b(0.34, base + gh + 0.22, cz + 0.05, 0.38, 0.18, 0.22, '#2d7dff');
      }
    }
    return P;
  }
  const WHEEL = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
  function drawVehicle(type, paint, x, z, ry) {
    const c = Math.cos(ry), s = Math.sin(ry), [w, l] = SIZE[type];
    const at = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    for (const [lx, y, lz, bw, bh, bl, color] of vehicleParts(type, paint)) {
      const [px, pz] = at(lx, lz);
      add(BOX, px, y + bh / 2, pz, color, 0, ry, 0, bw, bh, bl);
    }
    const wheelAt = type === 'tuktuk' ? [[-0.65, -0.8], [0.65, -0.8], [0, 1.05]] : [-1, 1].flatMap((a) => [-1, 1].map((d) => [a * (w / 2 - 0.08), d * (l / 2 - (type === 'bus' ? 1.4 : 0.85))]));
    for (const [lx, lz] of wheelAt) {
      const [px, pz] = at(lx, lz);
      for (const [r, t, color] of [[0.72, 0.3, '#2f2b33'], [0.36, 0.34, '#d9d5de']]) {
        const g = WHEEL.clone().rotateZ(Math.PI / 2).scale(t, r, r);
        add(g, px, 0.36, pz, color, 0, ry);
      }
    }
  }
  function makeVehicle(type, paint, extra) {
    const [w, l] = SIZE[type];
    const spec = SPEC[type];
    return {
      id: vehicles.length, type, name: spec.name, paint, w, l,
      maxSpeed: spec.maxSpeed, accel: spec.accel, turn: spec.turn, drift: spec.drift,
      isPolice: type === 'police', isHeli: type === 'helicopter', isWater: type === 'jetski', rotorSpeed: 0, sirenOn: false,
      hp: (type === 'police' || type === 'bus' || type === 'fueltruck') ? 140 : 100,
      maxHp: (type === 'police' || type === 'bus' || type === 'fueltruck') ? 140 : 100,
      wrecked: false, fireT: 0,
      x: 0, y: 0, z: 0, ry: 0, vx: 0, vy: 0, vz: 0, speed: 0,
      pitch: 0, roll: 0, grounded: true, air: 0, drifting: false,
      mode: 'parked', // 'parked' | 'traffic' | 'player' | 'chase'
      pts: null, len: 0, s: 0, cruise: 0,
      geo: model(() => drawVehicle(type, paint, 0, 0, 0)),
      ...extra,
    };
  }
  function parkedCar(x, z, ry, forcedType, forcedPaint) {
    const type = forcedType || pick(['sedan', 'sedan', 'taxi', 'van', 'fueltruck']);
    const paint = forcedPaint || (type === 'taxi' ? '#f5b72c' : pick(PAINT));
    vehicles.push(makeVehicle(type, paint, { x, y: terrainY(x, z), z, ry, mode: 'parked' }));
  }
  function model(draw) {
    target = { p: [], c: [] };
    draw();
    const g = toGeometry(target);
    target = null;
    return g;
  }

  // ---------- park and street furniture ----------
  function bush(x, z) {
    const gy = terrainY(x, z);
    const c1 = pick(['#4e8846', '#5a944a', '#447b48']);
    const c2 = pick(['#6ea84e', '#7cb553', '#609e50']);
    add(BALL, x, gy + 0.34, z, c1, rnd(), rnd(), 0, 1.15, 0.82, 1.15, 'leaves');
    add(BALL, x + 0.42, gy + 0.28, z + 0.22, c2, rnd(), rnd(), 0, 0.78, 0.65, 0.78, 'leaves');
    add(BALL, x - 0.36, gy + 0.3, z - 0.2, c2, rnd(), rnd(), 0, 0.72, 0.62, 0.72, 'leaves');
  }
  function flowers(x, z, w, d) {
    const gy = terrainY(x, z);
    box(x, gy - 0.15, z, w, 0.33, d, '#8a6248');
    for (let i = 0; i < w * d * 2.5; i++) add(BALL_SM, x + (rnd() - 0.5) * (w - 0.3), gy + 0.3, z + (rnd() - 0.5) * (d - 0.3), pick(['#e8505f', '#f5b72c', '#ee8fb0', '#f7f3ff', '#9a7bc4']), 0, rnd(), 0, 0.32, 0.3, 0.32);
  }
  function garden(cx, cz, variant) {
    const sy = 0.28;
    flat(cx - 12.4, cx + 12.4, cz - 12.4, cz + 12.4, '#8fc461', sy + 0.02, 'grass');
    flat(cx - 1.5, cx + 1.5, cz - 12.8, cz + 12.8, '#ead8bd', sy + 0.035);
    flat(cx - 12.8, cx + 12.8, cz - 1.5, cz + 1.5, '#ead8bd', sy + 0.04);
    map.push({ x: cx - 12.4, z: cz - 12.4, w: 24.8, d: 24.8, c: '#9ccb6c' });
    if (variant === 0) { // fountain
      add(CYL, cx, sy + 0.25, cz, '#d9cfc8', 0, 0, 0, 6, 0.5, 6); add(CYL, cx, sy + 0.52, cz, '#69c6dd', 0, 0, 0, 5.4, 0.06, 5.4);
      add(CYL, cx, sy + 1.1, cz, '#d9cfc8', 0, 0, 0, 0.7, 1.4, 0.7); add(CYL, cx, sy + 1.85, cz, '#d9cfc8', 0, 0, 0, 2.2, 0.25, 2.2);
      add(CONE, cx, sy + 2.5, cz, '#a8e2ef', 0, 0, 0, 0.8, 1.2, 0.8);
      colliders.push({ t: 'box', x: cx, y: sy + 0.3, z: cz, hx: 2.4, hy: 0.3, hz: 2.4, ry: 0 });
      for (const s of [-1, 1]) { rail([cx - 2, sy + 0.6, cz + s * 3.6], [cx + 2, sy + 0.6, cz + s * 3.6]); flowers(cx + s * 7, cz - 7, 4, 2); flowers(cx - s * 7, cz + 7, 4, 2); }
    } else if (variant === 1) { // pond and pavilion
      add(CYL, cx + 7, sy + 0.08, cz + 7, '#d9cfc8', 0, 0, 0, 10, 0.1, 9); add(CYL, cx + 7, sy + 0.1, cz + 7, '#56b8d6', 0, 0, 0, 9, 0.1, 8);
      for (let i = 0; i < 6; i++) add(CYL, cx + 7 + (rnd() - 0.5) * 5, sy + 0.17, cz + 7 + (rnd() - 0.5) * 5, '#5da44b', 0, 0, 0, 0.8, 0.05, 0.8);
      for (const a of [-1, 1]) for (const b of [-1, 1]) box(cx - 7 + a * 2.2, sy, cz - 7 + b * 2.2, 0.25, 2.8, 0.25, '#fbf3e8', true);
      add(CONE, cx - 7, sy + 3.6, cz - 7, '#c95f6e', 0, Math.PI / 4, 0, 7.6, 1.7, 7.6);
      bench(cx + 3, cz - 6); flowers(cx - 7, cz + 7, 5, 3);
    } else { // playground
      flat(cx + 2.5, cx + 12, cz + 2.5, cz + 12, '#e9a47e', sy + 0.05);
      for (const z of [5, 9]) box(cx + 4, sy, cz + z, 0.18, 2.6, 0.18, '#4f9fd6', true);
      box(cx + 4, sy + 2.6, cz + 7, 0.18, 0.18, 4.2, '#4f9fd6');
      for (const z of [6.2, 7.8]) { box(cx + 4, sy + 0.8, cz + z, 0.5, 0.08, 0.7, '#f5b72c'); box(cx + 4, sy + 0.85, cz + z, 0.04, 1.75, 0.04, '#6d6670'); }
      box(cx + 9.5, sy, cz + 6, 1.8, 1.6, 1.8, '#f5b72c', true);
      ramp(cx + 9.5, cz + 10.5, 0, -1, 3.6, 1.2, 1.6, '#e8505f', sy);
      flowers(cx - 7, cz - 7, 5, 3); bench(cx - 7, cz + 5);
    }
    for (let i = 0; i < 26; i++) {
      const a = rnd() * Math.PI * 2, r = 8 + rnd() * 5;
      const x = cx + Math.max(-12, Math.min(12, Math.cos(a) * r * 1.3)), z = cz + Math.max(-12, Math.min(12, Math.sin(a) * r * 1.3));
      if (Math.abs(x - cx) < 3 || Math.abs(z - cz) < 3 || (Math.abs(x - cx - 7) < 6 && Math.abs(z - cz - 7) < 6) || (Math.abs(x - cx + 7) < 4.5 && Math.abs(z - cz + 7) < 4.5)) continue;
      if (i % 3 === 0) bush(x, z); else if (i % 7 === 1) palm(x, z); else tree(x, z);
    }
    lamp(cx - 2.6, cz - 9, 1); lamp(cx + 2.6, cz + 12, -1);
  }
  function stall(x, z) {
    const gy = terrainY(x, z);
    box(x, gy - 0.2, z, 1.8, 1.3, 1, '#c98652', true, 0, 'wood');
    for (const s of [-0.8, 0.8]) box(x + s, gy + 1.1, z, 0.08, 1.1, 0.08, '#6d6670', false, 0, 'metal');
    add(CONE, x, gy + 2.55, z, pick(['#e8505f', '#4f9fd6', '#f5b72c', '#69b58a']), 0, Math.PI / 4, 0, 3, 0.7, 2.2);
    for (let i = 0; i < 5; i++) add(BALL, x - 0.6 + i * 0.3, gy + 1.22, z, pick(['#f5b72c', '#e8804a', '#8cc453']), 0, 0, 0, 0.28, 0.28, 0.28);
  }

  const WALLS = ['#e8c8a8', '#efe0c8', '#dfb096', '#c5d4e2', '#e4c2b8', '#cfd9be', '#ece6da', '#dfa278'];
  const ROOFS = ['#c96058', '#c67d4a', '#7888a2', '#5e928d', '#b45664'];
  const SHOPS = ['SURF SHOP', 'NOODLES', 'CAFE', 'BOARD CO.', 'RECORDS', 'BAKERY', 'GELATO', 'BOOKS', 'ARCADE', 'FRUIT BAR'];
  let signCount = 0;
  function building(x, z, w, d, h, face, ry = 0) {
    const wall = pick(WALLS), roof = pick(ROOFS);
    const gy = terrainY(x, z);
    const cR = Math.cos(ry), sR = Math.sin(ry);
    const toW = (lx, lz) => [x + lx * cR + lz * sR, z - lx * sR + lz * cR];
    // Deep hillside stone foundation skirt (anchors buildings cleanly on slopes with zero floating!)
    box(x, gy - 5, z, w + 0.24, 5.65, d + 0.24, '#a69d96', true, ry, 'stone');
    box(x, gy, z, w, h, d, wall, true, ry, 'brick');
    for (const sx of [-w / 2, w / 2]) for (const sz of [-d / 2, d / 2]) {
      const [px, pz] = toW(sx, sz);
      box(px, gy + 0.65, pz, 0.34, h - 0.65, 0.34, '#e6dfd5', false, ry, 'stone');
    }
    box(x, gy + h - 0.25, z, w + 0.36, 0.3, d + 0.36, '#e8e0d5', false, ry, 'stone');
    box(x, gy + h + 0.05, z, w + 0.6, 0.45, d + 0.6, roof, false, ry, 'stone');
    if (rnd() < 0.6) {
      const [rx, rz] = toW((rnd() - 0.5) * w * 0.4, (rnd() - 0.5) * d * 0.4);
      box(rx, gy + h + 0.45, rz, 2, 1.1, 2, '#cfc6c0', false, ry);
    }
    for (let fy = 4; fy < h - 1.4; fy += 3) {
      for (let k = -w / 2 + 1.8; k <= w / 2 - 1.6; k += 3) for (const s of [-1, 1]) {
        const [wx1, wz1] = toW(k, s * (d / 2));
        const [wx2, wz2] = toW(k, s * (d / 2 + 0.03));
        box(wx1, gy + fy, wz1, 1.5, 1.6, 0.16, '#fbf5ea', false, ry);
        box(wx2, gy + fy + 0.15, wz2, 1.2, 1.3, 0.16, '#6f93bd', false, ry);
      }
      for (let k = -d / 2 + 1.8; k <= d / 2 - 1.6; k += 3) for (const s of [-1, 1]) {
        const [wx1, wz1] = toW(s * (w / 2), k);
        const [wx2, wz2] = toW(s * (w / 2 + 0.03), k);
        box(wx1, gy + fy, wz1, 0.16, 1.6, 1.5, '#fbf5ea', false, ry);
        box(wx2, gy + fy + 0.15, wz2, 0.16, 1.3, 1.2, '#6f93bd', false, ry);
      }
    }
    // shopfront on the street side
    const [fx, fz] = face, fw = fx ? d : w;
    const [ox, oz] = toW(fx * (w / 2), fz * (d / 2));
    box(ox, gy, oz, fx ? 0.2 : fw * 0.7, 2.4, fz ? 0.2 : fw * 0.7, '#5d7fa6', false, ry);
    const [ax, az] = toW(fx * (w / 2 + 0.65), fz * (d / 2 + 0.65));
    add(BOX, ax, gy + 2.85, az, roof, fz * 0.3, ry, -fx * 0.3, fx ? 1.4 : fw * 0.85, 0.14, fz ? 1.4 : fw * 0.85);
    if (signCount < 70 && rnd() < 0.4) {
      signCount++;
      const [sx, sz] = toW(fx * (w / 2 + 0.15), fz * (d / 2 + 0.15));
      signs.push({ text: pick(SHOPS), x: sx, y: gy + 3.55, z: sz, ry: ry + Math.atan2(fx, fz), w: 4, h: 0.9, bg: roof, fg: '#fff8ec' });
    }
  }

  // ---------- rolling city ground + exact Rapier trimesh collider ----------
  const flat = (x0, x1, z0, z1, color, y, mat = 'default') => box((x0 + x1) / 2, y - 0.1, (z0 + z1) / 2, x1 - x0, 0.1, z1 - z0, color, false, 0, mat);
  // Flat coastal/ocean safety floor collider for beach, peninsula, ocean & pier (x >= 120)
  colliders.push({ t: 'box', x: 310, y: -1, z: 55, hx: 220, hy: 1, hz: 450, ry: 0 });
  map.push({ x: -460, z: -340, w: 860, d: 840, c: '#62b6e0' }); // ocean backdrop
  map.push({ x: -440, z: -320, w: 570, d: 745, c: '#e9e3d8' }, { x: -440, z: -320, w: 570, d: 114, c: '#a9cf7a' });

  // Natural S-curve coastal bay: North Lighthouse Cape -> Crescent Beach Bay -> South Harbor Peninsula!
  function coastX(z) {
    const nc = (z + 255) / 85, sp = (z - 220) / 82;
    const northCape = 36 * Math.exp(-nc * nc);
    const southPeninsula = 114 * Math.exp(-sp * sp);
    const bayWave = Math.sin(z * 0.017 + 0.4) * 14 + Math.cos(z * 0.031 - 0.8) * 6;
    return 158 + bayWave + northCape + southPeninsula;
  }

  // ---------- Bento Box real-life city layout (varied 40x40, 80x40 & 40x80 blocks, 100% orthogonal, zero 45° roads!) ----------
  const RX = [-320, -280, -240, -200, -160, -120, -80, -40, 0, 40, 80, 120];
  const RZ = [-200, -160, -120, -80, -40, 0, 40, 80, 120, 160, 200, 240, 280];
  const inPark = (x, z) => (x === 80 && z > -38 && z < 38) || (x === -320 && z > -162 && z < 2);

  // Continuous major spine avenues (all traffic runs strictly on these paved avenues!)
  const MAJOR_X = new Set([-280, -120, 40, 120]);
  const MAJOR_Z = new Set([-200, -40, 120, 280]);

  // Intentional Bento Box merged superblocks (2x1 wide & 1x2 tall blocks; internal dividing street is cleanly omitted!)
  const BENTO_BLOCKS = [
    { x0: -200, x1: -120, z0: -80,  z1: -40  }, // 2x1 Downtown Financial Superblock (omits x=-160)
    { x0: -80,  x1: 0,    z0: -80,  z1: -40  }, // 2x1 Midtown Civic Superblock (omits x=-40)
    { x0: -120, x1: -40,  z0: -160, z1: -120 }, // 2x1 North Midtown Long Block (omits x=-80)
    { x0: 0,    x1: 40,   z0: -160, z1: -80  }, // 1x2 East Avenue Long Block (omits z=-120)
    { x0: -240, x1: -200, z0: 0,    z1: 80   }, // 1x2 Westside Terraced Long Block (omits z=40)
    { x0: -120, x1: -40,  z0: 120,  z1: 160  }, // 2x1 South Midtown Arcade Block (omits x=-80)
    { x0: 40,   x1: 120,  z0: 160,  z1: 200  }, // 2x1 Harborview Coastal Superblock (omits x=80)
    { x0: -280, x1: -240, z0: 160,  z1: 240  }, // 1x2 West Hills Long Block (omits z=200)
    { x0: -200, x1: -120, z0: 200,  z1: 240  }, // 2x1 South Downtown Long Block (omits x=-160)
    { x0: -40,  x1: 40,   z0: 200,  z1: 240  }, // 2x1 Airport Approach Long Block (omits x=0)
  ];
  const insideBento = (x, z) => BENTO_BLOCKS.some((b) => x > b.x0 + 1 && x < b.x1 - 1 && z > b.z0 + 1 && z < b.z1 - 1);

  const keepXSeg = (rx, z0) => {
    if (inPark(rx, z0 + 20)) return false;
    if (insideBento(rx, z0 + 20)) return false;
    return true;
  };
  const keepZSeg = (rz, x0) => {
    if (rz > -165 && rz < 5 && x0 < -285) return false;
    if (x0 >= 40 && x0 < 120 && Math.abs(rz) < 38) return false; // skate park
    if (insideBento(x0 + 20, rz)) return false;
    return true;
  };

  // Build flat segment list for road distance & minimap queries (100% orthogonal Bento Box roads!)
  const ROAD_SEGS = [];
  for (const rx of RX) {
    for (let i = 0; i < RZ.length - 1; i++) {
      if (keepXSeg(rx, RZ[i])) ROAD_SEGS.push({ ax: rx, az: RZ[i], bx: rx, bz: RZ[i + 1], hw: MAJOR_X.has(rx) ? 5.6 : 5.0 });
    }
  }
  for (const rz of RZ) {
    for (let i = 0; i < RX.length - 1; i++) {
      if (keepZSeg(rz, RX[i])) ROAD_SEGS.push({ ax: RX[i], az: rz, bx: RX[i + 1], bz: rz, hw: MAJOR_Z.has(rz) ? 5.6 : 5.0 });
    }
  }
  const distToSeg = (px, pz, s) => {
    const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? THREE.MathUtils.clamp(((px - s.ax) * dx + (pz - s.az) * dz) / l2, 0, 1) : 0;
    return Math.hypot(px - (s.ax + dx * t), pz - (s.az + dz * t));
  };
  const special = {
    '100,20': 'park', '60,20': 'park', '100,-20': 'park', '60,-20': 'park',
    '100,100': 'plaza', '-60,20': 'green', '-100,-60': 'green', '60,-100': 'plaza', '20,140': 'green', '-140,100': 'plaza',
    '-20,60': 'garden0', '60,100': 'garden1', '-20,-20': 'garden2', '-140,-20': 'garden1', '-60,-140': 'garden0', '100,-140': 'garden2', '-100,140': 'garden0', '60,-60': 'garden1',
    '-220,-100': 'garden0', '-220,60': 'plaza', '-260,180': 'green', '-180,220': 'garden1', '-60,260': 'plaza', '60,220': 'garden2', '20,260': 'green', '-260,-20': 'garden2',
    '-140,-100': 'sky0', '-180,-60': 'sky1', '-180,20': 'sky2', '-220,-20': 'sky0',
    '-100,-20': 'sky2', '-60,100': 'sky1', '-180,140': 'sky0', '-220,140': 'sky1',
    '-60,-60': 'cityhall', '-140,20': 'hospital', '-20,-100': 'policehq', '20,60': 'museum', '-100,60': 'library', '20,20': 'church',
    '-300,60': 'sky0', '-300,100': 'garden1', '-300,140': 'plaza', '-300,180': 'sky1', '-300,220': 'green', '-300,-180': 'garden0',
    '-300,-140': 'park', '-300,-100': 'park', '-300,-60': 'park', '-300,-20': 'park',
  };

  // Build exact continuous terrain mesh (5.3m cells for crisp diagonal roads & roundabouts!) + matching Rapier trimesh collider!
  const TG_X0 = -430, TG_X1 = 126, TG_Z0 = -310, TG_Z1 = 426;
  const TG_NX = 104, TG_NZ = 136;
  const TG_SX = (TG_X1 - TG_X0) / TG_NX, TG_SZ = (TG_Z1 - TG_Z0) / TG_NZ;
  const tgVerts = new Float32Array((TG_NX + 1) * (TG_NZ + 1) * 3);
  const tgIndices = new Uint32Array(TG_NX * TG_NZ * 6);
  const tgIdx = (ix, iz) => iz * (TG_NX + 1) + ix;
  for (let iz = 0; iz <= TG_NZ; iz++) {
    const z = TG_Z0 + iz * TG_SZ;
    for (let ix = 0; ix <= TG_NX; ix++) {
      const x = TG_X0 + ix * TG_SX;
      const id = tgIdx(ix, iz) * 3;
      tgVerts[id] = x; tgVerts[id + 1] = terrainY(x, z); tgVerts[id + 2] = z;
    }
  }
  const tgBuckets = {
    asphalt: { p: [], c: [], uv: [], mat: 'asphalt' },
    grass:   { p: [], c: [], uv: [], mat: 'grass' },
    default: { p: [], c: [], uv: [], mat: 'default' },
  };
  const isRoadAt = (x, z) => {
    if (z > 286 || z < -206 || x > 126 || x < -326) return false;
    if (x > 42 && x < 118 && Math.abs(z) < 38) return false; // skate park
    if (x < -285 && z > -165 && z < 5) return false; // space center
    for (const s of ROAD_SEGS) {
      if (distToSeg(x, z, s) < s.hw) return true;
    }
    return false;
  };
  const classifyGround = (mx, mz) => {
    if (mz < -206) return ['grass', '#90ba62'];
    if (mz > 286) return ['grass', '#84b564'];
    if (mx >= -396 && mx <= -286 && mz >= -168 && mz <= 4) return ['asphalt', '#aeb6c4'];
    // Keep roadbed underneath dark charcoal so green grass can NEVER poke through any hillside road!
    if (isRoadAt(mx, mz)) return ['asphalt', '#1d1f26'];
    const bcx = Math.round((mx - 20) / 40) * 40 + 20;
    const bcz = Math.round((mz - 20) / 40) * 40 + 20;
    const bk = special[bcx + ',' + bcz];
    if ((bk === 'green' || bk?.startsWith('garden')) && Math.abs(mx - bcx) < 13.4 && Math.abs(mz - bcz) < 13.4) return ['grass', '#86ba5c'];
    return ['default', '#d8c2ab'];
  };
  const cT = new THREE.Color();
  let ii = 0;
  for (let iz = 0; iz < TG_NZ; iz++) {
    for (let ix = 0; ix < TG_NX; ix++) {
      const i00 = tgIdx(ix, iz), i10 = tgIdx(ix + 1, iz), i01 = tgIdx(ix, iz + 1), i11 = tgIdx(ix + 1, iz + 1);
      tgIndices[ii++] = i00; tgIndices[ii++] = i01; tgIndices[ii++] = i10;
      tgIndices[ii++] = i10; tgIndices[ii++] = i01; tgIndices[ii++] = i11;
      const mx = TG_X0 + (ix + 0.5) * TG_SX, mz = TG_Z0 + (iz + 0.5) * TG_SZ;
      const [mat, hex] = classifyGround(mx, mz);
      cT.set(hex);
      const bk = tgBuckets[mat];
      for (const vid of [i00, i01, i10, i10, i01, i11]) {
        const vx = tgVerts[vid * 3], vy = tgVerts[vid * 3 + 1], vz = tgVerts[vid * 3 + 2];
        bk.p.push(vx, vy, vz);
        const shade = 0.96 + Math.min(0.08, vy * 0.008);
        bk.c.push(Math.min(1, cT.r * shade), Math.min(1, cT.g * shade), Math.min(1, cT.b * shade));
        bk.uv.push(vx * 0.25, vz * 0.25);
      }
    }
  }
  colliders.push({ t: 'trimesh', verts: tgVerts, indices: tgIndices });
  const terrainGroundMeshes = Object.values(tgBuckets).filter((bk) => bk.p.length > 0).map((bk) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(bk.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(bk.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return { geo: g, mat: bk.mat, noCast: true };
  });

  // Smooth terrain-conforming 3D asphalt ribbons + curbs + centerlines for every curved/diagonal road & roundabout!
  const srBuckets = {
    asphalt: { p: [], c: [], uv: [], mat: 'asphalt' },
    stone:   { p: [], c: [], uv: [], mat: 'stone' },
    line:    { p: [], c: [], uv: [], mat: 'default' },
  };
  const pushRibbonQuad = (bk, a0, a1, b0, b1, hex, uvLen0, uvLen1, u0 = 0, u1 = 1) => {
    cT.set(hex);
    const pts = [a0, b0, a1, a1, b0, b1];
    const uvs = [[u0, uvLen0], [u0, uvLen1], [u1, uvLen0], [u1, uvLen0], [u0, uvLen1], [u1, uvLen1]];
    for (let k = 0; k < 6; k++) {
      const p = pts[k];
      bk.p.push(p[0], p[1], p[2]);
      bk.c.push(cT.r, cT.g, cT.b);
      bk.uv.push(uvs[k][0], uvs[k][1]);
    }
  };
  const addSmoothCurveRibbon = (pts, hw, layer = 0) => {
    const zOff = layer * 0.008;
    let dist = 0;
    const frames = pts.map((p, i) => {
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
      const tx = next[0] - prev[0], tz = next[1] - prev[1];
      const inv = 1 / Math.max(0.0001, Math.hypot(tx, tz));
      return { x: p[0], z: p[1], nx: -tz * inv, nz: tx * inv };
    });
    const ptAt = (f, off, dy) => {
      const x = f.x + f.nx * off, z = f.z + f.nz * off;
      return [x, terrainY(x, z) + dy + zOff, z];
    };
    for (let i = 0; i < frames.length - 1; i++) {
      const f0 = frames[i], f1 = frames[i + 1];
      const segL = Math.hypot(f1.x - f0.x, f1.z - f0.z);
      const v0 = dist * 0.16, v1 = (dist + segL) * 0.16;
      // Main smooth deep-charcoal tarmac asphalt deck (recessed cleanly below the elevated +0.28m sidewalks!)
      pushRibbonQuad(srBuckets.asphalt, ptAt(f0, -hw, 0.03), ptAt(f0, 0, 0.045), ptAt(f1, -hw, 0.03), ptAt(f1, 0, 0.045), '#1d1f26', v0, v1, 0, 0.5);
      pushRibbonQuad(srBuckets.asphalt, ptAt(f0, 0, 0.045), ptAt(f0, hw, 0.03), ptAt(f1, 0, 0.045), ptAt(f1, hw, 0.03), '#1d1f26', v0, v1, 0.5, 1.0);
      // Crisp dashed yellow road centerline
      if (i % 2 === 0) {
        pushRibbonQuad(srBuckets.line, ptAt(f0, -0.15, 0.068), ptAt(f0, 0.15, 0.068), ptAt(f1, -0.15, 0.068), ptAt(f1, 0.15, 0.068), '#f2cf66', v0, v1, 0, 1);
      }
      dist += segL;
    }
  };
  // Draw ALL orthogonal avenues & cross streets as exact-width terrain-hugging asphalt ribbons (zero misaligned pavement!)
  const addStraightRoadRibbon = (ax, az, bx, bz, hw, layer = 0) => {
    const len = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(2, Math.round(len / 8));
    const pts = [];
    for (let k = 0; k <= steps; k++) pts.push([ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps]);
    addSmoothCurveRibbon(pts, hw, layer);
  };
  for (const rx of RX) {
    let segStart = null;
    for (let i = 0; i < RZ.length - 1; i++) {
      if (keepXSeg(rx, RZ[i])) {
        if (segStart === null) segStart = RZ[i];
      } else if (segStart !== null) {
        addStraightRoadRibbon(rx, segStart, rx, RZ[i], MAJOR_X.has(rx) ? 5.6 : 5.0, 0);
        segStart = null;
      }
    }
    if (segStart !== null) addStraightRoadRibbon(rx, segStart, rx, RZ[RZ.length - 1], MAJOR_X.has(rx) ? 5.6 : 5.0, 0);
  }
  for (const rz of RZ) {
    let segStart = null;
    for (let i = 0; i < RX.length - 1; i++) {
      if (keepZSeg(rz, RX[i])) {
        if (segStart === null) segStart = RX[i];
      } else if (segStart !== null) {
        addStraightRoadRibbon(segStart, rz, RX[i], rz, MAJOR_Z.has(rz) ? 5.6 : 5.0, 1);
        segStart = null;
      }
    }
    if (segStart !== null) addStraightRoadRibbon(segStart, rz, RX[RX.length - 1], rz, MAJOR_Z.has(rz) ? 5.6 : 5.0, 1);
  }
  // Terrain-hugging crisp white Zebra Crosswalks on all active approaches of EVERY city intersection!
  const addZebraStripe = (x0, z0, x1, z1) => {
    const dy = 0.082;
    pushRibbonQuad(
      srBuckets.line,
      [x0, terrainY(x0, z0) + dy, z0],
      [x1, terrainY(x1, z0) + dy, z0],
      [x0, terrainY(x0, z1) + dy, z1],
      [x1, terrainY(x1, z1) + dy, z1],
      '#f4f2ec', 0, 1, 0, 1,
    );
  };
  for (const rx of RX) {
    for (const rz of RZ) {
      const hasN = rz > -200 && keepXSeg(rx, rz - 40);
      const hasS = rz < 280 && keepXSeg(rx, rz);
      const hasW = rx > -320 && keepZSeg(rz, rx - 40);
      const hasE = rx < 120 && keepZSeg(rz, rx);
      if (!((hasN || hasS) && (hasW || hasE))) continue;
      // Place zebra crossings only at major avenue intersections & key beachfront/civic junctions (not every side street!)
      const isMajorCross = MAJOR_X.has(rx) && MAJOR_Z.has(rz);
      const isKeyJunction = (rx === 120 && (rz === 40 || rz === 80 || rz === 160)) || (rx === -40 && rz === -40) || (rx === -120 && (rz === 0 || rz === 40));
      if (!isMajorCross && !isKeyJunction) continue;
      const hwX = MAJOR_X.has(rx) ? 5.2 : 4.6;
      const hwZ = MAJOR_Z.has(rz) ? 5.2 : 4.6;
      // N & S zebra crossings (stripes parallel to Z)
      for (const dir of [hasN ? -1 : 0, hasS ? 1 : 0]) {
        if (!dir) continue;
        const zA = rz + dir * (hwZ + 1.1), zB = rz + dir * (hwZ + 3.1);
        const z0 = Math.min(zA, zB), z1 = Math.max(zA, zB);
        for (let k = -hwX + 0.9; k <= hwX - 0.9; k += 1.6) {
          addZebraStripe(rx + k - 0.34, z0, rx + k + 0.34, z1);
        }
      }
      // W & E zebra crossings (stripes parallel to X)
      for (const dir of [hasW ? -1 : 0, hasE ? 1 : 0]) {
        if (!dir) continue;
        const xA = rx + dir * (hwX + 1.1), xB = rx + dir * (hwX + 3.1);
        const x0 = Math.min(xA, xB), x1 = Math.max(xA, xB);
        for (let k = -hwZ + 0.9; k <= hwZ - 0.9; k += 1.6) {
          addZebraStripe(x0, rz + k - 0.34, x1, rz + k + 0.34);
        }
      }
    }
  }
  const smoothRoadMeshes = Object.values(srBuckets).filter((bk) => bk.p.length > 0).map((bk) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(bk.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(bk.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return { geo: g, mat: bk.mat, noCast: true };
  });

  // ---------- Elevated 3D Sidewalks (+0.28m) with Smooth Sloped Curb Ramps + Rapier Trimesh Physics! ----------
  const SW_H = 0.28;
  const swBuckets = {
    stone:   { p: [], c: [], uv: [], mat: 'stone' },
    default: { p: [], c: [], uv: [], mat: 'default' },
    grass:   { p: [], c: [], uv: [], mat: 'grass' },
  };
  const swCollVerts = [];
  const swCollIndices = [];
  const addElevatedBlockPad = (x0, x1, z0, z1, isGrassBlock = false) => {
    const hwX0 = MAJOR_X.has(x0) ? 5.6 : 5.0;
    const hwX1 = MAJOR_X.has(x1) ? 5.6 : 5.0;
    const hwZ0 = MAJOR_Z.has(z0) ? 5.6 : 5.0;
    const hwZ1 = MAJOR_Z.has(z1) ? 5.6 : 5.0;
    const ox0 = x0 + hwX0, ox1 = x1 - hwX1;
    const oz0 = z0 + hwZ0, oz1 = z1 - hwZ1;
    if (ox1 - ox0 < 4 || oz1 - oz0 < 4) return;
    const rampW = 0.95;
    const ix0 = ox0 + rampW, ix1 = ox1 - rampW;
    const iz0 = oz0 + rampW, iz1 = oz1 - rampW;
    const makeAxis = (aOut, aIn, bIn, bOut) => {
      const innerSpan = bIn - aIn;
      const n = Math.max(2, Math.round(innerSpan / 7));
      const arr = [aOut];
      for (let k = 0; k <= n; k++) arr.push(aIn + (innerSpan * k) / n);
      arr.push(bOut);
      return arr;
    };
    const xs = makeAxis(ox0, ix0, ix1, ox1);
    const zs = makeAxis(oz0, iz0, iz1, oz1);
    const nx = xs.length - 1, nz = zs.length - 1;
    const baseV = swCollVerts.length / 3;
    const gridPts = [];
    for (let j = 0; j <= nz; j++) {
      const z = zs[j];
      const onEdgeZ = j === 0 || j === nz;
      for (let i = 0; i <= nx; i++) {
        const x = xs[i];
        const onEdge = onEdgeZ || i === 0 || i === nx;
        const y = terrainY(x, z) + (onEdge ? 0.03 : SW_H);
        swCollVerts.push(x, y, z);
        gridPts.push([x, y, z]);
      }
    }
    const stride = nx + 1;
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const i00 = j * stride + i, i10 = i00 + 1, i01 = i00 + stride, i11 = i01 + 1;
        swCollIndices.push(baseV + i00, baseV + i01, baseV + i10, baseV + i10, baseV + i01, baseV + i11);
        const isSlope = i === 0 || i === nx - 1 || j === 0 || j === nz - 1;
        const bk = isSlope ? swBuckets.stone : (isGrassBlock ? swBuckets.grass : swBuckets.default);
        const hex = isSlope ? '#c5beb6' : (isGrassBlock ? '#86ba5c' : '#dfd2c2');
        cT.set(hex);
        for (const vid of [i00, i01, i10, i10, i01, i11]) {
          const p = gridPts[vid];
          bk.p.push(p[0], p[1], p[2]);
          bk.c.push(cT.r, cT.g, cT.b);
          bk.uv.push(p[0] * 0.25, p[2] * 0.25);
        }
      }
    }
  };
  // 1. Add continuous elevated sidewalk islands for every merged Bento Box superblock
  for (const b of BENTO_BLOCKS) addElevatedBlockPad(b.x0, b.x1, b.z0, b.z1, false);
  // 2. Add elevated sidewalk islands for every regular 40x40 city block (skipping Skate Park, Space Center & Bento interiors)
  for (let cx = -300; cx <= 100; cx += 40) for (let cz = -180; cz <= 260; cz += 40) {
    const kind = special[cx + ',' + cz] || 'city';
    if (kind === 'park') continue;
    if (insideBento(cx, cz)) continue;
    const isG = kind === 'green' || kind.startsWith('garden');
    addElevatedBlockPad(cx - 20, cx + 20, cz - 20, cz + 20, isG);
  }
  if (swCollVerts.length > 0) {
    colliders.push({ t: 'trimesh', verts: new Float32Array(swCollVerts), indices: new Uint32Array(swCollIndices) });
  }
  const sidewalkMeshes = Object.values(swBuckets).filter((bk) => bk.p.length > 0).map((bk) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(bk.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(bk.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return { geo: g, mat: bk.mat, noCast: true };
  });

  // ---------- Natural Curved Coastline, Crescent Beach, South Harbor Peninsula & Offshore Bay Islands! ----------
  const csBuckets = {
    sand:  { p: [], c: [], uv: [], mat: 'sand' },
    water: { p: [], c: [], uv: [], mat: 'water' },
  };
  const pushCoastQuad = (bk, x0, z0, x1, z1, x2, z2, x3, z3, y0, y1, hex) => {
    cT.set(hex);
    const pts = [[x0, y0, z0], [x2, y0, z2], [x1, y1, z1], [x1, y1, z1], [x2, y0, z2], [x3, y1, z3]];
    for (const p of pts) {
      bk.p.push(p[0], p[1], p[2]);
      bk.c.push(cT.r, cT.g, cT.b);
      bk.uv.push(p[0] * 0.08, p[2] * 0.08);
    }
  };
  for (let z = -340; z < 450; z += 10) {
    const z1 = z + 10;
    const cx0 = coastX(z), cx1 = coastX(z1);
    // Curved golden sandy beach gently sloping into the animated 3D ocean waves
    pushCoastQuad(csBuckets.sand, 125.5, z, cx0 + 6, z, 125.5, z1, cx1 + 6, z1, -0.01, -0.45, '#f3d7a2');
    // Organic curved coastline silhouette on the Minimap & Full Map!
    const cm = (cx0 + cx1) * 0.5;
    map.push({ x: 126, z, w: Math.max(4, cm - 126), d: 11, c: '#f1d79f' });
  }
  const coastMeshes = Object.values(csBuckets).filter((bk) => bk.p.length > 0).map((bk) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(bk.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(bk.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return { geo: g, mat: bk.mat, noCast: true };
  });

  // Boardwalk Pier jutting out into Crescent Bay at z = 100
  const pierStart = Math.round(coastX(100)) - 2;
  box(pierStart + 24, 0, 100, 52, 0.14, 6, '#c98652', false, 0, 'wood');
  map.push({ x: pierStart - 2, z: 97, w: 52, d: 6, c: '#c98652' });
  for (let x = pierStart + 4; x < pierStart + 48; x += 6) {
    box(x, 0, 97.2, 0.3, 1, 0.3, '#8a5a32', true);
    box(x, 0, 102.8, 0.3, 1, 0.3, '#8a5a32', true);
  }
  rail([pierStart + 2, 0.8, 100], [pierStart + 44, 0.8, 100]);

  // Beach umbrellas & coastal palms following the organic bay curve!
  for (let z = -190; z < 280; z += 17) if (Math.abs(z - 100) > 8 && !(z > 168 && z < 268)) {
    const sx = coastX(z);
    if (rnd() < 0.58) umbrella(132 + rnd() * Math.max(12, sx - 138), z);
    if (rnd() < 0.52) palm(128.5 + rnd() * 3, z + 6);
  }
  // Boardwalk fence (with open access into South Harbor Peninsula!)
  for (let z = -196; z < 176; z += 4) if (((z + 196) / 4) % 7 < 4 && Math.abs(z - 100) > 8) {
    box(126, 0, z, 0.3, 1, 0.3, '#8d7468', true);
    box(126, 0.75, z + 2, 0.16, 0.16, 4, '#8d7468', true);
  }
  // Lifeguard tower on Crescent Beach
  for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) box(150 + a, 0, 20 + b, 0.25, 3.4, 0.25, '#8a5a32', true);
  box(150, 3, 20, 3, 0.25, 3, '#c98652'); box(150, 3.25, 20, 2.2, 1.4, 2.2, '#e0a06a'); add(CONE, 150, 5.3, 20, '#6fa5a0', 0, Math.PI / 4, 0, 3.8, 1.2, 3.8);

  // ---------- Expanded South Harbor Peninsula & Yacht Marina (x: 126..268, z: 170..270) ----------
  // Paved scenic peninsula loop connecting from x=120 out to Sunset Cape (x=242)!
  flat(126, 242, 195, 205, '#1d1f26', 0.04, 'asphalt');
  flat(126, 242, 235, 245, '#1d1f26', 0.04, 'asphalt');
  flat(195, 205, 195, 245, '#1d1f26', 0.04, 'asphalt');
  flat(235, 245, 195, 245, '#1d1f26', 0.04, 'asphalt');
  map.push(
    { x: 126, z: 195, w: 116, d: 10, c: '#fffdf8' },
    { x: 126, z: 235, w: 116, d: 10, c: '#fffdf8' },
    { x: 195, z: 195, w: 10, d: 50, c: '#fffdf8' },
    { x: 235, z: 195, w: 10, d: 50, c: '#fffdf8' },
  );
  // Waterfront Villas, Seaside Cafes & Palm Promenade on the Peninsula!
  for (const vx of [150, 174, 218]) {
    building(vx, 184, 13, 10, 7 + Math.floor(rnd() * 2) * 3, [0, 1]);
    building(vx, 220, 14, 11, 7 + Math.floor(rnd() * 2) * 3, [0, -1]);
    building(vx, 256, 13, 10, 7 + Math.floor(rnd() * 2) * 3, [0, -1]);
    map.push({ x: vx - 6.5, z: 179, w: 13, d: 10, c: '#cdb9ad' }, { x: vx - 7, z: 214.5, w: 14, d: 11, c: '#cdb9ad' }, { x: vx - 6.5, z: 251, w: 13, d: 10, c: '#cdb9ad' });
    palm(vx - 8, 193); palm(vx + 8, 247);
  }
  // Sunset Cape Overlook Deck & Stunt Ramp at the eastern peninsula tip (x=256, z=220)
  box(254, 0, 220, 14, 0.35, 22, '#c98652', true, 0, 'wood');
  bench(258, 214, -Math.PI / 2); bench(258, 226, -Math.PI / 2);
  palm(252, 208); palm(252, 232);
  ramp(242, 220, 1, 0, 7.5, 4.5, 2.2, '#f5b72c', 0.04);
  signs.push({ text: 'HARBOR MARINA', x: 247, y: 3.4, z: 193, ry: 0, w: 9, h: 1.6, bg: '#1e4d7a', fg: '#fff8ec', both: true });
  // Yacht Marina wooden docks jutting north into the sheltered cove (x=220..255, z=155..178)
  for (const dx of [224, 244]) {
    box(dx, 0, 166, 4.2, 0.16, 26, '#c98652', true, 0, 'wood');
    map.push({ x: dx - 2, z: 153, w: 4, d: 26, c: '#c98652' });
  }
  parkedCar(220, 198, Math.PI / 2, 'challenger', '#c82030');
  // Wave Runner Jet Skis ready at Boardwalk Pier, Crescent Beach & Harbor Marina!
  parkedCar(164, 92, Math.PI / 2, 'jetski', '#e8505f');
  parkedCar(162, 24, Math.PI / 2, 'jetski', '#2fb3b0');
  parkedCar(234, 158, 0, 'jetski', '#f5b72c');

  // ---------- Two Offshore Tropical Bay Islands (fly over with Jetpack or Helicopter!) ----------
  for (const [ix, iz, rad] of [[275, -15, 24], [255, -155, 20]]) {
    add(CYL, ix, 0.15, iz, '#f1d79f', 0, 0, 0, rad * 2, 0.5, rad * 2, 'sand');
    add(CYL, ix, 0.65, iz, '#7fb85c', 0, 0, 0, rad * 1.45, 0.8, rad * 1.45, 'grass');
    colliders.push({ t: 'box', x: ix, y: 0.4, z: iz, hx: rad * 0.85, hy: 0.5, hz: rad * 0.85, ry: 0 });
    map.push({ x: ix - rad, z: iz - rad, w: rad * 2, d: rad * 2, c: '#f1d79f' }, { x: ix - rad * 0.7, z: iz - rad * 0.7, w: rad * 1.4, d: rad * 1.4, c: '#96c278' });
    for (let a = 0; a < 5; a++) {
      const ang = a * 1.25;
      palm(ix + Math.cos(ang) * rad * 0.45, iz + Math.sin(ang) * rad * 0.45, 1.0);
    }
    add(ROCK, ix + rad * 0.35, 1.4, iz - rad * 0.2, '#8c838a', 0.2, 0.8, 0.1, 4.5, 3.2, 4.2, 'stone');
  }

  // Sailboats cruising in the natural bay & marina cove
  for (const [bx, bz] of [[218, -45], [234, 152], [295, 120], [310, 230], [230, -110]]) {
    add(BALL, bx, 0.4, bz, '#c95f6e', 0, 0, 0, 3, 1.6, 9);
    box(bx, 0.5, bz, 0.25, 9, 0.25, '#8a5a32');
    add(CONE, bx, 5.6, bz + 1.8, '#fbf7ef', 0, 0, 0, 0.3, 7.5, 3.4);
  }

  // Minimap road markings (clean Bento Box street network!)
  for (const s of ROAD_SEGS) {
    const w = Math.abs(s.bx - s.ax) + s.hw * 2;
    const d = Math.abs(s.bz - s.az) + s.hw * 2;
    map.push({ x: Math.min(s.ax, s.bx) - s.hw, z: Math.min(s.az, s.bz) - s.hw, w, d, c: '#fffdf8' });
  }

  // ---------- skyscrapers & public landmark buildings (anchored to terrainY!) ----------
  function skyscraper(cx, cz, variant = 0) {
    const gy = terrainY(cx, cz);
    // Deep hillside stone podium (zero floating corners on slopes!)
    box(cx, gy - 6, cz, 22, 12, 22, '#d8d4d0', true, 0, 'stone');
    box(cx, gy + 0.8, cz, 22.3, 4.4, 20, '#5a86ad', false, 0);
    box(cx, gy + 0.8, cz, 20, 4.4, 22.3, '#5a86ad', false, 0);
    box(cx, gy + 4.2, cz + 12.2, 8.5, 0.45, 3.2, '#2f3545', false, 0, 'stone');
    map.push({ x: cx - 11, z: cz - 11, w: 22, d: 22, c: '#7a96b5' });

    if (variant === 0) {
      const h1 = 44, h2 = 18;
      box(cx, gy + 6, cz, 16, h1, 16, '#48799c', true, 0, 'stone');
      for (let y = 9; y < 6 + h1; y += 4.2) box(cx, gy + y, cz, 16.5, 0.75, 16.5, '#d6dee6', false, 0, 'stone');
      for (const sx of [-7.9, 7.9]) for (const sz of [-7.9, 7.9]) box(cx + sx, gy + 6, cz + sz, 1.1, h1 + 1, 1.1, '#d8e0eb', false, 0, 'metal');
      box(cx, gy + 6 + h1, cz, 11.5, h2, 11.5, '#5991b5', true, 0, 'stone');
      for (let y = 6 + h1 + 3; y < 6 + h1 + h2; y += 4.2) box(cx, gy + y, cz, 12, 0.65, 12, '#e2e8f0', false, 0, 'stone');
      const topY = gy + 6 + h1 + h2;
      add(CYL, cx, topY + 0.12, cz, '#3a4252', 0, 0, 0, 8.5, 0.2, 8.5, 'asphalt');
      box(cx - 1.3, topY + 0.24, cz, 0.55, 0.05, 3.4, '#facc15');
      box(cx + 1.3, topY + 0.24, cz, 0.55, 0.05, 3.4, '#facc15');
      box(cx, topY + 0.24, cz, 2.8, 0.05, 0.55, '#facc15');
      box(cx - 3.6, topY, cz - 3.6, 0.45, 14, 0.45, '#d8dee6', false, 0, 'metal');
      add(BALL, cx - 3.6, topY + 14.3, cz - 3.6, '#ff3b4a', 0, 0, 0, 0.9, 0.9, 0.9);
    } else if (variant === 1) {
      box(cx, gy + 6, cz, 18, 30, 18, '#e3d0b4', true, 0, 'brick');
      for (let y = 9.5; y < 36; y += 3.8) {
        box(cx, gy + y, cz, 18.3, 1.5, 15.6, '#4f7096');
        box(cx, gy + y, cz, 15.6, 1.5, 18.3, '#4f7096');
      }
      box(cx, gy + 36, cz, 13.5, 18, 13.5, '#ebd9be', true, 0, 'brick');
      for (let y = 39; y < 54; y += 3.8) {
        box(cx, gy + y, cz, 13.8, 1.4, 11.2, '#4f7096');
        box(cx, gy + y, cz, 11.2, 1.4, 13.8, '#4f7096');
      }
      box(cx, gy + 54, cz, 8.8, 8, 8.8, '#d9b56c', true, 0, 'stone');
      add(CONE, cx, gy + 66.5, cz, '#f0c456', 0, Math.PI / 4, 0, 9.2, 9, 9.2, 'metal');
      box(cx, gy + 70, cz, 0.5, 10, 0.5, '#f0c456', false, 0, 'metal');
      add(BALL, cx, gy + 80.3, cz, '#ff3b4a', 0, 0, 0, 0.85, 0.85, 0.85);
    } else {
      for (const sx of [-6.2, 6.2]) {
        box(cx + sx, gy + 6, cz, 8.8, 46, 13.5, '#52657d', true, 0, 'stone');
        for (let y = 9; y < 52; y += 4) {
          box(cx + sx, gy + y, cz, 9.1, 1.6, 12.2, '#82b3d6');
          box(cx + sx, gy + y, cz, 7.6, 1.6, 13.8, '#82b3d6');
        }
        box(cx + sx, gy + 52, cz, 6.5, 3.2, 9.5, '#3b4454', true, 0, 'stone');
      }
      box(cx, gy + 32, cz, 6.4, 4.2, 5.4, '#8fd0f0', true);
      box(cx, gy + 31.6, cz, 6.4, 0.55, 5.8, '#d8dee6', true, 0, 'stone');
      box(cx, gy + 36.2, cz, 6.4, 0.55, 5.8, '#d8dee6', true, 0, 'stone');
    }
  }

  function publicBuilding(cx, cz, kind) {
    const gy = terrainY(cx, cz);
    map.push({ x: cx - 12, z: cz - 12, w: 24, d: 24, c: '#e8c67c' });
    // Deep hillside foundation plinth under every landmark
    box(cx, gy - 6, cz - 2, 24.4, 6.4, 17.5, '#b8aea6', true, 0, 'stone');
    if (kind === 'cityhall') {
      box(cx, gy, cz - 2, 24, 1.6, 17, '#e2dad0', true, 0, 'stone');
      for (let i = 0; i < 4; i++) box(cx, gy + i * 0.4, cz + 7.5 + i * 0.45, 14, 0.4, 1.2, '#d5cdc2', true, 0, 'stone');
      box(cx, gy + 1.6, cz - 3, 22, 11, 13, '#f3ece0', true, 0, 'stone');
      for (let k = -8.5; k <= 8.6; k += 3.4) add(CYL, cx + k, gy + 7.1, cz + 5.2, '#fbf7f0', 0, 0, 0, 0.95, 11, 0.95, 'stone');
      box(cx, gy + 12.6, cz + 0.6, 23.4, 1.2, 16.5, '#e8dfd2', true, 0, 'stone');
      add(CONE, cx, gy + 16.2, cz + 1, '#c97b63', 0, Math.PI / 4, 0, 21, 4.8, 16, 'stone');
      box(cx, gy + 13.8, cz - 2, 7.6, 11, 7.6, '#f6f0e4', true, 0, 'stone');
      for (const s of [-1, 1]) {
        add(CYL, cx, gy + 21.5, cz - 2 + s * 3.88, '#fff7e0', Math.PI / 2, 0, 0, 2.8, 0.16, 2.8);
        add(CYL, cx + s * 3.88, gy + 21.5, cz - 2, '#fff7e0', 0, 0, Math.PI / 2, 2.8, 0.16, 2.8);
      }
      add(BALL, cx, gy + 25.5, cz - 2, '#e6b84c', 0, 0, 0, 6.8, 6.4, 6.8, 'metal');
      box(cx, gy + 28.5, cz - 2, 0.35, 3.8, 0.35, '#e6b84c', false, 0, 'metal');
      add(CYL, cx, gy + 0.3, cz + 11.4, '#d9cfc8', 0, 0, 0, 4.6, 0.6, 4.6, 'stone');
      add(CYL, cx, gy + 0.62, cz + 11.4, '#5cc3df', 0, 0, 0, 3.9, 0.08, 3.9, 'water');
      signs.push({ text: 'CITY HALL', x: cx, y: gy + 13.2, z: cz + 9.0, ry: 0, w: 9.2, h: 1.5, bg: '#3f526b', fg: '#fff6e0', both: true });
    } else if (kind === 'hospital') {
      box(cx, gy, cz - 2, 24, 16, 15, '#f6f8fa', true, 0, 'stone');
      for (let y = 4; y < 14; y += 3.6) {
        box(cx, gy + y, cz - 2, 24.3, 1.5, 13.2, '#6ca3cc');
        box(cx, gy + y, cz - 2, 21.5, 1.5, 15.3, '#6ca3cc');
      }
      box(cx, gy + 4.2, cz + 8.2, 12, 0.55, 6.2, '#d8e4f0', true, 0, 'stone');
      for (const sx of [-5.2, 5.2]) box(cx + sx, gy - 2, cz + 10.6, 0.5, 6.2, 0.5, '#b8c4d0', true, 0, 'metal');
      box(cx, gy + 9.6, cz + 5.75, 4.2, 1.25, 0.3, '#e83e48');
      box(cx, gy + 8.15, cz + 5.75, 1.25, 4.2, 0.3, '#e83e48');
      add(CYL, cx, gy + 16.15, cz - 2, '#434b59', 0, 0, 0, 9.5, 0.22, 9.5, 'asphalt');
      box(cx - 1.4, gy + 16.3, cz - 2, 0.6, 0.05, 3.8, '#ffffff');
      box(cx + 1.4, gy + 16.3, cz - 2, 0.6, 0.05, 3.8, '#ffffff');
      box(cx, gy + 16.3, cz - 2, 3.0, 0.05, 0.6, '#ffffff');
      signs.push({ text: 'CITY HOSPITAL', x: cx, y: gy + 5.5, z: cz + 11.4, ry: 0, w: 9.6, h: 1.4, bg: '#e83e48', fg: '#ffffff', both: true });
    } else if (kind === 'policehq') {
      box(cx, gy, cz - 2.5, 23, 13, 14, '#d8dce6', true, 0, 'stone');
      box(cx, gy, cz - 2.5, 23.4, 3.6, 14.4, '#2c3d59', false, 0, 'stone');
      for (let y = 5.2; y < 12; y += 3.4) {
        box(cx, gy + y, cz - 2.5, 23.3, 1.4, 12.2, '#5a82ad');
        box(cx, gy + y, cz - 2.5, 20.5, 1.4, 14.3, '#5a82ad');
      }
      box(cx, gy + 13, cz - 2.5, 24, 0.6, 15, '#2c3d59', true, 0, 'stone');
      for (const sx of [-3.6, 3.6]) {
        box(cx + sx, gy - 1, cz + 5.8, 0.35, 4.4, 0.35, '#2c3d59', true, 0, 'metal');
        add(BALL, cx + sx, gy + 3.8, cz + 5.8, '#2b84ff', 0, 0, 0, 0.7, 0.7, 0.7);
      }
      signs.push({ text: 'POLICE HQ', x: cx, y: gy + 10.6, z: cz + 4.9, ry: 0, w: 8.6, h: 1.5, bg: '#22385c', fg: '#ffe066', both: true });
      parkedCar(cx - 5.5, cz + 9.2, 0, 'police', '#242736');
      parkedCar(cx + 5.5, cz + 9.2, 0, 'police', '#242736');
    } else if (kind === 'museum') {
      box(cx, gy, cz - 5.5, 24, 9.5, 10, '#ebd7be', true, 0, 'stone');
      box(cx - 9, gy, cz + 2.5, 6, 8, 8, '#ebd7be', true, 0, 'stone');
      box(cx + 9, gy, cz + 2.5, 6, 8, 8, '#ebd7be', true, 0, 'stone');
      box(cx, gy + 9.5, cz - 5.5, 24.6, 0.6, 10.6, '#c9b195', true, 0, 'stone');
      add(CONE, cx, gy + 3.6, cz + 4.5, '#78c5e8', 0, Math.PI / 4, 0, 9.5, 7.2, 9.5, 'water');
      box(cx, gy - 1, cz + 4.5, 7.2, 1.35, 7.2, '#b8a99a', true, 0, 'stone');
      signs.push({ text: 'CITY MUSEUM', x: cx, y: gy + 7.4, z: cz - 0.35, ry: 0, w: 9.0, h: 1.4, bg: '#7a5234', fg: '#fff6e4', both: true });
    } else if (kind === 'library') {
      box(cx, gy, cz - 2, 22, 10.5, 14, '#c9785d', true, 0, 'brick');
      box(cx, gy + 10.5, cz - 2, 23, 0.7, 15, '#f2e8d8', true, 0, 'stone');
      for (let k = -7.5; k <= 7.6; k += 3.75) {
        box(cx + k, gy + 2.2, cz + 5.1, 2.2, 5.6, 0.25, '#f7f0e4');
        box(cx + k, gy + 2.4, cz + 5.2, 1.7, 5.0, 0.22, '#6a96bd');
      }
      box(cx, gy - 1, cz + 7.2, 10, 1.9, 3.2, '#e2d7c8', true, 0, 'stone');
      bench(cx - 8, cz + 9.2, 0); bench(cx + 8, cz + 9.2, 0);
      tree(cx - 11.5, cz + 9.5); tree(cx + 11.5, cz + 9.5);
      signs.push({ text: 'PUBLIC LIBRARY', x: cx, y: gy + 9.2, z: cz + 5.2, ry: 0, w: 9.4, h: 1.4, bg: '#4f7a5a', fg: '#fff8ec', both: true });
    } else if (kind === 'church') {
      // Main limestone nave + transept wings
      box(cx, gy, cz - 1.5, 13.6, 10.2, 17.5, '#f2eadc', true, 0, 'stone');
      box(cx, gy, cz - 2.2, 19.6, 8.6, 7.2, '#ede4d4', true, 0, 'stone');
      // Steep pitched slate roof over nave & transept
      add(BOX, cx - 3.6, gy + 12.1, cz - 1.5, '#46586e', 0, 0, 0.56, 8.6, 0.55, 18.6, 'stone');
      add(BOX, cx + 3.6, gy + 12.1, cz - 1.5, '#46586e', 0, 0, -0.56, 8.6, 0.55, 18.6, 'stone');
      box(cx, gy + 13.8, cz - 1.5, 0.7, 0.5, 18.8, '#d4c8b8', false, 0, 'stone');
      add(BOX, cx, gy + 10.1, cz - 4.0, '#46586e', -0.48, 0, 0, 20.4, 0.5, 4.8, 'stone');
      add(BOX, cx, gy + 10.1, cz - 0.4, '#46586e', 0.48, 0, 0, 20.4, 0.5, 4.8, 'stone');
      // Stone side buttresses & colorful stained-glass windows
      const glassCols = ['#4d8fe0', '#e8685a', '#f2bd41', '#56b58f'];
      for (let i = 0; i < 4; i++) {
        const wz = cz - 7.8 + i * 4.2;
        for (const s of [-1, 1]) {
          box(cx + s * 7.0, gy, wz, 0.85, 8.8, 0.85, '#dfd5c5', false, 0, 'stone');
          box(cx + s * 6.85, gy + 3.0, wz + 2.1, 0.22, 4.2, 1.5, '#3b3740');
          box(cx + s * 6.88, gy + 3.25, wz + 2.1, 0.24, 3.6, 1.15, glassCols[i % glassCols.length]);
        }
      }
      // Tall square Bell Tower & pointed copper-slate Spire at the front (+z)
      const tz = cz + 6.4;
      box(cx, gy, tz, 6.2, 21.5, 6.2, '#f5eee2', true, 0, 'stone');
      box(cx, gy + 15.8, tz, 6.8, 0.55, 6.8, '#dfd4c4', false, 0, 'stone');
      box(cx, gy + 21.5, tz, 6.9, 0.7, 6.9, '#d8cbb8', true, 0, 'stone');
      // Open belfry arches & gleaming bronze bell
      for (const s of [-1, 1]) {
        box(cx, gy + 17.0, tz + s * 3.12, 2.4, 3.4, 0.22, '#2d313d');
        box(cx + s * 3.12, gy + 17.0, tz, 0.22, 3.4, 2.4, '#2d313d');
      }
      add(CONE, cx, gy + 18.6, tz, '#d4a246', 0, 0, 0, 1.5, 1.8, 1.5, 'metal');
      // Tower clock face on front
      add(CYL, cx, gy + 13.4, tz + 3.15, '#fffaf0', Math.PI / 2, 0, 0, 2.3, 0.16, 2.3);
      add(CYL, cx, gy + 13.4, tz + 3.24, '#363a45', Math.PI / 2, 0, 0, 0.22, 0.08, 0.22);
      // Pointed Spire & Golden Metallic Cross crowning the skyline (35m tall!)
      add(CONE, cx, gy + 28.0, tz, '#435a70', 0, Math.PI / 4, 0, 6.6, 12.0, 6.6, 'metal');
      box(cx, gy + 33.8, tz, 0.34, 3.6, 0.34, '#f5c23b', false, 0, 'metal');
      box(cx, gy + 36.0, tz, 2.2, 0.34, 0.34, '#f5c23b', false, 0, 'metal');
      // Grand front entrance: stone steps, arched oak double doors & stained-glass Rose Window
      for (let i = 0; i < 3; i++) box(cx, gy + i * 0.32, tz + 3.6 + (2 - i) * 0.55, 5.2, 0.32, 0.7, '#d8cfc4', true, 0, 'stone');
      box(cx, gy + 0.9, tz + 3.12, 3.0, 4.1, 0.28, '#6e472b', false, 0, 'wood');
      box(cx, gy + 0.9, tz + 3.28, 0.14, 4.1, 0.12, '#3d2515', false, 0, 'wood');
      add(CYL, cx, gy + 8.6, tz + 3.15, '#dfd4c4', Math.PI / 2, 0, 0, 3.1, 0.2, 3.1, 'stone');
      add(CYL, cx, gy + 8.6, tz + 3.23, '#3c78c8', Math.PI / 2, 0, 0, 2.4, 0.14, 2.4);
      add(CYL, cx, gy + 8.6, tz + 3.29, '#f2bd41', Math.PI / 2, 0, 0, 1.3, 0.1, 1.3);
      add(CYL, cx, gy + 8.6, tz + 3.34, '#e8505f', Math.PI / 2, 0, 0, 0.55, 0.08, 0.55);
      // Peaceful courtyard garden, benches & tall pines
      pine(cx - 10.5, cz + 10.5); pine(cx + 10.5, cz + 10.5);
      bench(cx - 7.5, cz + 11.2, 0); bench(cx + 7.5, cz + 11.2, 0);
      flowers(cx - 9.5, cz + 5.5, 3, 2); flowers(cx + 9.5, cz + 5.5, 3, 2);
      signs.push({ text: 'ST. CLAIRE CHURCH', x: cx, y: gy + 5.6, z: tz + 3.3, ry: 0, w: 5.4, h: 0.9, bg: '#3e4f63', fg: '#fff6e0', both: true });
    }
  }

  // ---------- small perimeter walls & fences around buildings, gardens & landmarks ----------
  function addBlockFence(cx, cz, style = 'stone') {
    const R = 13.0; // tucked neatly inside the sidewalk so walking pedestrians at r=13.95 never clip walls!
    const drawSeg = (x, z, w, d) => {
      if (insideBento(x, z)) return; // never put a fence across a merged Bento Box interior seam!
      const gy = terrainY(x, z) + SW_H;
      if (style === 'stone') {
        box(x, gy - 0.5, z, w, 1.38, d, '#d8cfc4', true, 0, 'stone');
        box(x, gy + 0.88, z, w + 0.1, 0.14, d + 0.1, '#9e968e', false, 0, 'stone');
      } else if (style === 'iron') {
        box(x, gy - 0.5, z, w, 0.82, d, '#c8bfb5', true, 0, 'stone');
        box(x, gy + 0.88, z, w, 0.08, d, '#2d313c', false, 0, 'metal');
        box(x, gy + 0.58, z, w, 0.07, d, '#2d313c', false, 0, 'metal');
        const horiz = w > d;
        const len = horiz ? w : d;
        const n = Math.max(2, Math.round(len / 1.1));
        for (let k = 0; k <= n; k++) {
          const t = (k / n - 0.5) * len;
          const px = horiz ? x + t : x, pz = horiz ? z : z + t;
          box(px, terrainY(px, pz) + 0.3, pz, 0.07, 0.65, 0.07, '#2d313c', false, 0, 'metal');
        }
      } else {
        // Warm timber yard fence
        box(x, gy - 0.4, z, w, 1.25, d, '#b58458', true, 0, 'wood');
        box(x, gy + 0.84, z, w + 0.08, 0.1, d + 0.08, '#8a5f3b', false, 0, 'wood');
      }
    };
    const drawPost = (x, z) => {
      if (insideBento(x, z)) return;
      const gy = terrainY(x, z) + SW_H;
      const colP = style === 'wood' ? '#7d5434' : style === 'iron' ? '#363b47' : '#bfb5aa';
      box(x, gy - 0.5, z, 0.44, 1.65, 0.44, colP, false, 0, style === 'wood' ? 'wood' : 'stone');
    };
    // 4 corner pillars
    for (const sx of [-R, R]) for (const sz of [-R, R]) drawPost(cx + sx, cz + sz);
    // Low wall/fence segments on all 4 sides with generous 5.2m pedestrian entrances in the center of each side!
    for (const sz of [-R, R]) {
      drawSeg(cx - 7.8, cz + sz, 9.8, 0.28);
      drawSeg(cx + 7.8, cz + sz, 9.8, 0.28);
      drawPost(cx - 2.7, cz + sz); drawPost(cx + 2.7, cz + sz);
    }
    for (const sx of [-R, R]) {
      drawSeg(cx + sx, cz - 7.8, 0.28, 9.8);
      drawSeg(cx + sx, cz + 7.8, 0.28, 9.8);
      drawPost(cx + sx, cz - 2.7); drawPost(cx + sx, cz + 2.7);
    }
  }

  // ---------- dense Bento Box city blocks (packed right up to the sidewalk curb!) ----------
  for (let cx = -300; cx <= 100; cx += 40) for (let cz = -180; cz <= 260; cz += 40) {
    const kind = special[cx + ',' + cz] || 'city';
    if (kind === 'park') continue;
    const bgy = terrainY(cx, cz);
    // Keep pedestrian loops strictly on the open outer sidewalk (r=13.95, outside the R=13.0 fence!) and never inside merged Bento Box blocks!
    if (!insideBento(cx, cz)) paths.push({ cx, cz, r: 13.95 });
    for (const s of [-1, 1]) {
      if (!insideBento(cx + s * 14.3, cz + 7)) lamp(cx + s * 14.3, cz + 7, s);
      if (rnd() < 0.5 && !insideBento(cx + s * 13.9, cz - 9)) palm(cx + s * 13.9, cz - 9 + rnd() * 3);
      if (rnd() < 0.4 && !insideBento(cx + s * 14.3, cz - 2)) box(cx + s * 14.3, terrainY(cx + s * 14.3, cz - 2), cz - 2, 0.45, 0.8, 0.45, '#d9453f', true, 0, 'metal');
    }
    if (kind.startsWith('sky')) {
      skyscraper(cx, cz, Number(kind[3]));
      addBlockFence(cx, cz, 'iron');
      for (const sx of [-12.5, 12.5]) for (const sz of [-12.5, 12.5]) tree(cx + sx, cz + sz);
    } else if (['cityhall', 'hospital', 'policehq', 'museum', 'library', 'church'].includes(kind)) {
      publicBuilding(cx, cz, kind);
      addBlockFence(cx, cz, kind === 'church' || kind === 'cityhall' ? 'iron' : 'stone');
      for (const sx of [-12.8, 12.8]) tree(cx + sx, cz - 11.5);
    } else if (kind.startsWith('garden')) {
      addBlockFence(cx, cz, 'iron');
      if (bgy < 0.5) garden(cx, cz, Number(kind[6]));
      else {
        for (let i = 0; i < 10; i++) tree(cx + (i % 3 - 1) * 9 + rnd() * 2, cz + (Math.floor(i / 3) - 1) * 9 + rnd() * 2);
        bench(cx - 4, cz - 4); bench(cx + 4, cz + 4, Math.PI);
        flowers(cx, cz, 4, 3);
      }
    } else if (kind === 'green') {
      addBlockFence(cx, cz, 'iron');
      map.push({ x: cx - 13, z: cz - 13, w: 26, d: 26, c: '#a9cf7a' });
      for (let i = 0; i < 10; i++) tree(cx + (i % 3 - 1) * 9 + rnd() * 2, cz + (Math.floor(i / 3) - 1) * 9 + rnd() * 2 + (i === 4 ? 4 : 0));
      bench(cx - 4, cz - 4); bench(cx + 4, cz + 4, Math.PI);
      box(cx, bgy - 0.5, cz, 4, 1.0, 4, '#e3d5c6', true);
      rail([cx - 2, bgy + 0.56, cz + 2], [cx + 2, bgy + 0.56, cz + 2], false);
    } else if (kind === 'plaza') {
      addBlockFence(cx, cz, 'stone');
      box(cx, bgy - 2, cz - 6, 22, 3.5, 10, '#e3c3a6', true);
      for (let i = 0; i < 6; i++) box(cx, bgy, cz - 1.0 + 0.55 * i + 0.275, 7, 1.5 - 0.25 * (i + 1) + 0.001, 0.55, i % 2 ? '#cbbcb4' : '#d9cbc2', true);
      for (const s of [-1, 1]) rail([cx + s * 3.3, bgy + 2.25, cz - 1.5], [cx + s * 3.3, bgy + 0.7, cz + 2.9]);
      rail([cx, bgy + 2.2, cz - 1.5], [cx, bgy + 0.65, cz + 2.9]);
      ramp(cx - 7.5, cz + 5, 0, -1, 6, 4.5, 1.5, '#d9a47c', bgy);
      ramp(cx + 7.5, cz + 5, 0, -1, 6, 4.5, 1.5, '#d9a47c', bgy);
      box(cx, bgy - 0.5, cz + 9.5, 9, 0.95, 0.8, '#b9a8a2', true);
      rail([cx - 4.5, bgy + 0.5, cz + 9.5], [cx + 4.5, bgy + 0.5, cz + 9.5], false);
      tree(cx - 12, cz + 11); tree(cx + 12, cz + 11);
    } else {
      addBlockFence(cx, cz, cx < -120 ? 'stone' : rnd() < 0.55 ? 'stone' : 'wood');
      const tall = cx < -90 ? 8 : 0;
      const layout = Math.floor(rnd() * 3);
      if (layout === 0) {
        // Dense L-courtyard block cleanly inside the R=13.0 perimeter fence
        const spots = [[-6.5, -7.2, 11.4, 10.2, [0, -1]], [6.3, -7.2, 11.4, 10.2, [0, -1]], [-6.8, 6.8, 10.8, 10.8, [0, 1]], [6.3, 6.8, 11.4, 10.8, [0, 1]]];
        for (const [ox, oz, bw, bd, fc] of spots) {
          building(cx + ox, cz + oz, bw, bd, 6 + Math.floor(rnd() * 3) * 3 + Math.floor(rnd() * tall / 3) * 3, fc);
          map.push({ x: cx + ox - bw / 2, z: cz + oz - bd / 2, w: bw, d: bd, c: '#cdb9ad' });
        }
        tree(cx, cz); flowers(cx + 3.2, cz, 2.5, 2);
      } else {
        // Dense streetfront rows cleanly inside the R=13.0 perimeter fence (leaving clear outer sidewalk!)
        for (const s of [-1, 1]) {
          let x = cx - 12.4;
          while (x < cx + 11.5) {
            let w = 7 + Math.floor(rnd() * 3) * 2;
            if (cx + 12.4 - (x + w) < 5.5) w = cx + 12.4 - x;
            const bx = x + w / 2, bz = cz + s * 7.1;
            building(bx, bz, w, 10.2, 6 + Math.floor(rnd() * 3) * 3 + Math.floor(rnd() * tall / 3) * 3, [0, s]);
            map.push({ x: bx - w / 2, z: bz - 5.1, w, d: 10.2, c: '#cdb9ad' });
            x += w;
          }
        }
      }
      if (rnd() < 0.4) { const bx = cx - 6 + rnd() * 12; box(bx, terrainY(bx, cz), cz, 1.6, 1.1, 1, '#4f8a5b', true); }
      if (rnd() < 0.25) ramp(cx + 2, cz, 1, 0, 2.4, 2.2, 0.7, '#c98652', terrainY(cx + 2, cz));
    }
    if (rnd() < 0.35) bench(cx + (rnd() - 0.5) * 18, cz + 13.4);
    for (const s of [-1, 1]) {
      for (const k of [-9, 0, 9]) if (rnd() < 0.65) { tree(cx + k + 2.5, cz + s * 14); bush(cx + k + 4.4, cz + s * 14); }
      if (rnd() < 0.5) tree(cx + s * 14, cz + 12);
      if (rnd() < 0.5) flowers(cx + s * 14, cz - 12, 1, 3);
    }
    if (rnd() < 0.3) stall(cx - 5 + rnd() * 10, cz - 13.4);
  }
  // Fill the merged seam of every Bento Box superblock with seamless infill buildings & lush courtyard trees!
  for (const b of BENTO_BLOCKS) {
    const mx = (b.x0 + b.x1) / 2, mz = (b.z0 + b.z1) / 2;
    const isWide = (b.x1 - b.x0) > (b.z1 - b.z0);
    const tall = mx < -90 ? 9 : 0;
    if (isWide) {
      // Wide 80x40 block: bridge across the merged center X seam with twin storefronts & trees
      building(mx, mz - 7.6, 12.5, 11.4, 9 + Math.floor(rnd() * 3) * 3 + tall, [0, -1]);
      building(mx, mz + 7.6, 12.5, 11.4, 9 + Math.floor(rnd() * 3) * 3 + tall, [0, 1]);
      map.push({ x: mx - 6.25, z: mz - 13.3, w: 12.5, d: 11.4, c: '#cdb9ad' }, { x: mx - 6.25, z: mz + 1.9, w: 12.5, d: 11.4, c: '#cdb9ad' });
      tree(mx - 4, mz); tree(mx + 4, mz);
    } else {
      // Tall 40x80 block: bridge across the merged center Z seam with twin avenue storefronts & trees
      building(mx - 7.6, mz, 11.4, 12.5, 9 + Math.floor(rnd() * 3) * 3 + tall, [-1, 0]);
      building(mx + 7.6, mz, 11.4, 12.5, 9 + Math.floor(rnd() * 3) * 3 + tall, [1, 0]);
      map.push({ x: mx - 13.3, z: mz - 6.25, w: 11.4, d: 12.5, c: '#cdb9ad' }, { x: mx + 1.9, z: mz - 6.25, w: 11.4, d: 12.5, c: '#cdb9ad' });
      tree(mx, mz - 4); tree(mx, mz + 4);
    }
  }
  // outskirts (keep south clear for Coastal Airport & west clear for Space Center!)
  for (let x = -405; x <= 115; x += 14) {
    if (x < -250) pine(x, 295 + rnd() * 22);
    pine(x + 5, -215 - rnd() * 60 - (x > 80 ? 500 : 0));
  }
  for (let z = -200; z <= 390; z += 11) pine(-408 - rnd() * 14, z);

  // ---------- Coastal Spaceship Control Center (west campus x: -396..-286, z: -168..4) ----------
  const scY = terrainY(-345, -80);
  flat(-396, -310, -158, -16, '#cfd4dc', scY + 0.02, 'stone');
  flat(-390, -314, -152, -22, '#b9c0cc', scY + 0.035, 'asphalt');
  map.push({ x: -396, z: -168, w: 110, d: 172, c: '#8aa4c2' });
  map.push({ x: -308, z: -45, w: 28, d: 10, c: '#fffdf8' });

  // 1. Mission Control Headquarters (x: -312, z: -38)
  box(-312, scY - 5, -38, 28, 17, 22, '#eef2f7', true, 0, 'stone');
  box(-312, scY + 2.2, -38, 28.5, 5.2, 19.5, '#3b73a8');
  box(-312, scY + 2.2, -38, 25.5, 5.2, 22.5, '#3b73a8');
  box(-312, scY + 12, -38, 30, 1.0, 24, '#243652', true, 0, 'stone');
  // Glowing cyan telemetry band & roof comms dome
  box(-312, scY + 8.2, -38, 28.6, 0.55, 22.6, '#4de8ff');
  add(BALL, -312, scY + 15.2, -38, '#f8fafc', 0, 0, 0, 6.2, 5.2, 6.2, 'stone');
  signs.push({ text: 'SPACE CONTROL', x: -297.5, y: scY + 10.2, z: -38, ry: Math.PI / 2, w: 13, h: 2.0, bg: '#1e3557', fg: '#4de8ff', both: true });
  // Interactive Rocket Launch Console out on the observation terrace (x: -328, z: -56)
  box(-328, scY, -56, 3.2, 1.25, 1.8, '#2d3748', true, 0, 'stone');
  box(-328, scY + 1.25, -56, 2.4, 0.25, 1.1, '#4de8ff');
  add(BALL, -328, scY + 1.55, -56, '#ff4757', 0, 0, 0, 0.35, 0.25, 0.35);

  // 2. Vehicle Assembly Building (VAB — iconic 38m tall rocket hangar!)
  box(-360, scY - 5, -132, 36, 43, 34, '#e4e8ee', true, 0, 'stone');
  box(-360, scY, -114.6, 16, 32, 0.8, '#2d3748'); // towering vertical rocket bay door
  box(-360, scY + 24, -114.5, 36.6, 2.4, 0.6, '#274d7a');
  box(-360, scY + 21.4, -114.5, 36.6, 1.4, 0.6, '#e8454f');
  box(-360, scY + 38, -132, 37.5, 1.2, 35.5, '#3b485e', true, 0, 'stone');
  signs.push({ text: 'SPACE CENTER', x: -360, y: scY + 31.5, z: -114.2, ry: 0, w: 18, h: 2.8, bg: '#1e3557', fg: '#ffffff', both: true });
  map.push({ x: -378, z: -149, w: 36, d: 34, c: '#5c7699' });

  // 3. Twin Deep-Space Radar Dishes (x: -314, z: -112 & -142)
  for (const rz of [-112, -142]) {
    add(TAPER, -314, scY + 5.5, rz, '#9aa4b2', 0, 0, 0, 4.2, 11, 4.2, 'metal');
    colliders.push({ t: 'box', x: -314, y: scY + 5.5, z: rz, hx: 2.1, hy: 5.5, hz: 2.1, ry: 0 });
    add(CYL, -314, scY + 13.5, rz, '#eef2f7', 0.55, 0.6, 0, 12, 1.2, 12, 'metal');
    add(CONE, -314, scY + 14.5, rz, '#e8505f', 0.55, 0.6, 0, 1.2, 5.5, 1.2, 'metal');
  }

  // 4. Rocket Launchpad, Flame Trench & Red-and-White Umbilical Gantry Tower (x: -360, z: -58)
  box(-360, scY - 4, -58, 30, 5.8, 30, '#6a707c', true, 0, 'stone');
  ramp(-339, -58, -1, 0, 6.5, 7, 1.8, '#8d94a0', scY);
  // Hazard yellow/black pad perimeter
  for (const sz of [-14.2, 14.2]) box(-360, scY + 1.82, -58 + sz, 29, 0.12, 1.2, '#f5c23b');
  for (const sx of [-14.2, 14.2]) box(-360 + sx, scY + 1.82, -58, 1.2, 0.12, 29, '#f5c23b');
  // 36m tall red & white lattice launch tower beside the rocket!
  for (let ly = 1.8; ly < 37; ly += 4.5) {
    const colT = Math.floor(ly / 4.5) % 2 === 0 ? '#e0424c' : '#e6ebf2';
    for (const [ox, oz] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) {
      box(-372 + ox, scY + ly, -58 + oz, 0.6, 4.5, 0.6, colT, true, 0, 'metal');
    }
    box(-372, scY + ly + 4.2, -58, 5.2, 0.45, 5.2, colT, true, 0, 'metal');
  }
  // Umbilical crew access arm reaching from tower to rocket
  box(-366, scY + 26, -58, 7.5, 1.4, 1.8, '#cfd6e0', false, 0, 'metal');
  map.push({ x: -375, z: -73, w: 30, d: 30, c: '#e8505f' });

  // Reusable Colossal Multi-Stage Spaceship Rocket (centered at base y = 0!)
  const rocketGeo = model(() => {
    // Main heavy-lift core stage
    add(CYL, 0, 14, 0, '#f6f8fc', 0, 0, 0, 4.2, 26, 4.2);
    // Black thermal tiles & agency accent bands
    add(CYL, 0, 6.5, 0, '#262b38', 0, 0, 0, 4.3, 2.2, 4.3);
    add(CYL, 0, 21.5, 0, '#274d7a', 0, 0, 0, 4.3, 2.4, 4.3);
    add(CYL, 0, 23.4, 0, '#e8454f', 0, 0, 0, 4.3, 1.2, 4.3);
    // Crew capsule & pointed nose fairing
    add(TAPER, 0, 29.5, 0, '#f8fafc', 0, 0, 0, 4.2, 5.2, 4.2);
    add(CONE, 0, 35.2, 0, '#e8454f', 0, 0, 0, 3.05, 6.4, 3.05);
    // Capsule porthole window
    box(0, 28.5, 1.85, 1.1, 1.1, 0.4, '#4de8ff');
    // Twin side solid rocket boosters (SRBs)
    for (const bx of [-3.6, 3.6]) {
      add(CYL, bx, 10.5, 0, '#eef2f7', 0, 0, 0, 2.2, 19, 2.2);
      add(CONE, bx, 21.8, 0, '#e8454f', 0, 0, 0, 2.2, 3.6, 2.2);
      add(CYL, bx, 0.7, 0, '#363c4a', 0, 0, 0, 2.5, 1.4, 2.5); // booster nozzle
    }
    // Main engine bell & tail fins
    add(CYL, 0, 0.9, 0, '#2c3240', 0, 0, 0, 3.8, 1.8, 3.8);
    for (let a = 0; a < 4; a++) {
      const ang = (a * Math.PI) / 2 + Math.PI / 4;
      add(BOX, Math.cos(ang) * 2.6, 3.2, Math.sin(ang) * 2.6, '#274d7a', 0, -ang, 0, 2.6, 5.2, 0.35);
    }
  });
  const rockets = [
    { x: -360, baseY: scY + 1.85, z: -58, y: scY + 1.85, vy: 0, state: 'ready', timer: 0, consoleX: -328, consoleZ: -56, geo: rocketGeo },
  ];

  // ---------- Coastal City International Airport (south strip z: 290..396) ----------
  // Concrete airport apron & green grass verges
  flat(-245, 125, 290, 396, '#84b564', 0.005, 'grass');
  flat(-225, 118, 296, 384, '#b8b4b0', 0.02, 'stone');
  map.push(
    { x: -245, z: 290, w: 370, d: 106, c: '#96c278' },
    { x: -225, z: 296, w: 343, d: 88, c: '#c9c4be' },
  );
  // Road entrances from z = 280 avenue straight to Airport Terminal
  flat(-45, -35, 280, 300, '#8f8288', 0.025, 'asphalt');
  flat(35, 45, 280, 300, '#8f8288', 0.025, 'asphalt');
  map.push({ x: -45, z: 280, w: 10, d: 20, c: '#fffdf8' }, { x: 35, z: 280, w: 10, d: 20, c: '#fffdf8' });

  // Main 320m Asphalt Runway (x: -210..110, z: 348..372)
  flat(-210, 110, 348, 372, '#3d3f4a', 0.04, 'asphalt');
  map.push({ x: -210, z: 348, w: 320, d: 24, c: '#4a4d59' });
  // Dashed white runway centerline
  for (let x = -192; x <= 92; x += 14) flat(x, x + 7.5, 359.5, 360.5, '#f8fafc', 0.055);
  // Threshold piano-key stripes at both runway ends
  for (const ex of [-206, 98]) {
    for (let z = 350.5; z <= 369.5; z += 3.1) flat(ex, ex + 8, z, z + 1.5, '#f8fafc', 0.055);
  }
  // Yellow taxiway lines connecting apron gates to runway
  flat(-170, 80, 336, 337.2, '#f5c23b', 0.05);
  for (const tx of [-170, -80, 10, 80]) flat(tx - 0.6, tx + 0.6, 336, 352, '#f5c23b', 0.05);
  // Glowing runway edge lights
  for (let x = -208; x <= 108; x += 16) {
    for (const rz of [347.2, 372.8]) {
      box(x, 0.04, rz, 0.35, 0.45, 0.35, '#2f3240');
      add(BALL, x, 0.6, rz, x < -190 || x > 90 ? '#4ade80' : '#ffe680', 0, 0, 0, 0.42, 0.42, 0.42);
    }
  }

  // Modern Glass Airport Terminal (x: -45, z: 304)
  box(-45, 0, 304, 64, 10.5, 16, '#e6ecf2', true, 0, 'stone');
  box(-45, 1.5, 304, 64.5, 6.8, 14.5, '#629bc7');
  box(-45, 1.5, 304, 62.5, 6.8, 16.4, '#629bc7');
  // Sweeping overhanging cantilevered terminal roof
  box(-45, 10.5, 305, 70, 1.1, 22, '#f4f7fa', true, 0, 'stone');
  box(-45, 11.6, 305, 68, 0.4, 20, '#3f84b8', false, 0, 'stone');
  // Two passenger jetbridges reaching out toward the parked airliners
  for (const gx of [-62, -28]) {
    box(gx, 3.6, 319, 3.2, 2.8, 14, '#d8dee6', true, 0, 'stone');
    box(gx, 0, 323, 0.9, 3.6, 0.9, '#6d7585', true, 0, 'stone');
  }
  signs.push({ text: 'COASTAL AIRPORT', x: -45, y: 9.6, z: 295.6, ry: Math.PI, w: 16, h: 2.2, bg: '#274d7a', fg: '#ffffff', both: true });
  signs.push({ text: 'TERMINAL 1', x: -45, y: 9.6, z: 312.6, ry: 0, w: 12, h: 1.8, bg: '#274d7a', fg: '#ffe066', both: true });
  map.push({ x: -77, z: 296, w: 64, d: 16, c: '#7aa0c4' });

  // Tall Air Traffic Control (ATC) Tower (x: 34, z: 312) — land on top with your Jetpack!
  box(34, 0, 312, 8.5, 5, 8.5, '#d5dbe3', true, 0, 'stone');
  add(TAPER, 34, 14.5, 312, '#e2e7ed', 0, 0, 0, 6.4, 19, 6.4, 'stone');
  colliders.push({ t: 'box', x: 34, y: 12, z: 312, hx: 3.1, hy: 12, hz: 3.1, ry: 0 });
  // Angled 360° glass control cab + observation deck
  box(34, 24, 312, 10.6, 1.0, 10.6, '#c2cbd6', true, 0, 'stone');
  box(34, 25, 312, 9.6, 3.6, 9.6, '#4c88b8', true);
  box(34, 28.6, 312, 11.4, 0.9, 11.4, '#e6ecf2', true, 0, 'stone');
  // Radar dome & red aviation beacon on roof
  add(BALL, 34, 30.8, 312, '#f8fafc', 0, 0, 0, 3.6, 3.2, 3.6, 'stone');
  box(37.5, 29.5, 312, 0.35, 5.5, 0.35, '#8a94a6');
  add(BALL, 37.5, 35.3, 312, '#ff3344', 0, 0, 0, 0.75, 0.75, 0.75);
  map.push({ x: 28, z: 306, w: 12, d: 12, c: '#5b84ad' });

  // Twin Arched Aviation Hangars (west side of apron)
  for (const hx of [-172, -124]) {
    box(hx, 0, 309, 34, 9.5, 22, '#c4cbd4', true, 0, 'metal');
    add(CYL, hx, 9.5, 309, '#8b98ab', Math.PI / 2, 0, 0, 34, 22, 9.5, 'metal');
    // Dark open hangar bay door facing the runway (+z)
    box(hx, 0, 320.1, 24, 7.6, 0.4, '#2d3340');
    box(hx, 8.2, 320.1, 28, 0.9, 0.5, '#f5b72c');
    map.push({ x: hx - 17, z: 298, w: 34, d: 22, c: '#8c99ab' });
  }

  // Reusable 3D Commercial Airliner builder (nose faces +Z!)
  function drawAirliner(tailColor = '#3f84b8', scale = 1) {
    const S = scale;
    // Sleek white fuselage
    add(CYL, 0, 2.5 * S, 0, '#f6f8fc', Math.PI / 2, 0, 0, 3.2 * S, 24 * S, 3.2 * S);
    // Nose cone & tail cone
    add(CONE, 0, 2.5 * S, 14.2 * S, '#f6f8fc', Math.PI / 2, 0, 0, 3.15 * S, 4.6 * S, 3.15 * S);
    add(CONE, 0, 2.7 * S, -14.8 * S, '#f6f8fc', -Math.PI / 2, 0, 0, 3.1 * S, 5.8 * S, 3.1 * S);
    // Cockpit windshield & passenger cabin stripe
    box(0, 2.75 * S, 12.2 * S, 2.3 * S, 0.85 * S, 1.8 * S, '#2b3a52');
    box(0, 2.35 * S, 0, 3.28 * S, 0.55 * S, 22 * S, tailColor);
    // Swept main wings
    add(BOX, -9.2 * S, 2.1 * S, -0.5 * S, '#dce3ec', 0, 0.28, -0.05, 17 * S, 0.45 * S, 4.6 * S);
    add(BOX, 9.2 * S, 2.1 * S, -0.5 * S, '#dce3ec', 0, -0.28, 0.05, 17 * S, 0.45 * S, 4.6 * S);
    // Twin under-wing jet engines
    for (const ex of [-6.2 * S, 6.2 * S]) {
      add(CYL, ex, 1.45 * S, 1.2 * S, '#7d8796', Math.PI / 2, 0, 0, 1.35 * S, 3.6 * S, 1.35 * S);
      add(CYL, ex, 1.45 * S, 3.05 * S, '#2b3040', Math.PI / 2, 0, 0, 1.1 * S, 0.25 * S, 1.1 * S);
    }
    // Vertical tail fin & horizontal stabilizers
    add(BOX, 0, 5.8 * S, -14.2 * S, tailColor, -0.35, 0, 0, 0.42 * S, 6.2 * S, 4.6 * S);
    add(BOX, -3.6 * S, 2.7 * S, -15.0 * S, '#dce3ec', 0, 0.26, 0, 6.8 * S, 0.32 * S, 2.2 * S);
    add(BOX, 3.6 * S, 2.7 * S, -15.0 * S, '#dce3ec', 0, -0.26, 0, 6.8 * S, 0.32 * S, 2.2 * S);
    // Landing gear wheels
    for (const [gx, gz] of [[0, 10.5 * S], [-3.2 * S, -1.5 * S], [3.2 * S, -1.5 * S]]) {
      box(gx, 0.3 * S, gz, 0.32 * S, 1.4 * S, 0.32 * S, '#4a5260');
      add(CYL, gx, 0.42 * S, gz, '#262830', 0, 0, Math.PI / 2, 0.85 * S, 0.55 * S, 0.85 * S);
    }
  }

  // Two parked airliners at the terminal gates + a sporty private jet by the hangars!
  const placeStaticPlane = (px, pz, ry, tailColor, scale) => {
    const c = Math.cos(ry), s = Math.sin(ry);
    const prevTarget = target;
    target = { p: [], c: [] };
    drawAirliner(tailColor, scale);
    const pts = target.p, cols = target.c;
    target = prevTarget;
    const key = Math.floor(px / 80) + ',' + Math.floor(pz / 80) + ':default';
    let ch = chunks.get(key);
    if (!ch) chunks.set(key, (ch = { p: [], c: [], mat: 'default' }));
    for (let i = 0; i < pts.length; i += 3) {
      const lx = pts[i], ly = pts[i + 1], lz = pts[i + 2];
      ch.p.push(px + lx * c + lz * s, ly, pz - lx * s + lz * c);
      ch.c.push(cols[i], cols[i + 1], cols[i + 2]);
    }
    colliders.push({ t: 'box', x: px, y: 2.4 * scale, z: pz, hx: 3 * scale, hy: 2.4 * scale, hz: 12 * scale, ry });
  };
  placeStaticPlane(-62, 332, Math.PI, '#3f84b8', 0.88);
  placeStaticPlane(-28, 332, Math.PI, '#e8505f', 0.88);
  placeStaticPlane(-148, 332, Math.PI * 0.15, '#f5b72c', 0.52);

  // Airport Helipad (H) with the flyable Coastal Helicopter (helicopter.glb)!
  add(CYL, 74, 0.08, 322, '#3d4252', 0, 0, 0, 14, 0.16, 14, 'asphalt');
  box(74 - 2.1, 0.17, 322, 0.8, 0.04, 5.4, '#facc15');
  box(74 + 2.1, 0.17, 322, 0.8, 0.04, 5.4, '#facc15');
  box(74, 0.17, 322, 4.4, 0.04, 0.8, '#facc15');
  map.push({ x: 67, z: 315, w: 14, d: 14, c: '#facc15' });
  parkedCar(74, 322, -Math.PI * 0.5, 'helicopter', '#3f84b8');

  // Airport taxis waiting at terminal drop-off + a runway stunt ramp!
  parkedCar(-52, 293, Math.PI / 2, 'taxi', '#f5b72c');
  parkedCar(-38, 293, Math.PI / 2, 'taxi', '#f5b72c');
  ramp(88, 378, -1, 0, 9, 5, 2.6, '#f5b72c');

  // Animated airliner that takes off from the runway, climbs over the bay & circles the city!
  const planes = [
    { geo: model(() => drawAirliner('#2fb3b0', 0.92)), cycle: 46, offset: 0 },
  ];

  // parked cars hug the kerb on active paved streets only!
  for (const z of [-160, -120, -40, 80, 120, 160, 240]) for (let x = -268; x < 100; x += 13) {
    if (rnd() < 0.28 && Math.abs(((x + 280) % 40) - 20) < 12 && isRoadAt(x, z)) parkedCar(x, z - 4.1, Math.PI / 2);
  }
  for (const x of [-240, -160, -120, 0, 40]) for (let z = -188; z < 270; z += 13) {
    if (rnd() < 0.28 && Math.abs(((z + 200) % 40) - 20) < 12 && isRoadAt(x, z)) parkedCar(x + 4.1, z, 0);
  }
  // Cantilevered overhead traffic lights at major & midtown intersections across the entire city!
  for (const x of RX) for (const z of RZ) {
    const hasN = z > -200 && keepXSeg(x, z - 40);
    const hasS = z < 280 && keepXSeg(x, z);
    const hasW = x > -320 && keepZSeg(z, x - 40);
    const hasE = x < 120 && keepZSeg(z, x);
    if (!((hasN || hasS) && (hasW || hasE))) continue;
    if (!(MAJOR_X.has(x) || MAJOR_Z.has(z) || (x % 80 === 0 && z % 80 === 0))) continue;
    for (const [sx, sz] of [[-5.9, -5.9], [5.9, 5.9]]) {
      const px = x + sx, pz = z + sz;
      const tgy = terrainY(px, pz);
      // Tall dark-steel vertical signal mast
      box(px, tgy, pz, 0.24, 5.4, 0.24, '#363a45', true, 0, 'metal');
      // Overhanging cantilever arm reaching out over the lane
      const armDir = -Math.sign(sx);
      box(px + armDir * 1.65, tgy + 5.15, pz, 3.3, 0.18, 0.18, '#363a45', false, 0, 'metal');
      // Overhead signal head with bright Red / Amber / Green lamps
      const hx = px + armDir * 2.7;
      box(hx, tgy + 4.15, pz, 0.48, 1.25, 0.46, '#22242c', false, 0, 'metal');
      ['#ff3b4a', '#ffbe2e', '#3ce37b'].forEach((c, i) => box(hx, tgy + 5.02 - i * 0.36, pz, 0.34, 0.24, 0.52, c));
      // Secondary pedestrian-height signal box on the pole
      box(px, tgy + 2.85, pz, 0.38, 0.95, 0.38, '#22242c', false, 0, 'metal');
      ['#ff3b4a', '#ffbe2e', '#3ce37b'].forEach((c, i) => box(px, tgy + 3.5 - i * 0.28, pz, 0.44, 0.18, 0.44, c));
    }
  }

  // ---------- skytrain: complete closed-loop elevated ring circling the entire city! ----------
  const buildLoopPts = (x0, x1, z0, z1, R, arcN = 8) => {
    const pts = [];
    const arc = (cx, cz, a0, a1) => {
      for (let i = 0; i <= arcN; i++) {
        const a = a0 + ((a1 - a0) * i) / arcN;
        pts.push([cx + Math.cos(a) * R, cz + Math.sin(a) * R]);
      }
    };
    // Clockwise around city: North (+x) -> NE corner -> East (+z) -> SE corner -> South (-x) -> SW corner -> West (-z) -> NW corner
    arc(x1 - R, z0 + R, -Math.PI / 2, 0);
    arc(x1 - R, z1 - R, 0, Math.PI / 2);
    arc(x0 + R, z1 - R, Math.PI / 2, Math.PI);
    arc(x0 + R, z0 + R, Math.PI, Math.PI * 1.5);
    return pts;
  };

  const loopPts = buildLoopPts(-260, 100, -180, 220, 20, 8);
  const loopY = 20;
  const loopColor = '#3f9a78';
  // Precompute cumulative segment lengths for smooth continuous train travel
  const loopSegs = [];
  let loopTotalLen = 0;
  for (let i = 0; i < loopPts.length; i++) {
    const a = loopPts[i], b = loopPts[(i + 1) % loopPts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.01) continue;
    loopSegs.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], len, start: loopTotalLen, ry: Math.atan2(b[0] - a[0], b[1] - a[1]) });
    loopTotalLen += len;
  }

  // Build continuous viaduct deck, side walls, rails & support pillars along every loop segment
  let pillarDist = 0;
  for (const seg of loopSegs) {
    const subN = Math.max(1, Math.round(seg.len / 18));
    const subLen = seg.len / subN;
    const dx = (seg.bx - seg.ax) / seg.len, dz = (seg.bz - seg.az) / seg.len;
    const px = -dz, pz = dx;
    for (let k = 0; k < subN; k++) {
      const mx = seg.ax + dx * (k + 0.5) * subLen;
      const mz = seg.az + dz * (k + 0.5) * subLen;
      // Viaduct deck + side parapets + colored trim + twin rails
      box(mx, loopY, mz, 5.4, 0.7, subLen + 0.45, '#d8d2d6', true, seg.ry, 'stone');
      for (const s of [-1, 1]) {
        box(mx + px * s * 2.55, loopY + 0.7, mz + pz * s * 2.55, 0.28, 0.6, subLen + 0.35, '#c2bbc2', false, seg.ry, 'stone');
        box(mx + px * s * 2.72, loopY + 0.15, mz + pz * s * 2.72, 0.08, 0.24, subLen + 0.35, loopColor, false, seg.ry);
        box(mx + px * s * 1.05, loopY + 0.7, mz + pz * s * 1.05, 0.12, 0.12, subLen + 0.35, '#9ea7b5', false, seg.ry, 'metal');
      }
      pillarDist += subLen;
      if (pillarDist >= 22) {
        pillarDist = 0;
        const pgy = terrainY(mx, mz) - 2;
        box(mx, pgy, mz, 1.35, loopY - 0.8 - pgy, 1.35, '#bdb5bb', true, seg.ry, 'stone');
        box(mx, loopY - 0.8, mz, 4.6, 0.8, 1.7, '#bdb5bb', false, seg.ry, 'stone');
      }
    }
  }

  // 4 Realistic Modern Elevated Skytrain Stations (arched glass canopy, concourse, stairs, screen doors, benches & clocks!)
  const loopStations = [
    { x: -80,  z: -180, ry: Math.PI / 2, name: 'NORTHGATE STN' },
    { x: 100,  z: 100,  ry: 0,           name: 'BOARDWALK STN' },
    { x: -80,  z: 220,  ry: Math.PI / 2, name: 'HARBORVIEW STN' },
    { x: -260, z: 20,   ry: 0,           name: 'WESTSIDE STN' },
  ];
  for (const st of loopStations) {
    const c = Math.cos(st.ry), s = Math.sin(st.ry);
    const toW = (lx, lz) => [st.x + lx * c + lz * s, st.z - lx * s + lz * c];
    const stGy = terrainY(st.x, st.z);

    // 1. Heavy concrete twin piers & suspended glass Ticket Concourse mezzanine (loopY - 5.2m)
    const concY = loopY - 5.2;
    box(st.x, concY, st.z, 11.4, 0.7, 22, '#d5d0d4', true, st.ry, 'stone');
    box(st.x, concY + 0.7, st.z, 11.2, 3.6, 20.5, '#689cc2', false, st.ry); // glazed concourse walls
    box(st.x, concY + 4.3, st.z, 11.8, 0.65, 22.4, '#c7c1c8', true, st.ry, 'stone');
    for (const kz of [-10, 0, 10]) {
      for (const side of [-1, 1]) {
        const [px, pz] = toW(side * 4.4, kz);
        const pgy = terrainY(px, pz) - 2;
        box(px, pgy, pz, 1.3, loopY - pgy, 1.3, '#b8b2b8', true, st.ry, 'stone');
      }
    }
    // Concourse ticket vending machines & fare turnstile gates
    for (const kz of [-3.5, 0, 3.5]) {
      const [tx, tz] = toW(-4.6, kz);
      box(tx, concY + 0.7, tz, 0.75, 1.85, 1.1, '#2c425e', false, st.ry, 'metal');
      const [sx2, sz2] = toW(-4.2, kz);
      box(sx2, concY + 1.5, sz2, 0.12, 0.7, 0.8, '#4de8ff', false, st.ry);
    }

    // 2. Street-level Glass Elevator Shaft & Covered Escalator/Stair Tower connecting street to concourse!
    const [elX, elZ] = toW(7.6, -5.5);
    const elGy = terrainY(elX, elZ);
    box(elX, elGy - 1, elZ, 3.6, loopY + 2.2 - (elGy - 1), 3.6, '#7cb2d6', true, st.ry);
    for (const [ox, oz] of [[-1.7, -1.7], [1.7, -1.7], [-1.7, 1.7], [1.7, 1.7]]) {
      const [fx, fz] = toW(7.6 + ox, -5.5 + oz);
      box(fx, elGy - 1, fz, 0.28, loopY + 2.5 - (elGy - 1), 0.28, '#3b4252', false, st.ry, 'metal');
    }
    box(elX, loopY + 2.2, elZ, 4.0, 0.5, 4.0, loopColor, false, st.ry, 'metal');
    // Street-level entrance canopy & skytrain pylon sign
    const [entX, entZ] = toW(8.2, 5.5);
    const entGy = terrainY(entX, entZ);
    box(entX, entGy + 3.2, entZ, 4.8, 0.35, 8.2, loopColor, false, st.ry, 'metal');
    for (const kz of [2.2, 8.8]) {
      const [px, pz] = toW(9.8, kz);
      box(px, entGy, pz, 0.35, 3.3, 0.35, '#3b4252', true, st.ry, 'metal');
    }
    // Enclosed escalator/stair bridge rising from street entrance up to concourse
    const stepsN = 5;
    for (let i = 0; i < stepsN; i++) {
      const t = (i + 0.5) / stepsN;
      const [bx, bz] = toW(7.4, 7.5 - t * 10);
      const by = entGy + t * (concY - entGy);
      box(bx, by, bz, 2.8, 2.6, 2.8, '#cfd6e0', false, st.ry, 'stone');
      box(bx, by + 1.1, bz, 3.0, 1.2, 2.6, '#7cb2d6', false, st.ry);
    }

    // 3. Detailed Boarding Platforms (safety-yellow tactile strips, glass screen doors, benches, clocks & LED boards!)
    for (const side of [-1, 1]) {
      const [px, pz] = toW(side * 4.5, 0);
      box(px, loopY, pz, 3.6, 0.72, 36, '#e6e1de', true, st.ry, 'stone');
      // Safety-yellow tactile warning edge strip right beside the track!
      const [yx, yz] = toW(side * 2.9, 0);
      box(yx, loopY + 0.72, yz, 0.36, 0.05, 36, '#f5c23b', false, st.ry);
      // Half-height Glass Platform Screen Doors (PSDs) along track edge
      const [psx, psz] = toW(side * 2.75, 0);
      box(psx, loopY + 0.75, psz, 0.14, 1.25, 34, '#8cc5e3', false, st.ry);
      for (let k = -16; k <= 16; k += 4) {
        const [postX, postZ] = toW(side * 2.75, k);
        box(postX, loopY + 0.75, postZ, 0.22, 1.38, 0.22, '#9aa4b5', false, st.ry, 'metal');
      }
      // Outer glass windbreak balustrade & steel trim
      const [gx, gz] = toW(side * 6.2, 0);
      box(gx, loopY + 0.72, gz, 0.16, 1.25, 36, '#78acc9', false, st.ry);
      box(gx, loopY + 1.98, gz, 0.26, 0.14, 36, '#434b5c', false, st.ry, 'metal');
      // Waiting benches & stainless trash bins along each platform
      for (const kz of [-9, 9]) {
        const [bx, bz] = toW(side * 5.2, kz);
        box(bx, loopY + 0.72, bz, 0.75, 0.45, 2.8, '#c98652', false, st.ry, 'wood');
        box(bx, loopY + 1.17, bz, 0.16, 0.5, 2.8, '#8a5a32', false, st.ry, 'wood');
      }
      // Illuminated station name board & hanging next-train LED display
      const [sx, sz] = toW(side * 6.38, 0);
      signs.push({ text: st.name, x: sx, y: loopY + 3.25, z: sz, ry: st.ry + (side > 0 ? Math.PI / 2 : -Math.PI / 2), w: 9.5, h: 1.35, bg: loopColor, fg: '#fff8ec', both: true });
      const [dx2, dz2] = toW(side * 4.2, 0);
      box(dx2, loopY + 3.55, dz2, 2.2, 0.55, 0.3, '#222630', false, st.ry, 'metal');
      box(dx2, loopY + 3.62, dz2, 1.95, 0.28, 0.34, '#4de8ff', false, st.ry);
    }

    // 4. Grand Curved Steel-and-Glass Barrel-Vault Canopy spanning BOTH platforms & tracks!
    for (let k = -17; k <= 17; k += 5.65) {
      for (const side of [-1, 1]) {
        const [kx, kz] = toW(side * 6.0, k);
        box(kx, loopY + 0.72, kz, 0.3, 4.1, 0.3, '#3b4354', false, st.ry, 'metal');
      }
      // Overhead steel arch rib spanning full 12.6m width
      const [ax, az] = toW(0, k);
      box(ax, loopY + 4.85, az, 12.6, 0.28, 0.32, '#3b4354', false, st.ry, 'metal');
    }
    // Curved vaulted canopy panels (center skylight + twin tinted wings + warm ceiling LED strips!)
    box(st.x, loopY + 5.25, st.z, 5.2, 0.24, 38, '#9cd0eb', false, st.ry);
    for (const side of [-1, 1]) {
      const [wx, wz] = toW(side * 4.5, 0);
      box(wx, loopY + 4.78, wz, 4.4, 0.26, 38, loopColor, false, st.ry, 'metal');
      const [lx, lz] = toW(side * 4.4, 0);
      box(lx, loopY + 4.6, lz, 0.32, 0.1, 34, '#fff4cc', false, st.ry);
    }
  }
  // Minimap skytrain ring outline
  map.push(
    { x: -260, z: -181.5, w: 360, d: 3, c: loopColor, top: true },
    { x: -260, z: 218.5, w: 360, d: 3, c: loopColor, top: true },
    { x: 98.5, z: -180, w: 3, d: 400, c: loopColor, top: true },
    { x: -261.5, z: -180, w: 3, d: 400, c: loopColor, top: true },
  );

  const trainCarGeo = model(() => {
    box(0, 0.25, 0, 2.3, 2.6, 11, '#f4f1f6');
    box(0, 1.2, 0, 2.36, 1.05, 10, '#4a6890');
    box(0, 0.8, 0, 2.38, 0.3, 11.05, loopColor);
    box(0, 2.85, 0, 2, 0.25, 10.4, '#c9c4d0');
    for (const z of [-4, 0, 4]) box(0, 0.45, z, 2.4, 2, 0.9, '#b8d4e8');
    for (const z of [-3.8, 3.8]) box(0, 0, z, 1.8, 0.25, 2, '#4a4752');
  });

  // Two 4-car skytrains cruising smoothly around the closed loop (opposite sides!)
  const lines = [
    { loop: true, y: loopY, segs: loopSegs, totalLen: loopTotalLen, offset: 0, speed: 22, color: loopColor, car: trainCarGeo },
    { loop: true, y: loopY, segs: loopSegs, totalLen: loopTotalLen, offset: loopTotalLen * 0.5, speed: 22, color: '#8a5fb8', car: trainCarGeo },
  ];

  // ---------- 3D City Billboards (using generated billboard artworks!) ----------
  function addBillboard(x, z, yBase, ry, w, h, imgKey) {
    const gy = terrainY(x, z);
    const c = Math.cos(ry), s = Math.sin(ry);
    const toW = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const poleH = yBase + 2.5;
    // Twin steel support columns
    for (const sx of [-w * 0.32, w * 0.32]) {
      const [px, pz] = toW(sx, 0);
      box(px, gy - 2, pz, 0.55, poleH + 2, 0.55, '#7c8494', true, ry, 'metal');
    }
    // Sturdy metallic frame housing
    const cy = gy + poleH + h / 2;
    box(x, gy + poleH - 0.35, z, w + 0.7, h + 0.7, 0.55, '#464d5e', false, ry, 'metal');
    // Top warm floodlight bar
    for (const sx of [-w * 0.32, 0, w * 0.32]) {
      const [lx, lz] = toW(sx, 0.85);
      box(lx, gy + poleH + h + 0.35, lz, 0.7, 0.16, 0.45, '#ffe8b0', false, ry);
    }
    billboards.push({ x, y: cy, z, ry, w, h, img: imgKey, both: true });
  }

  // Prominent roadside & skyline billboards across the coastal city & extended districts
  addBillboard(112, 46, 5.5, Math.PI / 2, 12.8, 7.2, 'car_ad');
  addBillboard(112, 128, 5.0, Math.PI / 2, 12.8, 7.2, 'engine_oil');
  addBillboard(52, -46, 6.0, 0, 12.8, 7.2, 'tires_ad');
  addBillboard(-40, 26, 7.0, 0, 12.8, 7.2, 'cold_brew');
  addBillboard(-120, -48, 7.5, Math.PI / 2, 12.8, 7.2, 'car_ad');
  addBillboard(-120, 128, 6.5, 0, 12.8, 7.2, 'engine_oil');
  addBillboard(0, 168, 6.0, Math.PI, 12.8, 7.2, 'cold_brew');
  addBillboard(-200, 48, 7.0, Math.PI / 2, 12.8, 7.2, 'tires_ad');
  addBillboard(-200, -128, 6.5, 0, 12.8, 7.2, 'car_ad');
  addBillboard(-160, 248, 6.0, Math.PI, 12.8, 7.2, 'engine_oil');
  addBillboard(40, 248, 6.0, Math.PI, 12.8, 7.2, 'tires_ad');
  addBillboard(40, -168, 6.0, 0, 12.8, 7.2, 'cold_brew');

  // ---------- moving traffic strictly on continuous paved Bento Box avenues (100% on asphalt!) ----------
  const circuit = (x0, z0, x1, z1, n, speed, reverse, cops = 0) => {
    const o = reverse ? -2.3 : 2.3; // keeps each direction strictly inside its paved 5.6m half-road lane
    let pts = [[x0 - o, z0 - o], [x1 + o, z0 - o], [x1 + o, z1 + o], [x0 - o, z1 + o]];
    if (reverse) pts.reverse();
    const len = pts.reduce((a, p, i) => a + Math.hypot(pts[(i + 1) % 4][0] - p[0], pts[(i + 1) % 4][1] - p[1]), 0);
    for (let i = 0; i < n; i++) {
      const type = i < cops ? 'police' : (i === cops && n >= 7 ? 'icecream' : pick(['sedan', 'sedan', 'taxi', 'taxi', 'van', 'fueltruck', 'bus', 'challenger']));
      const paint = type === 'taxi' ? '#f5b72c' : type === 'icecream' ? '#f7b2c4' : type === 'challenger' ? '#c82030' : pick(PAINT);
      vehicles.push(makeVehicle(type, paint, {
        pts, len, s: ((i + 0.3) / n) * len, cruise: speed, speed, mode: 'traffic',
      }));
    }
  };
  // Bustling city traffic strictly on continuous paved avenues (zero cars on grass, sidewalks, or inside Bento superblocks!)
  circuit(-120, -200, 120, -40, 12, 10.5, false, 2);
  circuit(-120, -40, 40, 120, 11, 9.5, true, 1);
  circuit(-280, -40, -120, 120, 11, 10, false, 1);
  circuit(-280, 120, 40, 280, 12, 10.5, true, 2);
  circuit(40, -40, 120, 280, 12, 11, false, 2);
  circuit(-200, -160, -120, 0, 8, 9.5, false, 1);
  circuit(-40, 40, 40, 120, 8, 9, true, 1);
  circuit(-280, -200, -120, -40, 9, 10, true, 1);
  circuit(-120, 120, 120, 280, 11, 10.5, false, 1);
  circuit(40, -200, 120, -40, 8, 10, true, 1);
  circuit(-120, -40, 120, 120, 10, 10.5, false, 1);

  // showcase vehicles tucked neatly along the kerb near the start corner so traffic flows freely!
  parkedCar(115.6, 68, Math.PI, 'challenger', '#c82030');
  parkedCar(124.2, 63, Math.PI, 'icecream', '#f7b2c4');
  parkedCar(124.2, 71, Math.PI, 'sedan', '#e8505f');
  parkedCar(124.2, 55, Math.PI, 'police', '#242736');
  parkedCar(115.6, 82, 0, 'taxi', '#f5b72c');
  parkedCar(124.2, 88, Math.PI, 'fueltruck', '#d9483b');
  // Extra Fuel Tanker Truck at the Airport apron + Dodge Challengers at Downtown & Space Center!
  parkedCar(-98, 326, Math.PI / 2, 'fueltruck', '#d9483b');
  parkedCar(-115.6, -24, 0, 'challenger', '#c82030');
  parkedCar(-302, -52, Math.PI / 2, 'challenger', '#c82030');

  // GTA-style street stunt ramps on major avenues and boardwalk
  ramp(120, 48, 0, -1, 7.5, 4.4, 2.0, '#f5b72c', terrainY(120, 48));
  ramp(0, 60, 0, -1, 8, 4.6, 2.2, '#e8505f', terrainY(0, 60));
  ramp(-80, -20, 0, -1, 8, 4.6, 2.3, '#f5b72c', terrainY(-80, -20));
  ramp(40, 140, 0, -1, 7.5, 4.4, 2.0, '#4f9fd6', terrainY(40, 140));
  ramp(144, 60, 0, -1, 8, 5, 2.4, '#e8804a', terrainY(144, 60));

  // ---------- skate park (x 45..115, z -35..35) ----------
  flat(45, 115, -35, 35, '#cfc3c6', 0.045);
  map.push({ x: 45, z: -35, w: 70, d: 70, c: '#f2b37e' });
  quarter(60, -23, -1, 0, 16, 2.8, 3.8, '#7fb8c4');
  quarter(72, -23, 1, 0, 16, 2.8, 3.8, '#7fb8c4');
  quarter(88, -26, 0, -1, 20, 2, 3.2, '#e89a86');
  quarter(75, 27, 0, 1, 24, 1.6, 2.8, '#e89a86');
  box(88, 0, 2, 6, 1, 6, '#e3d5c6', true);
  ramp(81.5, 2, 1, 0, 3.5, 6, 1, '#d9a47c'); ramp(94.5, 2, -1, 0, 3.5, 6, 1, '#d9a47c');
  rail([85, 1.55, 2], [91, 1.55, 2]);
  rail([98, 0.6, -8], [98, 0.6, 14]);
  rail([66, 0.6, 4], [66, 0.6, 18]);
  for (const [x, z] of [[104, 20], [56, 12]]) { box(x, 0, z, 1.6, 0.5, 9, '#b9a8a2', true); rail([x - 0.8, 0.55, z - 4.5], [x - 0.8, 0.55, z + 4.5], false); rail([x + 0.8, 0.55, z - 4.5], [x + 0.8, 0.55, z + 4.5], false); }
  ramp(110, -6, 0, -1, 4, 4, 1.2, '#d9a47c');
  for (const x of [47, 113]) for (const z of [-33, 33]) palm(x, z);
  signs.push({ text: 'SKATE PARK', x: 108, y: 3.4, z: 33, ry: 0, w: 9, h: 1.8, bg: '#e8504f', fg: '#fff8ec', both: true });
  box(104, 0, 33, 0.25, 3, 0.25, '#6d6670', true); box(112, 0, 33, 0.25, 3, 0.25, '#6d6670', true);

  // ---------- start corner ----------
  signs.push({ text: 'SKATE', x: 112.32 + 0.0, y: 2.6, z: 64, ry: Math.PI / 2, w: 8, h: 3, bg: '#8d7f8c', fg: '#fff8ec', graffiti: true });
  box(112, 0, 64, 0.4, 4.6, 9, '#8d7f8c', true);
  bench(113.2, 66, Math.PI / 2);
  for (const [x, z] of [[113.8, 56], [126.8, 58], [113.8, 33]]) palm(x, z);

  // ---------- lighthouse hill ----------
  ramp(120, -206, 0, -1, 40, 10, 12, '#a99599');
  box(120, 0, -268, 44, 12, 44, '#9b8a8f', true, 0, 'stone');
  box(120, 12, -268, 44, 0.05, 44, '#9fc56c', false, 0, 'grass');
  for (let i = 0; i < 46; i++) {
    const a = rnd() * Math.PI * 2, s = 5 + rnd() * 9;
    let x = 120 + Math.cos(a) * (23 + rnd() * 5), z = -268 + Math.sin(a) * (23 + rnd() * 5);
    if (Math.abs(x - 120) < 11 && z > -250) x += x < 120 ? -13 : 13;
    add(ROCK, x, rnd() * 5, z, pick(['#8f8089', '#a2929a', '#7f7580']), rnd(), rnd(), rnd(), s, s * 1.3, s, 'stone');
  }
  for (let i = 0; i < 8; i++) add(TAPER, 130, 12 + i * 2 + 1, -278, i % 2 ? '#e8504f' : '#fbf3e8', 0, 0, 0, 7 - i * 0.45, 2, 7 - i * 0.45);
  colliders.push({ t: 'box', x: 130, y: 18, z: -278, hx: 3, hy: 6, hz: 3, ry: 0 });
  add(CYL, 130, 29, -278, '#ffe6a3', 0, 0, 0, 2.6, 2, 2.6); add(CONE, 130, 31, -278, '#c95f6e', 0, 0, 0, 4, 2.2, 4);
  for (const [x, z] of [[103, -285], [103, -260], [137, -255], [112, -287]]) pine(x, z, 12);
  rail([108, 12.6, -262], [108, 12.6, -280]);
  map.push({ x: 98, z: -290, w: 44, d: 44, c: '#bba9ab' }, { x: 115, z: -246, w: 10, d: 40, c: '#fffdf8' });

  // ---------- collectibles ----------
  [[120, 1, 30], [66, 3.6, -23], [88, 3.2, 2], [104, 1.5, 20], [100, 2.6, 94], [60, 2.6, -106], [-60, 1.6, 20], [-60, 1, -140],
    [20, 1, 100], [-140, 2.6, 94], [208, 1.6, 100], [152, 1, 30], [130, 13, -258], [-200, 1, -200], [-180, 1, 180], [-100, 2.2, -48],
    [40, 1, -200], [-20, 1, -60], [140, 1, -150], [75, 2.6, 30]].forEach(([x, y, z]) => wheels.push({ x, y: y + terrainY(x, z), z }));

  // ---------- pickable & throwable street props ----------
  const props = [
    // Right near the start corner & boardwalk so you can grab them immediately!
    { type: 'cone', name: 'Traffic Cone', x: 116, y: 0, z: 68 },
    { type: 'cone', name: 'Traffic Cone', x: 116, y: 0, z: 76 },
    { type: 'beachball', name: 'Beach Ball', x: 129, y: 0, z: 70 },
    { type: 'beachball', name: 'Beach Ball', x: 136, y: 0, z: 54 },
    { type: 'beachball', name: 'Beach Ball', x: 134, y: 0, z: 92 },
    { type: 'crate', name: 'Wooden Crate', x: 114, y: 0, z: 60 },
    { type: 'jerrycan', name: 'Fuel Jerrycan', x: 118, y: 0, z: 64 },
    { type: 'jerrycan', name: 'Fuel Jerrycan', x: 118, y: 0, z: 58 },
    { type: 'ammocrate', name: 'Ammo Crate', x: 114, y: 0, z: 66 },
    { type: 'basketball', name: 'Basketball', x: 115, y: 0, z: 52 },
    { type: 'trashcan', name: 'Trash Can', x: 113.5, y: 0, z: 72 },
    // Around the Skate Park
    { type: 'jerrycan', name: 'Fuel Jerrycan', x: 106, y: 0, z: 30 },
    { type: 'ammocrate', name: 'Ammo Crate', x: 104, y: 0, z: 32 },
    { type: 'basketball', name: 'Basketball', x: 84, y: 0, z: 12 },
    { type: 'cone', name: 'Traffic Cone', x: 102, y: 0, z: 28 },
    { type: 'cone', name: 'Traffic Cone', x: 64, y: 0, z: 22 },
    { type: 'crate', name: 'Wooden Crate', x: 96, y: 0, z: -12 },
    { type: 'trashcan', name: 'Trash Can', x: 108, y: 0, z: 26 },
    // Downtown & Public Plazas
    { type: 'crate', name: 'Wooden Crate', x: -58, y: 0, z: -48 },
    { type: 'cone', name: 'Traffic Cone', x: -20, y: 0, z: -86 },
    { type: 'basketball', name: 'Basketball', x: 18, y: 0, z: 72 },
    { type: 'trashcan', name: 'Trash Can', x: -98, y: 0, z: 72 },
    { type: 'beachball', name: 'Beach Ball', x: 140, y: 0, z: 10 },
  ].map((pr, i) => ({ id: i, ...pr, y: pr.y + terrainY(pr.x, pr.z), vx: 0, vy: 0, vz: 0, rx: 0, ry: i * 0.7, rz: 0, held: false }));

  // ---------- natural sculpted coastal mountain range framing West, North & South ----------
  const mHash = (ix, iz) => {
    const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  };
  const mNoise = (x, z) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
    const a = mHash(ix, iz), b = mHash(ix + 1, iz);
    const c = mHash(ix, iz + 1), d = mHash(ix + 1, iz + 1);
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
  };
  const mFbm = (x, z) => {
    let s = 0, a = 0.5, f = 1;
    for (let o = 0; o < 4; o++) { s += mNoise(x * f, z * f) * a; f *= 2.04; a *= 0.5; }
    return s;
  };
  const mRidged = (x, z) => {
    let s = 0, a = 0.52, f = 1, w = 1;
    for (let o = 0; o < 4; o++) {
      let n = 1 - Math.abs(mNoise(x * f + o * 11.3, z * f - o * 7.9) * 2 - 1);
      n = n * n * w; w = THREE.MathUtils.clamp(n * 1.8, 0.25, 1);
      s += n * a; f *= 2.1; a *= 0.48;
    }
    return s;
  };

  function coastalMountainH(x, z) {
    // Keep the lighthouse headland plateau at (120, -268) clear
    if (Math.hypot(x - 120, z + 268) < 58) return 0;
    const wob = (mFbm(x * 0.0085, z * 0.0085) - 0.5) * 32;
    // Signed distance outside the playable city rectangle on West, North, and South (East opens to ocean!)
    const dWest = (-425 - x) + wob;
    const dNorth = (-225 - z) + wob;
    const dSouth = (z - 404) + wob;
    // Keep the open ocean east of the beach flat, except dramatic coastal headlands far north & far south!
    const oceanOpen = sStep(155, 225, x) * (1 - sStep(390, 470, z)) * (1 - sStep(-265, -355, z));
    const dOut = Math.max(dWest, dNorth, dSouth);
    if (dOut <= 0 || oceanOpen >= 0.99) return 0;
    const rise = sStep(0, 115, dOut) * (1 - oceanOpen);
    const outerFade = 1 - sStep(175, 235, dOut) * 0.35;
    const h = (mFbm(x * 0.012, z * 0.012) * 28 + mRidged(x * 0.0085, z * 0.0085) * 96 + mRidged(x * 0.024, z * 0.024) * 24) * rise * outerFade;
    return Math.max(0, h - 0.6);
  }

  const CM_X0 = -620, CM_X1 = 310, CM_Z0 = -450, CM_Z1 = 590;
  const CM_NX = 66, CM_NZ = 72;
  const CM_SX = (CM_X1 - CM_X0) / CM_NX, CM_SZ = (CM_Z1 - CM_Z0) / CM_NZ;
  const cmLen = (CM_NX + 1) * (CM_NZ + 1);
  const cmH = new Float32Array(cmLen);
  const cmN = new Float32Array(cmLen * 3);
  const cmC = new Float32Array(cmLen * 3);
  const cmIdx = (ix, iz) => iz * (CM_NX + 1) + ix;

  for (let iz = 0; iz <= CM_NZ; iz++) {
    const z = CM_Z0 + iz * CM_SZ;
    for (let ix = 0; ix <= CM_NX; ix++) {
      cmH[cmIdx(ix, iz)] = coastalMountainH(CM_X0 + ix * CM_SX, z);
    }
  }
  const cCoastLow = new THREE.Color('#6f9f56'), cCoastHi = new THREE.Color('#86ab61');
  const cCliffA = new THREE.Color('#7f7a82'), cCliffB = new THREE.Color('#a39387'), cPeak = new THREE.Color('#e6ecf4');
  const cWork = new THREE.Color(), cGrassTmp = new THREE.Color();

  for (let iz = 0; iz <= CM_NZ; iz++) {
    const z = CM_Z0 + iz * CM_SZ;
    for (let ix = 0; ix <= CM_NX; ix++) {
      const id = cmIdx(ix, iz), k = id * 3;
      const hl = cmH[cmIdx(Math.max(0, ix - 1), iz)], hr = cmH[cmIdx(Math.min(CM_NX, ix + 1), iz)];
      const hd = cmH[cmIdx(ix, Math.max(0, iz - 1))], hu = cmH[cmIdx(ix, Math.min(CM_NZ, iz + 1))];
      const nx = (hl - hr) / (2 * CM_SX), nz = (hd - hu) / (2 * CM_SZ), ny = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const nny = ny * inv;
      cmN[k] = nx * inv; cmN[k + 1] = nny; cmN[k + 2] = nz * inv;
      const y = cmH[id];
      if (y <= 0.02) continue;
      const x = CM_X0 + ix * CM_SX;
      const nv = mFbm(x * 0.025, z * 0.025);
      const peakLine = 68 + (nv - 0.5) * 16 + (1 - nny) * 22;
      if (y > peakLine) cWork.copy(cCliffA).lerp(cPeak, sStep(peakLine, peakLine + 14, y));
      else {
        const rockLine = 18 + (nv - 0.5) * 10 - (1 - nny) * 18;
        if (y > rockLine || nny < 0.72) {
          cWork.copy(cCliffA).lerp(cCliffB, THREE.MathUtils.clamp(nv * 0.8 + nny * 0.3, 0, 1));
          if (y < 26 && nny > 0.64) cWork.lerp(cGrassTmp.copy(cCoastLow).lerp(cCoastHi, nv), 1 - sStep(rockLine - 4, rockLine + 10, y));
        } else cWork.copy(cCoastLow).lerp(cCoastHi, nv);
      }
      cmC[k] = cWork.r; cmC[k + 1] = cWork.g; cmC[k + 2] = cWork.b;
    }
  }

  const cmBuckets = {
    grass: { p: [], n: [], c: [], uv: [], mat: 'grass' },
    stone: { p: [], n: [], c: [], uv: [], mat: 'stone' },
    snow:  { p: [], n: [], c: [], uv: [], mat: 'snow' },
  };
  const cmVert = (ix, iz) => {
    const id = cmIdx(ix, iz), k = id * 3;
    return { x: CM_X0 + ix * CM_SX, y: cmH[id], z: CM_Z0 + iz * CM_SZ, nx: cmN[k], ny: cmN[k + 1], nz: cmN[k + 2], r: cmC[k], g: cmC[k + 1], b: cmC[k + 2] };
  };
  const pushCmTri = (a, b, c) => {
    if (a.y <= 0.03 && b.y <= 0.03 && c.y <= 0.03) return;
    const avgY = (a.y + b.y + c.y) / 3, avgNy = (a.ny + b.ny + c.ny) / 3;
    const mat = (avgY > 72 && avgNy > 0.58) ? 'snow' : (avgY < 20 && avgNy > 0.72) ? 'grass' : 'stone';
    const bk = cmBuckets[mat];
    const uvS = mat === 'stone' ? 0.045 : 0.06;
    for (const v of [a, b, c]) {
      bk.p.push(v.x, v.y, v.z); bk.n.push(v.nx, v.ny, v.nz);
      bk.c.push(v.r, v.g, v.b);
      bk.uv.push(v.x * uvS, (v.z + v.y * 0.65) * uvS);
    }
  };
  for (let iz = 0; iz < CM_NZ; iz++) {
    for (let ix = 0; ix < CM_NX; ix++) {
      const p00 = cmVert(ix, iz), p10 = cmVert(ix + 1, iz), p01 = cmVert(ix, iz + 1), p11 = cmVert(ix + 1, iz + 1);
      if (p00.y <= 0.03 && p10.y <= 0.03 && p01.y <= 0.03 && p11.y <= 0.03) continue;
      pushCmTri(p00, p01, p10);
      pushCmTri(p10, p01, p11);
    }
  }
  const coastalMountainMeshes = Object.values(cmBuckets).filter((bk) => bk.p.length > 0).map((bk) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(bk.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(bk.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(bk.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
    g.computeBoundingSphere();
    return { geo: g, mat: bk.mat };
  });

  // Foothill pines transitioning naturally from the town into the surrounding mountains
  for (let i = 0; i < 120; i++) {
    const px = -430 + rnd() * 590;
    const pz = -360 + rnd() * 760;
    const py = coastalMountainH(px, pz);
    if (py > 1.2 && py < 22) pine(px, pz, py - 0.35);
  }

  const mapPins = [
    { x: 80, z: 0, icon: 'skate', label: 'Skate Park', color: '#f28c38' },
    { x: -345, z: -80, icon: 'rocket', label: 'Space Center', color: '#3b82f6' },
    { x: -45, z: 336, icon: 'plane', label: 'Airport', color: '#2563eb' },
    { x: 74, z: 322, icon: 'heli', label: 'Helipad', color: '#eab308' },
    { x: 20, z: 20, icon: 'church', label: 'St. Claire Church', color: '#7c5cbf' },
    { x: -60, z: -60, icon: 'civic', label: 'City Hall', color: '#d97706' },
    { x: -140, z: 20, icon: 'hospital', label: 'Hospital', color: '#ef4444' },
    { x: -20, z: -100, icon: 'police', label: 'Police HQ', color: '#1d4ed8' },
    { x: 20, z: 60, icon: 'museum', label: 'Museum', color: '#9a6b3f' },
    { x: -100, z: 60, icon: 'book', label: 'Library', color: '#2f855a' },
    { x: 120, z: -268, icon: 'lighthouse', label: 'Lighthouse', color: '#e8505f' },
    { x: 184, z: 100, icon: 'anchor', label: 'Boardwalk Pier', color: '#0284c7' },
    { x: 234, z: 170, icon: 'anchor', label: 'Harbor Marina', color: '#0369a1' },
    { x: 254, z: 222, icon: 'lighthouse', label: 'Sunset Cape', color: '#ea580c' },
    { x: 275, z: -15, icon: 'anchor', label: 'Palm Island', color: '#16a34a' },
    { x: -80, z: -180, icon: 'train', label: 'Northgate Stn', color: '#2b8a6b' },
    { x: 100, z: 100, icon: 'train', label: 'Boardwalk Stn', color: '#2b8a6b' },
    { x: -80, z: 220, icon: 'train', label: 'Harborview Stn', color: '#2b8a6b' },
    { x: -260, z: 20, icon: 'train', label: 'Westside Stn', color: '#2b8a6b' },
  ];
  const mapZones = [
    { x: -185, z: -10, label: 'DOWNTOWN' },
    { x: -40, z: 110, label: 'MIDTOWN' },
    { x: 152, z: -60, label: 'CRESCENT BAY' },
    { x: 196, z: 220, label: 'HARBOR PENINSULA' },
    { x: -240, z: 190, label: 'WEST HILLS' },
  ];
  const meshes = [...terrainGroundMeshes, ...smoothRoadMeshes, ...sidewalkMeshes, ...coastMeshes, ...[...chunks.values()].map((c) => ({ geo: toGeometry(c), mat: c.mat })), ...coastalMountainMeshes];
  return {
    id: 'city',
    bounds: { minX: -440, maxX: 325, minZ: -325, maxZ: 415 },
    mapBounds: { ox: 450, oz: 335, w: 820, d: 810 },
    meshes, colliders, rails, map, mapPins, mapZones, signs, billboards, wheels, paths, vehicles, traffic: vehicles, lines, lamps, props, planes, rockets, terrainY, coastX,
  };
}
