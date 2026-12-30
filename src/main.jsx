import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { buildWorld } from './world.js';
import { buildMountainWorld } from './mountainWorld.js';
import { createPhysics, createPlayer, step, stepCar, stepHelicopter, stepJetski, waveY } from './sim.js';

// ---------- GLB asset loader (swap any .glb in ./assets/ and reload!) ----------
const ASSET_PATHS = {
  sedan: 'assets/vehicles/sedan.glb',
  taxi: 'assets/vehicles/taxi.glb',
  van: 'assets/vehicles/van.glb',
  bus: 'assets/vehicles/bus.glb',
  fueltruck: 'assets/vehicles/fuel_truck.glb',
  police: 'assets/vehicles/police_car.glb',
  icecream: 'assets/vehicles/ice_cream_car.glb',
  helicopter: 'assets/vehicles/helicopter.glb',
  challenger: 'assets/vehicles/dodge_challenger.glb',
  jetski: 'assets/vehicles/jetski.glb',
  train_car: 'assets/vehicles/train_car.glb',
  player: 'assets/characters/player.glb',
  pedestrian: 'assets/characters/pedestrian.glb',
  skateboard: 'assets/props/skateboard.glb',
  golden_wheel: 'assets/props/golden_wheel.glb',
  pistol: 'assets/weapons/pistol.glb',
  smg: 'assets/weapons/smg.glb',
  rpg: 'assets/weapons/rpg.glb',
  ammo_crate: 'assets/props/ammo_crate.glb',
  jerrycan: 'assets/props/jerrycan.glb',
};

function normalizeCharacter(scene, targetHeight = 1.82) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  if (size.y > 0.0001) {
    const s = targetHeight / size.y;
    scene.scale.multiplyScalar(s);
    scene.updateMatrixWorld(true);
    box.setFromObject(scene);
    const center = box.getCenter(new THREE.Vector3());
    scene.position.x -= center.x;
    scene.position.z -= center.z;
    scene.position.y -= box.min.y;
  }
}

const VEHICLE_LEN = { sedan: 4.0, taxi: 4.0, van: 4.4, bus: 8.0, fueltruck: 9.2, police: 4.8, icecream: 4.8, helicopter: 8.8, challenger: 4.9, jetski: 3.1, train_car: 11.0 };

function normalizeVehicle(scene, targetLength = 4.4) {
  const wrap = new THREE.Group();
  wrap.add(scene);
  wrap.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrap);
  const size = box.getSize(new THREE.Vector3());
  // if vehicle length lies along X instead of Z, rotate -90° so front faces +Z
  if (size.x > size.z * 1.15) {
    scene.rotation.y -= Math.PI / 2;
    wrap.updateMatrixWorld(true);
    box.setFromObject(wrap);
    box.getSize(size);
  }
  const curLen = Math.max(size.z, 0.001);
  const s = targetLength / curLen;
  scene.scale.multiplyScalar(s);
  wrap.updateMatrixWorld(true);
  box.setFromObject(wrap);
  const center = box.getCenter(new THREE.Vector3());
  scene.position.x -= center.x;
  scene.position.z -= center.z;
  scene.position.y -= box.min.y;
  return wrap;
}

async function loadGlbAssets() {
  const loaded = {};
  if (location.protocol === 'file:') return loaded; // browser CORS blocks fetch on file://; run `npm start`
  const loader = new GLTFLoader();
  // Support legacy Sketchfab GLBs that require KHR_materials_pbrSpecularGlossiness
  loader.register((parser) => ({
    name: 'KHR_materials_pbrSpecularGlossiness',
    getMaterialType: () => THREE.MeshStandardMaterial,
    extendMaterialParams(materialIndex, materialParams) {
      const matDef = parser.json.materials[materialIndex];
      const ext = matDef.extensions?.KHR_materials_pbrSpecularGlossiness;
      if (!ext) return Promise.resolve();
      const pending = [];
      if (Array.isArray(ext.diffuseFactor)) {
        materialParams.color = new THREE.Color().fromArray(ext.diffuseFactor);
        materialParams.opacity = ext.diffuseFactor[3] ?? 1;
      }
      materialParams.metalness = 0;
      materialParams.roughness = ext.glossinessFactor !== undefined ? 1 - ext.glossinessFactor : 0.75;
      if (ext.diffuseTexture) {
        pending.push(parser.assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace));
      }
      return Promise.all(pending);
    },
  }));
  const bust = '?v=' + Date.now();
  const tex = getTextures();
  await Promise.all(Object.entries(ASSET_PATHS).map(async ([key, url]) => {
    try {
      const gltf = await loader.loadAsync(url + bust);
      let isDefaultClay = false;
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const isCar = key in VEHICLE_LEN;
        o.castShadow = true;
        o.receiveShadow = !isCar;
        o.frustumCulled = !o.isSkinnedMesh && key !== 'helicopter';
        // Fix Sketchfab GLBs exported with alphaMode: BLEND on solid car bodies/tires/interiors (causes see-through depth-sorting!)
        const mats = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
        for (const m of mats) {
          if (key === 'challenger' || (key === 'police' && !/glass|light_bar/i.test(m.name || ''))) {
            m.transparent = false;
            m.depthWrite = true;
            m.alphaTest = 0;
            m.opacity = 1;
            m.needsUpdate = true;
          }
        }
        // add subtle tactile bump only on our default exported ClayMaterial (leave custom user textures untouched!)
        if (o.material?.name === 'ClayMaterial' && !o.material.map) {
          isDefaultClay = true;
          const isCar = key in VEHICLE_LEN;
          o.material.bumpMap = isCar ? tex.carBump : tex.clayBump;
          o.material.bumpScale = isCar ? 0.022 : 0.025;
          o.material.needsUpdate = true;
        }
      });
      // auto-scale, orient & ground external vehicle or pedestrian .glb models
      if (key === 'pedestrian' && !isDefaultClay) normalizeCharacter(gltf.scene, 1.78);
      if (key in VEHICLE_LEN && !isDefaultClay) {
        const wrapped = normalizeVehicle(gltf.scene, VEHICLE_LEN[key]);
        if (key === 'helicopter' || key === 'challenger') wrapped.rotation.y += Math.PI;
        loaded[key] = wrapped;
      } else {
        loaded[key] = gltf.scene;
      }
      if (gltf.animations?.length) loaded[key + '_anims'] = gltf.animations;
    } catch (err) {
      console.warn(`GLB asset fallback for ${url}:`, err?.message || err);
    }
  }));
  return loaded;
}

function GlbInstance({ scene }) {
  const clone = useMemo(() => SkeletonUtils.clone(scene), [scene]);
  return <primitive object={clone} />;
}

function HelicopterModel({ scene, anims, vehicle }) {
  const clone = useMemo(() => SkeletonUtils.clone(scene), [scene]);
  const mixerRef = useRef(null);
  const bladesRef = useRef(null);
  const tailRef = useRef(null);
  useEffect(() => {
    bladesRef.current = clone.getObjectByName('Blades_01') || null;
    tailRef.current = clone.getObjectByName('Screw_02') || null;
    if (anims?.length) {
      // Keep ONLY rotor spin tracks (strip Helicopter_00 bobbing/tilting tracks so altitude & attitude stay rock-steady!)
      const raw = anims[0];
      const rotorTracks = raw.tracks.filter((tr) => /(Blades_01|Screw_02)\.quaternion/i.test(tr.name));
      if (rotorTracks.length) {
        const cleanClip = new THREE.AnimationClip('RotorSpin', raw.duration, rotorTracks);
        const m = new THREE.AnimationMixer(clone);
        const act = m.clipAction(cleanClip);
        act.setLoop(THREE.LoopRepeat, Infinity);
        act.play();
        mixerRef.current = m;
        return () => { m.stopAllAction(); mixerRef.current = null; };
      }
    }
  }, [clone, anims]);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    if (vehicle.mode !== 'player' && (vehicle.rotorSpeed || 0) > 0) {
      vehicle.rotorSpeed = Math.max(0, vehicle.rotorSpeed - dt * 0.85);
    }
    const spd = vehicle.rotorSpeed || 0;
    if (spd <= 0.001) return;
    if (mixerRef.current) {
      mixerRef.current.update(dt * spd);
    } else {
      if (bladesRef.current) bladesRef.current.rotation.y += dt * spd * 14;
      if (tailRef.current) tailRef.current.rotation.x += dt * spd * 20;
    }
  });
  return <primitive object={clone} />;
}

// ---------- game state ----------
const ITEMS = {
  deck: [['Classic', '#2f2b33', 0], ['Coral', '#e8606a', 1500], ['Lagoon', '#2fb3b0', 5000], ['Sunburst', '#f5b72c', 12000]],
  shirt: [['Cream', '#f6f0e4', 0], ['Mint', '#a8d8c0', 2500], ['Tomato', '#e4614f', 7000], ['Night', '#3a3f66', 15000]],
  pants: [['Blue', '#2f56a8', 0], ['Sand', '#cbae7e', 3500], ['Charcoal', '#4a4752', 9000], ['Plum', '#7a4a80', 18000]],
  hair: [['Brown', '#5b3a2a', 0], ['Black', '#26222a', 0], ['Ginger', '#c4642d', 1000], ['Blue', '#3f7fd0', 10000]],
};
const MISSIONS = [
  ['Explore the city', 'Find the skate park', 1, 'park'],
  ['First tricks', 'Land 3 kickflips', 3, 'kickflip'],
  ['Rail rider', 'Grind 25 metres in total', 25, 'grindm'],
  ['Treasure hunt', 'Collect 5 golden wheels', 5, 'wheels'],
  ['Vert hero', 'Land 2 big airs', 2, 'air'],
  ['Trick contest', 'Bank 4,000 points within 60 seconds', 4000, 'contest'],
  ['Sightseer', 'Ride up to the lighthouse', 1, 'light'],
  ['Collector', 'Collect all 20 golden wheels', 20, 'wheels'],
];
const MAPS = [
  { id: 'city', name: 'Coastal City', tag: 'Skate & Drive', desc: 'Skate parks, cars, drifting & police chases' },
  { id: 'mountain', name: 'Pinecrest Lake', tag: 'Walk & Explore', desc: 'Mountains, wood cabins & lake view — meet the villagers' },
];
const save = { total: 0, mission: 0, progress: 0, wheels: [], metVillagers: [], look: { deck: 0, shirt: 0, pants: 0, hair: 0 } };
try { Object.assign(save, JSON.parse(localStorage.getItem('clayskate') || '{}')); } catch {}
if (!Array.isArray(save.metVillagers)) save.metVillagers = [];
const persist = () => { try { localStorage.setItem('clayskate', JSON.stringify(save)); } catch {} };

const WEAPONS = [
  { id: 'fists',  name: 'Fists',  rate: 0.28 },
  { id: 'pistol', name: 'Pistol', rate: 0.22, dmg: 34, speed: 95, spread: 0.012 },
  { id: 'smg',    name: 'SMG',    rate: 0.09, dmg: 22, speed: 95, spread: 0.038, auto: true },
  { id: 'rpg',    name: 'RPG',    rate: 0.92, dmg: 200, speed: 46, explosive: true, radius: 12 },
];
const game = {
  playing: false, menu: 'start', mapId: 'city', exploreMode: false,
  combo: 0, mult: 0, names: [], comboT: 0,
  toast: '', toastT: 0, contest: 0, contestScore: 0, muted: false, musicMuted: false,
  wanted: 0, wantedCool: 0, bustT: 0,
  nearCar: null, carName: '', carNameT: 0, speedKmh: 0, inCar: false, sirenOn: false,
  jetpack: false, altitude: 0,
  nearVillager: null, activeDialog: null, villagerCount: 0,
  nearProp: null, heldProp: null, aimLocked: '', nearLaunch: null,
  weapon: 0, wepBarT: 0, wepOpen: false, onBoard: true,
};
let version = 0;
const subs = new Set();
const emit = () => { version++; subs.forEach((f) => f()); };
const useGame = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => version);
const useMapId = () => useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => game.mapId);
const toast = (t) => { game.toast = t; game.toastT = 2.4; };

const keys = {};
const pad = { x: 0, y: 0 };
const press = { jump: false, trick: null, board: false, car: false, horn: false, talk: false, jetpack: false, punch: false, pickup: false };
const setMenu = (m) => { game.menu = m; game.playing = !m; if (m) game.activeDialog = null; pad.x = pad.y = 0; for (const k in keys) keys[k] = false; emit(); };
const openDialog = (v) => {
  if (!v) return;
  game.activeDialog = { villager: v, text: v.greeting };
  pad.x = pad.y = 0; for (const k in keys) keys[k] = false;
  sound(580, 0.14, 'sine', 0.1);
  if (!save.metVillagers.includes(v.id)) {
    save.metVillagers.push(v.id);
    persist();
    if (game.villagerCount && save.metVillagers.length >= game.villagerCount) {
      toast('Met every villager at Pinecrest Lake!');
      sound(880, 0.35, 'triangle', 0.14);
    } else {
      toast(`Met ${v.name} (${save.metVillagers.length}/${game.villagerCount || 7})`);
    }
  }
  emit();
};
const chooseDialogOption = (opt) => {
  if (!game.activeDialog) return;
  game.activeDialog = { ...game.activeDialog, text: opt.reply };
  sound(660, 0.12, 'sine', 0.09);
  emit();
};
const closeDialog = () => {
  if (!game.activeDialog) return;
  game.activeDialog = null;
  sound(420, 0.08, 'sine', 0.07);
  emit();
};
const selectMap = (id, resumeNow = false) => {
  if (game.mapId !== id) {
    game.mapId = id;
    game.exploreMode = id === 'mountain';
    game.combo = 0; game.mult = 0; game.names = []; game.comboT = 0;
    game.wanted = 0; game.wantedCool = 0; game.bustT = 0;
    game.nearCar = null; game.inCar = false; game.sirenOn = false; game.speedKmh = 0;
    game.jetpack = false; game.altitude = 0;
    game.nearVillager = null; game.activeDialog = null;
    game.nearProp = null; game.heldProp = null;
    updateLoops(null, 0, 0, 0);
  }
  if (resumeNow) { initAudio(); setMenu(null); }
  else emit();
};
const trickFor = () => (pad.x < -0.45 || keys.KeyA || keys.ArrowLeft ? 'heelflip' : pad.y < -0.45 || keys.KeyS || keys.ArrowDown ? 'shove' : 'kickflip');

addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (game.activeDialog) { closeDialog(); return; }
    if (game.menu !== 'start') setMenu(game.menu ? null : 'pause');
    return;
  }
  if (e.code === 'KeyP') {
    if (game.activeDialog) return;
    if (game.menu !== 'start') setMenu(game.menu ? null : 'pause');
    return;
  }
  if (!game.playing || game.activeDialog) return;
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  keys[e.code] = true;
  if (e.repeat) return;
  if (e.code === 'Space') press.jump = true;
  if (e.code === 'KeyQ' || e.code === 'KeyV') press.punch = true;
  if (e.code === 'KeyR') press.pickup = true;
  if (e.code === 'KeyM') { game.musicMuted = !game.musicMuted; toast(game.musicMuted ? 'Music OFF' : 'Music ON'); emit(); }
  if (game.exploreMode) {
    if (e.code === 'KeyE' || e.code === 'KeyF') press.talk = true;
    return;
  }
  if (e.code === 'KeyJ') press.trick = 'kickflip';
  if (e.code === 'KeyK') press.trick = 'heelflip';
  if (e.code === 'KeyL') press.trick = 'shove';
  if (e.code === 'KeyE') press.board = true;
  if (e.code === 'KeyF') press.car = true;
  if (e.code === 'KeyH') press.horn = true;
  if (e.code === 'KeyG') press.jetpack = true;
  if (e.code === 'Digit1') { game.weapon = 0; game.wepBarT = 2.8; game.wepOpen = false; emit(); }
  if (e.code === 'Digit2') { game.weapon = 1; game.wepBarT = 2.8; game.wepOpen = false; emit(); }
  if (e.code === 'Digit3') { game.weapon = 2; game.wepBarT = 2.8; game.wepOpen = false; emit(); }
  if (e.code === 'Digit4') { game.weapon = 3; game.wepBarT = 2.8; game.wepOpen = false; emit(); }
  if (e.code === 'Tab') { e.preventDefault(); game.weapon = (game.weapon + 1) % WEAPONS.length; game.wepBarT = 2.8; game.wepOpen = false; emit(); }
});
const mouseCam = { dragging: false, down: false, id: null, btn: 0, lx: 0, ly: 0, dist: 0, yawDelta: 0, pitch: 0, zoom: 1, holdT: 0 };
addEventListener('contextmenu', (e) => { if (e.target && e.target.tagName === 'CANVAS') e.preventDefault(); });
addEventListener('pointerdown', (e) => {
  if ((e.button !== 0 && e.button !== 2) || !game.playing || game.activeDialog) return;
  if (!e.target || e.target.tagName !== 'CANVAS') return;
  mouseCam.dragging = true; mouseCam.down = e.button === 0; mouseCam.id = e.pointerId; mouseCam.btn = e.button;
  mouseCam.lx = e.clientX; mouseCam.ly = e.clientY; mouseCam.dist = 0;
  try { e.target.setPointerCapture(e.pointerId); } catch {}
});
addEventListener('pointermove', (e) => {
  if (!mouseCam.dragging || e.pointerId !== mouseCam.id) return;
  const dx = e.clientX - mouseCam.lx, dy = e.clientY - mouseCam.ly;
  mouseCam.lx = e.clientX; mouseCam.ly = e.clientY;
  mouseCam.dist += Math.hypot(dx, dy);
  if (mouseCam.dist > 5) {
    document.body.style.cursor = 'grabbing';
    mouseCam.yawDelta -= dx * 0.0065;
    mouseCam.pitch = THREE.MathUtils.clamp(mouseCam.pitch + dy * 0.005, -0.45, 0.85);
    mouseCam.holdT = 2.6;
  }
});
const endMouseDrag = (e) => {
  if (!mouseCam.dragging || (e && e.pointerId !== mouseCam.id)) return;
  const wasClick = mouseCam.dist < 6 && mouseCam.btn === 0;
  mouseCam.dragging = false; mouseCam.down = false; mouseCam.id = null;
  document.body.style.cursor = '';
  if (wasClick && game.playing && !game.activeDialog && !game.inCar && !game.jetpack) press.punch = true;
};
addEventListener('pointerup', endMouseDrag);
addEventListener('pointercancel', endMouseDrag);
addEventListener('wheel', (e) => {
  if (!game.playing || game.activeDialog || !e.target || e.target.tagName !== 'CANVAS') return;
  mouseCam.zoom = THREE.MathUtils.clamp(mouseCam.zoom + Math.sign(e.deltaY) * 0.1, 0.65, 1.85);
}, { passive: true });
addEventListener('keyup', (e) => (keys[e.code] = false));
addEventListener('blur', () => { for (const k in keys) keys[k] = false; endMouseDrag(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && game.playing) setMenu('pause'); });

// ---------- sound ----------
let audio, sfx = null;
function initAudio() {
  try {
    audio = audio || new AudioContext();
    if (audio.state === 'suspended') audio.resume();
    if (sfx) return;
    // white noise buffer for tire screech & crashes
    const nLen = audio.sampleRate * 2;
    const nBuf = audio.createBuffer(1, nLen, audio.sampleRate);
    const data = nBuf.getChannelData(0);
    for (let i = 0; i < nLen; i++) data[i] = Math.random() * 2 - 1;

    // 1. Continuous car engine (dual oscillator + lowpass filter)
    const engOsc1 = audio.createOscillator(), engOsc2 = audio.createOscillator();
    const engFilt = audio.createBiquadFilter(), engGain = audio.createGain();
    engOsc1.type = 'sawtooth'; engOsc2.type = 'triangle';
    engOsc1.frequency.value = 55; engOsc2.frequency.value = 27.5;
    engFilt.type = 'lowpass'; engFilt.frequency.value = 260; engFilt.Q.value = 2.2;
    engGain.gain.value = 0;
    engOsc1.connect(engFilt); engOsc2.connect(engFilt);
    engFilt.connect(engGain).connect(audio.destination);
    engOsc1.start(); engOsc2.start();

    // 2. Tire drift screech (bandpass noise)
    const driftSrc = audio.createBufferSource();
    driftSrc.buffer = nBuf; driftSrc.loop = true;
    const driftFilt = audio.createBiquadFilter(), driftGain = audio.createGain();
    driftFilt.type = 'bandpass'; driftFilt.frequency.value = 1600; driftFilt.Q.value = 5;
    driftGain.gain.value = 0;
    driftSrc.connect(driftFilt).connect(driftGain).connect(audio.destination);
    driftSrc.start();

    // 3. Smooth wailing police siren
    const sirOsc = audio.createOscillator(), sirLfo = audio.createOscillator(), sirLfoGain = audio.createGain();
    const sirFilt = audio.createBiquadFilter(), sirGain = audio.createGain();
    sirOsc.type = 'triangle'; sirOsc.frequency.value = 760;
    sirLfo.type = 'sine'; sirLfo.frequency.value = 1.35;
    sirLfoGain.gain.value = 210;
    sirFilt.type = 'lowpass'; sirFilt.frequency.value = 1700;
    sirGain.gain.value = 0;
    sirLfo.connect(sirLfoGain).connect(sirOsc.frequency);
    sirOsc.connect(sirFilt).connect(sirGain).connect(audio.destination);
    sirOsc.start(); sirLfo.start();

    // 4. Jetpack rocket thruster (bandpass noise + low hum)
    const jetSrc = audio.createBufferSource();
    jetSrc.buffer = nBuf; jetSrc.loop = true;
    const jetFilt = audio.createBiquadFilter(), jetGain = audio.createGain();
    jetFilt.type = 'bandpass'; jetFilt.frequency.value = 420; jetFilt.Q.value = 1.4;
    jetGain.gain.value = 0;
    jetSrc.connect(jetFilt).connect(jetGain).connect(audio.destination);
    jetSrc.start();

    // 5. Helicopter rhythmic rotor chop ("whup-whup-whup") + subtle jet turbine hum
    const heliSrc = audio.createBufferSource();
    heliSrc.buffer = nBuf; heliSrc.loop = true;
    const heliFilt = audio.createBiquadFilter();
    heliFilt.type = 'lowpass'; heliFilt.frequency.value = 210; heliFilt.Q.value = 1.6;
    const heliChop = audio.createGain();
    heliChop.gain.value = 0.55;
    const heliLfo = audio.createOscillator(), heliLfoGain = audio.createGain();
    heliLfo.type = 'sine'; heliLfo.frequency.value = 9;
    heliLfoGain.gain.value = 0.45;
    heliLfo.connect(heliLfoGain).connect(heliChop.gain);
    const heliGain = audio.createGain();
    heliGain.gain.value = 0;
    heliSrc.connect(heliFilt).connect(heliChop).connect(heliGain).connect(audio.destination);
    // Subtle turbine whine
    const heliTurb = audio.createOscillator(), heliTurbGain = audio.createGain();
    heliTurb.type = 'sine'; heliTurb.frequency.value = 280;
    heliTurbGain.gain.value = 0;
    heliTurb.connect(heliTurbGain).connect(audio.destination);
    heliSrc.start(); heliLfo.start(); heliTurb.start();

    // 6. Continuous skateboard urethane wheel roll + metallic rail grind sizzle
    const skateSrc = audio.createBufferSource();
    skateSrc.buffer = nBuf; skateSrc.loop = true;
    const skateFilt = audio.createBiquadFilter(), skateGain = audio.createGain();
    skateFilt.type = 'bandpass'; skateFilt.frequency.value = 240; skateFilt.Q.value = 1.1;
    skateGain.gain.value = 0;
    skateSrc.connect(skateFilt).connect(skateGain).connect(audio.destination);
    skateSrc.start();

    const grindSrc = audio.createBufferSource();
    grindSrc.buffer = nBuf; grindSrc.loop = true;
    const grindFilt = audio.createBiquadFilter(), grindGain = audio.createGain();
    grindFilt.type = 'bandpass'; grindFilt.frequency.value = 2300; grindFilt.Q.value = 3.2;
    grindGain.gain.value = 0;
    grindSrc.connect(grindFilt).connect(grindGain).connect(audio.destination);
    grindSrc.start();

    sfx = { nBuf, engOsc1, engOsc2, engFilt, engGain, driftGain, driftFilt, sirGain, jetFilt, jetGain, heliFilt, heliLfo, heliGain, heliTurb, heliTurbGain, skateFilt, skateGain, grindFilt, grindGain };
  } catch {}
}

function updateLoops(car, throttle, sirenVol, jetThrust = 0, skateSpd = 0, grinding = false) {
  if (!audio || !sfx) return;
  const now = audio.currentTime;
  const silent = !game.playing || game.muted;
  const isHeli = !!(car && car.isHeli);
  if (silent || !car || isHeli) {
    sfx.engGain.gain.setTargetAtTime(0, now, 0.06);
    sfx.driftGain.gain.setTargetAtTime(0, now, 0.05);
  } else {
    const baseHz = car.type === 'fueltruck' ? 32 : car.type === 'bus' ? 36 : car.type === 'challenger' ? 40 : car.type === 'van' ? 44 : car.type === 'jetski' ? 84 : car.type === 'police' ? 58 : 50;
    const spdRatio = Math.min(1.4, Math.abs(car.speed) / Math.max(12, car.maxSpeed));
    const rpm = baseHz + spdRatio * baseHz * 2.1 + Math.abs(throttle) * 14;
    sfx.engOsc1.frequency.setTargetAtTime(rpm, now, 0.05);
    sfx.engOsc2.frequency.setTargetAtTime(rpm * 0.5, now, 0.05);
    sfx.engFilt.frequency.setTargetAtTime(220 + spdRatio * 620 + Math.abs(throttle) * 180, now, 0.06);
    sfx.engGain.gain.setTargetAtTime(0.055 + spdRatio * 0.055 + Math.abs(throttle) * 0.025, now, 0.06);

    const screech = car.drifting && car.grounded ? Math.min(0.09, 0.03 + spdRatio * 0.06) : 0;
    sfx.driftFilt.frequency.setTargetAtTime(1450 + spdRatio * 450, now, 0.05);
    sfx.driftGain.gain.setTargetAtTime(screech, now, 0.04);
  }
  if (sfx.heliGain) {
    const r = !silent && isHeli ? Math.max(0, car.rotorSpeed || 0) : 0;
    const rNorm = Math.min(1.2, r / 2.6);
    sfx.heliLfo.frequency.setTargetAtTime(4.5 + rNorm * 8.5, now, 0.08);
    sfx.heliFilt.frequency.setTargetAtTime(140 + rNorm * 190, now, 0.08);
    sfx.heliGain.gain.setTargetAtTime(r > 0.05 ? Math.min(0.28, 0.05 + rNorm * 0.2) : 0, now, 0.08);
    sfx.heliTurb.frequency.setTargetAtTime(180 + rNorm * 210, now, 0.1);
    sfx.heliTurbGain.gain.setTargetAtTime(r > 0.05 ? Math.min(0.028, rNorm * 0.022) : 0, now, 0.1);
  }
  sfx.sirGain.gain.setTargetAtTime(silent ? 0 : sirenVol, now, 0.08);
  if (sfx.jetGain) {
    const jVol = silent || jetThrust <= 0 ? 0 : Math.min(0.14, 0.03 + jetThrust * 0.065);
    sfx.jetFilt.frequency.setTargetAtTime(320 + jetThrust * 380, now, 0.06);
    sfx.jetGain.gain.setTargetAtTime(jVol, now, 0.05);
  }
  if (sfx.skateGain) {
    const sRatio = silent || skateSpd < 0.35 ? 0 : Math.min(1, skateSpd / 14);
    sfx.skateFilt.frequency.setTargetAtTime(170 + sRatio * 290, now, 0.05);
    sfx.skateGain.gain.setTargetAtTime(sRatio > 0 ? 0.022 + sRatio * 0.068 : 0, now, 0.05);
  }
  if (sfx.grindGain) {
    const gVol = silent || !grinding ? 0 : 0.085;
    sfx.grindFilt.frequency.setTargetAtTime(2100 + Math.min(1200, skateSpd * 70), now, 0.04);
    sfx.grindGain.gain.setTargetAtTime(gVol, now, 0.03);
  }
}

// Crisp skateboard ollie (wood tail pop + air whoosh)
function playOllie() {
  if (!audio || game.muted) return;
  const now = audio.currentTime;
  // Wood tail snap
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(310, now);
  o.frequency.exponentialRampToValueAtTime(95, now + 0.07);
  g.gain.setValueAtTime(0.2, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
  o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.09);
  // Crisp grip-tape scrape / pop transient
  if (sfx?.nBuf) {
    const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
    const f = audio.createBiquadFilter(), ng = audio.createGain();
    f.type = 'highpass'; f.frequency.value = 1400;
    ng.gain.setValueAtTime(0.14, now); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    src.connect(f).connect(ng).connect(audio.destination); src.start(now); src.stop(now + 0.1);
  }
}

// Bouncy on-foot jump
function playJump() {
  if (!audio || game.muted) return;
  const now = audio.currentTime;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(190, now);
  o.frequency.exponentialRampToValueAtTime(380, now + 0.11);
  g.gain.setValueAtTime(0.12, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
  o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.14);
}

// Board slap or sneaker thud landing
function playLand(onBoard = true) {
  if (!audio || game.muted) return;
  const now = audio.currentTime;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'triangle';
  o.frequency.setValueAtTime(onBoard ? 145 : 105, now);
  o.frequency.exponentialRampToValueAtTime(42, now + 0.09);
  g.gain.setValueAtTime(onBoard ? 0.18 : 0.1, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
  o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.12);
  if (onBoard && sfx?.nBuf) {
    const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
    const f = audio.createBiquadFilter(), ng = audio.createGain();
    f.type = 'bandpass'; f.frequency.value = 950; f.Q.value = 1.2;
    ng.gain.setValueAtTime(0.11, now); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    src.connect(f).connect(ng).connect(audio.destination); src.start(now); src.stop(now + 0.08);
  }
}

// Sparkly trick flip chime
function playTrick(mult = 1) {
  if (!audio || game.muted) return;
  const base = 440 * Math.pow(1.06, Math.min(10, mult));
  [base, base * 1.25, base * 1.5].forEach((hz, idx) => {
    const now = audio.currentTime + idx * 0.04;
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(hz, now);
    g.gain.setValueAtTime(0.09, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.15);
  });
}

