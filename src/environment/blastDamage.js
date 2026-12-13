// Bombs knock the world down, in every mode: a bomb that goes off against a building (a placed
// house / building / cabin of the map) brings it down in a cloud of smoke — its GLB taken out
// (setMapObjectGone: hidden, no ground / walls / cover) and a heap of rubble in its place
// (src/environment/ruins.js, solid in its middle) — and the trees round the blast are felled:
// each tips over away from it, thuds down, lies there a moment and sinks away, leaving a stump.
//
// Told about every explosion by bootstrapGameApp.js' explosion listener (bombs only — not the
// wand's small blasts). A mode can take a building / tree over first (`claim(kind, object, pos)`
// → true: handled — Town's own houses become its saved ruins with rebuild jobs, its / Story's
// trees fall as its chopped ones do, src/town/townTrees.js). What's knocked down here stays down
// until reset() (a new mode picked, the map switched) puts it all back as it was.
//
// createBlastDamage({ scene, getMapObjects, cacheKey, setMapObjectGone, groundAt, setObstacles,
//   trunkAt, playSfx, isPlayerAt, claim }) → { blast(pos), update(dt), reset(), invalidate(), warm() }
//   (invalidate: the map / its islands changed — found again on the next blast, or warm() now)

import * as THREE from 'three';
import { createRuin, disposeRuin, ruinSeed } from './ruins.js';
import { createSmokeCloud } from './smokeCloud.js';

