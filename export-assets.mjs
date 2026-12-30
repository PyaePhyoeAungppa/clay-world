// Generates standalone glTF 2.0 binary (.glb) asset files in ./assets/
// You can open any .glb in Blender, edit or replace it with your own .glb,
// and reload the game (via `npm start`) to see your custom model immediately.
import * as THREE from 'three';
import fs from 'fs';
import path from 'path';

// ---------- minimal zero-DOM glTF 2.0 (.glb) binary writer ----------
function packGLB(rootNodes, { roughness = 0.65, metalness = 0.1 } = {}) {
  const nodes = [];
  const meshes = [];
  const accessors = [];
  const bufferViews = [];
  const binChunks = [];
  let byteOffset = 0;

  function addBuffer(typedArray, target) {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const padded = pad ? Buffer.concat([raw, Buffer.alloc(pad)]) : raw;
    const viewIndex = bufferViews.length;
    const bv = { buffer: 0, byteOffset, byteLength: raw.length };
    if (target) bv.target = target;
    bufferViews.push(bv);
    binChunks.push(padded);
    byteOffset += padded.length;
    return viewIndex;
  }

  function addAccessor(typedArray, type, componentType, target) {
    const bufferView = addBuffer(typedArray, target);
    const comps = type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1;
    const count = typedArray.length / comps;
    const acc = { bufferView, componentType, count, type };
    if (type === 'VEC3') {
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < typedArray.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = typedArray[i + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
      }
      acc.min = min; acc.max = max;
    }
    const idx = accessors.length;
    accessors.push(acc);
    return idx;
  }

  function addGeometry(geo) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = new Float32Array(g.attributes.position.array);
    const norm = new Float32Array(g.attributes.normal.array);
    const attrs = {
      POSITION: addAccessor(pos, 'VEC3', 5126, 34962),
      NORMAL: addAccessor(norm, 'VEC3', 5126, 34962),
    };
    if (g.attributes.uv) {
      attrs.TEXCOORD_0 = addAccessor(new Float32Array(g.attributes.uv.array), 'VEC2', 5126, 34962);
    }
    if (g.attributes.color) {
      attrs.COLOR_0 = addAccessor(new Float32Array(g.attributes.color.array), 'VEC3', 5126, 34962);
    }
    const meshIdx = meshes.length;
    meshes.push({ primitives: [{ attributes: attrs, material: 0 }] });
    return meshIdx;
  }

  function visit(spec) {
    const idx = nodes.length;
    const node = { name: spec.name };
    if (spec.position && (spec.position[0] || spec.position[1] || spec.position[2])) node.translation = spec.position;
    if (spec.rotation && (spec.rotation[0] || spec.rotation[1] || spec.rotation[2])) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...spec.rotation));
      node.rotation = [q.x, q.y, q.z, q.w];
    }
    if (spec.scale && (spec.scale[0] !== 1 || spec.scale[1] !== 1 || spec.scale[2] !== 1)) node.scale = spec.scale;
    if (spec.geo) node.mesh = addGeometry(spec.geo);
    nodes.push(node);
    if (spec.children?.length) {
      node.children = spec.children.map(visit);
    }
    return idx;
  }

  const rootIndices = rootNodes.map(visit);
  const binBuf = Buffer.concat(binChunks);

  const gltf = {
    asset: { version: '2.0', generator: 'Clay Skate Asset Exporter' },
    scene: 0,
    scenes: [{ name: 'Scene', nodes: rootIndices }],
    nodes,
    meshes,
    materials: [{
      name: 'ClayMaterial',
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        metallicFactor: metalness,
        roughnessFactor: roughness,
      },
    }],
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 4, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.write('JSON', 4, 4, 'ascii');

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binBuf.length, 0);
  binHdr.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  return Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]);
}

// ---------- geometry builder helpers ----------
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler();
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const col = new THREE.Color();
const BOX = new THREE.BoxGeometry(1, 1, 1);
const SPHERE = new THREE.SphereGeometry(0.5, 20, 16);
const WHEEL = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
const CYL16 = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);