// Crisp gunshot & rocket launch SFX
function playGunshot(kind) {
  if (!audio || game.muted) return;
  const now = audio.currentTime;
  if (kind === 'rpg') {
    if (sfx?.nBuf) {
      const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
      const f = audio.createBiquadFilter(), g = audio.createGain();
      f.type = 'bandpass'; f.frequency.setValueAtTime(520, now); f.frequency.exponentialRampToValueAtTime(160, now + 0.42);
      g.gain.setValueAtTime(0.28, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      src.connect(f).connect(g).connect(audio.destination); src.start(now); src.stop(now + 0.46);
    }
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(140, now); o.frequency.exponentialRampToValueAtTime(48, now + 0.35);
    g.gain.setValueAtTime(0.22, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.4);
    return;
  }
  const isSmg = kind === 'smg';
  if (sfx?.nBuf) {
    const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
    const f = audio.createBiquadFilter(), g = audio.createGain();
    f.type = 'bandpass'; f.frequency.value = isSmg ? 1600 : 1150;
    g.gain.setValueAtTime(isSmg ? 0.16 : 0.24, now); g.gain.exponentialRampToValueAtTime(0.001, now + (isSmg ? 0.065 : 0.11));
    src.connect(f).connect(g).connect(audio.destination); src.start(now); src.stop(now + 0.12);
  }
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(isSmg ? 280 : 210, now); o.frequency.exponentialRampToValueAtTime(52, now + 0.08);
  g.gain.setValueAtTime(isSmg ? 0.15 : 0.22, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
  o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.1);
}

// Massive low-end explosion boom!
function playExplosion() {
  if (!audio || game.muted) return;
  const now = audio.currentTime;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(110, now); o.frequency.exponentialRampToValueAtTime(24, now + 0.75);
  g.gain.setValueAtTime(0.42, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
  o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.88);
  if (sfx?.nBuf) {
    const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
    const f = audio.createBiquadFilter(), ng = audio.createGain();
    f.type = 'lowpass'; f.frequency.setValueAtTime(920, now); f.frequency.exponentialRampToValueAtTime(110, now + 0.9);
    ng.gain.setValueAtTime(0.38, now); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
    src.connect(f).connect(ng).connect(audio.destination); src.start(now); src.stop(now + 0.98);
  }
}

// Subtle footstep tap while walking/sprinting
function playFootstep(soft = false) {
  if (!audio || game.muted || !sfx?.nBuf) return;
  const now = audio.currentTime;
  const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
  const f = audio.createBiquadFilter(), g = audio.createGain();
  f.type = 'lowpass'; f.frequency.value = soft ? 420 : 780;
  g.gain.setValueAtTime(soft ? 0.032 : 0.045, now);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
  src.connect(f).connect(g).connect(audio.destination); src.start(now); src.stop(now + 0.05);
}

// Dynamic synthesized background music (Coastal Skate-Funk Groove vs. Pinecrest Alpine Chimes)
const musicState = { acc: 0, step: 0 };
function stepMusic(dt, isExplore) {
  if (!audio || game.muted || game.musicMuted || !game.playing || audio.state !== 'running') return;
  const beatDur = isExplore ? 0.44 : 0.138; // 108 BPM 16th-notes in city, gentle calm pulse in mountains
  musicState.acc += dt;
  if (musicState.acc < beatDur) return;
  musicState.acc -= beatDur;
  const st = musicState.step++ % 32;
  const now = audio.currentTime;

  const note = (hz, dur, type = 'sine', vol = 0.04, delay = 0) => {
    const t = now + delay;
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.setValueAtTime(hz, t);
    g.gain.setValueAtTime(0.0005, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + dur + 0.02);
  };

  if (isExplore) {
    // Peaceful Pinecrest Lake acoustic pentatonic harp & warm pad
    const scale = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
    const pat = [0, -1, 2, 4, -1, 5, 4, -1, 3, -1, 2, 1, -1, 4, 2, -1, 5, -1, 7, 5, -1, 4, 2, -1, 1, -1, 2, 4, -1, 2, 0, -1];
    const idx = pat[st];
    if (idx >= 0) note(scale[idx], 1.1, 'sine', 0.036);
    if (st % 8 === 0) {
      const chords = [[130.81, 196.0, 261.63], [174.61, 220.0, 261.63], [146.83, 220.0, 293.66], [196.0, 246.94, 293.66]];
      for (const hz of chords[(st / 8) % 4]) note(hz, 2.8, 'triangle', 0.014);
    }
  } else {
    // Sunny Coastal City Lo-Fi Skate-Funk Groove!
    // Soft kick on 0, 6, 8, 14...
    if (st % 8 === 0 || st % 8 === 6) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(118, now);
      o.frequency.exponentialRampToValueAtTime(42, now + 0.11);
      g.gain.setValueAtTime(0.095, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.14);
    }
    // Crisp lo-fi snare on backbeats (4, 12, 20, 28)
    if (st % 8 === 4 && sfx?.nBuf) {
      const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
      const f = audio.createBiquadFilter(), g = audio.createGain();
      f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 1.1;
      g.gain.setValueAtTime(0.042, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      src.connect(f).connect(g).connect(audio.destination); src.start(now); src.stop(now + 0.1);
    }
    // Shuffle hi-hat on even 16ths
    if (st % 2 === 0 && sfx?.nBuf) {
      const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
      const f = audio.createBiquadFilter(), g = audio.createGain();
      f.type = 'highpass'; f.frequency.value = 6500;
      g.gain.setValueAtTime(st % 4 === 2 ? 0.022 : 0.012, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
      src.connect(f).connect(g).connect(audio.destination); src.start(now); src.stop(now + 0.035);
    }
    // Bouncy funk bassline & warm Rhodes chords (4-bar loop: Fmaj7 -> G6 -> Em7 -> Am7)
    const bass = [87.31, 98.0, 82.41, 110.0];
    const bar = Math.floor(st / 8);
    if (st % 8 === 0 || st % 8 === 3 || st % 8 === 6) {
      note(bass[bar] * (st % 8 === 6 ? 1.5 : 1), 0.24, 'triangle', 0.055);
    }
    if (st % 8 === 0 || st % 8 === 5) {
      const chords = [
        [349.23, 440.0, 523.25], // Fmaj
        [392.0, 493.88, 587.33], // G
        [329.63, 392.0, 493.88], // Em
        [220.0, 329.63, 392.0],  // Am7
      ];
      for (const hz of chords[bar]) note(hz, st % 8 === 0 ? 0.45 : 0.22, 'sine', 0.018);
    }
  }
}

function playIceCreamJingle() {
  if (!audio || game.muted) return;
  // cheerful ice cream truck chimes
  const notes = [523.25, 659.25, 783.99, 659.25, 880, 783.99];
  notes.forEach((hz, idx) => {
    const now = audio.currentTime + idx * 0.13;
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(hz, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.16);
  });
}

function playHorn() {
  if (!audio || game.muted) return;
  const now = audio.currentTime;
  const filt = audio.createBiquadFilter(), g = audio.createGain();
  filt.type = 'lowpass'; filt.frequency.value = 1100;
  g.gain.setValueAtTime(0.001, now);
  g.gain.linearRampToValueAtTime(0.11, now + 0.02);
  g.gain.setValueAtTime(0.11, now + 0.22);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
  filt.connect(g).connect(audio.destination);
  for (const hz of [370, 466.16]) {
    const o = audio.createOscillator();
    o.type = 'sawtooth'; o.frequency.value = hz;
    o.connect(filt); o.start(now); o.stop(now + 0.34);
  }
}

function playCrash(force = 12) {
  if (!audio || game.muted) return;
  const now = audio.currentTime, vol = Math.min(0.24, 0.08 + force * 0.008);
  // low sub thump
  const o = audio.createOscillator(), og = audio.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(115, now);
  o.frequency.exponentialRampToValueAtTime(32, now + 0.18);
  og.gain.setValueAtTime(vol, now); og.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
  o.connect(og).connect(audio.destination); o.start(now); o.stop(now + 0.24);
  // metallic crunch noise
  if (sfx?.nBuf) {
    const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
    const f = audio.createBiquadFilter(), ng = audio.createGain();
    f.type = 'bandpass'; f.frequency.value = 650; f.Q.value = 1.2;
    ng.gain.setValueAtTime(vol * 0.85, now); ng.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    src.connect(f).connect(ng).connect(audio.destination); src.start(now); src.stop(now + 0.2);
  }
}

function playDoor() {
  if (!audio || game.muted) return;
  const now = audio.currentTime;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(105, now);
  o.frequency.exponentialRampToValueAtTime(42, now + 0.09);
  g.gain.setValueAtTime(0.16, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
  o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.12);
}

function playPunch(hit = false) {
  if (!audio || game.muted) return;
  const now = audio.currentTime;
  // quick air whoosh
  if (sfx?.nBuf) {
    const src = audio.createBufferSource(); src.buffer = sfx.nBuf;
    const f = audio.createBiquadFilter(), g = audio.createGain();
    f.type = 'bandpass'; f.frequency.setValueAtTime(hit ? 900 : 1200, now);
    f.frequency.exponentialRampToValueAtTime(320, now + 0.12);
    g.gain.setValueAtTime(hit ? 0.18 : 0.09, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    src.connect(f).connect(g).connect(audio.destination); src.start(now); src.stop(now + 0.14);
  }
  if (hit) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(165, now);
    o.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    g.gain.setValueAtTime(0.26, now); g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    o.connect(g).connect(audio.destination); o.start(now); o.stop(now + 0.17);
  }
}

function sound(f, dur = 0.09, type = 'triangle', vol = 0.12) {
  if (!audio || game.muted) return;
  const o = audio.createOscillator(), g = audio.createGain();
  o.type = type; o.frequency.setValueAtTime(f, audio.currentTime);
  o.frequency.exponentialRampToValueAtTime(f * 0.6, audio.currentTime + dur);
  g.gain.setValueAtTime(vol, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + dur);
  o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
}

// ---------- missions and scoring ----------
function advance(kind, amount = 1, absolute = false) {
  const m = MISSIONS[save.mission];
  if (!m || m[3] !== kind) return;
  save.progress = absolute ? amount : save.progress + amount;
  if (save.progress >= m[2]) {
    save.total += 1000; save.mission++; save.progress = 0;
    toast('Mission complete  +1,000'); sound(880, 0.35);
    const n = MISSIONS[save.mission];
    if (n?.[3] === 'wheels') save.progress = Math.min(save.wheels.length, n[2] - 1);
    persist();
  }
}
function addTrick(name, pts) {
  game.combo += pts; game.mult++; game.names.push(name); if (game.names.length > 4) game.names.shift();
  game.comboT = 1.4;
}
function bank() {
  const got = Math.round(game.combo * Math.max(1, game.mult));
  if (got) {
    save.total += got; toast('+' + got.toLocaleString());
    if (game.contest > 0) { game.contestScore += got; advance('contest', game.contestScore, true); }
    persist();
  }
  game.combo = 0; game.mult = 0; game.names = [];
}

// ---------- procedural tactile textures ----------
let _tex = null;
function getTextures() {
  if (_tex) return _tex;
  const make = (size, draw, isColor = true) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    draw(g, size);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  let seed = 42;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // 1. City clay / stucco / asphalt fine grain + bump
  const worldMap = make(256, (g, s) => {
    g.fillStyle = '#f3f1ed'; g.fillRect(0, 0, s, s);
    // soft organic mottled patches
    for (let i = 0; i < 180; i++) {
      const x = rnd() * s, y = rnd() * s, r = 10 + rnd() * 26;
      const v = 228 + Math.floor(rnd() * 24);
      g.fillStyle = `rgba(${v},${v - 2},${v - 5},0.16)`;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.arc(x + ox, y + oy, r, 0, Math.PI * 2); g.fill();
      }
    }
    // fine tactile stone / plaster speckles
    for (let i = 0; i < 4200; i++) {
      const v = 195 + Math.floor(rnd() * 58);
      g.fillStyle = `rgba(${v},${v - 2},${v - 4},0.22)`;
      g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  }, true);
  const worldBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 240; i++) {
      const x = rnd() * s, y = rnd() * s, r = 6 + rnd() * 18;
      const v = 102 + Math.floor(rnd() * 52);
      g.fillStyle = `rgba(${v},${v},${v},0.22)`;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.arc(x + ox, y + oy, r, 0, Math.PI * 2); g.fill();
      }
    }
    for (let i = 0; i < 5000; i++) {
      const v = 80 + Math.floor(rnd() * 96);
      g.fillStyle = `rgba(${v},${v},${v},0.3)`;
      g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  }, false);

  // 2. Handcrafted smooth clay texture for character & pedestrians
  const clayMap = make(128, (g, s) => {
    g.fillStyle = '#f8f6f2'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 1200; i++) {
      const v = 225 + Math.floor(rnd() * 30);
      g.fillStyle = `rgba(${v},${v - 2},${v - 4},0.22)`;
      g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    // subtle clay sculpt ridges
    g.strokeStyle = 'rgba(210,204,196,0.14)'; g.lineWidth = 1.5;
    for (let i = 0; i < 28; i++) {
      g.beginPath(); g.arc(rnd() * s, rnd() * s, 8 + rnd() * 22, 0, Math.PI * 1.4); g.stroke();
    }
  }, true);
  const clayBump = make(128, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 1600; i++) {
      const v = 105 + Math.floor(rnd() * 46);
      g.fillStyle = `rgba(${v},${v},${v},0.28)`;
      g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  }, false);

  // 3. Brushed metallic car paint + subtle panel sheen
  const carMap = make(128, (g, s) => {
    g.fillStyle = '#f4f4f6'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 1800; i++) {
      const v = 230 + Math.floor(rnd() * 25);
      g.fillStyle = `rgba(${v},${v},${v + 2},0.18)`;
      g.fillRect(rnd() * s, rnd() * s, 1, 1);
    }
    g.fillStyle = 'rgba(180,184,196,0.12)';
    for (let y = 0; y < s; y += 32) g.fillRect(0, y, s, 1);
  }, true);
  const carBump = make(128, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    g.fillStyle = '#686868';
    for (let y = 0; y < s; y += 32) g.fillRect(0, y, s, 1);
    for (let i = 0; i < 900; i++) {
      const v = 118 + Math.floor(rnd() * 20);
      g.fillStyle = `rgba(${v},${v},${v},0.2)`;
      g.fillRect(rnd() * s, rnd() * s, 1, 1);
    }
  }, false);

  // 4. Wood planks & organic grain (cabins, docks, ramps, benches, bridges)
  const woodMap = make(256, (g, s) => {
    g.fillStyle = '#f2ece4'; g.fillRect(0, 0, s, s);
    // plank bands
    for (let y = 0; y < s; y += 32) {
      const shade = 224 + Math.floor(rnd() * 24);
      g.fillStyle = `rgb(${shade},${shade - 6},${shade - 14})`;
      g.fillRect(0, y, s, 32);
      // wood grain fibers
      for (let i = 0; i < 18; i++) {
        const fy = y + 2 + rnd() * 28;
        g.strokeStyle = `rgba(115,82,52,${0.12 + rnd() * 0.16})`;
        g.lineWidth = 0.8 + rnd() * 1.4;
        g.beginPath();
        g.moveTo(0, fy);
        g.bezierCurveTo(s * 0.33, fy + (rnd() - 0.5) * 4, s * 0.66, fy + (rnd() - 0.5) * 4, s, fy);
        g.stroke();
      }
      // plank seam
      g.fillStyle = 'rgba(72,48,28,0.38)';
      g.fillRect(0, y, s, 2);
      // occasional knot
      if (rnd() < 0.5) {
        const kx = 24 + rnd() * (s - 48), ky = y + 16;
        g.strokeStyle = 'rgba(90,58,32,0.28)';
        g.lineWidth = 1.6;
        g.beginPath(); g.ellipse(kx, ky, 10, 4.5, 0, 0, Math.PI * 2); g.stroke();
      }
    }
  }, true);
  const woodBump = make(256, (g, s) => {
    g.fillStyle = '#888888'; g.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 32) {
      for (let i = 0; i < 24; i++) {
        const fy = y + rnd() * 32;
        const v = 100 + Math.floor(rnd() * 60);
        g.strokeStyle = `rgb(${v},${v},${v})`;
        g.lineWidth = 1 + rnd() * 1.5;
        g.beginPath(); g.moveTo(0, fy); g.lineTo(s, fy); g.stroke();
      }
      g.fillStyle = '#303030';
      g.fillRect(0, y, s, 2.5);
    }
  }, false);

  // 5. Lush grass blades & clover meadow
  const grassMap = make(256, (g, s) => {
    g.fillStyle = '#eef4e8'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 200; i++) {
      const x = rnd() * s, y = rnd() * s, r = 8 + rnd() * 20;
      const v = 212 + Math.floor(rnd() * 36);
      g.fillStyle = `rgba(${v - 14},${v},${v - 18},0.28)`;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.arc(x + ox, y + oy, r, 0, Math.PI * 2); g.fill();
      }
    }
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * s, y = rnd() * s;
      const dark = rnd() < 0.5;
      g.strokeStyle = dark ? 'rgba(72,112,56,0.34)' : 'rgba(242,255,222,0.35)';
      g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 4, y - 4 - rnd() * 5); g.stroke();
    }
  }, true);
  const grassBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 3200; i++) {
      const x = rnd() * s, y = rnd() * s;
      const v = 65 + Math.floor(rnd() * 130);
      g.strokeStyle = `rgb(${v},${v},${v})`;
      g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 4, y - 5 - rnd() * 4); g.stroke();
    }
  }, false);

  // 6. Shimmering water ripples & caustics (animated in useFrame!)
  const waterMap = make(256, (g, s) => {
    g.fillStyle = '#e6f6ff'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      const x = rnd() * s, y = rnd() * s, rw = 14 + rnd() * 28, rh = 5 + rnd() * 10;
      g.strokeStyle = i % 2 ? 'rgba(255,255,255,0.48)' : 'rgba(90,155,205,0.28)';
      g.lineWidth = 1.8;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.ellipse(x + ox, y + oy, rw, rh, 0.15, 0, Math.PI * 2); g.stroke();
      }
    }
    for (let i = 0; i < 45; i++) {
      const x = rnd() * s, y = rnd() * s;
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillRect(x, y, 6 + rnd() * 12, 2);
    }
  }, true);
  const waterBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 110; i++) {
      const x = rnd() * s, y = rnd() * s, rw = 12 + rnd() * 24, rh = 5 + rnd() * 9;
      const v = i % 2 ? 175 : 75;
      g.strokeStyle = `rgba(${v},${v},${v},0.45)`;
      g.lineWidth = 3;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.ellipse(x + ox, y + oy, rw, rh, 0.15, 0, Math.PI * 2); g.stroke();
      }
    }
  }, false);

  // 7. Craggy mountain stone & rock strata
  const stoneMap = make(256, (g, s) => {
    g.fillStyle = '#e8e6e4'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 140; i++) {
      const x = rnd() * s, y = rnd() * s, rw = 10 + rnd() * 26, rh = 6 + rnd() * 16;
      const v = 185 + Math.floor(rnd() * 60);
      g.fillStyle = `rgba(${v},${v - 2},${v - 4},0.35)`;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.ellipse(x + ox, y + oy, rw, rh, rnd() * 3, 0, Math.PI * 2); g.fill();
      }
    }
    // rock cracks
    g.strokeStyle = 'rgba(65,62,68,0.28)';
    g.lineWidth = 1.5;
    for (let i = 0; i < 32; i++) {
      let x = rnd() * s, y = rnd() * s;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * 28; y += (rnd() - 0.5) * 20; g.lineTo(x, y); }
      g.stroke();
    }
    for (let i = 0; i < 3200; i++) {
      const v = 135 + Math.floor(rnd() * 115);
      g.fillStyle = `rgba(${v},${v},${v},0.25)`;
      g.fillRect(rnd() * s, rnd() * s, 2, 2);
    }
  }, true);
  const stoneBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 160; i++) {
      const x = rnd() * s, y = rnd() * s, rw = 10 + rnd() * 24, rh = 6 + rnd() * 14;
      const v = 70 + Math.floor(rnd() * 120);
      g.fillStyle = `rgba(${v},${v},${v},0.4)`;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.ellipse(x + ox, y + oy, rw, rh, rnd() * 3, 0, Math.PI * 2); g.fill();
      }
    }
    g.strokeStyle = '#252525'; g.lineWidth = 2;
    for (let i = 0; i < 32; i++) {
      let x = rnd() * s, y = rnd() * s;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 4; k++) { x += (rnd() - 0.5) * 28; y += (rnd() - 0.5) * 20; g.lineTo(x, y); }
      g.stroke();
    }
  }, false);

  // 8. Crisp mountain snow with wind drifts & sparkle
  const snowMap = make(256, (g, s) => {
    g.fillStyle = '#fafcff'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 80; i++) {
      const x = rnd() * s, y = rnd() * s;
      g.strokeStyle = 'rgba(185,212,238,0.28)';
      g.lineWidth = 4 + rnd() * 6;
      g.beginPath(); g.moveTo(x - 24, y); g.quadraticCurveTo(x, y + 6, x + 24, y); g.stroke();
    }
    for (let i = 0; i < 1800; i++) {
      g.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.85)' : 'rgba(205,222,240,0.32)';
      g.fillRect(rnd() * s, rnd() * s, 2, 2);
    }
  }, true);
  const snowBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      const x = rnd() * s, y = rnd() * s;
      g.strokeStyle = i % 2 ? 'rgba(160,160,160,0.4)' : 'rgba(95,95,95,0.35)';
      g.lineWidth = 5;
      g.beginPath(); g.moveTo(x - 24, y); g.quadraticCurveTo(x, y + 6, x + 24, y); g.stroke();
    }
  }, false);

  // 9. Rich layered foliage & pine-needle clusters
  const leavesMap = make(256, (g, s) => {
    g.fillStyle = '#ddebd6'; g.fillRect(0, 0, s, s);
    // soft dappled leaf clusters (shadow & sunlit canopy spots)
    for (let i = 0; i < 220; i++) {
      const x = rnd() * s, y = rnd() * s, r = 6 + rnd() * 14;
      g.fillStyle = i % 3 === 0 ? 'rgba(42,78,38,0.26)' : i % 3 === 1 ? 'rgba(232,250,206,0.28)' : 'rgba(92,135,74,0.22)';
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.arc(x + ox, y + oy, r, 0, Math.PI * 2); g.fill();
      }
    }
    for (let i = 0; i < 1800; i++) {
      const x = rnd() * s, y = rnd() * s, a = rnd() * Math.PI * 2;
      g.strokeStyle = i % 2 ? 'rgba(38,76,36,0.42)' : 'rgba(235,255,212,0.42)';
      g.lineWidth = 2.2;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); g.stroke();
    }
  }, true);
  const leavesBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 200; i++) {
      const x = rnd() * s, y = rnd() * s, r = 5 + rnd() * 12;
      const v = 50 + Math.floor(rnd() * 150);
      g.fillStyle = `rgba(${v},${v},${v},0.45)`;
      for (const ox of [-s, 0, s]) for (const oy of [-s, 0, s]) {
        g.beginPath(); g.arc(x + ox, y + oy, r, 0, Math.PI * 2); g.fill();
      }
    }
    for (let i = 0; i < 1600; i++) {
      const x = rnd() * s, y = rnd() * s, a = rnd() * Math.PI * 2;
      const v = 45 + Math.floor(rnd() * 165);
      g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 2.4;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); g.stroke();
    }
  }, false);

  // 10. Wind-rippled sand (beach & lake shoreline)
  const sandMap = make(256, (g, s) => {
    g.fillStyle = '#f8f2e4'; g.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 16) {
      g.strokeStyle = 'rgba(182,155,112,0.22)'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= s; x += 32) g.lineTo(x, y + Math.sin(x * 0.08 + y) * 3);
      g.stroke();
    }
    for (let i = 0; i < 3600; i++) {
      const v = 195 + Math.floor(rnd() * 58);
      g.fillStyle = `rgba(${v},${v - 8},${v - 20},0.3)`;
      g.fillRect(rnd() * s, rnd() * s, 1.5, 1.5);
    }
  }, true);
  const sandBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 16) {
      g.strokeStyle = 'rgba(155,155,155,0.45)'; g.lineWidth = 4;
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= s; x += 32) g.lineTo(x, y + Math.sin(x * 0.08 + y) * 3);
      g.stroke();
    }
  }, false);

  // 11. Gritty road asphalt
  const asphaltMap = make(256, (g, s) => {
    g.fillStyle = '#e5e3e6'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 6500; i++) {
      const v = 140 + Math.floor(rnd() * 110);
      g.fillStyle = `rgba(${v},${v},${v},0.36)`;
      g.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  }, true);
  const asphaltBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 7000; i++) {
      const v = 50 + Math.floor(rnd() * 155);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(rnd() * s, rnd() * s, 1.5, 1.5);
    }
  }, false);

  // 12. Handcrafted natural brick & weathered mortar courses (city buildings)
  const brickMap = make(256, (g, s) => {
    g.fillStyle = '#cfc8be'; g.fillRect(0, 0, s, s); // warm recessed mortar
    const bh = 22, bw = 48;
    for (let row = 0; row * bh < s; row++) {
      const off = (row % 2) * (bw / 2);
      for (let col = -1; col * bw < s + bw; col++) {
        const v = 212 + Math.floor(rnd() * 38);
        const warm = Math.floor((rnd() - 0.5) * 14);
        g.fillStyle = `rgb(${Math.min(255, v + warm)},${Math.min(255, v - 3)},${Math.max(180, v - 8 - warm)})`;
        g.fillRect(col * bw + off + 2.5, row * bh + 2.5, bw - 5, bh - 5);
      }
    }
    for (let i = 0; i < 2400; i++) {
      const v = 180 + Math.floor(rnd() * 70);
      g.fillStyle = `rgba(${v},${v - 2},${v - 5},0.25)`;
      g.fillRect(rnd() * s, rnd() * s, 2, 2);
    }
  }, true);
  const brickBump = make(256, (g, s) => {
    g.fillStyle = '#383838'; g.fillRect(0, 0, s, s);
    const bh = 22, bw = 48;
    for (let row = 0; row * bh < s; row++) {
      const off = (row % 2) * (bw / 2);
      for (let col = -1; col * bw < s + bw; col++) {
        const v = 148 + Math.floor(rnd() * 44);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(col * bw + off + 2.5, row * bh + 2.5, bw - 5, bh - 5);
      }
    }
  }, false);

  // 13. Brushed titanium + riveted panel seams & racing stripes for the Jetpack
  const jetMap = make(256, (g, s) => {
    const grad = g.createLinearGradient(0, 0, 0, s);
    grad.addColorStop(0, '#eef2f7');
    grad.addColorStop(0.45, '#d5dde8');
    grad.addColorStop(1, '#bcc7d6');
    g.fillStyle = grad; g.fillRect(0, 0, s, s);
    // brushed metal micro-lines
    for (let i = 0; i < 900; i++) {
      const y = rnd() * s;
      const v = 190 + Math.floor(rnd() * 62);
      g.fillStyle = `rgba(${v},${v + 2},${v + 6},0.22)`;
      g.fillRect(0, y, s, 1);
    }
    // bold crimson & gold racing stripe band
    g.fillStyle = '#e04252'; g.fillRect(0, s * 0.24, s, s * 0.14);
    g.fillStyle = '#f5be36'; g.fillRect(0, s * 0.39, s, s * 0.04);
    g.fillStyle = '#2d3142'; g.fillRect(0, s * 0.78, s, s * 0.1);
    // panel seam lines & metallic rivets
    g.strokeStyle = 'rgba(45,50,65,0.45)'; g.lineWidth = 2;
    g.strokeRect(4, 4, s - 8, s - 8);
    g.beginPath(); g.moveTo(0, s * 0.52); g.lineTo(s, s * 0.52); g.stroke();
    for (let x = 16; x < s; x += 28) {
      for (const y of [14, s * 0.52 - 10, s * 0.52 + 10, s - 14]) {
        g.fillStyle = 'rgba(65,72,88,0.55)';
        g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.65)';
        g.beginPath(); g.arc(x - 1, y - 1, 1.2, 0, Math.PI * 2); g.fill();
      }
    }
  }, true);
  const jetBump = make(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 700; i++) {
      const v = 115 + Math.floor(rnd() * 26);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(0, rnd() * s, s, 1);
    }
    g.strokeStyle = '#383838'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, s * 0.52); g.lineTo(s, s * 0.52); g.stroke();
    for (let x = 16; x < s; x += 28) {
      for (const y of [14, s * 0.52 - 10, s * 0.52 + 10, s - 14]) {
        g.fillStyle = '#c8c8c8';
        g.beginPath(); g.arc(x, y, 3.2, 0, Math.PI * 2); g.fill();
      }
    }
  }, false);

  const mats = {
    default: { map: worldMap, bumpMap: worldBump, bumpScale: 0.08, roughness: 0.88, metalness: 0 },
    wood:    { map: woodMap, bumpMap: woodBump, bumpScale: 0.11, roughness: 0.8, metalness: 0.02 },
    grass:   { map: grassMap, bumpMap: grassBump, bumpScale: 0.11, roughness: 0.93, metalness: 0 },
    water:   { map: waterMap, bumpMap: waterBump, bumpScale: 0.065, roughness: 0.16, metalness: 0.14 },
    stone:   { map: stoneMap, bumpMap: stoneBump, bumpScale: 0.125, roughness: 0.88, metalness: 0.04 },
    snow:    { map: snowMap, bumpMap: snowBump, bumpScale: 0.06, roughness: 0.62, metalness: 0.05 },
    leaves:  { map: leavesMap, bumpMap: leavesBump, bumpScale: 0.13, roughness: 0.9, metalness: 0 },
    sand:    { map: sandMap, bumpMap: sandBump, bumpScale: 0.075, roughness: 0.91, metalness: 0 },
    asphalt: { map: asphaltMap, bumpMap: asphaltBump, bumpScale: 0.09, roughness: 0.93, metalness: 0.02 },
    brick:   { map: brickMap, bumpMap: brickBump, bumpScale: 0.115, roughness: 0.86, metalness: 0 },
    metal:   { map: carMap, bumpMap: carBump, bumpScale: 0.028, roughness: 0.34, metalness: 0.78 },
  };

  const threeMats = {};
  for (const [k, m] of Object.entries(mats)) {
    threeMats[k] = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: m.map,
      bumpMap: m.bumpMap,
      bumpScale: m.bumpScale,
      roughness: m.roughness,
      metalness: m.metalness,
      envMapIntensity: k === 'metal' ? 0.95 : k === 'water' ? 0.9 : 0.16,
    });
  }

  _tex = { worldMap, worldBump, clayMap, clayBump, carMap, carBump, waterMap, waterBump, jetMap, jetBump, mats, threeMats };
  return _tex;
}

// ---------- scene (shared GPU geometries & cached clay materials for high FPS!) ----------
const PART_BOX = new THREE.BoxGeometry(1, 1, 1);
const PART_SPHERE = new THREE.SphereGeometry(0.5, 14, 12);
const CLAY_MATS = new Map();
function getClayMat(c) {
  let m = CLAY_MATS.get(c);
  if (!m) {
    const { clayMap, clayBump } = getTextures();
    m = new THREE.MeshStandardMaterial({ color: c, map: clayMap, bumpMap: clayBump, bumpScale: 0.025, roughness: 0.84, envMapIntensity: 0.2 });
    CLAY_MATS.set(c, m);
  }
  return m;
}
const clay = (c) => <primitive object={getClayMat(c)} attach="material" />;
function Part({ p, s, c, r, round, noShadow }) {
  const tiny = noShadow || (s && s[0] < 0.16 && s[1] < 0.16);
  return (
    <mesh
      position={p}
      scale={s}
      rotation={r}
      geometry={round ? PART_SPHERE : PART_BOX}
      material={getClayMat(c)}
      castShadow={!tiny}
      receiveShadow={!tiny}
    />
  );
}

const RIG_NAMES = ['body', 'torso', 'head', 'legL', 'legR', 'shinL', 'shinR', 'armL', 'armR', 'foreL', 'foreR', 'pack', 'eyeL', 'eyeR', 'browL', 'browR', 'mouth', 'mouthO'];

