// Skate physics on top of a Rapier collision world.
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

const G = 18;
const UP = new THREE.Vector3(0, 1, 0);

export async function createPhysics(colliders) {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -G, z: 0 });
  for (const c of colliders) {
    let d;
    if (c.t === 'box') {
      d = RAPIER.ColliderDesc.cuboid(c.hx, c.hy, c.hz).setTranslation(c.x, c.y, c.z)
        .setRotation({ x: 0, y: Math.sin(c.ry / 2), z: 0, w: Math.cos(c.ry / 2) });
    } else if (c.t === 'trimesh') {
      d = RAPIER.ColliderDesc.trimesh(c.verts, c.indices);
    } else d = RAPIER.ColliderDesc.convexHull(c.pts);
    if (d) world.createCollider(d);
  }
  world.step();
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  return {
    cast(o, d, len) {
      ray.origin.x = o.x; ray.origin.y = o.y; ray.origin.z = o.z;
      ray.dir.x = d.x; ray.dir.y = d.y; ray.dir.z = d.z;
      const h = world.castRayAndGetNormal(ray, len, false);
      return h ? { dist: h.timeOfImpact, n: h.normal } : null;
    },
  };
}

export function createPlayer(spawn = null, startOnBoard = true) {
  return {
    pos: new THREE.Vector3(spawn?.x ?? 120, spawn?.y ?? 0.05, spawn?.z ?? 72),
    vel: new THREE.Vector3(),
    yaw: spawn?.yaw ?? Math.PI,
    s: 0,
    n: new THREE.Vector3(0, 1, 0), grounded: true, board: startOnBoard, rail: null, railT: 0, railDir: 1,
    trick: null, trickT: 0, spin: 0, bail: 0, vert: false, air: 0, grindLen: 0, cool: 0, walk: 0,
    car: null, jetpack: false, jetThrust: 0, coyote: 0, jumpBuf: 0,
  };
}

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), fwd = new THREE.Vector3();
export const TRICKS = { kickflip: ['Kickflip', 300], heelflip: ['Heelflip', 300], shove: ['Shove-it', 250] };

function bail(p, ev) {
  p.bail = 1.1; p.s = 0; p.vel.set(0, Math.min(p.vel.y, 0), 0); p.trick = null; p.rail = null; p.vert = false;
  ev.push({ type: 'bail' });
}

