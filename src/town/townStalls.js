// Town mode: the market — the shop (a walk-in house — walked into through its doorway, its tables
// the counters: townRooms.js addPlaced(…, 'shop'); with none, the old room under the map — where
// everything stands in it: townShopLayout.js, rooms.shopLayout()) and the wizard's stall out in
// the woods (the Showdown village's market stall), shopped the Showdown village's way — the
// things for sale sit on the counters, tap one (or swipe / ‹ › / arrow keys) for its buy card.
//   • the shop: the weaponsmith's gear on his counter (the merchant townsperson at it) and the
//     mystery chest — shown only while he's in (setAllHidden); at the other counters selling
//     spots (the layout's sellSpots — townMarket.js) anyone can sell from
//   • the old wizard's stall up the mountain: the flying broom (the wizard townsperson behind it — the
//     potions and the wand are the Wizard Shop's, a trade shop)
//   • the market stalls outside the shop (townMarket.js — buildMarket)
// A selling spot / market stall shows whatever whoever's at it sells (setGoods), nothing else.
// A button by the shop's back counter (by the stall) frames the camera on it (focus); tapping a
// thing on a counter does too. At a counter, tapping anywhere else, Esc, ⬅ Back or walking off
// goes back. Selling is talking to a seller, or standing behind a free market stall (townMarket.js).
//
// The counters' things, picking, the buy card and the camera only: the rooms themselves are
// townRooms.js; townTrade.js decides what each thing costs, whether it can be had, and does the
// buying (ctx.getState / ctx.buy).

import * as THREE from 'three';
import {
  makeTextSprite, buildItemMesh, loadTreasureChest, loadWizardStall, loadMarketStall, loadStallPotion, CHEST_PRIZE_DELAY_MS,
} from '../village/villageMode.js';
import { GOODS, MARKET_WARES } from './townEconomy.js';
import { createFishGoodMesh } from './fishGoods.js';
import { createBombMesh, getBombGLTF } from '../characters/BombThrowerEnemy.js';
import { createFishingRodModel } from '../items/fishingRod.js';

// (in the shop — room-local metres: the middle of the floor at the origin, the doorway at +Z —
// where things stand is its layout: townShopLayout.js, rooms.shopLayout())
// The wizard's stall (stall-local metres: its front toward +Z)
export const STALL_SPOTS = {
  merchant: { x: 0, z: -0.8 },
  customer: { x: 0, z: 1.3 },
  counter: { x: 0, z: 1.2 },
};

// An outdoor stall's solid footprint (market_stall.glb, stall-local metres, its front toward +Z:
// the counter + posts — the keeper stands just behind it, the customer in front)
const STALL_FOOTPRINT = { x0: -1.0, x1: 0.88, z0: -0.55, z1: 0.45, h: 2.2 };

// On the counters, in swipe order: the weaponsmith's things (on his counter in this order — the
// layout's gear(n) says where), the mystery chest. lift (m above its top); hang: floats over it, turning
const SHOP_ITEMS = [
  { id: 'sword', lift: 0.4, build: 'sword', hang: true },
  { id: 'gun', lift: 0.02, build: 'gun' },
  { id: 'shield', lift: -0.06, build: 'shield' },
  { id: 'lockpick', lift: 0.01, build: 'lockpick' },
  { id: 'ammo', lift: 0.01, build: 'bullets' },
  { id: 'bomb', lift: 0.07, build: 'bomb' },
  { id: 'chest', chest: true },
];
// (the shop's selling spots — the layout's sellSpots: { key, counter, along, dir, keeper, customer,
// center, outside? } — townShopLayout.js)
const SPOT_ITEM_GAP = 0.3;           // m between the things on a spot / a market stall's counter
// The old wizard's stall up the mountain: of what loadWizardStall puts on its counter, just the
// broom (the potions and the wand are the Wizard Shop's now — townEconomy.js SELLER_GEAR mage)
const WIZARD_ITEMS = [{ id: 'broom' }];
export const STALL_ITEMS = { shop: SHOP_ITEMS, wizard: WIZARD_ITEMS };
// What a selling spot's good looks like (townEconomy.js MARKET_WARES)
const MARKET_BUILD = { wood: 'wood', fish: 'fish', crops: 'veg', stew: 'stew', chicken: 'chicken', egg: 'egg', roastChicken: 'chicken', friedEgg: 'egg', choppedFish: 'fish', goldenElixir: 'elixir', seeds: 'seeds', rod: 'rod', life: 'lifePotion', mana: 'manaPotion', wand: 'wand' };
// (the catch but the koi — the golden fish, a crab, a squid, their dishes…: its own model, two of
// it — fishGoods.js)
const buildOf = (id) => (id !== 'fish' && GOODS[id]?.model ? `catch:${id}` : MARKET_BUILD[id] ?? 'veg');
const makeCatchMesh = (id) => {
  const g = new THREE.Group();
  [[-0.01, -0.045, 0.2], [0.02, 0.045, -0.25]].forEach(([x, z, yaw]) => {
    const one = createFishGoodMesh(id, 0.24);
    one.position.set(x, 0, z);
    one.rotation.y = yaw;
    g.add(one);
  });
  return g;
};

