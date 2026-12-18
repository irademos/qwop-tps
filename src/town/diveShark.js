// Town diving: the jaguar shark. Rarely, under water (time under adds up across dives — after
// SHARK_FIRST_S of it, a roll every SHARK_CHECK_S at SHARK_CHANCE, SHARK_COOLDOWN_S of it after
// the last one), a big shark (`jaguar_shark.glb` — one clip, Swim; swimming, its head is the model's +Z)
// turns up out in the murk in front of them (SHARK_SPAWN_R, SHARK_SPAWN_SPREAD of the way they
// face) and crosses their view out there (`prowl`, SHARK_PROWL_S — kept in front of them as they
// swim, SHARK_PROWL_R off) before it turns and charges in (`charge`, the Swim clip sped up) — at
// where they were when it set off (`chargeAt`, fixed then: it doesn't follow them, so swimming out
// of its way dodges it; it bites only if its mouth comes within SHARK_BITE_DIST of them).
//   - It reaches them (or that spot): a bite if they're still there (SHARK_DAMAGE — ctx.onBite), on past them (`pass`, SHARK_PASS_S),
//     round in front again (`prowl`, SHARK_REPROWL_S) and another charge — SHARK_ATTACKS charges
//     (bitten or missed) and it swims off (`leave`).
//   - An arrow on its string (townDive.js `shoot`) hits it first (`hitBy`): it sticks in it and
//     the shark bolts (`tow`) — away and off to one side, wandering, the player dragged along
//     behind on the string (townDive.js keeps them within the string's length of the arrow) — for
//     SHARK_TOW_S — steered by the player (`steer`: the phone's tilt, townDive.js; the string's
//     tied in toward its tail — `tailLocal`; steered it stops turning back from shallows, so it
//     can be run aground: water under SHARK_BEACH_DEPTH at its middle → `beached`, the string
//     let go (townDive.js sees `isBeached()`), lying on its side flopping on the shore for
//     SHARK_BEACH_S, then `wiggle` — upright, backing out wriggling into deeper water and
//     turning round — and it swims off), then the string snaps (townDive.js sees `isTowing()` go false) and it's gone
//     (`leave`).
// Only the player's own (a shared town's others don't see it).
//
// The hammerhead (diveCreatures.js HAMMERHEAD — the Aquatic Animal Models pack's) is this same
// beast with its own model: ctx { name, url, len, headNegZ (its head is −Z swimming), meshopt }.
// Unlit materials (the jaguar shark's) are dimmed at night by hand; lit ones (the
// hammerhead's) are left to the scene's light.
//
// Dev console: townDive.debug().shark() — { state, … }; townDive.debug().spawnShark().

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const SHARK_MODEL_URL = '/assets/props/jaguar_shark.glb?v=1';
const DEFAULT_LEN = 4.2;           // m nose to tail (the jaguar shark's ~7 m scaled down — ctx.len)
const SHARK_FIRST_S = 15;          // s under water (all dives together) before the first roll
const SHARK_CHECK_S = 8;           // s under water between rolls…
const SHARK_CHANCE = 0.14;         // …this likely each
const SHARK_COOLDOWN_S = 100;      // s under water after one's gone before the next roll
const SHARK_SPAWN_R = [12, 15];    // m off it turns up (the fog's at ~30: a shape in the murk)
const SHARK_SPAWN_SPREAD = 0.6;    // rad either side of the way the player faces
const SHARK_MIN_DEPTH = 3;         // m of water where it turns up
const SHARK_PROWL_S = [3.5, 6];    // s crossing their view out there before it charges
const SHARK_REPROWL_S = [1.5, 3];  // s of it between charges
const SHARK_PROWL_MAX_S = 8;       // s more at most, waiting to be in front of them, before it charges anyway
const SHARK_PROWL_R = 12;          // m out in front of them it keeps
const SHARK_PROWL_SWEEP = 0.6;     // rad either side of the way they face it crosses
const SHARK_PROWL_FRONT = 1;       // rad off the way they face it may be to charge (and ≥ 0.7 × SHARK_PROWL_R out)
const SHARK_PROWL_SPEED = 2.6;     // m/s (faster, up to SHARK_PROWL_CATCH, when off its spot)
const SHARK_PROWL_CATCH = 7;       // m/s
const SHARK_ATTACKS = 3;           // charges (bitten or missed) before it swims off
const SHARK_PASS_S = 1.3;          // s on past them after a charge
const SHARK_CHARGE_SPEED = 6.5;    // m/s
const SHARK_CHARGE_TURN = 4;       // rad/s it turns toward the spot it's charging at (`chargeAt`)
const SHARK_CHARGE_REACH = 1;      // m from that spot: it's there (or once it's gone on past it)
const SHARK_CHARGE_MAX_S = 7;      // s: not there by then, it gives up (leave)
const SHARK_BITE_DIST = 1.3;       // m from its mouth to the player's middle: the bite
const SHARK_DAMAGE = 2;            // health segments a bite takes
const SHARK_TOW_SPEED = 4.2;       // m/s bolting with the arrow in it
const SHARK_TOW_S = [12, 18];      // s dragging them before the string snaps
const SHARK_BEACH_DEPTH = 1;       // m of water at its middle, towing: run aground
const SHARK_BEACH_S = 10;          // s lying on the shore before it wiggles back in
const SHARK_BEACH_SLIDE = 2.6;     // m/s it slides on up the shore while still in the water…
const SHARK_BEACH_SLIDE_MAX = 8;   // …up to this far, till it's out of the water (SHARK_DRY_DEPTH)
const SHARK_HAUL_SLIDE_MAX = 22;   // m at most, sliding on while it hauls the player up the shore (`haul`)
const SHARK_DRY_DEPTH = 0.15;      // m of water at its middle: out on the shore
const SHARK_LIE_Y = 0.35;          // m its middle lies over the ground, on its side
const SHARK_WIGGLE_SPEED = 1.2;    // m/s backing out into the water
const SHARK_WIGGLE_DEPTH = 1.8;    // m of water: out far enough to turn round
const SHARK_WIGGLE_MAX_S = 14;     // s at most wiggling before it swims off anyway
const SHARK_TOW_WANDER = 0.9;      // rad/s it weaves about
const SHARK_TOW_WHIP = 4.5;        // rad/s it whips round, hit, to bolt…
const SHARK_TOW_WHIP_SPEED = 1.2;  // …this slow till it's facing away
const SHARK_TOW_STEER_PITCH = 0.8; // rad up / down the player's steer points it, all the way over
const SHARK_TOW_STEER = 1.5;       // rad/s the player's steer (townDive.js — the phone's tilt) turns it, all the way over
const SHARK_TAIL_Z = 0.4;          // × SHARK_LEN back from its middle the string's tied in (toward the tail)
const SHARK_LEAVE_SPEED = 5;       // m/s
const SHARK_LEAVE_S = 5;           // s swimming off, then gone
const SHARK_TURN = 1.4;            // rad/s turning (prowling / towing / leaving)
const SHARK_HIT_R = 0.55;          // m round its body line an arrow hits it
const SHARK_ANIM_RATE = { prowl: 1.2, charge: 2.6, pass: 2.2, tow: 2.8, leave: 2, beached: 0.9, wiggle: 2.4 };
const SHARK_NIGHT_DIM = 0.7;       // its (unlit) colour × (1 − this × night)