// input: {x: steer -1..1, y: push/brake -1..1, run, jump, trick}
export function step(p, input, dt, phys, rails, ev, opts = null) {
  p.cool -= dt;
  p.coyote = p.grounded ? 0.12 : Math.max(0, (p.coyote || 0) - dt);
  if (input.jump) p.jumpBuf = 0.12;
  else p.jumpBuf = Math.max(0, (p.jumpBuf || 0) - dt);
  if (p.bail > 0) { p.bail -= dt; input = { x: 0, y: 0 }; }
  if (p.trick) {
    p.trickT += dt / 0.42;
    if (p.trickT >= 1) { ev.push({ type: 'trick', name: TRICKS[p.trick][0], pts: TRICKS[p.trick][1], key: p.trick }); p.trick = null; }
  }

  if (p.jetpack) {
    p.rail = null; p.trick = null; p.vert = false; p.bail = 0; p.n.copy(UP);
    const boost = !!input.run;
    p.yaw -= input.x * 2.4 * dt;
    fwd.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    const maxSpd = boost ? 38 : 23;
    const targetSpd = input.y > 0.1 ? input.y * maxSpd : input.y < -0.1 ? input.y * 13 : 0;
    const accel = Math.abs(targetSpd) > Math.abs(p.s) ? (boost ? 28 : 19) : 10;
    p.s += (targetSpd - p.s) * Math.min(1, accel * dt * 0.28);
    if (Math.abs(p.s) < 0.08 && !input.y) p.s = 0;
    p.vel.x = fwd.x * p.s;
    p.vel.z = fwd.z * p.s;

    const targetVy = input.flyUp ? (boost ? 17 : 11.5) : input.flyDown ? -11.5 : 0;
    p.vel.y += (targetVy - p.vel.y) * Math.min(1, 5.5 * dt);
    p.jetThrust = input.flyUp ? (boost ? 1.5 : 1.0) : (Math.abs(p.s) > 2 ? (boost ? 1.25 : 0.72) : 0.35);

    // Horizontal wall collisions so you slide smoothly around skyscrapers
    const hs = Math.hypot(p.vel.x, p.vel.z);
    if (hs > 0.05) {
      tmp.set(p.vel.x / hs, 0, p.vel.z / hs);
      for (const h of [0.55, 1.35]) {
        tmp2.copy(p.pos); tmp2.y += h;
        const hit = phys.cast(tmp2, tmp, hs * dt + 0.5);
        if (hit && Math.abs(hit.n.y) < 0.25) {
          const into = p.vel.x * hit.n.x + p.vel.z * hit.n.z;
          if (into < 0) { p.vel.x -= hit.n.x * into; p.vel.z -= hit.n.z * into; }
          p.pos.x += hit.n.x * Math.max(0, 0.5 - hit.dist);
          p.pos.z += hit.n.z * Math.max(0, 0.5 - hit.dist);
        }
      }
    }

    const prevY = p.pos.y;
    p.pos.addScaledVector(p.vel, dt);
    const b = opts?.bounds;
    p.pos.x = THREE.MathUtils.clamp(p.pos.x, b ? b.minX : -245, b ? b.maxX : 235);
    p.pos.z = THREE.MathUtils.clamp(p.pos.z, b ? b.minZ : -300, b ? b.maxZ : 240);
    p.pos.y = THREE.MathUtils.clamp(p.pos.y, 0.05, 130);

    // Rooftop & ground contact check (no bails while wearing jetpack!)
    tmp2.set(p.pos.x, Math.max(p.pos.y, prevY) + 0.8, p.pos.z);
    const hit = phys.cast(tmp2, { x: 0, y: -1, z: 0 }, 40);
    const gy = hit ? tmp2.y - hit.dist : 0;
    if (p.pos.y <= gy + 0.04 && p.vel.y <= 0.1) {
      p.pos.y = gy;
      p.vel.y = 0;
      p.grounded = true;
    } else {
      p.grounded = false;
    }
    return;
  }

  if (p.rail) {
    const { a, b } = p.rail;
    const len = a.distanceTo(b);
    tmp.copy(b).sub(a).divideScalar(len);
    p.s -= tmp.y * p.railDir * G * 0.6 * dt;
    p.s = Math.max(2.5, p.s - 0.35 * dt);
    p.railT += (p.s * p.railDir * dt) / len;
    p.grindLen += p.s * dt;
    ev.push({ type: 'grinding', pts: p.s * dt * 45, len: p.s * dt });
    p.pos.lerpVectors(a, b, THREE.MathUtils.clamp(p.railT, 0, 1));
    p.vel.copy(tmp).multiplyScalar(p.s * p.railDir);
    p.yaw = Math.atan2(p.vel.x, p.vel.z);
    const jump = input.jump;
    if (jump || p.railT < 0 || p.railT > 1) {
      p.rail = null; p.cool = 0.25; p.grounded = false; p.n.copy(UP);
      p.vel.y = jump ? 6 : Math.max(p.vel.y, 1.5);
      if (jump) ev.push({ type: 'pop' });
    }
    return;
  }

  fwd.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
  if (p.grounded) {
    if (p.board) {
      p.yaw -= input.x * (2.7 - Math.min(Math.abs(p.s), 14) * 0.07) * dt;
      fwd.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    }
    // direction along the surface
    const t = tmp.copy(fwd).addScaledVector(p.n, -fwd.dot(p.n)).normalize();
    if (p.board) {
      if (input.y > 0.15) {
        if (p.s < 0) p.s += input.y * 16 * dt;
        else if (p.s < 13) p.s += input.y * (p.n.y < 0.95 ? 6 : 9) * dt;
      } else if (input.y < -0.15) {
        if (p.s > 0.3) p.s += input.y * 14 * dt;
        else if (p.s > -4) p.s += input.y * 5 * dt;
      }
      p.s -= t.y * G * dt;                    // gravity along the slope
      p.s *= Math.exp(-0.16 * dt);            // rolling friction
      if (Math.abs(p.s) < 0.15 && !input.y && p.n.y > 0.98) p.s = 0;
      p.s = THREE.MathUtils.clamp(p.s, -18, 18);
    } else {
      p.yaw -= input.x * 3.2 * dt;
      const want = input.y * (input.run ? 7.5 : input.y > 0 ? 3.6 : 2);
      p.s += (want - p.s) * Math.min(1, 10 * dt);
      p.walk += Math.abs(p.s) * dt * 1.8;
    }
    p.vel.copy(t).multiplyScalar(p.s);
    if (p.jumpBuf > 0) {
      p.jumpBuf = 0; p.coyote = 0;
      p.grounded = false; p.n.copy(UP);
      p.vel.y = Math.max(p.vel.y, 0) + (p.board ? 6.6 : 6);
      p.air = 0; p.spin = 0;
      ev.push({ type: p.board ? 'ollie' : 'pop' });
    }
  } else {
    if (p.coyote > 0 && p.jumpBuf > 0 && p.bail <= 0) {
      p.jumpBuf = 0; p.coyote = 0;
      p.vel.y = Math.max(p.vel.y, 0) + (p.board ? 6.6 : 6);
      p.air = 0; p.spin = 0;
      ev.push({ type: p.board ? 'ollie' : 'pop' });
    }
    p.air += dt;
    p.vel.y -= G * dt;
    if (p.vert) p.yaw += p.spin * dt;
    else {
      p.yaw -= input.x * 3.6 * dt;
      p.spin += Math.abs(input.x) * 3.6 * dt;
    }
  }
  if (input.trick && p.board && !p.trick && p.bail <= 0 && !p.grounded) { p.trick = input.trick; p.trickT = 0; }

  // walls
  const hs = Math.hypot(p.vel.x, p.vel.z);
  if (hs > 0.01) {
    tmp.set(p.vel.x / hs, 0, p.vel.z / hs);
    for (const h of [0.5, 1.15]) {
      tmp2.copy(p.pos); tmp2.y += h;
      const hit = phys.cast(tmp2, tmp, hs * dt + 0.34);
      if (hit && Math.abs(hit.n.y) < 0.1) {
        const into = p.vel.x * hit.n.x + p.vel.z * hit.n.z;
        if (into < 0) {
          if (-into > 10.5 && p.board && p.bail <= 0) { bail(p, ev); return; }
          p.vel.x -= hit.n.x * into; p.vel.z -= hit.n.z * into;
          if (p.grounded) {
            p.s = Math.sign(p.s) * Math.hypot(p.vel.x, p.vel.z) * 0.98;
            if (Math.abs(p.s) > 0.5) p.yaw = Math.atan2(p.vel.x * Math.sign(p.s), p.vel.z * Math.sign(p.s));
          }
        }
        p.pos.x += hit.n.x * Math.max(0, 0.34 - hit.dist); p.pos.z += hit.n.z * Math.max(0, 0.34 - hit.dist);
      }
    }
  }

  const prevX = p.pos.x, prevY = p.pos.y, prevZ = p.pos.z;
  p.pos.addScaledVector(p.vel, dt);
  const b = opts?.bounds;
  p.pos.x = THREE.MathUtils.clamp(p.pos.x, b ? b.minX : -245, b ? b.maxX : 210);
  p.pos.z = THREE.MathUtils.clamp(p.pos.z, b ? b.minZ : -300, b ? b.maxZ : 240);
  if (opts?.waterCheck) {
    if (opts.waterCheck(p.pos.x, p.pos.z, p.pos.y)) {
      p.pos.x = prevX; p.pos.z = prevZ; p.s = 0; p.vel.x = 0; p.vel.z = 0;
      ev.push({ type: 'chilly' });
    }
  } else {
    const shoreX = opts?.coastX ? opts.coastX(p.pos.z) + 2 : 165;
    const onPier = p.pos.z > 97 && p.pos.z < 103 && p.pos.x < shoreX + 55;
    const onIsland = Math.hypot(p.pos.x - 275, p.pos.z + 15) < 26 || Math.hypot(p.pos.x - 255, p.pos.z + 155) < 22;
    if (p.pos.x > shoreX && !onPier && !onIsland && p.pos.y < 0.35) { // splash
      p.pos.x = shoreX - 4; bail(p, ev); p.yaw = -Math.PI / 2;
    }
  }

  tmp2.set(p.pos.x, Math.max(p.pos.y, prevY) + 0.6, p.pos.z);
  const hit = phys.cast(tmp2, { x: 0, y: -1, z: 0 }, 40);
  const gy = hit ? tmp2.y - hit.dist : 0;

  if (p.grounded) {
    const launchVert = p.board && p.n.y < 0.55 && p.vel.y > 0.5 && (!hit || hit.n.y > 0.9 || gy < p.pos.y - 0.3);
    if (launchVert) {
      // fly straight up off the lip and come back into the ramp
      const out = tmp.set(p.n.x, 0, p.n.z).normalize();
      const up = Math.abs(p.s) * 0.95 + 1.5;
      p.pos.y = prevY; p.pos.x += out.x * 0.12; p.pos.z += out.z * 0.12;
      p.vel.set(out.x * 0.35, up, out.z * 0.35);
      p.grounded = false; p.vert = true; p.air = 0; p.n.copy(UP);
      const target = Math.atan2(out.x, out.z);
      const diff = Math.atan2(Math.sin(target - p.yaw), Math.cos(target - p.yaw));
      p.spin = diff / Math.max(0.35, (2 * up) / G);
    } else if (hit && gy > p.pos.y - 0.42 && gy < p.pos.y + 0.5) {
      p.pos.y = gy; p.n.copy(hit.n);
    } else {
      p.grounded = false; p.air = 0; p.spin = 0; p.n.copy(UP);
    }
  } else if (hit && p.vel.y <= 0.01 + Math.max(0, -p.vel.y) && p.pos.y <= gy + 0.02 && prevY >= gy - 0.55) {
    // landing
    const vx = p.vel.x, vz = p.vel.z, vy = p.vel.y;
    p.pos.y = gy; p.grounded = true; p.n.copy(hit.n);
    fwd.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    const t = tmp.copy(fwd).addScaledVector(p.n, -fwd.dot(p.n)).normalize();
    const along = vx * t.x + vy * t.y + vz * t.z;
    const sp = Math.hypot(vx, vz);
    if (p.vert) p.s = Math.max(Math.abs(along), 2);
    else p.s = p.board ? Math.sign(along || 1) * Math.max(Math.abs(along), sp * 0.85) : sp * Math.sign(along || 1);
    const airTime = p.air;
    p.vert = false;
    if (p.trick && p.trickT < 0.8) { bail(p, ev); return; }
    if (p.trick) { ev.push({ type: 'trick', name: TRICKS[p.trick][0], pts: TRICKS[p.trick][1], key: p.trick }); p.trick = null; }
    if (p.board && p.spin > 2.6 && airTime < 2.5) ev.push({ type: 'trick', name: p.spin > 5.4 ? '360 spin' : '180 spin', pts: p.spin > 5.4 ? 500 : 200, key: 'spin' });
    if (p.board && airTime > 0.95) ev.push({ type: 'trick', name: 'Big air', pts: Math.round(airTime * 250), key: 'air' });
    p.spin = 0;
    ev.push({ type: 'land' });
    return;
  }
  if (p.pos.y < -2) p.pos.y = 0.1;

  // catch a rail while coming down
  if (p.board && !p.grounded && !p.vert && p.cool <= 0 && p.vel.y <= 1 && p.bail <= 0) {
    for (const r of rails) {
      tmp.copy(r.b).sub(r.a);
      const L2 = tmp.lengthSq();
      const t = tmp2.copy(p.pos).sub(r.a).dot(tmp) / L2;
      if (t < 0.01 || t > 0.99) continue;
      tmp2.copy(r.a).addScaledVector(tmp, t);
      const dy = p.pos.y - tmp2.y;
      if (dy > 0.45 || dy < -0.3 || Math.hypot(p.pos.x - tmp2.x, p.pos.z - tmp2.z) > 0.7) continue;
      const along = (p.vel.x * tmp.x + p.vel.z * tmp.z) / Math.sqrt(L2);
      if (Math.abs(along) < 1.5) continue;
      p.rail = r; p.railT = t; p.railDir = Math.sign(along); p.s = Math.max(4, Math.abs(along)); p.grindLen = 0;
      if (p.trick) { if (p.trickT < 0.6) { bail(p, ev); return; } ev.push({ type: 'trick', name: TRICKS[p.trick][0], pts: TRICKS[p.trick][1], key: p.trick }); p.trick = null; }
      ev.push({ type: 'trick', name: 'Grind', pts: 150, key: 'grind' });
      break;
    }
  }
}