// Procedural skeletal animator for any external humanoid .glb (3ds Max Biped, Mixamo, Rigify, etc.)
function setupHumanoidRig(root) {
  root.updateMatrixWorld(true);
  const bones = [];
  root.traverse((o) => { if (o.isBone || /bip|mixamo|pelvis|hips|spine|thigh|calf|shin|arm|head/i.test(o.name)) bones.push(o); });
  const findBone = (re) => bones.find((b) => re.test(b.name));
  const L = '(?:\\b|_)(?:l|left)(?:\\b|_|(?=upper|fore|thigh|calf|shin|leg|arm|hand|foot))';
  const R = '(?:\\b|_)(?:r|right)(?:\\b|_|(?=upper|fore|thigh|calf|shin|leg|arm|hand|foot))';

  const map = {
    pelvis: findBone(/pelvis|hips/i),
    spine: findBone(/spine1?(_|\b)/i),
    head: findBone(/head/i),
    thighL: findBone(new RegExp(`${L}.*(thigh|upleg|upperleg)|(thigh|upleg).*${L}`, 'i')),
    thighR: findBone(new RegExp(`${R}.*(thigh|upleg|upperleg)|(thigh|upleg).*${R}`, 'i')),
    calfL: findBone(new RegExp(`${L}.*(calf|shin|lowerleg|leg\\b)|(calf|shin).*${L}`, 'i')),
    calfR: findBone(new RegExp(`${R}.*(calf|shin|lowerleg|leg\\b)|(calf|shin).*${R}`, 'i')),
    armL: findBone(new RegExp(`${L}.*(upperarm|arm\\b)|(upperarm).*${L}`, 'i')),
    armR: findBone(new RegExp(`${R}.*(upperarm|arm\\b)|(upperarm).*${R}`, 'i')),
    foreL: findBone(new RegExp(`${L}.*(forearm|lowerarm)|(forearm).*${L}`, 'i')),
    foreR: findBone(new RegExp(`${R}.*(forearm|lowerarm)|(forearm).*${R}`, 'i')),
  };
  if (!map.thighL || !map.thighR) return null;

  const rootWorldQ = root.getWorldQuaternion(new THREE.Quaternion());
  const rootInvQ = rootWorldQ.clone().invert();
  const prep = (bone) => {
    if (!bone || !bone.parent) return null;
    const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    // convert character-local X (pitch/swing), Y (yaw), Z (roll/arm-drop) into bone's parent space
    const toParent = pq.clone().invert().multiply(rootWorldQ);
    return {
      bone,
      restQ: bone.quaternion.clone(),
      axX: new THREE.Vector3(1, 0, 0).applyQuaternion(toParent).normalize(),
      axY: new THREE.Vector3(0, 1, 0).applyQuaternion(toParent).normalize(),
      axZ: new THREE.Vector3(0, 0, 1).applyQuaternion(toParent).normalize(),
    };
  };

  const B = {};
  for (const [k, bone] of Object.entries(map)) B[k] = prep(bone);

  // auto-detect arm extension side so T-pose arms lower naturally toward the hips
  const armSign = (armB, foreB, fallback) => {
    if (!armB || !foreB) return fallback;
    const p1 = armB.bone.getWorldPosition(new THREE.Vector3());
    const p2 = foreB.bone.getWorldPosition(new THREE.Vector3());
    const dir = p2.sub(p1).applyQuaternion(rootInvQ);
    if (Math.abs(dir.x) > Math.abs(dir.y) * 0.7) return dir.x > 0 ? -1 : 1; // T-pose arm
    return 0; // already lowered
  };
  const dropL = armSign(B.armL, B.foreL, -1);
  const dropR = armSign(B.armR, B.foreR, 1);

  const qTmp = new THREE.Quaternion(), q2 = new THREE.Quaternion();
  const pose = (b, rx = 0, ry = 0, rz = 0) => {
    if (!b) return;
    qTmp.identity();
    if (rx) { q2.setFromAxisAngle(b.axX, rx); qTmp.premultiply(q2); }
    if (ry) { q2.setFromAxisAngle(b.axY, ry); qTmp.premultiply(q2); }
    if (rz) { q2.setFromAxisAngle(b.axZ, rz); qTmp.premultiply(q2); }
    b.bone.quaternion.copy(qTmp).multiply(b.restQ);
  };

  let phase = 0;
  return (st, dt) => {
    const spd = st.speed;
    const moving = Math.min(1, spd / 1.4);
    const run = st.sprinting && spd > 3.5 ? 1.25 : 1.0;
    // match leg cycle frequency 1:1 to ground speed (zero foot sliding!)
    const stride = (0.42 + Math.min(0.32, spd * 0.048)) * run;
    const strideLen = Math.max(1.2, 4 * 0.88 * Math.sin(Math.min(1.1, stride)));
    if (spd > 0.08) phase += ((Math.PI * 2 * spd) / strideLen) * dt;
    const w = Math.sin(phase) * moving;
    const wc = Math.cos(phase) * moving;
    const breath = Math.sin(st.time * 2.6) * 0.03;

    if (st.jetpack) {
      // Heroic upright jetpack flight pose: chin up looking ahead, relaxed legs, hands on controls!
      pose(B.thighL, 0.14, 0, 0);
      pose(B.thighR, 0.28, 0, 0);
      pose(B.calfL, 0.28, 0, 0);
      pose(B.calfR, 0.48, 0, 0);
      pose(B.armL, -0.35, 0, dropL * 0.85);
      pose(B.armR, -0.35, 0, dropR * 0.85);
      pose(B.foreL, -0.55, 0, 0);
      pose(B.foreR, -0.55, 0, 0);
      pose(B.spine, -0.04 + breath, -st.steer * 0.12, -st.steer * 0.08);
      pose(B.head, -0.18, -st.steer * 0.32, 0);
    } else if (st.rail) {
      // Dynamic rail grind balance: deep knee bend + arms waving wide side-to-side!
      const bal = Math.sin(st.time * 9.5);
      pose(B.thighL, -0.45, 0, -0.15);
      pose(B.thighR, -0.42, 0, 0.15);
      pose(B.calfL, 0.85, 0, 0);
      pose(B.calfR, 0.82, 0, 0);
      pose(B.armL, -0.15, 0, dropL * (0.18 + bal * 0.28));
      pose(B.armR, -0.15, 0, dropR * (0.18 - bal * 0.28));
      pose(B.foreL, -0.35, 0, 0);
      pose(B.foreR, -0.35, 0, 0);
      pose(B.spine, 0.22, -0.25, bal * 0.18);
      pose(B.head, 0.05, 0.2, -bal * 0.12);
    } else if (!st.grounded) {
      // Explosive mid-air ollie / trick grab pose (knees tucked high, arms flared!)
      const tuck = st.board ? 0.92 : 0.55;
      pose(B.thighL, -tuck, 0, -0.1);
      pose(B.thighR, -tuck * 0.88, 0, 0.1);
      pose(B.calfL, tuck * 1.45, 0, 0);
      pose(B.calfR, tuck * 1.35, 0, 0);
      pose(B.armL, -0.45, 0, dropL * 0.15);
      pose(B.armR, -0.45, 0, dropR * 0.15);
      pose(B.foreL, -0.5, 0, 0);
      pose(B.foreR, -0.5, 0, 0);
      pose(B.spine, 0.28, st.trick ? Math.sin(st.time * 18) * 0.25 : 0, 0);
      pose(B.head, -0.05, -st.steer * 0.3, 0);
    } else if (st.board) {
      // Expressive skating: active foot pushing, carving lean, knee pumping & braking!
      const pump = spd > 0.6 ? Math.sin(st.time * (3.2 + Math.min(3.5, spd * 0.25))) * 0.08 : 0;
      const crouch = Math.min(0.42, 0.16 + spd * 0.018) + pump;
      const pushCycle = st.pushing ? Math.sin(st.time * 7.8) : 0;
      const pushBack = st.pushing ? Math.max(0, pushCycle) : 0;
      const pushFwd = st.pushing ? Math.max(0, -pushCycle) : 0;
      const carve = st.steer * Math.min(1, spd / 4);
      const brake = st.braking ? 1 : 0;

      if (st.pushing) {
        // Real skateboard kick-push: right leg squats on board, left leg kicks pavement backward!
        pose(B.thighL, -0.25 - pushFwd * 0.55 + pushBack * 0.85, 0, -0.14);
        pose(B.calfL, 0.35 + pushFwd * 0.85 + pushBack * 0.35, 0, 0);
        pose(B.thighR, -0.42 - pushBack * 0.15, 0, 0.08);
        pose(B.calfR, 0.72 + pushBack * 0.22, 0, 0);
        pose(B.armL, -pushCycle * 0.72, 0, dropL * 0.55);
        pose(B.armR, pushCycle * 0.72, 0, dropR * 0.55);
        pose(B.foreL, -0.55, 0, 0);
        pose(B.foreR, -0.55, 0, 0);
        pose(B.spine, 0.32 + pushBack * 0.14, -pushCycle * 0.22, -carve * 0.15);
        pose(B.head, -0.15, -carve * 0.35, 0);
      } else {
        // Cruising, carving, pumping & braking stance
        pose(B.thighL, -crouch - 0.12 - brake * 0.2, 0, -0.14);
        pose(B.thighR, -crouch + 0.08 + brake * 0.15, 0, 0.14);
        pose(B.calfL, crouch * 1.65 + 0.12, 0, 0);
        pose(B.calfR, crouch * 1.55 + 0.1, 0, 0);
        const armWave = Math.sin(st.time * 3.4) * 0.08;
        pose(B.armL, -0.18 - brake * 0.4 + carve * 0.2, 0, dropL * (0.38 + armWave - carve * 0.18));
        pose(B.armR, -0.18 - brake * 0.4 - carve * 0.2, 0, dropR * (0.38 - armWave + carve * 0.18));
        pose(B.foreL, -0.42, 0, 0);
        pose(B.foreR, -0.42, 0, 0);
        pose(B.spine, (brake ? -0.12 : crouch * 0.85) + breath, -0.35 - carve * 0.24, -carve * 0.22);
        pose(B.head, -0.08, 0.32 - carve * 0.4, -carve * 0.1);
      }
    } else {
      // grounded walking & sprinting: bend knee on forward swing (wc > 0 for L, wc < 0 for R)
      pose(B.thighL, -w * stride, 0, 0);
      pose(B.thighR, w * stride, 0, 0);
      pose(B.calfL, Math.max(0, wc * 0.95 * moving * run), 0, 0);
      pose(B.calfR, Math.max(0, -wc * 0.95 * moving * run), 0, 0);
      pose(B.armL, w * stride * 0.85, 0, dropL * 1.12);
      pose(B.armR, -w * stride * 0.85, 0, dropR * 1.12);
      pose(B.foreL, spd > 0.4 ? -0.45 * run : -0.15, 0, 0);
      pose(B.foreR, spd > 0.4 ? -0.45 * run : -0.15, 0, 0);
      pose(B.spine, spd > 0.4 ? (st.sprinting ? 0.18 : 0.06) : breath, -w * 0.1, 0);
      pose(B.head, 0, spd < 0.35 ? Math.sin(st.time * 0.85) * 0.25 : -st.steer * 0.3, 0);
    }
    if (st.holding && !st.jetpack) {
      // Both arms raised forward & angled inward to grip the held object!
      pose(B.armL, -1.05, 0.22, dropL * 0.95);
      pose(B.armR, -1.05, -0.22, dropR * 0.95);
      pose(B.foreL, -0.42, 0.18, 0);
      pose(B.foreR, -0.42, -0.18, 0);
    } else if (st.punchT > 0) {
      const pAmt = Math.sin(Math.min(1, st.punchT / 0.26) * Math.PI);
      const isR = st.punchSide > 0;
      pose(B.spine, 0.12 * pAmt, (isR ? -0.42 : 0.42) * pAmt, 0);
      pose(isR ? B.armR : B.armL, -1.55 * pAmt, 0, (isR ? dropR : dropL) * 0.35);
      pose(isR ? B.foreR : B.foreL, -0.15 * pAmt, 0, 0);
      pose(isR ? B.armL : B.armR, -0.55 * pAmt, 0, (isR ? dropL : dropR) * 0.85);
    }
  };
}

