// Town: the sea monster that peeks out of the water at night (instead of the eye fish now and then).
//
// At night, outdoors (not in a room / the jail / a job / the night defense), now and then
// (SM_CHECK_S, SM_CHANCE; SM_FIRST_S into the night, SM_COOLDOWN_S after the last one) a sea
// monster (`sea_monster.glb` — clips idle, run, hurt, Attack_Left, Attack_Right; faces +Z, its
// left = +X, origin at its feet, ~1.6 m tall, arms ~3 m long each side) comes up in deep water
// SM_SPAWN_R off the player in place of the eye fish (bootstrapGameApp.js' `_eyeFishWanted` asks
// `town.seaMonsterOut()` — they dive and stay away meanwhile): just its eyes out of the water,
// watching (`peek`). It dives and comes up elsewhere near the player now and then (SM_PEEKS
// times), then goes. The player coming within SM_NOTICE_DIST (or hurting it) wakes it: it rises
// to its shoulders and chases them through the water (`chase` — the run clip, SM_CHASE_SPEED;
// wading into the shallows and up a low beach — ground no more than SM_SHORE_RISE over the sea —
// so it can reach someone on the shore, but not up into town), and within SM_REACH it stands and attacks (`wait` / `attack`), its long arm
// from its left or its right (Attack_Left / Attack_Right): raised high, then slammed down and
// across at SM_STRIKE_AT of the clip. Blocked — like the octopus — with the sword held across the
// arm's swing (EnemyPlayer.js' swingCrossesBlade, the blade within SM_BLOCK_REACH of where it
// lands), with the shield facing it (window.tryBlockLocalPlayerHitWithShield — the shield takes
// the wear) or inside a bubble: it reels (the hurt clip) and while it does sword swings through it
// hurt it (`seaMonsterSwordHit`, first in trySwordHit of townMode.js). Not blocked → SM_DAMAGE.
// Arrows, bombs and wand blasts hurt it any time it's up (stand-ins in T.getWeaponTargets /
// getMagicTargets — townTrade.js). It takes a lot (SM_HP): beaten, it reels and sinks into the
// deep (SM_REWARD coins). Out of reach for SM_GIVE_UP_S (the player up on land, too far off), or
// day, a room, the player down… it sinks back under and goes. In the canoe the canoe is armed
// while it's after them (T.setCanoeArmed — the sword instead of the oar). The camera's auto-aim
// turns to it (T.seaMonsterThreats). Only the player's own (a shared town's others don't see it).
//
// Dev console: town.debug().T.seaMonsterDebug() — { state, hp }; .spawn() brings one up now,
// .wake() sets it on the player.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { stylizeObject } from '../environment/artStyle.js';
import { swingCrossesBlade, PLAYER_BLOCK_MIN_ANGLE_DEG } from '../characters/EnemyPlayer.js';

