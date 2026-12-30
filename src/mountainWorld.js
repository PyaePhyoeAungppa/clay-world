// Procedural Mountain & Lake Cabin Valley ("Pinecrest Lake").
// Cozy walking & exploration map with wood cabins, lake view, dock, mountains, campfire & villagers.
import * as THREE from 'three';

export function buildMountainWorld() {
  let seed = 42;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];

  const chunks = new Map();
  const colliders = [];
  const map = [];
  const signs = [];
  const lamps = [];
  const campfires = [];

  const M = new THREE.Matrix4();
  const Q = new THREE.Quaternion();
  const E = new THREE.Euler();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const col = new THREE.Color();

  function add(geo, x, y, z, color, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, mat = 'default') {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    M.compose(V(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), V(sx, sy, sz));
    g.applyMatrix4(M);
    const key = Math.floor(x / 80) + ',' + Math.floor(z / 80) + ':' + mat;
    let c = chunks.get(key);
    if (!c) chunks.set(key, (c = { p: [], c: [], mat }));
    col.set(color);
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) {
      c.p.push(p[i], p[i + 1], p[i + 2]);
      c.c.push(col.r, col.g, col.b);
    }
    g.dispose();
  }

  const BOX = new THREE.BoxGeometry(1, 1, 1);
  const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
  const CONE = new THREE.ConeGeometry(0.5, 1, 10);
  const PEAK = new THREE.ConeGeometry(0.5, 1, 7);
  const BALL = new THREE.IcosahedronGeometry(0.5, 2);
  const ROCK = new THREE.IcosahedronGeometry(0.5, 1);

  function box(x, y, z, w, h, d, color, solid = false, ry = 0, mat = 'default') {
    add(BOX, x, y + h / 2, z, color, 0, ry, 0, w, h, d, mat);
    if (solid) colliders.push({ t: 'box', x, y: y + h / 2, z, hx: w / 2, hy: h / 2, hz: d / 2, ry });
  }

  function hull(pts, color, mat = 'default') {
    const f = [
      [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
      [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
      [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
    ];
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

  function ramp(x, z, dx, dz, len, w, h, color, y0 = 0, mat = 'sand') {
    const px = (-dz * w) / 2, pz = (dx * w) / 2;
    const ex = x + dx * len, ez = z + dz * len;
    const low = [[x + px, y0, z + pz], [x - px, y0, z - pz]];
    const hi = [[ex - px, y0, ez - pz], [ex + px, y0, ez + pz]];
    hull([
      low[0], low[1], hi[0], hi[1],
      [x + px, y0 + 0.02, z + pz], [x - px, y0 + 0.02, z - pz],
      [ex - px, y0 + h, ez - pz], [ex + px, y0 + h, ez + pz],
    ], color, mat);
  }

  const toGeometry = (c, uvScale = 0.25) => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(c.p);
    const cols = new Float32Array(c.c);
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
      const sunBias = fny > 0.65 ? 1.05 : fny < -0.25 ? 0.8 : (0.95 + (fnx * 0.65 - fnz * 0.35) * 0.07);
      const isVertical = Math.abs(fny) < 0.65;
      for (let v = 0; v < 9; v += 3) {
        const vx = pos[i + v], vy = pos[i + v + 1], vz = pos[i + v + 2];
        const ao = isVertical && vy < 2.0 ? (0.84 + Math.max(0, vy / 2.0) * 0.16) : 1.0;
        const grain = 1 + Math.sin(vx * 0.41 + vz * 0.33 + vy * 0.57) * 0.035;
        const mul = sunBias * ao * grain;
        cols[i + v] = Math.min(1, cols[i + v] * mul * (fny > 0.65 ? 1.03 : 1));
        cols[i + v + 1] = Math.min(1, cols[i + v + 1] * mul);
        cols[i + v + 2] = Math.min(1, cols[i + v + 2] * mul * (fny < 0.2 ? 1.04 : 0.98));
      }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  };

  // ---------- reusable clay nature & cabin builders ----------
  function pine(x, z, y = 0, scale = 1) {
    const h = (1.2 + rnd() * 0.4) * scale;
    add(CYL, x, y + h * 0.5, z, '#6b452a', 0, 0, 0, 0.42 * scale, h, 0.42 * scale, 'wood');
    colliders.push({ t: 'box', x, y: y + h * 0.5, z, hx: 0.2 * scale, hy: h * 0.5, hz: 0.2 * scale, ry: 0 });
    const shades = ['#255436', '#2e6440', '#38754a', '#458754', '#55995d'];
    const leanX = (rnd() - 0.5) * 0.08 * scale, leanZ = (rnd() - 0.5) * 0.08 * scale;
    for (let i = 0; i < 5; i++) {
      add(CONE, x + leanX * i, y + h + (0.55 + i * 0.82) * scale, z + leanZ * i, shades[i], leanZ * 0.3, rnd() * 3.1, -leanX * 0.3,
        (2.85 - i * 0.44) * scale, (1.75 - i * 0.08) * scale, (2.85 - i * 0.44) * scale, 'leaves');
    }
  }

  function rock(x, z, y = 0, s = 1.2, solid = false) {
    const c = pick(['#8a8589', '#9b969a', '#78747a', '#a59e98']);
    add(ROCK, x, y + s * 0.32, z, c, rnd(), rnd(), rnd(), s * 1.25, s * 0.8, s, 'stone');
    if (solid) colliders.push({ t: 'box', x, y: y + s * 0.4, z, hx: s * 0.5, hy: s * 0.45, hz: s * 0.45, ry: 0 });
  }

  function flowers(x, z, y = 0, n = 5) {
    const palette = ['#f4d35e', '#ee7b8a', '#b68ef0', '#fff5e4', '#f29e4c'];
    for (let i = 0; i < n; i++) {
      const fx = x + (rnd() - 0.5) * 2.4;
      const fz = z + (rnd() - 0.5) * 2.4;
      add(BALL, fx, y + 0.14, fz, '#5fa354', 0, 0, 0, 0.28, 0.2, 0.28, 'leaves');
      add(BALL, fx, y + 0.28, fz, pick(palette), 0, 0, 0, 0.2, 0.16, 0.2);
    }
  }

  function lanternPost(x, z, y = 0) {
    box(x, y, z, 0.2, 2.7, 0.2, '#69462d', true, 0, 'wood');
    box(x + 0.25, y + 2.55, z, 0.65, 0.14, 0.14, '#69462d', false, 0, 'wood');
    box(x + 0.5, y + 2.2, z, 0.34, 0.42, 0.34, '#ffe6a3');
    box(x + 0.5, y + 2.62, z, 0.42, 0.12, 0.42, '#4a3528', false, 0, 'wood');
    lamps.push({ x: x + 0.5, y: y + 2.35, z });
  }

  function woodBench(x, z, y = 0, ry = 0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    box(x, y + 0.45, z, 2.1, 0.14, 0.58, '#b57b4a', false, ry, 'wood');
    box(x - s * 0.26, y + 0.78, z - c * 0.26, 2.1, 0.34, 0.1, '#a66d3f', false, ry, 'wood');
    box(x, y, z, 1.8, 0.45, 0.36, '#6e492e', true, ry, 'wood');
  }

  function firewoodStack(x, z, y = 0, ry = 0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const put = (lx, ly, lz, color) => {
      const wx = x + lx * c + lz * s;
      const wz = z - lx * s + lz * c;
      add(CYL, wx, y + ly, wz, color, 0, ry, Math.PI / 2, 0.28, 1.35, 0.28, 'wood');
    };
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 4 - row; i++) {
        put(0, 0.16 + row * 0.24, (i - (3 - row) / 2) * 0.3, row % 2 ? '#8f5d38' : '#a67046');
      }
    }
    colliders.push({ t: 'box', x, y: y + 0.4, z, hx: 0.75, hy: 0.45, hz: 0.65, ry });
  }

  // Cozy wood log cabin with pitched roof, glowing windows, stone chimney, and optional front porch!
  function woodCabin(x, z, y, w, d, h, ry = 0, opts = {}) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const toW = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const wall = opts.wall || '#9d6840';
    const logAlt = opts.logAlt || '#8b5934';
    const roof = opts.roof || '#5b3c2d';
    const trim = opts.trim || '#d7b48b';
    const porchD = opts.porch || 0;

    // Stone foundation
    const [fx, fz] = toW(0, 0);
    box(fx, y, fz, w + 0.5, 0.45, d + 0.5, '#8c8689', true, ry, 'stone');

    // Main log cabin body (solid box + horizontal clay log ribs)
    box(fx, y + 0.45, fz, w, h, d, wall, true, ry, 'wood');
    const logRows = Math.floor(h / 0.55);
    for (let i = 0; i < logRows; i++) {
      const ly = y + 0.72 + i * 0.55;
      add(BOX, fx, ly, fz, i % 2 ? logAlt : wall, 0, ry, 0, w + 0.28, 0.22, d + 0.28, 'wood');
    }

    // Corner log ends sticking out for authentic log-cabin look
    for (const sx of [-w / 2, w / 2]) {
      for (const sz of [-d / 2, d / 2]) {
        const [cx, cz] = toW(sx, sz);
        box(cx, y + 0.45, cz, 0.42, h, 0.42, '#74482a', false, ry, 'wood');
      }
    }

    // Pitched A-frame roof (stacked stepped clay gable + two sloped roof slabs)
    const roofBase = y + 0.45 + h;
    const roofH = Math.min(3.2, w * 0.36);
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const frac = 1 - i / steps;
      const sh = roofH / steps;
      box(fx, roofBase + i * sh, fz, w * frac, sh + 0.04, d + 0.2, trim, false, ry, 'wood');
    }
    // Two sloped roof panels overhanging the walls (and porch if present)
    const roofLen = d + 1.3 + porchD * 0.85;
    const roofZ = porchD * 0.38;
    const slopeLen = Math.hypot(w / 2 + 0.75, roofH);
    const slopeAng = Math.atan2(roofH, w / 2 + 0.6);
    for (const side of [-1, 1]) {
      const [rx, rz] = toW(side * (w / 4 + 0.22), roofZ);
      add(BOX, rx, roofBase + roofH * 0.48, rz, roof, 0, ry, -side * slopeAng, slopeLen, 0.32, roofLen, 'wood');
    }
    // Roof ridge beam
    const [rgx, rgz] = toW(0, roofZ);
    box(rgx, roofBase + roofH - 0.1, rgz, 0.45, 0.38, roofLen + 0.1, '#442c21', false, ry, 'wood');

    // Stone chimney
    const [chx, chz] = toW(-w * 0.28, -d * 0.2);
    box(chx, y + 0.45, chz, 1.1, h + roofH + 1.4, 1.1, '#7d777b', false, ry, 'stone');
    box(chx, y + 0.45 + h + roofH + 1.4, chz, 1.32, 0.25, 1.32, '#625d62', false, ry, 'stone');

    // Warm front door (+z local)
    const [dx, dz] = toW(0, d / 2 + 0.06);
    box(dx, y + 0.45, dz, 1.35, 2.25, 0.16, '#5c3822', false, ry, 'wood');
    box(dx, y + 0.45, dz, 1.55, 2.38, 0.08, trim, false, ry, 'wood');

    // Warm glowing cottage windows on front, sides, and back
    const winPositions = [
      [-w * 0.28, d / 2 + 0.08, 1.25, 1.1, 0.14],
      [w * 0.28, d / 2 + 0.08, 1.25, 1.1, 0.14],
      [-w / 2 - 0.08, 0, 0.14, 1.15, 1.5],
      [w / 2 + 0.08, 0, 0.14, 1.15, 1.5],
      [0, -d / 2 - 0.08, 1.5, 1.15, 0.14],
    ];
    for (const [wxL, wzL, ww, wh, wd] of winPositions) {
      const [wx, wz] = toW(wxL, wzL);
      box(wx, y + 1.55, wz, ww + 0.2, wh + 0.2, wd, trim, false, ry, 'wood');
      box(wx, y + 1.65, wz, ww, wh, wd + 0.04, '#ffe5a3', false, ry);
    }

    // Optional walkable wooden front porch overlooking the view!
    if (porchD > 0) {
      const [px, pz] = toW(0, d / 2 + porchD / 2);
      box(px, y, pz, w + 0.6, 0.45, porchD, '#a87246', true, ry, 'wood');
      // Porch roof support posts
      for (const sx of [-w / 2 + 0.1, w / 2 - 0.1]) {
        const [ppx, ppz] = toW(sx, d / 2 + porchD - 0.22);
        box(ppx, y + 0.45, ppz, 0.26, h + 0.1, 0.26, '#6e4528', true, ry, 'wood');
      }
      // Porch railings with center opening for steps
      for (const sx of [-w * 0.31, w * 0.31]) {
        const [rlx, rlz] = toW(sx, d / 2 + porchD - 0.18);
        box(rlx, y + 1.1, rlz, w * 0.36, 0.14, 0.14, '#7a4d2e', false, ry, 'wood');
        box(rlx, y + 0.45, rlz, w * 0.36, 0.72, 0.12, '#8b5b39', true, ry, 'wood');
      }
      // Gentle porch ramp/steps down to ground
      const [stx, stz] = toW(0, d / 2 + porchD + 1.3);
      ramp(stx, stz, -s, -c, 1.35, 2.2, 0.45, '#b68052', y, 'wood');
    }

    // Minimap footprint
    const rad = Math.max(w, d + porchD) * 0.55;
    map.push({ x: x - rad, z: z - rad, w: rad * 2, d: rad * 2, c: '#8b5934' });
  }

  // ---------- 1. Valley Ground & Mountain Lake ----------
  // Lush alpine meadow floor
  box(0, -0.5, 0, 290, 0.5, 290, '#72a858', true, 0, 'grass');
  map.push({ x: -140, z: -140, w: 280, d: 280, c: '#7fb562' });

  // Crystal mountain lake (center around x: 60, z: 0)
  // Sandy & pebble shoreline ring
  box(60, 0.01, 0, 102, 0.04, 134, '#d9c59a', false, 0, 'sand');
  map.push({ x: 9, z: -67, w: 102, d: 134, c: '#d9c59a' });
  // Deep turquoise-blue mountain lake water
  box(62, 0.03, 0, 92, 0.05, 122, '#4ba3d4', false, 0, 'water');
  box(66, 0.055, 0, 74, 0.03, 98, '#3a8ec4', false, 0, 'water');
  map.push({ x: 16, z: -61, w: 92, d: 122, c: '#4ba3d4' });

  // Scenic mountain stream feeding into the lake from the west/north
  box(-18, 0.025, -48, 72, 0.04, 6.2, '#5cb4e0', false, 0, 'water');
  map.push({ x: -54, z: -51, w: 72, d: 6.2, c: '#5cb4e0' });
  // Little arched wooden footbridge over the stream (at x = -22, z = -48)
  box(-22, 0.08, -48, 4.4, 0.22, 8.2, '#a87246', true, 0, 'wood');
  for (const sx of [-2.05, 2.05]) {
    box(-22 + sx, 0.3, -48, 0.16, 0.9, 8.2, '#72492c', true, 0, 'wood');
  }
  map.push({ x: -24.2, z: -52, w: 4.4, d: 8.2, c: '#b68052' });

  // Lily pads & shoreline rocks around the lake
  for (let i = 0; i < 18; i++) {
    const lz = -52 + rnd() * 104;
    const lx = 19 + rnd() * 14;
    if (Math.abs(lz) < 5) continue;
    add(CYL, lx, 0.09, lz, pick(['#4d964c', '#63ad56']), 0, 0, 0, 0.9 + rnd() * 0.6, 0.04, 0.9 + rnd() * 0.6, 'leaves');
  }
  for (let z = -62; z <= 62; z += 7) {
    if (Math.abs(z) < 6) continue;
    if (rnd() < 0.7) rock(13 + rnd() * 3, z + (rnd() - 0.5) * 4, 0, 0.7 + rnd() * 1.1, false);
  }
  // Small pine island out in the middle of the lake!
  add(BALL, 72, -0.8, -14, '#79a85d', 0, 0, 0, 18, 4.2, 16, 'grass');
  rock(66, -10, 0.3, 1.8);
  rock(76, -18, 0.3, 2.2);
  pine(71, -15, 0.9, 1.25);
  pine(75, -12, 0.8, 0.95);
  pine(69, -18, 0.8, 1.0);
  map.push({ x: 64, z: -22, w: 16, d: 16, c: '#7fb562' });

  // ---------- 2. Wooden Lake Pier / Dock (walkable out over the water!) ----------
  box(21, 0.08, 0, 22, 0.24, 4.4, '#b37d4f', true, 0, 'wood');
  // Dock pilings & posts
  for (let px = 12; px <= 31; px += 4.5) {
    for (const pz of [-2.05, 2.05]) {
      box(px, -0.4, pz, 0.32, 1.35, 0.32, '#6d472c', true, 0, 'wood');
    }
  }
  // Dock bench & lantern looking straight across the lake to the snowy peaks
  woodBench(28.5, -1.35, 0.32, 0);
  lanternPost(30.8, 1.8, 0.32);
  map.push({ x: 10, z: -2.2, w: 22, d: 4.4, c: '#c48f5f' });

  // Cozy wooden rowboat moored beside the dock (static hull)
  box(25, 0.06, 4.1, 3.6, 0.45, 1.55, '#c45b48', false, 0, 'wood');
  box(25, 0.32, 4.1, 2.9, 0.16, 1.15, '#e8cfa6', false, 0, 'wood');
  box(24.8, 0.42, 4.1, 0.35, 0.1, 1.35, '#8f5d38', false, 0, 'wood');

  // ---------- 3. Dirt Village Trails ----------
  const trail = (x, z, w, d) => {
    box(x, 0.015, z, w, 0.03, d, '#c8a77e', false, 0, 'sand');
    map.push({ x: x - w / 2, z: z - d / 2, w, d, c: '#d8bc96' });
  };
  trail(-10, 0, 44, 4.2);       // main path from cabin porch to lake dock
  trail(-22, 0, 4.2, 108);      // north-south village spine
  trail(-42, -22, 42, 4.2);     // west branch to campfire & bakery
  trail(-42, 26, 42, 4.2);      // southwest branch to herbalist & woodcutter
  trail(0, 38, 44, 3.8);        // south shore path to fisher's hut
  trail(-40, -64, 40, 4.2);     // north path to lookout hill

  // ---------- 4. Main Lakeview Wood Cabin & Village Cabins ----------
  // Main hero cabin facing east (+x, ry = Math.PI/2) with wide lake-view porch!
  woodCabin(-12, 0, 0, 8.6, 7.2, 3.6, Math.PI / 2, { porch: 3.0, wall: '#a86e42', roof: '#5a392a' });
  firewoodStack(-15.5, 5.5, 0, 0.2);
  flowers(-6.2, -4.6, 0, 6);
  flowers(-6.2, 4.6, 0, 6);
  lanternPost(-3.2, -3.4, 0);
  lanternPost(-3.2, 3.4, 0);
  signs.push({ text: 'LAKEVIEW CABIN', x: -3.2, y: 2.0, z: -4.8, ry: Math.PI / 2, w: 3.4, h: 0.75, bg: '#6e4528', fg: '#fff4dc', both: true });
  box(-3.2, 0, -4.8, 0.18, 2.2, 0.18, '#5a3924', true);

  // Village Bakery Cottage (northwest of campfire)
  woodCabin(-46, -34, 0, 7.2, 6.2, 3.2, 0, { porch: 2.0, wall: '#b87f52', roof: '#7c3f34' });
  // Cute bakery stall out front
  box(-41.5, 0, -27.5, 2.8, 1.0, 1.2, '#b67d4e', true);
  box(-41.5, 2.3, -27.5, 3.1, 0.25, 1.6, '#d95b5b');
  for (const sx of [-1.25, 1.25]) box(-41.5 + sx, 1.0, -27.5, 0.14, 1.3, 0.14, '#6e4528');
  signs.push({ text: 'PINE BAKERY', x: -41.5, y: 2.65, z: -26.7, ry: 0, w: 2.8, h: 0.65, bg: '#d95b5b', fg: '#fff8ec', both: true });

  // Woodcutter's Cabin (southwest)
  woodCabin(-50, 26, 0, 7.6, 6.4, 3.3, Math.PI / 2, { porch: 2.2, wall: '#8f5a35', roof: '#4b362b' });
  firewoodStack(-42, 21.5, 0, 0);
  firewoodStack(-42, 30.5, 0, 0.4);
  // Tree stump for chopping wood
  add(CYL, -40, 0.35, 24.5, '#9d6a42', 0, 0, 0, 0.85, 0.7, 0.85);
  colliders.push({ t: 'box', x: -40, y: 0.35, z: 24.5, hx: 0.45, hy: 0.4, hz: 0.45, ry: 0 });

  // Herbalist's Flower Cottage (south-west meadow)
  woodCabin(-28, 42, 0, 6.6, 5.8, 3.1, Math.PI, { porch: 1.8, wall: '#a97955', roof: '#466b4c' });
  for (let i = 0; i < 6; i++) flowers(-33 + i * 2.1, 35.5, 0, 5);
  box(-28, 0, 35.5, 10, 0.28, 1.5, '#7a5234');

  // Fisher's Lakefront Hut (south shore)
  woodCabin(2, 42, 0, 6.2, 5.4, 2.9, Math.PI / 2, { porch: 2.0, wall: '#9a7152', roof: '#4c5d70' });
  lanternPost(9.5, 42, 0);

  // ---------- 5. Cozy Village Campfire Plaza (x: -36, z: -18) ----------
  // Stone ring + glowing firepit
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    rock(-36 + Math.cos(a) * 1.45, -18 + Math.sin(a) * 1.45, 0, 0.48);
  }
  add(CYL, -36, 0.14, -18, '#543524', 0, 0, 0, 1.6, 0.24, 1.6);
  campfires.push({ x: -36, y: 0.3, z: -18 });
  // Log benches around the fire
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    woodBench(-36 + Math.cos(a) * 4.2, -18 + Math.sin(a) * 4.2, 0, -a + Math.PI / 2);
  }
  lanternPost(-31, -13, 0);

  // ---------- 6. Eagle Lookout Hill (Walkable scenic overlook!) ----------
  // Gentle ramp rising west from (-42, -64) up to (-62, -64) at height 6.5m
  ramp(-40, -64, -1, 0, 22, 6.5, 6.5, '#b8966f', 0, 'sand');
  box(-72, 0, -64, 20, 6.5, 22, '#7d7a78', true, 0, 'stone');
  box(-72, 6.5, -64, 20, 0.08, 22, '#77ac5c', false, 0, 'grass');
  // Wooden lookout balcony jutting east toward the lake view
  box(-60, 6.25, -64, 5.5, 0.32, 9, '#b37d4f', true, 0, 'wood');
  for (const sz of [-4.3, 4.3]) box(-60, 6.55, -64 + sz, 5.5, 0.9, 0.16, '#754b2d', true, 0, 'wood');
  box(-57.35, 6.55, -64, 0.16, 0.9, 8.8, '#754b2d', true, 0, 'wood');
  woodBench(-61.5, -64, 6.55, Math.PI / 2);
  lanternPost(-58.2, -59.8, 6.55);
  signs.push({ text: 'EAGLE LOOKOUT', x: -64, y: 8.6, z: -56, ry: Math.PI / 4, w: 4.4, h: 0.95, bg: '#5a392a', fg: '#fff4dc', both: true });
  box(-64, 6.5, -56, 0.2, 2.2, 0.2, '#5a392a', true, 0, 'wood');
  map.push({ x: -82, z: -75, w: 24, d: 22, c: '#91b973' });

  // ---------- 7. Natural Sculpted Alpine Mountain Range (Ridged Heightfield) ----------
  const hash2 = (ix, iz) => {
    const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  };
  const vnoise = (x, z) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = x - ix, fz = z - iz;
    const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
    const a = hash2(ix, iz), b = hash2(ix + 1, iz);
    const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
    return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
  };
  const fbm = (x, z) => {
    let sum = 0, amp = 0.5, freq = 1;
    for (let o = 0; o < 4; o++) {
      sum += vnoise(x * freq, z * freq) * amp;
      freq *= 2.04; amp *= 0.5;
    }
    return sum;
  };
  const ridged = (x, z) => {
    let sum = 0, amp = 0.52, freq = 1, weight = 1;
    for (let o = 0; o < 4; o++) {
      let n = 1 - Math.abs(vnoise(x * freq + o * 13.7, z * freq - o * 9.3) * 2 - 1);
      n = n * n * weight;
      weight = THREE.MathUtils.clamp(n * 1.8, 0.25, 1);
      sum += n * amp;
      freq *= 2.12; amp *= 0.48;
    }
    return sum;
  };
  const smoothstep = (e0, e1, x) => {
    const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function mountainHeight(x, z) {
    // Organic valley bowl: flat inside the village/lake, rising naturally on all sides
    const wobble = (fbm(x * 0.012, z * 0.012) - 0.5) * 24;
    const dist = Math.hypot((x - 10) / 1.08, z) + wobble;
    if (dist <= 104) return 0;
    const rise = smoothstep(104, 195, dist);
    const outerFade = 1 - smoothstep(258, 305, dist) * 0.35;
    // Extra dramatic alpine massif across the lake (east & north) for a postcard cabin view!
    const viewBoost = 1 + smoothstep(60, 180, x) * 0.38 + smoothstep(-60, -180, z) * 0.28;
    const rMain = ridged(x * 0.0115, z * 0.0115);
    const rDetail = ridged(x * 0.032, z * 0.032) * 0.22;
    const baseHills = fbm(x * 0.018, z * 0.018) * 24;
    const h = (baseHills + rMain * 78 + rDetail * 24) * rise * outerFade * viewBoost;
    return Math.max(0, h - 0.8);
  }

  // Build smooth-normal heightfield grid split by natural biome texture (grass / stone / snow)
  const M_HALF = 290, M_N = 84, M_STEP = (M_HALF * 2) / M_N;
  const gH = new Float32Array((M_N + 1) * (M_N + 1));
  const gN = new Float32Array((M_N + 1) * (M_N + 1) * 3);
  const idxAt = (ix, iz) => iz * (M_N + 1) + ix;

  for (let iz = 0; iz <= M_N; iz++) {
    const z = -M_HALF + iz * M_STEP;
    for (let ix = 0; ix <= M_N; ix++) {
      const x = -M_HALF + ix * M_STEP;
      gH[idxAt(ix, iz)] = mountainHeight(x, z);
    }
  }
  // Smooth terrain normals via central differences
  for (let iz = 0; iz <= M_N; iz++) {
    for (let ix = 0; ix <= M_N; ix++) {
      const hl = gH[idxAt(Math.max(0, ix - 1), iz)];
      const hr = gH[idxAt(Math.min(M_N, ix + 1), iz)];
      const hd = gH[idxAt(ix, Math.max(0, iz - 1))];
      const hu = gH[idxAt(ix, Math.min(M_N, iz + 1))];
      const nx = (hl - hr) / (2 * M_STEP);
      const nz = (hd - hu) / (2 * M_STEP);
      const ny = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const k = idxAt(ix, iz) * 3;
      gN[k] = nx * inv; gN[k + 1] = ny * inv; gN[k + 2] = nz * inv;
    }
  }

  const mBuckets = {
    grass: { p: [], n: [], c: [], uv: [], mat: 'grass' },
    stone: { p: [], n: [], c: [], uv: [], mat: 'stone' },
    snow:  { p: [], n: [], c: [], uv: [], mat: 'snow' },
  };
  const cGrassLow = new THREE.Color('#527c47');
  const cGrassHi  = new THREE.Color('#6a8552');
  const cRockDark = new THREE.Color('#5a606c');
  const cRockMid  = new THREE.Color('#7a7f8a');
  const cRockWarm = new THREE.Color('#8e8982');
  const cSnow     = new THREE.Color('#f4f8ff');
  const cSnowShad = new THREE.Color('#dce8f7');
  const cTmp      = new THREE.Color();

  function vertexColor(x, y, z, ny) {
    const nVal = fbm(x * 0.035, z * 0.035);
    const snowLine = 33 + (nVal - 0.5) * 14 + (1 - ny) * 24;
    if (y > snowLine) {
      const sT = smoothstep(snowLine, snowLine + 9, y);
      cTmp.copy(cRockMid).lerp(ny > 0.72 ? cSnow : cSnowShad, sT);
      return cTmp;
    }
    const rockLine = 11 + (nVal - 0.5) * 8 - (1 - ny) * 16;
    if (y > rockLine || ny < 0.72) {
      const rT = smoothstep(rockLine - 3, rockLine + 8, y);
      const rockCol = cTmp.copy(cRockDark).lerp(nVal > 0.55 ? cRockWarm : cRockMid, THREE.MathUtils.clamp(ny * 0.95 + nVal * 0.25, 0, 1));
      if (y < 18 && ny > 0.65) {
        const gCol = cGrassLow.clone().lerp(cGrassHi, nVal);
        rockCol.lerp(gCol, 1 - rT);
      }
      return rockCol;
    }
    return cTmp.copy(cGrassLow).lerp(cGrassHi, nVal);
  }

  function pushTri(a, b, c) {
    const avgY = (a.y + b.y + c.y) / 3;
    const avgNy = (a.ny + b.ny + c.ny) / 3;
    if (a.y <= 0.02 && b.y <= 0.02 && c.y <= 0.02) return;
    const mat = (avgY > 36 && avgNy > 0.56) || avgY > 52
      ? 'snow'
      : (avgY < 13 && avgNy > 0.72) ? 'grass' : 'stone';
    const bk = mBuckets[mat];
    const uvScale = mat === 'snow' ? 0.045 : mat === 'stone' ? 0.055 : 0.075;
    for (const v of [a, b, c]) {
      bk.p.push(v.x, v.y, v.z);
      bk.n.push(v.nx, v.ny, v.nz);
      const vc = vertexColor(v.x, v.y, v.z, v.ny);
      bk.c.push(vc.r, vc.g, vc.b);
      bk.uv.push(v.x * uvScale, (v.z + v.y * 0.7) * uvScale);
    }
  }

  const vAt = (ix, iz) => {
    const id = idxAt(ix, iz);
    return {
      x: -M_HALF + ix * M_STEP,
      y: gH[id],
      z: -M_HALF + iz * M_STEP,
      nx: gN[id * 3], ny: gN[id * 3 + 1], nz: gN[id * 3 + 2],
    };
  };

  for (let iz = 0; iz < M_N; iz++) {
    for (let ix = 0; ix < M_N; ix++) {
      const p00 = vAt(ix, iz);
      const p10 = vAt(ix + 1, iz);
      const p01 = vAt(ix, iz + 1);
      const p11 = vAt(ix + 1, iz + 1);
      if (p00.y <= 0.02 && p10.y <= 0.02 && p01.y <= 0.02 && p11.y <= 0.02) continue;
      // Counter-clockwise winding facing +Y
      pushTri(p00, p01, p10);
      pushTri(p10, p01, p11);
    }
  }

  const mountainMeshes = Object.values(mBuckets)
    .filter((bk) => bk.p.length > 0)
    .map((bk) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(bk.p, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(bk.n, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(bk.c, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
      g.computeBoundingSphere();
      return { geo: g, mat: bk.mat };
    });

  // Foothill pine trees climbing organically partway up the mountain slopes!
  for (let i = 0; i < 110; i++) {
    const ang = rnd() * Math.PI * 2;
    const rad = 112 + rnd() * 58;
    const px = 10 + Math.cos(ang) * rad * 1.06;
    const pz = Math.sin(ang) * rad;
    const py = mountainHeight(px, pz);
    if (py > 0.6 && py < 16) pine(px, pz, py - 0.35, 1.05 + rnd() * 0.85);
  }

  // ---------- 8. Dense Alpine Pine Forests & Wildflowers ----------
  const isClear = (x, z) => {
    if (x > 6 && x < 118 && Math.abs(z) < 69) return false;       // lake & beach
    if (x > -24 && x < 4 && Math.abs(z) < 12) return false;       // main cabin & front yard
    if (Math.abs(x + 22) < 6 && Math.abs(z) < 60) return false;   // main north-south trail
    if (Math.abs(z) < 6 && x > -24 && x < 34) return false;       // dock trail
    if (Math.hypot(x + 36, z + 18) < 11) return false;            // campfire plaza
    if (Math.hypot(x + 46, z + 34) < 11) return false;            // bakery
    if (Math.hypot(x + 50, z - 26) < 11) return false;            // woodcutter
    if (Math.hypot(x + 28, z - 42) < 10) return false;            // herbalist
    if (Math.hypot(x - 2, z - 42) < 10) return false;             // fisher hut
    if (x > -88 && x < -36 && z > -78 && z < -50) return false;   // lookout hill & ramp
    if (z > -54 && z < -42 && x > -56 && x < 18) return false;    // mountain stream
    return true;
  };

  for (let i = 0; i < 230; i++) {
    const x = -124 + rnd() * 248;
    const z = -124 + rnd() * 248;
    if (!isClear(x, z)) continue;
    pine(x, z, 0, 0.85 + rnd() * 0.75);
    if (rnd() < 0.22) flowers(x + (rnd() - 0.5) * 4, z + (rnd() - 0.5) * 4, 0, 3);
  }
  // Extra pines framing the lookout plateau
  pine(-79, -71, 6.5, 1.15);
  pine(-78, -56, 6.5, 1.0);
  pine(-70, -73, 6.5, 1.25);

  // ---------- 9. Interactive Villagers ----------
  const villagers = [
    {
      id: 'barnaby',
      name: 'Old Barnaby',
      role: 'Cabin Caretaker',
      x: -5.2, y: 0.46, z: 2.2, ry: Math.PI / 2,
      shirt: '#c45b48', pants: '#4d5266', hair: '#e8e4dc', skin: '#e6b18e',
      greeting: 'Welcome to Pinecrest Lake! Nothing beats the morning breeze off the water, eh?',
      options: [
        { label: 'Tell me about this cabin', reply: 'Built it thirty winters ago from fallen valley pines. Step out on the dock whenever you want the best mountain view!' },
        { label: 'Who lives in the village?', reply: 'There are seven of us here—Mina is fishing on the dock, Clara bakes pies up northwest, and Ranger Finn keeps watch at Eagle Lookout.' },
      ],
    },
    {
      id: 'mina',
      name: 'Mina',
      role: 'Lake Fisher',
      x: 26.8, y: 0.34, z: 1.3, ry: -Math.PI * 0.75,
      shirt: '#4a8ec2', pants: '#3b4a5e', hair: '#3b2b28', skin: '#dca07c',
      greeting: 'Shhh—look how still the lake is today! You can see the snowy peaks right on the water.',
      options: [
        { label: 'Caught anything today?', reply: 'Two shiny rainbow trout already! I always toss them back—they belong to this lake more than I do.' },
        { label: 'Can I take the boat out?', reply: 'Haha, she has a tiny leak by the oarlock! Better to enjoy the view from the dock for now.' },
      ],
    },
    {
      id: 'clara',
      name: 'Clara',
      role: 'Village Baker',
      x: -39.2, y: 0.05, z: -26.4, ry: Math.PI * 0.25,
      shirt: '#e88a96', pants: '#6b4f45', hair: '#7c452b', skin: '#f0bc98',
      greeting: 'Ooh, you smell that? Fresh wild-berry pie just came out of the stone oven!',
      options: [
        { label: 'What is your specialty?', reply: 'Pine-nut sourdough and mountain blueberry pie! Gideon always trades me firewood for a warm loaf.' },
        { label: 'Any cozy spots to visit?', reply: 'Take a stroll over the wooden bridge to the north—the trail climbs right up to Eagle Lookout!' },
      ],
    },
    {
      id: 'toby',
      name: 'Toby',
      role: 'Trail Scout',
      x: -33.2, y: 0.05, z: -16.8, ry: -Math.PI * 0.6,
      shirt: '#5fa35e', pants: '#6b5b47', hair: '#b86a35', skin: '#eeb892',
      greeting: 'Hey explorer! Pull up a log by the campfire—the embers stay warm all afternoon.',
      options: [
        { label: 'How do I reach Eagle Lookout?', reply: 'Head north past the bakery, cross the wooden bridge over the stream, and follow the dirt ramp up the rocky hill!' },
        { label: 'What do you love about here?', reply: 'No traffic, no rush—just tall pines, crackling fires, and good neighbors.' },
      ],
    },
    {
      id: 'gideon',
      name: 'Gideon',
      role: 'Woodcutter',
      x: -41.5, y: 0.05, z: 26.2, ry: Math.PI * 0.5,
      shirt: '#d98a3c', pants: '#44526b', hair: '#4a3525', skin: '#d89b76',
      greeting: 'Good day, traveler! Just splitting pine logs to keep every cabin chimney smoking warm.',
      options: [
        { label: 'Is woodcutting hard work?', reply: 'Keeps the shoulders strong! And when I need a break, Clara saves me a slice of berry pie.' },
        { label: 'Did you build the bridge?', reply: 'Sure did—with Barnaby’s help! Sturdy mountain cedar, holds up through every spring snowmelt.' },
      ],
    },
    {
      id: 'willow',
      name: 'Willow',
      role: 'Herbalist',
      x: -26.5, y: 0.05, z: 33.8, ry: Math.PI,
      shirt: '#9b7bc4', pants: '#4d6652', hair: '#2c2530', skin: '#e6b18f',
      greeting: 'Hello! The mountain wildflowers are blooming bright today, aren’t they?',
      options: [
        { label: 'What do you grow here?', reply: 'Chamomile for evening tea, wild lavender, and sweet mountain mint. Smells wonderful after rain!' },
        { label: 'Which spot is the most peaceful?', reply: 'Either the pine island out in the lake, or sitting on Barnaby’s cabin porch watching the clouds drift by.' },
      ],
    },
    {
      id: 'finn',
      name: 'Ranger Finn',
      role: 'Mountain Lookout',
      x: -60.5, y: 6.58, z: -62.2, ry: Math.PI * 0.5,
      shirt: '#3f7d58', pants: '#4a473e', hair: '#593d2b', skin: '#e0a682',
      greeting: 'You made it all the way up to Eagle Lookout! Take a deep breath—you can see the whole valley from here.',
      options: [
        { label: 'What a view!', reply: 'Right? From up here you can spot Lakeview Cabin, the wooden dock, the pine island, and every snowy peak.' },
        { label: 'Any hidden spots left?', reply: 'Have you chatted with everyone down in the village? Each neighbor has their own favorite story about Pinecrest Lake.' },
      ],
    },
  ];

  // ---------- pickable cozy village & cabin objects ----------
  const props = [
    { type: 'lantern', name: 'Camping Lantern', x: -3.0, y: 0, z: -2.2 },
    { type: 'log', name: 'Firewood Log', x: -13.5, y: 0, z: 5.5 },
    { type: 'log', name: 'Firewood Log', x: -40.0, y: 0, z: 22.8 },
    { type: 'bucket', name: 'Wooden Bucket', x: 24.0, y: 0.34, z: -1.2 },
    { type: 'bucket', name: 'Wooden Bucket', x: 8.5, y: 0, z: 40.5 },
    { type: 'basket', name: 'Berry Pie Basket', x: -39.8, y: 0, z: -28.0 },
    { type: 'lantern', name: 'Camping Lantern', x: -32.2, y: 0, z: -15.5 },
    { type: 'pumpkin', name: 'Garden Pumpkin', x: -24.5, y: 0, z: 34.5 },
    { type: 'pumpkin', name: 'Garden Pumpkin', x: -30.5, y: 0, z: 34.5 },
    { type: 'crate', name: 'Supply Crate', x: -5.5, y: 0, z: 4.5 },
    { type: 'lantern', name: 'Camping Lantern', x: -58.8, y: 6.58, z: -61.0 },
  ].map((pr, i) => ({ id: i, ...pr, vx: 0, vy: 0, vz: 0, rx: 0, ry: i * 0.9, rz: 0, held: false }));

  const meshes = [...[...chunks.values()].map((c) => ({ geo: toGeometry(c), mat: c.mat })), ...mountainMeshes];

  // Gentle lake-shoreline check: keeps player from walking into deep water (except on the dock!)
  const waterCheck = (x, z, y) => {
    const onDock = x >= 8 && x <= 32.5 && Math.abs(z) <= 2.4 && y >= 0.15;
    if (onDock) return false;
    return x > 14.5 && x < 110 && Math.abs(z) < 62.5 && y < 0.45;
  };

  return {
    id: 'mountain',
    name: 'Pinecrest Lake',
    mode: 'explore',
    spawn: { x: -3.5, y: 0.05, z: 0.5, yaw: Math.PI * 0.5 },
    bounds: { minX: -124, maxX: 124, minZ: -124, maxZ: 124 },
    waterCheck,
    sky: { top: '#3c78bf', horizon: '#dbeaf7', fog: '#d3e4f2', sunColor: '#fff0d6' },
    mapBounds: { ox: 140, oz: 140, w: 280, d: 280 },
    meshes,
    colliders,
    rails: [],
    map,
    signs,
    wheels: [],
    paths: [],
    vehicles: [],
    traffic: [],
    lines: [],
    lamps,
    villagers,
    campfires,
    props,
  };
}