// Arcade GTA-style driving physics with handbrake drifting and ramp jumps.
// input: { x: steer -1..1, y: throttle/brake -1..1, drift: bool, boost: bool }
export function stepCar(c, input, dt, phys, ev, coastX = null) {
  const sin = Math.sin(c.ry), cos = Math.cos(c.ry);
  // decompose horizontal velocity into forward (+z local) and right (+x local)
  let vf = c.vx * sin + c.vz * cos;
  let vr = c.vx * cos - c.vz * sin;

  const maxS = c.maxSpeed * (input.boost ? 1.24 : 1);
  const acc = c.accel * (input.boost ? 1.35 : 1);
  const drift = !!input.drift && c.grounded && Math.abs(vf) > 6;
  c.drifting = drift && Math.abs(vr) > 2.0;

  if (c.grounded) {
    // throttle / brake / reverse
    if (input.y > 0.1) {
      if (vf < 0) vf += input.y * acc * 2.8 * dt;
      else vf += input.y * acc * dt;
    } else if (input.y < -0.1) {
      if (vf > 0.5) vf += input.y * acc * 2.5 * dt;
      else vf += input.y * acc * 0.72 * dt;
    } else {
      vf *= Math.exp(-1.5 * dt);
      if (Math.abs(vf) < 0.12) vf = 0;
    }
    if (drift) vf *= Math.exp(-0.45 * dt);
    vf = THREE.MathUtils.clamp(vf, -Math.min(11, c.maxSpeed * 0.4), maxS);

    // smooth, weighty arcade steering
    const speedFactor = Math.min(1, Math.abs(vf) / 5.0) * (1 - Math.min(Math.abs(vf), 32) * 0.012);
    const turnDir = vf >= -0.05 ? 1 : -1;
    const steerRate = c.turn * (drift ? 1.25 : 0.92);
    c.ry -= input.x * steerRate * speedFactor * turnDir * dt;

    // lateral grip: planted normally, controlled powerslide when drifting
    const latGrip = drift ? 2.4 : 13.0;
    vr *= Math.exp(-latGrip * dt);
    if (drift && Math.abs(input.x) > 0.15) {
      vr = THREE.MathUtils.clamp(vr + input.x * Math.min(Math.abs(vf), 18) * 0.18 * dt, -9, 9);
      if (Math.abs(vr) > 2.4 && ev) ev.push({ type: 'drift', pts: Math.abs(vr) * dt * 16 });
    }
    if (Math.abs(vr) < 0.05) vr = 0;
  } else {
    c.air += dt;
    c.vy -= G * dt;
    c.ry -= input.x * 0.45 * dt;
  }

  const nSin = Math.sin(c.ry), nCos = Math.cos(c.ry);
  if (c.grounded) {
    c.vx = nSin * vf + nCos * vr;
    c.vz = nCos * vf - nSin * vr;
  }
  c.speed = vf;

  // clean center-origin horizontal wall collisions (slide smoothly along walls)
  const halfL = c.l * 0.5, halfW = c.w * 0.5;
  const dirs = [
    [nSin, nCos, halfL + 0.12],
    [-nSin, -nCos, halfL + 0.12],
    [nCos, -nSin, halfW + 0.12],
    [-nCos, nSin, halfW + 0.12],
  ];
  const hs = Math.hypot(c.vx, c.vz);
  if (hs > 0.1) dirs.unshift([c.vx / hs, c.vz / hs, Math.max(halfW, halfL * 0.72) + hs * dt + 0.15]);

  for (const [dx, dz, rad] of dirs) {
    tmp2.set(c.x, c.y + 0.85, c.z);
    tmp.set(dx, 0, dz);
    const hit = phys.cast(tmp2, tmp, rad);
    if (hit && Math.abs(hit.n.y) < 0.25) {
      const pen = rad - hit.dist;
      if (pen > 0) {
        c.x += hit.n.x * pen;
        c.z += hit.n.z * pen;
      }
      const into = c.vx * hit.n.x + c.vz * hit.n.z;
      if (into < 0) {
        if (-into > 10 && ev) ev.push({ type: 'crash', force: -into });
        c.vx -= hit.n.x * into * 1.02;
        c.vz -= hit.n.z * into * 1.02;
        c.vx *= 0.92; c.vz *= 0.92;
      }
    }
  }

  const prevY = c.y;
  c.x += c.vx * dt;
  c.y += c.vy * dt;
  c.z += c.vz * dt;
  c.x = THREE.MathUtils.clamp(c.x, -445, 320);
  c.z = THREE.MathUtils.clamp(c.z, -320, 415);

  // ocean splash recovery following natural curved coastline
  const carShoreX = coastX ? coastX(c.z) + 2 : 165;
  if (c.x > carShoreX && !(c.z > 97 && c.z < 103) && c.y < 0.35) {
    c.x = carShoreX - 6; c.y = 0.2; c.vx *= -0.25; c.vz *= 0.25; c.vy = 0;
    if (ev) ev.push({ type: 'splash' });
  }

  // ground & ramp detection
  const down = { x: 0, y: -1, z: 0 };
  const probeY = Math.max(c.y, prevY) + 1.2;
  tmp2.set(c.x, probeY, c.z);
  const hitC = phys.cast(tmp2, down, 40);
  const gy = hitC ? probeY - hitC.dist : 0;

  const fl = c.l * 0.38;
  tmp2.set(c.x + nSin * fl, probeY, c.z + nCos * fl);
  const hitF = phys.cast(tmp2, down, 40);
  const rawGyF = hitF ? probeY - hitF.dist : gy;
  const gyF = Math.abs(rawGyF - gy) < 1.6 ? rawGyF : gy;

  tmp2.set(c.x - nSin * fl, probeY, c.z - nCos * fl);
  const hitB = phys.cast(tmp2, down, 40);
  const rawGyB = hitB ? probeY - hitB.dist : gy;
  const gyB = Math.abs(rawGyB - gy) < 1.6 ? rawGyB : gy;

  if (c.grounded) {
    if (hitC && gy > c.y - 0.5 && gy < c.y + 0.8) {
      c.y = gy;
      // derive smooth vertical velocity from surface normal (no curb spikes)
      const n = hitC.n;
      const slope = n.y > 0.35 ? -(nSin * n.x + nCos * n.z) / n.y : 0;
      c.vy = THREE.MathUtils.clamp(vf * slope, -4, 15);
      const targetPitch = Math.atan2(gyB - gyF, fl * 2);
      c.pitch = THREE.MathUtils.lerp(c.pitch, THREE.MathUtils.clamp(targetPitch, -0.45, 0.45), Math.min(1, dt * 12));
      const targetRoll = drift ? THREE.MathUtils.clamp(-vr * 0.012, -0.11, 0.11) : THREE.MathUtils.clamp(-input.x * Math.min(Math.abs(vf), 18) * 0.0035, -0.07, 0.07);
      c.roll = THREE.MathUtils.lerp(c.roll, targetRoll, Math.min(1, dt * 10));
    } else {
      // launched off a ramp!
      c.grounded = false;
      c.air = 0;
      if (c.vy > 1.2) c.vy = Math.max(c.vy * 1.12, Math.abs(vf) * 0.3);
      else c.vy = Math.min(c.vy, 0);
    }
  } else {
    c.pitch = THREE.MathUtils.lerp(c.pitch, THREE.MathUtils.clamp(-c.vy * 0.022, -0.3, 0.3), Math.min(1, dt * 4));
    c.roll = THREE.MathUtils.lerp(c.roll, 0, Math.min(1, dt * 5));
    if (hitC && c.vy <= 0.1 && c.y <= gy + 0.08 && prevY >= gy - 0.85) {
      c.y = gy;
      c.vy = 0;
      c.grounded = true;
      if (c.air > 0.65 && ev) ev.push({ type: 'stunt', air: c.air, pts: Math.round(c.air * 450) });
      c.air = 0;
    }
  }
  if (c.y < -2) { c.y = 0.2; c.vy = 0; c.grounded = true; }
}

