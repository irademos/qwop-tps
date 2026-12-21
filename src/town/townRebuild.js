// Town: buildings the bandits wreck on a big raid night, and building them back up.
//
// • Wrecking: a night's raid of WRECK_MIN_RAIDERS or more bandits (the night defense lost or
//   missed — townDefense.js —, or no defense: townBandits.js startRaidNight) tears down buildings —
//   one, and one more for every WRECK_PER_RAIDERS past that (≤ WRECK_MAX): townsfolk's homes, the
//   shop, the jail, the restaurant (first, WRECK_RESTAURANT_CHANCE of nights — planWrecks; not a
//   player's house). A raider goes to a spot back from its door,
//   lights a fuse for WRECK_S and lobs a bomb at it (the `wreck` task — startWreck / updateWreck;
//   beat them first and it stands; not while the player's inside it); the blast brings it down in
//   a cloud of smoke (wreckNow → T.ruinBuilding(key, { now }) —
//   townRuins.js: its GLB out, a heap of dirt and logs in its place, the same as the wizard's cabin).
// • Any bomb (the player's, a bomber's) going off against a town house brings it down the same way
//   (blastBuilding — src/environment/blastDamage.js through townMode's blastClaim).
// • A ruin: no door to walk in by (townHomes.js doorAccess 'ruined', townTrade.js), townsfolk
//   headed into it stop at its rubble (townFolk.js planPath), whoever was inside is put out
//   (onRuinChange). The shop: shut, nobody sells at its counters (townMarket.js spots), the
//   weaponsmith stands by the rubble (places.merchantSpot — ruinSpots). The jail: a cage of iron
//   bars outside it (jailCage — src/items/ironCage.js) holds whoever's locked up, the player too
//   (townLaw.js startJail / endJail — constrainToCage), the sheriff beside it (places.jail /
//   jailYaw / officeSpot follow it — townLayout.js). The restaurant: its fire and pot gone, no
//   dinner rush (townRestaurant.js restaurantRuined / R()).
// • Rebuilding: a job (townMissions.js kind 'rebuild') from its owner — the resident, the
//   weaponsmith (the shop), the sheriff (the jail), a townsperson (the restaurant) — who comes up to the player by day to ask
//   (the `seek` task — townBandits.js updateSeek). Taken: REBUILD_WOOD wood brought to the rubble
//   (Add wood from the bag, or Unload the cart's — rebuildActs; a bag holds 40, so one trip or
//   the cart), then the owner walks over and works at it REBUILD_S in a cloud of smoke, it stands
//   again (T.rebuildBuilding(key, { now })) and they come over with the reward (REBUILD_REWARD).
//   Jobs are the player's own (saved); a shared town's ruins are everyone's (townRuins.js 'ruin'
//   op) — whoever brings the wood first rebuilds it, the others' jobs go.
//
// T.planWrecks / startWreck / updateWreck / updateRebuildTask / ruinSpots / jailCage /
// jailCageDoor / constrainToCage / jailCageObstacles / smokeAt / onRuinChange / rebuildActs /
// updateRebuild / resetRebuild

import * as THREE from 'three';
import { createSmokeCloud } from '../environment/smokeCloud.js';
import { buildIronCage } from '../items/ironCage.js';
import { glbCharacterConfig } from '../models/glbCharacterModel.js';
import { firstName } from './townPeople.js';
import {
  EXTRA_HOUSES, REBUILD_REWARD, REBUILD_S, REBUILD_WOOD, SHERIFF_SEEK_S, WAKE_HOUR, WRECK_MAX, WRECK_MIN_RAIDERS,
  WRECK_PER_RAIDERS, WRECK_RESTAURANT_CHANCE, WRECK_S, dist2, pickOf, rand,
} from './townConfig.js';
import { TRADE_SHOP_KEYS, tradeShopOf } from './townEconomy.js';

