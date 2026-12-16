// Town: the archer tower (public/assets/props/archer_tower.glb) — for sale at its spot on the
// town's side of the woods (`places.tower`, pickTowerSite — townLayout.js), a signpost there till
// it's bought: 🏹 Build an archer tower (TOWER_PRICE). Once built it's the town's (one a town —
// T.tower { k, n }: who paid; a shared town's host keeps it: ops `buyTower` / `tower`, the world
// snapshot's `tower`) and stays.
//
// Climbing: only up its ladder. The tower is ground (terrainHeight.js resolvers, registered while
// Town is on): the platform a layer — walked under between the posts, stood on at the top — and
// the ladder's strip a solid column up to the platform, so walking head on into the ladder climbs
// it (controls.js wall climbing) and steps off onto the platform at the top. The posts, the
// rails round the platform (on the ladder side it's open: walk off it to get down) and the
// archer are obstacles (obstacles.js, via T.refreshObstacles — townRuins.js).
//
// The archer: stands on the platform with his bow, day and night. At night he shoots the raiding
// bandits (townBandits.js — those out raiding, and any fighting someone) within TOWER_RANGE; during
// the night defense's wave (townDefense.js — whether or not the player took it on, the wave's
// foes, ctx.fightFoes) within TOWER_WAVE_RANGE — the sheriff leads the player to the woods' edge
// nearest the tower (T.towerSpot). His arrows (drawn here, homing) hurt only those: a wave foe /
// a fighting bandit's fighter through applyDamage (not counted as the player's), a raider
// through T.npcHit. The town's authority only (own town / a shared town's host).

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { stylizeObject } from '../environment/artStyle.js';
import { registerTerrainHeightResolver } from '../environment/terrainHeight.js';
import { createGLBCharacterInstance, glbCharacterConfig } from '../models/glbCharacterModel.js';
import { createArrowMesh, createBowMesh, loadBowAssets, setBowDraw } from '../items/bowModel.js';
import { makeTextSprite } from '../village/villageMode.js';
import { dist2 } from './townConfig.js';

export const TOWER_MODEL_URL = '/assets/props/archer_tower.glb?v=1';
export const TOWER_PRICE = 300;          // 🪙
const TOWER_ACT_DIST = 3.2;              // m from its middle / its signpost: the Build button
const PLATFORM_H = 6;                    // m from the foot of the posts to the platform's floor
// archer_tower.glb as exported (GLB units, its node's transform applied): the posts' feet, the
// platform's floor (top), its half-width, the posts' middles, the rails' top, the ladder's
// outer edge / half-width (along +X: the open side)
const M = { foot: -4.47, floor: 5.95, half: 2.36, post: 2.3, postR: 0.2, railTop: 7.26, railIn: 2.12, ladderOut: 2.87, ladderHalf: 0.68 };
const SCALE = PLATFORM_H / (M.floor - M.foot);
const HALF = M.half * SCALE;             // m — the platform's half-width
const LADDER_HALF = 0.55;                // m — the ladder's climbable half-width (wider than drawn: forgiving)
const LADDER_OUT = (M.ladderOut + 0.08) * SCALE;
const SINK = 0.12;                       // m the posts stand sunk into the ground
// The site (pickTowerSite): this far from the woods, toward the middle of town
const SITE_WOODS_DIST = 28;
const SITE_CLEARANCE = 2.4;              // m of open ground round it (the nav grid's clearance)
const SITE_ROUGH = 0.9;                  // m the ground may rise / fall over its footprint
const SITE_AVOID = 9;                    // m from the market, fire, camp, fields…
const SIGN_OUT = 3.2;                    // m out from its middle (the ladder side) the signpost stands
// The archer
const ARCHER_URL = 'antlerGuyUrl';
const ARCHER_AT = -0.95;                 // m along the platform from its middle (away from the ladder)
const TOWER_RANGE = 40;                  // m — raiding bandits he shoots at
const TOWER_WAVE_RANGE = 60;             // m — the night defense's foes
const DRAW_S = 0.7;                      // s drawing the bow
const SHOOT_S = [2.4, 3.4];              // s between arrows (one a hit: a bandit takes 3)
const PICK_S = 0.35;                     // s between looks for a target
const ARROW_SPEED = 34;                  // m/s
const ARROW_HIT = 0.6;                   // m from where it's aimed: a hit
const ARROW_MAX_S = 3;
const RAID_TASKS = ['raidGather', 'raid', 'burgle', 'prowl', 'mug', 'raidHome', 'wreck'];
const LINES_START = ['Bandits! I see them!', 'They\'re coming out of the woods!', 'Arrows ready!'];

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rand = (a, b) => a + Math.random() * (b - a);