// Smooth 3D arcade helicopter flight physics!
// input: { x: yaw/bank -1..1, y: forward/back -1..1, flyUp: bool, flyDown: bool, boost: bool }
export function waveY(x, z, t) {
  return (
    Math.sin(x * 0.065 + t * 1.65) * 0.28 +
    Math.cos(z * 0.055 - t * 1.25) * 0.22 +
    Math.sin((x - z) * 0.095 + t * 2.15) * 0.14
  );
}

export function stepJetski(c, input, dt, time, coastX = null) {
  const throt = input.y || 0;
  const steer = input.x || 0;
  const boost = input.boost ? 1.32 : 1;
  const shoreX = coastX ? coastX(c.z) : 162;
  const onIsland = Math.hypot(c.x - 275, c.z + 15) < 23 || Math.hypot(c.x - 255, c.z + 155) < 19;
  const inWater = c.x > shoreX - 2 && !onIsland;

  // Responsive watercraft steering + forward thrust
  const spdMag = Math.hypot(c.vx, c.vz);
  const fwdX = Math.sin(c.ry), fwdZ = Math.cos(c.ry);
  const fwdSpd = c.vx * fwdX + c.vz * fwdZ;
  if (Math.abs(steer) > 0.04) {
    const turnRate = c.turn * (inWater ? 1.0 : 0.45) * (0.45 + Math.min(0.65, spdMag / 14));
    c.ry -= steer * turnRate * dt * (fwdSpd >= -0.5 ? 1 : -1);
  }
  const nfx = Math.sin(c.ry), nfz = Math.cos(c.ry);
  const maxS = c.maxSpeed * boost * (inWater ? 1.0 : 0.38);
  const acc = c.accel * boost * (inWater ? 1.0 : 0.5);
  if (throt > 0.05) {
    c.vx += nfx * acc * throt * dt;
    c.vz += nfz * acc * throt * dt;
  } else if (throt < -0.05) {
    c.vx += nfx * acc * 0.55 * throt * dt;
    c.vz += nfz * acc * 0.55 * throt * dt;
  }
  // Water drag & lateral carving grip
  const latX = Math.cos(c.ry), latZ = -Math.sin(c.ry);
  const latSpd = c.vx * latX + c.vz * latZ;
  const latDamp = Math.exp(-(inWater ? 3.8 : 7.5) * dt);
  const fwdDamp = Math.exp(-(throt === 0 ? (inWater ? 1.35 : 4.0) : (inWater ? 0.55 : 2.2)) * dt);
  const newFwd = THREE.MathUtils.clamp((c.vx * nfx + c.vz * nfz) * fwdDamp, -maxS * 0.4, maxS);
  const newLat = latSpd * latDamp;
  c.vx = nfx * newFwd + latX * newLat;
  c.vz = nfz * newFwd + latZ * newLat;
  c.speed = newFwd;

  // Wave jump when pressing Space on water!
  const surfY = inWater ? waveY(c.x, c.z, time) : (onIsland ? 0.85 : 0.04);
  if (input.jump && c.grounded && inWater && Math.abs(c.speed) > 4) {
    c.vy = 8.2;
    c.grounded = false;
  }
  c.vy -= 18 * dt;
  c.x = THREE.MathUtils.clamp(c.x + c.vx * dt, 118, 520);
  c.z = THREE.MathUtils.clamp(c.z + c.vz * dt, -330, 420);
  c.y += c.vy * dt;

  const targetY = inWater ? waveY(c.x, c.z, time) : (onIsland ? 0.85 : 0.04);
  if (c.y <= targetY + 0.04) {
    c.y = THREE.MathUtils.lerp(c.y, targetY, Math.min(1, dt * 18));
    c.vy = 0;
    c.grounded = true;
  } else {
    c.grounded = false;
  }

  // Dynamic wave pitch & sporty leaning roll into turns!
  const wSlope = inWater ? (waveY(c.x + nfx * 1.4, c.z + nfz * 1.4, time) - waveY(c.x - nfx * 1.4, c.z - nfz * 1.4, time)) / 2.8 : 0;
  const wantPitch = c.grounded ? THREE.MathUtils.clamp(-Math.atan(wSlope) - Math.max(0, c.speed) * 0.008, -0.35, 0.35) : THREE.MathUtils.clamp(-c.vy * 0.04, -0.4, 0.4);
  const wantRoll = THREE.MathUtils.clamp(-steer * Math.min(1, spdMag / 14) * 0.42, -0.48, 0.48);
  c.pitch = THREE.MathUtils.lerp(c.pitch, wantPitch, Math.min(1, dt * 10));
  c.roll = THREE.MathUtils.lerp(c.roll, wantRoll, Math.min(1, dt * 10));
  c.drifting = inWater && Math.abs(steer) > 0.35 && spdMag > 10;
}