const SHOP_FOV = 55;
const CAMERA_LERP = 4;               // 1/s
const RELEASE_DONE = 0.03;           // m — the camera's back with the player controls
const LEAVE_DIST = 0.6;              // m walked from where the player was when the counter was framed
const COARSE_POINTER = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

const _UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();

// A lock-pick (single use, for locked doors — townHomes.js): a ring handle and a bent pin, flat
const makeLockpickMesh = () => {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.35, metalness: 0.8 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.009, 8, 20), steel);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(0, 0.01, -0.09);
  const pin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.008, 0.16), steel);
  pin.position.set(0, 0.01, 0.025);
  const hook = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.008, 0.012), steel);
  hook.position.set(0.01, 0.01, 0.105);
  g.add(ring, pin, hook);
  g.scale.setScalar(1.6);
  return g;
};

// A sack of seeds: a burlap bag tied at the top, a few seeds spilled by it
const makeSeedsMesh = () => {
  const g = new THREE.Group();
  const sack = new THREE.MeshStandardMaterial({ color: 0xb08a55, roughness: 1, metalness: 0 });
  const seed = new THREE.MeshStandardMaterial({ color: 0x6b4a22, roughness: 1, metalness: 0 });
  const bag = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 10), sack);
  bag.scale.set(1, 1.15, 1);
  bag.position.y = 0.09;
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.04, 0.05, 10), sack);
  neck.position.y = 0.19;
  const tie = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.007, 6, 14), new THREE.MeshStandardMaterial({ color: 0x3f6b2a, roughness: 1, metalness: 0 }));
  tie.rotation.x = Math.PI / 2;
  tie.position.y = 0.18;
  g.add(bag, neck, tie);
  for (let k = 0; k < 5; k++) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 4), seed);
    s.position.set(0.1 + Math.cos(k * 1.7) * 0.03, 0.01, Math.sin(k * 1.7) * 0.04);
    g.add(s);
  }
  return g;
};

// A bowl of stew (a market stall's — the player's cooking, townCooking.js)
const makeStewMesh = () => {
  const g = new THREE.Group();
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.045, 0.05, 14), new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: 0.9, metalness: 0 }));
  bowl.position.y = 0.025;
  const stew = new THREE.Mesh(new THREE.CircleGeometry(0.062, 14), new THREE.MeshStandardMaterial({ color: 0xb5622a, roughness: 0.7, metalness: 0 }));
  stew.rotation.x = -Math.PI / 2;
  stew.position.y = 0.046;
  g.add(bowl, stew);
  return g;
};

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

/**
 * @param {object} ctx
 *  camera, domElement, parent (HUD element for the buy card), rooms (townRooms.js)
 *  getCoins()
 *  getState(stall, id) → { name, desc, owned, price, verb ('Buy' | 'Open'), blocked (why not: shown on the button) }
 *  buy(stall, id) → { ok, emoji? } | null
 *  getPlayerPosition() → Vector3, setPlayerHidden(hidden)
 *  canShop(stall) → false while that shop's shut or something else has the player (a fight, jail…)
 *  canTap(stall) → a tap on that shop's things frames it (the player's in there)
 */