export const SEA_MONSTER_MODEL_URL = '/assets/props/sea_monster.glb?v=3';
const SM_SCALE = 1.5;              // the model is ~1.6 m tall: ~2.4 m, arms ~4.5 m each side
const SM_EYE_Y = 1.3;              // model units: the water line here leaves just its eyes out (peeking)
const SM_SWIM_Y = 0.95;            // model units: the water line here, chasing (head and shoulders out)
const SM_EMISSIVE = 0.22;          // a faint glow so it reads in the dark
const SM_CHECK_S = 25;             // s between the dice rolls at night…
const SM_CHANCE = 0.3;             // …this likely each
const SM_FIRST_S = 15;             // s into the night before the first roll
const SM_COOLDOWN_S = 150;         // s after one's gone before the next roll
const SM_SPAWN_R = [13, 26];       // m from the player it comes up
const SM_SPAWN_DEPTH = 1.6;        // m of water where it peeks
const SM_TRIES = 16;
const SM_PEEKS = 3;                // times it comes up (somewhere new near the player) before it goes
const SM_WATCH_S = [20, 35];       // s peeking each time
const SM_UNDER_S = [3, 7];         // s under between peeks
const SM_RISE_S = 1.4;             // s coming up / going under
const SM_LEAVE_DIST = 50;          // m: the player further than this → it dives (and comes up nearer)
const SM_NOTICE_DIST = 11;         // m: the player this near a peeking one → it comes for them
const SM_CHASE_SPEED = 3.6;        // m/s through the water
const SM_TURN_RATE = 3;            // rad/s
const SM_WADE_DEPTH = 0.3;         // m of water it'll still wade in…
const SM_SHORE_RISE = 0.7;         // …and up the beach where the ground's no higher than this over the sea
const SM_HOLD_DIST = 2.7;          // m from the player it stops to attack
const SM_REACH = 3.6;              // m: the player within this → it attacks
const SM_MISS_DIST = 4.6;          // m: the player this far off as the arm lands → it misses
const SM_GIVE_UP_S = 10;           // s out of its reach → it sinks back under and goes
const SM_LEAVE_S = 4;              // s sinking away, then gone
const SM_LEAVE_SPEED = 2.5;        // m/s
const SM_ATTACK_GAP_S = [0.8, 1.8];// s between attacks
const SM_ATTACK_RATE = 0.9;        // the attack clips' speed (1.54 s: ~1 s of wind-up at this rate)
const SM_STRIKE_AT = 0.92;         // s into an attack clip: the arm lands
const SM_HURT_RATE = 0.8;          // the hurt clip's speed (~1.7 s to strike back in)
const SM_FADE_S = 0.2;             // s crossfading clips
const SM_HP = 45;                  // hits — it takes a lot
const SM_DAMAGE = 1;               // health segments an unblocked arm takes
const SM_REWARD = 25;              // coins for beating it
const SM_BLOCK_REACH = 1.1;        // m from where the arm lands the blade has to be
const SM_BLOCK_MIN_ANGLE_DEG = PLAYER_BLOCK_MIN_ANGLE_DEG; // a blade this near the swing's line lets it through
const SM_HIT_R = 1.7;              // m (flat) from its middle a sword tip hurts it, while it reels
const SM_SWING_GAP_S = 0.18;       // s between two sword hits
const SM_DYING_S = 2.6;            // s beaten: reeling and sinking
const SM_DYING_SINK = 0.9;         // m/s
// The slam's way in its own frame (+X its left, +Z toward the player): its left arm comes from up
// on its left down across to its right, the right one mirrored
const STRIKE_DIR = {
  left: new THREE.Vector3(-0.5, -0.9, 0).normalize(),
  right: new THREE.Vector3(0.5, -0.9, 0).normalize(),
};
const CLIPS = { idle: 'idle', run: 'run', hurt: 'hurt', left: 'Attack_Left', right: 'Attack_Right' };
const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const easeInOut = (u) => u * u * (3 - 2 * u);

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownSeaMonster(T, ctx) {
  let gltf = null;
  let loading = null;
  // (the water's see-through: whatever's under the surface is cut away, so peeking shows just its
  // eyes and swimming its head and shoulders — kept at the water line under it in place())
  const waterCut = new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e4);
  const load = () => {
    loading ??= new GLTFLoader().loadAsync(SEA_MONSTER_MODEL_URL).then((g) => {
      if (ctx.renderer) ctx.renderer.localClippingEnabled = true;
      stylizeObject(g.scene);
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          m.clippingPlanes = [waterCut];
          if (!m.map || !('emissive' in m)) continue;
          m.emissive = new THREE.Color(0xffffff);
          m.emissiveMap = m.map;
          m.emissiveIntensity = SM_EMISSIVE;
        }
      });
      gltf = g;
    }).catch((err) => { console.warn('[townSeaMonster] model failed to load:', err); });
    return loading;
  };

  // The one monster: { root, mixer, actions, action, state, t, x, z, yaw, y, hp, side, struck,
  // peeks, watchS, underS, sink, outOfReach, lastHitAt, lastSwing, proxy }
  let m = null;
  let nextRollAt = 0;      // T.simT of the next dice roll
  let nightSince = null;   // T.simT it's been night (outdoors) since
  let armedByUs = false;
  let toldHowTo = false;

  const waterY = (x, z) => ctx.getWaterY(x, z);
  const depth = (x, z) => (waterY(x, z) == null ? 0 : ctx.waterDepth(x, z) ?? 0);
  const play = (key, { rate = 1, once = false } = {}) => {
    const a = m.actions[key];
    if (!a) return;
    if (m.action && m.action !== a) m.action.fadeOut(SM_FADE_S);
    a.reset();
    a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = once;
    a.timeScale = rate;
    a.fadeIn(m.action && m.action !== a ? SM_FADE_S : 0).play();
    m.action = a;
  };
  const setState = (state, t = 0) => { m.state = state; m.t = t; };
  // (in the canoe the sword comes out instead of the oar while it's after them)
  const arm = (on) => {
    if (on && !T.inCanoe?.()) return;
    if (on === armedByUs) return;
    armedByUs = on;
    T.setCanoeArmed?.(on);
  };

  // ── Coming and going ──
  const findSpot = (p) => {
    for (let k = 0; k < SM_TRIES; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(...SM_SPAWN_R);
      const x = p.x + Math.sin(a) * r;
      const z = p.z + Math.cos(a) * r;
      if (depth(x, z) >= SM_SPAWN_DEPTH) return { x, z };
    }
    return null;
  };
  const spawn = () => {
    if (m || !gltf) return false;
    const p = ctx.getPlayerPosition();
    const spot = findSpot(p);
    if (!spot) return false;
    const model = cloneSkinned(gltf.scene);
    model.scale.setScalar(SM_SCALE);
    const root = new THREE.Group();
    root.name = 'town-sea-monster';
    root.add(model);
    ctx.scene.add(root);
    const mixer = new THREE.AnimationMixer(model);
    const actions = {};
    for (const [key, name] of Object.entries(CLIPS)) {
      const clip = gltf.animations.find((cl) => cl.name === name);
      if (clip) actions[key] = mixer.clipAction(clip);
    }
    m = { root, mixer, actions, action: null, state: 'rise', t: 0, x: spot.x, z: spot.z, yaw: Math.atan2(p.x - spot.x, p.z - spot.z), y: 0,
      hp: SM_HP, side: 'left', struck: false, peeks: 1, watchS: rand(...SM_WATCH_S), underS: 0, sink: 1, outOfReach: 0,
      lastHitAt: -9, lastSwing: null, proxy: null, peeked: false, seaLevel: waterY(spot.x, spot.z) ?? 0 };
    play('idle', { rate: 0.5 });
    placePeek(0);
    return true;
  };
  const remove = () => {
    if (!m) return;
    m.mixer.stopAllAction();
    m.root.removeFromParent();
    m = null;
    nextRollAt = T.simT + SM_COOLDOWN_S;
    arm(false);
  };
  // Back under and away (the sword put back in the canoe)
  const leave = (why = null) => {
    if (!m || m.state === 'leave' || m.state === 'dying') return;
    setState('leave');
    play('run', { rate: 0.7 });
    arm(false);
    if (why) T.feedLine(why);
  };
  // (leaving Town)
  const resetSeaMonster = () => {
    remove();
    armedByUs = false;
    nightSince = null;
    nextRollAt = 0;
  };
  // Peeking → it comes for the player
  const wake = () => {
    if (!m || (m.state !== 'peek' && m.state !== 'rise' && m.state !== 'dive' && m.state !== 'under')) return;
    if (m.state === 'under') {
      // (up again right where it is)
      m.sink = 1;
    }
    setState('chase');
    m.outOfReach = 0;
    play('run');
    ctx.playSfx?.('splash', headPos());
    ctx.turnCameraTo?.(m.x, m.z);
    if (!toldHowTo) {
      toldHowTo = true;
      T.feedLine('A sea monster! Block its arms — your sword held across the swing, your shield or a bubble — then strike back while it reels.');
    } else T.feedLine('The sea monster is coming for you!');
  };

  // ── Hurting it ──
  const engaged = () => !!m && (m.state === 'chase' || m.state === 'wait' || m.state === 'attack' || m.state === 'hurt');
  const up = () => !!m && (engaged() || m.state === 'peek' || m.state === 'rise');
  const damage = (n = 1) => {
    if (!up()) return false;
    if (!engaged()) wake();
    m.hp -= n;
    ctx.playSfx?.('hit', headPos());
    ctx.spawnBlood?.(headPos(), waterY(m.x, m.z) ?? m.y);
    if (m.hp <= 0) {
      setState('dying');
      play('hurt', { rate: 0.6, once: true });
      arm(false);
      ctx.playSfx?.('splash', headPos());
      T.feedLine('The sea monster sinks into the deep!');
      ctx.addCoins?.(SM_REWARD);
      return true;
    }
    return false;
  };
  const _head = new THREE.Vector3();
  const headPos = () => _head.set(m.x, m.y + 1.3 * SM_SCALE, m.z);
  const bodyY = () => m.y + 0.9 * SM_SCALE;
  // A sword swing through it — only while it reels from a block (the hurt clip)
  const seaMonsterSwordHit = (tip, swingId) => {
    if (!m || m.state !== 'hurt') return false;
    if (T.simT - m.lastHitAt < SM_SWING_GAP_S || (swingId != null && m.lastSwing === swingId)) return false;
    if (Math.hypot(tip.x - m.x, tip.z - m.z) > SM_HIT_R || Math.abs(tip.y - bodyY()) > 1.0 * SM_SCALE) return false;
    m.lastHitAt = T.simT;
    m.lastSwing = swingId;
    damage(1);
    return 'hit';
  };
  // Arrows / bombs (projectiles.js, blastEnemiesAt): a stand-in shaped like a stage enemy, with a
  // box the size of its body
  const proxy = () => {
    if (!m.proxy) {
      const group = new THREE.Object3D();
      const box = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.4, 2.0), new THREE.MeshBasicMaterial({ visible: false }));
      box.position.y = 1.2;
      group.add(box);
      m.proxy = {
        group,
        get isDead() { return !up(); },
        applyDamage: (amount) => damage(Math.max(1, Math.round(amount || 1))),
        applyKnockback: () => {},
        applyDirectKnockback: () => {},
        applyBlastKnockback: () => {},
      };
    }
    m.proxy.group.position.set(m.x, m.y, m.z);
    m.proxy.group.updateMatrixWorld(true);
    return m.proxy;
  };
  const seaMonsterWeaponTargets = () => (up() ? [proxy()] : []);
  const seaMonsterMagicTargets = () => (up() ? [{
    center: headPos().clone(),
    radius: 1.6,
    blocks: () => false,
    onBlocked: () => {},
    onHit: () => damage(1),
  }] : []);
  // (the camera's auto-aim — T.threats)
  const seaMonsterThreats = () => (engaged() ? [headPos().clone()] : []);

  // ── Its arm landing: blocked or not ──
  const _contact = new THREE.Vector3();
  const _swing = new THREE.Vector3();
  const _blade = new THREE.Vector3();
  const _view = new THREE.Vector3();
  const _toward = new THREE.Vector3();
  const _across = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _up = new THREE.Vector3(0, 1, 0);
  const _at = new THREE.Vector3();
  const _attacker = { position: _at };
  const strike = () => {
    const p = ctx.getPlayerPosition();
    if (Math.hypot(p.x - m.x, p.z - m.z) > SM_MISS_DIST || ctx.isDiving?.()) {
      ctx.playSfx?.('splash', headPos());
      return;
    }
    _q.setFromAxisAngle(_up, m.yaw);
    _view.set(p.x - m.x, 0, p.z - m.z);
    _toward.copy(_view).normalize();
    // (where it lands: in front of the player's chest, on the side it comes from — its left is
    // the player's right)
    _across.set(m.side === 'left' ? 1 : -1, 0, 0).applyQuaternion(_q);
    _contact.set(p.x, p.y + 1.0, p.z).addScaledVector(_toward, -0.45).addScaledVector(_across, 0.3);
    _swing.copy(STRIKE_DIR[m.side]).applyQuaternion(_q);
    const block = ctx.getPlayerBlock?.();
    let blocked = false;
    if (block?.bubble) blocked = true;
    else if (block?.shield) {
      _at.set(m.x, p.y, m.z);
      blocked = !!block.shield(_attacker, SM_DAMAGE);
    }
    const pts = block?.blade;
    if (!blocked && block?.blocking && pts?.length >= 2 && pts.some((pp) => pp.distanceTo(_contact) < SM_BLOCK_REACH)) {
      _blade.subVectors(pts[pts.length - 1], pts[0]);
      blocked = swingCrossesBlade(_swing, _blade, _view, SM_BLOCK_MIN_ANGLE_DEG);
    }
    if (blocked) {
      ctx.blockFlash?.();
      setState('hurt');
      play('hurt', { rate: SM_HURT_RATE, once: true });
      return;
    }
    ctx.hurtPlayer?.(SM_DAMAGE);
    ctx.playSfx?.('hit', _contact);
    ctx.playSfx?.('splash', _contact);
    if (T.inCanoe?.()) T.canoeRock?.(headPos(), 1);
  };

  // ── Each frame ──
  const place = () => {
    m.root.position.set(m.x, m.y, m.z);
    m.root.rotation.y = m.yaw;
    const level = waterY(m.x, m.z) ?? m.seaLevel;
    waterCut.constant = -(level - 0.03);
  };
  const turnTo = (x, z, dt, rate = SM_TURN_RATE) => {
    const want = Math.atan2(x - m.x, z - m.z);
    m.yaw += THREE.MathUtils.clamp(wrap(want - m.yaw), -rate * dt, rate * dt);
  };
  // (peeking: just its eyes out — sink 0; under — sink 1)
  const placePeek = (bob) => {
    const level = waterY(m.x, m.z) ?? m.y;
    const peekY = level - SM_EYE_Y * SM_SCALE + bob;
    const under = peekY - (2 - SM_EYE_Y + 0.4) * SM_SCALE;
    m.y = THREE.MathUtils.lerp(peekY, under, easeInOut(Math.min(1, m.sink)));
    m.root.visible = m.sink < 0.999;
    place();
  };
  // Where it stands / swims at (x, z): head and shoulders out in deep water, up on its feet in the shallows
  const swimY = (x, z) => {
    const level = waterY(x, z);
    if (level == null) return ctx.getGroundY(x, z) ?? m.y;
    return Math.max(level - depth(x, z), level - SM_SWIM_Y * SM_SCALE);
  };
  // (somewhere it can go: water, or a low beach)
  const canGo = (x, z) => {
    if (depth(x, z) >= SM_WADE_DEPTH) return true;
    const g = ctx.getGroundY(x, z);
    return Number.isFinite(g) && g <= m.seaLevel + SM_SHORE_RISE;
  };
  // A step toward (tx, tz) through the water (sliding along the shore when it's in the way)
  const stepToward = (tx, tz, dist) => {
    const dx = tx - m.x;
    const dz = tz - m.z;
    const d = Math.hypot(dx, dz) || 1;
    const sx = (dx / d) * dist;
    const sz = (dz / d) * dist;
    if (canGo(m.x + sx, m.z + sz)) { m.x += sx; m.z += sz; return true; }
    if (Math.abs(sx) > 1e-4 && canGo(m.x + sx, m.z)) { m.x += sx; return true; }
    if (Math.abs(sz) > 1e-4 && canGo(m.x, m.z + sz)) { m.z += sz; return true; }
    return false;
  };

  // (it may come up: night, outdoors, nothing else going on)
  const canCome = () => T.isNight && T.nightLevel >= 0.5 && !ctx.isPlayerDead() && !T.inRoom && !T.jail && !T.sequence
    && !T.questJobActive?.() && !T.defenseFighting?.() && !T.octopusActive?.() && !ctx.isDiving?.();
  // (once it's out: the player still fair game)
  const playerGone = () => ctx.isPlayerDead() || T.inRoom || T.jail || T.sequence || !T.isNight;

  const updateSeaMonster = (dt) => {
    // The dice
    if (!m) {
      if (!canCome()) { nightSince = null; return; }
      nightSince ??= T.simT;
      if (T.simT - nightSince < SM_FIRST_S || T.simT < nextRollAt) { if (!gltf) load(); return; }
      nextRollAt = T.simT + SM_CHECK_S;
      if (!gltf) { load(); return; }
      if (Math.random() < SM_CHANCE) spawn();
      if (!m) return;
    }
    m.mixer.update(dt);
    m.t += dt;
    const p = ctx.getPlayerPosition();
    const d = Math.hypot(p.x - m.x, p.z - m.z);
    if (m.state !== 'leave' && m.state !== 'dying' && playerGone()) {
      if (engaged()) leave(); else { m.state = 'dive'; m.peeks = SM_PEEKS; }
    }

    // Beaten: reeling (the hurt clip) and sinking into the deep
    if (m.state === 'dying') {
      m.y -= SM_DYING_SINK * dt * Math.min(1, m.t);
      place();
      if (m.t > SM_DYING_S) remove();
      return;
    }
    // Sinking back under and away
    if (m.state === 'leave') {
      turnTo(2 * m.x - p.x, 2 * m.z - p.z, dt, 2);
      stepToward(m.x + Math.sin(m.yaw), m.z + Math.cos(m.yaw), SM_LEAVE_SPEED * dt);
      // (back down the beach, then under the water)
      const level = waterY(m.x, m.z);
      const want = level == null ? swimY(m.x, m.z) : Math.max(level - depth(m.x, m.z), level - 2.4 * SM_SCALE);
      m.y += (want - m.y) * (1 - Math.exp(-1.2 * dt));
      place();
      if ((m.t > SM_LEAVE_S && m.y + 1.7 * SM_SCALE < (level ?? -1e9)) || m.t > SM_LEAVE_S * 3) remove();
      return;
    }

    // ── Peeking: just its eyes out, watching ──
    if (m.state === 'rise' || m.state === 'peek' || m.state === 'dive' || m.state === 'under') {
      if (m.state === 'rise') {
        m.sink = 1 - Math.min(1, m.t / SM_RISE_S);
        if (m.t >= SM_RISE_S) setState('peek');
      } else if (m.state === 'peek') {
        m.sink = 0;
        if (!m.peeked && m.t > 0.2) { m.peeked = true; ctx.playSfx?.('splash', headPos()); }
        if (d < SM_NOTICE_DIST) { wake(); return; }
        if (m.t > m.watchS || d > SM_LEAVE_DIST) setState('dive');
      } else if (m.state === 'dive') {
        m.sink = Math.min(1, m.sink + dt / SM_RISE_S);
        if (m.sink >= 1) {
          if (m.peeks >= SM_PEEKS || !canCome()) { remove(); return; }
          setState('under');
          m.underS = rand(...SM_UNDER_S);
        }
      } else if (m.state === 'under') {
        if (m.t > m.underS) {
          const spot = findSpot(p);
          if (!spot) { remove(); return; }
          m.x = spot.x;
          m.z = spot.z;
          m.yaw = Math.atan2(p.x - m.x, p.z - m.z);
          m.peeks += 1;
          m.peeked = false;
          m.watchS = rand(...SM_WATCH_S);
          setState('rise');
        }
      }
      turnTo(p.x, p.z, dt, 1.5);
      placePeek(Math.sin(T.simT * 1.3) * 0.04);
      return;
    }

    // ── After the player: rising to its shoulders, wading in, attacking ──
    const reach = d <= SM_REACH && !ctx.isDiving?.();
    m.outOfReach = reach ? 0 : m.outOfReach + dt;
    if (m.outOfReach > SM_GIVE_UP_S) { leave('The sea monster sinks back under the water.'); return; }
    if (d < 20) arm(true);
    if (m.state === 'chase') {
      turnTo(p.x, p.z, dt);
      if (d > SM_HOLD_DIST) stepToward(p.x, p.z, Math.min(d - SM_HOLD_DIST, SM_CHASE_SPEED * dt));
      if (reach) { setState('wait', -rand(...SM_ATTACK_GAP_S) * 0.5); play('idle'); }
    } else {
      // (standing its ground, facing them; keeping close as they back off)
      turnTo(p.x, p.z, dt, SM_TURN_RATE * 1.5);
      if (d > SM_HOLD_DIST + 0.4 && m.state !== 'attack') stepToward(p.x, p.z, Math.min(d - SM_HOLD_DIST, SM_CHASE_SPEED * 0.6 * dt));
      if (m.state === 'wait') {
        if (!reach && m.t > 0) { setState('chase'); play('run'); }
        else if (m.t > 0) {
          m.side = Math.random() < 0.5 ? 'left' : 'right';
          m.struck = false;
          setState('attack');
          play(m.side, { rate: SM_ATTACK_RATE, once: true });
        }
      } else if (m.state === 'attack') {
        const at = m.action?.time ?? 0;
        if (!m.struck && at >= SM_STRIKE_AT) { m.struck = true; strike(); }
        else if (m.struck && m.state === 'attack' && (!m.action?.isRunning() || at >= m.action.getClip().duration - 0.01)) {
          setState('wait', -rand(...SM_ATTACK_GAP_S));
          play('idle');
        }
      } else if (m.state === 'hurt') {
        if (!m.action?.isRunning() || m.action.time >= m.action.getClip().duration - 0.01) {
          setState('wait', -rand(...SM_ATTACK_GAP_S));
          play('idle');
        }
      }
    }
    // (eased up out of the water: shoulders out in the deep, on its feet in the shallows)
    m.y += (swimY(m.x, m.z) + Math.sin(T.simT * 1.6) * 0.05 - m.y) * (1 - Math.exp(-3 * dt));
    m.root.visible = true;
    place();
  };

  const seaMonsterDebug = () => ({
    state: m?.state ?? null, hp: m?.hp ?? null, loaded: !!gltf, at: m ? { x: m.x, z: m.z } : null,
    spawn: () => (gltf ? spawn() : load().then(() => spawn())),
    wake: () => wake(),
  });

  Object.assign(T, {
    updateSeaMonster, resetSeaMonster, seaMonsterSwordHit, seaMonsterWeaponTargets, seaMonsterMagicTargets, seaMonsterThreats, seaMonsterDebug,
    seaMonsterActive: () => !!m,
  });
}