const HOUSE_KEY = new RegExp(`^(shop|jail|restaurant|home\\d+|${TRADE_SHOP_KEYS.join('|')})$`);
const CAGE_SIZE = 1.6;        // m — the jail's stand-in cage (square)
const CAGE_HEIGHT = 2.1;
const CAGE_OUT = 3.2;         // m out from the jail's door…
const CAGE_SIDE = 2.8;        // …and to one side of it
const SMASH_EVERY_S = 0.9;    // the owner's blows at the rubble
const WRECK_THROW_DIST = 6;   // m back from a building's door a raider throws the bomb at it from
const WRECK_BOMB_LOST_S = 5;  // s after the throw: the bomb gone astray — the building comes down anyway
const PUFF_EVERY_S = 0.7;     // smoke while the owner rebuilds
const DROP_DIST = 6;          // m from the rubble's door spot: Add wood
const CART_DROP_DIST = 10;    // m the cart may be from it: Unload the cart
const ARRIVE_LATE_S = 60;     // s walking to the rubble before the owner's simply put there
const REOFFER_S = 120;        // s after a rebuild job's dropped before it's offered again
const SEEK_HOURS = [WAKE_HOUR + 0.5, 20];
const BUSY = ['seek', 'talk', 'respond', 'search', 'arrest', 'brawl', 'guide', 'flee', 'hide', 'jailed', 'holdup', 'defend', 'lead'];

const SAY_WRECK = ['Light the fuse, lads!', 'Bring it all down!', 'Let\'s see them sleep tonight!', 'Kindling, the lot of it!', 'Stand back — this one\'s going up!'];
const SAY_BLOWN = ['No! Not my — !', 'My home… blown to bits!', 'Who throws bombs at a house?!'];
const SAY_BUILD = ['Nearly there…', 'Mind the dust!', 'A bit more…', 'Up she goes!'];
const SAY_DONE = ['There — good as new!', 'Standing again! I can hardly believe it.'];
const DESC = {
  home: 'The bandits tore my house down last night — nothing left but a heap of dirt and splintered logs. I can build it back up, but I need wood: thirty logs. Bring them to what\'s left of it?',
  shop: 'They wrecked my shop! The forge, the anvil, every blade — buried. Nobody can buy or sell a thing in there till it\'s built again. Thirty wood would do it. Bring it to the rubble?',
  trade: 'The bandits smashed up my shop — the tables, the shelves, the lot. Nobody\'s buying a thing from a heap of rubble. Thirty wood and I can put it back together. Bring it to what\'s left?',
  restaurant: 'The bandits blew the restaurant to bits — the tables, the benches, the kitchen fire, all of it. No dinner for anyone till it\'s built again. Bring fifteen wood to the rubble and I\'ll put it back up?',
  jail: 'The bandits pulled the jail down round my ears. I\'ve had to put up a cage out front for the prisoners — it won\'t do for long. Bring thirty wood to the rubble and I\'ll have it standing again.',
};

const _at = new THREE.Vector3();

