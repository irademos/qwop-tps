// Town: the towers (public/assets/props/archer_tower.glb) — the archer tower and the wizard tower
// (TOWER_KINDS: the same tower, an archer with his bow or a wizard with his wand on top). Each is
// for sale at its own spot on the town's side of the woods (`places.tower` / `places.wizardTower`,
// pickTowerSite — townLayout.js), a signpost there till it's bought: 🏹 Build an archer tower /
// 🪄 Build a wizard tower (its price). Once built it's the town's (one of each a town — T.tower /
// T.wizardTower { k, n }: who paid; a shared town's host keeps them: ops `buyTower` / `tower` and
// `buyWizardTower` / `wizardTower`, the world snapshot's `tower` / `wizardTower`) and stays.
//
// Climbing: only up its ladder. A tower is ground (terrainHeight.js resolvers, registered while
// Town is on): the platform a layer — walked under between the posts, stood on at the top — and
// the ladder's strip a solid column up to the platform, so walking head on into the ladder climbs
// it (controls.js wall climbing) and steps off onto the platform at the top. The posts, the
// rails round the platform (on the ladder side it's open: walk off it to get down) and the
// one on top are obstacles (obstacles.js, via T.refreshObstacles — townRuins.js).
//
// The one on top: stands on the platform day and night. At night they shoot the raiding bandits
// (townBandits.js — those out raiding, and any fighting someone) within its `range`; during the
// night defense's wave (townDefense.js — whether or not the player took it on, the wave's foes,
// ctx.fightFoes) within its `waveRange` — the sheriff leads the player to the woods' edge nearest
// a tower (T.towerSpot). The archer's arrows (homing) hit one; the wizard's bolts (slower, homing)
// burst on it and hurt those round it too (`splash`). They hurt only those: a wave foe / a
// fighting bandit's fighter through applyDamage (not counted as the player's), a raider through
// T.npcHit. The town's authority only (own town / a shared town's host).

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { stylizeObject } from '../environment/artStyle.js';
import { registerTerrainHeightResolver } from '../environment/terrainHeight.js';
import { createGLBCharacterInstance, glbCharacterConfig } from '../models/glbCharacterModel.js';
import { createArrowMesh, createBowMesh, loadBowAssets, setBowDraw } from '../items/bowModel.js';
import { createWandModel, disposeWandModel, setWandGlow } from '../items/magicWand.js';
import { makeTextSprite } from '../village/villageMode.js';
import { dist2 } from './townConfig.js';

export const TOWER_MODEL_URL = '/assets/props/archer_tower.glb?v=1';
export const TOWER_PRICE = 300;          // 🪙 the archer tower
export const WIZARD_TOWER_PRICE = 300;   // 🪙 the wizard tower (the wallet holds 300)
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
const SITE_AVOID = 9;                    // m from the market, fire, camp, fields… (and the other tower)
const SIGN_OUT = 3.2;                    // m out from its middle (the ladder side) the signpost stands
// The one on top
const SHOOTER_AT = -0.95;                // m along the platform from its middle (away from the ladder)
const PICK_S = 0.35;                     // s between looks for a target
const SHOT_MAX_S = 3;                    // s an arrow / a bolt flies at most
const RAID_TASKS = ['raidGather', 'raid', 'burgle', 'prowl', 'mug', 'raidHome', 'wreck'];
// The kinds: the archer (quick single arrows) and the wizard (slower bolts that burst — `splash`
// m round where they hit, one blow to each foe there too)
export const TOWER_KINDS = {
  archer: {
    stateKey: 'tower', place: 'tower', op: 'tower', buyOp: 'buyTower', price: TOWER_PRICE, emoji: '🏹',
    name: 'archer tower', who: 'The tower\'s archer', url: 'antlerGuyUrl', weapon: 'bow',
    range: 40, waveRange: 60, drawS: 0.7, shootS: [2.4, 3.4], speed: 34, hitR: 0.6, splash: 0,
    banner: ['ARCHER TOWER BUILT', 'An archer keeps watch over the woods at night'],
    built: 'The archer tower is up. Climb its ladder to stand on top — its archer shoots any bandits coming out of the woods.',
    lines: ['Bandits! I see them!', 'They\'re coming out of the woods!', 'Arrows ready!'],
  },
  wizard: {
    stateKey: 'wizardTower', place: 'wizardTower', op: 'wizardTower', buyOp: 'buyWizardTower', price: WIZARD_TOWER_PRICE, emoji: '🪄',
    name: 'wizard tower', who: 'The tower\'s wizard', url: 'wizardUrl', weapon: 'wand',
    range: 40, waveRange: 55, drawS: 1.0, shootS: [3.4, 4.4], speed: 18, hitR: 0.7, splash: 2.6,
    banner: ['WIZARD TOWER BUILT', 'A wizard watches the woods — his bolts burst among the bandits'],
    built: 'The wizard tower is up. Its wizard\'s bolts burst among bandits coming out of the woods — climb the ladder to stand beside him.',
    lines: ['Darkness comes — and so do they!', 'Stand back, I\'ll handle this lot!', 'Out of the woods, are they? Not for long!'],
  },
};
const BOLT_COLOR = 0xb07cff;
const BOLT_GLOW = new THREE.Color(0xd8b8ff);
const BURST_S = 0.35;                    // s a bolt's burst grows and fades

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rand = (a, b) => a + Math.random() * (b - a);

