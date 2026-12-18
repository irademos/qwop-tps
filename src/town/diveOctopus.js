// Town diving at night: the octopus. Under water at night (time under at night adds up across
// dives — after OCTO_FIRST_S of it, a roll every OCTO_CHECK_S at OCTO_CHANCE, OCTO_COOLDOWN_S of
// it after the last one; never while the shark's about) the canoe's octopus (`octopus.glb` —
// clips Swim, Hurt, Attack Left, Attack Right; faces +Z, origin at its underside) turns up out in
// the murk (OCTO_SPAWN_R, ahead of the player more or less) and swims in (`approach`, the Swim
// clip) to just off them, level with them (OCTO_DIST — the side it came from), where it holds
// (`hold`, following them as they swim, facing them) and attacks with a tentacle from its left or
// its right (Attack Left / Right, OCTO_STRIKE_AT of the clip — ctx.onStrike, OCTO_DAMAGE): no
// sword under water to block it with, so OCTO_ATTACKS of them and it's had its fun and swims off
// (`leave`).
//   - Getting away: holding on to a grabbed fish (townDive.js `grab` → update's `escape`) it can't
//     keep up and lets them go (`leave`); and it follows only as fast as OCTO_HOLD_CHASE — swimming
//     faster than that (the golden elixir) leaves it behind, and OCTO_ESCAPE_DIST off its spot it
//     gives up (`leave`). A tentacle only lands within OCTO_REACH of them.
//   - An arrow on its string (townDive.js `shoot`) hitting it before then (`hitBy`) sticks: it
//     reels (Hurt) and bolts (`tow`) — away and off to one side, weaving, the player dragged along
//     behind on the string, like the shark (but no steering it — it goes where it likes; the
//     string tied in at its back — `tailLocal`) — for OCTO_TOW_S, then the string snaps and it's gone.
// The same interface as diveShark.js (hitBy / hook / release / isTowing / holder), so townDive.js
// tows the player behind either.
// Only the player's own (a shared town's others don't see it).
//
// Dev console: townDive.debug().octopus() — { state, … }; townDive.debug().spawnOctopus().

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { stylizeObject } from '../environment/artStyle.js';
import { OCTOPUS_MODEL_URL } from './townOctopus.js';

const OCTO_SCALE = 3.2;            // as the canoe's (~2.75 m across, ~1.25 m tall)
const OCTO_MID = 0.6;              // m from its origin (its underside) up to its middle
const OCTO_NIGHT = 0.999;          // ctx night level (0 … 1) it comes at: full night
const OCTO_FIRST_S = 10;           // s under water at night (all dives together) before the first roll
const OCTO_CHECK_S = 7;            // s under water at night between rolls…
const OCTO_CHANCE = 0.3;           // …this likely each
const OCTO_COOLDOWN_S = 75;        // s under water after one's gone before the next roll
const OCTO_SPAWN_R = [13, 17];     // m off it turns up (the fog's at ~30: a shape in the murk)
const OCTO_SPAWN_SPREAD = 1.0;     // rad either side of the way the player faces
const OCTO_MIN_DEPTH = 3;          // m of water where it turns up
const OCTO_SWIM_SPEED = 4.5;       // m/s swimming in (as the canoe's)
const OCTO_APPROACH_MAX_S = 10;    // s: not there by then, it gives up (leave)
const OCTO_DIST = 1.9;             // m from the player's middle it holds, attacking
const OCTO_FOLLOW = 5;             // 1/s easing after them while it holds…
const OCTO_HOLD_CHASE = 4.5;       // …but no faster than this, m/s (diving's 2.4; with the golden elixir ~6.2)
const OCTO_ESCAPE_DIST = 4.5;      // m off the spot it holds at: left behind, it gives up (leave)
const OCTO_REACH = 3.2;            // m from its middle to theirs a tentacle reaches
const OCTO_SURFACE_S = 0.5;        // s settling in before the first attack
const OCTO_ATTACK_GAP_S = [0.6, 1.4]; // s between attacks (a dive's breath is short)
const OCTO_ATTACK_RATE = 1.3;      // the attack clips' speed (as the canoe's: ~2.6 s of wind-up)
const OCTO_STRIKE_AT = 3.4;        // s into an attack clip: the tentacle lands
const OCTO_ATTACKS = 3;            // attacks, then it swims off
const OCTO_DAMAGE = 1;             // health segments a tentacle takes
const OCTO_HIT_R = 1.1;            // m round its middle an arrow hits it
const OCTO_TOW_SPEED = 4.2;        // m/s bolting with the arrow in it
const OCTO_TOW_S = [12, 18];       // s dragging them before the string snaps
const OCTO_TOW_WANDER = 0.9;       // rad/s it weaves about
const OCTO_TOW_WHIP = 4.5;         // rad/s it whips round, hit, to bolt…
const OCTO_TOW_WHIP_SPEED = 1.2;   // …this slow till it's facing away
const OCTO_LEAVE_SPEED = 5;        // m/s
const OCTO_LEAVE_S = 5;            // s swimming off, then gone
const OCTO_TURN = 1.6;             // rad/s turning (towing / leaving)
const OCTO_FADE_S = 0.2;           // s crossfading clips
const CLIPS = { swim: 'Swim', hurt: 'Hurt', left: 'Attack Left', right: 'Attack Right' };
const SWIM_RATE = { approach: 1, hold: 0.5, tow: 2.2, leave: 1.4 };