function Kid({ rig, look, assets }) {
  const skin = '#efb58f';
  const [deck, shirt, pants, hair] = ['deck', 'shirt', 'pants', 'hair'].map((k) => ITEMS[k][look[k]][1]);
  const set = (k) => (o) => { rig.current[k] = o; };
  const playerGlb = useMemo(() => {
    if (!assets?.player) return null;
    const c = SkeletonUtils.clone(assets.player);
    const named = !!(c.getObjectByName('body') && c.getObjectByName('torso'));
    if (!named) normalizeCharacter(c, 1.82); // auto-scale & ground any external Mixamo/Sketchfab/Blender .glb!
    return c;
  }, [assets?.player]);
  const hasNamedRig = useMemo(() => !!(playerGlb && playerGlb.getObjectByName('body') && playerGlb.getObjectByName('torso')), [playerGlb]);

  useEffect(() => {
    if (!playerGlb) return;
    if (hasNamedRig) {
      for (const k of RIG_NAMES) rig.current[k] = playerGlb.getObjectByName(k) || null;
      rig.current.updateAnim = null;
      return;
    }
    for (const k of RIG_NAMES) if (k !== 'body') rig.current[k] = null;

    // Prefer multi-clip embedded animations (walk/run/idle); otherwise drive humanoid skeleton procedurally!
    const clips = assets?.player_anims || [];
    const hasWalkClip = clips.some((c) => /walk|run|sprint/i.test(c.name));
    if (!hasWalkClip) {
      const humAnim = setupHumanoidRig(playerGlb);
      if (humAnim) { rig.current.updateAnim = humAnim; return; }
    }
    if (!clips.length) { rig.current.updateAnim = null; return; }
    const mixer = new THREE.AnimationMixer(playerGlb);
    const find = (re) => clips.find((c) => re.test(c.name));
    const actions = {
      idle: mixer.clipAction(find(/idle|stand|breath/i) || clips[0]),
      walk: find(/walk/i) ? mixer.clipAction(find(/walk/i)) : null,
      run: find(/run|sprint|jog/i) ? mixer.clipAction(find(/run|sprint|jog/i)) : null,
      jump: find(/jump|air|fall|flip/i) ? mixer.clipAction(find(/jump|air|fall|flip/i)) : null,
      skate: find(/skate|glide|surf|ride/i) ? mixer.clipAction(find(/skate|glide|surf|ride/i)) : null,
    };
    let current = actions.idle;
    current.play();

    rig.current.updateAnim = (st, dt) => {
      let next = actions.idle;
      if (!st.grounded && actions.jump) next = actions.jump;
      else if (st.board && st.speed > 0.6 && actions.skate) next = actions.skate;
      else if (!st.board && st.speed > 4.2 && actions.run) next = actions.run;
      else if (st.speed > 0.45 && (actions.walk || actions.run)) next = actions.walk || actions.run;
      if (next && next !== current) {
        next.reset().fadeIn(0.2).play();
        current.fadeOut(0.2);
        current = next;
      }
      // gently scale playback speed if only 1 clip exists
      if (clips.length === 1) current.timeScale = st.speed > 0.4 ? Math.min(1.6, 0.7 + st.speed * 0.12) : 0.6;
      mixer.update(dt);
    };
    return () => { mixer.stopAllAction(); rig.current.updateAnim = null; };
  }, [playerGlb, hasNamedRig, assets?.player_anims]);

  const leg = (s) => (
    <group ref={set(s < 0 ? 'legL' : 'legR')} position={[s * 0.14, 0.72, 0]}>
      <Part p={[0, -0.17, 0]} s={[0.24, 0.38, 0.27]} c={pants} />
      <group ref={set(s < 0 ? 'shinL' : 'shinR')} position={[0, -0.34, 0]}>
        <Part p={[0, -0.15, 0]} s={[0.26, 0.34, 0.29]} c={pants} />
        <Part p={[0, -0.32, 0.06]} s={[0.23, 0.12, 0.4]} c="#3a3438" />
        <Part p={[0, -0.37, 0.06]} s={[0.25, 0.05, 0.42]} c="#f4efe6" />
      </group>
    </group>
  );
  const arm = (s) => (
    <group ref={set(s < 0 ? 'armL' : 'armR')} position={[s * 0.34, 1.26, 0]}>
      <Part p={[s * 0.02, -0.1, 0]} s={[0.17, 0.24, 0.19]} c={shirt} />
      <group ref={set(s < 0 ? 'foreL' : 'foreR')} position={[s * 0.03, -0.22, 0]}>
        <Part p={[0, -0.14, 0]} s={[0.11, 0.32, 0.12]} c={skin} />
        <Part p={[0, -0.33, 0]} s={[0.15, 0.15, 0.15]} c={skin} round />
      </group>
    </group>
  );
  const tex = useMemo(getTextures, []);
  return (
    <group ref={set('root')}>
      <group ref={set('tilt')}>
        <group ref={set('flyTilt')}>
        {playerGlb ? (
          hasNamedRig ? <primitive object={playerGlb} /> : <group ref={set('body')}><primitive object={playerGlb} /></group>
        ) : (
        <group ref={set('body')}>
          {leg(-1)}{leg(1)}
          <group ref={set('torso')}>
            <Part p={[0, 1.03, 0]} s={[0.54, 0.58, 0.36]} c={shirt} />
            {/* Clay backpack */}
            <group ref={set('pack')} position={[0, 1.04, -0.24]}>
              <Part p={[0, 0, 0]} s={[0.4, 0.44, 0.18]} c="#e8505f" />
              <Part p={[0, -0.06, -0.09]} s={[0.3, 0.22, 0.06]} c="#ffc928" />
            </group>
            {arm(-1)}{arm(1)}
            <Part p={[0, 1.37, 0]} s={[0.16, 0.1, 0.16]} c={skin} />
            {/* Articulated expressive head */}
            <group ref={set('head')} position={[0, 1.42, 0]}>
              <Part p={[0, 0.24, 0]} s={[0.56, 0.54, 0.52]} c={skin} round />
              {/* Ears */}
              <Part p={[-0.27, 0.23, 0]} s={[0.1, 0.14, 0.1]} c={skin} round />
              <Part p={[0.27, 0.23, 0]} s={[0.1, 0.14, 0.1]} c={skin} round />
              {/* Hair */}
              <Part p={[0, 0.37, -0.05]} s={[0.66, 0.42, 0.64]} c={hair} round />
              <Part p={[0, 0.24, -0.13]} s={[0.6, 0.45, 0.42]} c={hair} round />
              <Part p={[0.12, 0.52, 0.12]} s={[0.26, 0.2, 0.3]} c={hair} r={[0.4, 0.5, 0.3]} />
              <Part p={[-0.16, 0.5, -0.05]} s={[0.24, 0.2, 0.26]} c={hair} r={[0.2, 0.2, -0.4]} />
              {/* Rosy clay cheeks */}
              <Part p={[-0.17, 0.17, 0.23]} s={[0.1, 0.06, 0.04]} c="#f08f86" round />
              <Part p={[0.17, 0.17, 0.23]} s={[0.1, 0.06, 0.04]} c="#f08f86" round />
              {/* Blinking eyes */}
              <group ref={set('eyeL')} position={[-0.1, 0.25, 0.245]}>
                <Part p={[0, 0, 0]} s={[0.095, 0.105, 0.03]} c="#fffaf2" />
                <Part p={[0.008, -0.005, 0.015]} s={[0.055, 0.065, 0.025]} c="#2b2024" />
              </group>
              <group ref={set('eyeR')} position={[0.1, 0.25, 0.245]}>
                <Part p={[0, 0, 0]} s={[0.095, 0.105, 0.03]} c="#fffaf2" />
                <Part p={[-0.008, -0.005, 0.015]} s={[0.055, 0.065, 0.025]} c="#2b2024" />
              </group>
              {/* Expressive eyebrows */}
              <group ref={set('browL')} position={[-0.1, 0.335, 0.255]}>
                <Part p={[0, 0, 0]} s={[0.11, 0.032, 0.03]} c={hair} />
              </group>
              <group ref={set('browR')} position={[0.1, 0.335, 0.255]}>
                <Part p={[0, 0, 0]} s={[0.11, 0.032, 0.03]} c={hair} />
              </group>
              {/* Expressive mouth (smile & open excited/surprised O) */}
              <group ref={set('mouth')} position={[0, 0.13, 0.252]}>
                <Part p={[0, 0, 0]} s={[0.13, 0.035, 0.025]} c="#7a3438" />
              </group>
              <group ref={set('mouthO')} position={[0, 0.125, 0.252]} scale={[0.01, 0.01, 0.01]}>
                <Part p={[0, 0, 0]} s={[0.12, 0.11, 0.04]} c="#5c2428" round />
              </group>
            </group>
          </group>
        </group>
        )}
        <group ref={set('jetpack')} visible={false} position={[0, 1.12, -0.36]} rotation={[0.06, 0, 0]}>
          {/* Twin brushed-titanium rocket canisters */}
          {[-0.17, 0.17].map((x, idx) => (
            <group key={x} position={[x, 0, 0]}>
              {/* Main riveted fuel cylinder */}
              <mesh castShadow>
                <cylinderGeometry args={[0.105, 0.118, 0.56, 18]} />
                <meshStandardMaterial map={tex.jetMap} bumpMap={tex.jetBump} bumpScale={0.025} roughness={0.32} metalness={0.55} />
              </mesh>
              {/* Crimson nose dome */}
              <mesh position={[0, 0.28, 0]} castShadow>
                <sphereGeometry args={[0.105, 16, 12]} />
                <meshStandardMaterial color="#e04252" bumpMap={tex.carBump} bumpScale={0.015} roughness={0.28} metalness={0.42} />
              </mesh>
              {/* Gold brass upper & lower collars */}
              <mesh position={[0, 0.24, 0]}>
                <torusGeometry args={[0.108, 0.018, 10, 20]} />
                <meshStandardMaterial color="#f5be36" roughness={0.25} metalness={0.78} />
              </mesh>
              <mesh position={[0, -0.25, 0]}>
                <torusGeometry args={[0.116, 0.018, 10, 20]} />
                <meshStandardMaterial color="#f5be36" roughness={0.25} metalness={0.78} />
              </mesh>
              {/* Dark carbon-steel exhaust bell */}
              <mesh position={[0, -0.32, 0]}>
                <cylinderGeometry args={[0.072, 0.115, 0.14, 16]} />
                <meshStandardMaterial color="#2c2f3b" roughness={0.4} metalness={0.72} />
              </mesh>
              {/* Glowing inner nozzle rim */}
              <mesh position={[0, -0.39, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <ringGeometry args={[0.03, 0.095, 16]} />
                <meshBasicMaterial color="#7ae8ff" side={THREE.DoubleSide} toneMapped={false} />
              </mesh>
              {/* Angled side stabilizer fin */}
              <mesh position={[idx === 0 ? -0.14 : 0.14, -0.08, -0.02]} rotation={[0, 0, idx === 0 ? 0.28 : -0.28]} castShadow>
                <boxGeometry args={[0.12, 0.26, 0.035]} />
                <meshStandardMaterial color="#e04252" map={tex.carMap} roughness={0.35} metalness={0.4} />
              </mesh>
              {/* Vibrant 3-layer animated rocket flames */}
              <group ref={set(idx === 0 ? 'jetFlameL' : 'jetFlameR')} position={[0, -0.4, 0]}>
                <mesh position={[0, -0.28, 0]} rotation={[Math.PI, 0, 0]}>
                  <coneGeometry args={[0.115, 0.58, 10]} />
                  <meshBasicMaterial color="#ff7b1c" transparent opacity={0.88} toneMapped={false} />
                </mesh>
                <mesh position={[0, -0.2, 0]} rotation={[Math.PI, 0, 0]}>
                  <coneGeometry args={[0.072, 0.42, 10]} />
                  <meshBasicMaterial color="#ffe066" toneMapped={false} />
                </mesh>
                <mesh position={[0, -0.11, 0]} rotation={[Math.PI, 0, 0]}>
                  <coneGeometry args={[0.042, 0.24, 8]} />
                  <meshBasicMaterial color="#e0f9ff" toneMapped={false} />
                </mesh>
              </group>
            </group>
          ))}
          {/* Center titanium chassis + glowing cyan reactor core */}
          <mesh position={[0, 0.04, 0.04]} castShadow>
            <boxGeometry args={[0.24, 0.34, 0.14]} />
            <meshStandardMaterial map={tex.jetMap} bumpMap={tex.jetBump} bumpScale={0.02} roughness={0.35} metalness={0.55} />
          </mesh>
          <mesh position={[0, 0.05, -0.04]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.075, 0.075, 0.04, 18]} />
            <meshStandardMaterial color="#2b3040" roughness={0.3} metalness={0.75} />
          </mesh>
          <mesh position={[0, 0.05, -0.062]}>
            <circleGeometry args={[0.055, 18]} />
            <meshBasicMaterial color="#4de8ff" toneMapped={false} />
          </mesh>
          {/* Shoulder harness straps wrapping cleanly to the back/shoulders */}
          {[-0.14, 0.14].map((sx) => (
            <group key={'strap' + sx} position={[sx, 0.16, 0.14]}>
              <mesh rotation={[0.25, 0, 0]}>
                <boxGeometry args={[0.055, 0.045, 0.24]} />
                <meshStandardMaterial color="#2d3142" roughness={0.6} metalness={0.25} />
              </mesh>
            </group>
          ))}
          <pointLight ref={set('jetLight')} position={[0, -0.75, 0]} color="#ff9b3d" intensity={0} distance={12} decay={1.8} />
        </group>
        {/* Equipped 3D GLB Weapon mounted cleanly in character's right hand / shoulder */}
        <group ref={set('weaponRoot')} visible={false} position={[0.32, 1.15, 0.42]}>
          <group ref={set('wPistol')} visible={false} scale={0.38} position={[0, -0.06, 0.08]}>
            {assets?.pistol ? <GlbInstance scene={assets.pistol} /> : <Part p={[0, 0.08, 0.1]} s={[0.1, 0.14, 0.35]} c="#2d313c" />}
          </group>
          <group ref={set('wSmg')} visible={false} scale={0.62} position={[0, -0.08, 0.16]}>
            {assets?.smg ? <GlbInstance scene={assets.smg} /> : <Part p={[0, 0.08, 0.15]} s={[0.12, 0.18, 0.6]} c="#262a34" />}
          </group>
          <group ref={set('wRpg')} visible={false} scale={1.25} position={[0.04, 0.14, 0.06]}>
            {assets?.rpg ? <GlbInstance scene={assets.rpg} /> : <Part p={[0, 0.1, 0]} s={[0.16, 0.16, 1.2]} c="#4f6346" />}
          </group>
          <mesh ref={set('muzzleFlash')} visible={false} position={[0, 0.04, 0.56]}>
            <icosahedronGeometry args={[0.16, 1]} />
            <meshBasicMaterial color="#ffe47a" toneMapped={false} />
          </mesh>
        </group>
        </group>
        <group ref={set('board')}>
          {assets?.skateboard ? (
            <GlbInstance scene={assets.skateboard} />
          ) : (
            <>
              <Part p={[0, 0.13, 0]} s={[0.36, 0.05, 0.98]} c={deck} />
              <Part p={[0, 0.1, 0]} s={[0.36, 0.03, 0.98]} c="#e0a860" />
              <Part p={[0, 0.155, 0.56]} s={[0.34, 0.05, 0.2]} c={deck} r={[-0.3, 0, 0]} />
              <Part p={[0, 0.155, -0.56]} s={[0.34, 0.05, 0.2]} c={deck} r={[0.3, 0, 0]} />
              {[-0.17, 0.17].flatMap((x) => [-0.34, 0.34].map((z) => (
                <mesh key={x + ':' + z} position={[x, 0.055, z]} rotation={[0, 0, Math.PI / 2]} castShadow>
                  <cylinderGeometry args={[0.058, 0.058, 0.08, 16]} />{clay('#f4dfae')}
                </mesh>
              )))}
            </>
          )}
        </group>
      </group>
    </group>
  );
}

function signTexture(s) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = Math.round((512 * s.h) / s.w);
  const g = c.getContext('2d');
  g.fillStyle = s.bg; g.fillRect(0, 0, c.width, c.height);
  let size = c.height * 0.72;
  g.font = `${size}px 'Lilita One', 'Arial Black', sans-serif`;
  size *= Math.min(1, (c.width * 0.86) / g.measureText(s.text).width);
  g.font = `${size}px 'Lilita One', 'Arial Black', sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
  g.translate(c.width / 2, c.height / 2);
  if (s.graffiti) { g.rotate(-0.07); g.strokeStyle = '#3b2f45'; g.lineWidth = 24; g.strokeText(s.text, 0, 0); }
  g.fillStyle = s.fg; g.fillText(s.text, 0, size * 0.04);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const BILLBOARD_PATHS = {
  car_ad: 'assets/billboards/car_ad.svg',
  engine_oil: 'assets/billboards/engine_oil.svg',
  cold_brew: 'assets/billboards/cold_brew.svg',
  tires_ad: 'assets/billboards/tires_ad.svg',
};

function Billboards({ billboards }) {
  const [textures, setTextures] = useState({});
  useEffect(() => {
    if (!billboards?.length || location.protocol === 'file:') return;
    const loader = new THREE.TextureLoader();
    const bust = '?v=' + Date.now();
    const loaded = {};
    let alive = true;
    Promise.all(Object.entries(BILLBOARD_PATHS).map(async ([k, url]) => {
      try {
        const t = await loader.loadAsync(url + bust);
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        loaded[k] = t;
      } catch {}
    })).then(() => { if (alive) setTextures({ ...loaded }); });
    return () => { alive = false; };
  }, [billboards]);
  if (!billboards?.length) return null;
  return billboards.map((b, i) => {
    const tex = textures[b.img];
    return (
      <group key={'bb' + i} position={[b.x, b.y, b.z]} rotation={[0, b.ry, 0]}>
        {(b.both ? [0, Math.PI] : [0]).map((r) => (
          <mesh key={r} rotation={[0, r, 0]} position={[0, 0, r ? -0.32 : 0.32]}>
            <planeGeometry args={[b.w, b.h]} />
            {tex ? (
              <meshBasicMaterial map={tex} toneMapped={false} />
            ) : (
              <meshStandardMaterial color="#f5d5a8" roughness={0.6} />
            )}
          </mesh>
        ))}
      </group>
    );
  });
}

function Signs({ signs }) {
  const tex = useMemo(() => signs.map(signTexture), [signs]);
  return signs.map((s, i) => (
    <group key={i} position={[s.x, s.y, s.z]} rotation={[0, s.ry, 0]}>
      {(s.both ? [0, Math.PI] : [0]).map((r) => (
        <mesh key={r} rotation={[0, r, 0]} position={[0, 0, r ? -0.02 : 0.02]}>
          <planeGeometry args={[s.w, s.h]} /><meshBasicMaterial map={tex[i]} toneMapped={false} />
        </mesh>
      ))}
    </group>
  ));
}

function placeCar(c) {
  if (!c.pts || c.pts.length < 2) return;
  let d = c.s;
  const n = c.pts.length;
  for (let i = 0; i < n; i++) {
    const a = c.pts[i], b = c.pts[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.001) continue;
    if (d <= len || i === n - 1) {
      c.x = a[0] + ((b[0] - a[0]) * d) / len; c.z = a[1] + ((b[1] - a[1]) * d) / len;
      c.ry = Math.atan2(b[0] - a[0], b[1] - a[1]);
      return;
    }
    d -= len;
  }
}

// One instanced mesh for all streetlamp glow bulbs at dusk/night
function LampGlows({ lamps, matRef }) {
  const meshRef = useRef();
  useEffect(() => {
    const m = meshRef.current;
    if (!m) return;
    const dummy = new THREE.Object3D();
    lamps.forEach((l, i) => {
      dummy.position.set(l.x, l.y, l.z);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  }, [lamps]);
  return (
    <instancedMesh ref={meshRef} args={[null, null, lamps.length]} frustumCulled={false}>
      <sphereGeometry args={[0.38, 6, 6]} />
      <meshBasicMaterial ref={matRef} color="#ffe39a" transparent opacity={0} depthWrite={false} fog={false} />
    </instancedMesh>
  );
}

// pedestrians walk around their block, other skaters lap the park
function makePeople(paths) {
  const shirts = ['#e8606a', '#f5b72c', '#5fa9d6', '#8cc453', '#a77bc4', '#f6f0e4', '#e8804a', '#4fb3a5'];
  const pants = ['#2f56a8', '#4a4752', '#cbae7e', '#3a4a5e', '#6b4f45', '#526658'];
  const hairs = ['#5b3a2a', '#26222a', '#c4642d', '#d9a441', '#7d5238', '#4a332c'];
  const skins = ['#efb58f', '#e0a27b', '#c6865e', '#f5c7a6', '#9f6544'];
  const hats = ['none', 'cap', 'beanie', 'none', 'sunhat', 'none'];
  const extras = ['none', 'pack', 'scarf', 'glasses', 'none', 'pack'];
  const out = [];
  paths.forEach((p, i) => {
    if (i % 2 === 0) {
      out.push({
        ...p, t: (i * 0.37) % 1, speed: 1.3 + (i % 5) * 0.12, skate: false,
        c: shirts[i % shirts.length], pants: pants[i % pants.length],
        hair: hairs[i % hairs.length], skin: skins[i % skins.length],
        hairStyle: i % 4, hat: hats[i % hats.length], extra: extras[i % extras.length],
        accent: shirts[(i + 3) % shirts.length], shoe: i % 2 ? '#3a3438' : '#d95b5b',
        rig: {},
      });
    }
  });
  [[78, 8, 14], [100, 4, 9], [64, 10, 8]].forEach(([cx, cz, r], i) => out.push({
    cx, cz, r, t: i / 3, speed: 5 + i, skate: true,
    c: shirts[i + 1], pants: pants[(i + 2) % pants.length],
    hair: hairs[i % hairs.length], skin: skins[(i + 1) % skins.length],
    hairStyle: i % 3, hat: i === 0 ? 'cap' : 'beanie', extra: 'pack',
    accent: '#ffc928', shoe: '#2f2b33', rig: {},
  }));
  return out;
}
function loopPos(n, v, terrainY) {
  if (n.skate) {
    const a = n.t * Math.PI * 2;
    const x = n.cx + Math.cos(a) * n.r, z = n.cz + Math.sin(a) * n.r;
    v.set(x, (terrainY ? terrainY(x, z) : 0) + 0.05, z);
    return -a;
  }
  const side = Math.floor(n.t * 4) % 4, u = ((n.t * 4) % 1) * 2 - 1, r = n.r;
  const P = [[u * r, -r], [r, u * r], [-u * r, r], [-r, -u * r]][side];
  const x = n.cx + P[0], z = n.cz + P[1];
  v.set(x, (terrainY ? terrainY(x, z) : 0) + 0.33, z);
  return [Math.PI / 2, 0, -Math.PI / 2, Math.PI][side];
}

// Detailed articulated clay NPC modeled after the main character (Kid)
function DetailedNpc({ spec, rigObj }) {
  const { shirt, pants, hair, skin, hairStyle = 0, hat = 'none', extra = 'none', accent = '#ffc928', shoe = '#3a3438' } = spec;
  const set = (k) => (o) => { if (rigObj) rigObj[k] = o; };
  const leg = (s) => (
    <group ref={set(s < 0 ? 'legL' : 'legR')} position={[s * 0.135, 0.72, 0]}>
      <Part p={[0, -0.17, 0]} s={[0.23, 0.37, 0.25]} c={pants} />
      <group ref={set(s < 0 ? 'shinL' : 'shinR')} position={[0, -0.34, 0]}>
        <Part p={[0, -0.15, 0]} s={[0.24, 0.33, 0.27]} c={pants} />
        <Part p={[0, -0.32, 0.05]} s={[0.22, 0.12, 0.38]} c={shoe} />
        <Part p={[0, -0.37, 0.05]} s={[0.24, 0.045, 0.4]} c="#f4efe6" />
      </group>
    </group>
  );
  const arm = (s) => (
    <group ref={set(s < 0 ? 'armL' : 'armR')} position={[s * 0.33, 1.25, 0]}>
      <Part p={[s * 0.02, -0.1, 0]} s={[0.16, 0.24, 0.18]} c={shirt} />
      <group ref={set(s < 0 ? 'foreL' : 'foreR')} position={[s * 0.02, -0.22, 0]}>
        <Part p={[0, -0.14, 0]} s={[0.105, 0.31, 0.115]} c={skin} />
        <Part p={[0, -0.32, 0]} s={[0.14, 0.14, 0.14]} c={skin} round />
      </group>
    </group>
  );
  return (
    <group ref={set('body')}>
      {leg(-1)}{leg(1)}
      <group ref={set('torso')}>
        {/* Shirt / jacket + subtle chest stripe & collar */}
        <Part p={[0, 1.03, 0]} s={[0.52, 0.57, 0.34]} c={shirt} />
        <Part p={[0, 1.04, 0.172]} s={[0.525, 0.1, 0.02]} c={accent} />
        <Part p={[0, 1.31, 0]} s={[0.26, 0.07, 0.26]} c="#f6f0e4" />
        {/* Optional accessories */}
        {extra === 'pack' && (
          <group position={[0, 1.04, -0.23]}>
            <Part p={[0, 0, 0]} s={[0.38, 0.42, 0.16]} c={accent} />
            <Part p={[0, -0.05, -0.08]} s={[0.28, 0.2, 0.05]} c="#4a4752" />
          </group>
        )}
        {extra === 'scarf' && (
          <group position={[0, 1.33, 0]}>
            <Part p={[0, 0, 0]} s={[0.34, 0.11, 0.34]} c={accent} />
            <Part p={[0.12, -0.15, 0.16]} s={[0.1, 0.28, 0.06]} c={accent} />
          </group>
        )}
        {extra === 'apron' && (
          <Part p={[0, 0.88, 0.18]} s={[0.42, 0.56, 0.04]} c="#fff8ee" />
        )}
        {arm(-1)}{arm(1)}
        <Part p={[0, 1.37, 0]} s={[0.15, 0.1, 0.15]} c={skin} />
        {/* Articulated expressive head */}
        <group ref={set('head')} position={[0, 1.42, 0]}>
          <Part p={[0, 0.23, 0]} s={[0.54, 0.52, 0.5]} c={skin} round />
          {/* Ears */}
          <Part p={[-0.26, 0.22, 0]} s={[0.095, 0.13, 0.095]} c={skin} round />
          <Part p={[0.26, 0.22, 0]} s={[0.095, 0.13, 0.095]} c={skin} round />
          {/* Sculpted hairstyles */}
          <Part p={[0, 0.36, -0.05]} s={[0.63, 0.39, 0.6]} c={hair} round />
          <Part p={[0, 0.23, -0.13]} s={[0.57, 0.43, 0.4]} c={hair} round />
          {hairStyle === 0 && (
            <>
              <Part p={[0.12, 0.5, 0.1]} s={[0.24, 0.18, 0.28]} c={hair} r={[0.4, 0.5, 0.3]} />
              <Part p={[-0.15, 0.48, -0.04]} s={[0.22, 0.18, 0.24]} c={hair} r={[0.2, 0.2, -0.4]} />
            </>
          )}
          {hairStyle === 1 && (
            <Part p={[0, 0.26, -0.32]} s={[0.24, 0.24, 0.24]} c={hair} round />
          )}
          {hairStyle === 2 && (
            <>
              <Part p={[0, 0.48, 0]} s={[0.56, 0.26, 0.54]} c={hair} round />
              <Part p={[-0.22, 0.36, 0.04]} s={[0.22, 0.22, 0.22]} c={hair} round />
              <Part p={[0.22, 0.36, 0.04]} s={[0.22, 0.22, 0.22]} c={hair} round />
            </>
          )}
          {/* Hats */}
          {hat === 'cap' && (
            <group position={[0, 0.44, 0]}>
              <Part p={[0, 0, 0]} s={[0.58, 0.24, 0.58]} c={accent} round />
              <Part p={[0, -0.05, 0.26]} s={[0.42, 0.06, 0.26]} c={accent} />
            </group>
          )}
          {hat === 'beanie' && (
            <group position={[0, 0.45, -0.02]}>
              <Part p={[0, 0, 0]} s={[0.6, 0.32, 0.6]} c={accent} round />
              <Part p={[0, 0.18, 0]} s={[0.15, 0.15, 0.15]} c="#fff6ea" round />
            </group>
          )}
          {hat === 'sunhat' && (
            <group position={[0, 0.46, 0]}>
              <Part p={[0, 0, 0]} s={[0.92, 0.07, 0.92]} c="#e8c884" round />
              <Part p={[0, 0.1, 0]} s={[0.52, 0.22, 0.52]} c="#e8c884" round />
              <Part p={[0, 0.04, 0]} s={[0.55, 0.07, 0.55]} c={accent} round />
            </group>
          )}
          {hat === 'ranger' && (
            <group position={[0, 0.46, 0]}>
              <Part p={[0, 0, 0]} s={[0.88, 0.07, 0.88]} c="#6b5139" round />
              <Part p={[0, 0.12, 0]} s={[0.48, 0.24, 0.48]} c="#7d5f43" round />
              <Part p={[0, 0.04, 0]} s={[0.51, 0.06, 0.51]} c="#f5be36" round />
            </group>
          )}
          {/* Rosy clay cheeks */}
          <Part p={[-0.16, 0.16, 0.22]} s={[0.095, 0.055, 0.04]} c="#f08f86" round />
          <Part p={[0.16, 0.16, 0.22]} s={[0.095, 0.055, 0.04]} c="#f08f86" round />
          {/* Detailed eyes */}
          <group position={[-0.095, 0.24, 0.238]}>
            <Part p={[0, 0, 0]} s={[0.09, 0.1, 0.03]} c="#fffaf2" />
            <Part p={[0.007, -0.005, 0.015]} s={[0.05, 0.06, 0.025]} c="#2b2024" />
          </group>
          <group position={[0.095, 0.24, 0.238]}>
            <Part p={[0, 0, 0]} s={[0.09, 0.1, 0.03]} c="#fffaf2" />
            <Part p={[-0.007, -0.005, 0.015]} s={[0.05, 0.06, 0.025]} c="#2b2024" />
          </group>
          {/* Optional glasses */}
          {extra === 'glasses' && (
            <group position={[0, 0.24, 0.255]}>
              <Part p={[-0.1, 0, 0]} s={[0.13, 0.09, 0.02]} c="#2d2a3a" />
              <Part p={[0.1, 0, 0]} s={[0.13, 0.09, 0.02]} c="#2d2a3a" />
              <Part p={[0, 0.01, 0]} s={[0.08, 0.025, 0.02]} c="#2d2a3a" />
            </group>
          )}
          {/* Eyebrows */}
          <Part p={[-0.095, 0.32, 0.246]} s={[0.105, 0.03, 0.028]} c={hair} />
          <Part p={[0.095, 0.32, 0.246]} s={[0.105, 0.03, 0.028]} c={hair} />
          {/* Smile & surprised 'O' mouth */}
          <group ref={set('mouth')} position={[0, 0.125, 0.244]}>
            <Part p={[0, 0, 0]} s={[0.12, 0.032, 0.024]} c="#7a3438" />
          </group>
          <group ref={set('mouthO')} position={[0, 0.12, 0.244]} scale={[0.01, 0.01, 0.01]}>
            <Part p={[0, 0, 0]} s={[0.11, 0.1, 0.038]} c="#5c2428" round />
          </group>
        </group>
      </group>
    </group>
  );
}

function Person({ n, refFn, assets }) {
  const spec = useMemo(() => ({
    shirt: n.c, pants: n.pants || '#4c5578', hair: n.hair || '#4a332c', skin: n.skin || '#d99a78',
    hairStyle: n.hairStyle || 0, hat: n.hat || 'none', extra: n.extra || 'none',
    accent: n.accent || '#ffc928', shoe: n.shoe || '#3a3438',
  }), [n]);
  return (
    <group ref={refFn}>
      <DetailedNpc spec={spec} rigObj={n.rig} />
      {n.skate && (assets?.skateboard ? <GlbInstance scene={assets.skateboard} /> : <Part p={[0, 0.02, 0]} s={[0.34, 0.07, 1]} c="#e8606a" />)}
    </group>
  );
}

const VILLAGER_STYLE = {
  barnaby: { hairStyle: 2, hat: 'beanie', extra: 'scarf', accent: '#f5be36', shoe: '#5c3c24' },
  mina:    { hairStyle: 1, hat: 'sunhat', extra: 'none', accent: '#3fa9cf', shoe: '#4a3c32' },
  clara:   { hairStyle: 1, hat: 'none', extra: 'apron', accent: '#fff4e0', shoe: '#6b4738' },
  toby:    { hairStyle: 0, hat: 'cap', extra: 'pack', accent: '#e8804a', shoe: '#3f5242' },
  gideon:  { hairStyle: 0, hat: 'beanie', extra: 'scarf', accent: '#c44b48', shoe: '#4a3325' },
  willow:  { hairStyle: 2, hat: 'none', extra: 'glasses', accent: '#d6a4f0', shoe: '#52405e' },
  finn:    { hairStyle: 0, hat: 'ranger', extra: 'pack', accent: '#d99e38', shoe: '#4d3a2b' },
};

function Villager({ v, refFn, markerRefFn }) {
  if (!v.rig) v.rig = {};
  const spec = useMemo(() => ({
    shirt: v.shirt, pants: v.pants, hair: v.hair, skin: v.skin,
    ...(VILLAGER_STYLE[v.id] || {}),
  }), [v]);
  return (
    <group ref={refFn} position={[v.x, v.y, v.z]} rotation={[0, v.ry, 0]}>
      <DetailedNpc spec={spec} rigObj={v.rig} />
      {/* floating chat indicator */}
      <group ref={markerRefFn} position={[0, 2.38, 0]}>
        <mesh>
          <octahedronGeometry args={[0.18, 0]} />
          <meshBasicMaterial color="#ffe066" toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

function Campfire({ cf, flameRefFn, lightRefFn }) {
  return (
    <group position={[cf.x, cf.y, cf.z]}>
      <mesh ref={flameRefFn} position={[0, 0.32, 0]}>
        <coneGeometry args={[0.46, 0.95, 7]} />
        <meshBasicMaterial color="#ff932b" toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.22, 0]}>
        <coneGeometry args={[0.26, 0.55, 6]} />
        <meshBasicMaterial color="#ffe570" toneMapped={false} />
      </mesh>
      <pointLight ref={lightRefFn} position={[0, 1.1, 0]} color="#ff9c42" intensity={8} distance={14} decay={1.6} />
    </group>
  );
}

function FlockOfBirds({ isExplore }) {
  const birds = useMemo(() => {
    const spots = isExplore
      ? [
          [55, 22, -5, 36], [42, 34, 12, 48], [-15, 26, -28, 32],
          [-55, 32, -55, 38], [20, 44, 30, 52], [75, 28, -20, 42],
        ]
      : [
          [138, 19, 55, 34], [148, 25, -30, 44], [95, 22, 10, 32],
          [120, 32, -230, 38], [-60, 46, -40, 58], [160, 20, 120, 42],
          [-150, 56, 30, 62], [20, 34, 320, 54],
        ];
    const out = [];
    spots.forEach(([cx, y, cz, rad], si) => {
      const count = isExplore ? 2 : 2 + (si % 2);
      for (let k = 0; k < count; k++) {
        out.push({
          cx: cx + (k - 0.5) * 6,
          cz: cz + (k - 0.5) * 5,
          y: y + k * 2.4,
          rad: rad + k * 5,
          speed: (isExplore ? 0.22 : 0.28) + ((si + k) % 4) * 0.04,
          phase: (si * 1.3 + k * 1.9) % (Math.PI * 2),
          dir: (si % 2 === 0) ? 1 : -1,
          scale: isExplore ? (1.15 + (k % 2) * 0.25) : (0.85 + (k % 2) * 0.18),
        });
      }
    });
    return out;
  }, [isExplore]);

  const groupRefs = useRef([]);
  const wingLRefs = useRef([]);
  const wingRRefs = useRef([]);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    for (let i = 0; i < birds.length; i++) {
      const b = birds[i];
      const g = groupRefs.current[i];
      if (!g) continue;
      const a = b.phase + t * b.speed * b.dir;
      const x = b.cx + Math.cos(a) * b.rad;
      const z = b.cz + Math.sin(a) * b.rad * 0.78;
      const y = b.y + Math.sin(t * 0.7 + b.phase) * 2.2;
      const dx = -Math.sin(a) * b.rad * b.dir;
      const dz = Math.cos(a) * b.rad * 0.78 * b.dir;
      g.position.set(x, y, z);
      g.rotation.order = 'YXZ';
      g.rotation.set(0, Math.atan2(dx, dz), -b.dir * 0.24);
      // Alternate active flapping bursts with smooth soaring glides!
      const glide = Math.sin(t * 0.55 + b.phase) > 0.25 ? 0.12 : 1.0;
      const flap = Math.sin(t * 11.5 + i * 1.7) * 0.58 * glide + 0.08;
      const wl = wingLRefs.current[i], wr = wingRRefs.current[i];
      if (wl) wl.rotation.z = flap;
      if (wr) wr.rotation.z = -flap;
    }
  });

  const bodyCol = isExplore ? '#6e4c36' : '#f8f9fc';
  const wingCol = isExplore ? '#593b28' : '#e6ebf2';
  const tipCol = isExplore ? '#3a261a' : '#5b6678';
  const beakCol = '#f5a623';

  return (
    <group>
      {birds.map((b, i) => (
        <group key={i} ref={(o) => (groupRefs.current[i] = o)} scale={b.scale}>
          {/* Bird body, head, tail & beak */}
          <Part p={[0, 0, 0]} s={[0.26, 0.22, 0.72]} c={bodyCol} noShadow />
          <Part p={[0, 0.08, 0.36]} s={[0.2, 0.2, 0.24]} c={isExplore ? '#f4f0e8' : bodyCol} round noShadow />
          <Part p={[0, 0.06, 0.52]} s={[0.08, 0.07, 0.18]} c={beakCol} noShadow />
          <Part p={[0, 0.02, -0.45]} s={[0.32, 0.05, 0.28]} c={tipCol} noShadow />
          {/* Left flapping wing */}
          <group ref={(o) => (wingLRefs.current[i] = o)} position={[-0.12, 0.05, 0.02]}>
            <Part p={[-0.38, 0, 0]} s={[0.76, 0.055, 0.32]} c={wingCol} noShadow />
            <Part p={[-0.84, -0.02, -0.04]} s={[0.34, 0.045, 0.24]} c={tipCol} noShadow />
          </group>
          {/* Right flapping wing */}
          <group ref={(o) => (wingRRefs.current[i] = o)} position={[0.12, 0.05, 0.02]}>
            <Part p={[0.38, 0, 0]} s={[0.76, 0.055, 0.32]} c={wingCol} noShadow />
            <Part p={[0.84, -0.02, -0.04]} s={[0.34, 0.045, 0.24]} c={tipCol} noShadow />
          </group>
        </group>
      ))}
    </group>
  );
}

function PickableProp({ pr, refFn, assets }) {
  return (
    <group ref={refFn} position={[pr.x, pr.y, pr.z]} rotation={[pr.rx, pr.ry, pr.rz]}>
      {pr.type === 'jerrycan' && (
        assets?.jerrycan ? <group scale={0.58}><GlbInstance scene={assets.jerrycan} /></group> : (
          <Part p={[0, 0.28, 0]} s={[0.36, 0.52, 0.22]} c="#d93232" />
        )
      )}
      {pr.type === 'ammocrate' && (
        assets?.ammo_crate ? <group scale={0.68}><GlbInstance scene={assets.ammo_crate} /></group> : (
          <Part p={[0, 0.24, 0]} s={[0.54, 0.44, 0.36]} c="#4f6644" />
        )
      )}
      {pr.type === 'cone' && (
        <>
          <Part p={[0, 0.04, 0]} s={[0.46, 0.08, 0.46]} c="#2f2b33" />
          <mesh position={[0, 0.38, 0]} castShadow>
            <coneGeometry args={[0.18, 0.66, 12]} />
            {clay('#f26a21')}
          </mesh>
          <mesh position={[0, 0.42, 0]}>
            <cylinderGeometry args={[0.09, 0.125, 0.14, 12]} />
            {clay('#fbf7f0')}
          </mesh>
        </>
      )}
      {pr.type === 'beachball' && (
        <group position={[0, 0.28, 0]}>
          <Part p={[0, 0, 0]} s={[0.56, 0.56, 0.56]} c="#fbf7f0" round />
          <Part p={[0, 0, 0]} s={[0.57, 0.22, 0.57]} c="#e8505f" round />
          <Part p={[0, 0, 0]} s={[0.22, 0.57, 0.57]} c="#3fa9cf" round />
          <Part p={[0, 0.27, 0]} s={[0.14, 0.06, 0.14]} c="#f5b72c" round noShadow />
        </group>
      )}
      {pr.type === 'basketball' && (
        <group position={[0, 0.22, 0]}>
          <Part p={[0, 0, 0]} s={[0.44, 0.44, 0.44]} c="#e8742c" round />
          <Part p={[0, 0, 0]} s={[0.45, 0.04, 0.45]} c="#2d2624" round noShadow />
          <Part p={[0, 0, 0]} s={[0.04, 0.45, 0.45]} c="#2d2624" round noShadow />
        </group>
      )}
      {pr.type === 'crate' && (
        <>
          <Part p={[0, 0.28, 0]} s={[0.56, 0.56, 0.56]} c="#c48a52" />
          <Part p={[0, 0.28, 0]} s={[0.58, 0.1, 0.58]} c="#8f5d38" />
          <Part p={[0, 0.52, 0]} s={[0.58, 0.08, 0.58]} c="#8f5d38" />
          <Part p={[0, 0.04, 0]} s={[0.58, 0.08, 0.58]} c="#8f5d38" />
        </>
      )}
      {pr.type === 'trashcan' && (
        <>
          <mesh position={[0, 0.34, 0]} castShadow>
            <cylinderGeometry args={[0.24, 0.2, 0.68, 14]} />
            <meshStandardMaterial color="#a6b0bf" roughness={0.26} metalness={0.85} envMapIntensity={1.4} />
          </mesh>
          <mesh position={[0, 0.69, 0]} castShadow>
            <cylinderGeometry args={[0.26, 0.26, 0.08, 14]} />
            <meshStandardMaterial color="#838e9e" roughness={0.22} metalness={0.88} envMapIntensity={1.4} />
          </mesh>
          <mesh position={[0, 0.76, 0]}>
            <boxGeometry args={[0.16, 0.05, 0.05]} />
            <meshStandardMaterial color="#5c6573" roughness={0.25} metalness={0.9} envMapIntensity={1.4} />
          </mesh>
        </>
      )}
      {pr.type === 'lantern' && (
        <>
          <Part p={[0, 0.05, 0]} s={[0.26, 0.1, 0.26]} c="#4a382b" />
          <mesh position={[0, 0.22, 0]}>
            <cylinderGeometry args={[0.11, 0.11, 0.26, 10]} />
            <meshBasicMaterial color="#ffe89c" toneMapped={false} />
          </mesh>
          <Part p={[0, 0.38, 0]} s={[0.28, 0.08, 0.28]} c="#4a382b" />
          <pointLight position={[0, 0.25, 0]} color="#ffcf70" intensity={3.5} distance={9} decay={1.8} />
        </>
      )}
      {pr.type === 'log' && (
        <mesh position={[0, 0.14, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.14, 0.15, 0.74, 10]} />
          {clay('#8f5d38')}
        </mesh>
      )}
      {pr.type === 'bucket' && (
        <>
          <mesh position={[0, 0.22, 0]} castShadow>
            <cylinderGeometry args={[0.22, 0.17, 0.44, 12]} />
            {clay('#a87246')}
          </mesh>
          <mesh position={[0, 0.34, 0]}>
            <cylinderGeometry args={[0.225, 0.22, 0.05, 12]} />
            {clay('#4a4752')}
          </mesh>
        </>
      )}
      {pr.type === 'basket' && (
        <>
          <Part p={[0, 0.18, 0]} s={[0.52, 0.32, 0.38]} c="#c99559" />
          <Part p={[0, 0.35, 0]} s={[0.54, 0.08, 0.4]} c="#e0525c" />
          <Part p={[0, 0.46, 0]} s={[0.06, 0.22, 0.36]} c="#8f5d38" noShadow />
        </>
      )}
      {pr.type === 'pumpkin' && (
        <>
          <Part p={[0, 0.22, 0]} s={[0.48, 0.4, 0.48]} c="#e87a24" round />
          <Part p={[0, 0.44, 0]} s={[0.08, 0.12, 0.08]} c="#4d7a3c" noShadow />
        </>
      )}
    </group>
  );
}

// Live Animated 3D Ocean Waves with rolling swells, shallow-to-deep color gradient & foamy crests!
function OceanWaves({ coastX, tex }) {
  const NX = 52, NZ = 68;
  const X0 = 132, X1 = 580, Z0 = -345, Z1 = 455;
  const { geo, shore } = useMemo(() => {
    const count = (NX + 1) * (NZ + 1);
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const sh = new Float32Array(count);
    const idx = [];
    for (let iz = 0; iz <= NZ; iz++) {
      const z = Z0 + ((Z1 - Z0) * iz) / NZ;
      const sx = coastX ? coastX(z) : 162;
      for (let ix = 0; ix <= NX; ix++) {
        const x = X0 + ((X1 - X0) * ix) / NX;
        const id = iz * (NX + 1) + ix;
        pos[id * 3] = x; pos[id * 3 + 1] = -0.05; pos[id * 3 + 2] = z;
        uv[id * 2] = x * 0.045; uv[id * 2 + 1] = z * 0.045;
        sh[id] = x - sx;
      }
    }
    for (let iz = 0; iz < NZ; iz++) {
      for (let ix = 0; ix < NX; ix++) {
        const a = iz * (NX + 1) + ix, b = a + 1, c = a + NX + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return { geo: g, shore: sh };
  }, [coastX]);

  const accRef = useRef(0);
  useFrame((state, delta) => {
    accRef.current += delta;
    if (accRef.current < 0.032) return;
    accRef.current = 0;
    const t = state.clock.elapsedTime;
    const pos = geo.attributes.position.array;
    const col = geo.attributes.color.array;
    const count = shore.length;
    for (let i = 0; i < count; i++) {
      const dShore = shore[i];
      const x = pos[i * 3], z = pos[i * 3 + 2];
      const damp = THREE.MathUtils.clamp((dShore + 2) / 14, 0, 1);
      const wy = waveY(x, z, t) * damp;
      pos[i * 3 + 1] = dShore < -3 ? -0.42 : (wy - 0.06);
      const depthT = THREE.MathUtils.clamp(dShore / 95, 0, 1);
      const surf = dShore > -2 && dShore < 7 ? (1 - Math.abs(dShore - 2.2) / 4.8) * (0.65 + 0.35 * Math.sin(z * 0.14 + t * 2.4)) : 0;
      const crest = THREE.MathUtils.clamp((wy - 0.28) * 2.6, 0, 0.72);
      const foam = Math.min(1, Math.max(surf, crest));
      const r = THREE.MathUtils.lerp(0.24, 0.07, depthT);
      const g = THREE.MathUtils.lerp(0.76, 0.38, depthT);
      const b = THREE.MathUtils.lerp(0.84, 0.62, depthT);
      col[i * 3] = r + (0.94 - r) * foam;
      col[i * 3 + 1] = g + (0.98 - g) * foam;
      col[i * 3 + 2] = b + (1.0 - b) * foam;
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.computeVertexNormals();
  });

  return (
    <mesh geometry={geo} receiveShadow>
      <meshStandardMaterial
        vertexColors
        bumpMap={tex.waterBump}
        bumpScale={0.08}
        roughness={0.14}
        metalness={0.28}
        envMapIntensity={1.6}
      />
    </mesh>
  );
}

const Game = React.memo(function Game({ world, phys, assets, hud }) {
  const isExplore = world.mode === 'explore';
  const p = useMemo(() => createPlayer(world.spawn, !isExplore), [world, isExplore]);
  const rig = useRef({});
  const sun = useRef(), wheelRefs = useRef([]), peopleRefs = useRef([]), sky = useRef(), copLightRef = useRef();
  const copRedRefs = useRef([]), copBlueRefs = useRef([]);
  const villagerRefs = useRef([]), markerRefs = useRef([]), flameRefs = useRef([]), fireLightRefs = useRef([]);
  const propRefs = useRef([]), heldProp = useRef(null), planeRefs = useRef([]);
  const rocketRefs = useRef([]), rocketFlameRefs = useRef([]), rocketLightRefs = useRef([]);
  const aimGroupRef = useRef(), aimDotsRef = useRef([]), aimRingRef = useRef();
  const aimDotMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffe066', toneMapped: false }), []);
  const aimInfo = useRef({ vx: 0, vy: 0, vz: 0, sx: 0, sy: 0, sz: 0, target: null });
  const people = useMemo(() => { world.vehicles.forEach(placeCar); return isExplore ? [] : makePeople(world.paths); }, [world, isExplore]);
  const acc = useRef(0), camYaw = useRef(world.spawn?.yaw ?? Math.PI), ui = useRef(0);
  const camTarget = useRef(new THREE.Vector3(p.pos.x, p.pos.y + 1.5, p.pos.z));
  const camPos = useRef(new THREE.Vector3(p.pos.x, p.pos.y + 3, p.pos.z + 6));
  const camDist = useRef(5.4), camInit = useRef(false);
  const anim = useRef({ squash: 0, cheer: 0, blinkT: 2.4, blink: 0, steer: 0, punchT: 0, punchSide: 1 });
  const { camera, gl, scene } = useThree();
  // Subtle natural daylight PMREM reflection map for realistic brushed steel & vehicle sheen
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, '#4f6d94');
    grad.addColorStop(0.42, '#9eb4cc');
    grad.addColorStop(0.50, '#d8d4cc');
    grad.addColorStop(0.55, '#595550');
    grad.addColorStop(1, '#26282e');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 128);
    const sunGrad = g.createRadialGradient(185, 34, 2, 185, 34, 22);
    sunGrad.addColorStop(0, '#fffdf5');
    sunGrad.addColorStop(0.4, 'rgba(255,240,210,0.65)');
    sunGrad.addColorStop(1, 'rgba(255,240,210,0)');
    g.fillStyle = sunGrad; g.fillRect(155, 8, 60, 52);
    const eqTex = new THREE.CanvasTexture(c);
    eqTex.mapping = THREE.EquirectangularReflectionMapping;
    eqTex.colorSpace = THREE.SRGBColorSpace;
    const rt = pmrem.fromEquirectangular(eqTex);
    scene.environment = rt.texture;
    eqTex.dispose();
    return () => { scene.environment = null; rt.dispose(); pmrem.dispose(); };
  }, [gl, scene, isExplore]);
  const v = useMemo(() => new THREE.Vector3(), []), v2 = useMemo(() => new THREE.Vector3(), []);
  const qTmp = useMemo(() => new THREE.Quaternion(), []);
  const mb = useMemo(() => world.mapBounds || { ox: 250, oz: 310, w: 520, d: 560 }, [world]);
  const mapImage = useMemo(() => {
    const c = document.createElement('canvas'); c.width = mb.w * 2; c.height = mb.d * 2;
    const g = c.getContext('2d'); g.scale(2, 2); g.translate(mb.ox, mb.oz);
    for (const r of [...world.map].sort((a, b) => !!a.top - !!b.top)) {
      g.globalAlpha = r.top ? 0.8 : 1; g.fillStyle = r.c; g.fillRect(r.x, r.z, r.w, r.d); }
    g.globalAlpha = 1;
    // Crisp district watermark labels baked onto the map
    if (world.mapZones?.length) {
      g.save();
      g.font = "900 18px 'Lilita One', 'Nunito', sans-serif";
      g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const z of world.mapZones) {
        g.lineWidth = 4.5; g.strokeStyle = 'rgba(255,246,234,0.82)';
        g.strokeText(z.label, z.x, z.z);
        g.fillStyle = 'rgba(45,42,58,0.58)';
        g.fillText(z.label, z.x, z.z);
      }
      g.restore();
    }
    return c;
  }, [world, mb]);
  hud.current.mapImage = mapImage;
  hud.current.mapBounds = mb;
  hud.current.mapPins = world.mapPins || [];
  hud.current.player = p;
  hud.current.cars = world.vehicles;
  hud.current.villagers = world.villagers || [];
  useEffect(() => {
    game.exploreMode = isExplore;
    game.villagerCount = (world.villagers || []).length;
    emit();
  }, [world, isExplore]);
  const carRefs = useRef([]), trainRefs = useRef([]);
  const carFireRefs = useRef([]);
  const bulletsData = useRef(Array.from({ length: 24 }, () => ({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, dmg: 0, explosive: false, radius: 10, life: 0 })));
  const bulletRefs = useRef([]);
  const explosionsData = useRef(Array.from({ length: 8 }, () => ({ active: false, x: 0, y: 0, z: 0, t: 0, dur: 1.1, maxR: 8 })));
  const explosionRefs = useRef([]);
  const expLightRef = useRef();
  const fireCd = useRef(0);
  const muzzleT = useRef(0);

  const triggerExplosion = (ex, ey, ez, radius = 11.5, depth = 0) => {
    // Spawn visual fireball in pool
    const slot = explosionsData.current.find((e) => !e.active) || explosionsData.current[0];
    slot.active = true; slot.x = ex; slot.y = ey; slot.z = ez; slot.t = 0; slot.dur = 1.15; slot.maxR = radius * 0.72;
    if (depth === 0) playExplosion();
    // Blast nearby NPCs flying & knock them out!
    let hitNpc = false, hitCop = false;
    for (const n of people) {
      const nx = n.hitT > 0 ? n.hx : (loopPos(n, v, world.terrainY), v.x);
      const ny = n.hitT > 0 ? n.hy : v.y;
      const nz = n.hitT > 0 ? n.hz : v.z;
      const d = Math.hypot(nx - ex, nz - ez);
      if (d < radius) {
        hitNpc = true;
        n.hitT = 16;
        n.hx = nx; n.hy = ny; n.hz = nz;
        const dirX = d > 0.1 ? (nx - ex) / d : 1, dirZ = d > 0.1 ? (nz - ez) / d : 0;
        const f = (1 - d / radius) * 16 + 6;
        n.vx = dirX * f; n.vy = 8.5 + Math.random() * 4; n.vz = dirZ * f;
        n.hry = Math.atan2(dirX, dirZ); n.hrx = 0;
        save.total += 100;
      }
    }
    // Damage & blow up nearby vehicles (with chain reactions!)
    for (const c of world.vehicles) {
      if (c === p.car) continue;
      const d = Math.hypot(c.x - ex, c.z - ez);
      if (d < radius) {
        const force = (1 - d / radius) * 14 + 5;
        const dirX = d > 0.1 ? (c.x - ex) / d : 0, dirZ = d > 0.1 ? (c.z - ez) / d : 1;
        c.hp = Math.max(0, (c.hp ?? 100) - (1 - d / radius) * 220);
        if (c.hp <= 0 && !c.wrecked) {
          c.wrecked = true; c.fireT = 14; c.mode = 'parked'; c.sirenOn = false; c.speed = 0;
          c.vx = dirX * force; c.vz = dirZ * force; c.vy = 8.5 + Math.random() * 3.5;
          c.pitch = (Math.random() - 0.5) * 0.5; c.roll = (Math.random() - 0.5) * 0.5;
          if (c.isPolice) { hitCop = true; save.total += 250; toast('💥 POLICE CRUISER DESTROYED! +250'); }
          else { save.total += 150; }
          if (depth < 2) triggerExplosion(c.x, c.y + 1.0, c.z, c.type === 'fueltruck' ? 16 : 10.5, depth + 1);
        }
      }
    }
    // Detonate nearby Fuel Jerrycans!
    for (const pr of world.props || []) {
      if (pr.type !== 'jerrycan' || pr.held || pr.blown) continue;
      if (Math.hypot(pr.x - ex, pr.z - ez) < radius * 0.85) {
        pr.blown = true; pr.vy = 10;
        if (depth < 2) triggerExplosion(pr.x, pr.y + 0.5, pr.z, 9.5, depth + 1);
      }
    }
    if (hitCop) addWanted(Math.min(5, Math.max(game.wanted + 1, 3)), 'Blew up Police Cruiser!', true);
    else if (hitNpc || depth === 0) addWanted(Math.min(5, Math.max(game.wanted, 2)), 'Explosion!');
    persist();
  };

  const POLICE_SIGHT = 45;
  const policeCanSeePlayer = () => {
    for (const c of world.vehicles) {
      if (!c.isPolice || c === p.car) continue;
      const dx = p.pos.x - c.x, dy = (p.pos.y + 1.1) - (c.y + 1.35), dz = p.pos.z - c.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > POLICE_SIGHT) continue;
      if (dist < 4) return true;
      // Line-of-sight ray check so police cannot see through buildings!
      if (phys) {
        const hit = phys.cast(
          { x: c.x, y: c.y + 1.35, z: c.z },
          { x: dx / dist, y: dy / dist, z: dz / dist },
          dist - 1.0,
        );
        if (hit && hit.dist < dist - 1.2) continue;
      }
      return true;
    }
    return false;
  };
  const addWanted = (stars, reason, force = false) => {
    if (!force && !policeCanSeePlayer()) return;
    const next = Math.min(5, Math.max(game.wanted, stars));
    if (next > game.wanted) {
      game.wanted = next;
      if (reason) toast(`${reason}  ${'★'.repeat(next)}`);
      sound(620, 0.22, 'sawtooth', 0.14);
    }
    game.wantedCool = 0;
  };

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const time = state.clock.elapsedTime;
    const events = [];
    if (game.playing && !game.activeDialog) {
      if (isExplore) {
        // Explore mode: walking only + villager interaction
        p.board = false;
        let nearV = null, nearVD = 3.8;
        for (const vil of world.villagers || []) {
          const d = Math.hypot(vil.x - p.pos.x, vil.z - p.pos.z);
          if (d < nearVD && Math.abs(vil.y - p.pos.y) < 2.2) { nearVD = d; nearV = vil; }
        }
        game.nearVillager = nearV;
        if (press.talk) {
          press.talk = false;
          if (nearV) openDialog(nearV);
        }
        press.board = false; press.car = false; press.horn = false; press.trick = null;
      } else {
        // find nearest stealable vehicle when on foot/skateboard
        let near = null, nearD = 4.2;
        if (!p.car) {
          for (const c of world.vehicles) {
            const d = Math.hypot(c.x - p.pos.x, c.z - p.pos.z) - Math.max(c.w, c.l) * 0.35;
            if (d < nearD && Math.abs(c.y - p.pos.y) < 2.2) { nearD = d; near = c; }
          }
        }
        game.nearCar = near;

        // Enter / Steal or Exit vehicle (KeyF / button)
        if (press.car) {
          press.car = false;
          if (p.car) {
            const c = p.car;
            c.mode = 'parked';
            c.drifting = false;
            c.vx *= 0.25; c.vz *= 0.25; c.speed *= 0.25;
            p.car = null;
            game.inCar = false;
            game.sirenOn = false;
            // step out on driver's left side
            const sx = Math.cos(c.ry), sz = -Math.sin(c.ry);
            p.pos.set(c.x + sx * (c.w * 0.5 + 0.9), c.y + 0.1, c.z + sz * (c.w * 0.5 + 0.9));
            p.vel.set(0, 0, 0); p.s = 0; p.yaw = c.ry; p.grounded = true; p.rail = null; p.bail = 0;
            playDoor();
            emit();
          } else if (near && p.bail <= 0) {
            const wasTraffic = near.mode === 'traffic' || near.mode === 'chase';
            near.mode = 'player';
            near.vx = Math.sin(near.ry) * near.speed;
            near.vz = Math.cos(near.ry) * near.speed;
            p.car = near; p.rail = null; p.trick = null;
            game.inCar = true;
            game.sirenOn = near.isPolice;
            near.sirenOn = near.isPolice;
            game.carName = near.name;
            game.carNameT = 3.0;
            camYaw.current = near.ry;
            playDoor();
            if (near.isPolice) addWanted(2, 'Stolen Police Cruiser!', true);
            else if (wasTraffic) addWanted(1, 'Carjacked!');
            emit();
          }
        }

        // Horn or Police Siren toggle (KeyH)
        if (press.horn) {
          press.horn = false;
          if (p.car) {
            if (p.car.isPolice) {
              p.car.sirenOn = !p.car.sirenOn;
              game.sirenOn = p.car.sirenOn;
              toast(p.car.sirenOn ? 'Siren ON' : 'Siren OFF');
            } else if (p.car.type === 'icecream') {
              playIceCreamJingle();
              toast('🍦 Ice Cream Jingle!');
            } else {
              playHorn();
            }
          }
        }

        if (!p.car && press.board && p.grounded && p.bail <= 0) { p.board = !p.board; p.s *= p.board ? 1 : 0.4; }
        press.board = false;

        // Jetpack toggle (KeyG) — fly around the city sky!
        if (press.jetpack) {
          press.jetpack = false;
          if (p.car) {
            // Eject straight from car into jetpack flight!
            const c = p.car;
            c.mode = 'parked'; c.drifting = false; c.vx *= 0.25; c.vz *= 0.25; c.speed *= 0.25;
            p.car = null; game.inCar = false; game.sirenOn = false;
            p.pos.set(c.x, c.y + 1.8, c.z); p.yaw = c.ry;
          }
          p.jetpack = !p.jetpack;
          game.jetpack = p.jetpack;
          if (p.jetpack) {
            p.rail = null; p.trick = null; p.bail = 0; p.vert = false;
            p.vel.y = Math.max(p.vel.y, 4.5);
            p.grounded = false;
            toast('🚀 Jetpack ON · Space: Climb · C: Descend · G: Off');
            sound(520, 0.22, 'sawtooth', 0.12);
          } else {
            p.jetThrust = 0;
            toast('Jetpack OFF');
            sound(240, 0.14, 'triangle', 0.1);
          }
          emit();
        }
      }

      acc.current = Math.min(acc.current + dt, 4 / 90);
      const stepOpts = world.bounds ? { bounds: world.bounds, waterCheck: world.waterCheck, coastX: world.coastX } : null;
      while (acc.current >= 1 / 90) {
        const kx = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
        const ky = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
        const ix = kx || (Math.abs(pad.x) > 0.18 ? pad.x : 0);
        const iy = ky || (Math.abs(pad.y) > 0.2 ? pad.y : 0);
        const run = keys.ShiftLeft || keys.ShiftRight || pad.y > 0.85;

        if (p.car) {
          if (p.car.isHeli) {
            const flyUp = !!(keys.Space || press.jump);
            const flyDown = !!(keys.KeyC || keys.ControlLeft || keys.ControlRight);
            stepHelicopter(p.car, { x: ix, y: iy, flyUp, flyDown, boost: run }, 1 / 90, phys);
          } else if (p.car.isWater) {
            stepJetski(p.car, { x: ix, y: iy, jump: press.jump, boost: run }, 1 / 90, time, world.coastX);
            press.jump = false;
          } else {
            const drift = !!(keys.Space || press.jump);
            stepCar(p.car, { x: ix, y: iy, drift, boost: run }, 1 / 90, phys, events, world.coastX);
          }
          p.pos.set(p.car.x, p.car.y, p.car.z);
          p.yaw = p.car.ry;
          p.s = p.car.speed;
          p.grounded = p.car.grounded;
        } else {
          const flyUp = !!(keys.Space || press.jump);
          const flyDown = !!(keys.KeyC || keys.ControlLeft || keys.ControlRight);
          const input = { x: ix, y: iy, run, jump: press.jump, trick: isExplore ? null : press.trick, flyUp, flyDown };
          step(p, input, 1 / 90, phys, world.rails, events, stepOpts);
          press.jump = false;
          if (!p.grounded) press.trick = null;
        }
        acc.current -= 1 / 90;
      }
      if (!isExplore && !p.car && !p.jetpack && press.trick && p.grounded) { if (p.board) press.jump = true; else press.trick = null; }
      if (p.car || p.jetpack || isExplore) { press.trick = null; if (p.car || p.jetpack) press.jump = false; }

      for (const e of events) {
        if (e.type === 'ollie') { playOllie(); addTrick('Ollie', 50); anim.current.squash = -0.18; }
        if (e.type === 'pop') playJump();
        if (e.type === 'land') { playLand(p.board); anim.current.squash = 0.24; }
        if (e.type === 'trick') { addTrick(e.name, e.pts); playTrick(game.mult); anim.current.cheer = 0.75; if (e.key === 'kickflip') advance('kickflip'); if (e.key === 'air') advance('air'); }
        if (e.type === 'grinding') { game.combo += e.pts; game.comboT = 1.4; advance('grindm', e.len); }
        if (e.type === 'bail') { game.combo = 0; game.mult = 0; game.names = []; toast('Bail! Combo lost'); sound(80, 0.4, 'sawtooth'); }
        if (e.type === 'drift') { game.combo += e.pts; game.comboT = 1.3; if (!game.names.includes('Drift')) { game.names.push('Drift'); game.mult = Math.max(1, game.mult); } }
        if (e.type === 'stunt') { addTrick('Stunt Jump!', e.pts); sound(680, 0.25); toast(`Stunt Jump! +${e.pts}`); }
        if (e.type === 'crash') { playCrash(e.force); }
        if (e.type === 'splash') { toast('Out of the ocean!'); sound(120, 0.3, 'sine'); }
        if (e.type === 'chilly') { if (game.toastT <= 0.2) toast('The lake water is chilly! Try the wooden dock.'); }
      }
      if (game.comboT > 0 && p.grounded && !p.rail && !(p.car && p.car.drifting)) { game.comboT -= dt; if (game.comboT <= 0) bank(); }
      if (game.toastT > 0) game.toastT -= dt;
      if (game.wepBarT > 0) game.wepBarT = Math.max(0, game.wepBarT - dt);
      if (game.carNameT > 0) game.carNameT -= dt;
      game.speedKmh = p.car ? Math.round(Math.abs(p.car.speed) * 3.6) : (p.jetpack ? Math.round(Math.hypot(p.vel.x, p.vel.z) * 3.6) : 0);
      game.altitude = Math.max(0, Math.round(p.pos.y));
      game.jetpack = p.jetpack;
      game.onBoard = p.board;

      const q = p.pos;
      if (!isExplore) {
        if (q.x > 45 && q.x < 115 && Math.abs(q.z) < 35) advance('park');
        if (q.y > 11.5 && q.z < -246) advance('light');
        if (MISSIONS[save.mission]?.[3] === 'contest') {
          if (game.contest <= 0 && game.combo > 0) { game.contest = 60; game.contestScore = 0; save.progress = 0; toast('Contest started: 60 seconds'); }
          else if (game.contest > 0) { game.contest -= dt; if (game.contest <= 0) { toast('Time up. Do a trick to retry'); save.progress = 0; } }
        }
        world.wheels.forEach((w, i) => {
          const reach = p.car ? 2.6 : 1.4;
          if (!save.wheels.includes(i) && Math.hypot(q.x - w.x, q.z - w.z) < reach && Math.abs(q.y + 0.9 - w.y) < 2.2) {
            save.wheels.push(i); save.total += 250; toast(`Golden wheel ${save.wheels.length}/20`); sound(990, 0.25);
            advance('wheels'); persist();
          }
        });
      }

      // Soft collision with villagers so you don't walk through them
      for (const vil of world.villagers || []) {
        const d = Math.hypot(q.x - vil.x, q.z - vil.z);
        if (d < 0.85 && Math.abs(q.y - vil.y) < 1.8 && d > 0.001) {
          q.x += ((q.x - vil.x) / d) * (0.85 - d);
          q.z += ((q.z - vil.z) / d) * (0.85 - d);
        }
      }

      // ---------- AI traffic, parked cars, police chases & collisions ----------
      let nearestCopDist = 999, activeChasers = 0;
      const maxChasers = Math.min(5, game.wanted + 1);
      world.vehicles.forEach((c, i) => {
        if (c === p.car) return;

        // Police chase activation (only within 70m; drops pursuit if player escapes beyond 85m!)
        if (c.fireT > 0) {
        c.fireT = Math.max(0, c.fireT - dt);
        const fm = carFireRefs.current[i];
        if (fm) {
          fm.visible = c.fireT > 0;
          if (c.fireT > 0) fm.scale.set(1, 0.85 + Math.sin(time * 28 + i) * 0.25, 1);
        }
        if (c.fireT === 0 && c.wrecked) {
          // Respawn car cleanly after burning out!
          c.wrecked = false; c.hp = c.maxHp || 100; c.pitch = 0; c.roll = 0;
          if (c.pts) c.mode = 'traffic';
        }
      }
      if (c.isPolice) {
          const dPlayer = Math.hypot(c.x - q.x, c.z - q.z);
          if (game.wanted > 0 && ((c.mode === 'chase' && dPlayer < 85) || (dPlayer < 70 && activeChasers < maxChasers))) {
            if (c.mode !== 'chase') {
              c.mode = 'chase';
              c.vx = Math.sin(c.ry) * c.speed;
              c.vz = Math.cos(c.ry) * c.speed;
            }
            activeChasers++;
            c.sirenOn = true;
            if (dPlayer < nearestCopDist) nearestCopDist = dPlayer;
          } else if (c.mode === 'chase' && (game.wanted === 0 || dPlayer >= 85)) {
            c.mode = c.pts ? 'traffic' : 'parked';
            c.sirenOn = false;
            c.vx = c.vz = 0;
          }
        }

        if (c.mode === 'traffic' && c.pts) {
          const hx = Math.sin(c.ry), hz = Math.cos(c.ry);
          const nearPlayer = Math.abs(c.x - q.x) < 135 && Math.abs(c.z - q.z) < 135;
          let blocked = false;
          if (nearPlayer) {
            const ahead = (x, z, reach, side) => {
              const f = (x - c.x) * hx + (z - c.z) * hz;
              return f > 0 && f < reach && Math.abs((x - c.x) * hz - (z - c.z) * hx) < side;
            };
            const playerInWay = Math.abs(q.y - c.y) < 1.6 && ahead(q.x, q.z, c.l / 2 + 3.8, 1.5);
            const carInWay = world.vehicles.some((o, j) =>
              j !== i &&
              o.mode !== 'parked' &&
              !o.isHeli &&
              Math.abs(o.x - c.x) < 16 && Math.abs(o.z - c.z) < 16 &&
              (j < i || o === p.car || Math.cos(o.ry - c.ry) > 0.85) &&
              ahead(o.x, o.z, (c.l + o.l) / 2 + 2.0, 1.45),
            );
            blocked = playerInWay || carInWay;
            if (blocked && !playerInWay) {
              c.waitT = (c.waitT || 0) + dt;
              if (c.waitT > 3.0) { blocked = false; c.waitT = 0; }
            } else {
              c.waitT = 0;
            }
          }
          if (!blocked) c.s = (c.s + c.cruise * dt) % c.len;
          c.speed = blocked ? 0 : c.cruise;
          placeCar(c);
          // Analytical terrain height & slope (zero Rapier raycasts per frame for AI traffic!)
          const ty = world.terrainY;
          if (ty) {
            const gy = ty(c.x, c.z) + 0.04;
            c.y = nearPlayer ? THREE.MathUtils.lerp(c.y, gy, Math.min(1, dt * 16)) : gy;
            if (nearPlayer) {
              const slope = (ty(c.x + hx * 1.2, c.z + hz * 1.2) - ty(c.x - hx * 1.2, c.z - hz * 1.2)) / 2.4;
              c.pitch = THREE.MathUtils.lerp(c.pitch, THREE.MathUtils.clamp(-Math.atan(slope), -0.4, 0.4), Math.min(1, dt * 10));
              c.roll = THREE.MathUtils.lerp(c.roll, 0, Math.min(1, dt * 10));
            } else {
              c.pitch = 0; c.roll = 0;
            }
          } else {
            c.y = 0; c.pitch = 0; c.roll = 0;
          }
        } else if (c.mode === 'chase') {
          // steer police car toward the player with simple forward obstacle avoidance
          const dx = q.x - c.x, dz = q.z - c.z;
          const distP = Math.hypot(dx, dz);
          const targetYaw = Math.atan2(dx, dz);
          let diff = Math.atan2(Math.sin(targetYaw - c.ry), Math.cos(targetYaw - c.ry));
          // probe ahead for buildings
          v.set(c.x, c.y + 0.7, c.z);
          v2.set(Math.sin(c.ry), 0, Math.cos(c.ry));
          const wallHit = phys.cast(v, v2, 6.5);
          let steer = THREE.MathUtils.clamp(-diff * 1.8, -1, 1);
          let throt = distP > 4.5 ? 1 : 0.2;
          if (wallHit && Math.abs(wallHit.n.y) < 0.25) {
            steer = (wallHit.n.x * Math.cos(c.ry) - wallHit.n.z * Math.sin(c.ry)) >= 0 ? -1 : 1;
            if (wallHit.dist < 2.6) throt = -0.8;
          }
          stepCar(c, { x: steer, y: throt, drift: Math.abs(diff) > 1.1, boost: game.wanted >= 3 }, dt, phys, null, world.coastX);
        } else if (c.mode === 'parked') {
          // Unified Rapier gravity, ground/rooftop landing & wall collision for parked cars & helicopter!
          const hs = Math.hypot(c.vx, c.vz);
          if (hs > 0.05 || Math.abs(c.vy) > 0.05 || c.y > 0.08) {
            if (hs > 0.05) {
              v.set(c.x, c.y + 0.85, c.z);
              v2.set(c.vx / hs, 0, c.vz / hs);
              const rad = Math.max(c.w, c.l) * 0.45 + hs * dt;
              const wh = phys.cast(v, v2, rad);
              if (wh && Math.abs(wh.n.y) < 0.25) {
                const pen = rad - wh.dist;
                if (pen > 0) { c.x += wh.n.x * pen; c.z += wh.n.z * pen; }
                const into = c.vx * wh.n.x + c.vz * wh.n.z;
                if (into < 0) { c.vx -= wh.n.x * into * 1.3; c.vz -= wh.n.z * into * 1.3; }
              }
            }
            c.vy -= (c.isHeli && (c.rotorSpeed || 0) > 0.3 ? 6.5 : 18) * dt;
            c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
            v.set(c.x, c.y + 1.4, c.z);
            const gh = phys.cast(v, { x: 0, y: -1, z: 0 }, 30);
            const gy = gh ? v.y - gh.dist : 0;
            if (c.y <= gy) {
              c.y = gy; c.vy = 0; c.grounded = true;
              c.pitch = THREE.MathUtils.lerp(c.pitch, 0, Math.min(1, dt * 8));
              c.roll = THREE.MathUtils.lerp(c.roll, 0, Math.min(1, dt * 8));
            }
            c.vx *= Math.exp(-5 * dt); c.vz *= Math.exp(-5 * dt);
            if (Math.hypot(c.vx, c.vz) < 0.05 && c.vy === 0) { c.vx = c.vz = 0; }
          }
        }

        // broadphase skip for distant vehicles before OBB collision math
        const dx = q.x - c.x, dz = q.z - c.z;
        if (Math.abs(dx) > 14 || Math.abs(dz) > 14) return;
        // collision with player (either on foot/board or inside player's car)
        const s = Math.sin(c.ry), k = Math.cos(c.ry);
        const lx = dx * k - dz * s, lz = dx * s + dz * k;
        const padX = p.car ? p.car.w * 0.45 : 0.3, padZ = p.car ? p.car.l * 0.42 : 0.3;
        const ex = c.w / 2 + padX, ez = c.l / 2 + padZ;
        if (Math.abs(q.y - c.y) < 1.6 && Math.abs(lx) < ex && Math.abs(lz) < ez) {
          const side = ex - Math.abs(lx) < ez - Math.abs(lz);
          const nx = side ? Math.sign(lx) || 1 : 0, nz = side ? 0 : Math.sign(lz) || 1;
          const push = side ? ex - Math.abs(lx) : ez - Math.abs(lz);
          const wx = nx * k + nz * s, wz = -nx * s + nz * k;
          if (p.car) {
            p.car.x += wx * push * 0.65; p.car.z += wz * push * 0.65;
            p.pos.set(p.car.x, p.car.y, p.car.z);
            if (c.mode === 'parked' || c.mode === 'chase') { c.x -= wx * push * 0.35; c.z -= wz * push * 0.35; c.vx -= wx * Math.abs(p.car.speed) * 0.3; c.vz -= wz * Math.abs(p.car.speed) * 0.3; }
            const into = p.car.vx * wx + p.car.vz * wz;
            if (into < 0) { p.car.vx -= wx * into * 1.05; p.car.vz -= wz * into * 1.05; }
            const impact = Math.abs(p.car.speed);
            if (impact > 9) {
              playCrash(impact);
              if (c.isPolice) addWanted(Math.max(game.wanted + 1, 2), 'Hit a Police Car!', true);
              else if (impact > 21) addWanted(1, 'Reckless Driving!');
            }
            p.car.vx *= 0.78; p.car.vz *= 0.78;
          } else {
            q.x += wx * push; q.z += wz * push;
            if (Math.abs(p.s) > 8 && p.bail <= 0) { p.bail = 1; game.combo = 0; game.mult = 0; game.names = []; toast('Watch the traffic!'); sound(80, 0.4, 'sawtooth'); }
            p.s *= 0.5; p.rail = null;
          }
        }
      });

      // Wanted level cooldown & BUSTED check
      if (game.wanted > 0) {
        if (nearestCopDist > POLICE_SIGHT) {
          game.wantedCool += dt;
          if (game.wantedCool > 7) {
            game.wanted = Math.max(0, game.wanted - 1);
            game.wantedCool = 0;
            if (game.wanted === 0) toast('Escaped the police!');
          }
        } else {
          game.wantedCool = 0;
        }
        const playerSpeed = p.car ? Math.abs(p.car.speed) : Math.abs(p.s);
        if (nearestCopDist < 5.5 && playerSpeed < 2.2) {
          game.bustT += dt;
          if (game.bustT > 2.2) {
            game.bustT = 0; game.wanted = 0; game.wantedCool = 0;
            if (p.car) { p.car.mode = 'parked'; p.car.sirenOn = false; p.car = null; game.inCar = false; game.sirenOn = false; }
            p.pos.set(120, 0.05, 72); p.vel.set(0, 0, 0); p.s = 0; p.yaw = Math.PI;
            toast('BUSTED! Dropped at boardwalk');
            sound(110, 0.5, 'sawtooth', 0.18);
          }
        } else game.bustT = Math.max(0, game.bustT - dt * 2);
      }

      // Continuous engine, helicopter, tire drift, siren, jetpack, skate wheels & rail grind audio
      const sirenVol = (p.car?.isPolice && p.car.sirenOn)
        ? 0.065
        : (game.wanted > 0 && nearestCopDist < 95 ? Math.max(0.012, 0.065 * (1 - nearestCopDist / 95)) : 0);
      const curThrot = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) || (Math.abs(pad.y) > 0.2 ? pad.y : 0);
      const skateSpd = (!p.car && !p.jetpack && p.board && p.grounded && !p.rail) ? Math.abs(p.s) : 0;
      updateLoops(p.car, curThrot, sirenVol, p.jetpack ? p.jetThrust : 0, skateSpd, !!p.rail);
      stepMusic(dt, isExplore);
      // Rhythmic footsteps when walking/sprinting on foot
      if (!p.car && !p.jetpack && !p.board && p.grounded && Math.abs(p.s) > 0.5) {
        const curStep = Math.floor(p.walk * 0.76);
        if (curStep !== anim.current.lastStep) {
          anim.current.lastStep = curStep;
          playFootstep(isExplore);
        }
      }

      // Interactive Rocket Launch Console at Space Control Center (KeyF or KeyR or click prompt!)
      let nearL = null;
      for (const rk of world.rockets || []) {
        if (rk.state === 'ready' && Math.hypot(p.pos.x - rk.consoleX, p.pos.z - rk.consoleZ) < 6.5) {
          nearL = rk;
        }
      }
      game.nearLaunch = nearL;
      if (nearL && !p.car && (press.car || press.pickup)) {
        press.car = false; press.pickup = false;
        nearL.state = 'countdown';
        nearL.timer = 3.2;
        nearL.lastSec = 4;
        toast('🚀 Launch sequence initiated! T-3...');
        sound(640, 0.2, 'sine', 0.14);
        emit();
      }

      // Animate Spaceship Rockets (countdown rumble -> roaring liftoff -> space -> reset!)
      (world.rockets || []).forEach((rk, i) => {
        const ro = rocketRefs.current[i];
        const rf = rocketFlameRefs.current[i];
        const rl = rocketLightRefs.current[i];
        if (rk.state === 'countdown') {
          rk.timer -= dt;
          const sec = Math.ceil(rk.timer);
          if (sec < rk.lastSec && sec > 0) {
            rk.lastSec = sec;
            toast(`🚀 T-${sec}...`);
            sound(520 + (4 - sec) * 140, 0.16, 'sine', 0.14);
          }
          if (rk.timer <= 0) {
            rk.state = 'launch';
            rk.vy = 1.5;
            rk.timer = 0;
            toast('🔥 LIFTOFF! Spaceship launched!');
            playCrash(24);
          }
        } else if (rk.state === 'launch') {
          rk.timer += dt;
          rk.vy = Math.min(72, rk.vy + (8 + rk.timer * 4.5) * dt);
          rk.y += rk.vy * dt;
          if (rk.y > 420) {
            rk.state = 'cooldown';
            rk.timer = 4.0;
          }
        } else if (rk.state === 'cooldown') {
          rk.timer -= dt;
          if (rk.timer <= 0) {
            rk.state = 'ready';
            rk.y = rk.baseY;
            rk.vy = 0;
            toast('🚀 New Spaceship ready on Launchpad!');
          }
        }
        if (ro) {
          const shake = rk.state === 'countdown' ? (Math.sin(time * 55) * 0.12) : 0;
          ro.visible = rk.state !== 'cooldown';
          ro.position.set(rk.x + shake, rk.y, rk.z + shake * 0.7);
        }
        if (rf) {
          const burning = rk.state === 'launch' || (rk.state === 'countdown' && rk.timer < 0.8);
          rf.visible = burning;
          if (burning) {
            const fl = 0.85 + Math.sin(time * 48) * 0.25;
            const len = rk.state === 'launch' ? 1.55 : 0.65;
            rf.scale.set(1 + (fl - 1) * 0.3, len * fl, 1 + (fl - 1) * 0.3);
          }
        }
        if (rl) {
          rl.intensity = rk.state === 'launch' ? 28 + Math.sin(time * 40) * 8 : (rk.state === 'countdown' && rk.timer < 0.8 ? 14 : 0);
        }
      });

      // Pick up / Drop nearby objects (KeyR)
      const propsList = world.props || [];
      if (p.car || p.jetpack) {
        if (heldProp.current) {
          const hp = heldProp.current;
          hp.held = false; hp.vy = 1.5;
          heldProp.current = null; game.heldProp = null;
        }
        game.nearProp = null;
        press.pickup = false;
      } else {
        let nearP = null, nearPD = 2.6;
        if (!heldProp.current) {
          for (const pr of propsList) {
            const d = Math.hypot(pr.x - p.pos.x, pr.z - p.pos.z);
            if (d < nearPD && Math.abs(pr.y - p.pos.y) < 2.2) { nearPD = d; nearP = pr; }
          }
        }
        game.nearProp = nearP;
        if (press.pickup) {
          press.pickup = false;
          if (heldProp.current) {
            const hp = heldProp.current;
            const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
            hp.held = false;
            hp.x = p.pos.x + fx * 0.9; hp.y = p.pos.y + 0.55; hp.z = p.pos.z + fz * 0.9;
            hp.vx = fx * 1.4 + p.vel.x * 0.35; hp.vy = 1.2; hp.vz = fz * 1.4 + p.vel.z * 0.35;
            heldProp.current = null; game.heldProp = null;
            sound(310, 0.09, 'sine', 0.1);
            emit();
          } else if (nearP) {
            nearP.held = true; nearP.vx = nearP.vy = nearP.vz = 0; nearP.rx = nearP.rz = 0;
            heldProp.current = nearP; game.heldProp = nearP; game.nearProp = null;
            toast(`Picked up ${nearP.name}`);
            sound(540, 0.11, 'triangle', 0.11);
            emit();
          }
        }
      }

      // Compute live aim direction + soft NPC target lock-on whenever holding an object!
      const aim = aimInfo.current;
      aim.target = null;
      if (heldProp.current && !p.car && !p.jetpack) {
        const aimYaw = camYaw.current;
        const afx = Math.sin(aimYaw), afz = Math.cos(aimYaw);
        aim.sx = p.pos.x + afx * 0.65;
        aim.sy = p.pos.y + 1.25;
        aim.sz = p.pos.z + afz * 0.65;
        // Find best NPC target near the camera aim ray (within 24m)
        let best = null, bestScore = 999;
        for (const n of people) {
          if (n.hitT > 0.3) continue;
          loopPos(n, v, world.terrainY);
          const dx = v.x - aim.sx, dz = v.z - aim.sz;
          const dist = Math.hypot(dx, dz);
          if (dist < 1.5 || dist > 24) continue;
          const dot = (dx * afx + dz * afz) / dist;
          if (dot < 0.78) continue;
          const score = (1 - dot) * 22 + dist * 0.12;
          if (score < bestScore) { bestScore = score; best = { x: v.x, y: v.y + 1.05, z: v.z, name: 'NPC' }; }
        }
        for (const vil of world.villagers || []) {
          const dx = vil.x - aim.sx, dz = vil.z - aim.sz;
          const dist = Math.hypot(dx, dz);
          if (dist < 1.5 || dist > 22) continue;
          const dot = (dx * afx + dz * afz) / dist;
          if (dot < 0.78) continue;
          const score = (1 - dot) * 22 + dist * 0.12;
          if (score < bestScore) { bestScore = score; best = { x: vil.x, y: vil.y + 1.05, z: vil.z, name: vil.name }; }
        }
        aim.target = best;
        if (best) {
          // Solve exact ballistic arc to hit the target!
          const dx = best.x - aim.sx, dy = best.y - aim.sy, dz = best.z - aim.sz;
          const horiz = Math.hypot(dx, dz);
          const flightT = THREE.MathUtils.clamp(horiz / 18, 0.22, 1.25);
          aim.vx = dx / flightT;
          aim.vz = dz / flightT;
          aim.vy = (dy + 0.5 * 18 * flightT * flightT) / flightT;
          game.aimLocked = best.name;
        } else {
          // Free camera-aimed throw (drag mouse up/down to change throw height!)
          const throwSpd = 17.5;
          const elev = THREE.MathUtils.clamp(0.32 - mouseCam.pitch * 0.75, -0.25, 0.85);
          aim.vx = afx * Math.cos(elev) * throwSpd + p.vel.x * 0.35;
          aim.vz = afz * Math.cos(elev) * throwSpd + p.vel.z * 0.35;
          aim.vy = Math.sin(elev) * throwSpd + 1.4;
          game.aimLocked = '';
        }
      } else {
        game.aimLocked = '';
      }

      // Punch NPCs, Throw held object, OR Fire equipped Gun / RPG!
      if (fireCd.current > 0) fireCd.current = Math.max(0, fireCd.current - dt);
      if (muzzleT.current > 0) muzzleT.current = Math.max(0, muzzleT.current - dt);
      const curWep = WEAPONS[game.weapon] || WEAPONS[0];
      const wantsAutoFire = !isExplore && curWep.auto && !heldProp.current && !p.car && !p.jetpack && ((mouseCam.down && mouseCam.dist < 8) || keys.KeyQ);
      if (wantsAutoFire && fireCd.current <= 0) press.punch = true;

      if (press.punch) {
        press.punch = false;
        if (heldProp.current && !p.car && !p.jetpack) {
          const hp = heldProp.current;
          p.yaw = Math.atan2(aim.vx, aim.vz);
          hp.held = false;
          hp.x = aim.sx; hp.y = aim.sy; hp.z = aim.sz;
          hp.vx = aim.vx; hp.vy = aim.vy; hp.vz = aim.vz;
          hp.thrown = 2.0;
          heldProp.current = null; game.heldProp = null; game.aimLocked = '';
          anim.current.punchT = 0.24;
          playPunch(false);
          emit();
        } else if (!isExplore && game.weapon > 0 && !p.car && !p.jetpack && p.bail <= 0 && fireCd.current <= 0) {
          // Fire equipped weapon straight along camera aim!
          fireCd.current = curWep.rate;
          muzzleT.current = 0.06;
          const aimYaw = camYaw.current;
          p.yaw = aimYaw;
          const elev = THREE.MathUtils.clamp(-mouseCam.pitch * 0.85 - 0.04, -0.55, 0.55);
          const spX = (Math.random() - 0.5) * (curWep.spread || 0);
          const spY = (Math.random() - 0.5) * (curWep.spread || 0);
          const dx = Math.sin(aimYaw + spX) * Math.cos(elev + spY);
          const dy = Math.sin(elev + spY);
          const dz = Math.cos(aimYaw + spX) * Math.cos(elev + spY);
          const b = bulletsData.current.find((x) => !x.active) || bulletsData.current[0];
          b.active = true;
          b.x = p.pos.x + dx * 0.95; b.y = p.pos.y + 1.24; b.z = p.pos.z + dz * 0.95;
          b.vx = dx * curWep.speed; b.vy = dy * curWep.speed; b.vz = dz * curWep.speed;
          b.dmg = curWep.dmg; b.explosive = !!curWep.explosive; b.radius = curWep.radius || 10; b.life = 2.2;
          playGunshot(curWep.id);
        } else if (!p.car && !p.jetpack && p.bail <= 0 && anim.current.punchT <= 0.04) {
          anim.current.punchT = 0.26;
          anim.current.punchSide = -anim.current.punchSide;
          const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
          let hitAny = false;
          // Check city pedestrians & skaters
          for (const n of people) {
            if (n.hitT > 0.3) continue;
            loopPos(n, v, world.terrainY);
            const dx = v.x - p.pos.x, dz = v.z - p.pos.z;
            const dist = Math.hypot(dx, dz);
            const fwdDot = dist > 0.001 ? (dx * fx + dz * fz) / dist : 1;
            if (dist < 2.65 && fwdDot > 0.15 && Math.abs(p.pos.y - v.y) < 2.2) {
              hitAny = true;
              n.hitT = 2.4;
              n.hx = v.x; n.hy = v.y; n.hz = v.z;
              const nx = dist > 0.01 ? dx / dist : fx, nz = dist > 0.01 ? dz / dist : fz;
              n.vx = nx * 9.5; n.vy = 5.2; n.vz = nz * 9.5;
              n.hry = Math.atan2(nx, nz);
              n.hrx = 0;
            }
          }
          // Also let player bonk Pinecrest villagers for a funny reaction
          for (const vil of world.villagers || []) {
            const dx = vil.x - p.pos.x, dz = vil.z - p.pos.z;
            const dist = Math.hypot(dx, dz);
            const fwdDot = dist > 0.001 ? (dx * fx + dz * fz) / dist : 1;
            if (dist < 2.5 && fwdDot > 0.15 && Math.abs(p.pos.y - vil.y) < 2.2) {
              hitAny = true;
              vil.bonkT = 0.65;
              toast(`${vil.name}: Hey, watch it!`);
            }
          }
          playPunch(hitAny);
          if (hitAny && !isExplore) {
            const ex = ['POW! +50', 'SMACK! +50', 'BONK! +50', 'WHAM! +50'];
            save.total += 50; persist();
            toast(ex[Math.floor(Math.random() * ex.length)]);
            addWanted(Math.min(5, Math.max(game.wanted, 1)), game.wanted === 0 ? 'Started a Brawl!' : null);
          }
        }
      }

      for (const n of people) {
        if (n.hitT > 0) {
          n.hitT = Math.max(0, n.hitT - dt);
          // Rapier horizontal wall collision so knocked-back NPCs bounce off buildings!
          const nhs = Math.hypot(n.vx, n.vz);
          if (nhs > 0.1) {
            v.set(n.hx, n.hy + 0.7, n.hz);
            v2.set(n.vx / nhs, 0, n.vz / nhs);
            const wh = phys.cast(v, v2, 0.45 + nhs * dt);
            if (wh && Math.abs(wh.n.y) < 0.25) {
              const into = n.vx * wh.n.x + n.vz * wh.n.z;
              if (into < 0) { n.vx -= wh.n.x * into * 1.45; n.vz -= wh.n.z * into * 1.45; }
              n.hx += wh.n.x * Math.max(0, 0.45 - wh.dist);
              n.hz += wh.n.z * Math.max(0, 0.45 - wh.dist);
            }
          }
          n.vy -= 18 * dt;
          n.hx += n.vx * dt; n.hy += n.vy * dt; n.hz += n.vz * dt;
          // Real Rapier ground/ramp/stairs landing height
          v.set(n.hx, n.hy + 0.8, n.hz);
          const gh = phys.cast(v, { x: 0, y: -1, z: 0 }, 24);
          const gy = gh ? v.y - gh.dist : 0.05;
          if (n.hy <= gy) {
            n.hy = gy;
            n.vy = Math.abs(n.vy) > 2.2 ? -n.vy * 0.28 : 0;
            n.vx *= Math.exp(-7 * dt); n.vz *= Math.exp(-7 * dt);
          }
          n.hrx = THREE.MathUtils.lerp(n.hrx || 0, n.hitT > 0.45 ? -Math.PI / 2 : 0, 1 - Math.exp(-10 * dt));
          continue;
        }
        n.t = (n.t + (n.speed * dt) / (n.skate ? Math.PI * 2 * n.r : 8 * n.r)) % 1;
        loopPos(n, v, world.terrainY);
        const d = Math.hypot(v.x - q.x, v.z - q.z);
        const hitR = p.car ? 1.5 : 0.7;
        if (d < hitR && Math.abs(q.y - v.y) < 1.6 && d > 0.001) {
          if (p.car) {
            if (Math.abs(p.car.speed) > 5) {
              // Real knockback when hit by a speeding car!
              n.hitT = 2.6;
              n.hx = v.x; n.hy = v.y; n.hz = v.z;
              const nx = (v.x - q.x) / d, nz = (v.z - q.z) / d;
              const launch = Math.min(18, Math.abs(p.car.speed) * 0.9 + 4);
              n.vx = nx * launch; n.vy = 6.2; n.vz = nz * launch;
              n.hry = Math.atan2(nx, nz); n.hrx = 0;
              sound(150, 0.18, 'square', 0.12);
              addWanted(Math.min(5, game.wanted + 1), 'Watch the pedestrians!');
            }
          } else {
            q.x += ((q.x - v.x) / d) * (0.7 - d); q.z += ((q.z - v.z) / d) * (0.7 - d);
            if (Math.abs(p.s) > 7) { p.bail = 1; p.s = 0; game.combo = 0; game.mult = 0; game.names = []; toast('Watch out!'); } else p.s *= 0.8;
          }
        }
      }

      // Step live bullets & RPG rockets (hits NPCs, Police Cars, Fuel Jerrycans & world geometry!)
      for (let bi = 0; bi < bulletsData.current.length; bi++) {
        const b = bulletsData.current[bi];
        const bm = bulletRefs.current[bi];
        if (!b.active) { if (bm) bm.visible = false; continue; }
        b.life -= dt;
        if (b.life <= 0) { b.active = false; if (bm) bm.visible = false; continue; }
        const stepLen = Math.hypot(b.vx, b.vy, b.vz) * dt;
        const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt, nz = b.z + b.vz * dt;
        let hit = false;
        // 1. Check NPCs
        for (const n of people) {
          if (n.hitT > 1.0) continue;
          loopPos(n, v, world.terrainY);
          if (Math.hypot(nx - v.x, nz - v.z) < 0.95 && ny > v.y - 0.2 && ny < v.y + 1.95) {
            hit = true;
            if (b.explosive) {
              triggerExplosion(nx, ny, nz, b.radius);
            } else {
              n.hitT = 16; n.hx = v.x; n.hy = v.y; n.hz = v.z;
              const spd = Math.max(1, Math.hypot(b.vx, b.vz));
              n.vx = (b.vx / spd) * 8; n.vy = 4.6; n.vz = (b.vz / spd) * 8;
              n.hry = Math.atan2(b.vx, b.vz); n.hrx = 0;
              save.total += 100; persist();
              toast('ELIMINATED! +100');
              playPunch(true);
              addWanted(Math.min(5, Math.max(game.wanted, 1)), 'Shots Fired!');
            }
            break;
          }
        }
        // 2. Check Vehicles (Police Cars, Traffic, Fuel Trucks!)
        if (!hit) {
          for (const c of world.vehicles) {
            if (c === p.car) continue;
            const rad = Math.max(c.w, c.l) * 0.48 + 0.35;
            if (Math.hypot(nx - c.x, nz - c.z) < rad && ny > c.y - 0.2 && ny < c.y + 2.6) {
              hit = true;
              if (b.explosive) {
                triggerExplosion(nx, ny, nz, b.radius);
              } else {
                c.hp = Math.max(0, (c.hp ?? 100) - b.dmg);
                playCrash(7);
                if (c.isPolice) addWanted(Math.min(5, Math.max(game.wanted, 2)), 'Shot a Police Cruiser!', true);
                else addWanted(Math.min(5, Math.max(game.wanted, 1)), 'Shots Fired!');
                if (c.hp <= 0 && !c.wrecked) {
                  triggerExplosion(c.x, c.y + 1.0, c.z, c.type === 'fueltruck' ? 16 : 11.5);
                }
              }
              break;
            }
          }
        }
        // 3. Check Explosive Fuel Jerrycans
        if (!hit) {
          for (const pr of world.props || []) {
            if (pr.type !== 'jerrycan' || pr.held || pr.blown) continue;
            if (Math.hypot(nx - pr.x, nz - pr.z) < 0.9 && Math.abs(ny - (pr.y + 0.35)) < 0.9) {
              hit = true; pr.blown = true;
              triggerExplosion(pr.x, pr.y + 0.4, pr.z, 10.5);
              break;
            }
          }
        }
        // 4. Check World Walls & Ground (Rapier raycast)
        if (!hit && stepLen > 0.001) {
          const wh = phys.cast({ x: b.x, y: b.y, z: b.z }, { x: b.vx / (stepLen / dt), y: b.vy / (stepLen / dt), z: b.vz / (stepLen / dt) }, stepLen + 0.2);
          if (wh) {
            hit = true;
            if (b.explosive) triggerExplosion(b.x + (b.vx / (stepLen / dt)) * wh.dist, b.y + (b.vy / (stepLen / dt)) * wh.dist, b.z + (b.vz / (stepLen / dt)) * wh.dist, b.radius);
          }
        }
        if (hit) {
          b.active = false;
          if (bm) bm.visible = false;
        } else {
          b.x = nx; b.y = ny; b.z = nz;
          if (bm) {
            bm.visible = true;
            bm.position.set(b.x, b.y, b.z);
            bm.scale.setScalar(b.explosive ? 2.4 : 0.75);
          }
        }
      }

      // Animate expanding 3D Explosion Fireballs & Wrecked Vehicle Fires
      let maxExpI = 0, expLX = 0, expLY = 0, expLZ = 0;
      for (let ei = 0; ei < explosionsData.current.length; ei++) {
        const e = explosionsData.current[ei];
        const em = explosionRefs.current[ei];
        if (!e.active) { if (em) em.visible = false; continue; }
        e.t += dt;
        const u = e.t / e.dur;
        if (u >= 1) { e.active = false; if (em) em.visible = false; continue; }
        const sc = Math.max(0.2, Math.sin(Math.min(1, u * 1.35) * Math.PI * 0.5) * e.maxR * (1 - u * 0.25));
        if (em) {
          em.visible = true;
          em.position.set(e.x, e.y + u * 2.4, e.z);
          em.scale.setScalar(sc);
        }
        const inten = (1 - u) * 34;
        if (inten > maxExpI) { maxExpI = inten; expLX = e.x; expLY = e.y + 2; expLZ = e.z; }
      }
      if (expLightRef.current) {
        expLightRef.current.intensity = maxExpI;
        if (maxExpI > 0) expLightRef.current.position.set(expLX, expLY, expLZ);
      }

      // Physics update for pickable & throwable props
      const PROP_HALF_Y = { cone: 0.32, beachball: 0.28, basketball: 0.22, crate: 0.28, trashcan: 0.34, lantern: 0.2, log: 0.14, bucket: 0.22, basket: 0.2, pumpkin: 0.22 };
      for (const pr of propsList) {
        if (pr.held) {
          const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
          const handDist = pr.type === 'crate' || pr.type === 'beachball' ? 0.5 : 0.44;
          const handY = p.pos.y + (p.board ? 1.16 : 1.06) + Math.abs(Math.sin(p.walk * 2.4)) * Math.min(1, Math.abs(p.s) / 3) * 0.04;
          pr.x = p.pos.x + fx * handDist;
          pr.y = handY - (PROP_HALF_Y[pr.type] || 0.24);
          pr.z = p.pos.z + fz * handDist;
          pr.ry = p.yaw;
          pr.rx = 0; pr.rz = 0;
          continue;
        }
        // Kickable balls when walking/skating into them!
        if (pr.type === 'beachball' || pr.type === 'basketball') {
          const pd = Math.hypot(pr.x - q.x, pr.z - q.z);
          if (pd < 0.78 && Math.abs(pr.y - q.y) < 1.1 && pd > 0.001) {
            const kick = Math.max(4.5, Math.abs(p.s) * 1.15);
            pr.vx = ((pr.x - q.x) / pd) * kick;
            pr.vz = ((pr.z - q.z) / pd) * kick;
            pr.vy = Math.max(pr.vy, 2.2);
            sound(240, 0.08, 'sine', 0.08);
          }
        }
        const movingP = Math.hypot(pr.vx, pr.vz) > 0.05 || Math.abs(pr.vy) > 0.05 || pr.y > 0.06;
        if (movingP) {
          // Rapier horizontal wall/building bounce for thrown & kicked props!
          const phs = Math.hypot(pr.vx, pr.vz);
          if (phs > 0.1) {
            v.set(pr.x, pr.y + 0.35, pr.z);
            v2.set(pr.vx / phs, 0, pr.vz / phs);
            const wh = phys.cast(v, v2, 0.38 + phs * dt);
            if (wh && Math.abs(wh.n.y) < 0.3) {
              const bnc = (pr.type === 'beachball' || pr.type === 'basketball') ? 1.7 : 1.35;
              const into = pr.vx * wh.n.x + pr.vz * wh.n.z;
              if (into < 0) { pr.vx -= wh.n.x * into * bnc; pr.vz -= wh.n.z * into * bnc; }
              pr.x += wh.n.x * Math.max(0, 0.38 - wh.dist);
              pr.z += wh.n.z * Math.max(0, 0.38 - wh.dist);
              sound(pr.type === 'beachball' ? 300 : 150, 0.06, 'sine', 0.06);
            }
          }
          pr.vy -= 18 * dt;
          pr.x += pr.vx * dt; pr.y += pr.vy * dt; pr.z += pr.vz * dt;
          if (pr.thrown > 0) {
            pr.thrown = Math.max(0, pr.thrown - dt);
            pr.rx += 7 * dt; pr.rz += 4 * dt;
            // Thrown prop bonks city NPCs!
            for (const n of people) {
              if (n.hitT > 0.3) continue;
              loopPos(n, v, world.terrainY);
              if (Math.hypot(pr.x - v.x, pr.z - v.z) < 1.15 && Math.abs(pr.y - (v.y + 0.9)) < 1.3) {
                n.hitT = 2.4; n.hx = v.x; n.hy = v.y; n.hz = v.z;
                n.vx = pr.vx * 0.65; n.vy = 5.4; n.vz = pr.vz * 0.65;
                n.hry = Math.atan2(pr.vx, pr.vz); n.hrx = 0;
                pr.vx *= -0.35; pr.vz *= -0.35; pr.vy = 3.2; pr.thrown = 0;
                playPunch(true);
                if (!isExplore) {
                  save.total += 100; persist();
                  toast(`DIRECT HIT! +100`);
                  addWanted(Math.min(5, Math.max(game.wanted, 1)), game.wanted === 0 ? 'Started a Brawl!' : null);
                }
                break;
              }
            }
            // Also bonk Pinecrest villagers when hit with a thrown object!
            if (pr.thrown > 0) {
              for (const vil of world.villagers || []) {
                if (Math.hypot(pr.x - vil.x, pr.z - vil.z) < 1.15 && Math.abs(pr.y - (vil.y + 0.9)) < 1.3) {
                  vil.bonkT = 0.75;
                  pr.vx *= -0.35; pr.vz *= -0.35; pr.vy = 3.0; pr.thrown = 0;
                  playPunch(true);
                  toast(`${vil.name}: Hey! Watch where you're throwing that!`);
                  break;
                }
              }
            }
          }
          v.set(pr.x, pr.y + 0.6, pr.z);
          const gh = phys.cast(v, { x: 0, y: -1, z: 0 }, 20);
          const gy = gh ? v.y - gh.dist : 0;
          if (pr.y <= gy) {
            pr.y = gy;
            const bounce = (pr.type === 'beachball' || pr.type === 'basketball') ? 0.62 : 0.25;
            if (Math.abs(pr.vy) > 2.2) {
              pr.vy = -pr.vy * bounce;
              sound(pr.type === 'beachball' ? 320 : 140, 0.07, 'sine', 0.06);
            } else {
              pr.vy = 0;
              pr.rx = THREE.MathUtils.lerp(pr.rx, 0, 1 - Math.exp(-10 * dt));
              pr.rz = THREE.MathUtils.lerp(pr.rz, 0, 1 - Math.exp(-10 * dt));
            }
            const drag = (pr.type === 'beachball' || pr.type === 'basketball') ? 2.2 : 6.5;
            pr.vx *= Math.exp(-drag * dt); pr.vz *= Math.exp(-drag * dt);
            if (Math.hypot(pr.vx, pr.vz) < 0.08 && pr.vy === 0) { pr.vx = pr.vz = 0; pr.thrown = 0; }
          }
        }
      }
    } else {
      updateLoops(null, 0, 0);
    }

    // ---------- animate the kid (expressive claymation!) ----------
    const R = rig.current;
    const A = anim.current;
    const rawSteer = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) || (Math.abs(pad.x) > 0.18 ? pad.x : 0);
    const sprinting = !!(keys.ShiftLeft || keys.ShiftRight || pad.y > 0.85);
    A.steer = THREE.MathUtils.lerp(A.steer, rawSteer, 1 - Math.exp(-10 * dt));
    A.squash *= Math.exp(-11 * dt);
    if (A.cheer > 0) A.cheer = Math.max(0, A.cheer - dt);
    if (A.punchT > 0) A.punchT = Math.max(0, A.punchT - dt);

    // automatic blinking
    A.blinkT -= dt;
    if (A.blinkT <= 0) { A.blink = 0.13; A.blinkT = 2.4 + (Math.sin(time * 3.7) * 0.5 + 0.5) * 2.2; }
    if (A.blink > 0) A.blink = Math.max(0, A.blink - dt);

    if (R.root) {
      const openCar = !!(p.car && p.car.isWater);
      R.root.visible = !p.car || openCar;
      const pushingBoard = p.board && p.grounded && !p.rail && (keys.KeyW || keys.ArrowUp || pad.y > 0.2) && p.bail <= 0 && (Math.abs(p.s) < 12.5 || Math.sin(time * 2.1) > 0.35);
      const brakingBoard = p.board && p.grounded && !p.rail && (keys.KeyS || keys.ArrowDown || pad.y < -0.2) && p.s > 1.2 && p.bail <= 0;
      if (R.updateAnim) R.updateAnim({ grounded: p.grounded, board: p.board, rail: !!p.rail, trick: !!p.trick, jetpack: p.jetpack, holding: !!heldProp.current, speed: Math.abs(p.s), sprinting, pushing: pushingBoard, braking: brakingBoard, steer: A.steer, punchT: A.punchT, punchSide: A.punchSide, time }, dt);

      // facial expressions (eyes, brows, mouth)
      const excited = !p.grounded || !!p.trick || A.cheer > 0 || (p.car && (p.car.drifting || Math.abs(p.car.speed) > 18)) || Math.abs(p.s) > 11;
      const wincing = p.bail > 0.05;
      const intense = !!p.rail || game.wanted > 0;
      const eyeY = wincing ? 0.25 : A.blink > 0 ? 0.12 : excited ? 1.18 : 1.0;
      if (R.eyeL && R.eyeR) {
        R.eyeL.scale.y = THREE.MathUtils.lerp(R.eyeL.scale.y, eyeY, 1 - Math.exp(-24 * dt));
        R.eyeR.scale.y = THREE.MathUtils.lerp(R.eyeR.scale.y, eyeY, 1 - Math.exp(-24 * dt));
      }
      if (R.browL && R.browR) {
        const browY = wincing ? 0.31 : excited ? 0.365 : intense ? 0.325 : 0.338;
        const browZ = wincing ? 0.42 : intense ? 0.28 : excited ? -0.18 : 0;
        R.browL.position.y = THREE.MathUtils.lerp(R.browL.position.y, browY, 1 - Math.exp(-14 * dt));
        R.browR.position.y = THREE.MathUtils.lerp(R.browR.position.y, browY, 1 - Math.exp(-14 * dt));
        R.browL.rotation.z = THREE.MathUtils.lerp(R.browL.rotation.z, -browZ, 1 - Math.exp(-14 * dt));
        R.browR.rotation.z = THREE.MathUtils.lerp(R.browR.rotation.z, browZ, 1 - Math.exp(-14 * dt));
      }
      if (R.mouth && R.mouthO) {
        const openM = excited || wincing;
        R.mouth.scale.setScalar(THREE.MathUtils.lerp(R.mouth.scale.x, openM ? 0.01 : 1, 1 - Math.exp(-18 * dt)));
        const oScale = wincing ? 0.9 : excited ? 1.05 : 0.01;
        R.mouthO.scale.setScalar(THREE.MathUtils.lerp(R.mouthO.scale.x, oScale, 1 - Math.exp(-18 * dt)));
      }

      if (openCar) {
        // seated inside open-top Tuk-Tuk, leaning into turns!
        R.root.position.set(p.car.x, p.car.y + 0.12, p.car.z);
        R.root.rotation.order = 'YXZ';
        R.root.rotation.set(p.car.pitch, p.car.ry, p.car.roll);
        R.tilt.quaternion.identity();
        R.board.visible = false;
        if (R.body) { R.body.position.set(0, -0.05, -0.15); R.body.rotation.set(0, 0, -A.steer * 0.16); }
        if (R.torso) { R.torso.position.y = 0; R.torso.rotation.set(0.12, 0, -A.steer * 0.14); }
        if (R.legL && R.legR) { R.legL.rotation.set(-1.3, 0, 0); R.legR.rotation.set(-1.3, 0, 0); }
        if (R.shinL) { R.shinL.rotation.x = 1.25; R.shinR.rotation.x = 1.25; }
        if (R.armL && R.armR) { R.armL.rotation.set(-0.95, 0, -0.12); R.armR.rotation.set(-0.95, 0, 0.12); }
        if (R.foreL) { R.foreL.rotation.x = -0.35; R.foreR.rotation.x = -0.35; }
        if (R.head) R.head.rotation.set(0, -A.steer * 0.4, -A.steer * 0.1);
      } else if (!p.car) {
        R.root.position.copy(p.pos);
        R.root.rotation.order = 'XYZ';
        R.root.rotation.set(0, p.yaw, 0);
        v.copy(p.rail || !p.grounded || !p.board ? v2.set(0, 1, 0) : p.n);
        const c = Math.cos(-p.yaw), s = Math.sin(-p.yaw);
        v.set(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
        qTmp.setFromUnitVectors(v2.set(0, 1, 0), v);
        R.tilt.quaternion.slerp(qTmp, 1 - Math.exp(-14 * dt));
        const down = p.bail > 0.15;
        if (R.flyTilt) {
          const wantPitch = p.jetpack ? THREE.MathUtils.clamp(p.s * 0.0085, -0.14, 0.24) : 0;
          const wantRoll = p.jetpack ? -A.steer * 0.22 : 0;
          R.flyTilt.rotation.x = THREE.MathUtils.lerp(R.flyTilt.rotation.x, wantPitch, 1 - Math.exp(-8 * dt));
          R.flyTilt.rotation.z = THREE.MathUtils.lerp(R.flyTilt.rotation.z, wantRoll, 1 - Math.exp(-9 * dt));
        }
        if (R.body) R.body.rotation.x = THREE.MathUtils.lerp(R.body.rotation.x, down ? -1.35 : 0, 1 - Math.exp(-12 * dt));
        R.board.visible = !isExplore && !p.jetpack && p.board;
        if (R.jetpack) {
          R.jetpack.visible = p.jetpack;
          if (R.pack) R.pack.visible = !p.jetpack;
          if (p.jetpack) {
            const flick = 0.85 + Math.sin(time * 42) * 0.22 + Math.cos(time * 67) * 0.14;
            const fy = Math.max(0.28, p.jetThrust * 1.2) * flick;
            if (R.jetFlameL) R.jetFlameL.scale.set(0.85 + p.jetThrust * 0.2, fy, 0.85 + p.jetThrust * 0.2);
            if (R.jetFlameR) R.jetFlameR.scale.set(0.85 + p.jetThrust * 0.2, fy * 0.96, 0.85 + p.jetThrust * 0.2);
            if (R.jetLight) R.jetLight.intensity = 4 + p.jetThrust * 7 * flick;
          } else if (R.jetLight) {
            R.jetLight.intensity = 0;
          }
        }
        const speedMag = Math.abs(p.s);
        const idle = p.grounded && speedMag < 0.35 && !down;
        const breathe = Math.sin(time * 2.8) * 0.025;
        const walk = Math.sin(p.walk * 2.4) * Math.min(1, speedMag / 3);
        const walkCos = Math.cos(p.walk * 2.4) * Math.min(1, speedMag / 3);
        const damp = 1 - Math.exp(-14 * dt);

        if (p.jetpack) {
          // Heroic upright jetpack hover & flight pose (head looking straight ahead/up!)
          const bob = p.grounded ? 0 : Math.sin(time * 3.8) * 0.045;
          if (R.body) {
            R.body.position.set(0, 0.04 + bob, 0);
            R.body.rotation.y = THREE.MathUtils.lerp(R.body.rotation.y, 0, damp);
            R.body.rotation.z = THREE.MathUtils.lerp(R.body.rotation.z, 0, damp);
          }
          if (R.torso) {
            R.torso.position.y = THREE.MathUtils.lerp(R.torso.position.y, 0, damp);
            R.torso.rotation.set(
              THREE.MathUtils.lerp(R.torso.rotation.x, -0.04, damp),
              THREE.MathUtils.lerp(R.torso.rotation.y, 0, damp),
              THREE.MathUtils.lerp(R.torso.rotation.z, 0, damp),
            );
          }
          if (R.legL && R.legR) {
            R.legL.rotation.x = THREE.MathUtils.lerp(R.legL.rotation.x, 0.14 + Math.sin(time * 4) * 0.04, damp);
            R.legR.rotation.x = THREE.MathUtils.lerp(R.legR.rotation.x, 0.28 - Math.sin(time * 4) * 0.04, damp);
          }
          if (R.shinL) {
            R.shinL.rotation.x = THREE.MathUtils.lerp(R.shinL.rotation.x, 0.32, damp);
            R.shinR.rotation.x = THREE.MathUtils.lerp(R.shinR.rotation.x, 0.5, damp);
          }
          if (R.armL && R.armR) {
            R.armL.rotation.set(THREE.MathUtils.lerp(R.armL.rotation.x, -0.42, damp), 0, THREE.MathUtils.lerp(R.armL.rotation.z, -0.26, damp));
            R.armR.rotation.set(THREE.MathUtils.lerp(R.armR.rotation.x, -0.42, damp), 0, THREE.MathUtils.lerp(R.armR.rotation.z, 0.26, damp));
          }
          if (R.foreL) {
            R.foreL.rotation.x = THREE.MathUtils.lerp(R.foreL.rotation.x, -0.58, damp);
            R.foreR.rotation.x = THREE.MathUtils.lerp(R.foreR.rotation.x, -0.58, damp);
          }
          if (R.head) {
            R.head.rotation.x = THREE.MathUtils.lerp(R.head.rotation.x, -0.2, damp);
            R.head.rotation.y = THREE.MathUtils.lerp(R.head.rotation.y, -A.steer * 0.35, damp);
          }
        } else if (p.board) {
          const crouch = (p.grounded ? Math.min(speedMag / 38, 0.16) : 0.34) + Math.max(0, A.squash);
          const carve = p.grounded ? A.steer * Math.min(1, speedMag / 5) : 0;
          if (R.body) {
            R.body.position.set(0, 0.17 - crouch * 0.25 + (idle ? breathe : 0), 0);
            R.body.rotation.y = THREE.MathUtils.lerp(R.body.rotation.y, 0.55, damp);
            R.body.rotation.z = THREE.MathUtils.lerp(R.body.rotation.z, -carve * 0.24, damp);
          }
          if (R.torso) {
            R.torso.position.y = -crouch * 0.45;
            R.torso.rotation.y = THREE.MathUtils.lerp(R.torso.rotation.y, -0.35 - carve * 0.18, damp);
            R.torso.rotation.x = THREE.MathUtils.lerp(R.torso.rotation.x, p.grounded ? crouch * 0.65 : 0.25, damp);
            R.torso.rotation.z = THREE.MathUtils.lerp(R.torso.rotation.z, p.rail ? Math.sin(time * 9) * 0.16 : -carve * 0.12, damp);
          }

          const pushing = p.grounded && (keys.KeyW || keys.ArrowUp || pad.y > 0.2) && speedMag < 10 && !down;
          const pushPhase = Math.sin(time * 7.5);
          if (R.legL && R.legR && R.armL && R.armR) {
            if (pushing) {
              R.legL.rotation.x = pushPhase * 0.62;
              R.legR.rotation.x = 0.22;
              if (R.shinL) { R.shinL.rotation.x = Math.max(0, -pushPhase * 0.65); R.shinR.rotation.x = 0.35; }
              R.armL.rotation.set(-pushPhase * 0.5, 0, -0.4);
              R.armR.rotation.set(pushPhase * 0.45, 0, 0.4);
            } else {
              R.legL.rotation.x = THREE.MathUtils.lerp(R.legL.rotation.x, -crouch * 0.9 - 0.14, damp);
              R.legR.rotation.x = THREE.MathUtils.lerp(R.legR.rotation.x, crouch * 0.9 + 0.14, damp);
              if (R.shinL) {
                const knee = p.grounded ? crouch * 1.15 : 0.85;
                R.shinL.rotation.x = THREE.MathUtils.lerp(R.shinL.rotation.x, knee, damp);
                R.shinR.rotation.x = THREE.MathUtils.lerp(R.shinR.rotation.x, knee, damp);
              }
              const bal = p.rail ? Math.sin(time * 9) * 0.45 : 0;
              const airArm = !p.grounded || p.rail ? 1.05 : idle ? 0.15 + Math.sin(time * 2.8) * 0.04 : 0.38;
              const cheerArm = A.cheer > 0 ? 1.85 : 0;
              R.armL.rotation.z = THREE.MathUtils.lerp(R.armL.rotation.z, -(airArm + cheerArm) + bal, damp);
              R.armR.rotation.z = THREE.MathUtils.lerp(R.armR.rotation.z, (airArm + cheerArm) + bal, damp);
              R.armL.rotation.x = THREE.MathUtils.lerp(R.armL.rotation.x, A.cheer > 0 ? -0.4 : 0, damp);
              R.armR.rotation.x = THREE.MathUtils.lerp(R.armR.rotation.x, A.cheer > 0 ? -0.4 : 0, damp);
            }
          }
          if (R.foreL) {
            const bend = !p.grounded || p.rail ? -0.45 : pushing ? -0.5 : -0.25;
            R.foreL.rotation.x = THREE.MathUtils.lerp(R.foreL.rotation.x, bend, damp);
            R.foreR.rotation.x = THREE.MathUtils.lerp(R.foreR.rotation.x, bend, damp);
          }
          if (R.head) {
            const headYaw = down ? Math.sin(time * 16) * 0.35 : idle ? Math.sin(time * 0.9) * 0.35 : -0.2 - carve * 0.45;
            const headPitch = !p.grounded ? 0.25 : idle ? Math.sin(time * 1.4) * 0.06 : 0;
            R.head.rotation.y = THREE.MathUtils.lerp(R.head.rotation.y, headYaw, damp);
            R.head.rotation.x = THREE.MathUtils.lerp(R.head.rotation.x, headPitch, damp);
          }
          if (R.pack) R.pack.position.y = 1.04 + (p.grounded ? Math.abs(pushPhase) * 0.02 : 0.05);

          const t = p.trick ? Math.min(p.trickT, 1) : 0;
          R.board.position.set(0, !p.grounded && !p.rail ? 0.06 : 0, 0);
          R.board.rotation.set(p.grounded || p.rail ? 0 : -Math.max(0, 0.45 - p.air * 1.6),
            p.trick === 'shove' ? t * Math.PI : 0,
            p.trick === 'kickflip' ? t * Math.PI * 2 : p.trick === 'heelflip' ? -t * Math.PI * 2 : 0);
        } else {
          // walking & sprinting on foot with articulated knees, elbows, torso lean, and idle breathing
          const runBoost = sprinting && speedMag > 3.5 ? 1.35 : 1.0;
          if (R.body) {
            const hop = R.updateAnim ? 0 : (0.02 + Math.abs(walk) * 0.06 * runBoost + (idle ? breathe : 0));
            R.body.position.set(0, hop, 0);
            R.body.rotation.y = THREE.MathUtils.lerp(R.body.rotation.y, 0, damp);
            R.body.rotation.z = THREE.MathUtils.lerp(R.body.rotation.z, -A.steer * 0.08 * Math.min(1, speedMag / 3), damp);
          }
          if (R.torso) {
            R.torso.position.y = -Math.max(0, A.squash) * 0.3;
            R.torso.rotation.y = THREE.MathUtils.lerp(R.torso.rotation.y, -walk * 0.14, damp);
            R.torso.rotation.x = THREE.MathUtils.lerp(R.torso.rotation.x, speedMag > 0.5 ? (sprinting ? 0.24 : 0.1) : 0, damp);
            R.torso.rotation.z = THREE.MathUtils.lerp(R.torso.rotation.z, 0, damp);
          }
          if (R.legL && R.legR) {
            R.legL.rotation.x = walk * 0.85 * runBoost;
            R.legR.rotation.x = -walk * 0.85 * runBoost;
          }
          if (R.shinL) {
            R.shinL.rotation.x = p.grounded ? Math.max(0, -walkCos * 0.85 * runBoost) : 0.6;
            R.shinR.rotation.x = p.grounded ? Math.max(0, walkCos * 0.85 * runBoost) : 0.6;
          }
          if (R.armL && R.armR) {
            R.armL.rotation.set(-walk * 0.78 * runBoost, 0, idle ? -0.08 - Math.sin(time * 2.8) * 0.03 : -0.14);
            R.armR.rotation.set(walk * 0.78 * runBoost, 0, idle ? 0.08 + Math.sin(time * 2.8) * 0.03 : 0.14);
          }
          if (R.foreL) {
            const bend = speedMag > 0.5 ? (sprinting ? -1.05 : -0.55) : -0.15;
            R.foreL.rotation.x = bend;
            R.foreR.rotation.x = bend;
          }
          if (R.head) {
            const headYaw = idle ? Math.sin(time * 0.85) * 0.4 : -A.steer * 0.35;
            R.head.rotation.y = THREE.MathUtils.lerp(R.head.rotation.y, headYaw, damp);
            R.head.rotation.x = THREE.MathUtils.lerp(R.head.rotation.x, idle ? Math.sin(time * 1.3) * 0.05 : 0, damp);
          }
          if (R.pack) R.pack.position.y = 1.04 + Math.abs(walk) * 0.035;
          R.board.position.set(0.48, 0.75 + Math.abs(walk) * 0.04, 0);
          R.board.rotation.set(Math.PI / 2 - 0.2, 0, Math.PI / 2);
        }

        // Overlay holding-object arms pose, aiming weapon pose, or snappy punch swing
        if (R.weaponRoot) {
          const showWep = !isExplore && game.weapon > 0 && !heldProp.current && !p.car && !p.jetpack && !down;
          R.weaponRoot.visible = showWep;
          if (showWep) {
            if (R.wPistol) R.wPistol.visible = game.weapon === 1;
            if (R.wSmg) R.wSmg.visible = game.weapon === 2;
            if (R.wRpg) R.wRpg.visible = game.weapon === 3;
            if (R.muzzleFlash) R.muzzleFlash.visible = muzzleT.current > 0;
            const kick = muzzleT.current > 0 ? -0.1 : 0;
            R.weaponRoot.position.set(0.32, 1.16, 0.42 + kick);
          }
        }
        if (heldProp.current && !p.jetpack) {
          if (R.armL && R.armR) {
            R.armL.rotation.set(-1.08, 0.16, 0.18);
            R.armR.rotation.set(-1.08, -0.16, -0.18);
          }
          if (R.foreL) { R.foreL.rotation.x = -0.32; R.foreR.rotation.x = -0.32; }
        } else if (!isExplore && game.weapon > 0 && !p.jetpack) {
          if (R.armR) R.armR.rotation.set(-1.45, 0, 0.08);
          if (R.foreR) R.foreR.rotation.x = -0.1;
          if (game.weapon >= 2 && R.armL) { R.armL.rotation.set(-1.25, 0.35, -0.15); if (R.foreL) R.foreL.rotation.x = -0.25; }
        } else if (A.punchT > 0 && !p.jetpack) {
          const pAmt = Math.sin(Math.min(1, A.punchT / 0.26) * Math.PI);
          const isR = A.punchSide > 0;
          if (R.torso) R.torso.rotation.y += (isR ? -0.55 : 0.55) * pAmt;
          if (isR && R.armR) { R.armR.rotation.set(-1.65 * pAmt, 0, 0.15); if (R.foreR) R.foreR.rotation.x = -0.15; }
          if (!isR && R.armL) { R.armL.rotation.set(-1.65 * pAmt, 0, -0.15); if (R.foreL) R.foreL.rotation.x = -0.15; }
        }
      }
    }

    // ---------- sunny daylight & vehicle transforms ----------
    const flashRed = Math.floor(time * 7.5) % 2 === 0;
    let closestFlashCop = null, closestFlashD = 75;
    world.vehicles.forEach((c, i) => {
      const o = carRefs.current[i];
      if (o) {
        const vis = c === p.car || c.isHeli || c.isWater || (Math.abs(c.x - p.pos.x) < 130 && Math.abs(c.z - p.pos.z) < 130);
        o.visible = vis;
        if (vis) {
          const bobY = (c.isWater && c !== p.car) ? waveY(c.x, c.z, time) : c.y;
          o.position.set(c.x, bobY, c.z);
          o.rotation.order = 'YXZ';
          o.rotation.set(c.pitch, c.ry, c.roll);
        }
      }
      if (c.fireT > 0) {
        c.fireT = Math.max(0, c.fireT - dt);
        const fm = carFireRefs.current[i];
        if (fm) {
          fm.visible = c.fireT > 0;
          if (c.fireT > 0) fm.scale.set(1, 0.85 + Math.sin(time * 28 + i) * 0.25, 1);
        }
        if (c.fireT === 0 && c.wrecked) {
          // Respawn car cleanly after burning out!
          c.wrecked = false; c.hp = c.maxHp || 100; c.pitch = 0; c.roll = 0;
          if (c.pts) c.mode = 'traffic';
        }
      }
      if (c.isPolice) {
        const active = c.sirenOn || c.mode === 'chase';
        const rMesh = copRedRefs.current[i], bMesh = copBlueRefs.current[i];
        if (rMesh) rMesh.visible = active && flashRed;
        if (bMesh) bMesh.visible = active && !flashRed;
        if (active) {
          const d = Math.hypot(c.x - p.pos.x, c.z - p.pos.z);
          if (d < closestFlashD) { closestFlashD = d; closestFlashCop = c; }
        }
      }
    });
    if (copLightRef.current) {
      if (closestFlashCop) {
        copLightRef.current.position.set(closestFlashCop.x, closestFlashCop.y + 2.4, closestFlashCop.z);
        copLightRef.current.color.set(flashRed ? '#ff2a40' : '#2b7cff');
        copLightRef.current.intensity = 16;
      } else copLightRef.current.intensity = 0;
    }

    world.lines.forEach((L, i) => {
      if (L.loop && L.segs?.length) {
        const sampleLoop = (dist) => {
          const d = ((dist % L.totalLen) + L.totalLen) % L.totalLen;
          for (let j = 0; j < L.segs.length; j++) {
            const seg = L.segs[j];
            if (d <= seg.start + seg.len || j === L.segs.length - 1) {
              const t = THREE.MathUtils.clamp((d - seg.start) / seg.len, 0, 1);
              return { x: seg.ax + (seg.bx - seg.ax) * t, z: seg.az + (seg.bz - seg.az) * t, ry: seg.ry };
            }
          }
          return { x: 0, z: 0, ry: 0 };
        };
        const headS = time * L.speed + L.offset;
        for (let k = 0; k < 4; k++) {
          const o = trainRefs.current[i * 4 + k];
          if (!o) continue;
          const pt = sampleLoop(headS - k * 11.6);
          o.position.set(pt.x, L.y + 0.75, pt.z);
          o.rotation.y = pt.ry;
        }
      } else {
        const half = (L.to - L.from) / 2 - 25, mid = (L.to + L.from) / 2;
        const u = mid + Math.sin((time * 16) / half + i * 2) * half;
        for (let k = 0; k < 4; k++) {
          const o = trainRefs.current[i * 4 + k];
          if (!o) continue;
          const at = u + (k - 1.5) * 11.4;
          o.position.set(L.axis === 'x' ? at : L.at, L.y + 0.75, L.axis === 'x' ? L.at : at);
          o.rotation.y = L.axis === 'x' ? Math.PI / 2 : 0;
        }
      }
    });
    peopleRefs.current.forEach((o, i) => {
      if (!o) return;
      const n = people[i];
      const nr = n.rig;
      if (n.hitT > 0) {
        o.position.set(n.hx, n.hy + (n.hrx ? Math.abs(Math.sin(n.hrx)) * 0.25 : 0), n.hz);
        o.rotation.order = 'YXZ';
        o.rotation.set(n.hrx || 0, n.hry || 0, 0);
        // Flail arms & legs + surprised O mouth when knocked back!
        if (nr?.armL && nr?.armR) {
          const fl = Math.sin(time * 20 + i) * 0.6;
          nr.armL.rotation.set(-1.1 + fl, 0, -0.9);
          nr.armR.rotation.set(-1.1 - fl, 0, 0.9);
          if (nr.legL && nr.legR) { nr.legL.rotation.x = 0.4 - fl * 0.5; nr.legR.rotation.x = 0.4 + fl * 0.5; }
          if (nr.mouth && nr.mouthO) { nr.mouth.scale.setScalar(0.01); nr.mouthO.scale.setScalar(1.05); }
        }
      } else {
        const ry = loopPos(n, o.position, world.terrainY);
        const vis = Math.abs(o.position.x - p.pos.x) < 95 && Math.abs(o.position.z - p.pos.z) < 95;
        o.visible = vis;
        if (!vis) return;
        o.rotation.order = 'XYZ';
        o.rotation.set(0, ry, 0);
        // Distance-cull detailed limb animations for faraway NPCs (>58m) for higher FPS!
        if (Math.abs(o.position.x - p.pos.x) > 58 || Math.abs(o.position.z - p.pos.z) > 58) return;
        if (nr?.legL && nr?.legR) {
          if (n.skate) {
            // Dynamic skating stance
            if (nr.body) { nr.body.position.y = 0.14; nr.body.rotation.y = 0.5; }
            nr.legL.rotation.x = -0.22; nr.legR.rotation.x = 0.22;
            if (nr.shinL) { nr.shinL.rotation.x = 0.35; nr.shinR.rotation.x = 0.35; }
            if (nr.armL && nr.armR) { nr.armL.rotation.set(0, 0, -0.55); nr.armR.rotation.set(0, 0, 0.55); }
          } else {
            // Smooth articulated walking cycle
            const ph = time * (4.4 + n.speed) + i * 1.7;
            const sw = Math.sin(ph), cw = Math.cos(ph);
            if (nr.body) { nr.body.position.y = Math.abs(sw) * 0.045; nr.body.rotation.y = 0; }
            nr.legL.rotation.x = sw * 0.65;
            nr.legR.rotation.x = -sw * 0.65;
            if (nr.shinL) { nr.shinL.rotation.x = Math.max(0, -cw * 0.72); nr.shinR.rotation.x = Math.max(0, cw * 0.72); }
            if (nr.armL && nr.armR) {
              nr.armL.rotation.set(-sw * 0.55, 0, -0.1);
              nr.armR.rotation.set(sw * 0.55, 0, 0.1);
            }
            if (nr.foreL) { nr.foreL.rotation.x = -0.35; nr.foreR.rotation.x = -0.35; }
            if (nr.head) nr.head.rotation.y = Math.sin(time * 0.8 + i) * 0.2;
          }
          if (nr.mouth && nr.mouthO) { nr.mouth.scale.setScalar(1); nr.mouthO.scale.setScalar(0.01); }
        }
      }
    });
    wheelRefs.current.forEach((o, i) => {
      if (!o) return;
      o.visible = !save.wheels.includes(i);
      o.rotation.y = time * 2 + i;
    });

    // Villager idle turn-to-player, breathing, friendly wave & floating chat marker animation
    (world.villagers || []).forEach((vil, i) => {
      const vo = villagerRefs.current[i];
      if (vo) {
        const d = Math.hypot(p.pos.x - vil.x, p.pos.z - vil.z);
        const wantYaw = d < 6.5 ? Math.atan2(p.pos.x - vil.x, p.pos.z - vil.z) : vil.ry;
        const diff = Math.atan2(Math.sin(wantYaw - vo.rotation.y), Math.cos(wantYaw - vo.rotation.y));
        vo.rotation.y += diff * (1 - Math.exp(-6 * dt));
        const vr = vil.rig;
        if (vil.bonkT > 0) {
          vil.bonkT = Math.max(0, vil.bonkT - dt);
          vo.rotation.x = -Math.sin((vil.bonkT / 0.65) * Math.PI) * 0.45;
          if (vr?.mouth && vr?.mouthO) { vr.mouth.scale.setScalar(0.01); vr.mouthO.scale.setScalar(1.05); }
        } else {
          vo.rotation.x = 0;
          if (vr?.mouth && vr?.mouthO) { vr.mouth.scale.setScalar(1); vr.mouthO.scale.setScalar(0.01); }
        }
        if (vr?.body) vr.body.position.y = Math.sin(time * 2.4 + i) * 0.025;
        if (vr?.armR && vr?.foreR) {
          if (d < 5.5 && !(vil.bonkT > 0)) {
            // Friendly wave when player walks near!
            vr.armR.rotation.set(-0.4, 0, 2.15 + Math.sin(time * 8 + i) * 0.3);
            vr.foreR.rotation.x = -0.35;
          } else {
            vr.armR.rotation.set(0, 0, 0.1 + Math.sin(time * 2.4 + i) * 0.03);
            vr.foreR.rotation.x = -0.15;
          }
        }
        if (vr?.armL) vr.armL.rotation.set(0, 0, -0.1 - Math.sin(time * 2.4 + i) * 0.03);
        if (vr?.head) vr.head.rotation.y = d < 6.5 ? 0 : Math.sin(time * 0.7 + i * 2) * 0.3;
        vo.position.y = vil.y;
      }
      const mo = markerRefs.current[i];
      if (mo) {
        mo.position.y = 2.38 + Math.sin(time * 3.2 + i) * 0.1;
        mo.rotation.y = time * 1.8 + i;
        mo.visible = !save.metVillagers.includes(vil.id) || game.nearVillager?.id === vil.id;
      }
    });

    // Sync 3D dotted throw trajectory arc & NPC lock-on ring
    if (aimGroupRef.current) {
      const showAim = !!(heldProp.current && !p.car && !p.jetpack && game.playing && !game.activeDialog);
      aimGroupRef.current.visible = showAim;
      if (showAim) {
        const a = aimInfo.current;
        const locked = !!a.target;
        aimDotMat.color.set(locked ? '#ff4757' : '#ffe066');
        const maxT = locked ? THREE.MathUtils.clamp(Math.hypot(a.target.x - a.sx, a.target.z - a.sz) / 18, 0.25, 1.25) : 0.95;
        for (let i = 0; i < 12; i++) {
          const dMesh = aimDotsRef.current[i];
          if (!dMesh) continue;
          const ti = ((i + 1) / 12) * maxT;
          const px = a.sx + a.vx * ti;
          const py = a.sy + a.vy * ti - 0.5 * 18 * ti * ti;
          const pz = a.sz + a.vz * ti;
          dMesh.visible = py > 0.05;
          dMesh.position.set(px, Math.max(0.08, py), pz);
        }
        if (aimRingRef.current) {
          aimRingRef.current.visible = locked;
          if (locked) {
            aimRingRef.current.position.set(a.target.x, a.target.y - 0.92, a.target.z);
            const pulse = 1 + Math.sin(time * 10) * 0.14;
            aimRingRef.current.scale.set(pulse, pulse, 1);
          }
        }
      }
    }

    // Sync pickable prop 3D transforms
    (world.props || []).forEach((pr, i) => {
      const po = propRefs.current[i];
      if (!po) return;
      po.position.set(pr.x, pr.y, pr.z);
      po.rotation.set(pr.rx, pr.ry, pr.rz);
    });

    // Animate taking-off, circling & landing airliner!
    (world.planes || []).forEach((pl, i) => {
      const po = planeRefs.current[i];
      if (!po) return;
      const u = ((time + (pl.offset || 0)) % pl.cycle) / pl.cycle;
      let px, py, pz, ry, pitch = 0, roll = 0;
      if (u < 0.24) {
        // Runway takeoff roll & climb east (+X)
        const s = u / 0.24;
        const ease = s * s;
        px = -195 + ease * 365;
        pz = 360;
        const lift = Math.max(0, (s - 0.55) / 0.45);
        py = 0.05 + lift * lift * 42;
        ry = Math.PI / 2;
        pitch = -lift * 0.26;
      } else if (u < 0.82) {
        // Scenic banked sky orbit over ocean, lighthouse & downtown skyline
        const s = (u - 0.24) / 0.58;
        const a = Math.PI / 2 - s * Math.PI * 1.5; // +PI/2 -> -PI
        const cx = -40, cz = 85, rx = 290, rz = 275;
        px = cx + Math.cos(a) * rx;
        pz = cz + Math.sin(a) * rz;
        const dx = Math.sin(a) * rx, dz = -Math.cos(a) * rz;
        ry = Math.atan2(dx, dz);
        py = 42 + Math.sin(s * Math.PI) * 52;
        pitch = -Math.cos(s * Math.PI) * 0.14;
        roll = 0.24;
      } else {
        // Final approach from the west descending onto the runway
        const s = (u - 0.82) / 0.18;
        px = -330 + s * 135;
        pz = 360 - (1 - s) * (1 - s) * 275;
        const dx = 135, dz = 2 * (1 - s) * 275;
        ry = Math.atan2(dx, dz);
        py = Math.max(0.05, (1 - s) * (1 - s) * 42);
        pitch = (1 - s) * 0.16;
        roll = (1 - s) * 0.18;
      }
      po.position.set(px, py, pz);
      po.rotation.order = 'YXZ';
      po.rotation.set(pitch, ry, roll);
    });

    // Cozy flickering campfire flames
    (world.campfires || []).forEach((cf, i) => {
      const f = flameRefs.current[i];
      if (f) {
        const s = 0.9 + Math.sin(time * 13 + i) * 0.14 + Math.cos(time * 21) * 0.08;
        f.scale.set(1, s, 1);
        f.rotation.y = time * 2.5;
      }
      const fl = fireLightRefs.current[i];
      if (fl) fl.intensity = 7 + Math.sin(time * 11 + i) * 2.2;
    });

    // ---------- zero-shake damped camera with mouse grab-to-look & scroll zoom ----------
    if (mouseCam.yawDelta) {
      camYaw.current += mouseCam.yawDelta;
      mouseCam.yawDelta = 0;
    }
    if (!mouseCam.dragging && mouseCam.holdT > 0) mouseCam.holdT = Math.max(0, mouseCam.holdT - dt);

    const freeLook = mouseCam.dragging || mouseCam.holdT > 0;
    const moving = p.car ? Math.abs(p.car.speed) > 0.6 : Math.abs(p.s) > 0.4;
    const targetYaw = p.car ? p.car.ry : p.yaw;
    if (!freeLook && moving && (p.car || (!p.vert && !p.rail ? p.bail <= 0 : !p.vert))) {
      const diff = Math.atan2(Math.sin(targetYaw - camYaw.current), Math.cos(targetYaw - camYaw.current));
      const yawRate = p.car ? 4.5 : (p.grounded ? 3.8 : 1.6);
      camYaw.current += diff * (1 - Math.exp(-yawRate * dt));
      mouseCam.pitch = THREE.MathUtils.lerp(mouseCam.pitch, 0, 1 - Math.exp(-2.5 * dt));
    }

      const baseDist = p.car
      ? (p.car.isHeli ? 14.5 + Math.min(3.0, Math.abs(p.car.speed) * 0.07) : (Math.max(7.6, p.car.l * 1.45 + 2.4) * (camera.aspect < 0.8 ? 1.25 : 1) + Math.min(1.8, Math.abs(p.car.speed) * 0.055)))
      : p.jetpack
        ? (camera.aspect < 0.8 ? 9.5 : 7.6) + Math.min(2.4, Math.abs(p.s) * 0.06)
        : (camera.aspect < 0.8 ? 7.4 : 5.4);
    const idealDist = baseDist * mouseCam.zoom;
    const basePitch = p.car ? 0.28 : p.jetpack ? 0.26 : 0.24;
    const pitch = THREE.MathUtils.clamp(basePitch + mouseCam.pitch, -0.22, 1.15);
    const horizDist = Math.cos(pitch) * idealDist;
    const camHeight = Math.sin(pitch) * idealDist;
    const lookH = p.car ? (p.car.type === 'bus' ? 2.6 : 1.75) : 1.5;

    // smooth look target first (eliminates physics substep micro-shake!)
    v.set(p.car ? p.car.x : p.pos.x, (p.car ? p.car.y : p.pos.y) + lookH, p.car ? p.car.z : p.pos.z);
    if (!camInit.current) {
      camTarget.current.copy(v);
      camDist.current = idealDist;
      camPos.current.set(v.x - Math.sin(camYaw.current) * horizDist, v.y + camHeight, v.z - Math.cos(camYaw.current) * horizDist);
      camInit.current = true;
    } else {
      camTarget.current.lerp(v, 1 - Math.exp(-16 * dt));
    }

    // smooth camera distance against walls (prevents pole-snapping shake!)
    v2.set(-Math.sin(camYaw.current) * horizDist, camHeight, -Math.cos(camYaw.current) * horizDist);
    const len = v2.length();
    v2.divideScalar(len);
    const hit = phys.cast(camTarget.current, v2, len);
    const desiredLen = hit ? Math.max(p.car ? 3.2 : 1.8, hit.dist - 0.35) : len;
    const distRate = desiredLen < camDist.current ? 10 : 4.5;
    camDist.current = THREE.MathUtils.lerp(camDist.current, desiredLen, 1 - Math.exp(-distRate * dt));

    v2.multiplyScalar(camDist.current).add(camTarget.current);
    camPos.current.lerp(v2, 1 - Math.exp(-(mouseCam.dragging ? 24 : 11) * dt));
    camera.position.copy(camPos.current);
    camera.lookAt(camTarget.current.x, camTarget.current.y - 0.15, camTarget.current.z);

    const wantFov = p.car
      ? 58 + Math.min(10, Math.abs(p.car.speed) * 0.32)
      : p.jetpack
        ? 60 + Math.min(12, Math.abs(p.s) * 0.32)
        : 58;
    if (Math.abs(camera.fov - wantFov) > 0.15) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, wantFov, 1 - Math.exp(-4 * dt));
      camera.updateProjectionMatrix();
    }

    if (isExplore) {
      sun.current.position.set(camTarget.current.x + 48, camTarget.current.y + 32, camTarget.current.z - 28);
    } else {
      sun.current.position.set(camTarget.current.x + 18, camTarget.current.y + 36, camTarget.current.z + 22);
    }
    sun.current.target.position.copy(camTarget.current);
    sun.current.target.updateMatrixWorld();
    sky.current.position.copy(camera.position);

    // Gentle animated water ripples on lake, stream & ocean
    if (tex.waterMap && tex.waterBump) {
      tex.waterMap.offset.set(time * 0.045, Math.sin(time * 0.4) * 0.03);
      tex.waterBump.offset.set(-time * 0.03, time * 0.025);
    }

    ui.current += dt;
    if (ui.current > 0.14) { ui.current = 0; hud.current.draw?.(); if (game.playing) emit(); }
  });

  const skyMat = useMemo(() => new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(isExplore ? '#28579a' : '#4c94ed') },
      uMid: { value: new THREE.Color(isExplore ? '#89b7df' : '#9cc8f2') },
      uHoriz: { value: new THREE.Color(isExplore ? '#f2dfc8' : '#cce6fa') },
      uSunDir: { value: new THREE.Vector3(isExplore ? 0.72 : 0.4, isExplore ? 0.42 : 0.72, isExplore ? -0.45 : 0.48).normalize() },
      uSunGlow: { value: isExplore ? 1.0 : 0.35 },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      uniform vec3 uTop, uMid, uHoriz, uSunDir;
      uniform float uSunGlow;
      varying vec3 vDir;
      void main(){
        float h = clamp(vDir.y, 0.0, 1.0);
        vec3 col = mix(uHoriz, uMid, smoothstep(0.0, 0.24, h));
        col = mix(col, uTop, smoothstep(0.20, 0.72, h));
        float sDot = max(dot(normalize(vDir), uSunDir), 0.0);
        col += vec3(1.0, 0.86, 0.64) * pow(sDot, 8.0) * 0.32 * uSunGlow;
        col += vec3(1.0, 0.96, 0.88) * smoothstep(0.9965, 0.9992, sDot) * 1.15 * uSunGlow;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  }), [isExplore]);
  const clouds = useMemo(() => Array.from({ length: 22 }, (_, i) => {
    const a = i * 2.4, r = 260 + (i % 4) * 25;
    return [Math.cos(a) * r, 45 + (i % 5) * 18, Math.sin(a) * r, 14 + (i % 3) * 8];
  }), []);

  const tex = useMemo(getTextures, []);

  return (
    <>
      <fog attach="fog" args={isExplore ? ['#d8e4ef', 115, 460] : ['#cfe0f2', 165, 680]} />
      <group ref={sky}>
        <mesh material={skyMat} renderOrder={-1}><sphereGeometry args={[620, 32, 24]} /></mesh>
        {clouds.map(([x, y, z, s], i) => (
          <group key={i} position={[x, y, z]}>
            {[[0, 0, 1], [0.6, -0.08, 0.65], [-0.6, -0.1, 0.55]].map(([a, b, k], j) => (
              <mesh key={j} position={[a * s, b * s, 0]} scale={[s * k, s * k * 0.5, s * k * 0.6]}>
                <icosahedronGeometry args={[0.7, 2]} /><meshBasicMaterial color={isExplore ? '#fff7ec' : '#f7f8ff'} fog={false} />
              </mesh>
            ))}
          </group>
        ))}
      </group>
      <hemisphereLight args={isExplore ? ['#b6d2f0', '#4f5c43', 0.65] : ['#cfe0f5', '#8c7a70', 0.72]} />
      <directionalLight ref={sun} intensity={isExplore ? 2.45 : 2.25} color={isExplore ? '#ffdfba' : '#ffecd2'} castShadow shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-38} shadow-camera-right={38} shadow-camera-top={38} shadow-camera-bottom={-38}
        shadow-camera-far={145} shadow-bias={-0.0004} shadow-normalBias={0.04} />
      {isExplore && <directionalLight position={[-120, 55, 110]} intensity={0.48} color="#9bc2f0" />}
      <pointLight ref={copLightRef} color="#ff2a40" intensity={0} distance={24} decay={1.6} />
      {world.meshes.map((item, i) => {
        const geo = item.geo || item;
        const mat = tex.threeMats[item.mat] || tex.threeMats.default;
        return <mesh key={i} geometry={geo} material={mat} castShadow={!item.noCast} receiveShadow />;
      })}
      {!isExplore && world.coastX && <OceanWaves coastX={world.coastX} tex={tex} />}
      {world.vehicles.map((c, i) => (
        <group key={'car' + i} ref={(o) => (carRefs.current[i] = o)} position={[c.x, c.y, c.z]} rotation={[0, c.ry, 0]}>
          {c.isHeli && assets?.helicopter ? (
            <HelicopterModel scene={assets.helicopter} anims={assets.helicopter_anims} vehicle={c} />
          ) : assets?.[c.type] ? (
            <GlbInstance scene={assets[c.type]} />
          ) : (
            <mesh geometry={c.geo} castShadow receiveShadow>
              <meshStandardMaterial vertexColors map={tex.carMap} bumpMap={tex.carBump} bumpScale={0.02} roughness={0.26} metalness={0.55} envMapIntensity={1.3} />
            </mesh>
          )}
          {/* Burning wreck flames after an explosion */}
          <group ref={(o) => (carFireRefs.current[i] = o)} position={[0, 1.35, 0]} visible={false}>
            <mesh position={[0, 0.55, 0]}><coneGeometry args={[1.1, 2.3, 8]} /><meshBasicMaterial color="#ff6b1c" transparent opacity={0.85} toneMapped={false} /></mesh>
            <mesh position={[0, 0.35, 0]}><coneGeometry args={[0.65, 1.5, 8]} /><meshBasicMaterial color="#ffe47a" toneMapped={false} /></mesh>
          </group>
          {/* Police roof flashing red/blue beacons */}
          {c.isPolice && (
            <>
              <mesh ref={(o) => (copRedRefs.current[i] = o)} position={[-0.36, assets?.police ? 1.54 : 1.95, assets?.police ? 0.05 : -0.2]} visible={false}>
                <boxGeometry args={[0.46, 0.2, 0.28]} /><meshBasicMaterial color="#ff2b40" toneMapped={false} />
              </mesh>
              <mesh ref={(o) => (copBlueRefs.current[i] = o)} position={[0.36, assets?.police ? 1.54 : 1.95, assets?.police ? 0.05 : -0.2]} visible={false}>
                <boxGeometry args={[0.46, 0.2, 0.28]} /><meshBasicMaterial color="#2b84ff" toneMapped={false} />
              </mesh>
            </>
          )}
        </group>
      ))}
      {world.lines.flatMap((L, i) => [0, 1, 2, 3].map((k) => (
        <group key={'train' + i + k} ref={(o) => (trainRefs.current[i * 4 + k] = o)}>
          {assets?.train_car ? (
            <GlbInstance scene={assets.train_car} />
          ) : (
            <mesh geometry={L.car} castShadow>
              <meshStandardMaterial vertexColors map={tex.carMap} bumpMap={tex.carBump} bumpScale={0.018} roughness={0.24} metalness={0.62} envMapIntensity={1.35} />
            </mesh>
          )}
        </group>
      )))}
      <Signs signs={world.signs} />
      <Billboards billboards={world.billboards} />
      {world.wheels.map((w, i) => (
        <group key={i} position={[w.x, w.y, w.z]} ref={(o) => (wheelRefs.current[i] = o)}>
          {assets?.golden_wheel ? (
            <GlbInstance scene={assets.golden_wheel} />
          ) : (
            <mesh castShadow>
              <torusGeometry args={[0.36, 0.15, 16, 32]} />
              <meshStandardMaterial color="#ffc928" emissive="#a86a00" metalness={0.55} roughness={0.25} />
            </mesh>
          )}
        </group>
      ))}
      {people.map((n, i) => <Person key={i} n={n} assets={assets} refFn={(o) => (peopleRefs.current[i] = o)} />)}
      {(world.villagers || []).map((vil, i) => (
        <Villager key={vil.id} v={vil} refFn={(o) => (villagerRefs.current[i] = o)} markerRefFn={(o) => (markerRefs.current[i] = o)} />
      ))}
      {(world.campfires || []).map((cf, i) => (
        <Campfire key={i} cf={cf} flameRefFn={(o) => (flameRefs.current[i] = o)} lightRefFn={(o) => (fireLightRefs.current[i] = o)} />
      ))}
      {(world.props || []).map((pr, i) => (
        <PickableProp key={pr.id} pr={pr} assets={assets} refFn={(o) => (propRefs.current[i] = o)} />
      ))}
      {/* Bullet & RPG Rocket pool + Multi-layer 3D Explosion Fireballs */}
      {bulletsData.current.map((_, i) => (
        <mesh key={'bul' + i} ref={(o) => (bulletRefs.current[i] = o)} visible={false}>
          <sphereGeometry args={[0.12, 8, 6]} />
          <meshBasicMaterial color="#ffe066" toneMapped={false} />
        </mesh>
      ))}
      {explosionsData.current.map((_, i) => (
        <group key={'exp' + i} ref={(o) => (explosionRefs.current[i] = o)} visible={false}>
          <mesh><icosahedronGeometry args={[1, 2]} /><meshBasicMaterial color="#ff6b1c" transparent opacity={0.82} toneMapped={false} /></mesh>
          <mesh scale={0.65}><icosahedronGeometry args={[1, 1]} /><meshBasicMaterial color="#fff1a8" toneMapped={false} /></mesh>
          <mesh scale={1.25} position={[0, 0.35, 0]}><icosahedronGeometry args={[1, 1]} /><meshBasicMaterial color="#3b363a" transparent opacity={0.42} /></mesh>
        </group>
      ))}
      <pointLight ref={expLightRef} color="#ff8528" intensity={0} distance={42} decay={1.6} />
      {(world.planes || []).map((pl, i) => (
        <mesh key={'plane' + i} ref={(o) => (planeRefs.current[i] = o)} geometry={pl.geo} castShadow receiveShadow>
          <meshStandardMaterial vertexColors map={tex.carMap} bumpMap={tex.carBump} bumpScale={0.015} roughness={0.22} metalness={0.65} envMapIntensity={1.35} />
        </mesh>
      ))}
      {(world.rockets || []).map((rk, i) => (
        <group key={'rocket' + i} ref={(o) => (rocketRefs.current[i] = o)} position={[rk.x, rk.y, rk.z]}>
          <mesh geometry={rk.geo} castShadow receiveShadow>
            <meshStandardMaterial vertexColors map={tex.carMap} bumpMap={tex.carBump} bumpScale={0.018} roughness={0.24} metalness={0.68} envMapIntensity={1.4} />
          </mesh>
          <group ref={(o) => (rocketFlameRefs.current[i] = o)} position={[0, -0.5, 0]} visible={false}>
            <mesh position={[0, -5.5, 0]} rotation={[Math.PI, 0, 0]}>
              <coneGeometry args={[3.4, 13, 12]} />
              <meshBasicMaterial color="#ff7b1c" transparent opacity={0.9} toneMapped={false} />
            </mesh>
            <mesh position={[0, -3.5, 0]} rotation={[Math.PI, 0, 0]}>
              <coneGeometry args={[2.1, 8.5, 10]} />
              <meshBasicMaterial color="#fff3a8" toneMapped={false} />
            </mesh>
          </group>
          <pointLight ref={(o) => (rocketLightRefs.current[i] = o)} position={[0, -2.5, 0]} color="#ff9b3d" intensity={0} distance={48} decay={1.5} />
        </group>
      ))}
      <group ref={aimGroupRef} visible={false}>
        {Array.from({ length: 12 }, (_, i) => (
          <mesh key={'dot' + i} ref={(o) => (aimDotsRef.current[i] = o)} geometry={PART_SPHERE} material={aimDotMat} scale={0.14 - i * 0.005} />
        ))}
        <mesh ref={aimRingRef} rotation={[-Math.PI / 2, 0, 0]} visible={false}>
          <ringGeometry args={[0.58, 0.78, 24]} />
          <meshBasicMaterial color="#ff4757" side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
      </group>
      <FlockOfBirds isExplore={isExplore} />
      <Kid rig={rig} look={save.look} assets={assets} />
    </>
  );
});