export function installTownRebuild(T, ctx) {
  const clouds = [];
  const builds = new Map();     // job id → { key, work, puffAt, said } — the owner rebuilding now
  const jobSeen = {};           // key → when a rebuild job for it was last there
  let cage = null;              // the jail's stand-in: { group, door, x, y, z, yaw, cell, office, out }
  let checkAt = 0;

  const P = () => T.layout.places;
  const roomOf = (key) => P().rooms[key] ?? null;
  const kindOf = (key) => (key === 'shop' || key === 'jail' || key === 'restaurant' ? key : tradeShopOf(key) ? 'trade' : 'home');
  const homeIndex = (key) => (/^home\d+$/.test(key) ? roomOf(key)?.home ?? -1 : -1);
  const ruinedHouses = () => Object.keys(T.ruins ?? {}).filter((k) => HOUSE_KEY.test(k) && T.isRuined(k));
  // Whose it is: the weaponsmith's shop, the sheriff's jail, a home's resident (a grown-up first)
  const ownerOf = (key) => {
    const ok = (n) => n.alive && !n.def.outlaw;
    if (key === 'shop') return T.npcs.find((n) => ok(n) && n.role === 'merchant') ?? null;
    if (key === 'jail') return T.npcs.find((n) => ok(n) && n.role === 'sheriff') ?? null;
    // (the restaurant's nobody's: an ordinary townsperson who eats there looks after it — the
    // first of the roster's, so the same one each time)
    if (key === 'restaurant') {
      const civ = (n) => ok(n) && !n.def.law && !n.def.keeper && !n.def.hermit && n.role !== 'merchant' && n.role !== 'kid';
      return T.npcs.find((n) => civ(n) && n.role === 'townsfolk') ?? T.npcs.find(civ) ?? null;
    }
    if (tradeShopOf(key)) return T.npcs.find((n) => ok(n) && n.role === tradeShopOf(key).role) ?? null;
    const i = homeIndex(key);
    if (i < 0) return null;
    const folk = T.npcs.filter((n) => ok(n) && n.homeIndex === i);
    return folk.find((n) => !n.def.unhurt) ?? folk[0] ?? null;
  };
  const nameOf = (key, { the = true } = {}) => {
    if (key === 'shop') return the ? 'the shop' : 'The shop';
    if (key === 'jail') return the ? 'the jail' : 'The jail';
    if (key === 'restaurant') return the ? 'the restaurant' : 'The restaurant';
    if (tradeShopOf(key)) return `${the ? 'the' : 'The'} ${tradeShopOf(key).label.toLowerCase()}`;
    const o = ownerOf(key);
    return o ? `${firstName(o.name)}'s house` : (the ? 'a house' : 'A house');
  };
  const doorOf = (key) => roomOf(key)?.door ?? null;
  const centerOf = (key) => { const b = roomOf(key)?.building; return b ? { x: b.x, z: b.z, radius: b.radius } : null; };

  // ── Smoke ──
  // (a cloud over a building — big: the whole of it, coming down / going up; else a puff)
  const smokeAt = (t, { big = false, x = t.x, z = t.z } = {}) => {
    if (!T.root) return;
    const r = big ? Math.max(3, (t.radius ?? 3) * 1.1) : 1.6;
    clouds.push(createSmokeCloud(T.root, {
      x, z, y: T.groundAt(x, z),
      radius: r, count: big ? 40 : 7, life: big ? [2.8, 4.4] : [1.6, 2.6], rise: big ? 1.6 : 0.9,
      opacity: big ? 0.95 : 0.7,
    }));
  };

  // ── Wrecking (the night's raid — townBandits.js) ──
  const wreckable = (key) => {
    const r = roomOf(key);
    if (!r?.building?.object || T.isRuined(key) || !ownerOf(key)) return false;
    const i = homeIndex(key);
    if (i >= 0 && (T.houses?.[i] || P().homes[i]?.extra)) return false; // (not a player's house)
    return true;
  };
  // How many (and which) buildings tonight's raiders tear down
  const planWrecks = (raiders) => {
    if (raiders < WRECK_MIN_RAIDERS) return [];
    const count = Math.min(WRECK_MAX, 1 + Math.floor((raiders - WRECK_MIN_RAIDERS) / WRECK_PER_RAIDERS));
    const keys = Object.keys(P().rooms).filter(wreckable);
    for (let i = keys.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [keys[i], keys[j]] = [keys[j], keys[i]]; }
    // (the restaurant's a favourite of theirs: first on the list, often)
    const ri = keys.indexOf('restaurant');
    if (ri > 0 && Math.random() < WRECK_RESTAURANT_CHANCE) keys.unshift(...keys.splice(ri, 1));
    return keys.slice(0, count);
  };
  // Where a raider throws the bomb from: back from the door, away from the building, on open ground
  const throwSpotOf = (key) => {
    const d = doorOf(key);
    const c = centerOf(key);
    let dx = d.x - c.x;
    let dz = d.z - c.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const nav = T.layout.nav;
    for (const out of [WRECK_THROW_DIST, WRECK_THROW_DIST * 0.7, WRECK_THROW_DIST * 0.45]) {
      const x = d.x + dx * out;
      const z = d.z + dz * out;
      if (nav.isWalkable(x, z)) return { x, z };
    }
    return { x: d.x, z: d.z };
  };
  const startWreck = (n, key) => {
    if (!wreckable(key)) return false;
    const at = throwSpotOf(key);
    T.setTask(n, { type: 'wreck', to: T.randomNear(at.x, at.z, 0.8), dur: rand(...WRECK_S), run: true, key });
    return true;
  };
  // Buildings with a raider's bomb on its way at them (key → the raider): its blast is the
  // raid's wreck (wreckNow), not a stray bomb's
  const wreckBombs = new Map();
  // (townReactions.js updateSpecialTask: walking there as any task; then there, the fuse lit —
  // WRECK_S to stop them —, a bomb lobbed at it: it comes down in the blast)
  const updateWreck = (n, t) => {
    if (t.phase === 'go') return false;
    const c = centerOf(t.key);
    const done = () => { if (wreckBombs.get(t.key) === n) wreckBombs.delete(t.key); n.task = null; T.decide(n); return true; };
    if (!c) return done();
    if (T.isRuined(t.key)) {
      if (t.thrownAt != null) n.loot = (n.loot ?? 0) + 1;
      return done();
    }
    n.moving = false;
    n.yaw = Math.atan2(c.x - n.x, c.z - n.z);
    if (t.thrownAt != null) {
      // (the bomb in the air; lost somewhere: it comes down all the same)
      if (T.simT - t.thrownAt > WRECK_BOMB_LOST_S) { wreckNow(t.key); n.loot = (n.loot ?? 0) + 1; return done(); }
      return true;
    }
    if (!t.said && T.distToPlayer(n) < 30) { t.said = true; T.say(n, pickOf(SAY_WRECK)); }
    if (t.t < t.dur) return true;
    // (the player's in there: not yet — they wait)
    if (T.inRoom === t.key || (t.key === 'jail' && T.jail && !T.jail.cage)) { t.t = t.dur - 3; return true; }
    // The throw: from the hand, at the middle of the building (it goes off against its wall)
    t.thrownAt = T.simT;
    n.body?.character.playAction(glbCharacterConfig.throwClip);
    if (!ctx.throwBomb) { wreckNow(t.key); return true; }
    const gy = T.groundY(n);
    const from = new THREE.Vector3(n.x + Math.sin(n.yaw) * 0.4, gy + 1.4, n.z + Math.cos(n.yaw) * 0.4);
    const to = new THREE.Vector3(c.x, T.groundAt(c.x, c.z) + 1.4, c.z);
    wreckBombs.set(t.key, n);
    const key = t.key;
    ctx.throwBomb(from, to, () => {
      // (its blast went off without reaching it — short, against something else: down anyway)
      if (wreckBombs.get(key) === n) wreckBombs.delete(key);
      if (!T.isRuined(key)) wreckNow(key);
    });
    return true;
  };
  const wreckNow = (key) => {
    if (T.isRuined(key)) return;
    wreckBombs.delete(key);
    const what = nameOf(key);
    T.ruinBuilding(key, { now: true });
    T.noteRaid?.('wrecked');
    const c = centerOf(key);
    const near = c && dist2(T.playerPos().x, T.playerPos().z, c.x, c.z) < 45;
    if (c) ctx.playSfx?.('fell', _at.set(c.x, T.groundAt(c.x, c.z) + 1, c.z));
    T.feedLine(`Bandits blew up ${what}!`);
    if (near && !T.inRoom) ctx.showBanner?.('WRECKED!', `The bandits blew up ${what}`, 2600);
    const owner = ownerOf(key);
    if (owner?.body && T.distToPlayer(owner) < 30) T.say(owner, 'No! Not my — !', { big: true });
    T.save();
  };

  // ── A bomb went off against a building (src/environment/blastDamage.js, through townMode's
  // blastClaim): one of the town's comes down as a raid's wreck does — its ruin saved, its owner's
  // rebuild job — a raider's bomb as the raid's (wreckNow). true: the town's own (handled, even if
  // it stands: the player's own houses, the extra ones, the wizard's cabin, one the player's in) ──
  const blastBuilding = (object) => {
    if (!T.layout || !object) return false;
    if (P().wizard?.cabin?.object === object) return true;
    if (EXTRA_HOUSES[String(object.userData?.mapObject?.modelFile ?? '').split('/').pop()]) return true;
    const key = Object.keys(P().rooms).find((k) => HOUSE_KEY.test(k) && P().rooms[k]?.building?.object === object);
    if (!key) return false;
    if (T.isRuined(key)) return true;
    const i = homeIndex(key);
    if (i >= 0 && (T.houses?.[i] || P().homes[i]?.extra)) return true;
    if (T.inRoom === key || (key === 'jail' && T.jail && !T.jail.cage)) return true;
    if (wreckBombs.has(key)) { wreckNow(key); return true; }
    const what = nameOf(key, { the: false });
    T.ruinBuilding(key, { now: true });
    T.feedLine(`${what} was blown to pieces!`);
    const owner = ownerOf(key);
    if (owner?.body && T.distToPlayer(owner) < 30) T.say(owner, pickOf(SAY_BLOWN), { big: true });
    T.save();
    return true;
  };

  // ── The ruin in the world (townRuins.js show → here) ──
  const onRuinChange = (key, ruined) => {
    if (!HOUSE_KEY.test(key) || !T.layout) return;
    // (a walk-in house's chest goes / comes back with it — townRooms.js placed homes)
    T.rooms.syncPlaced?.();
    const sign = P().shops?.[key]?.sign;
    if (sign) sign.visible = !ruined;
    if (key === 'jail') syncCage();
    // (the restaurant's fire and pot go with it; the dinner rush stops — townRestaurant.js)
    if (key === 'restaurant') {
      const props = T.layout.props;
      if (props?.restaurantFire) props.restaurantFire.group.visible = !ruined;
      if (props?.restaurantPot) props.restaurantPot.visible = !ruined;
      if (ruined) T.restaurantRuined?.();
    }
    if (!ruined) return;
    // Whoever was inside (or on their way in) out by the rubble
    const d = doorOf(key);
    for (const n of T.npcs) {
      if (!n.alive || n.fighter) continue;
      if (key === 'jail' && n.jailedUntil > T.simT) continue; // (syncCage put them in the cage)
      const inside = T.rooms.roomAt(n.x, n.z) === key || !!T.rooms.withinWalls?.(key, n.x, n.z);
      const headed = n.task?.to && T.rooms.roomAt(n.task.to.x, n.task.to.z) === key;
      if (inside) { n.x = d.x; n.z = d.z; n.inside = false; n.path = null; }
      if ((inside || headed) && T.mine(n)) { n.task = null; T.decide(n); }
    }
  };

  // ── The jail's cage (while it's a ruin — or while the player's still locked in it) ──
  const cageWanted = () => !!T.layout && (T.isRuined?.('jail') || !!T.jail?.cage);
  const buildCage = () => {
    const r = roomOf('jail');
    if (!r || !T.root) return null;
    const nav = T.layout.nav;
    const ox = Math.sin(r.exitYaw);
    const oz = Math.cos(r.exitYaw);
    const sx = Math.cos(r.exitYaw);
    const sz = -Math.sin(r.exitYaw);
    // (out in front, to one side: flat open ground, off the doorway)
    const tries = [];
    for (const out of [CAGE_OUT, CAGE_OUT + 1.5, CAGE_OUT - 1]) for (const side of [CAGE_SIDE, -CAGE_SIDE, CAGE_SIDE + 1.5, -CAGE_SIDE - 1.5, 0]) tries.push({ x: r.door.x + ox * out + sx * side, z: r.door.z + oz * out + sz * side });
    const flat = (p) => {
      const ys = [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]].map(([a, b]) => T.groundAt(p.x + a * CAGE_SIZE * 0.5, p.z + b * CAGE_SIZE * 0.5));
      return Math.max(...ys) - Math.min(...ys);
    };
    const okAt = (p) => {
      const i = nav.indexAt(p.x, p.z);
      return i >= 0 && nav.walkableIndex(i) && nav.clearanceAt(i) >= 1.2 && flat(p) < 0.35;
    };
    const at = tries.find(okAt) ?? tries[0];
    const y = T.groundAt(at.x, at.z);
    const yaw = Math.atan2(r.door.x - at.x, r.door.z - at.z); // (its door toward the jail's)
    const { group, door } = buildIronCage({ size: CAGE_SIZE, height: CAGE_HEIGHT });
    group.position.set(at.x, y, at.z);
    group.rotation.y = yaw;
    T.root.add(group);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const out = { x: at.x + fx * (CAGE_SIZE / 2 + 0.7), z: at.z + fz * (CAGE_SIZE / 2 + 0.7), yaw };
    // (the sheriff stands by it, beside its door)
    const office = { x: at.x + fx * (CAGE_SIZE / 2 + 1.1) + Math.cos(yaw) * 1.1, z: at.z + fz * (CAGE_SIZE / 2 + 1.1) - Math.sin(yaw) * 1.1 };
    return { group, door, x: at.x, y, z: at.z, yaw, cell: { x: at.x, z: at.z }, office, out };
  };
  const removeCage = () => {
    if (!cage) return;
    cage.group.removeFromParent();
    cage = null;
  };
  // (the townsfolk locked up: in the cell or the cage, whichever is the jail now)
  const moveJailed = () => {
    const j = P().jail;
    for (const n of T.npcs) {
      if (!n.alive || !(n.jailedUntil > T.simT)) continue;
      n.x = j.x + rand(-0.3, 0.3);
      n.z = j.z + rand(-0.3, 0.3);
      n.path = null;
    }
  };
  const syncCage = () => {
    const want = cageWanted();
    if (want === !!cage) return;
    if (want) cage = buildCage();
    else removeCage();
    moveJailed();
    T.refreshObstacles?.();
  };
  const jailCage = () => {
    if (!cageWanted()) return null;
    if (!cage) syncCage();
    return cage;
  };
  const jailCageDoor = () => cage?.out ?? null;
  // The positionConstraint while the player's locked in it (townLaw.js startJail)
  const constrainToCage = (controls) => {
    if (!cage) return;
    const dx = controls.playerX - cage.x;
    const dz = controls.playerZ - cage.z;
    if (Math.hypot(dx, dz) > 30) return; // (taken somewhere else — knocked out, the game's own)
    const c = Math.cos(cage.yaw);
    const s = Math.sin(cage.yaw);
    const m = CAGE_SIZE / 2 - 0.3;
    const lx = THREE.MathUtils.clamp(dx * c - dz * s, -m, m);
    const lz = THREE.MathUtils.clamp(dx * s + dz * c, -m, m);
    controls.playerX = cage.x + lx * c + lz * s;
    controls.playerZ = cage.z - lx * s + lz * c;
  };
  // (solid — but not to the player locked inside it)
  const jailCageObstacles = () => (cage && !T.jail?.cage ? [{
    box: true, owner: 'jailCage', x: cage.x, z: cage.z, hx: CAGE_SIZE / 2, hz: CAGE_SIZE / 2, yaw: cage.yaw,
    y0: cage.y - 1, y1: cage.y + CAGE_HEIGHT,
  }] : []);
  // The weaponsmith by the shop's rubble (places.merchantSpot / customerSpot — townLayout.js)
  const ruinSpots = (key) => {
    if (!T.isRuined?.(key)) return null;
    const r = roomOf(key);
    if (!r) return null;
    const ox = Math.sin(r.exitYaw);
    const oz = Math.cos(r.exitYaw);
    const keeper = { x: r.door.x + ox * 1.2, z: r.door.z + oz * 1.2 };
    return { keeper, customer: { x: keeper.x + ox * 1.5, z: keeper.z + oz * 1.5 } };
  };

  // ── The rebuild jobs (the player's own — townMissions.js) ──
  const rebuildJobs = () => T.jobs.filter((j) => j.kind === 'rebuild');
  const jobFor = (key) => rebuildJobs().find((j) => j.data.key === key) ?? null;
  const progressOf = (j) => (j.data.wood >= REBUILD_WOOD ? `${firstName(T.npcById(j.giverId)?.name ?? 'They')} is rebuilding it`
    : `Wood at the rubble: ${j.data.wood} / ${REBUILD_WOOD}`);
  const makeRebuildJob = (key, owner) => {
    const d = doorOf(key);
    const title = key === 'shop' ? 'Rebuild the shop' : key === 'restaurant' ? 'Rebuild the restaurant' : tradeShopOf(key) ? `Rebuild ${nameOf(key)}` : key === 'jail' ? 'Rebuild the jail' : `Rebuild ${firstName(owner.name)}'s house`;
    const j = T.makeJob({
      kind: 'rebuild', giverId: owner.id, title, desc: DESC[kindOf(key)],
      reward: { coins: REBUILD_REWARD, attitude: 0.25, ...(kindOf(key) === 'home' ? {} : { town: 0.05 }) },
      data: { key, wood: 0, target: { x: d.x, z: d.z, h: 1.6 } },
    });
    j.progress = progressOf(j);
    T.jobs.push(j);
    return j;
  };
  // (every couple of seconds: a job for each ruin with an owner; the ones whose ruin's gone, gone)
  const tendJobs = () => {
    for (const j of rebuildJobs()) {
      jobSeen[j.data.key] = T.simT;
      // (the 📍 at the rubble's door as the map has it now — a save's from before the map's
      // houses changed pointed at where the old one stood)
      const d = doorOf(j.data.key);
      if (d && (j.data.target?.x !== d.x || j.data.target?.z !== d.z)) j.data.target = { x: d.x, z: d.z, h: 1.6 };
      if (j.status === 'done' || builds.has(j.id) || T.isRuined(j.data.key)) continue;
      T.dropJob(j);
      if (j.status === 'active') T.feedLine(`${nameOf(j.data.key, { the: false })} has been rebuilt — ${j.title.toLowerCase()} is done with.`);
    }
    for (const key of ruinedHouses()) {
      if (jobFor(key) || T.simT - (jobSeen[key] ?? -1e9) < REOFFER_S) continue;
      const owner = ownerOf(key);
      if (owner) makeRebuildJob(key, owner);
    }
    // (all the wood's there — a save, or just now: the owner gets to work)
    for (const j of rebuildJobs()) {
      if (j.status === 'active' && j.data.wood >= REBUILD_WOOD && !builds.has(j.id)) startBuilding(j);
    }
    seekOne();
  };
  // By day, an owner with a job to offer comes up to the player (once each — then the ❗ stays)
  const seekOne = () => {
    const h = T.hour();
    if (T.isNight || h < SEEK_HOURS[0] || h > SEEK_HOURS[1]) return;
    if (T.law.stars > 0 || T.inRoom || T.jail || T.sequence || ctx.isPlayerDead() || T.jobTalk.isOpen()) return;
    if (T.npcs.some((n) => n.alive && n.task?.type === 'seek')) return;
    for (const j of rebuildJobs()) {
      if (j.status !== 'open' || j.data.soughtFor === 'open') continue;
      const n = T.npcById(j.giverId);
      if (!n || n.fighter || n.questing || n.following || n.jailedUntil > T.simT || BUSY.includes(n.task?.type) || !T.take(n)) continue;
      if (n.inside) { n.inside = false; if (!T.rooms.roomAt(n.x, n.z)) { n.x = n.home.x; n.z = n.home.z; } }
      j.data.soughtFor = 'open';
      T.clearTalk(n);
      T.setTask(n, { type: 'seek', dur: Infinity, jobId: j.id, until: T.simT + SHERIFF_SEEK_S, greet: 'rebuild' });
      return;
    }
  };
  // Wood brought to the rubble: from the bag, or the cart's bed
  const nearRubble = (j) => {
    const d = doorOf(j.data.key);
    const c = centerOf(j.data.key);
    const p = T.playerPos();
    return !!d && (dist2(p.x, p.z, d.x, d.z) < DROP_DIST || (c && dist2(p.x, p.z, c.x, c.z) < c.radius + 3));
  };
  const addWood = (j, n) => {
    if (n <= 0) return;
    j.data.wood = Math.min(REBUILD_WOOD, j.data.wood + n);
    j.progress = progressOf(j);
    ctx.playSfx?.('chop');
    T.feedLine(`+${n} wood for the rebuild (${j.data.wood} / ${REBUILD_WOOD})`);
    if (j.data.wood >= REBUILD_WOOD) {
      T.feedLine(`That's all the wood! ${firstName(T.npcById(j.giverId)?.name ?? 'The owner')} can rebuild now.`);
      startBuilding(j);
    }
    T.actsAt = 0;
    T.save();
  };
  const giveFromBag = (j) => {
    const n = Math.min(T.goods.wood ?? 0, REBUILD_WOOD - j.data.wood);
    if (n <= 0) return;
    T.goods.wood -= n;
    T.renderGoods();
    addWood(j, n);
  };
  const giveFromCart = (j) => {
    const n = Math.min(T.cartHas?.('wood') ?? 0, REBUILD_WOOD - j.data.wood);
    if (n <= 0) return;
    T.takeFromCart('wood', n);
    addWood(j, n);
  };
  const rebuildActs = () => {
    const out = [];
    for (const j of rebuildJobs()) {
      if (j.status !== 'active' || j.data.wood >= REBUILD_WOOD || !nearRubble(j)) continue;
      const left = REBUILD_WOOD - j.data.wood;
      if ((T.goods.wood ?? 0) > 0) {
        out.push({ key: `rebuildwood:${j.id}`, label: `Add wood (${j.data.wood}/${REBUILD_WOOD})`, onClick: () => giveFromBag(j) });
      }
      const cp = T.cartPose?.();
      const inCart = T.cartHas?.('wood') ?? 0;
      if (inCart > 0 && cp && dist2(cp.x, cp.z, j.data.target.x, j.data.target.z) < CART_DROP_DIST) {
        out.push({ key: `rebuildcart:${j.id}`, label: `Unload the cart's wood (${Math.min(inCart, left)})`, onClick: () => giveFromCart(j) });
      }
    }
    return out;
  };

  // ── The owner rebuilding it ──
  const startBuilding = (j) => {
    if (builds.has(j.id)) return;
    builds.set(j.id, { key: j.data.key, work: 0, puffAt: 0, said: 0 });
    j.progress = progressOf(j);
  };
  const workSpot = (key) => {
    const d = doorOf(key);
    const r = roomOf(key);
    return { x: d.x + Math.sin(r.exitYaw) * 0.6, z: d.z + Math.cos(r.exitYaw) * 0.6 };
  };
  // (townReactions.js updateSpecialTask: the owner walking over, then at work)
  const updateRebuildTask = (n, t) => {
    if (!builds.has(t.jobId)) { n.task = null; T.decide(n); return true; }
    if (t.phase === 'go') {
      if (t.t > ARRIVE_LATE_S) { const s = workSpot(t.key); n.x = s.x; n.z = s.z; n.path = null; t.phase = 'do'; t.t = 0; }
      return false;
    }
    const c = centerOf(t.key);
    n.moving = false;
    if (c) n.yaw = Math.atan2(c.x - n.x, c.z - n.z);
    if (T.simT >= (t.blowAt ?? 0)) {
      t.blowAt = T.simT + SMASH_EVERY_S * rand(0.8, 1.2);
      n.body?.character.playAction(glbCharacterConfig.throwClip);
    }
    return true;
  };
  const ownerAtWork = (j, b) => {
    const n = T.npcById(j.giverId);
    if (!n || n.fighter || !T.mine(n)) return true; // (nobody to wait for: it goes up anyway)
    if (n.task?.type === 'rebuild') return n.task.phase === 'do';
    if (BUSY.includes(n.task?.type) || n.questing || n.jailedUntil > T.simT || !T.take(n)) return false;
    if (n.inside) { n.inside = false; if (!T.rooms.roomAt(n.x, n.z)) { n.x = n.home.x; n.z = n.home.z; } }
    if (n.following) n.following = false;
    T.clearTalk(n);
    T.setTask(n, { type: 'rebuild', to: workSpot(b.key), dur: Infinity, run: true, key: b.key, jobId: j.id });
    return false;
  };
  const updateBuilds = (dt) => {
    for (const [id, b] of builds) {
      const j = T.jobs.find((x) => x.id === id);
      if (!j || j.status !== 'active') { builds.delete(id); continue; }
      if (!ownerAtWork(j, b)) continue;
      b.work += dt;
      const c = centerOf(b.key);
      if (c && T.simT >= b.puffAt) {
        b.puffAt = T.simT + PUFF_EVERY_S;
        const a = Math.random() * Math.PI * 2;
        const r = Math.random() * c.radius * 0.7;
        smokeAt(c, { x: c.x + Math.cos(a) * r, z: c.z + Math.sin(a) * r });
        if (T.distToPlayer(c) < 40) ctx.playSfx?.('chop', _at.set(c.x, T.groundAt(c.x, c.z) + 1, c.z));
      }
      const n = T.npcById(j.giverId);
      if (n?.body && b.work > (b.said + 1) * 2.6 && b.said < 2) { b.said += 1; T.say(n, pickOf(SAY_BUILD)); }
      if (b.work < REBUILD_S) continue;
      // Up it goes, in a cloud of smoke — and the owner over to the player with the reward
      builds.delete(id);
      T.rebuildBuilding(b.key, { now: true });
      if (c) ctx.playSfx?.('fell', _at.set(c.x, T.groundAt(c.x, c.z) + 1, c.z));
      ctx.showBanner?.('REBUILT!', `${nameOf(b.key, { the: false })} stands again`, 2400);
      j.status = 'done';
      j.data.soughtFor = null;
      j.progress = null;
      if (n?.task?.type === 'rebuild') {
        n.task = null;
        T.say(n, pickOf(SAY_DONE), { big: true });
        if (T.mine(n)) T.setTask(n, { type: 'seek', dur: Infinity, jobId: j.id, until: T.simT + SHERIFF_SEEK_S, greet: 'rebuild' });
        j.data.soughtFor = 'done';
      }
      T.feedLine(`${nameOf(b.key, { the: false })} is rebuilt — see ${n ? firstName(n.name) : 'them'} for your reward.`);
      T.save();
    }
  };

  // ── Each frame ──
  const updateRebuild = (dt) => {
    for (let i = clouds.length - 1; i >= 0; i--) if (!clouds[i].update(dt)) clouds.splice(i, 1);
    if (!T.ready) return;
    syncCage();
    if (cage) {
      // (its door shut while someone's in it)
      const occupied = !!T.jail?.cage || T.npcs.some((n) => n.alive && n.jailedUntil > T.simT);
      const want = occupied ? 0 : -1.9;
      cage.door.rotation.y += THREE.MathUtils.clamp(want - cage.door.rotation.y, -2.5 * dt, 2.5 * dt);
    }
    updateBuilds(dt);
    if (T.simT < checkAt) return;
    checkAt = T.simT + 2;
    tendJobs();
  };
  // Leaving Town: the smoke and the cage gone (the ruins themselves — townRuins.js resetRuins)
  const resetRebuild = () => {
    for (const c of clouds) c.dispose();
    clouds.length = 0;
    builds.clear();
    removeCage();
  };

  Object.assign(T, {
    planWrecks, startWreck, updateWreck, blastBuilding, updateRebuildTask, ruinSpots, jailCage, jailCageDoor, constrainToCage,
    jailCageObstacles, smokeAt, onRuinChange, rebuildActs, updateRebuild, resetRebuild,
  });
}