const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * ctx: { scene, getWaterLevel(x, z) → Y | null, getBottom(x, z, level) → the bottom's Y,
 *   getGround(x, z) → the ground's Y on land (beached), onAppear(), onBite(mouthPos, damage) }
 */
export function createDiveShark(ctx) {
  const SHARK_LEN = ctx.len || DEFAULT_LEN;
  const url = ctx.url || SHARK_MODEL_URL;
  let model = null;          // the loaded scene, its head turned to +Z, centred, scaled
  let mixer = null, swimAction = null;
  let loading = null;
  const holder = new THREE.Group();
  holder.rotation.order = 'YXZ';
  const materials = [];
  const _box = new THREE.Box3();
  const load = () => {
    const loader = new GLTFLoader();
    if (ctx.meshopt) loader.setMeshoptDecoder(MeshoptDecoder);
    loading ??= loader.loadAsync(url).then((g) => {
      const m = g.scene;
      m.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.frustumCulled = false;
        (Array.isArray(o.material) ? o.material : [o.material]).forEach((mat) => {
          // (only an unlit one's dimmed by hand at night — a lit one darkens with the scene)
          if (mat && mat.isMeshBasicMaterial && !materials.includes(mat)) { mat.userData.sharkColor = mat.color.clone(); materials.push(mat); }
        });
      });
      // (measured posed — the Swim clip's first frame: its rest pose lies on its side, long
      // along Y; swimming, its head is +Z. Centred on its middle, scaled to SHARK_LEN)
      const inner = new THREE.Group();
      // (head −Z: turned round so it's +Z like the jaguar shark's)
      const turn = new THREE.Group();
      if (ctx.headNegZ) turn.rotation.y = Math.PI;
      turn.add(m);
      inner.add(turn);
      mixer = new THREE.AnimationMixer(m);
      const clip = g.animations.find((a) => /swim/i.test(a.name)) || g.animations[0];
      if (clip) { swimAction = mixer.clipAction(clip); swimAction.play(); mixer.update(0); }
      inner.updateMatrixWorld(true);
      const box = new THREE.Box3();
      m.traverse((o) => {
        if (!o.isMesh) return;
        if (o.isSkinnedMesh) { o.computeBoundingBox(); box.union(_box.copy(o.boundingBox).applyMatrix4(o.matrixWorld)); }
        else box.expandByObject(o);
      });
      const size = box.getSize(new THREE.Vector3());
      const s = SHARK_LEN / Math.max(size.z, 1e-3);
      const mid = box.getCenter(new THREE.Vector3());
      inner.scale.setScalar(s);
      inner.position.copy(mid).multiplyScalar(-s);
      holder.add(inner);
      model = inner;
    }).catch((err) => { console.warn(`[diveShark] ${url} failed to load:`, err); });
    return loading;
  };

  let state = null;          // null (none) | 'prowl' | 'charge' | 'pass' | 'tow' | 'leave'
  let attacks = 0;           // charges made this time
  let t = 0, stateS = 0;
  let heading = 0, pitch = 0, speed = 0;
  let prowlDir = 1;
  let towDir = 0;
  let towSteer = 0;          // −1 … 1 (+ = left), the player's steer while it tows
  let towSteerV = 0;         // −1 … 1 (+ = up), the player's steer up / down while it tows
  let roll = 0, rollSide = 1;  // lying on its side, beached
  let backDir = 0;           // the way back out to sea (beached: behind it)
  let turning = false;       // wiggling: out far enough, turning round
  let slid = 0;              // m slid up the shore, beached
  let hauling = false;       // beached, still hauling the player up out of the water (townDive.js)
  let underT = 0, nextRollAt = SHARK_FIRST_S;
  const pos = holder.position;
  const fwd = new THREE.Vector3();
  const mouth = new THREE.Vector3();
  const chargeAt = new THREE.Vector3();   // where the player was when it set off charging
  let chargeMin = Infinity;               // m: the closest it's come to that spot (flat)
  const _a = new THREE.Vector3();
  const _p = new THREE.Vector3();
  const _seg = new THREE.Vector3();

  const setState = (s, dur = 0) => {
    state = s; t = 0; stateS = dur;
    if (swimAction) swimAction.timeScale = SHARK_ANIM_RATE[s] ?? 1;
  };
  const remove = () => {
    holder.removeFromParent();
    state = null;
    nextRollAt = underT + SHARK_COOLDOWN_S;
  };
  const turnToward = (target, rate, dt) => {
    heading += THREE.MathUtils.clamp(wrap(target - heading), -rate * dt, rate * dt);
  };
  // (the water there: { level, bottom } or null)
  const waterAt = (x, z) => {
    const level = ctx.getWaterLevel(x, z);
    if (!Number.isFinite(level)) return null;
    return { level, bottom: ctx.getBottom(x, z, level) };
  };
  const deepEnough = (x, z, min) => { const w = waterAt(x, z); return !!w && w.level - w.bottom >= min; };

  const spawn = (center, facing) => {
    if (state || !model) return false;
    for (let k = 0; k < 14; k++) {
      const a = facing + rand(-SHARK_SPAWN_SPREAD, SHARK_SPAWN_SPREAD);
      const r = rand(...SHARK_SPAWN_R);
      const x = center.x + Math.sin(a) * r, z = center.z + Math.cos(a) * r;
      const w = waterAt(x, z);
      if (!w || w.level - w.bottom < SHARK_MIN_DEPTH) continue;
      pos.set(x, THREE.MathUtils.clamp(center.y + rand(-1, 1.5), w.bottom + 1, w.level - 1), z);
      prowlDir = Math.random() < 0.5 ? 1 : -1;
      // (swimming across their view, round them)
      heading = Math.atan2(center.x - x, center.z - z) + prowlDir * Math.PI / 2;
      pitch = 0;
      speed = SHARK_PROWL_SPEED;
      ctx.scene.add(holder);
      attacks = 0;
      setState('prowl', rand(...SHARK_PROWL_S));
      ctx.onAppear?.();
      return true;
    }
    return false;
  };

  // (chance: × SHARK_CHANCE — townDive.js: less out of the deep)
  const update = (dt, { under, center, facing, night = 0, quiet = false, chance = 1 }) => {
    if (under && center && !state) {
      underT += dt;
      if (!model) load();
      if (underT >= nextRollAt) {
        nextRollAt = underT + SHARK_CHECK_S;
        if (!quiet && Math.random() < SHARK_CHANCE * chance) spawn(center, facing);
      }
    }
    if (!state) return;
    // The dive's over (up at the surface, washed ashore…): it's gone, unless it's already off
    if (!under || !center) {
      if (state !== 'leave' && state !== 'beached' && state !== 'wiggle') setState('leave', SHARK_LEAVE_S);
    }
    t += dt;
    if (state === 'beached' || state === 'wiggle') { updateBeach(dt, night); return; }
    const toX = center ? center.x - pos.x : 0, toZ = center ? center.z - pos.z : 0;
    const flat = Math.hypot(toX, toZ);
    const toward = Math.atan2(toX, toZ);
    let wantPitch = 0;
    if (state === 'prowl') {
      // Out in front of them (kept there as they swim / turn), crossing their view, then the charge
      const sweep = prowlDir * SHARK_PROWL_SWEEP * (2 * Math.min(1, t / Math.max(stateS, 0.1)) - 1);
      const a = facing + sweep;
      const tx = center.x + Math.sin(a) * SHARK_PROWL_R - pos.x, tz = center.z + Math.cos(a) * SHARK_PROWL_R - pos.z;
      const off = Math.hypot(tx, tz);
      // (near its spot: across their view, the way it's crossing; off it: straight there)
      const along = facing + prowlDir * Math.PI / 2;
      const k = THREE.MathUtils.clamp((off - 2) / 4, 0, 1);
      turnToward(k >= 1 ? Math.atan2(tx, tz) : wrap(along + wrap(Math.atan2(tx, tz) - along) * k), SHARK_TURN * (1 + k), dt);
      const want = THREE.MathUtils.clamp(SHARK_PROWL_SPEED + off * 0.35, SHARK_PROWL_SPEED, SHARK_PROWL_CATCH);
      speed += (want - speed) * Math.min(1, dt * 2);
      wantPitch = THREE.MathUtils.clamp(Math.atan2(center.y - pos.y, Math.max(flat, 1)), -0.4, 0.4) * 0.5;
      const inFront = flat >= SHARK_PROWL_R * 0.7 && Math.abs(wrap(Math.atan2(-toX, -toZ) - facing)) <= SHARK_PROWL_FRONT;
      if ((t >= stateS && inFront) || t >= stateS + SHARK_PROWL_MAX_S) {
        // (the spot it charges at: where they are now — it doesn't follow them after)
        chargeAt.copy(center);
        chargeMin = Infinity;
        setState('charge', SHARK_CHARGE_MAX_S);
      }
    } else if (state === 'charge') {
      const cx = chargeAt.x - pos.x, cz = chargeAt.z - pos.z;
      const cFlat = Math.hypot(cx, cz);
      chargeMin = Math.min(chargeMin, cFlat);
      // (straight on through once it's close — no circling round the spot)
      if (chargeMin > 2.5) turnToward(Math.atan2(cx, cz), SHARK_CHARGE_TURN, dt);
      speed += (SHARK_CHARGE_SPEED - speed) * Math.min(1, dt * 1.5);
      wantPitch = THREE.MathUtils.clamp(Math.atan2(chargeAt.y - pos.y, Math.max(cFlat, 0.5)), -0.9, 0.9);
      mouthPos(mouth);
      const bit = mouth.distanceTo(center) <= SHARK_BITE_DIST;
      if (bit) ctx.onBite?.(mouth, SHARK_DAMAGE);
      // (there, or gone on past the spot: a miss if they swam out of the way)
      const there = cFlat <= SHARK_CHARGE_REACH || (chargeMin < 4 && cFlat > chargeMin + 0.5);
      if (bit || there || t >= stateS) {
        // (off past them, the way it was going — then round for another, or gone)
        attacks++;
        if (attacks >= SHARK_ATTACKS) setState('leave', SHARK_LEAVE_S);
        else setState('pass', SHARK_PASS_S);
      }
    } else if (state === 'pass') {
      speed += (SHARK_LEAVE_SPEED - speed) * Math.min(1, dt * 1.5);
      if (t >= stateS) {
        prowlDir = Math.random() < 0.5 ? 1 : -1;
        setState('prowl', rand(...SHARK_REPROWL_S));
      }
    } else if (state === 'tow') {
      // Bolting: away and off to the side, weaving; turned back from shallows
      // (the player's steer turns it that way; it weaves less the more it's steered)
      towDir += rand(-1, 1) * SHARK_TOW_WANDER * dt * 3 * (1 - Math.abs(towSteer)) + towSteer * SHARK_TOW_STEER * dt;
      // (whipping round first — slowed by the hit — then off at speed)
      const turning = Math.abs(wrap(towDir - heading)) > 0.5;
      turnToward(towDir, turning ? SHARK_TOW_WHIP : SHARK_TURN * 1.5, dt);
      speed += ((turning ? SHARK_TOW_WHIP_SPEED : SHARK_TOW_SPEED) - speed) * Math.min(1, dt * 3);
      // (steered up / down: it dives / climbs that way, weaving less)
      wantPitch = Math.sin(t * 0.9) * 0.15 * (1 - Math.abs(towSteerV)) + towSteerV * SHARK_TOW_STEER_PITCH;
      if (t >= stateS) setState('leave', SHARK_LEAVE_S);
    } else if (state === 'leave') {
      if (center && flat < 12) turnToward(toward + Math.PI, SHARK_TURN, dt);
      speed += (SHARK_LEAVE_SPEED - speed) * Math.min(1, dt * 1.5);
      if (t >= stateS || (center && flat > 28)) { remove(); return; }
    }
    // (shallows ahead: turned away, toward deeper water)
    const ax = pos.x + Math.sin(heading) * 4, az = pos.z + Math.cos(heading) * 4;
    if (!deepEnough(ax, az, 2.2)) {
      // (towing, steered: it goes where it's steered — up onto the shore, even)
      heading += 2.2 * dt * (prowlDir || 1) * (state === 'tow' ? 1 - Math.abs(towSteer) : 1);
      if (state === 'tow') towDir = heading;
    }
    pitch += (wantPitch - pitch) * Math.min(1, dt * 3);
    const cp = Math.cos(pitch);
    fwd.set(Math.sin(heading) * cp, Math.sin(pitch), Math.cos(heading) * cp);
    pos.addScaledVector(fwd, speed * dt);
    const w = waterAt(pos.x, pos.z);
    // (towing into water too shallow: run aground)
    // (shallow ahead too — the shore, not a dock's post)
    const shallowAt = (x, z) => { const v = waterAt(x, z); return !v || v.level - v.bottom < SHARK_BEACH_DEPTH; };
    if (state === 'tow' && shallowAt(pos.x, pos.z) && shallowAt(pos.x + Math.sin(heading) * 2, pos.z + Math.cos(heading) * 2)) {
      beach(); updateBeach(0, night); return;
    }
    if (w) pos.y = THREE.MathUtils.clamp(pos.y, w.bottom + 0.9, w.level - 0.9);
    holder.rotation.y = heading;
    holder.rotation.x = -pitch;
    holder.rotation.z = 0;
    // (unlit: dimmed at night, like the water round it)
    const k = 1 - SHARK_NIGHT_DIM * THREE.MathUtils.clamp(night, 0, 1);
    for (const m of materials) m.color.copy(m.userData.sharkColor).multiplyScalar(k);
    mixer?.update(dt);
  };

  // ── Run aground ──
  function beach() {
    setState('beached', SHARK_BEACH_S);
    backDir = heading + Math.PI;
    rollSide = Math.random() < 0.5 ? 1 : -1;
    turning = false;
    slid = 0;
    hauling = false;
  }
  // (the ground / the bottom under x, z)
  // (the bottom in the water, the map's ground on land — the water's level is given there too)
  const floorAt = (x, z) => {
    const w = waterAt(x, z);
    if (w && w.level - w.bottom > SHARK_DRY_DEPTH) return w.bottom;
    const g = ctx.getGround?.(x, z);
    return Number.isFinite(g) ? g : w ? w.bottom : pos.y - SHARK_LIE_Y;
  };
  function updateBeach(dt, night) {
    let wiggle = 0, wantRoll = 0;
    const w = waterAt(pos.x, pos.z);
    if (state === 'beached') {
      // Sliding on up the shore till it's out of the water, then to a stop — on its side, flopping
      // (and on over the land while it's still hauling the player out after it)
      const wet = (!!w && w.level - w.bottom > SHARK_DRY_DEPTH && slid < SHARK_BEACH_SLIDE_MAX)
        || (hauling && slid < SHARK_HAUL_SLIDE_MAX);
      if (wet) speed += (SHARK_BEACH_SLIDE - speed) * Math.min(1, dt * 4);
      else speed *= Math.exp(-3 * dt);
      pos.x += Math.sin(heading) * speed * dt;
      pos.z += Math.cos(heading) * speed * dt;
      slid += speed * dt;
      pos.y += (floorAt(pos.x, pos.z) + SHARK_LIE_Y - pos.y) * Math.min(1, dt * 4);
      wantRoll = rollSide * Math.PI / 2;
      wiggle = Math.sin(t * 8) * 0.12 * (0.4 + 0.6 * Math.abs(Math.sin(t * 0.7)));
      if (t >= stateS) { setState('wiggle', SHARK_WIGGLE_MAX_S); speed = 0; }
    } else {
      // Upright again, backing out wriggling till the water's deep enough, then round and off
      const depth = w ? w.level - w.bottom : 0;
      if (!turning) {
        speed += (SHARK_WIGGLE_SPEED - speed) * Math.min(1, dt * 2);
        pos.x -= Math.sin(heading) * speed * dt;
        pos.z -= Math.cos(heading) * speed * dt;
        wiggle = Math.sin(t * 7) * 0.28;
        if (depth >= SHARK_WIGGLE_DEPTH) turning = true;
      } else turnToward(backDir, 1.8, dt);
      const floor = floorAt(pos.x, pos.z);
      const want = w ? THREE.MathUtils.clamp(w.bottom + 0.9, floor + SHARK_LIE_Y, Math.max(floor + SHARK_LIE_Y, w.level - 0.9)) : floor + SHARK_LIE_Y;
      pos.y += (want - pos.y) * Math.min(1, dt * 3);
      if ((turning && Math.abs(wrap(backDir - heading)) < 0.3) || t >= stateS) {
        roll = 0;
        speed = 1.5;
        setState('leave', SHARK_LEAVE_S);
      }
    }
    roll += (wantRoll - roll) * Math.min(1, dt * 3);
    pitch += (0 - pitch) * Math.min(1, dt * 3);
    fwd.set(Math.sin(heading), 0, Math.cos(heading));
    holder.rotation.y = heading + wiggle;
    holder.rotation.x = -pitch;
    holder.rotation.z = roll;
    const k = 1 - SHARK_NIGHT_DIM * THREE.MathUtils.clamp(night, 0, 1);
    for (const m of materials) m.color.copy(m.userData.sharkColor).multiplyScalar(k);
    mixer?.update(dt);
  }

  function mouthPos(out) {
    return out.copy(pos).addScaledVector(fwd.set(Math.sin(heading) * Math.cos(pitch), Math.sin(pitch), Math.cos(heading) * Math.cos(pitch)), SHARK_LEN * 0.45);
  }

  // Does the segment a → b pass through its body (a line nose to tail, SHARK_HIT_R round it)?
  // Only while it's after them (prowling / charging / on past them between charges)
  const hitBy = (a, b) => {
    if (state !== 'prowl' && state !== 'charge' && state !== 'pass') return false;
    _seg.subVectors(b, a);
    const lenSq = _seg.lengthSq();
    mouthPos(mouth);
    for (let i = 0; i <= 6; i++) {
      // (points along the body, nose → tail)
      _p.copy(mouth).lerp(pos, i / 3);
      _a.subVectors(_p, a);
      const u = lenSq > 1e-8 ? THREE.MathUtils.clamp(_a.dot(_seg) / lenSq, 0, 1) : 0;
      _a.addScaledVector(_seg, -u);
      if (_a.lengthSq() <= SHARK_HIT_R * SHARK_HIT_R) return true;
    }
    return false;
  };

  return {
    name: ctx.name || 'shark',
    update,
    hitBy,
    /** Speared (hitBy was true): it bolts away from `from` (the player), dragging them along. */
    hook(from) {
      const away = Math.atan2(pos.x - from.x, pos.z - from.z);
      towDir = away + (Math.random() < 0.5 ? 1 : -1) * rand(0.4, 1.1);
      speed = Math.min(speed, 2);
      towSteer = 0; towSteerV = 0;
      setState('tow', rand(...SHARK_TOW_S));
    },
    /** While it tows: the player's steer, −1 … 1 (+ = left) and up / down (+ = up). */
    steer(s, v = 0) { towSteer = THREE.MathUtils.clamp(s || 0, -1, 1); towSteerV = THREE.MathUtils.clamp(v || 0, -1, 1); },
    /** Where the string's tied in, in the holder's frame (toward the tail; its head is +Z). */
    tailLocal: new THREE.Vector3(0, 0.1, -SHARK_LEN * SHARK_TAIL_Z),
    /** The string's gone (the dive ended, it snapped): it swims off. */
    release() { if (state === 'tow') setState('leave', SHARK_LEAVE_S); },
    isTowing: () => state === 'tow',
    /** Run aground (lying on the shore, or wiggling back in). */
    isBeached: () => state === 'beached' || state === 'wiggle',
    /** Beached: keep sliding on up the shore while the player's hauled out after it (townDive.js). */
    haul(on) {
      // (the haul over: the SHARK_BEACH_S lying on the shore counts from now)
      if (hauling && !on && state === 'beached') t = 0;
      hauling = !!on && state === 'beached';
    },
    /** The player's steer turns it (the octopus's can't be). */
    steerable: true,
    isHere: () => !!state,
    holder,
    preload: load,
    clear() { if (state) remove(); },
    debug: () => ({ aim: (h) => { heading = h; towDir = h; }, roll, state, attacks, t, stateS, pos: pos.clone(), heading, speed, underT, nextRollAt, loaded: !!model }),
    /** (dev) one now, out ahead of `center` */
    spawnNow: (center, facing) => load().then(() => spawn(center, facing)),
  };
}