// The tower's spot (townLayout.js buildLayout): open, level ground SITE_WOODS_DIST from the woods
// toward the middle of town (side: this many m off to one side of that line — the second tower),
// clear of the houses, roads and the town's places. null: nowhere.
// → { x, z, yaw (the ladder — the model's +X — toward the middle of town), blockR }
export function pickTowerSite({ nav, groundAt, center, woods, buildings, nearRoad, avoid = [], side = 0 }) {
  if (!woods || !center) return null;
  const wl = dist2(center.x, center.z, woods.x, woods.z) || 1;
  const along = Math.min(SITE_WOODS_DIST, wl * 0.6);
  const ux = (center.x - woods.x) / wl;
  const uz = (center.z - woods.z) / wl;
  const target = { x: woods.x + ux * along - uz * side, z: woods.z + uz * along + ux * side };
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

// A soft round glow (the wizard's bolts)
let _glowTex = null;
const glowTexture = () => {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.5)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
};
let _boltGeo = null;
const boltGeo = () => (_boltGeo ??= new THREE.SphereGeometry(0.13, 12, 8));
const createBolt = ({ fading = false } = {}) => {
  const core = new THREE.Mesh(boltGeo(), new THREE.MeshBasicMaterial({ color: BOLT_COLOR, fog: false, transparent: fading, depthWrite: !fading }));
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(), color: BOLT_GLOW, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  }));
  halo.scale.setScalar(0.8);
  core.add(halo);
  return core;
};
const disposeBolt = (m) => {
  m.removeFromParent();
  m.material.dispose();
  m.children[0]?.material.dispose();
};

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownTower(T, ctx) {
  T.tower = null;             // the archer tower: { k, n } once built (who paid)
  T.wizardTower = null;       // the wizard tower: the same
  const towers = Object.values(TOWER_KINDS).map((K) => makeTower(T, ctx, K));
  const byKind = (key) => towers.find((t) => t.K === TOWER_KINDS[key]);

  Object.assign(T, {
    buildTower: (g, places) => { for (const t of towers) t.build(g, places); },
    towerActs: () => towers.flatMap((t) => t.acts()),
    towerObstacles: () => towers.flatMap((t) => t.obstacles()),
    handleTowerNet: (from, d) => towers.some((t) => t.handleNet(from, d)),
    // (the town's save / a shared town's world)
    restoreTower: (state) => { for (const t of towers) t.apply(state?.[t.K.stateKey]); },
    applyTower: (v) => byKind('archer').apply(v),
    applyWizardTower: (v) => byKind('wizard').apply(v),
    updateTower: (dt) => { for (const t of towers) t.update(dt); },
    resetTower: () => { for (const t of towers) t.reset(); },
    // (where the night defense starts its wave near — townDefense.js): a tower's spot once built
    towerSpot: () => towers.map((t) => t.spot()).find(Boolean) ?? null,
    towerDebug: () => Object.fromEntries(towers.map((t) => [t.K.stateKey, t.debug()])),
    buyTowerDebug: () => byKind('archer').buy(),
    buyWizardTowerDebug: () => byKind('wizard').buy(),
  });
}