// ---------- 3D Clay Map Pin & Label Renderer (for both Minimap & FullMap!) ----------
function drawMapPin(g, x, y, pin, scale = 1, showLabel = true) {
  g.save();
  g.translate(x, y);
  const r = 13 * scale;
  // Soft 3D ground shadow
  g.fillStyle = 'rgba(25,22,36,0.34)';
  g.beginPath(); g.ellipse(0, r * 0.92, r * 0.85, r * 0.38, 0, 0, Math.PI * 2); g.fill();
  // 3D extruded clay rim (bottom thickness)
  g.fillStyle = '#2d2a3a';
  g.beginPath(); g.arc(0, r * 0.16, r + 2.2 * scale, 0, Math.PI * 2); g.fill();
  // Glossy radial-shaded 3D clay disc
  const grad = g.createRadialGradient(-r * 0.32, -r * 0.35, r * 0.12, 0, 0, r);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.28, pin.color || '#e8505f');
  grad.addColorStop(1, '#231f2e');
  g.fillStyle = grad;
  g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fill();
  // Inner crisp color core so icon pops cleanly
  g.fillStyle = pin.color || '#e8505f';
  g.beginPath(); g.arc(0, 0, r * 0.84, 0, Math.PI * 2); g.fill();
  // Top-left clay specular highlight
  g.fillStyle = 'rgba(255,255,255,0.42)';
  g.beginPath(); g.ellipse(-r * 0.3, -r * 0.38, r * 0.34, r * 0.18, -0.5, 0, Math.PI * 2); g.fill();

  // Crisp white vector glyph inside each 3D pin
  g.fillStyle = '#fffaf2';
  g.strokeStyle = '#fffaf2';
  g.lineWidth = 2.1 * scale;
  g.lineCap = 'round'; g.lineJoin = 'round';
  const u = r * 0.52;
  const k = pin.icon;
  if (k === 'hospital') {
    g.fillRect(-u * 0.3, -u * 0.9, u * 0.6, u * 1.8);
    g.fillRect(-u * 0.9, -u * 0.3, u * 1.8, u * 0.6);
  } else if (k === 'church') {
    g.fillRect(-u * 0.24, -u * 0.95, u * 0.48, u * 1.9);
    g.fillRect(-u * 0.72, -u * 0.45, u * 1.44, u * 0.42);
  } else if (k === 'police') {
    g.beginPath();
    g.moveTo(0, -u); g.lineTo(u * 0.85, -u * 0.5); g.lineTo(u * 0.65, u * 0.55); g.lineTo(0, u); g.lineTo(-u * 0.65, u * 0.55); g.lineTo(-u * 0.85, -u * 0.5);
    g.closePath(); g.fill();
  } else if (k === 'plane') {
    g.beginPath();
    g.moveTo(0, -u); g.lineTo(u * 0.25, -u * 0.2); g.lineTo(u * 0.95, u * 0.15); g.lineTo(u * 0.95, u * 0.42);
    g.lineTo(u * 0.22, u * 0.25); g.lineTo(u * 0.22, u * 0.75); g.lineTo(u * 0.52, u * 0.95); g.lineTo(-u * 0.52, u * 0.95);
    g.lineTo(-u * 0.22, u * 0.75); g.lineTo(-u * 0.22, u * 0.25); g.lineTo(-u * 0.95, u * 0.42); g.lineTo(-u * 0.95, u * 0.15);
    g.lineTo(-u * 0.25, -u * 0.2); g.closePath(); g.fill();
  } else if (k === 'rocket') {
    g.beginPath();
    g.moveTo(0, -u * 1.05); g.quadraticCurveTo(u * 0.6, -u * 0.2, u * 0.42, u * 0.65);
    g.lineTo(u * 0.82, u * 0.95); g.lineTo(0, u * 0.62); g.lineTo(-u * 0.82, u * 0.95);
    g.lineTo(-u * 0.42, u * 0.65); g.quadraticCurveTo(-u * 0.6, -u * 0.2, 0, -u * 1.05);
    g.fill();
  } else if (k === 'heli') {
    g.font = `900 ${Math.round(r * 1.15)}px 'Lilita One', sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('H', 0, scale * 1);
  } else if (k === 'skate') {
    g.beginPath(); g.moveTo(-u * 0.9, u * 0.25); g.lineTo(u * 0.9, -u * 0.35); g.stroke();
    g.beginPath(); g.arc(-u * 0.45, u * 0.55, u * 0.24, 0, Math.PI * 2); g.arc(u * 0.48, u * 0.22, u * 0.24, 0, Math.PI * 2); g.fill();
  } else if (k === 'lighthouse') {
    g.beginPath(); g.moveTo(-u * 0.45, u * 0.9); g.lineTo(-u * 0.22, -u * 0.65); g.lineTo(u * 0.22, -u * 0.65); g.lineTo(u * 0.45, u * 0.9); g.closePath(); g.fill();
    g.beginPath(); g.arc(0, -u * 0.85, u * 0.28, 0, Math.PI * 2); g.fill();
  } else if (k === 'civic' || k === 'museum') {
    g.beginPath(); g.moveTo(-u * 0.95, -u * 0.2); g.lineTo(0, -u * 0.95); g.lineTo(u * 0.95, -u * 0.2); g.closePath(); g.fill();
    g.fillRect(-u * 0.72, -u * 0.1, u * 0.26, u * 0.85);
    g.fillRect(-u * 0.13, -u * 0.1, u * 0.26, u * 0.85);
    g.fillRect(u * 0.46, -u * 0.1, u * 0.26, u * 0.85);
    g.fillRect(-u * 0.9, u * 0.72, u * 1.8, u * 0.24);
  } else if (k === 'book') {
    g.beginPath();
    g.moveTo(-u * 0.85, -u * 0.6); g.lineTo(0, -u * 0.35); g.lineTo(u * 0.85, -u * 0.6);
    g.lineTo(u * 0.85, u * 0.65); g.lineTo(0, u * 0.88); g.lineTo(-u * 0.85, u * 0.65); g.closePath(); g.fill();
  } else if (k === 'anchor') {
    g.beginPath(); g.moveTo(0, -u * 0.8); g.lineTo(0, u * 0.8); g.moveTo(-u * 0.55, -u * 0.35); g.lineTo(u * 0.55, -u * 0.35); g.stroke();
    g.beginPath(); g.arc(0, u * 0.15, u * 0.68, 0.25, Math.PI - 0.25); g.stroke();
  } else if (k === 'train') {
    g.beginPath(); g.roundRect(-u * 0.68, -u * 0.88, u * 1.36, u * 1.48, u * 0.32); g.fill();
    g.fillStyle = pin.color || '#2b8a6b';
    g.fillRect(-u * 0.46, -u * 0.56, u * 0.92, u * 0.52);
    g.fillStyle = '#fffaf2';
    g.beginPath(); g.moveTo(-u * 0.5, u * 0.68); g.lineTo(-u * 0.72, u * 0.98); g.moveTo(u * 0.5, u * 0.68); g.lineTo(u * 0.72, u * 0.98); g.stroke();
  }

  // Crisp clay pill label underneath the 3D icon
  if (showLabel && pin.label) {
    const fs = Math.round(13 * scale);
    g.font = `800 ${fs}px 'Nunito', sans-serif`;
    const tw = g.measureText(pin.label).width;
    const pw = tw + 12 * scale, ph = fs + 7 * scale;
    const py = r + 5 * scale;
    g.fillStyle = '#2d2a3a';
    g.beginPath(); g.roundRect(-pw / 2, py + 1.5 * scale, pw, ph, ph / 2); g.fill();
    g.fillStyle = '#fff6ea';
    g.strokeStyle = '#2d2a3a'; g.lineWidth = 2 * scale;
    g.beginPath(); g.roundRect(-pw / 2, py, pw, ph, ph / 2); g.fill(); g.stroke();
    g.fillStyle = '#2d2a3a';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(pin.label, 0, py + ph / 2 + 0.5 * scale);
  }
  g.restore();
}

// ---------- HUD ----------
function Minimap({ hud }) {
  const ref = useRef();
  useEffect(() => {
    hud.current.draw = () => {
      const { player: p, mapImage, mapBounds } = hud.current;
      const c = ref.current;
      if (!c || !p || !mapImage) return;
      const mb = mapBounds || { ox: 250, oz: 310 };
      const g = c.getContext('2d');
      g.fillStyle = game.exploreMode ? '#5c8c54' : '#62b6e0'; g.fillRect(0, 0, 240, 240);
      const z = game.exploreMode ? 1.35 : 0.95;
      g.save(); g.translate(120, 120); g.scale(z, z);
      g.drawImage(mapImage, -(p.pos.x + mb.ox) * 2, -(p.pos.z + mb.oz) * 2);
      for (const car of hud.current.cars || []) {
        if (car === p.car) continue;
        if (car.isPolice) {
          g.fillStyle = Math.floor(Date.now() / 220) % 2 ? '#ff3344' : '#2b84ff';
          g.fillRect((car.x - p.pos.x) * 2 - 4, (car.z - p.pos.z) * 2 - 4, 8, 8);
        } else {
          g.fillStyle = '#4d5270';
          g.fillRect((car.x - p.pos.x) * 2 - 3, (car.z - p.pos.z) * 2 - 3, 6, 6);
        }
      }
      // 3D landmark pins & crisp labels on the Minimap!
      for (const pin of hud.current.mapPins || []) {
        const px = (pin.x - p.pos.x) * 2, py = (pin.z - p.pos.z) * 2;
        if (Math.abs(px) < 200 && Math.abs(py) < 200) drawMapPin(g, px, py, pin, 0.92, true);
      }
      for (const vil of hud.current.villagers || []) {
        const met = save.metVillagers.includes(vil.id);
        g.fillStyle = met ? '#69d58a' : '#ffe066';
        g.strokeStyle = '#2d2a3a';
        g.lineWidth = 2;
        g.beginPath();
        g.arc((vil.x - p.pos.x) * 2, (vil.z - p.pos.z) * 2, 5, 0, Math.PI * 2);
        g.fill(); g.stroke();
      }
      g.restore();
      g.save(); g.translate(120, 120); g.rotate(Math.PI - p.yaw);
      g.beginPath(); g.moveTo(0, -20); g.lineTo(15, 16); g.lineTo(0, 9); g.lineTo(-15, 16); g.closePath();
      g.fillStyle = '#1e9bff'; g.strokeStyle = '#0d4f8c'; g.lineWidth = 4; g.stroke(); g.fill(); g.restore();
    };
  }, [hud]);
  return (
    <button className="map" aria-label="Open map" onClick={() => setMenu('map')}>
      <canvas ref={ref} width="240" height="240" /><span>N</span>
    </button>
  );
}
function FullMap({ hud }) {
  const ref = useRef();
  const mb = hud.current.mapBounds || { ox: 250, oz: 310, w: 520, d: 560 };
  useEffect(() => {
    const { player: p, mapImage } = hud.current;
    if (!ref.current || !p || !mapImage) return;
    const g = ref.current.getContext('2d');
    g.drawImage(mapImage, 0, 0);
    // Crisp 3D clay landmark pins & pill labels across the Full Map!
    for (const pin of hud.current.mapPins || []) {
      drawMapPin(g, (pin.x + mb.ox) * 2, (pin.z + mb.oz) * 2, pin, 1.55, true);
    }
    for (const vil of hud.current.villagers || []) {
      const met = save.metVillagers.includes(vil.id);
      g.fillStyle = met ? '#69d58a' : '#ffe066';
      g.strokeStyle = '#2d2a3a'; g.lineWidth = 3;
      g.beginPath(); g.arc((vil.x + mb.ox) * 2, (vil.z + mb.oz) * 2, 9, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    g.fillStyle = '#1e9bff'; g.strokeStyle = '#fff'; g.lineWidth = 5;
    g.beginPath(); g.arc((p.pos.x + mb.ox) * 2, (p.pos.z + mb.oz) * 2, 14, 0, 7); g.fill(); g.stroke();
  }, [hud, mb]);
  return <canvas ref={ref} width={mb.w * 2} height={mb.d * 2} className="fullmap" />;
}

function Joystick() {
  const knob = useRef(), id = useRef(null);
  const move = (e) => {
    if (e.pointerId !== id.current) return;
    const r = e.currentTarget.getBoundingClientRect(), R = r.width / 2;
    let x = (e.clientX - r.left - R) / (R * 0.7), y = (e.clientY - r.top - R) / (R * 0.7);
    const m = Math.max(1, Math.hypot(x, y)); x /= m; y /= m;
    pad.x = x; pad.y = -y;
    knob.current.style.transform = `translate(${x * R * 0.45}px, ${y * R * 0.45}px)`;
  };
  const end = (e) => { if (e.pointerId !== id.current) return; id.current = null; pad.x = pad.y = 0; knob.current.style.transform = ''; };
  return (
    <div className="stick" onPointerDown={(e) => { id.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
      onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <i className="up" /><i className="dn" /><i className="lf" /><i className="rt" /><b ref={knob} />
    </div>
  );
}
// 3D clay-sculpted Police Wanted Star SVG (metallic bevel + specular highlight + extruded rim)
const WantedStar = ({ on, idx }) => (
  <span className={'wstar' + (on ? ' on' : '')} style={{ '--i': idx }}>
    <svg viewBox="0 0 36 36" aria-hidden="true">
      <defs>
        <linearGradient id={`ws-g-${idx}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fff7b8" />
          <stop offset="45%" stopColor="#ffc928" />
          <stop offset="100%" stopColor="#d97a16" />
        </linearGradient>
      </defs>
      {/* Extruded 3D clay shadow base */}
      <path d="M18 4.2l4.1 8.3 9.1 1.3-6.6 6.4 1.6 9.1L18 25l-8.2 4.3 1.6-9.1-6.6-6.4 9.1-1.3z"
        transform="translate(0,2.4)" fill="#2d2a3a" stroke="#2d2a3a" strokeWidth="2.4" strokeLinejoin="round" />
      {/* Glossy 3D star body */}
      <path className="wstar-fill" d="M18 3.2l4.1 8.3 9.1 1.3-6.6 6.4 1.6 9.1L18 24l-8.2 4.3 1.6-9.1-6.6-6.4 9.1-1.3z"
        fill={on ? `url(#ws-g-${idx})` : 'rgba(255,246,234,0.28)'} stroke="#2d2a3a" strokeWidth="2.4" strokeLinejoin="round" />
      {/* Inner 3D bevel highlight */}
      {on && (
        <path d="M18 7.6l2.4 5 5.4.8-3.9 3.8.9 5.3-4.8-2.5-4.8 2.5.9-5.3-3.9-3.8 5.4-.8z"
          fill="rgba(255,255,255,0.34)" />
      )}
    </svg>
  </span>
);

