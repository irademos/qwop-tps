// Town: the restaurant (the map's restaurant.glb — a walk-in house, src/environment/walkInHouses.js;
// its room 'restaurant' — townRooms.js addPlaced(…, 'restaurant'), townLayout.js). It's always open
// (no door — townHomes.js doorAccess); a fire and pot in its corner cook like
// the campfire's (townCooking.js). From DINNER_FROM_H to DINNER_TO_H it's the **dinner rush**:
// at the big tables by the back wall — the middle and the right one, one long counter — the player
// starts serving: one of each cooked food in their bag (MENU_IDS) is laid out, spread over the two
// (planRestaurant's `back`: both together, `back.tables`: each). The far-left big
// table is the chopping table (planRestaurant's `chop` — townChopping.js: raw fish → chopped fish). Townsfolk come in (hungry ones first), sit at the
// tables (the benches — `seats`, the Sitting clip) and want one of the foods the player has (each
// order kept back from what's left — `reserved`), shown over their heads — or, made to order, one
// the player has the ingredients for but hasn't cooked yet (`cook`: dearer — COOK_PRICE_MULT, and
// more patient; cooked at the fire / chopped at the chopping table meanwhile, it turns up on the
// back tables). Each dish there has its name over it (a button — `labels` — that reaches down over
// the plate too): name or plate clicked / tapped, it's in the player's hands (a controller / the phone: Pick food, then the stick / d-pad
// moves between them and A takes one — the uiNav menu `dishPickRoot`) (it stays in the bag till
// it's served — nothing's lost if the town's left meanwhile; the last one's gone from the table);
// carried to the table of someone who wants it, it's set down in front of them and paid for
// (its price, a tip for a quick one). They eat, then go. Waiting too long, they leave. While the
// clock runs at its usual pace; the last DINNER_COUNTDOWN_S before the rush, the top bar counts
// down to it (`dinnerTopText` — townMode.js applyTime). A raid can blow it up (townRebuild.js —
// rebuilt with wood): while it's rubble, no dinner rush (`restaurantRuined`), its fire and pot gone.
// Inside, the camera turns to the table the player's nearest (`restaurantFocus` — bootstrapGameApp.js
// _frameTownCamera), like the Showdown village's stations — and while serving, to what's next: a
// dish in hand, the diner who wants it; empty hands, the counter while a dish someone wants is on
// it. What's next glows too (`updateGlows`): the dishes asked for on the counter, or whoever wants
// the one in hand (their place at the table, them, and their order bigger — the others' faded).

import * as THREE from 'three';
import { FOOD_IDS, GOODS } from './townEconomy.js';
import { dist2, el, rand, realSecsBetween } from './townConfig.js';
import { firstName } from './townPeople.js';
import { RECIPES } from './townCooking.js';
import { createFishGoodMesh } from './fishGoods.js';
import { buildItemMesh, makeTextSprite } from '../village/villageMode.js';
import { glbCharacterConfig } from '../models/glbCharacterModel.js';

export const DINNER_FROM_H = 17;      // the dinner rush: 5 pm…
export const DINNER_TO_H = 20;        // …to 8 pm (no new diners after; those in finish)
const DINNER_COUNTDOWN_S = 60;        // s (real) before the rush the top bar counts down
const DINER_EVERY_S = [3, 7];         // s between townsfolk sent in to dinner
const DINERS_FIRST = 2;               // sent in at once when the service starts
const MAX_DINERS = 8;                 // at the tables at once (walking in included)
const PATIENCE_S = 100;               // s a diner waits at the table for their food
const PATIENCE_COOK_S = 170;          // …made to order (the player has to cook it first)
const COOK_PRICE_MULT = 1.5;          // × the price for a dish made to order
const COOK_ORDER_SHARE = 0.35;        // chance a diner orders one to cook when ready ones are there too
const COOK_TIP_EXTRA_S = 30;          // s more for a tip on a dish made to order
const WALK_IN_GIVE_UP_S = 90;         // s on the way in before they give up (stuck)
const EAT_S = 35;                     // s eating before they go
const TIP_FAST_S = 25;                // served within this: a tip of TIP_FAST…
const TIP_FAST = 3;
const TIP_OK_S = 50;                  // …within this: TIP_OK
const TIP_OK = 1;
const BACK_REACH = 1.4;               // m off the back table's edge: its buttons
const LABEL_REACH = 2.6;              // m off it: the dishes' names show (clickable)
const LABEL_LIFT = 0.2;               // m over a dish: its name (the back row's higher)
const LABEL_ROW_LIFT = 0.14;
const FOCUS_NEAR = 1.0;               // m off a table: the camera turned right round to it…
const FOCUS_FAR = 2.4;                // …from this far off (eased in between)
const FOCUS_SWITCH = 0.35;            // m closer another table must be to take over
const FOCUS_END_IN = 0.8;             // m in from the counter's ends the camera's turned to at most
const ROW_MAX = 5;                    // dishes in a row on one table (more: a second row behind)
const WORK_NEAR = 1.6;                // m from the chopping table / the fire: the camera's left to them (cooking to order)
const GLOW_COLOR = 0xfff0a8;
const GLOW_DISH_R = 0.36;             // m: the glow under a dish that's asked for…
const GLOW_PLACE_R = 0.42;            // …where the one in hand goes…
const GLOW_BODY = 1.7;                // …and round the diner who wants it (m across)
const GLOW_PULSE = 4.5;               // rad/s
const ORDER_BIG = [1.35, 3.6];         // × the order over their head meanwhile, by how far off the player is…
const ORDER_BIG_PER_M = 0.65;
const ORDER_FADE = 0.35;              // …and how much is left of the others'
const LABEL_GAP = 4;                  // px between two names (one that'd overlap is put a line higher)
const PLATE_R = 0.2;                  // m: a plate's clickable half width…
const PLATE_HIT_MIN = 22;             // …at least this many px
const SERVE_REACH = 1.45;             // m from a diner (or the spot their food goes): served
const SEAT_SPREAD = 0.25;             // m either side of a bench's middle: its two seats
const SEAT_DROP = 0.16;               // m the sitting body sinks from the bench top (the clip's hips)
const SEAT_BACK = 0.04;               // m back from the bench's middle, away from the table
const DISH_IN = 0.26;                 // m in from the table's edge: where a served dish goes
const DISH_SCALE = 1.5;               // × the plates' (and food's) own size
const HELD_AHEAD = 0.34;              // m in front of the player the carried plate is held…
const HELD_UP = 0.52;                 // …and up off their feet
const HAND_SPREAD = 0.11;             // m either side of the plate's middle: the hands under it
const HAND_UNDER = 0.035;             // m under the plate's bottom
const LABEL_Y = 1.05;                 // m over the bench top: a diner's order
const FIRE_IN = 0.95;                 // m in from the walls: the fire in the corner
const FIRE_KEEP = 0.55;               // m round the fire walked round
const BIG_TABLE = 0.5;                // × the biggest table's area: a big (back) table, not an eating one
// What's served: the made dishes (cooked at a fire, chopped at the chopping table) — not raw goods
export const MENU_IDS = FOOD_IDS.filter((g) => GOODS[g].cooked);
// What a food looks like on a plate (villageMode.js buildItemMesh; 'stew': a bowl, 'sushi': slices)
// (the catch's dishes — grilled koi, boiled crab, grilled squid…: its own model, browned —
// fishGoods.js)
const DISH_BUILD = { stew: 'stew', roastChicken: 'chicken', friedEgg: 'egg', choppedFish: 'sushi' };
const menuName = (g) => GOODS[g].label;
const menuText = (g) => `${GOODS[g].emoji} ${menuName(g)}`;
// What a dish is made from (made to order: what it takes from the bag) — the fire's recipes, the
// chopping table's chopped fish; the golden elixir's never made to order
const RECIPE_OF = Object.fromEntries(RECIPES.filter((r) => MENU_IDS.includes(r.id) && !GOODS[r.id].elixir).map((r) => [r.id, r.from]));
if (MENU_IDS.includes('choppedFish')) RECIPE_OF.choppedFish = { fish: 1 };
const dishPrice = (g, cook) => (cook ? Math.ceil(GOODS[g].price * COOK_PRICE_MULT) : GOODS[g].price);