// One tower of a kind (K — TOWER_KINDS): its site, model, ground, the one on top and their shots
function makeTower(T, ctx, K) {
  let site = null;            // places[K.place]
  let group = null;           // the layout's props group
  let sign = null;            // { post, board, text, stakes }
  let model = null;           // the tower (once loaded)
  let loading = null;
  let geo = null;             // where it stands: { x, z, yaw, cos, sin, base, floor }
  let unregister = [];        // its ground (while Town's on)
  let shooter = null;         // { inst, gear, yaw, draw, nextAt, pickAt, target, night, dead }
  const shots = [];           // { mesh, target, t }
  const bursts = [];          // { mesh, t } — a wizard's bolt bursting
  const _v = new THREE.Vector3();
  const _to = new THREE.Vector3();
  const EMPTY = [];
  const wand = K.weapon === 'wand';

  const owner = () => T[K.stateKey];
  const setOwner = (v) => { T[K.stateKey] = v; };
  const myKey = () => (T.mp() ? ctx.memberKey() : 'me');
  const built = () => !!owner() && !!geo;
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

  // ── Solid: the posts, the rails (not the ladder side), the one on top ──
  const obstacles = () => {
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
    const a = toWorld(SHOOTER_AT, 0);
    out.push({ x: a.x, z: a.z, r: 0.3, y0, y1: geo.floor + 2, owner: 'tower' });
    return out;
  };

  // ── Props: the signpost (for sale), the tower (built) ──
  const mat = (color) => new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 });
  const build = (g, places) => {
    group = g;
    site = places[K.place] ?? null;
    geo = null;
    model = null;
    sign = null;
    if (!site) return;
    render();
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
      const label = K.name[0].toUpperCase() + K.name.slice(1);
      const text = makeTextSprite(`${label} for sale · ${K.price} 🪙`, { height: 0.2 });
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
  // Shows what the town has: the signpost, or the tower and the one on top
  const render = () => {
    if (!site || !group) return;
    const has = !!owner();
    showSign(!has);
    if (!has) {
      if (geo) { unregisterGround(); geo = null; T.refreshObstacles?.(); }
      if (model) model.visible = false;
      dropShooter();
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
  const send = () => { if (T.netMode === 'host') T.net.broadcast({ w: 1, op: K.op, t: owner() }); };
  const buy = () => {
    if (!site || owner()) return;
    if (ctx.getCoins() < K.price) { T.feedLine(`The ${K.name} costs ${K.price} coins.`); return; }
    ctx.addCoins(-K.price);
    setOwner({ k: myKey(), n: ctx.getPlayerName() });
    if (T.netMode === 'client') T.net.send(T.net.hostId(), { w: 1, op: K.buyOp, k: myKey(), n: ctx.getPlayerName() });
    else send();
    ctx.playSfx?.('buy');
    ctx.showBanner?.(K.banner[0], K.banner[1], 2800);
    T.feedLine(K.built);
    render();
    T.save();
    T.actsAt = 0;
  };
  const acts = () => {
    if (!site || owner() || T.inRoom) return [];
    const p = T.playerPos();
    const s = signAt();
    if (Math.min(dist2(p.x, p.z, site.x, site.z), dist2(p.x, p.z, s.x, s.z)) > TOWER_ACT_DIST) return [];
    return [{ key: K.stateKey, label: `${K.emoji} Build a ${K.name} (${K.price} 🪙)`, onClick: buy }];
  };
  const clean = (t) => (t && typeof t === 'object' && typeof t.k === 'string'
    ? { k: T.ownerKey(t.k.slice(0, 80)), n: typeof t.n === 'string' ? t.n.slice(0, 40) : '' } : null);
  const handleNet = (from, d) => {
    if (d.op === K.op) {
      if (T.netMode === 'client' && from === T.net.hostId()) { setOwner(clean(d.t)); render(); }
      return true;
    }
    if (d.op !== K.buyOp) return false;
    if (T.netMode !== 'host' || !T.ready) return true;
    if (!owner() && typeof d.k === 'string') { setOwner(clean({ k: d.k, n: d.n })); render(); T.save(); }
    send();
    return true;
  };
  const apply = (v) => { setOwner(clean(v)); render(); };

  // ── The one on top ──
  const dropShooter = () => {
    if (!shooter) return;
    shooter.dead = true;
    if (shooter.inst) { shooter.inst.container.removeFromParent(); shooter.inst.character.dispose(); }
    if (shooter.gear) {
      shooter.gear.removeFromParent();
      if (wand) disposeWandModel(shooter.gear);
    }
    shooter = null;
  };
  const spawnShooter = () => {
    if (shooter || !built()) return;
    const a = { inst: null, gear: null, yaw: geo.yaw + Math.PI, draw: 0, nextAt: 0, pickAt: 0, target: null, night: null, dead: false };
    shooter = a;
    if (!wand) loadBowAssets();
    createGLBCharacterInstance({ targetHeight: 1.0, url: glbCharacterConfig[K.url], armIK: false }).then((inst) => {
      if (a.dead || shooter !== a || !T.active) { inst.character.dispose(); return; }
      a.inst = inst;
      inst.container.rotation.order = 'YXZ';
      inst.character.setMoving(false);
      T.root.add(inst.container);
      a.gear = wand ? createWandModel() : createBowMesh();
      T.root.add(a.gear);
    }).catch((e) => console.warn(`[townTower] the ${K.name}'s ${wand ? 'wizard' : 'archer'} failed to load:`, e));
  };
  const shooterSpot = () => toWorld(SHOOTER_AT, 0);

  // Who they shoot: { e (an EnemyPlayer), n? (the bandit it's for) } | { n (a raiding bandit) }
  const aimOf = (t, out) => {
    if (t.e) return out.copy(t.e.group.position).setY(t.e.group.position.y + 0.9 * (t.e.group.scale.y || 1));
    return out.set(t.n.x, T.groundY(t.n) + 1.0, t.n.z);
  };
  const targetUp = (t) => (t.e ? !t.e.isDead && !!t.e.group?.parent : t.n.alive && !t.n.dying && !t.n.fighter && !t.n.inside);
  // Every foe in reach of (x, z) within range: (t, x, z) for each
  const eachFoe = (x0, z0, visit) => {
    // (the night defense's wave, a job's ambush — whoever's fighting them)
    for (const e of ctx.fightFoes?.() ?? []) {
      if (dist2(e.group.position.x, e.group.position.z, x0, z0) < K.waveRange) visit({ e }, e.group.position.x, e.group.position.z);
    }
    for (const n of T.npcs) {
      if (!n.alive || n.dying || !n.def.outlaw || !T.mine(n) || n.jailedUntil > T.simT || n.ally) continue;
      if (n.fighter) {
        const fp = n.fighter.group?.position;
        if (!n.fighter.isDead && n.fighter.group?.parent && dist2(fp.x, fp.z, x0, z0) < K.range) visit({ e: n.fighter, n }, fp.x, fp.z);
        continue;
      }
      if (!T.isNight || n.inside || T.rooms.roomAt(n.x, n.z)) continue;
      if (!(n.raidsLeft > 0 || n.raidGather || RAID_TASKS.includes(n.task?.type))) continue;
      if (dist2(n.x, n.z, x0, z0) < K.range) visit({ n }, n.x, n.z);
    }
  };
  const findTarget = () => {
    const at = shooterSpot();
    let best = null;
    let bd = Infinity;
    eachFoe(at.x, at.z, (t, x, z) => {
      const d = dist2(x, z, at.x, at.z);
      if (d < bd) { bd = d; best = t; }
    });
    return best;
  };
  const shoot = (a, t) => {
    const from = shooterSpot();
    const o = new THREE.Vector3(from.x, geo.floor + 1.35, from.z);
    if (wand && a.gear) a.gear.localToWorld(o.set(0, 0, 0.6)); // (from the wand's orb)
    const mesh = wand ? createBolt() : createArrowMesh({ own: false });
    mesh.position.copy(o);
    mesh.lookAt(aimOf(t, _to));
    T.root.add(mesh);
    shots.push({ mesh, target: t, t: 0 });
    const p = T.playerPos();
    const d = dist2(p.x, p.z, from.x, from.z);
    ctx.playSfx?.(wand ? 'magic' : 'bow', { x: o.x, y: o.y, z: o.z, d });
    // (the first shot of a night: word of it)
    const night = T.hour() >= 12 ? T.clock.day : T.clock.day - 1;
    if (a.night !== night) {
      a.night = night;
      T.feedLine(`${K.who}: "${pick(K.lines)}"`);
    }
  };
  const hurt = (t, dir) => {
    if (!targetUp(t)) return;
    if (t.e) {
      // (a bandit's fighter: not the player's blow — no night-kill count for it, townLaw.js)
      if (t.n) t.n.followerHit = true;
      const killed = t.e.applyDamage(1);
      if (t.n && !killed) t.n.followerHit = false;
      if (killed) t.e.applyDirectKnockback?.({ direction: dir, horizSpeed: 7, upVelocity: 3, torqueMag: 60, ragdoll: true });
      else t.e.applyKnockback?.({ direction: dir, strength: 2.5 });
      return;
    }
    T.npcHit?.(t.n, { x: t.n.x - dir.x, z: t.n.z - dir.z });
  };
  const hit = (t, dir, at) => {
    const main = t.e ?? t.n;
    hurt(t, dir);
    if (!K.splash) return;
    // (the wizard's bolt bursts: a blow to every other foe round it, knocked away from it)
    const burst = createBolt({ fading: true });
    burst.position.copy(at);
    T.root.add(burst);
    bursts.push({ mesh: burst, t: 0 });
    const others = [];
    eachFoe(at.x, at.z, (o, x, z) => {
      if ((o.e ?? o.n) !== main && dist2(x, z, at.x, at.z) < K.splash) others.push({ o, x, z });
    });
    for (const { o, x, z } of others) {
      const dx = x - at.x;
      const dz = z - at.z;
      const l = Math.hypot(dx, dz) || 1;
      hurt(o, _v.set(dx / l, 0, dz / l));
    }
  };
  const updateShots = (dt) => {
    for (let i = shots.length - 1; i >= 0; i--) {
      const A = shots[i];
      A.t += dt;
      const up = targetUp(A.target);
      if (up) aimOf(A.target, _to);
      else _to.copy(A.mesh.position).addScaledVector(_v.set(0, 0, 1).applyQuaternion(A.mesh.quaternion), 5).setY(A.mesh.position.y - 1);
      _v.copy(_to).sub(A.mesh.position);
      const d = _v.length();
      const step = K.speed * dt;
      if (up && d <= Math.max(K.hitR, step)) {
        _v.setY(0);
        if (_v.lengthSq() < 1e-6) _v.set(0, 0, 1);
        hit(A.target, _v.normalize(), _to);
        if (wand) disposeBolt(A.mesh);
        else A.mesh.removeFromParent();
        shots.splice(i, 1);
        continue;
      }
      if (A.t > SHOT_MAX_S || (!up && A.mesh.position.y < T.groundAt(A.mesh.position.x, A.mesh.position.z))) {
        if (wand) disposeBolt(A.mesh);
        else A.mesh.removeFromParent();
        shots.splice(i, 1);
        continue;
      }
      A.mesh.position.addScaledVector(_v.normalize(), Math.min(step, d));
      A.mesh.lookAt(_to);
    }
    for (let i = bursts.length - 1; i >= 0; i--) {
      const B = bursts[i];
      B.t += dt;
      const k = B.t / BURST_S;
      if (k >= 1) { disposeBolt(B.mesh); bursts.splice(i, 1); continue; }
      B.mesh.scale.setScalar(1 + k * (K.splash / 0.4));
      B.mesh.material.opacity = 1 - k;
      B.mesh.children[0].material.opacity = 0.9 * (1 - k);
    }
  };
  const updateShooter = (dt) => {
    if (!built()) { dropShooter(); return; }
    spawnShooter();
    const a = shooter;
    const at = shooterSpot();
    // (the authority's game shoots — a shared town's others see them stand watch)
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
      a.draw = Math.min(1, a.draw + dt / K.drawS);
      if (a.draw >= 1 && T.simT >= a.nextAt) {
        shoot(a, a.target);
        a.draw = 0;
        a.nextAt = T.simT + rand(...K.shootS);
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
    if (a.gear) {
      const p = inst.character.getPalmWorldPosition?.('left', _v) ?? _v.set(at.x, geo.floor + 1, at.z);
      a.gear.position.copy(p);
      if (wand) {
        // (the wand held out toward whoever they're after, its orb glowing as the spell charges)
        if (a.target) a.gear.lookAt(aimOf(a.target, _to));
        else a.gear.rotation.set(-0.5, a.yaw, 0, 'YXZ');
        setWandGlow(a.gear, a.draw);
      } else {
        a.gear.rotation.set(0, a.yaw, 0);
        setBowDraw(a.gear, a.draw);
      }
    }
  };

  // ── Each frame (townMode update), entering / leaving Town ──
  const update = (dt) => {
    if (!T.ready || !site) return;
    if (built() && !unregister.length) registerGround();
    updateShooter(dt);
    updateShots(dt);
  };
  const reset = () => {
    unregisterGround();
    dropShooter();
    for (const A of shots) { if (wand) disposeBolt(A.mesh); else A.mesh.removeFromParent(); }
    shots.length = 0;
    for (const B of bursts) disposeBolt(B.mesh);
    bursts.length = 0;
  };

  return {
    K, build, acts, obstacles, handleNet, apply, update, reset, buy,
    spot: () => (built() ? { x: geo.x, z: geo.z } : null),
    debug: () => ({ site, owner: owner(), geo, shooter: shooter && { target: shooter.target, draw: shooter.draw, loaded: !!shooter.inst }, shots: shots.length }),
  };
}