const SkaterIcon = ({ tilt }) => (
  <svg viewBox="0 0 48 48" aria-hidden="true">
    <circle cx="25" cy="8" r="5" fill="#fff" />
    <path d="M10 18l10-3 8 1 9-2M24 17l-3 11 7 4-1 7M21 28l-7 5-1 6" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M8 42l30-2" stroke="#fff" strokeWidth="3" strokeLinecap="round" transform={`rotate(${tilt} 23 41)`} />
  </svg>
);

// Custom tactile 3D clay-style SVG game icons (zero emojis!)
const GameIcon = ({ kind }) => {
  const s = { stroke: '#2d2a3a', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' };
  return (
    <svg className="gicon" viewBox="0 0 32 32" aria-hidden="true">
      {kind === 'bag' && (
        <>
          <path d="M11 9V7a5 5 0 0 1 10 0v2" fill="none" {...s} strokeWidth="2.8" />
          <rect x="6" y="9" width="20" height="19" rx="6" fill="#e8505f" {...s} />
          <path d="M9 12h14" stroke="#ff8d98" strokeWidth="2" strokeLinecap="round" />
          <rect x="10" y="17" width="12" height="7" rx="3" fill="#ffc928" {...s} />
          <circle cx="16" cy="20.5" r="1.4" fill="#2d2a3a" />
        </>
      )}
      {kind === 'skate' && (
        <>
          <rect x="3" y="12" width="26" height="6.5" rx="3.2" transform="rotate(-12 16 15)" fill="#e8505f" {...s} />
          <path d="M8 14.5l15-3.2" stroke="#ffc928" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="10.5" cy="22" r="3" fill="#fff3d1" {...s} />
          <circle cx="22.5" cy="19.5" r="3" fill="#fff3d1" {...s} />
        </>
      )}
      {kind === 'jetpack' && (
        <>
          <rect x="6" y="7" width="7.5" height="15" rx="3.8" fill="#c7d0dc" {...s} />
          <rect x="18.5" y="7" width="7.5" height="15" rx="3.8" fill="#c7d0dc" {...s} />
          <path d="M6.5 11.5h6.5M19 11.5h6.5" stroke="#e8505f" strokeWidth="3.2" strokeLinecap="round" />
          <rect x="13" y="11" width="6" height="7" rx="2" fill="#4de8ff" {...s} />
          <path d="M9.8 22l-2 6 2-1.8 2 1.8zM22.2 22l-2 6 2-1.8 2 1.8z" fill="#ff9f2e" stroke="#e8505f" strokeWidth="1.4" strokeLinejoin="round" />
        </>
      )}
      {kind === 'fists' && (
        <>
          <rect x="6" y="10" width="20" height="15" rx="6" fill="#f2b992" {...s} />
          <path d="M11 10v7M16 10v7M21 10v7" {...s} />
          <path d="M8 19c2 1.5 6 1.5 10 0" fill="none" stroke="#d99268" strokeWidth="2" strokeLinecap="round" />
        </>
      )}
      {kind === 'pistol' && (
        <>
          <path d="M5 10h20a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H15l-2.5 8.5a2 2 0 0 1-2 1.5H7.2a1.8 1.8 0 0 1-1.7-2.3L7.5 18H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z" fill="#5e677a" {...s} />
          <path d="M8 13h14" stroke="#9aa6bd" strokeWidth="2" strokeLinecap="round" />
          <path d="M10.5 18.5l-2 7" stroke="#b97a4a" strokeWidth="3.2" strokeLinecap="round" />
        </>
      )}
      {kind === 'smg' && (
        <>
          <rect x="4" y="10" width="21" height="7.5" rx="2.5" fill="#495163" {...s} />
          <path d="M25 13h4" stroke="#2d2a3a" strokeWidth="3" strokeLinecap="round" />
          <path d="M16 17.5l2.5 9.5h-4l-2-9.5z" fill="#323745" {...s} />
          <path d="M8 17.5l-1.5 7.5h3.8l1.2-7.5z" fill="#b97a4a" {...s} />
          <path d="M8 12.8h12" stroke="#8c97ad" strokeWidth="2" strokeLinecap="round" />
        </>
      )}
      {kind === 'rpg' && (
        <>
          <rect x="3" y="13" width="20" height="6.5" rx="2.5" fill="#5d7852" {...s} />
          <path d="M22 12l7 4.2-7 4.2z" fill="#e8505f" {...s} />
          <path d="M4 12.5v7.5" stroke="#ffc928" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M11 19.5l-1.5 6M17 19.5l1 5" stroke="#2d2a3a" strokeWidth="2.6" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
};

function start() {
  initAudio();
  document.activeElement?.blur();
  setMenu(null);
}

const ControlsList = ({ isExplore }) => (
  isExplore ? (
    <dl>
      <dt>Walk &amp; explore</dt><dd>W A S D or Arrow keys</dd>
      <dt>Look around</dt><dd>Grab &amp; drag mouse (Scroll: Zoom)</dd>
      <dt>Sprint</dt><dd>Shift</dd>
      <dt>Jump</dt><dd>Space</dd>
      <dt>Talk to villagers</dt><dd>E or F</dd>
      <dt>Pick up / Drop / Throw</dt><dd>R (Click or Q to throw)</dd>
      <dt>Pause / Switch map</dt><dd>P or Esc</dd>
    </dl>
  ) : (
    <dl>
      <dt>Drive, walk, skate</dt><dd>W A S D or Arrow keys</dd>
      <dt>Look around</dt><dd>Grab &amp; drag mouse (Scroll: Zoom)</dd>
      <dt>Steal / enter / exit car</dt><dd>F</dd>
      <dt>Drift (car) / Ollie or Jump</dt><dd>Space</dd>
      <dt>Turbo boost / Sprint</dt><dd>Shift</dd>
      <dt>Horn / Police siren / Jingle</dt><dd>H</dd>
      <dt>Walk or Skate toggle</dt><dd>E</dd>
      <dt>Punch NPCs</dt><dd>Left-Click or Q</dd>
      <dt>Pick up / Drop / Throw</dt><dd>R (Click or Q to throw)</dd>
      <dt>Jetpack (fly in sky)</dt><dd>G (Space: Climb · C: Descend)</dd>
      <dt>Skate tricks</dt><dd>J, K, L</dd>
      <dt>Pause / Switch map</dt><dd>P or Esc</dd>
    </dl>
  )
);

function MapPicker({ onPick }) {
  return (
    <div className="mappicker" role="radiogroup" aria-label="Choose map">
      {MAPS.map((mp) => (
        <button
          key={mp.id}
          type="button"
          className={'mapcard' + (game.mapId === mp.id ? ' on' : '')}
          aria-pressed={game.mapId === mp.id}
          onClick={() => onPick(mp.id)}
        >
          <div className="mapcard-head">
            <strong>{mp.name}</strong>
            <em>{mp.tag}</em>
          </div>
          <span>{mp.desc}</span>
        </button>
      ))}
    </div>
  );
}

function Menu({ hud }) {
  const [showControls, setShowControls] = useState(false);
  if (!game.menu) return null;
  const isExplore = game.mapId === 'mountain';
  if (game.menu === 'start') return (
    <div className="veil start">
      <h1>CLAY<br />SKATE</h1>
      <p>{isExplore ? 'Peaceful mountain cabins & lake view — walk, explore & chat with villagers' : 'Open-world coastal sandbox — skate, steal cars, drift & outrun the cops'}</p>
      <MapPicker onPick={(id) => selectMap(id, false)} />
      <button className="primary" onClick={start}>Play {MAPS.find((m) => m.id === game.mapId)?.name}</button>
      <ControlsList isExplore={isExplore} />
    </div>
  );
  return (
    <div className="veil">
      <div className="sheet">
        <h2>{game.menu === 'map' ? (isExplore ? 'Valley map' : 'City map') : 'Settings'}</h2>
        {game.menu === 'map' ? <FullMap hud={hud} /> : (
          <>
            {isExplore ? (
              <p>Exploring <strong>Pinecrest Lake</strong>. Villagers met <strong>{save.metVillagers.length}/{game.villagerCount || 7}</strong>.</p>
            ) : (
              <p>Total score <strong>{Math.round(save.total).toLocaleString()}</strong>. Golden wheels <strong>{save.wheels.length}/20</strong>.</p>
            )}
            <h3>Switch Map</h3>
            <MapPicker onPick={(id) => selectMap(id, true)} />
            <p style={{ fontSize: 12, opacity: 0.78, marginTop: 10 }}>
              GLB assets loaded: <strong>{hud.current.glbCount || 0}/{Object.keys(ASSET_PATHS).length}</strong>{hud.current.glbCount ? ' (swap any .glb in ./assets/ & refresh)' : ' (run npm start to load ./assets/*.glb)'}
            </p>
            <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 6 }}>
              <button className="link" onClick={() => setShowControls((v) => !v)}>{showControls ? 'Hide controls' : 'Show controls'}</button>
              <button className="link" onClick={() => { game.musicMuted = !game.musicMuted; emit(); }}>{game.musicMuted ? 'Turn music on' : 'Turn music off'}</button>
              <button className="link" onClick={() => { game.muted = !game.muted; emit(); }}>{game.muted ? 'Turn sound on' : 'Turn sound off'}</button>
            </div>
            {showControls && (
              <div className="ctrlbox">
                <ControlsList isExplore={isExplore} />
              </div>
            )}
          </>
        )}
        <button className="primary" onClick={start}>Resume</button>
      </div>
    </div>
  );
}

function Hud({ hud }) {
  useGame();
  const m = MISSIONS[save.mission];
  const inCar = game.inCar;
  const isExplore = game.exploreMode;
  const dlg = game.activeDialog;
  return (
    <>
      {game.menu !== 'start' && (
        <div className="hud">
          <Minimap hud={hud} />
          <button className="pause" aria-label="Settings" onClick={() => setMenu('pause')}><i /><i /></button>
          {isExplore ? (
            <>
              <div className="mission">
                <em>★</em>
                <div>
                  <strong>Pinecrest Lake</strong>
                  <span>
                    {save.metVillagers.length >= (game.villagerCount || 7)
                      ? 'You met all villagers! Enjoy the lake view.'
                      : `Explore & talk to villagers (${save.metVillagers.length}/${game.villagerCount || 7})`}
                  </span>
                </div>
              </div>
              <div className="score">Villagers {save.metVillagers.length}/{game.villagerCount || 7}</div>
              {game.toastT > 0 && <div className="toast" role="status">{game.toast}</div>}
              {!dlg && game.nearVillager && (
                <button className="prompt" onClick={() => openDialog(game.nearVillager)}>
                  Press <b>E</b> or <b>F</b> to talk to {game.nearVillager.name} ({game.nearVillager.role})
                </button>
              )}
              {!dlg && !game.nearVillager && game.nearProp && (
                <button className="prompt" onClick={() => { press.pickup = true; }}>
                  Press <b>R</b> to pick up {game.nearProp.name}
                </button>
              )}
              {!dlg && game.heldProp && (
                <>
                  <div className={'crosshair' + (game.aimLocked ? ' lock' : '')} />
                  <div className="speedo">
                    <b>{game.heldProp.name}</b>{game.aimLocked ? ` → 🎯 ${game.aimLocked}` : ''}
                    <small>Drag Mouse: Aim · Left-Click / Q: Throw · R: Drop</small>
                  </div>
                </>
              )}
              {dlg && (
                <div className="dialog" role="dialog" aria-label={`Talking to ${dlg.villager.name}`}>
                  <div className="dialog-head">
                    <strong>{dlg.villager.name}</strong>
                    <em>{dlg.villager.role}</em>
                  </div>
                  <p className="dialog-text">{dlg.text}</p>
                  <div className="dialog-opts">
                    {dlg.villager.options.map((opt, idx) => (
                      <button key={idx} className="dialog-btn" onClick={() => chooseDialogOption(opt)}>
                        {opt.label}
                      </button>
                    ))}
                    <button className="dialog-btn close" onClick={closeDialog}>Goodbye</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="mission">
                <em>!</em>
                <div>
                  <strong>{m ? m[0] : 'All missions done'}</strong>
                  <span>{m ? m[1] : 'Skate or cruise wherever you like'}{m && m[2] > 1 ? ` (${Math.floor(save.progress).toLocaleString()}/${m[2].toLocaleString()})` : ''}</span>
                  {game.contest > 0 && m?.[3] === 'contest' && <span>{Math.ceil(game.contest)}s left</span>}
                </div>
              </div>
              {game.wanted > 0 && (
                <div className="wanted flash" aria-label={`Wanted level ${game.wanted} stars`}>
                  {[1, 2, 3, 4, 5].map((s) => <WantedStar key={s} idx={s} on={s <= game.wanted} />)}
                </div>
              )}
              <div className="score">{Math.round(save.total).toLocaleString()} pts</div>
              {game.combo > 0 && <div className="combo"><b>{Math.round(game.combo).toLocaleString()} × {Math.max(1, game.mult)}</b><span>{game.names.join(' + ')}</span></div>}
              {game.toastT > 0 && <div className="toast" role="status">{game.toast}</div>}
              {!inCar && game.nearLaunch && (
                <button className="prompt" onClick={() => { press.pickup = true; }}>
                  🚀 Press <b>F</b> or <b>R</b> at Space Control Console to Launch Spaceship!
                </button>
              )}
              {!inCar && !game.nearLaunch && game.nearCar && (
                <div className="prompt">Press <b>F</b> to {game.nearCar.isHeli ? 'fly' : game.nearCar.mode === 'parked' ? 'drive' : 'steal'} {game.nearCar.name}</div>
              )}
              {!inCar && !game.jetpack && !game.nearCar && game.nearProp && (
                <button className="prompt" onClick={() => { press.pickup = true; }}>
                  Press <b>R</b> to pick up {game.nearProp.name}
                </button>
              )}
              {!inCar && !game.jetpack && game.heldProp && (
                <>
                  <div className={'crosshair' + (game.aimLocked ? ' lock' : '')} />
                  <div className="speedo">
                    <b>{game.heldProp.name}</b>{game.aimLocked ? ` → 🎯 ${game.aimLocked}` : ''}
                    <small>Drag Mouse: Aim · Left-Click / Q: Throw · R: Drop</small>
                  </div>
                </>
              )}
              {inCar && (
                <div className="speedo">
                  {hud.current.player?.car?.isHeli ? (
                    <>
                      <b>{game.speedKmh}</b>KM/H · <b>{game.altitude}m</b> ALT
                      <small>Space: Climb · C: Descend · Shift: Turbo · F: Exit</small>
                    </>
                  ) : hud.current.player?.car?.isWater ? (
                    <>
                      <b>{game.speedKmh}</b>KM/H
                      <small>Space: Wave Jump · Shift: Turbo · F: Exit</small>
                    </>
                  ) : (
                    <>
                      <b>{game.speedKmh}</b>KM/H
                      <small>Space: Drift · Shift: Turbo · H: {hud.current.player?.car?.isPolice ? 'Siren' : hud.current.player?.car?.type === 'icecream' ? 'Jingle' : 'Horn'} · F: Exit</small>
                    </>
                  )}
                </div>
              )}
              {!inCar && game.jetpack && (
                <div className="speedo">
                  <b>{game.speedKmh}</b>KM/H · <b>{game.altitude}m</b> ALT
                  <small>Space: Climb · C: Descend · Shift: Turbo · G: Jetpack Off</small>
                </div>
              )}
              {!inCar && !game.jetpack && !game.heldProp && game.weapon > 0 && (
                <div className="crosshair" />
              )}
              {!inCar && (
                <>
                  <button className={'wpill' + (game.weapon > 0 || game.jetpack ? ' armed' : '')} title="Inventory: Gear & Weapons (1-4, E, G)" onClick={() => { game.wepOpen = !game.wepOpen; game.wepBarT = 0; emit(); }}>
                    <GameIcon kind={game.jetpack ? 'jetpack' : game.weapon > 0 ? WEAPONS[game.weapon].id : (game.onBoard ? 'skate' : 'bag')} />
                    <span>{game.jetpack ? 'Jetpack' : game.weapon > 0 ? WEAPONS[game.weapon].name : (game.onBoard ? 'Skate' : 'Pack')}</span>
                  </button>
                  {(game.wepOpen || game.wepBarT > 0) && (
                    <div className="wbar" role="toolbar" aria-label="Inventory">
                      <div className="wsec">GEAR</div>
                      <button className={'wbtn' + (game.onBoard && !game.jetpack ? ' on' : '')} onClick={() => { if (game.jetpack) press.jetpack = true; press.board = true; game.wepOpen = false; emit(); }}>
                        <GameIcon kind="skate" /><span>Skateboard</span><b>E</b>
                      </button>
                      <button className={'wbtn' + (game.jetpack ? ' on' : '')} onClick={() => { press.jetpack = true; game.wepOpen = false; emit(); }}>
                        <GameIcon kind="jetpack" /><span>Jetpack</span><b>G</b>
                      </button>
                      <div className="wsec">WEAPONS</div>
                      {WEAPONS.map((w, idx) => (
                        <button key={w.id} className={'wbtn' + (!game.jetpack && game.weapon === idx ? ' on' : '')} onClick={() => { if (game.jetpack) press.jetpack = true; game.weapon = idx; game.wepOpen = false; game.wepBarT = 1.4; emit(); }}>
                          <GameIcon kind={w.id} /><span>{w.name}</span><b>{idx + 1}</b>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
              {game.carNameT > 0 && <div className="carbadge">{game.carName}</div>}
            </>
          )}
        </div>
      )}
      <Menu hud={hud} />
    </>
  );
}

function App() {
  const mapId = useMapId();
  const [ready, setReady] = useState(null);
  const [error, setError] = useState('');
  const hud = useRef({});
  const assetsRef = useRef(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await Promise.race([document.fonts.load("40px 'Lilita One'"), new Promise((r) => setTimeout(r, 1500))]);
        const world = mapId === 'mountain' ? buildMountainWorld() : buildWorld();
        const assetsPromise = assetsRef.current ? Promise.resolve(assetsRef.current) : loadGlbAssets();
        const [phys, assets] = await Promise.all([createPhysics(world.colliders), assetsPromise]);
        if (cancelled) return;
        assetsRef.current = assets;
        hud.current.glbCount = Object.keys(assets).filter((k) => !k.endsWith('_anims')).length;
        setReady({ mapId, world, phys, assets });
      } catch (e) { if (!cancelled) { console.error(e); setError(String(e.message || e)); } }
    })();
    return () => { cancelled = true; };
  }, [mapId]);
  if (error) return <div className="loading">The game could not start: {error}. Try a current version of Chrome, Safari, Edge or Firefox.</div>;
  if (!ready) return <div className="loading">Building the world…</div>;
  return (
    <>
      <Canvas shadows dpr={[1, 1.5]} gl={{ antialias: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 0.94 }} camera={{ fov: 58, near: 0.15, far: 900, position: [120, 3, 78] }}>
        <Game key={ready.mapId} {...ready} hud={hud} />
      </Canvas>
      <Hud hud={hud} />
    </>
  );
}
createRoot(document.getElementById('app')).render(<App />);