function mergeParts(parts) {
  const pos = [], colArr = [];
  for (const { geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, color } of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    M.compose(V(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), V(sx, sy, sz));
    g.applyMatrix4(M);
    col.set(color);
    const p = g.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) {
      pos.push(p[i], p[i + 1], p[i + 2]);
      colArr.push(col.r, col.g, col.b);
    }
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  const pArr = new Float32Array(pos);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pArr, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colArr, 3));
  // triplanar UVs
  const uv = new Float32Array((pArr.length / 3) * 2);
  const s = 0.35;
  for (let i = 0, u = 0; i < pArr.length; i += 9, u += 6) {
    const ax = pArr[i], ay = pArr[i + 1], az = pArr[i + 2];
    const bx = pArr[i + 3], by = pArr[i + 4], bz = pArr[i + 5];
    const cx = pArr[i + 6], cy = pArr[i + 7], cz = pArr[i + 8];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = Math.abs(e1y * e2z - e1z * e2y);
    const ny = Math.abs(e1z * e2x - e1x * e2z);
    const nz = Math.abs(e1x * e2y - e1y * e2x);
    if (ny >= nx && ny >= nz) {
      uv[u] = ax * s; uv[u + 1] = az * s; uv[u + 2] = bx * s; uv[u + 3] = bz * s; uv[u + 4] = cx * s; uv[u + 5] = cz * s;
    } else if (nx >= nz) {
      uv[u] = az * s; uv[u + 1] = ay * s; uv[u + 2] = bz * s; uv[u + 3] = by * s; uv[u + 4] = cz * s; uv[u + 5] = cy * s;
    } else {
      uv[u] = ax * s; uv[u + 1] = ay * s; uv[u + 2] = bx * s; uv[u + 3] = by * s; uv[u + 4] = cx * s; uv[u + 5] = cy * s;
    }
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

const part = (p, s, color, r = [0, 0, 0], round = false) => ({
  geo: round ? SPHERE : BOX, x: p[0], y: p[1], z: p[2], sx: s[0], sy: s[1], sz: s[2], rx: r[0], ry: r[1], rz: r[2], color,
});

// ---------- 1. Vehicles ----------
const SIZE = { sedan: [1.8, 4], taxi: [1.8, 4], van: [1.9, 4.4], bus: [2.3, 8], tuktuk: [1.4, 2.6], police: [1.85, 4.2] };
function buildVehicleGeo(type, paint) {
  const [w, l] = SIZE[type], parts = [];
  const b = (x, y, z, bw, bh, bl, color) => parts.push({ geo: BOX, x, y: y + bh / 2, z, sx: bw, sy: bh, sz: bl, color });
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
    const tall = type === 'bus' ? 2.1 : type === 'van' ? 1.25 : 0.62;
    b(0, 0.35, 0, w, type === 'bus' ? 0.75 : 0.62, l, bodyColor);
    if (isCop) b(0, 0.37, -0.1, w + 0.03, 0.56, l * 0.44, '#f4f6fa');
    const cl = type === 'bus' ? l - 0.2 : type === 'van' ? l * 0.72 : l * 0.5;
    const cz = type === 'bus' ? 0 : type === 'van' ? -l * 0.12 : -l * 0.06;
    const base = type === 'bus' ? 1.1 : 0.97, gh = type === 'bus' ? 1.05 : tall * 0.82;
    b(0, base, cz, w - 0.16, gh, cl, glass);
    b(0, base + gh, cz, w - 0.08, type === 'bus' ? 0.4 : 0.14, cl + 0.08, roofColor);
    for (let z = -cl / 2; z <= cl / 2 + 0.01; z += cl / Math.round(cl / 1.3)) b(0, base, cz + z, w - 0.1, gh, 0.1, roofColor);
    for (const x of [-w * 0.32, w * 0.32]) { b(x, 0.68, l / 2, 0.38, 0.18, 0.08, '#fff3b0'); b(x, 0.68, -l / 2, 0.38, 0.18, 0.08, '#c4283a'); }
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
  const wheelAt = type === 'tuktuk'
    ? [[-0.65, -0.8], [0.65, -0.8], [0, 1.05]]
    : [-1, 1].flatMap((a) => [-1, 1].map((d) => [a * (w / 2 - 0.08), d * (l / 2 - (type === 'bus' ? 1.4 : 0.85))]));
  for (const [lx, lz] of wheelAt) {
    parts.push({ geo: WHEEL, x: lx, y: 0.36, z: lz, rz: Math.PI / 2, sx: 0.72, sy: 0.3, sz: 0.72, color: '#2f2b33' });
    parts.push({ geo: WHEEL, x: lx, y: 0.36, z: lz, rz: Math.PI / 2, sx: 0.36, sy: 0.34, sz: 0.36, color: '#d9d5de' });
  }
  return mergeParts(parts);
}

function buildTrainCarGeo() {
  const parts = [];
  const b = (x, y, z, bw, bh, bl, color) => parts.push({ geo: BOX, x, y: y + bh / 2, z, sx: bw, sy: bh, sz: bl, color });
  b(0, 0.25, 0, 2.3, 2.6, 11, '#f4f1f6');
  b(0, 1.2, 0, 2.36, 1.05, 10, '#4a6890');
  b(0, 0.8, 0, 2.38, 0.3, 11.05, '#3f9a78');
  b(0, 2.85, 0, 2, 0.25, 10.4, '#c9c4d0');
  for (const z of [-4, 0, 4]) b(0, 0.45, z, 2.4, 2, 0.9, '#b8d4e8');
  for (const z of [-3.8, 3.8]) b(0, 0, z, 1.8, 0.25, 2, '#4a4752');
  return mergeParts(parts);
}

// ---------- 2. Characters & Props ----------
function buildPlayerTree() {
  const skin = '#efb58f', shirt = '#f6f0e4', pants = '#2f56a8', hair = '#5b3a2a';
  const makeLeg = (s) => ({
    name: s < 0 ? 'legL' : 'legR',
    position: [s * 0.14, 0.72, 0],
    geo: mergeParts([part([0, -0.17, 0], [0.24, 0.38, 0.27], pants)]),
    children: [{
      name: s < 0 ? 'shinL' : 'shinR',
      position: [0, -0.34, 0],
      geo: mergeParts([
        part([0, -0.15, 0], [0.26, 0.34, 0.29], pants),
        part([0, -0.32, 0.06], [0.23, 0.12, 0.4], '#3a3438'),
        part([0, -0.37, 0.06], [0.25, 0.05, 0.42], '#f4efe6'),
      ]),
    }],
  });
  const makeArm = (s) => ({
    name: s < 0 ? 'armL' : 'armR',
    position: [s * 0.34, 1.26, 0],
    geo: mergeParts([part([s * 0.02, -0.1, 0], [0.17, 0.24, 0.19], shirt)]),
    children: [{
      name: s < 0 ? 'foreL' : 'foreR',
      position: [s * 0.03, -0.22, 0],
      geo: mergeParts([
        part([0, -0.14, 0], [0.11, 0.32, 0.12], skin),
        part([0, -0.33, 0], [0.15, 0.15, 0.15], skin, [0, 0, 0], true),
      ]),
    }],
  });
  return [{
    name: 'body',
    children: [
      makeLeg(-1),
      makeLeg(1),
      {
        name: 'torso',
        geo: mergeParts([
          part([0, 1.03, 0], [0.54, 0.58, 0.36], shirt),
          part([0, 1.37, 0], [0.16, 0.1, 0.16], skin),
        ]),
        children: [
          makeArm(-1),
          makeArm(1),
          {
            name: 'pack',
            position: [0, 1.04, -0.24],
            geo: mergeParts([
              part([0, 0, 0], [0.4, 0.44, 0.18], '#e8505f'),
              part([0, -0.06, -0.09], [0.3, 0.22, 0.06], '#ffc928'),
            ]),
          },
          {
            name: 'head',
            position: [0, 1.42, 0],
            geo: mergeParts([
              part([0, 0.24, 0], [0.56, 0.54, 0.52], skin, [0, 0, 0], true),
              part([-0.27, 0.23, 0], [0.1, 0.14, 0.1], skin, [0, 0, 0], true),
              part([0.27, 0.23, 0], [0.1, 0.14, 0.1], skin, [0, 0, 0], true),
              part([0, 0.37, -0.05], [0.66, 0.42, 0.64], hair, [0, 0, 0], true),
              part([0, 0.24, -0.13], [0.6, 0.45, 0.42], hair, [0, 0, 0], true),
              part([0.12, 0.52, 0.12], [0.26, 0.2, 0.3], hair, [0.4, 0.5, 0.3]),
              part([-0.16, 0.5, -0.05], [0.24, 0.2, 0.26], hair, [0.2, 0.2, -0.4]),
              part([-0.17, 0.17, 0.23], [0.1, 0.06, 0.04], '#f08f86', [0, 0, 0], true),
              part([0.17, 0.17, 0.23], [0.1, 0.06, 0.04], '#f08f86', [0, 0, 0], true),
            ]),
            children: [
              { name: 'eyeL', position: [-0.1, 0.25, 0.245], geo: mergeParts([part([0, 0, 0], [0.095, 0.105, 0.03], '#fffaf2'), part([0.008, -0.005, 0.015], [0.055, 0.065, 0.025], '#2b2024')]) },
              { name: 'eyeR', position: [0.1, 0.25, 0.245], geo: mergeParts([part([0, 0, 0], [0.095, 0.105, 0.03], '#fffaf2'), part([-0.008, -0.005, 0.015], [0.055, 0.065, 0.025], '#2b2024')]) },
              { name: 'browL', position: [-0.1, 0.335, 0.255], geo: mergeParts([part([0, 0, 0], [0.11, 0.032, 0.03], hair)]) },
              { name: 'browR', position: [0.1, 0.335, 0.255], geo: mergeParts([part([0, 0, 0], [0.11, 0.032, 0.03], hair)]) },
              { name: 'mouth', position: [0, 0.13, 0.252], geo: mergeParts([part([0, 0, 0], [0.13, 0.035, 0.025], '#7a3438')]) },
              { name: 'mouthO', position: [0, 0.125, 0.252], scale: [0.01, 0.01, 0.01], geo: mergeParts([part([0, 0, 0], [0.12, 0.11, 0.04], '#5c2428', [0, 0, 0], true)]) },
            ],
          },
        ],
      },
    ],
  }];
}

function buildPedestrianGeo() {
  return mergeParts([
    part([-0.13, 0.35, 0], [0.2, 0.7, 0.22], '#4c5578'),
    part([0.13, 0.35, 0], [0.2, 0.7, 0.22], '#4c5578'),
    part([0, 1.02, 0], [0.52, 0.66, 0.34], '#e8606a'),
    part([0, 1.6, 0], [0.46, 0.48, 0.46], '#d99a78', [0, 0, 0], true),
    part([0, 1.76, -0.04], [0.52, 0.3, 0.52], '#4a332c', [0, 0, 0], true),
  ]);
}

function buildSkateboardGeo() {
  const parts = [
    part([0, 0.13, 0], [0.36, 0.05, 0.98], '#2f2b33'),
    part([0, 0.1, 0], [0.36, 0.03, 0.98], '#e0a860'),
    part([0, 0.155, 0.56], [0.34, 0.05, 0.2], '#2f2b33', [-0.3, 0, 0]),
    part([0, 0.155, -0.56], [0.34, 0.05, 0.2], '#2f2b33', [0.3, 0, 0]),
  ];
  for (const x of [-0.17, 0.17]) for (const z of [-0.34, 0.34]) {
    parts.push({ geo: CYL16, x, y: 0.055, z, rz: Math.PI / 2, sx: 0.116, sy: 0.08, sz: 0.116, color: '#f4dfae' });
  }
  return mergeParts(parts);
}

function buildGoldenWheelGeo() {
  const torus = new THREE.TorusGeometry(0.36, 0.15, 16, 32);
  return mergeParts([{ geo: torus, color: '#ffc928' }]);
}

// ---------- write all .glb files ----------
function writeGLB(relPath, nodes, matOpts) {
  const out = path.resolve(relPath);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const buf = packGLB(nodes, matOpts);
  fs.writeFileSync(out, buf);
  console.log(`  wrote ${relPath} (${(buf.length / 1024).toFixed(1)} KB)`);
}

console.log('Exporting Clay Skate GLB assets...');
writeGLB('assets/vehicles/sedan.glb', [{ name: 'Sedan', geo: buildVehicleGeo('sedan', '#e8505f') }], { roughness: 0.38, metalness: 0.18 });
writeGLB('assets/vehicles/taxi.glb', [{ name: 'Taxi', geo: buildVehicleGeo('taxi', '#f5b72c') }], { roughness: 0.38, metalness: 0.18 });
writeGLB('assets/vehicles/van.glb', [{ name: 'Van', geo: buildVehicleGeo('van', '#4f9fd6') }], { roughness: 0.42, metalness: 0.14 });
writeGLB('assets/vehicles/bus.glb', [{ name: 'Bus', geo: buildVehicleGeo('bus', '#e8804a') }], { roughness: 0.42, metalness: 0.14 });
writeGLB('assets/vehicles/tuktuk.glb', [{ name: 'TukTuk', geo: buildVehicleGeo('tuktuk', '#69b58a') }], { roughness: 0.45, metalness: 0.12 });
writeGLB('assets/vehicles/police.glb', [{ name: 'PoliceCruiser', geo: buildVehicleGeo('police', '#242736') }], { roughness: 0.35, metalness: 0.2 });
writeGLB('assets/vehicles/train_car.glb', [{ name: 'TrainCar', geo: buildTrainCarGeo() }], { roughness: 0.38, metalness: 0.2 });

writeGLB('assets/characters/player.glb', buildPlayerTree(), { roughness: 0.82, metalness: 0.0 });
writeGLB('assets/characters/pedestrian.glb', [{ name: 'Pedestrian', geo: buildPedestrianGeo() }], { roughness: 0.85, metalness: 0.0 });

writeGLB('assets/props/skateboard.glb', [{ name: 'Skateboard', geo: buildSkateboardGeo() }], { roughness: 0.72, metalness: 0.05 });
writeGLB('assets/props/golden_wheel.glb', [{ name: 'GoldenWheel', geo: buildGoldenWheelGeo() }], { roughness: 0.25, metalness: 0.55 });
console.log('Done! Replace any .glb file in ./assets/ and reload the game.');