export function stepHelicopter(c, input, dt, phys) {
  const boost = !!input.boost;
  // Yaw left/right smoothly
  c.ry -= input.x * (c.turn || 2.2) * dt;
  const sin = Math.sin(c.ry), cos = Math.cos(c.ry);

  // Horizontal flight velocity along helicopter heading
  const maxS = (c.maxSpeed || 36) * (boost ? 1.3 : 1);
  const targetSpd = input.y > 0.1 ? input.y * maxS : input.y < -0.1 ? input.y * 16 : 0;
  const accel = Math.abs(targetSpd) > Math.abs(c.speed) ? (boost ? 24 : 16) : 7.5;
  c.speed += (targetSpd - c.speed) * Math.min(1, accel * dt * 0.32);
  if (Math.abs(c.speed) < 0.08 && !input.y) c.speed = 0;
  c.vx = sin * c.speed;
  c.vz = cos * c.speed;

  // Vertical lift & hover
  const targetVy = input.flyUp ? (boost ? 18 : 12.5) : input.flyDown ? -12 : 0;
  c.vy += (targetVy - c.vy) * Math.min(1, 5.2 * dt);

  // Rotor spool speed (spools smoothly up from 0 once boarded!)
  const wantRotor = input.flyUp ? (boost ? 3.2 : 2.6) : (!c.grounded ? (boost ? 2.9 : 2.2) : 1.65);
  c.rotorSpeed = THREE.MathUtils.lerp(c.rotorSpeed || 0, wantRotor, Math.min(1, dt * 2.4));

  // Realistic forward pitch & banking roll!
  const targetPitch = c.grounded ? 0 : THREE.MathUtils.clamp((c.speed / maxS) * 0.26, -0.18, 0.26);
  const targetRoll = c.grounded ? 0 : THREE.MathUtils.clamp(-input.x * 0.34, -0.36, 0.36);
  c.pitch = THREE.MathUtils.lerp(c.pitch, targetPitch, Math.min(1, dt * 6));
  c.roll = THREE.MathUtils.lerp(c.roll, targetRoll, Math.min(1, dt * 6));

  // Horizontal building collision push-out
  const hs = Math.hypot(c.vx, c.vz);
  if (hs > 0.1) {
    tmp.set(c.vx / hs, 0, c.vz / hs);
    tmp2.set(c.x, c.y + 1.4, c.z);
    const hit = phys.cast(tmp2, tmp, 3.6 + hs * dt);
    if (hit && Math.abs(hit.n.y) < 0.3) {
      const pen = 3.6 - hit.dist;
      if (pen > 0) { c.x += hit.n.x * pen; c.z += hit.n.z * pen; }
      const into = c.vx * hit.n.x + c.vz * hit.n.z;
      if (into < 0) { c.vx -= hit.n.x * into; c.vz -= hit.n.z * into; c.speed *= 0.6; }
    }
  }

  const prevY = c.y;
  c.x += c.vx * dt;
  c.y += c.vy * dt;
  c.z += c.vz * dt;
  c.x = THREE.MathUtils.clamp(c.x, -412, 250);
  c.z = THREE.MathUtils.clamp(c.z, -305, 405);
  c.y = THREE.MathUtils.clamp(c.y, 0.05, 145);

  // Smooth ground & rooftop/helipad landing
  tmp2.set(c.x, Math.max(c.y, prevY) + 1.5, c.z);
  const hitG = phys.cast(tmp2, { x: 0, y: -1, z: 0 }, 40);
  const gy = hitG ? tmp2.y - hitG.dist : 0;
  if (c.y <= gy + 0.08 && c.vy <= 0.1) {
    c.y = gy;
    c.vy = 0;
    c.grounded = true;
    c.speed *= Math.exp(-5 * dt);
  } else {
    c.grounded = false;
  }
}