const BUILDING_RE = /house|building|cabin/i;
const TREE_RE = /tree(?!.*house)/i;
const STUMP_RE = /tree_12\.glb/i;     // (the pack's cut stump: nothing to fell)
const BUILDING_PAD = 0.9;             // m round a building's bounds a blast still hits it
const BUILDING_OVER = 1.5;            // m over its top
const TREE_FELL_R = 3.6;              // m from a tree's base a blast fells it
const FALL_ACCEL = 2.6;               // rad/s² a falling tree speeds up by
const FALL_ANGLE = 1.5;               // rad over it comes to rest
const LIE_S = 4;                      // s it lies there…
const SINK_S = 2.2;                   // …then sinks away this long
const STUMP_H = 0.45;                 // m

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export function createBlastDamage({
  scene, getMapObjects, cacheKey = () => '', setMapObjectGone, groundAt = () => 0, setObstacles = () => {},
  trunkAt = () => null, playSfx = () => {}, isPlayerAt = () => false, claim = () => false,
}) {
  let cache = null;      // { key, buildings: [{ object, inv, local, x, z, radius, file }], trees: [{ object, x, z }] }
  const ruins = new Map();   // building object → { group, obstacles }
  const felled = new Map();  // tree object → { p0, q0, s0, visible, axisL, angle, spin, phase, t, stump, sink }
  const clouds = [];
  const stumpMat = new THREE.MeshStandardMaterial({ color: 0x7a5533, roughness: 1 });
  const stumpGeo = new THREE.CylinderGeometry(1, 1.15, 1, 10).translate(0, 0.5, 0);

  const objects = () => {
    const key = cacheKey();
    if (cache && cache.key === key) return cache;
    const all = getMapObjects({ minX: -1e5, maxX: 1e5, minZ: -1e5, maxZ: 1e5 });
    const buildings = [];
    const trees = [];
    for (const o of all) {
      const file = o.file.split('/').pop();
      if (TREE_RE.test(file)) {
        if (STUMP_RE.test(file)) continue;
        const base = o.object.getWorldPosition(new THREE.Vector3());
        trees.push({ object: o.object, x: base.x, z: base.z, file });
      } else if (BUILDING_RE.test(file) && !o.local.isEmpty()) {
        buildings.push({ object: o.object, inv: o.matrix.clone().invert(), local: o.local, x: o.x, z: o.z, radius: o.radius, file, id: o.id });
      }
    }
    cache = { key, buildings, trees };
    return cache;
  };

  const syncObstacles = () => setObstacles([...ruins.values()].flatMap((r) => r.obstacles));
  const smoke = (x, z, radius, big = true) => {
    clouds.push(createSmokeCloud(scene, {
      x, z, y: groundAt(x, z),
      radius: big ? Math.max(3, radius * 1.1) : 1.4, count: big ? 40 : 8,
      life: big ? [2.8, 4.4] : [1.4, 2.4], rise: big ? 1.6 : 0.9, opacity: big ? 0.95 : 0.7,
    }));
  };

  // ── A building down ──
  const hitsBuilding = (b, pos) => {
    if (Math.abs(pos.x - b.x) > b.radius * 1.5 + BUILDING_PAD + 2 || Math.abs(pos.z - b.z) > b.radius * 1.5 + BUILDING_PAD + 2) return false;
    _v.copy(pos).applyMatrix4(b.inv);
    const l = b.local;
    // (the pad in the model's own units — a placed model may be scaled)
    const s = Math.max(1e-3, b.object.getWorldScale(new THREE.Vector3()).x);
    const pad = BUILDING_PAD / s;
    return _v.x >= l.min.x - pad && _v.x <= l.max.x + pad && _v.z >= l.min.z - pad && _v.z <= l.max.z + pad
      && _v.y >= l.min.y - pad && _v.y <= l.max.y + BUILDING_OVER / s;
  };
  const ruinBuilding = (b) => {
    if (ruins.has(b.object) || b.object.userData.mapGone) return;
    setMapObjectGone(b.object, true);
    const r = createRuin({ radius: b.radius, groundAt: (x, z) => groundAt(x, z), x: b.x, z: b.z, seed: ruinSeed(`${b.file}:${Math.round(b.x)}:${Math.round(b.z)}`) });
    scene.add(r.group);
    ruins.set(b.object, r);
    smoke(b.x, b.z, b.radius);
    playSfx('fell', new THREE.Vector3(b.x, groundAt(b.x, b.z) + 1, b.z));
    syncObstacles();
  };

  // ── A tree felled, away from the blast ──
  const fellTree = (tr, pos) => {
    const o = tr.object;
    if (felled.has(o) || !o.visible || o.userData.mapGone) return;
    let dx = tr.x - pos.x;
    let dz = tr.z - pos.z;
    const l = Math.hypot(dx, dz);
    if (l < 0.05) { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); } else { dx /= l; dz /= l; }
    o.updateWorldMatrix(true, false);
    const parentQInv = o.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
    // (up × dir: tips the top toward dir — in the parent's frame)
    const axisL = _v.set(dx, 0, dz).cross(UP).negate().normalize().applyQuaternion(parentQInv).clone();
    const box = new THREE.Box3().setFromObject(o);
    const trunk = trunkAt(tr.x, tr.z);
    const gy = groundAt(tr.x, tr.z);
    let stump = null;
    if (trunk) {
      stump = new THREE.Mesh(stumpGeo, stumpMat);
      stump.scale.set(trunk.r * 1.05, STUMP_H, trunk.r * 1.05);
      stump.position.set(trunk.x, gy - 0.05, trunk.z);
      scene.add(stump);
    }
    felled.set(o, {
      p0: o.position.clone(), q0: o.quaternion.clone(), visible: o.visible, axisL,
      angle: 0.05, spin: 0.35, phase: 'fall', t: 0, stump,
      height: Math.max(2, box.max.y - gy), parentScale: o.parent.getWorldScale(new THREE.Vector3()).y || 1,
      at: new THREE.Vector3(tr.x + dx * 3, gy + 0.5, tr.z + dz * 3),
    });
  };
  const pose = (o, f) => {
    o.quaternion.copy(_q.setFromAxisAngle(f.axisL, f.angle)).multiply(f.q0);
    o.position.copy(f.p0);
    if (f.sink) o.position.y -= f.sink / f.parentScale;
  };

  // ── An explosion at `pos` (a bomb's) ──
  const blast = (pos) => {
    if (!pos) return;
    const c = objects();
    for (const b of c.buildings) {
      if (!b.object.parent || !hitsBuilding(b, pos)) continue;
      if (claim('building', b.object, pos)) continue;
      if (isPlayerAt(b)) continue; // (the player's inside it: it stands)
      ruinBuilding(b);
    }
    for (const tr of c.trees) {
      if (Math.abs(tr.x - pos.x) > TREE_FELL_R || Math.abs(tr.z - pos.z) > TREE_FELL_R) continue;
      if (Math.hypot(tr.x - pos.x, tr.z - pos.z) > TREE_FELL_R || !tr.object.parent) continue;
      if (claim('tree', tr.object, pos)) continue;
      fellTree(tr, pos);
    }
  };

  // ── Each frame: the trees falling / lying / sinking, the smoke ──
  const update = (dt) => {
    for (let i = clouds.length - 1; i >= 0; i--) if (!clouds[i].update(dt)) clouds.splice(i, 1);
    if (!felled.size) return;
    for (const [o, f] of felled) {
      if (f.phase === 'gone') continue;
      f.t += dt;
      if (f.phase === 'fall') {
        f.spin += FALL_ACCEL * dt;
        f.angle = Math.min(FALL_ANGLE, f.angle + f.spin * dt);
        if (f.angle >= FALL_ANGLE) {
          f.phase = 'lie';
          f.t = 0;
          playSfx('fell', f.at);
          smoke(f.at.x, f.at.z, 1, false);
        }
      } else if (f.phase === 'lie') {
        // (a little bounce as it lands)
        f.angle = FALL_ANGLE - Math.max(0, Math.sin(Math.min(1, f.t / 0.35) * Math.PI)) * 0.08;
        if (f.t >= LIE_S) { f.phase = 'sink'; f.t = 0; }
      } else if (f.phase === 'sink') {
        f.sink = (f.t / SINK_S) * f.height * 0.35;
        if (f.t >= SINK_S) { f.phase = 'gone'; o.visible = false; continue; }
      }
      pose(o, f);
    }
  };

  // ── Everything back as it was (a new mode, another map) ──
  const reset = () => {
    for (const [o, r] of ruins) {
      disposeRuin(r.group);
      setMapObjectGone(o, false);
    }
    ruins.clear();
    for (const [o, f] of felled) {
      o.quaternion.copy(f.q0);
      o.position.copy(f.p0);
      o.visible = f.visible;
      f.stump?.removeFromParent();
    }
    felled.clear();
    for (const cl of clouds) cl.dispose?.();
    clouds.length = 0;
    syncObstacles();
  };

  return { blast, update, reset, invalidate: () => { cache = null; }, warm: () => { objects(); } };
}