const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * ctx: { scene, getWaterLevel(x, z) → Y | null, getBottom(x, z, level) → the bottom's Y,
 *   onAppear(), onArrive(), onStrike(at, damage), onLeave() }
 */
export function createDiveOctopus(ctx) {
  let gltf = null;
  let loading = null;
  const load = () => {
    loading ??= new GLTFLoader().loadAsync(OCTOPUS_MODEL_URL).then((g) => {
      stylizeObject(g.scene);
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
      gltf = g;
    }).catch((err) => { console.warn('[diveOctopus] model failed to load:', err); });
    return loading;
  };

  // (one model, made the first time one comes, reused after)
  const holder = new THREE.Group();
  holder.name = 'dive-octopus';
  let model = null, mixer = null, actions = {}, action = null;
  const build = () => {
    if (model || !gltf) return !!model;
    model = cloneSkinned(gltf.scene);
    model.scale.setScalar(OCTO_SCALE);
    model.position.y = -OCTO_MID;   // (the holder sits at its middle)
    holder.add(model);
    mixer = new THREE.AnimationMixer(model);
    for (const [key, name] of Object.entries(CLIPS)) {
      const clip = gltf.animations.find((cl) => cl.name === name);
      if (clip) actions[key] = mixer.clipAction(clip);
    }
    return true;
  };
  const play = (key, { rate = 1, once = false } = {}) => {
    const a = actions[key];
    if (!a) return;
    if (action === a && !once) { a.timeScale = rate; return; }
    if (action && action !== a) action.fadeOut(OCTO_FADE_S);
    a.reset();
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    a.timeScale = rate;
    a.fadeIn(action && action !== a ? OCTO_FADE_S : 0).play();
    action = a;
  };
  const clipDone = () => !action?.isRunning() || action.time >= action.getClip().duration - 0.01;

  let state = null;          // null (none) | 'approach' | 'hold' | 'tow' | 'leave'
  let sub = 'settle';        // holding: 'settle' | 'wait' | 'attack' | 'hurt'
  let t = 0, stateS = 0, subT = 0;
  let heading = 0, speed = 0;
  let side = 'left', struck = false, attacks = 0;
  let towDir = 0;
  const bearing = new THREE.Vector3();   // from the player out to where it holds (flat, unit)
  let underT = 0, nextRollAt = OCTO_FIRST_S;
  const pos = holder.position;           // its middle
  const _target = new THREE.Vector3();
  const _a = new THREE.Vector3();
  const _seg = new THREE.Vector3();

  const setState = (s, dur = 0) => {
    state = s; t = 0; stateS = dur;
    if (s !== 'hold') play('swim', { rate: SWIM_RATE[s] ?? 1 });
  };
  const remove = () => {
    holder.removeFromParent();
    mixer?.stopAllAction();
    action = null;
    state = null;
    nextRollAt = underT + OCTO_COOLDOWN_S;
  };
  const leave = () => {
    if (state === 'leave') return;
    setState('leave', OCTO_LEAVE_S);
    ctx.onLeave?.();
  };
  const turnToward = (target, rate, dt) => {
    heading += THREE.MathUtils.clamp(wrap(target - heading), -rate * dt, rate * dt);
  };
  const waterAt = (x, z) => {
    const level = ctx.getWaterLevel(x, z);
    if (!Number.isFinite(level)) return null;
    return { level, bottom: ctx.getBottom(x, z, level) };
  };
  const deepEnough = (x, z, min) => { const w = waterAt(x, z); return !!w && w.level - w.bottom >= min; };

  const spawn = (center, facing) => {
    if (state || !build()) return false;
    for (let k = 0; k < 14; k++) {
      const a = facing + rand(-OCTO_SPAWN_SPREAD, OCTO_SPAWN_SPREAD);
      const r = rand(...OCTO_SPAWN_R);
      const x = center.x + Math.sin(a) * r, z = center.z + Math.cos(a) * r;
      const w = waterAt(x, z);
      if (!w || w.level - w.bottom < OCTO_MIN_DEPTH) continue;
      pos.set(x, THREE.MathUtils.clamp(center.y + rand(-1, 1), w.bottom + 1, w.level - 1), z);
      heading = Math.atan2(center.x - x, center.z - z);
      speed = 0;
      attacks = 0;
      holder.rotation.set(0, heading, 0);
      ctx.scene.add(holder);
      action = null;
      setState('approach', OCTO_APPROACH_MAX_S);
      ctx.onAppear?.();
      return true;
    }
    return false;
  };

  /** Each frame. under: the player's under water; center: their middle; night: 0 … 1; quiet: not
   *  now (the shark's about); escape: they're being pulled off by a grabbed fish (it lets them go);
   *  chance: × OCTO_CHANCE (townDive.js: 0 out of the deep). */
  const update = (dt, { under, center, facing, night = 0, quiet = false, escape = false, chance = 1 }) => {
    if (under && center && !state && night >= OCTO_NIGHT) {
      underT += dt;
      if (!gltf) load();
      if (underT >= nextRollAt) {
        nextRollAt = underT + OCTO_CHECK_S;
        if (!quiet && Math.random() < OCTO_CHANCE * chance) spawn(center, facing);
      }
    }
    if (!state) return;
    // The dive's over (up at the surface, washed ashore…): it's off
    if ((!under || !center) && state !== 'leave') leave();
    // (holding on to a fish, they're pulled away from it: it lets them go)
    else if (escape && (state === 'approach' || state === 'hold')) leave();
    t += dt;
    const toX = center ? center.x - pos.x : 0, toZ = center ? center.z - pos.z : 0;
    const flat = Math.hypot(toX, toZ);
    const toward = Math.atan2(toX, toZ);
    let vx = 0, vy = 0, vz = 0;
    if (state === 'approach') {
      // In to just off them, on the side it's coming from, level with them
      bearing.set(-toX, 0, -toZ);
      if (flat > 1e-3) bearing.divideScalar(flat); else bearing.set(0, 0, 1);
      _target.copy(center).addScaledVector(bearing, OCTO_DIST);
      _a.subVectors(_target, pos);
      const d = _a.length();
      turnToward(toward, 3, dt);
      speed += (OCTO_SWIM_SPEED - speed) * Math.min(1, dt * 2);
      if (d > 1e-3) { const s = Math.min(d, speed * dt) / dt / d; vx = _a.x * s; vy = _a.y * s; vz = _a.z * s; }
      if (d < 0.4) {
        state = 'hold'; t = 0; sub = 'settle'; subT = 0; speed = 0;
        play('swim', { rate: SWIM_RATE.hold });
        ctx.onArrive?.(pos);
      } else if (t >= stateS) leave();
    } else if (state === 'hold') {
      // Just off them, following as they swim, facing them; the tentacles
      _target.copy(center).addScaledVector(bearing, OCTO_DIST);
      _a.subVectors(_target, pos);
      const off = _a.length();
      // (left behind — they swam off faster than it can follow: it gives up)
      if (off > OCTO_ESCAPE_DIST) { leave(); return; }
      const step = Math.min(off * (1 - Math.exp(-OCTO_FOLLOW * dt)), OCTO_HOLD_CHASE * dt);
      if (off > 1e-6) pos.addScaledVector(_a, step / off);
      turnToward(toward, 5, dt);
      subT += dt;
      if (sub === 'settle') {
        if (subT > OCTO_SURFACE_S) { sub = 'wait'; subT = -rand(...OCTO_ATTACK_GAP_S); }
      } else if (sub === 'wait') {
        if (subT > 0) {
          if (attacks >= OCTO_ATTACKS) { leave(); }
          else {
            side = Math.random() < 0.5 ? 'left' : 'right';
            struck = false;
            sub = 'attack'; subT = 0;
            play(side, { rate: OCTO_ATTACK_RATE, once: true });
          }
        }
      } else if (sub === 'attack') {
        const at = action?.time ?? 0;
        if (!struck && at >= OCTO_STRIKE_AT) {
          struck = true;
          attacks += 1;
          // (where it lands: the player's middle, a little toward it — if they're in reach)
          _a.copy(center).lerp(pos, 0.25);
          if (pos.distanceTo(center) <= OCTO_REACH) ctx.onStrike?.(_a, OCTO_DAMAGE);
        } else if (struck && clipDone()) {
          sub = 'wait'; subT = -rand(...OCTO_ATTACK_GAP_S);
          play('swim', { rate: SWIM_RATE.hold });
        }
      }
    } else if (state === 'tow') {
      // Bolting: away and off to the side, weaving; turned back from shallows
      towDir += rand(-1, 1) * OCTO_TOW_WANDER * dt * 3;
      const turning = Math.abs(wrap(towDir - heading)) > 0.5;
      turnToward(towDir, turning ? OCTO_TOW_WHIP : OCTO_TURN * 1.5, dt);
      speed += ((turning ? OCTO_TOW_WHIP_SPEED : OCTO_TOW_SPEED) - speed) * Math.min(1, dt * 3);
      // (reeling from the arrow first, then swimming hard)
      if (sub === 'hurt' && t > 0.9) { sub = 'tow'; play('swim', { rate: SWIM_RATE.tow }); }
      vx = Math.sin(heading) * speed; vz = Math.cos(heading) * speed; vy = Math.sin(t * 0.9) * 0.4;
      if (t >= stateS) leave();
    } else if (state === 'leave') {
      // (turned round first — not through them — then off)
      const facingThem = center && Math.abs(wrap(toward - heading)) < Math.PI / 2;
      if (center && flat < 12) turnToward(toward + Math.PI, facingThem ? 4 : OCTO_TURN, dt);
      speed += ((facingThem && flat < 4 ? 0.3 : OCTO_LEAVE_SPEED) - speed) * Math.min(1, dt * 1.5);
      vx = Math.sin(heading) * speed; vz = Math.cos(heading) * speed; vy = -0.4;
      if (t >= stateS || (center && flat > 28)) { remove(); return; }
    }
    if (state === 'tow' || state === 'leave') {
      // (shallows ahead: turned away, toward deeper water)
      const ax = pos.x + Math.sin(heading) * 4, az = pos.z + Math.cos(heading) * 4;
      if (!deepEnough(ax, az, 2.2)) {
        heading += 2.2 * dt;
        if (state === 'tow') towDir = heading;
      }
    }
    pos.x += vx * dt; pos.y += vy * dt; pos.z += vz * dt;
    const w = waterAt(pos.x, pos.z);
    if (w) pos.y = THREE.MathUtils.clamp(pos.y, w.bottom + OCTO_MID + 0.2, w.level - 0.8);
    holder.rotation.y = heading;
    mixer?.update(dt);
  };

  // Does the segment a → b pass within OCTO_HIT_R of its middle? Only while it's coming for them
  const hitBy = (a, b) => {
    if (state !== 'approach' && state !== 'hold') return false;
    _seg.subVectors(b, a);
    const lenSq = _seg.lengthSq();
    _a.subVectors(pos, a);
    const u = lenSq > 1e-8 ? THREE.MathUtils.clamp(_a.dot(_seg) / lenSq, 0, 1) : 0;
    _a.addScaledVector(_seg, -u);
    return _a.lengthSq() <= OCTO_HIT_R * OCTO_HIT_R;
  };

  return {
    update,
    hitBy,
    /** Speared (hitBy was true): it reels and bolts away from `from` (the player), dragging them along. */
    hook(from) {
      const away = Math.atan2(pos.x - from.x, pos.z - from.z);
      towDir = away + (Math.random() < 0.5 ? 1 : -1) * rand(0.4, 1.1);
      speed = 0;
      state = 'tow'; t = 0; stateS = rand(...OCTO_TOW_S);
      sub = 'hurt';
      play('hurt', { rate: 1.4, once: true });
    },
    /** The string's gone (the dive ended, it snapped): it swims off. */
    release() { if (state === 'tow') leave(); },
    /** Where the string's tied in, in the holder's frame (its back, behind the head; it faces +Z). */
    tailLocal: new THREE.Vector3(0, 0.25, -0.75),
    isTowing: () => state === 'tow',
    isHere: () => !!state,
    holder,
    preload: load,
    clear() { if (state) remove(); },
    debug: () => ({ state, sub, t, attacks, pos: pos.clone(), heading, speed, underT, nextRollAt, loaded: !!gltf }),
    /** (dev) one now, out ahead of `center` */
    spawnNow: (center, facing) => load().then(() => spawn(center, facing)),
  };
}