export function createTownStalls(ctx) {
  const { camera, domElement, rooms } = ctx;
  let active = false;
  // key → { key, root, items: [entry], labels, outdoor }
  const stalls = {};
  const clickables = [];
  let focus = null;           // stall key
  let selected = -1;          // index in stalls[focus].items
  let focusFrom = null;       // player position when the counter was framed
  let overriding = false;     // the camera is ours (framed, or easing back)
  const camPos = new THREE.Vector3();
  const camQuat = new THREE.Quaternion();
  let camFov = 60;
  let prizeFx = [];
  let failedUntil = 0;
  let cardAt = 0;

  // Stalls out in the open (the wizard's): where they stand (setOutdoor — the layout, before
  // they're built), key → { x, y, z, yaw }
  const outdoor = {};
  const setOutdoor = (key, at) => { outdoor[key] = { ...at }; };
  // The outdoor stalls as solid boxes (obstacles.js setPropObstacles — the player walks round them)
  const obstacleBoxes = () => Object.values(outdoor).map((at) => {
    const f = STALL_FOOTPRINT;
    const lx = (f.x0 + f.x1) / 2;
    const lz = (f.z0 + f.z1) / 2;
    const c = Math.cos(at.yaw);
    const sn = Math.sin(at.yaw);
    const y = at.y ?? 0;
    return {
      box: true, x: at.x + lx * c + lz * sn, z: at.z - lx * sn + lz * c,
      hx: (f.x1 - f.x0) / 2, hz: (f.z1 - f.z0) / 2, yaw: at.yaw, y0: y - 1, y1: y + f.h,
    };
  });
  const fromStall = (at, p) => ({
    x: at.x + Math.sin(at.yaw) * p.z + Math.cos(at.yaw) * p.x,
    z: at.z + Math.cos(at.yaw) * p.z - Math.sin(at.yaw) * p.x,
  });
  const spot = (key, name) => (outdoor[key] ? fromStall(outdoor[key], STALL_SPOTS[name]) : rooms.toWorld(key, rooms.shopLayout(key).spots[name]));
  // Townsfolk browsing in the shop: where to stand and what to look at (world)
  const browseSpot = () => {
    const { browse } = rooms.shopLayout();
    const c = rooms.toWorld('shop', browse.at);
    const to = rooms.spotNear('shop', c.x, c.z, browse.r);
    return { to, face: rooms.toWorld('shop', browse.face(rooms.toLocal('shop', to.x, to.z))) };
  };
  // Near the back counter (the buttons)
  const atCounter = (key, x, z, dist) => {
    const c = spot(key, 'counter');
    return (outdoor[key] ? !rooms.roomAt(x, z) : rooms.roomAt(x, z) === key) && Math.hypot(x - c.x, z - c.z) < dist;
  };

  // ── Buy card (the village's) ──
  const card = el('div', 'village-card ui-panel town-card hidden');
  const prev = el('button', 'ui-chip village-card-nav', '‹');
  const next = el('button', 'ui-chip village-card-nav', '›');
  const body = el('div', 'village-card-body');
  const cardName = el('div', 'village-card-name');
  const cardDesc = el('div', 'village-card-desc');
  const cardOwned = el('div', 'village-card-owned');
  const buyBtn = el('button', 'ui-btn village-card-buy');
  [prev, next, buyBtn].forEach((b) => { b.type = 'button'; });
  prev.setAttribute('aria-label', 'Previous item');
  next.setAttribute('aria-label', 'Next item');
  body.append(cardName, cardDesc, cardOwned, buyBtn);
  card.append(prev, body, next);
  card.addEventListener('pointerdown', (e) => e.stopPropagation());
  ctx.parent.append(card);
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  buyBtn.addEventListener('click', () => buySelected());

  // ── Build ──
  const makeClickable = (obj, target) => {
    obj.traverse((o) => { o.userData.townStall = target; });
    clickables.push(obj);
  };
  // A counter thing's place / turn (room-local; d: { counter, along, lift })
  const placeOnCounter = (object, d, layout = rooms.shopLayout()) => {
    const c = layout.counters[d.counter];
    const y = c.top + (d.lift ?? 0);
    if (c.alongX) object.position.set(d.along, y, (c.z0 + c.z1) / 2);
    else object.position.set((c.x0 + c.x1) / 2, y, d.along);
    object.rotation.y = c.yaw;
  };
  // A potion (the Wizard Shop's): its GLB put in once loaded
  const makePotionMesh = (kind) => {
    const g = new THREE.Group();
    loadStallPotion(kind).then((p) => g.add(p)).catch((e) => console.warn(`[Town] ${kind} potion failed to load:`, e));
    return g;
  };
  const makeItemMesh = (build, bombGltf, scale = 1) => {
    const mesh = build.startsWith('catch:') ? makeCatchMesh(build.slice(6))
      : build === 'bomb' && bombGltf ? createBombMesh(bombGltf)
      : build === 'rod' ? createFishingRodModel() : build === 'lockpick' ? makeLockpickMesh()
      : build === 'seeds' ? makeSeedsMesh() : build === 'stew' ? makeStewMesh()
        : build === 'lifePotion' || build === 'manaPotion' ? makePotionMesh(build === 'lifePotion' ? 'life' : 'mana') : buildItemMesh(build);
    if (build === 'bomb') { mesh.scale.multiplyScalar(0.8); mesh.position.y = 0.1; }
    // (the rod lies along the counter, tip toward the back of the shop)
    if (build === 'rod') { mesh.scale.setScalar(0.55); mesh.rotation.set(-0.08, Math.PI / 2, 0); mesh.position.y = 0.02; }
    // (the shop's things sized to its counters — a walk-in house's tables are small)
    if (scale !== 1) {
      const g = new THREE.Group();
      g.add(mesh);
      g.scale.setScalar(scale);
      return g;
    }
    return mesh;
  };

  // Item centres + a bigger invisible tap target round each small one (once the things are in)
  const finishItems = (stall) => {
    const { root } = stall;
    root.updateMatrixWorld(true);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    stall.items.forEach((entry, i) => {
      const box = new THREE.Box3().setFromObject(entry.object);
      const at = entry.object.getWorldPosition(new THREE.Vector3());
      const c = box.isEmpty() ? at.clone() : box.getCenter(new THREE.Vector3());
      entry.centerOffset = c.clone().sub(at);
      makeClickable(entry.object, { stall: stall.key, item: i });
      if (!entry.def.chest) {
        const size = box.isEmpty() ? 0.12 : box.getSize(new THREE.Vector3()).length() / 2;
        const hit = new THREE.Mesh(new THREE.SphereGeometry(THREE.MathUtils.clamp(size, 0.1, 0.16), 10, 8), hitMat);
        // (on the thing itself: a selling spot's things move about as what's on sale changes)
        hit.position.copy(entry.object.worldToLocal(c.clone()));
        entry.object.add(hit);
        makeClickable(hit, { stall: stall.key, item: i });
      }
    });
    if (focus === stall.key) refreshCard();
  };

  // def: { key, label } — in that shop's room (townRooms.js build)
  const build = (group, def) => {
    const root = rooms.build(group, def.key);
    const stall = { key: def.key, root, items: [], labels: [] };
    stalls[def.key] = stall;
    const layout = rooms.shopLayout();
    const sign = makeTextSprite(def.label, { height: layout.sign.height });
    sign.position.set(layout.sign.x, layout.sign.y, layout.sign.z);
    root.add(sign);
    stall.labels.push(sign);
    makeClickable(sign, { stall: def.key, item: -1 });

    const defs = STALL_ITEMS[def.key];
    const needs = [
      defs.some((d) => d.chest) ? loadTreasureChest() : null,
      defs.some((d) => d.build === 'bomb') ? getBombGLTF().catch(() => null) : null,
    ];
    Promise.all(needs).then(([chest, bombGltf]) => {
      const gear = layout.gear(defs.filter((d) => !d.chest).length);
      let g = 0;
      stall.items = defs.map((d) => {
        let object;
        let counter = null;
        if (d.chest) {
          object = chest;
          const at = layout.chest;
          if (at.size) {
            // (fitted to its corner: its footprint at most at.size across)
            const size = new THREE.Box3().setFromObject(object).getSize(_v);
            const most = Math.max(size.x, size.z);
            if (most > at.size) object.scale.multiplyScalar(at.size / most);
          }
          object.position.set(at.x, 0, at.z);
          object.rotation.y = at.yaw;
          root.add(object);
        } else {
          object = new THREE.Group();
          object.add(makeItemMesh(d.build, bombGltf, layout.itemScale));
          ({ counter } = gear[g]);
          placeOnCounter(object, { ...gear[g++], lift: (d.lift ?? 0) * layout.itemScale });
          root.add(object);
        }
        object.traverse((m) => { if (m.isMesh) m.castShadow = true; });
        return { def: d, counter, object, baseY: object.position.y, baseRotY: object.rotation.y, hopUntil: 0 };
      });
      finishItems(stall);
      if (def.key === 'shop') buildSpots(root, bombGltf);
      applyAllHidden(stall);
      const chestEntry = stall.items.find((e) => e.def.chest);
      if (chestEntry) {
        const label = makeTextSprite('Mystery Chest', { height: 0.22 });
        label.position.copy(chestEntry.object.position).add(_v.set(0, layout.chest.size ? 0.75 : 0.95, 0));
        root.add(label);
        stall.labels.push(label);
        makeClickable(label, { stall: def.key, item: stall.items.indexOf(chestEntry) });
        chestEntry.label = label;
        applyAllHidden(stall);
      }
    }).catch((e) => console.warn(`[Town] ${def.key} shop failed to load:`, e));
    return stall;
  };
  // def: { key, label } — a market stall out in the open, where setOutdoor put it (the ground's
  // height there: y)
  const buildOutdoor = (group, def) => {
    const at = outdoor[def.key];
    const root = new THREE.Group();
    root.position.set(at.x, at.y ?? 0, at.z);
    root.rotation.y = at.yaw;
    group.add(root);
    const stall = { key: def.key, root, items: [], labels: [], outdoor: true };
    stalls[def.key] = stall;
    const sign = makeTextSprite(def.label, { height: 0.34 });
    sign.position.set(0, 2.35, 0);
    root.add(sign);
    stall.labels.push(sign);
    makeClickable(sign, { stall: def.key, item: -1 });
    loadWizardStall().then(({ root: model, items }) => {
      root.add(model);
      makeClickable(model, { stall: def.key, item: -1 });
      // (what isn't sold here off the counter)
      for (const [id, object] of Object.entries(items)) if (!STALL_ITEMS[def.key].some((d) => d.id === id)) object.removeFromParent();
      stall.items = STALL_ITEMS[def.key].map((d) => {
        const object = items[d.id];
        return { def: d, object, baseY: object.position.y, baseRotY: object.rotation.y, hopUntil: 0 };
      });
      finishItems(stall);
    }).catch((e) => console.warn(`[Town] ${def.key} stall failed to load:`, e));
    return stall;
  };

  // def: { key, label } — a market stall outside the shop (townMarket.js), where setOutdoor put
  // it: every good has its place on the counter, shown while someone behind it sells it (setGoods)
  const buildMarket = (group, def) => {
    const at = outdoor[def.key];
    const root = new THREE.Group();
    root.position.set(at.x, at.y ?? 0, at.z);
    root.rotation.y = at.yaw;
    group.add(root);
    const stall = { key: def.key, root, items: [], labels: [], outdoor: true, market: true, label: def.label, sign: null, selling: [], signAt: new THREE.Vector3(0, 2.35, 0) };
    stalls[def.key] = stall;
    setLabel(def.key, def.label);
    loadMarketStall().then(({ root: model, counterY, counterZ }) => {
      root.add(model);
      makeClickable(model, { stall: def.key, item: -1 });
      stall.place = (object, offset) => object.position.set(offset, counterY, counterZ);
      stall.items = MARKET_WARES.map((id) => {
        const object = new THREE.Group();
        object.add(makeItemMesh(buildOf(id)));
        object.position.set(0, counterY, counterZ);
        object.rotation.y = 0;
        root.add(object);
        object.traverse((m) => { if (m.isMesh) m.castShadow = true; });
        return { def: { id }, object, baseY: object.position.y, baseRotY: object.rotation.y, hopUntil: 0, hidden: true };
      });
      finishItems(stall);
      applyGoods(stall);
    }).catch((e) => console.warn(`[Town] ${def.key} stall failed to load:`, e));
    return stall;
  };
  // The sign over a market stall (who's selling there)
  function setLabel(key, text) {
    const stall = stalls[key];
    if (!stall || (stall.sign && stall.labelText === text)) return;
    if (stall.sign) {
      stall.root.remove(stall.sign);
      stall.labels = stall.labels.filter((l) => l !== stall.sign);
      stall.sign.material.map?.dispose();
      stall.sign.material.dispose();
    }
    const off = stall.sign?.userData.off;
    stall.labelText = text;
    const sign = makeTextSprite(text, { height: stall.indoor ? 0.2 : 0.3 });
    sign.userData.off = !!off;
    sign.position.copy(stall.signAt);
    stall.root.add(sign);
    stall.labels.push(sign);
    makeClickable(sign, { stall: key, item: -1 });
    stall.sign = sign;
  }
  // What's on a market stall's counter (good ids — the rest hidden)
  const applyGoods = (stall) => {
    const shown = stall.items.filter((e) => stall.selling.includes(e.def.id));
    for (const e of stall.items) {
      e.hidden = !shown.includes(e);
      e.object.visible = !e.hidden;
    }
    // (what's on sale side by side, in the middle of the counter / the spot — a trade shop's round its tables)
    if (stall.placeAll) stall.placeAll(shown);
    else shown.forEach((e, i) => stall.place?.(e.object, (i - (shown.length - 1) / 2) * SPOT_ITEM_GAP));
    if (stall.sign) stall.sign.userData.off = !!stall.indoor && !shown.length && stall.labelText === 'Free spot';
    if (stall.trade && focus === stall.key && !shown.length) unfocus();
    if (focus === stall.key && current()?.hidden) select(-1);
  };
  // The shop's selling spots along its side counters (each its own stall key, in the shop's room)
  const buildSpots = (root, bombGltf) => {
    const layout = rooms.shopLayout();
    const gap = SPOT_ITEM_GAP * layout.itemScale;
    for (const sp of layout.sellSpots) {
      const c = layout.counters[sp.counter];
      const at = c.alongX ? { x: sp.along, z: sp.center.z } : { x: sp.center.x, z: sp.along };
      const stall = {
        key: sp.key, root, items: [], labels: [], market: true, indoor: true, spot: sp, sign: null, selling: [],
        signAt: new THREE.Vector3(at.x, c.top + (layout.itemScale < 1 ? 0.75 : 1.05), at.z),
        place: (object, offset) => placeOnCounter(object, { counter: sp.counter, along: sp.along + offset * (gap / SPOT_ITEM_GAP) * sp.dir }),
      };
      stalls[sp.key] = stall;
      stall.items = MARKET_WARES.map((id) => {
        const object = new THREE.Group();
        object.add(makeItemMesh(buildOf(id), bombGltf, layout.itemScale));
        placeOnCounter(object, { counter: sp.counter, along: sp.along });
        root.add(object);
        object.traverse((m) => { if (m.isMesh) m.castShadow = true; });
        return { def: { id, counter: sp.counter }, object, baseY: object.position.y, baseRotY: object.rotation.y, hopUntil: 0, hidden: true };
      });
      finishItems(stall);
      setLabel(sp.key, 'Free spot');
      applyGoods(stall);
    }
  };
  // def: { key, label } — a trade shop (townEconomy.js TRADE_SHOPS) in its walk-in house: one
  // selling spot, its keeper's (`<key>K` — townMarket.js), behind the longest run of tables, what
  // they sell spread round all the tables
  const buildTradeShop = (group, def) => {
    const root = rooms.build(group, def.key);
    const layout = rooms.shopLayout(def.key);
    if (!root || !layout) return null;
    const gap = SPOT_ITEM_GAP * layout.itemScale;
    const key = `${def.key}K`;
    const main = layout.counters[layout.tableIds[0]];
    const stall = {
      key, root, items: [], labels: [], market: true, indoor: true, trade: true, room: def.key, layout, sign: null, selling: [],
      signAt: new THREE.Vector3(layout.sign.x, layout.sign.y, layout.sign.z),
      // (shared out over the tables, his counter's first — each table's evenly along it)
      placeAll: (shown) => {
        const ids = layout.tableIds;
        const per = Math.max(1, Math.ceil(shown.length / ids.length));
        shown.forEach((e, i) => {
          const id = ids[Math.floor(i / per) % ids.length];
          const c = layout.counters[id];
          const onIt = shown.slice(Math.floor(i / per) * per, Math.floor(i / per) * per + per).length;
          const k = i % per;
          const mid = c.alongX ? (c.x0 + c.x1) / 2 : (c.z0 + c.z1) / 2;
          e.def.counter = id;
          placeOnCounter(e.object, { counter: id, along: mid + (k - (onIt - 1) / 2) * gap }, layout);
          e.baseY = e.object.position.y;
          e.baseRotY = e.object.rotation.y;
        });
      },
    };
    stalls[key] = stall;
    stall.items = MARKET_WARES.map((id) => {
      const object = new THREE.Group();
      object.add(makeItemMesh(buildOf(id), null, layout.itemScale));
      placeOnCounter(object, { counter: layout.tableIds[0], along: main.alongX ? (main.x0 + main.x1) / 2 : (main.z0 + main.z1) / 2 }, layout);
      root.add(object);
      object.traverse((m) => { if (m.isMesh) m.castShadow = true; });
      return { def: { id, counter: layout.tableIds[0] }, object, baseY: object.position.y, baseRotY: object.rotation.y, hopUntil: 0, hidden: true };
    });
    finishItems(stall);
    setLabel(key, def.label);
    applyGoods(stall);
    return stall;
  };
  // The shop's own things (the weaponsmith's gear, the chest): hidden while he's out
  const applyAllHidden = (stall) => {
    for (const e of stall.items) {
      e.hidden = !!stall.allHidden;
      e.object.visible = !e.hidden;
      if (e.label) e.label.userData.off = e.hidden;
    }
    if (focus === stall.key && stall.allHidden) unfocus();
  };
  const setAllHidden = (key, hidden) => {
    const stall = stalls[key];
    if (!stall || !!stall.allHidden === hidden) return;
    stall.allHidden = hidden;
    applyAllHidden(stall);
  };
  const setGoods = (key, ids) => {
    const stall = stalls[key];
    if (!stall?.market) return;
    const list = ids ?? [];
    if (list.length === stall.selling.length && list.every((g, i) => g === stall.selling[i])) return;
    stall.selling = [...list];
    applyGoods(stall);
    if (focus === key && !list.length) unfocus();
  };

  // ── Selecting / buying ──
  const itemCenter = (entry, out) => entry.object.getWorldPosition(out).add(entry.centerOffset || _v2.set(0, 0, 0));
  const current = () => (focus ? stalls[focus]?.items[selected] ?? null : null);

  function select(i) {
    const items = focus ? stalls[focus].items : [];
    selected = i >= 0 && i < items.length && !items[i].hidden ? i : -1;
    failedUntil = 0;
    refreshCard();
  }
  function step(dir) {
    if (!focus) return;
    const items = stalls[focus].items;
    const n = items.length;
    if (!n || items.every((e) => e.hidden)) return;
    let i = selected < 0 ? (dir > 0 ? -1 : n) : selected;
    do { i = (i + dir + n) % n; } while (items[i].hidden);
    select(i);
  }
  function refreshCard() {
    const entry = current();
    if (!entry) { card.classList.add('hidden'); return; }
    const s = ctx.getState(focus, entry.def.id);
    cardName.textContent = s.name;
    cardDesc.textContent = s.desc || '';
    cardOwned.textContent = s.owned || '';
    cardOwned.classList.toggle('hidden', !s.owned);
    const coins = ctx.getCoins();
    let label = `${s.verb || 'Buy'} · ${s.price} 🪙`;
    let disabled = false;
    if (s.blocked) { label = s.blocked; disabled = true; }
    else if (coins < s.price) { label = `${s.price} 🪙 — need ${s.price - coins} more`; disabled = true; }
    else if (performance.now() < failedUntil) label = 'Couldn’t buy — try again';
    buyBtn.textContent = label;
    buyBtn.disabled = disabled;
    card.classList.remove('hidden');
  }
  function buySelected() {
    const entry = current();
    if (!entry) return false;
    const result = ctx.buy(focus, entry.def.id);
    if (result?.ok) {
      entry.hopUntil = performance.now() + 500;
      entry.object.userData.lid?.open();
      if (result.emoji) {
        const sprite = makeTextSprite(result.emoji, { height: 0.45, size: 96, bg: null, pad: 10 });
        // (a chest's prize rises out of it once the lid's open; anything else pops up over it)
        const chest = !!entry.def.chest;
        const start = itemCenter(entry, new THREE.Vector3()).add(_v.set(0, chest ? 0 : 0.3, 0));
        sprite.position.copy(start);
        sprite.visible = !chest;
        stalls[focus].root.parent?.add(sprite);
        prizeFx.push({ sprite, start, born: performance.now() + (chest ? CHEST_PRIZE_DELAY_MS : 0) });
      }
    } else {
      failedUntil = performance.now() + 1500;
    }
    refreshCard();
    return !!result?.ok;
  }
  // What the phone's interact / E would buy (null: nothing)
  const buyLabel = () => {
    const entry = current();
    if (!entry) return null;
    const s = ctx.getState(focus, entry.def.id);
    if (s.blocked || ctx.getCoins() < s.price) return null;
    return `${s.verb || 'Buy'} ${s.name} (${s.price})`;
  };

  // ── Focus (the shop camera) ──
  function focusStall(key, item = -1) {
    if (!stalls[key]) return;
    if (!overriding) {
      camPos.copy(camera.position);
      camQuat.copy(camera.quaternion);
      camFov = camera.fov;
      overriding = true;
    }
    focus = key;
    focusFrom = ctx.getPlayerPosition().clone();
    select(item);
    document.body.classList.add('town-shop-open');
  }
  function unfocus() {
    if (!focus) return;
    focus = null;
    selected = -1;
    card.classList.add('hidden');
    document.body.classList.remove('town-shop-open');
  }

  // Camera distance that fits a (halfW × halfH) box at the shop fov / current aspect
  const fitDistance = (halfW, halfH) => {
    const tanV = Math.tan(THREE.MathUtils.degToRad(SHOP_FOV) / 2);
    const tanH = tanV * (camera.aspect || 1);
    return Math.max(halfH / tanV, halfW / tanH) * 1.12;
  };
  const wantPos = new THREE.Vector3();
  const wantLook = new THREE.Vector3();
  const setView = (target, dir, halfW, halfH, minDist, maxDist) => {
    wantLook.copy(target);
    wantPos.copy(target).addScaledVector(_v.copy(dir).normalize(), THREE.MathUtils.clamp(fitDistance(halfW, halfH), minDist, maxDist));
  };
  const wantedView = () => {
    const s = stalls[focus];
    const compact = (camera.aspect || 1) < 1 || COARSE_POINTER;
    const entry = current();
    if (s.outdoor) {
      // (a stall: from its front)
      const yaw = s.root.rotation.y;
      if (entry) {
        const p = itemCenter(entry, new THREE.Vector3());
        p.y += 0.05;
        setView(p, _v2.set(Math.sin(yaw), 0.5, Math.cos(yaw)).clone(), compact ? 0.6 : 0.75, 0.45, compact ? 1.1 : 1.4, 2.4);
      } else {
        const target = _v2.copy(s.root.position).add(_v.set(Math.sin(yaw) * 0.25, 0.95, Math.cos(yaw) * 0.25)).clone();
        setView(target, _v.set(Math.sin(yaw), 0.55, Math.cos(yaw)).clone(), compact ? 1.0 : 1.4, compact ? 0.55 : 0.75, 1.8, 4.5);
      }
      return;
    }
    // (in the shop: room-local places / ways, turned with it — a walk-in house's is; a trade shop's its own)
    const layout = s.layout ?? rooms.shopLayout();
    const small = layout.itemScale < 1;
    const toWorldDir = (x, y, z) => _v.set(x, y, z).transformDirection(s.root.matrixWorld).clone();
    if (entry) {
      // (from the side of the counter the customers stand on — the chest from the middle of the room)
      const key = entry.counter ?? entry.def.counter;
      const c = key ? layout.counters[key] : null;
      const p = itemCenter(entry, new THREE.Vector3());
      p.y += 0.05;
      // (the chest: from in front of it — it faces into the room)
      const ch = layout.chest;
      const dir = c ? toWorldDir(c.facing[0], 0.45, c.facing[1]) : toWorldDir(Math.sin(ch.yaw), 0.6, Math.cos(ch.yaw));
      setView(p, dir, compact ? 0.62 : 0.8, 0.5, small ? 0.7 : (compact ? 1.2 : 1.5), small ? 1.6 : 2.6);
    } else if (s.spot && !s.trade) {
      // (a selling spot: its bit of the counter, from its customers' side)
      const c = layout.counters[s.spot.counter];
      const local = c.alongX ? { x: s.spot.along, z: s.spot.center.z } : { x: s.spot.center.x, z: s.spot.along };
      const target = s.root.localToWorld(_v2.set(local.x, c.top + 0.2, local.z)).clone();
      setView(target, toWorldDir(c.facing[0], 0.5, c.facing[1]), compact ? 0.7 : 0.9, 0.5, small ? 0.9 : 1.4, small ? 2 : 3);
    } else {
      // (his counter, from the middle of the room)
      const v = layout.view;
      const target = s.root.localToWorld(_v2.set(v.target.x, v.target.y, v.target.z)).clone();
      setView(target, toWorldDir(v.dir.x, v.dir.y, v.dir.z), v.halfW[compact ? 0 : 1], v.halfH[compact ? 0 : 1], v.min, v.max);
    }
    // (inside a walk-in house: the camera stays within its walls — the storefront's outside, as is)
    if (!s.spot?.outside) rooms.clampInside(s.room ?? 'shop', wantPos);
  };

  // After the player controls posed the camera this frame
  function updateCamera(dt) {
    if (!overriding) return;
    const k = 1 - Math.exp(-CAMERA_LERP * dt);
    if (focus) {
      wantedView();
      _m.lookAt(wantPos, wantLook, _UP);
      _q.setFromRotationMatrix(_m);
      camPos.lerp(wantPos, k);
      camQuat.slerp(_q, k);
      camFov += (SHOP_FOV - camFov) * k;
    } else {
      // Easing back to the controls' camera (it's where they put it this frame)
      camPos.lerp(camera.position, k * 1.6);
      camQuat.slerp(camera.quaternion, Math.min(1, k * 1.6));
      camFov += (camera.fov - camFov) * k * 1.6;
      if (camPos.distanceTo(camera.position) < RELEASE_DONE) {
        overriding = false;
        ctx.setPlayerHidden(false);
        return;
      }
    }
    camera.position.copy(camPos);
    camera.quaternion.copy(camQuat);
    camera.fov = camFov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // (the counter is framed from where the player stands: out of the way meanwhile)
    ctx.setPlayerHidden(true);
  }

  // Projects the buy card above its item
  function placeCard() {
    const entry = current();
    if (!entry || card.classList.contains('hidden')) return;
    const p = itemCenter(entry, _v).add(_v2.set(0, 0.2, 0)).project(camera);
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cw = card.offsetWidth || 260;
    const ch = card.offsetHeight || 140;
    const x = Math.min(w - cw / 2 - 12, Math.max(cw / 2 + 12, (p.x * 0.5 + 0.5) * w));
    const y = Math.min(h - 16, Math.max(ch + 70, (-p.y * 0.5 + 0.5) * h - 18));
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
  }

  const update = (dt, t) => {
    if (!active) return;
    const now = performance.now();
    if (focus) {
      const p = ctx.getPlayerPosition();
      if (!ctx.canShop(focus) || Math.hypot(p.x - focusFrom.x, p.z - focusFrom.z) > LEAVE_DIST) unfocus();
    }
    for (const s of Object.values(stalls)) {
      // (labels would fill the close-up)
      for (const label of s.labels) label.visible = focus !== s.key && !label.userData.off;
      s.items.forEach((entry, i) => {
        const o = entry.object;
        const sel = focus === s.key && i === selected;
        if (entry.def.chest) {
          // The lid opens when bought (and shuts again a little later)
          o.userData.lid?.update(dt);
          return;
        }
        const hop = entry.hopUntil > now ? Math.sin(((entry.hopUntil - now) / 500) * Math.PI) * 0.08 : 0;
        const hang = entry.def.hang ? Math.sin(t * 1.6 + i) * 0.03 : 0;
        o.position.y = entry.baseY + hang + hop + (sel ? 0.04 + Math.sin(t * 3) * 0.02 : 0);
        o.rotation.y = entry.baseRotY + (sel || entry.def.hang ? t * (sel ? 1.4 : 0.5) : 0);
      });
    }
    prizeFx = prizeFx.filter((p) => {
      const age = (now - p.born) / 1800;
      // (a chest's prize waits inside until the lid's open)
      p.sprite.visible = age >= 0;
      if (age < 0) return true;
      if (age >= 1) {
        p.sprite.parent?.remove(p.sprite);
        p.sprite.material.map?.dispose();
        p.sprite.material.dispose();
        return false;
      }
      p.sprite.position.copy(p.start).add(_v.set(0, age * 0.9, 0));
      p.sprite.material.opacity = age < 0.7 ? 1 : 1 - (age - 0.7) / 0.3;
      const sc = 0.45 + age * 0.25;
      p.sprite.scale.set(sc, sc, 1);
      return true;
    });
    rooms.clampCamera();
    updateCamera(dt);
    if (focus && current()) {
      // Coins / stock can change meanwhile: keep the button honest
      if (now - cardAt > 400) { cardAt = now; refreshCard(); }
      placeCard();
    }
  };

  // ── Input (tap / click / swipe on the 3D view) ──
  const pick = (clientX, clientY) => {
    const rect = domElement.getBoundingClientRect();
    _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    _ray.setFromCamera(_ndc, camera);
    let best = null;
    let bestD = Infinity;
    let any = null;
    for (const h of _ray.intersectObjects(clickables, true)) {
      if (h.distance > 12) break;
      const tg = h.object.userData.townStall;
      if (!tg || (h.object.isSprite && !h.object.visible)) continue;
      any ??= tg;
      const entry = stalls[tg.stall]?.items[tg.item];
      if (!entry || entry.hidden) continue;
      // (overlapping tap targets: the item whose centre is nearest the tap wins)
      const d = _ray.ray.distanceSqToPoint(itemCenter(entry, _v));
      if (d < bestD) { bestD = d; best = tg; }
    }
    return best ?? any;
  };
  let down = null;
  const onPointerDown = (e) => {
    if (!active) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
  };
  const onPointerUp = (e) => {
    if (!active || !down) return;
    const dx = e.clientX - down.x;
    const dy = e.clientY - down.y;
    const dt = performance.now() - down.t;
    down = null;
    if (focus && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 700) {
      step(dx < 0 ? 1 : -1);
      return;
    }
    if (Math.hypot(dx, dy) > 12) return;
    const tg = pick(e.clientX, e.clientY);
    if (focus) {
      // At a counter: its things are tapped, anywhere else goes back
      if (tg && tg.stall === focus && tg.item >= 0) select(tg.item);
      else unfocus();
      return;
    }
    if (tg && ctx.canTap?.(tg.stall)) focusStall(tg.stall, tg.item);
  };
  const onKeyDown = (e) => {
    if (!active || !focus || e.target?.closest?.('input, textarea')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      step(e.key === 'ArrowLeft' ? -1 : 1);
      e.preventDefault();
    }
  };

  const setActive = (on) => {
    if (on === active) return;
    active = on;
    if (on) {
      domElement.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('keydown', onKeyDown);
    } else {
      domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      unfocus();
      if (overriding) { overriding = false; ctx.setPlayerHidden(false); }
      down = null;
    }
  };

  return {
    build,
    buildOutdoor,
    buildMarket,
    buildTradeShop,
    setGoods,
    setLabel,
    setAllHidden,
    setOutdoor,
    obstacleBoxes,
    setActive,
    update,
    focus: focusStall,
    unfocus,
    focused: () => focus,
    step,
    buySelected,
    buyLabel,
    refresh: () => { if (focus) refreshCard(); },
    get: (key) => stalls[key] ?? null,
    // While a counter is framed: where the shop camera is and what it looks at (else null)
    view: () => (focus && overriding ? { camera: camPos, stall: wantLook } : null),
    spot, atCounter, browseSpot,
  };
}