const _q = new THREE.Quaternion();
const _UP = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3();

// A plate with the food on it (or a bowl of stew)
function makeDish(g) {
  const dish = buildDish(g);
  dish.scale.setScalar(DISH_SCALE);
  return dish;
}
function buildDish(g) {
  const group = new THREE.Group();
  const kind = DISH_BUILD[g] ?? 'fish';
  if (kind === 'sushi') {
    // (chopped fish: a row of pink slices on a plate)
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.016, 18), new THREE.MeshStandardMaterial({ color: 0xf1ece2, roughness: 0.5, metalness: 0 }));
    plate.position.y = 0.008;
    group.add(plate);
    const flesh = new THREE.MeshStandardMaterial({ color: 0xf08a6c, roughness: 0.55, metalness: 0 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.4, metalness: 0.1 });
    for (let i = 0; i < 4; i++) {
      const slice = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.022, 0.09), flesh);
      slice.position.set(-0.06 + i * 0.04, 0.027, 0);
      slice.rotation.z = -0.25;
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.006, 0.09), skin);
      back.position.y = 0.013;
      slice.add(back);
      group.add(slice);
    }
    return group;
  }
  if (kind === 'stew') {
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.05, 0.055, 14), new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: 0.9, metalness: 0 }));
    bowl.position.y = 0.0275;
    const stew = new THREE.Mesh(new THREE.CircleGeometry(0.066, 14), new THREE.MeshStandardMaterial({ color: 0xb5622a, roughness: 0.7, metalness: 0 }));
    stew.rotation.x = -Math.PI / 2;
    stew.position.y = 0.05;
    group.add(bowl, stew);
    return group;
  }
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.016, 18), new THREE.MeshStandardMaterial({ color: 0xf1ece2, roughness: 0.5, metalness: 0 }));
  plate.position.y = 0.008;
  if (!DISH_BUILD[g] && GOODS[g]?.model) {
    const fish = createFishGoodMesh(g, 0.2);
    fish.position.y = 0.016;
    fish.rotation.y = 0.35;
    group.add(plate, fish);
    return group;
  }
  const food = buildItemMesh(kind);
  food.scale.multiplyScalar(0.85);
  food.position.y = 0.016;
  // (cooked: browner — the raw goods' look, darkened)
  if (GOODS[g]?.cooked) {
    food.traverse((o) => {
      if (!o.isMesh || !o.material?.color) return;
      o.material = o.material.clone();
      o.material.color.multiplyScalar(0.72).lerp(new THREE.Color(0x8a4a1c), 0.25);
    });
  }
  group.add(plate, food);
  return group;
}
let _glowTex = null;
function glowTexture() {
  if (_glowTex) return _glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.75)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  _glowTex = new THREE.CanvasTexture(c);
  return _glowTex;
}
function disposeObject(o) {
  o.parent?.remove(o);
  o.traverse((m) => {
    if (!m.isMesh && !m.isSprite) return;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const x of mats) { x?.map?.dispose?.(); x?.dispose?.(); }
  });
}

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownRestaurant(T, ctx) {
  const S = {
    serving: false,
    carrying: null,      // the food in the player's hands (still in the bag till served)
    diners: [],          // { n, seat, want, phase: 'go' | 'wait' | 'eat', at, label, dish }
    reserved: {},        // food → orders not served yet
    nextAt: 0,
    served: 0,
    earned: 0,
    tableSig: '',
    tableDishes: [],     // the back tables' dishes ({ dish, g, row })
    picking: false,      // Pick food (a controller / the phone): the dishes' names are a menu
    focus: null,         // the table the camera's turned to…
    target: null,        // …or, a dish in hand, the diner who wants it
    held: null,          // the dish in the player's hands
    wrongNoteAt: -1e9,
    welcomeAt: -1e9,
  };
  T.restaurant = S;
  const R = () => T.layout?.places.restaurant ?? null;
  const hour = () => T.hour();
  const inHours = () => hour() >= DINNER_FROM_H && hour() < DINNER_TO_H;
  const inside = () => T.inRoom === 'restaurant';
  // (blown up on a raid night — townRebuild.js: no dinner till it's built back)
  const ruined = () => !!T.isRuined?.('restaurant');
  const have = (g) => T.goods[g] || 0;
  const available = (g) => have(g) - (S.reserved[g] || 0);
  const foods = () => MENU_IDS.filter((g) => have(g) > 0);
  // Made to order: what the orders not covered by the cooked ones in the bag still take, with one
  // more of `plus` — all of it there in the bag's ingredients?
  const canCookOrder = (plus) => {
    if (!RECIPE_OF[plus]) return false;
    const need = {};
    for (const g in RECIPE_OF) {
      const short = Math.max(0, (S.reserved[g] || 0) + (g === plus ? 1 : 0) - have(g));
      if (!short) continue;
      for (const [i, n] of Object.entries(RECIPE_OF[g])) need[i] = (need[i] || 0) + short * n;
    }
    return Object.entries(need).every(([i, n]) => have(i) >= n);
  };
  const cookables = () => MENU_IDS.filter((g) => available(g) <= 0 && canCookOrder(g));
  // (on the back table: one of each dish the bag holds, but the one in hand if it's the last)
  const onTable = () => MENU_IDS.filter((g) => have(g) - (S.carrying === g ? 1 : 0) > 0);

  // ── The plan (townLayout.js buildLayout): from the house's furniture — the big tables at the back
  // (far bigger than the eating tables; left to right from the door: the chopping table, then the
  // serving tables — `back`), the benches' seats facing their tables, the fire's corner ──
  const planRestaurant = (house) => {
    const tables = house.markers.filter((m) => m.kind === 'table' && m.own.inside).map((m) => m.own);
    const benches = house.markers.filter((m) => m.kind === 'bench' && m.own.inside).map((m) => m.own);
    if (!tables.length) return null;
    const area = (b) => (b.x1 - b.x0) * (b.z1 - b.z0);
    const maxArea = Math.max(...tables.map(area));
    // (local −x: the left, seen from the doorway — the door's in the +z wall)
    const big = tables.filter((t) => area(t) > maxArea * BIG_TABLE).sort((a, b) => a.cx - b.cx);
    const chop = big.length > 1 ? big[0] : null;
    // (the rest, side by side: one long serving counter)
    const serve = big.length > 1 ? big.slice(1) : big;
    const box = {
      x0: Math.min(...serve.map((t) => t.x0)), x1: Math.max(...serve.map((t) => t.x1)),
      z0: Math.min(...serve.map((t) => t.z0)), z1: Math.max(...serve.map((t) => t.z1)),
    };
    const back = { ...serve[0], ...box, cx: (box.x0 + box.x1) / 2, cz: (box.z0 + box.z1) / 2 };
    const small = tables.filter((t) => !big.includes(t));
    const world = (l, y = 0) => ({ ...house.toWorld(l.x, l.z), y: house.origin.y + y });
    const yawOf = (l, f) => {
      const a = house.toWorld(l.x, l.z);
      const b = house.toWorld(l.x + f.x, l.z + f.z);
      return Math.atan2(b.x - a.x, b.z - a.z);
    };
    const seats = [];
    for (const b of benches) {
      let t = null;
      let td = Infinity;
      for (const c of small) {
        const d = dist2(b.cx, b.cz, c.cx, c.cz);
        if (d < td) { td = d; t = c; }
      }
      if (!t || td > 2.2) continue;
      const f = b.alongX ? { x: 0, z: Math.sign(t.cz - b.cz) || 1 } : { x: Math.sign(t.cx - b.cx) || 1, z: 0 };
      const halfDepth = b.alongX ? (b.z1 - b.z0) / 2 : (b.x1 - b.x0) / 2;
      for (const k of [-1, 1]) {
        const along = b.alongX ? { x: b.cx + k * SEAT_SPREAD, z: b.cz } : { x: b.cx, z: b.cz + k * SEAT_SPREAD };
        const seatL = { x: along.x - f.x * SEAT_BACK, z: along.z - f.z * SEAT_BACK };
        const approachL = { x: along.x - f.x * (halfDepth + 0.35), z: along.z - f.z * (halfDepth + 0.35) };
        // (the dish: on the table in front of them, in from its edge)
        const dishL = f.z
          ? { x: THREE.MathUtils.clamp(along.x, t.x0 + 0.14, t.x1 - 0.14), z: (f.z > 0 ? t.z0 : t.z1) + f.z * DISH_IN }
          : { x: (f.x > 0 ? t.x0 : t.x1) + f.x * DISH_IN, z: THREE.MathUtils.clamp(along.z, t.z0 + 0.14, t.z1 - 0.14) };
        seats.push({
          seat: world(seatL, b.top), approach: world(approachL), dish: world(dishL, t.top),
          yaw: yawOf(seatL, f), taken: null,
        });
      }
    }
    // (the fire: the back corner with the most room round it)
    const corners = [-1, 1].map((s) => ({ x: s * (house.halfW - FIRE_IN), z: -(house.halfD - FIRE_IN) }));
    const clearance = (p) => Math.min(...[...tables, ...benches].map((b) => Math.hypot(
      Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.z0 - p.z, 0, p.z - b.z1))));
    const fireL = corners.reduce((a, b) => (clearance(b) > clearance(a) ? b : a));
    // (the back table's side to the room, and its long way — the dishes laid along it)
    const sideOf = (t) => (t.alongX ? { x: 0, z: Math.sign(-t.cz) || 1 } : { x: Math.sign(-t.cx) || 1, z: 0 });
    const roomSide = sideOf(back);
    // (every table, for the camera to turn to — restaurantFocus; the serving ones as one)
    const allTables = tables.filter((t) => !serve.includes(t)).map((t, i) => ({ ...t, key: `t${i}`, world: world({ x: t.cx, z: t.cz }, t.top) }));
    allTables.push({ ...back, key: 'serve', counter: true, world: world({ x: back.cx, z: back.cz }, back.top) });
    return {
      key: 'restaurant', house, seats, tables: allTables,
      back: { ...back, tables: serve, world: world({ x: back.cx, z: back.cz }, back.top), roomSide },
      chop: chop && { ...chop, world: world({ x: chop.cx, z: chop.cz }, chop.top), roomSide: sideOf(chop) },
      fire: world(fireL),
      fireBlock: { x0: fireL.x - FIRE_KEEP, x1: fireL.x + FIRE_KEEP, z0: fireL.z - FIRE_KEEP, z1: fireL.z + FIRE_KEEP, top: 0.4 },
    };
  };
  // How far the player is off the back tables' edge (m)
  const backDist = () => {
    const P = R();
    if (!P || !inside()) return Infinity;
    const p = T.playerPos();
    const l = P.house.toLocal(p.x, p.z);
    const b = P.back;
    return Math.hypot(Math.max(b.x0 - l.x, 0, l.x - b.x1), Math.max(b.z0 - l.z, 0, l.z - b.z1));
  };

  // ── The back tables' spread (rebuilt as what's on it changes) ──
  const syncTable = () => {
    const P = R();
    const list = S.serving ? onTable() : [];
    const sig = list.join(',');
    if (!P || sig === S.tableSig) return;
    S.tableSig = sig;
    for (const d of S.tableDishes) disposeObject(d.dish);
    S.tableDishes = [];
    const { tables, roomSide } = P.back;
    // (shared out evenly, table by table)
    const share = Math.ceil(list.length / tables.length);
    list.forEach((g, i) => {
      const b = tables[Math.floor(i / share)];
      const j = i % share;
      const here = Math.min(share, list.length - (i - j));   // (on this table)
      const len = b.alongX ? b.x1 - b.x0 : b.z1 - b.z0;
      // (two rows when it's a lot for one table: the room's side first)
      const twoRows = here > ROW_MAX;
      const perRow = twoRows ? Math.ceil(here / 2) : here;
      const row = Math.floor(j / perRow);
      const n = row ? here - perRow : perRow;
      const along = -len / 2 + (len * ((j % perRow) + 0.5)) / n;
      // (m toward the room's side of the table: the front row nearer the player)
      const across = twoRows ? (row ? -0.2 : 0.3) : 0.2;
      const lx = b.cx + (b.alongX ? along : roomSide.x * across);
      const lz = b.cz + (b.alongX ? roomSide.z * across : along);
      const w = P.house.toWorld(lx, lz);
      const dish = makeDish(g);
      dish.position.set(w.x, P.house.origin.y + b.top, w.z);
      dish.rotation.y = P.house.yaw + i * 0.7;
      T.root.add(dish);
      S.tableDishes.push({ dish, g, row });
    });
    buildLabels();
  };

  // ── The dishes' names over them (buttons: clicked / tapped, it's picked up; each reaches down
  // over its plate — the ::after in styles.css, sized here by --hit-w / --hit-h) ──
  const labels = el('div', 'town-dish-labels hidden');
  labels.addEventListener('pointerdown', (e) => e.stopPropagation());
  T.hud.append(labels);
  const buildLabels = () => {
    labels.replaceChildren(...S.tableDishes.map((d) => {
      const b = el('button', 'town-dish-label', menuText(d.g));
      b.type = 'button';
      b.addEventListener('click', () => take(d.g));
      d.btn = b;
      d.w = 0;   // (its size on screen: measured once it's shown)
      return b;
    }));
  };
  const _lp = new THREE.Vector3();
  const placeLabels = () => {
    const show = S.serving && !S.carrying && inside() && backDist() < LABEL_REACH && !ctx.isPlayerDead() && !T.jobTalk?.isOpen?.();
    if (!show) {
      if (!labels.classList.contains('hidden')) labels.classList.add('hidden');
      if (S.picking) closePick();
      return;
    }
    labels.classList.remove('hidden');
    labels.classList.toggle('is-picking', S.picking);
    const cam = ctx.camera;
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (let i = 0; i < S.tableDishes.length; i++) {
      const d = S.tableDishes[i];
      d.shown = false;
      if (!d.btn) continue;
      _lp.copy(d.dish.position);
      _lp.y += LABEL_LIFT + d.row * LABEL_ROW_LIFT;
      _lp.project(cam);
      const off = _lp.z > 1 || _lp.x < -1.1 || _lp.x > 1.1 || _lp.y < -1.1 || _lp.y > 1.1;
      d.btn.style.display = off ? 'none' : '';
      if (off) continue;
      if (!d.w) { d.w = d.btn.offsetWidth; d.h = d.btn.offsetHeight; }
      d.x = (_lp.x * 0.5 + 0.5) * w;
      // (as many lines up as it takes to clear the names already placed; the lower ones on top,
      // so a higher one's reach down to its plate never covers them)
      let top = (-_lp.y * 0.5 + 0.5) * h;
      let line = 0;
      for (let j = 0; j < i; j++) {
        const o = S.tableDishes[j];
        if (!o.shown || Math.abs(o.x - d.x) >= (o.w + d.w) / 2 + LABEL_GAP || Math.abs(o.y - top) >= d.h + LABEL_GAP) continue;
        top = o.y - d.h - LABEL_GAP;
        line += 1;
        j = -1;   // (from the first again, a line up)
      }
      d.y = top;
      d.shown = true;
      d.btn.style.zIndex = String(20 - line - d.row * 5);
      d.btn.style.left = `${d.x.toFixed(1)}px`;
      d.btn.style.top = `${top.toFixed(1)}px`;
      // (down to the plate's near edge on screen, and as wide as it)
      const dist = Math.max(0.5, cam.position.distanceTo(d.dish.position));
      const r = Math.max(PLATE_HIT_MIN, (PLATE_R * cam.projectionMatrix.elements[5] * h) / (2 * dist));
      _lp.copy(d.dish.position).project(cam);
      d.btn.style.setProperty('--hit-w', `${(r * 2).toFixed(0)}px`);
      d.btn.style.setProperty('--hit-h', `${Math.max(0, (-_lp.y * 0.5 + 0.5) * h - top + r * 0.8).toFixed(0)}px`);
    }
  };
  // Pick food (a controller's A / the phone's interact): the names become a menu — the uiNav menu
  // in bootstrapGameApp.js (dishPickRoot): the stick / d-pad between them, A takes one, B closes it
  const openPick = () => {
    if (!S.serving || S.carrying || !onTable().length) return;
    S.picking = true;
    T.actsAt = 0;
  };
  const closePick = () => {
    if (!S.picking) return;
    S.picking = false;
    labels.classList.remove('is-picking');
    T.actsAt = 0;
  };
  const dishPickRoot = () => (S.picking && !labels.classList.contains('hidden') ? labels : null);

  // ── Carrying (the dish held out in front) ──
  const take = (g) => {
    if (!S.serving || S.carrying || !onTable().includes(g)) return;
    ctx.putWeaponsAway?.();   // (both hands under the plate)
    S.carrying = g;
    S.held = makeDish(g);
    T.root.add(S.held);
    closePick();
    ctx.playSfx?.('pickup');
    const wanted = S.diners.some((d) => d.phase === 'wait' && d.want === g);
    T.feedLine(wanted ? `${menuText(g)} — take it to the table that wants it.` : `${menuText(g)} in hand. Nobody's asked for it yet.`);
    T.actsAt = 0;
  };
  const putBack = ({ quiet = false } = {}) => {
    if (!S.carrying) return;
    if (!quiet) T.feedLine(`${menuText(S.carrying)} back on the table.`);
    S.carrying = null;
    if (S.held) disposeObject(S.held);
    S.held = null;
    releaseHands();
    T.actsAt = 0;
  };
  // (the plate out in front, both hands under it — playerModel.js userData.handPose, group-local)
  const handL = new THREE.Vector3();
  const handR = new THREE.Vector3();
  const handPose = { left: handL, right: handR };
  const releaseHands = () => {
    const pm = ctx.getPlayerModel?.();
    if (pm?.userData.handPose === handPose) pm.userData.handPose = null;
  };
  const updateHeld = () => {
    if (!S.held) { releaseHands(); return; }
    const pm = ctx.getPlayerModel?.();
    const p = T.playerPos();
    if (pm) {
      pm.getWorldQuaternion(_q);
      _fwd.set(0, 0, 1).applyQuaternion(_q).setY(0).normalize();
      S.held.position.set(p.x + _fwd.x * HELD_AHEAD, p.y + HELD_UP, p.z + _fwd.z * HELD_AHEAD);
      S.held.quaternion.copy(_q);
      // (the hands: either side of its middle, just under it — the game 'left' hand is on the
      // body's right, local −x)
      pm.updateMatrixWorld();
      for (const [v, side] of [[handL, -1], [handR, 1]]) {
        v.set(side * HAND_SPREAD, -HAND_UNDER, 0).applyQuaternion(_q).add(S.held.position);
        pm.worldToLocal(v);
      }
      pm.userData.handPose = handPose;
    } else S.held.position.set(p.x, p.y + HELD_UP, p.z);
  };

  // ── The service ──
  const startServing = () => {
    if (S.serving) return;
    if (!inHours()) { T.feedLine('The dinner rush is from 5 to 8 in the evening.'); return; }
    if (!foods().length && !cookables().length) { T.feedLine('Nothing to serve — cook something at the fire in the corner, or chop a fish at the table on the left (or bring the makings).'); return; }
    S.serving = true;
    S.served = 0;
    S.earned = 0;
    S.nextAt = T.simT;
    for (let i = 0; i < DINERS_FIRST; i++) sendDiner();
    S.nextAt = T.simT + rand(...DINER_EVERY_S);
    ctx.playSfx?.('book');
    T.feedLine(onTable().length
      ? `Dinner's on! ${onTable().map((g) => GOODS[g].emoji).join(' ')} on the table — bring each table what it asks for.`
      : 'Dinner\'s on! Nothing cooked yet — they\'ll order what you can make: cook it at the fire, then take it from the table (made to order pays more).');
    T.actsAt = 0;
  };
  const stopServing = ({ quiet = false } = {}) => {
    if (!S.serving) return;
    S.serving = false;
    putBack({ quiet: true });
    closePick();
    // (those still waiting give up; those eating finish)
    for (const d of [...S.diners]) if (d.phase !== 'eat') leave(d, { line: quiet ? null : 'Oh. Never mind, then.' });
    if (!quiet) {
      T.feedLine(S.served ? `Dinner's done: ${S.served} served, ${S.earned} coins.` : 'Dinner\'s done.');
      if (S.served) T.popup?.({ icon: '🍽️', title: 'Dinner rush', sub: `${S.served} served · +${S.earned} 🪙` });
    }
    syncTable();
    T.actsAt = 0;
  };

  // Who can come in to dinner: an ordinary townsperson, free now
  const BUSY = new Set(['sell', 'deliver', 'talk', 'chat', 'flee', 'respond', 'search', 'hide', 'jailed', 'lost', 'quest', 'follow', 'ally', 'holdup', 'mug', 'arrest', 'brawl', 'defend', 'wreck', 'siege', 'rebuild', 'seek', 'dine', 'raid', 'raidHome', 'prowl', 'burgle']);
  const canDine = (n) => n.alive && !n.dying && !n.fighter && !n.dining && !n.questing && !n.following && !n.ally && !n.captive
    && !n.lost && !(n.jailedUntil > T.simT) && !n.inside && !n.def.outlaw && !n.def.law && !n.def.hermit && !n.def.keeper
    && n.role !== 'merchant' && !BUSY.has(n.task?.type) && (T.mine(n) || T.netMode === 'client');
  const sendDiner = () => {
    const P = R();
    if (!P || S.diners.length >= MAX_DINERS) return false;
    const ready = MENU_IDS.filter((g) => available(g) > 0);
    const toCook = cookables();
    if (!ready.length && !toCook.length) return false;
    const free = P.seats.filter((s) => !s.taken);
    if (!free.length) return false;
    const door = T.layout.places.rooms.restaurant.door;
    let best = null;
    let bs = -Infinity;
    for (const n of T.npcs) {
      if (!canDine(n)) continue;
      const s = n.needs.hunger * 2 + Math.random() * 0.6 - Math.sqrt(dist2(n.x, n.z, door.x, door.z)) / 60;
      if (s > bs) { bs = s; best = n; }
    }
    if (!best || !T.take(best)) return false;
    // (a seat: at a table with company first, else any)
    const busyTables = new Set(S.diners.map((d) => d.seat.dish));
    const seat = free.find((s) => [...busyTables].some((t) => dist2(t.x, t.z, s.dish.x, s.dish.z) < 1.6)) ?? free[Math.floor(Math.random() * free.length)];
    // (one ready in the bag, mostly; else one to make from the bag's ingredients — dearer)
    const cook = !ready.length || (toCook.length > 0 && Math.random() < COOK_ORDER_SHARE);
    const list = cook ? toCook : ready;
    const g = list[Math.floor(Math.random() * list.length)];
    seat.taken = best;
    S.reserved[g] = (S.reserved[g] || 0) + 1;
    const d = { n: best, seat, want: g, cook, phase: 'go', at: T.simT, label: null, dish: null };
    d.seatFn = () => d.pose;
    best.dining = d;
    best.inside = false;
    S.diners.push(d);
    seatDiner(best);
    return true;
  };
  // (their task — on starting, and again whenever decide() comes round while they're dining)
  const seatDiner = (n) => {
    const d = n.dining;
    if (!d) return;
    if (d.phase === 'go') T.setTask(n, { type: 'dine', to: d.seat.approach, dur: Infinity });
    else T.setTask(n, { type: 'dine', dur: Infinity });
  };
  const sitDown = (d) => {
    const { n, seat } = d;
    d.phase = 'wait';
    d.at = T.simT;
    n.x = seat.seat.x;
    n.z = seat.seat.z;
    n.yaw = seat.yaw;
    n.path = null;
    n.moving = false;
    d.pose = {
      pos: new THREE.Vector3(seat.seat.x, seat.seat.y - SEAT_DROP, seat.seat.z),
      quat: new THREE.Quaternion().setFromAxisAngle(_UP, seat.yaw),
      pose: glbCharacterConfig.sitClip,
    };
    n.seat = d.seatFn;
    d.label = makeTextSprite(d.cook ? `${menuText(d.want)} 🔥 ${dishPrice(d.want, true)}🪙` : menuText(d.want), { height: 0.2 });
    d.label.position.set(seat.seat.x, seat.seat.y + LABEL_Y, seat.seat.z);
    T.root.add(d.label);
    if (d.cook) T.say(n, `A fresh ${menuName(d.want).toLowerCase()}, please — I'll pay extra.`);
    else T.say(n, Math.random() < 0.5 ? `${menuName(d.want)}, please!` : `I'll have the ${menuName(d.want).toLowerCase()}.`);
  };
  // Off they go (served and fed, or tired of waiting): their seat's free, their order (if not
  // served) let go, the plate cleared
  const leave = (d, { line = null, keepTask = false } = {}) => {
    const i = S.diners.indexOf(d);
    if (i >= 0) S.diners.splice(i, 1);
    const { n } = d;
    if (d.phase !== 'eat') S.reserved[d.want] = Math.max(0, (S.reserved[d.want] || 0) - 1);
    d.seat.taken = null;
    if (d.label) disposeObject(d.label);
    if (d.dish) disposeObject(d.dish);
    d.label = null;
    d.dish = null;
    if (n.seat === d.seatFn) n.seat = null;
    if (n.dining === d) n.dining = null;
    if (line && n.alive) T.say(n, line);
    if (!keepTask && n.task?.type === 'dine') {
      // (up from the bench into the aisle, then on with their day)
      if (d.phase !== 'go') { n.x = d.seat.approach.x; n.z = d.seat.approach.z; }
      n.task = null;
      n.path = null;
    }
  };
  // A diner's frame (townReactions.js updateSpecialTask — the 'dine' task)
  const updateDiner = (n, t, dt) => {
    const d = n.dining;
    if (!d) { n.task = null; return true; }
    if (d.phase === 'go') {
      if (T.stepPath(n, dt, 1.2 * n.speedScale)) sitDown(d);
      else if (T.simT - d.at > WALK_IN_GIVE_UP_S) leave(d);
      return true;
    }
    n.moving = false;
    n.yaw = d.seat.yaw;
    if (d.phase === 'wait' && T.simT - d.at > (d.cook ? PATIENCE_COOK_S : PATIENCE_S)) {
      leave(d, { line: 'Too slow! I\'m off.' });
      T.feedLine(`${firstName(n.name)} gave up waiting for ${menuName(d.want).toLowerCase()}.`);
    } else if (d.phase === 'eat' && T.simT > d.until) {
      leave(d, { line: Math.random() < 0.5 ? 'Delicious. Thank you!' : 'Lovely. I\'ll be back!' });
    }
    return true;
  };
  // Carrying what a diner wants, near their table: down it goes, paid for
  const tryServe = () => {
    const g = S.carrying;
    if (!g) return;
    const p = T.playerPos();
    let best = null;
    let bd = Infinity;
    let wrong = null;
    for (const d of S.diners) {
      if (d.phase !== 'wait') continue;
      const r = Math.min(Math.sqrt(dist2(p.x, p.z, d.seat.seat.x, d.seat.seat.z)), Math.sqrt(dist2(p.x, p.z, d.seat.dish.x, d.seat.dish.z)));
      if (r > SERVE_REACH) continue;
      if (d.want !== g) { wrong = d; continue; }
      if (r < bd) { bd = r; best = d; }
    }
    if (!best) {
      if (wrong && T.simT - S.wrongNoteAt > 4) {
        S.wrongNoteAt = T.simT;
        T.feedLine(`${firstName(wrong.n.name)} wants ${menuText(wrong.want)}, not ${menuName(g).toLowerCase()}.`);
      }
      return;
    }
    // (eaten / sold since it was picked up: nothing to serve)
    if (have(g) < 1) { putBack({ quiet: true }); T.feedLine(`No ${menuName(g).toLowerCase()} left in your bag.`); return; }
    T.goods[g] -= 1;
    T.renderGoods();
    S.reserved[g] = Math.max(0, (S.reserved[g] || 0) - 1);
    if (S.held) disposeObject(S.held);
    S.held = null;
    releaseHands();
    S.carrying = null;
    const d = best;
    const waited = T.simT - d.at;
    const extra = d.cook ? COOK_TIP_EXTRA_S : 0;
    const tip = waited < TIP_FAST_S + extra ? TIP_FAST : waited < TIP_OK_S + extra ? TIP_OK : 0;
    const pay = dishPrice(g, d.cook) + tip;
    ctx.addCoins(pay);
    S.served += 1;
    S.earned += pay;
    d.phase = 'eat';
    d.until = T.simT + EAT_S;
    d.n.needs.hunger = 0;
    if (d.label) disposeObject(d.label);
    d.label = null;
    d.dish = makeDish(g);
    d.dish.position.set(d.seat.dish.x, d.seat.dish.y, d.seat.dish.z);
    d.dish.rotation.y = d.seat.yaw;
    T.root.add(d.dish);
    ctx.playSfx?.('coin');
    T.say(d.n, tip ? 'That was quick — keep the change!' : 'Thank you!');
    T.feedLine(`Served ${firstName(d.n.name)} ${menuText(g)}: +${pay} coins${tip ? ` (${tip} tip)` : ''}.`);
    T.actsAt = 0;
  };

  // ── What's next, glowing: discs lying on the tables and a halo round the diner (pooled) ──
  const discs = [];
  const halos = [];
  const glowMat = (M) => new M({
    map: glowTexture(), color: GLOW_COLOR, transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false,
    blending: THREE.AdditiveBlending,
  });
  const discGeo = new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2);
  const glowAt = (pool, i, x, y, z, size, opacity) => {
    const o = pool[i] ??= pool === discs ? new THREE.Mesh(discGeo, glowMat(THREE.MeshBasicMaterial)) : new THREE.Sprite(glowMat(THREE.SpriteMaterial));
    if (o.parent !== T.root) T.root.add(o);
    o.visible = true;
    o.position.set(x, y, z);
    o.scale.setScalar(size);
    o.material.opacity = opacity;
  };
  const wantsNow = (d, g) => d.phase === 'wait' && d.want === g;
  const isWanted = (g) => S.diners.some((d) => wantsNow(d, g));
  const updateGlows = () => {
    let nd = 0;
    let nh = 0;
    const pulse = 0.5 + 0.5 * Math.sin(T.simT * GLOW_PULSE);
    const on = S.serving && inside();
    const pp = T.playerPos();
    for (const d of S.tableDishes) {
      const wanted = on && !S.carrying && isWanted(d.g);
      if (d.wanted !== wanted) { d.wanted = wanted; d.btn?.classList.toggle('is-wanted', wanted); }
      if (!wanted) continue;
      const p = d.dish.position;
      glowAt(discs, nd++, p.x, p.y + 0.006, p.z, GLOW_DISH_R, 0.55 + 0.4 * pulse);
    }
    for (const d of S.diners) {
      const hit = on && !!S.carrying && wantsNow(d, S.carrying);
      if (d.label) {
        // (nobody wants the one in hand: all as they are)
        d.label.userData.size ??= d.label.scale.clone();
        d.label.scale.copy(d.label.userData.size).multiplyScalar(hit
          ? THREE.MathUtils.clamp(Math.sqrt(dist2(pp.x, pp.z, d.seat.seat.x, d.seat.seat.z)) * ORDER_BIG_PER_M, ...ORDER_BIG) : 1);
        // (bigger: up with it, clear of their head; over the others')
        d.label.position.y = d.seat.seat.y + LABEL_Y + (d.label.scale.y - d.label.userData.size.y) / 2;
        d.label.renderOrder = hit ? 2 : 1;
        d.label.material.opacity = on && S.carrying && !hit && isWanted(S.carrying) ? ORDER_FADE : 1;
      }
      if (!hit) continue;
      const { seat, dish } = d.seat;
      glowAt(discs, nd++, dish.x, dish.y + 0.006, dish.z, GLOW_PLACE_R, 0.55 + 0.4 * pulse);
      glowAt(halos, nh++, seat.x, seat.y + 0.35, seat.z, GLOW_BODY, 0.45 + 0.25 * pulse);
    }
    for (; nd < discs.length; nd++) discs[nd].visible = false;
    for (; nh < halos.length; nh++) halos[nh].visible = false;
  };

  // The restaurant's buttons (townActs.js computeActs — inside it)
  const restaurantActs = () => {
    if (!inside() || !R() || ruined()) return [];
    const out = [];
    const atBack = backDist() < BACK_REACH;
    if (S.carrying) {
      if (atBack) out.push({ key: 'dinner:back', label: `Put back ${menuName(S.carrying).toLowerCase()}`, onClick: () => putBack() });
      return out;
    }
    if (!atBack) return out;
    if (!S.serving) {
      if (!inHours()) out.push({ key: 'dinner:hours', label: 'Dinner: 5–8 pm', onClick: startServing });
      else out.push({ key: 'dinner:start', label: foods().length || cookables().length ? 'Start serving' : 'Nothing to serve', onClick: startServing });
      return out;
    }
    // (the dishes' own names take them; this is for a controller / the phone — or a tap)
    if (onTable().length && !S.picking) out.push({ key: 'dinner:pick', label: 'Pick food', onClick: openPick });
    out.push({ key: 'dinner:stop', label: 'Stop serving', onClick: () => stopServing() });
    return out;
  };
  const restaurantWelcome = () => {
    if (T.simT - S.welcomeAt < 30) return;
    S.welcomeAt = T.simT;
    if (S.serving) return;
    T.feedLine(inHours()
      ? 'The restaurant — it\'s the dinner rush! Start serving at the big tables at the back. No dishes? They\'ll order what you can cook (dearer).'
      : 'The restaurant. The dinner rush is from 5 to 8 — serve it from the big tables at the back. Chop fish at the table on the left.');
  };

  // ── Each frame (townMode.js update) ──
  const updateRestaurant = (dt) => {
    if (!R()) return;
    if (ruined() && (S.serving || S.diners.length)) restaurantRuined();
    // (diners taken off by something else — a fight, a job, the law, the host's word)
    for (const d of [...S.diners]) {
      const n = d.n;
      if (!n.alive || n.fighter || n.dining !== d || n.task?.type !== 'dine' || !T.mine(n)) leave(d, { keepTask: true });
    }
    if (S.serving) {
      if (!inside()) {
        // (walked out: what's in hand goes back on the table)
        if (S.carrying) putBack();
      }
      if (inHours() && T.simT >= S.nextAt) {
        S.nextAt = T.simT + rand(...DINER_EVERY_S);
        sendDiner();
      }
      // (the rush over and the last of them gone — or nothing left to serve or make and nobody waiting)
      const over = !inHours() || (!foods().length && !cookables().length && !S.carrying);
      if (over && !S.diners.some((d) => d.phase !== 'eat')) stopServing();
      tryServe();
    }
    syncTable();
    updateHeld();
    updateGlows();
    placeLabels();
  };

  // The table the camera turns to inside (bootstrapGameApp.js _frameTownCamera — like the Showdown
  // village's stations): the nearest one within FOCUS_FAR — the big ones by the back wall, the
  // eating tables — { at (its top's middle), key, w (0 → 1 as the player comes up to it) }, or null
  const _focusAt = new THREE.Vector3();
  const _focus = { at: _focusAt, key: '', w: 0, job: false };
  // The nearest diner who wants the dish in hand (kept to till they're served or gone), or null
  const wantedBy = () => {
    if (!S.serving || !S.carrying) { S.target = null; return null; }
    if (S.target && S.diners.includes(S.target) && wantsNow(S.target, S.carrying)) return S.target;
    const p = T.playerPos();
    let bd = Infinity;
    S.target = null;
    for (const d of S.diners) {
      if (!wantsNow(d, S.carrying)) continue;
      const q = dist2(p.x, p.z, d.seat.seat.x, d.seat.seat.z);
      if (q < bd) { bd = q; S.target = d; }
    }
    return S.target;
  };
  const offBox = (t, l) => Math.hypot(Math.max(t.x0 - l.x, 0, l.x - t.x1), Math.max(t.z0 - l.z, 0, l.z - t.z1));
  const restaurantFocus = () => {
    const P = R();
    if (!P?.tables || !inside() || ruined()) { S.focus = null; return null; }
    const p = T.playerPos();
    const l = P.house.toLocal(p.x, p.z);
    const off = (t) => offBox(t, l);
    // (serving, a dish in hand: whoever wants it, from anywhere in the room)
    const diner = wantedBy();
    if (diner) {
      S.focus = null;
      _focus.w = 1;
      _focus.job = true;
      _focus.key = `diner:${diner.n.id ?? diner.n.name}`;
      _focusAt.set(diner.seat.seat.x, diner.seat.seat.y, diner.seat.seat.z);
      return _focus;
    }
    let best = null;
    let bd = Infinity;
    for (const t of P.tables) {
      const d = off(t);
      if (d < bd) { bd = d; best = t; }
    }
    // (serving with empty hands: the counter from anywhere, while a dish on it is asked for —
    // but not at the chopping table or the fire, making one)
    const counter = S.serving && !S.carrying && !T.cooking && S.tableDishes.some((d) => isWanted(d.g))
      && !(P.chop && off(P.chop) < WORK_NEAR) && dist2(p.x, p.z, P.fire.x, P.fire.z) > WORK_NEAR * WORK_NEAR
      ? P.tables.find((t) => t.counter) : null;
    if (counter) { best = counter; bd = 0; S.focus = counter; }
    // (the one turned to keeps it unless another's clearly nearer)
    if (S.focus && S.focus !== best) {
      const keep = off(S.focus);
      if (keep < FOCUS_FAR && keep - bd < FOCUS_SWITCH) { best = S.focus; bd = keep; }
    }
    if (!best || bd > FOCUS_FAR) { S.focus = null; return null; }
    S.focus = best;
    const t = THREE.MathUtils.clamp((bd - FOCUS_NEAR) / (FOCUS_FAR - FOCUS_NEAR), 0, 1);
    _focus.w = 1 - t * t * (3 - 2 * t);
    _focus.key = best.key;
    _focus.job = !!counter;
    if (best.counter) {
      // (the long serving counter: square on to the part of it they're at, not round to its middle)
      const along = (v, a, b) => THREE.MathUtils.clamp(v, a + FOCUS_END_IN, b - FOCUS_END_IN);
      const w = best.alongX ? P.house.toWorld(along(l.x, best.x0, best.x1), best.cz) : P.house.toWorld(best.cx, along(l.z, best.z0, best.z1));
      _focusAt.set(w.x, best.world.y, w.z);
    } else _focusAt.set(best.world.x, best.world.y, best.world.z);
    return _focus;
  };
  // The restaurant came down (townRebuild.js onRuinChange): the rush is over, everyone at the
  // tables — eating or not — goes
  const restaurantRuined = () => {
    if (S.serving) {
      stopServing({ quiet: true });
      T.feedLine('The restaurant\'s gone — no dinner rush till it\'s rebuilt.');
    }
    const door = T.layout?.places.rooms.restaurant?.door;
    for (const d of [...S.diners]) {
      const { n } = d;
      leave(d, { keepTask: true });
      // (out by the rubble, not left on a bench that's no longer there)
      if (n.task?.type !== 'dine' || !T.mine(n)) continue;
      if (door && d.phase !== 'go') { n.x = door.x; n.z = door.z; n.inside = false; }
      n.task = null;
      n.path = null;
      T.decide(n);
    }
    syncTable();
    T.actsAt = 0;
  };
  const resetRestaurant = () => {
    for (const d of [...S.diners]) leave(d, { keepTask: true });
    S.serving = false;
    S.reserved = {};
    putBack({ quiet: true });
    closePick();
    labels.classList.add('hidden');
    S.focus = null;
    S.target = null;
    for (const o of [...discs, ...halos]) o.removeFromParent();
    for (const d of S.tableDishes) disposeObject(d.dish);
    S.tableDishes = [];
    S.tableSig = '';
  };
  // The top bar's dinner note (townMode.js applyTime): a countdown in the last
  // DINNER_COUNTDOWN_S before the rush (real seconds — the clock's realSecsBetween), then that
  // it's on; else null
  const dinnerTopText = () => {
    if (!R() || ruined()) return null;
    if (inHours()) return '🍽️ Dinner rush';
    const secs = hour() < DINNER_FROM_H ? Math.ceil(realSecsBetween(hour() * 60, DINNER_FROM_H * 60)) : 0;
    if (secs <= 0 || secs > DINNER_COUNTDOWN_S) return null;
    return `🍽️ Dinner in ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  };

  Object.assign(T, {
    closeDishPick: closePick, dinnerTopText, dishPickRoot, planRestaurant, resetRestaurant, restaurantActs, restaurantFocus,
    restaurantRuined, restaurantWelcome, seatDiner, updateDiner, updateRestaurant,
    restaurantDebug: () => ({ S, P: R(), startServing, stopServing, take, sendDiner, openPick, cookables, restaurantFocus }),
  });
}