// The tower's spot (townLayout.js buildLayout): open, level ground SITE_WOODS_DIST from the woods
// toward the middle of town, clear of the houses, roads and the town's places. null: nowhere.
// → { x, z, yaw (the ladder — the model's +X — toward the middle of town), blockR }
export function pickTowerSite({ nav, groundAt, center, woods, buildings, nearRoad, avoid = [] }) {
  if (!woods || !center) return null;
  const wl = dist2(center.x, center.z, woods.x, woods.z) || 1;
  const along = Math.min(SITE_WOODS_DIST, wl * 0.6);
  const target = { x: woods.x + ((center.x - woods.x) / wl) * along, z: woods.z + ((center.z - woods.z) / wl) * along };
  const r = HALF + 0.3;
  const level = (x, z) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const [dx, dz] of [[0, 0], [r, r], [r, -r], [-r, r], [-r, -r], [LADDER_OUT + 0.6, 0]]) {
      const y = groundAt(x + dx, z + dz, NaN);
      if (!Number.isFinite(y)) return false;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    return hi - lo <= SITE_ROUGH;
  };
  const cells = nav.cellsWhere((i) => {
    if (nav.clearanceAt(i) < SITE_CLEARANCE || nearRoad(i, 3)) return false;
    const x = nav.cellX(i);
    const z = nav.cellZ(i);
    return buildings.every((b) => dist2(x, z, b.x, b.z) > b.radius + 5)
      && avoid.every((p) => !p || dist2(x, z, p.x, p.z) > SITE_AVOID);
  }).sort((a, b) => dist2(nav.cellX(a), nav.cellZ(a), target.x, target.z) - dist2(nav.cellX(b), nav.cellZ(b), target.x, target.z));
  for (const i of cells.slice(0, 400)) {
    const x = nav.cellX(i);
    const z = nav.cellZ(i);
    if (!level(x, z)) continue;
    const dx = center.x - x;
    const dz = center.z - z;
    return { x, z, yaw: Math.atan2(-dz, dx), blockR: HALF + 0.6 };
  }
  return null;
}

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownTower(T, ctx) {
  T.tower = null;             // { k, n } once built (who paid)
  let site = null;            // places.tower
  let group = null;           // the layout's props group
  let sign = null;            // { post, board, text, stakes }
  let model = null;           // the tower (once loaded)
  let loading = null;
  let geo = null;             // where it stands: { x, z, yaw, cos, sin, base, floor }
  let unregister = [];        // its ground (while Town's on)
  let archer = null;          // { inst, bow, yaw, draw, nextAt, pickAt, target, night, loading }
  const arrows = [];          // { mesh, target, t }
  const _v = new THREE.Vector3();
  const _to = new THREE.Vector3();
  const EMPTY = [];

  const myKey = () => (T.mp() ? ctx.memberKey() : 'me');
  const built = () => !!T.tower && !!geo;
  // (world ↔ the tower's own frame, in m — three.js rotation.y = yaw)
  const toLocal = (x, z) => {
    const dx = x - geo.x;
    const dz = z - geo.z;
    return [dx * geo.cos - dz * geo.sin, dx * geo.sin + dz * geo.cos];
  };
  const toWorld = (lx, lz) => ({ x: geo.x + lx * geo.cos + lz * geo.sin, z: geo.z - lx * geo.sin + lz * geo.cos });

  // ── The ground: the platform (a layer: walked under, stood on) and the ladder (solid: climbed) ──
  const onPlatform = (x, z) => {
    const [lx, lz] = toLocal(x, z);
    return Math.abs(lx) <= HALF && Math.abs(lz) <= HALF;
  };
  const onLadder = (x, z) => {
    const [lx, lz] = toLocal(x, z);
    return lx > HALF && lx <= LADDER_OUT && Math.abs(lz) <= LADDER_HALF;
  };
  const platformHeight = (x, z) => (onPlatform(x, z) ? geo.floor : NaN);
  const platformLayers = (x, z) => (onPlatform(x, z) ? [geo.floor] : EMPTY);
  const ladderHeight = (x, z) => (onLadder(x, z) ? geo.floor : NaN);
  const registerGround = () => {
    if (!built() || unregister.length) return;
    unregister = [
      registerTerrainHeightResolver(platformHeight, { layers: platformLayers }),
      registerTerrainHeightResolver(ladderHeight),
    ];
  };
  const unregisterGround = () => {
    for (const off of unregister) off();
    unregister = [];
  };

  // ── Solid: the posts, the rails (not the ladder side), the archer ──
  const towerObstacles = () => {
    if (!built() || !T.active) return [];
    const out = [];
    const r = M.postR * SCALE + 0.04;
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const p = toWorld(sx * M.post * SCALE, sz * M.post * SCALE);
      out.push({ x: p.x, z: p.z, r, y0: geo.base - 1, y1: geo.floor + 1.4, owner: 'tower' });
    }
    const y0 = geo.floor - 0.4;
    const y1 = geo.floor + (M.railTop - M.floor) * SCALE + 0.6;
    const t = (M.half - M.railIn) * SCALE / 2 + 0.05;
    const mid = (M.half + M.railIn) / 2 * SCALE;
    for (const [lx, lz, hx, hz] of [[-mid, 0, t, HALF], [0, mid, HALF, t], [0, -mid, HALF, t]]) {
      const p = toWorld(lx, lz);
      out.push({ box: true, x: p.x, z: p.z, hx, hz, yaw: geo.yaw, y0, y1, owner: 'tower' });
    }
    const a = toWorld(ARCHER_AT, 0);
    out.push({ x: a.x, z: a.z, r: 0.3, y0, y1: geo.floor + 2, owner: 'tower' });
    return out;
  };

  // ── Props: the signpost (for sale), the tower (built) ──
  const mat = (color) => new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 });
  const buildTower = (g, places) => {
    group = g;
    site = places.tower ?? null;
    geo = null;
    model = null;
    sign = null;
    if (!site) return;
    renderTower();
  };
  const signAt = () => ({ x: site.x + Math.cos(site.yaw) * SIGN_OUT, z: site.z - Math.sin(site.yaw) * SIGN_OUT });
  const showSign = (on) => {
    if (on && !sign) {
      const wood = mat(0x6b4a2b);
      const at = signAt();
      const gy = T.groundAt(at.x, at.z);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.4, 0.1), wood);
      post.position.set(at.x, gy + 0.7, at.z);
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.36, 0.05), wood);
      board.position.set(at.x, gy + 1.2, at.z);
      board.rotation.y = site.yaw + Math.PI / 2;
      const text = makeTextSprite(`Archer tower for sale · ${TOWER_PRICE} 🪙`, { height: 0.2 });
      text.position.set(at.x, gy + 1.75, at.z);
      // (its corners staked out)
      const stakes = [];
      for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const lx = sx * HALF;
        const lz = sz * HALF;
        const x = site.x + lx * Math.cos(site.yaw) + lz * Math.sin(site.yaw);
        const z = site.z - lx * Math.sin(site.yaw) + lz * Math.cos(site.yaw);
        const stake = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.45, 0.07), wood);
        stake.position.set(x, T.groundAt(x, z) + 0.2, z);
        stakes.push(stake);
      }
      for (const m of [post, board, ...stakes]) m.castShadow = true;
      group.add(post, board, text, ...stakes);
      sign = { post, board, text, stakes };
    } else if (!on && sign) {
      for (const m of [sign.post, sign.board, sign.text, ...sign.stakes]) m.removeFromParent();
      sign.text.material.map?.dispose();
      sign.text.material.dispose();
      sign = null;
    }
  };
  const load = () => {
    loading ??= new GLTFLoader().loadAsync(TOWER_MODEL_URL).then((g) => {
      stylizeObject(g.scene);
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      return g.scene;
    }).catch((err) => { console.warn('[townTower] archer_tower.glb failed to load:', err); loading = null; return null; });
    return loading;
  };
  // Where it stands (its posts' feet on the lowest ground under them, a little sunk in)
  const placeGeo = () => {
    const cos = Math.cos(site.yaw);
    const sin = Math.sin(site.yaw);
    let base = Infinity;
    const r = M.post * SCALE;
    for (const [lx, lz] of [[r, r], [r, -r], [-r, r], [-r, -r], [LADDER_OUT, 0], [0, 0]]) {
      base = Math.min(base, T.groundAt(site.x + lx * cos + lz * sin, site.z - lx * sin + lz * cos));
    }
    base -= SINK;
    return { x: site.x, z: site.z, yaw: site.yaw, cos, sin, base, floor: base + PLATFORM_H };
  };
  // Shows what the town has: the signpost, or the tower and its archer
  const renderTower = () => {
    if (!site || !group) return;
    const has = !!T.tower;
    showSign(!has);
    if (!has) {
      if (geo) { unregisterGround(); geo = null; T.refreshObstacles?.(); }
      if (model) model.visible = false;
      dropArcher();
      return;
    }
    if (!geo) {
      geo = placeGeo();
      if (T.active) registerGround();
      T.refreshObstacles?.();
    }
    if (model) { model.visible = true; return; }
    load().then((scene) => {
      if (!scene || model || !geo || !group) return;
      model = scene;
      model.scale.setScalar(SCALE);
      model.position.set(geo.x, geo.base - M.foot * SCALE, geo.z);
      model.rotation.y = geo.yaw;
      group.add(model);
    });
  };

  // ── Buying it ──
  const sendTower = () => { if (T.netMode === 'host') T.net.broadcast({ w: 1, op: 'tower', t: T.tower }); };
  const buyTower = () => {
    if (!site || T.tower) return;
    if (ctx.getCoins() < TOWER_PRICE) { T.feedLine(`The archer tower costs ${TOWER_PRICE} coins.`); return; }
    ctx.addCoins(-TOWER_PRICE);
    T.tower = { k: myKey(), n: ctx.getPlayerName() };
    if (T.netMode === 'client') T.net.send(T.net.hostId(), { w: 1, op: 'buyTower', k: myKey(), n: ctx.getPlayerName() });
    else sendTower();
    ctx.playSfx?.('buy');
    ctx.showBanner?.('ARCHER TOWER BUILT', 'An archer keeps watch over the woods at night', 2800);
    T.feedLine('The archer tower is up. Climb its ladder to stand on top — its archer shoots any bandits coming out of the woods.');
    renderTower();
    T.save();
    T.actsAt = 0;
  };
  const towerActs = () => {
    if (!site || T.tower || T.inRoom) return [];
    const p = T.playerPos();
    const s = signAt();
    if (Math.min(dist2(p.x, p.z, site.x, site.z), dist2(p.x, p.z, s.x, s.z)) > TOWER_ACT_DIST) return [];
    return [{ key: 'tower', label: `Build an archer tower (${TOWER_PRICE} 🪙)`, onClick: buyTower }];
  };
  const cleanTower = (t) => (t && typeof t === 'object' && typeof t.k === 'string'
    ? { k: t.k.slice(0, 80), n: typeof t.n === 'string' ? t.n.slice(0, 40) : '' } : null);
  const handleTowerNet = (from, d) => {
    if (d.op === 'tower') {
      if (T.netMode === 'client' && from === T.net.hostId()) { T.tower = cleanTower(d.t); renderTower(); }
      return true;
    }
    if (d.op !== 'buyTower') return false;
    if (T.netMode !== 'host' || !T.ready) return true;
    if (!T.tower && typeof d.k === 'string') { T.tower = cleanTower({ k: d.k, n: d.n }); renderTower(); T.save(); }
    sendTower();
    return true;
  };
  // (the town's save / a shared town's world)
  const restoreTower = (state) => {
    T.tower = cleanTower(state?.tower);
    renderTower();
  };
  const applyTower = (t) => { T.tower = cleanTower(t); renderTower(); };

  // ── The archer ──
  const dropArcher = () => {
    if (!archer) return;
    archer.dead = true;
    if (archer.inst) { archer.inst.container.removeFromParent(); archer.inst.character.dispose(); }
    archer.bow?.removeFromParent();
    archer = null;
  };
  const spawnArcher = () => {
    if (archer || !built()) return;
    const a = { inst: null, bow: null, yaw: geo.yaw + Math.PI, draw: 0, nextAt: 0, pickAt: 0, target: null, night: null, dead: false };
    archer = a;
    loadBowAssets();
    createGLBCharacterInstance({ targetHeight: 1.0, url: glbCharacterConfig[ARCHER_URL], armIK: false }).then((inst) => {
      if (a.dead || archer !== a || !T.active) { inst.character.dispose(); return; }
      a.inst = inst;
      inst.container.rotation.order = 'YXZ';
      inst.character.setMoving(false);
      T.root.add(inst.container);
      a.bow = createBowMesh();
      T.root.add(a.bow);
    }).catch((e) => console.warn('[townTower] archer load failed:', e));
  };
  const archerSpot = () => toWorld(ARCHER_AT, 0);

  // Who he shoots: { e (an EnemyPlayer), n? (the bandit it's for) } | { n (a raiding bandit) }
  const aimOf = (t, out) => {
    if (t.e) return out.copy(t.e.group.position).setY(t.e.group.position.y + 0.9 * (t.e.group.scale.y || 1));
    return out.set(t.n.x, T.groundY(t.n) + 1.0, t.n.z);
  };
  const targetUp = (t) => (t.e ? !t.e.isDead && !!t.e.group?.parent : t.n.alive && !t.n.dying && !t.n.fighter && !t.n.inside);
  const findTarget = () => {
    const at = archerSpot();
    let best = null;
    let bd = Infinity;
    const consider = (t, x, z, range) => {
      const d = dist2(x, z, at.x, at.z);
      if (d < range && d < bd) { bd = d; best = t; }
    };
    // (the night defense's wave, a job's ambush — whoever's fighting them)
    for (const e of ctx.fightFoes?.() ?? []) consider({ e }, e.group.position.x, e.group.position.z, TOWER_WAVE_RANGE);
    for (const n of T.npcs) {
      if (!n.alive || n.dying || !n.def.outlaw || !T.mine(n) || n.jailedUntil > T.simT || n.ally) continue;
      if (n.fighter) {
        if (!n.fighter.isDead && n.fighter.group?.parent) consider({ e: n.fighter, n }, n.fighter.group.position.x, n.fighter.group.position.z, TOWER_RANGE);
        continue;
      }
      if (!T.isNight || n.inside || T.rooms.roomAt(n.x, n.z)) continue;
      if (!(n.raidsLeft > 0 || n.raidGather || RAID_TASKS.includes(n.task?.type))) continue;
      consider({ n }, n.x, n.z, TOWER_RANGE);
    }
    return best;
  };
  const shoot = (a, t) => {
    const from = archerSpot();
    const o = new THREE.Vector3(from.x, geo.floor + 1.35, from.z);
    const mesh = createArrowMesh({ own: false });
    mesh.position.copy(o);
    mesh.lookAt(aimOf(t, _to));
    T.root.add(mesh);
    arrows.push({ mesh, target: t, t: 0 });
    const p = T.playerPos();
    const d = dist2(p.x, p.z, from.x, from.z);
    ctx.playSfx?.('bow', { x: o.x, y: o.y, z: o.z, d });
    // (the first arrow of a night: word of it)
    const night = T.hour() >= 12 ? T.clock.day : T.clock.day - 1;
    if (a.night !== night) {
      a.night = night;
      T.feedLine(`The tower's archer: "${pick(LINES_START)}"`);
    }
  };
  const hit = (t, dir) => {
    if (!targetUp(t)) return;
    if (t.e) {
      // (a bandit's fighter: not the player's blow — no night-kill reward for it, townLaw.js)
      if (t.n) t.n.followerHit = true;
      const killed = t.e.applyDamage(1);
      if (t.n && !killed) t.n.followerHit = false;
      if (killed) t.e.applyDirectKnockback?.({ direction: dir, horizSpeed: 7, upVelocity: 3, torqueMag: 60, ragdoll: true });
      else t.e.applyKnockback?.({ direction: dir, strength: 2.5 });
      return;
    }
    T.npcHit?.(t.n, { x: t.n.x - dir.x, z: t.n.z - dir.z });
  };
  const updateArrows = (dt) => {
    for (let i = arrows.length - 1; i >= 0; i--) {
      const A = arrows[i];
      A.t += dt;
      const up = targetUp(A.target);
      if (up) aimOf(A.target, _to);
      else _to.copy(A.mesh.position).addScaledVector(_v.set(0, 0, 1).applyQuaternion(A.mesh.quaternion), 5).setY(A.mesh.position.y - 1);
      _v.copy(_to).sub(A.mesh.position);
      const d = _v.length();
      const step = ARROW_SPEED * dt;
      if (up && d <= Math.max(ARROW_HIT, step)) {
        _v.setY(0);
        if (_v.lengthSq() < 1e-6) _v.set(0, 0, 1);
        hit(A.target, _v.normalize());
        A.mesh.removeFromParent();
        arrows.splice(i, 1);
        continue;
      }
      if (A.t > ARROW_MAX_S || (!up && A.mesh.position.y < T.groundAt(A.mesh.position.x, A.mesh.position.z))) {
        A.mesh.removeFromParent();
        arrows.splice(i, 1);
        continue;
      }
      A.mesh.position.addScaledVector(_v.normalize(), Math.min(step, d));
      A.mesh.lookAt(_to);
    }
  };
  const updateArcher = (dt) => {
    if (!built()) { dropArcher(); return; }
    spawnArcher();
    const a = archer;
    const at = archerSpot();
    // (the authority's game shoots — a shared town's others see him stand watch)
    if (T.isHost() && T.simT > a.pickAt) {
      a.pickAt = T.simT + PICK_S;
      if (!a.target || !targetUp(a.target)) a.target = null;
      const t = findTarget();
      if (t && (!a.target || (t.e ?? t.n) !== (a.target.e ?? a.target.n))) a.target = t;
      if (!t) a.target = null;
    }
    if (a.target && !targetUp(a.target)) a.target = null;
    if (a.target) {
      aimOf(a.target, _to);
      a.yaw = Math.atan2(_to.x - at.x, _to.z - at.z);
      a.draw = Math.min(1, a.draw + dt / DRAW_S);
      if (a.draw >= 1 && T.simT >= a.nextAt) {
        shoot(a, a.target);
        a.draw = 0;
        a.nextAt = T.simT + rand(...SHOOT_S);
      }
    } else {
      a.draw = Math.max(0, a.draw - dt * 2);
      // (looking out over the woods)
      a.yaw += Math.atan2(Math.sin(geo.yaw + Math.PI - a.yaw), Math.cos(geo.yaw + Math.PI - a.yaw)) * Math.min(1, dt * 2);
    }
    const inst = a.inst;
    if (!inst) return;
    inst.container.position.set(at.x, geo.floor, at.z);
    inst.container.rotation.set(0, a.yaw, 0);
    inst.character.animate(dt);
    inst.character.stepFluff(dt);
    if (a.bow) {
      const p = inst.character.getPalmWorldPosition?.('left', _v) ?? _v.set(at.x, geo.floor + 1, at.z);
      a.bow.position.copy(p);
      a.bow.rotation.set(0, a.yaw, 0);
      setBowDraw(a.bow, a.draw);
    }
  };

  // ── Each frame (townMode update), entering / leaving Town ──
  const updateTower = (dt) => {
    if (!T.ready || !site) return;
    if (built() && !unregister.length) registerGround();
    updateArcher(dt);
    updateArrows(dt);
  };
  const resetTower = () => {
    unregisterGround();
    dropArcher();
    for (const A of arrows) A.mesh.removeFromParent();
    arrows.length = 0;
  };

  Object.assign(T, {
    buildTower, towerActs, towerObstacles, handleTowerNet, restoreTower, applyTower, updateTower, resetTower,
    // (where the night defense starts its wave near — townDefense.js): its spot once built
    towerSpot: () => (built() ? { x: geo.x, z: geo.z } : null),
    towerDebug: () => ({ site, tower: T.tower, geo, archer: archer && { target: archer.target, draw: archer.draw, loaded: !!archer.inst }, arrows: arrows.length }),
    buyTowerDebug: buyTower,
  });
}
