// Town: the layout, built once from the map — the walkability grid (townNav.js), the shop and the
// jail (two of the houses) and the homes (the rest; each house with a known door opens into a
// room — townRooms.js), the campfire, fields (planter boxes of crops; the player can buy them — townFarming.js), plots of land
// for sale by them + the hoses' taps (townFarming.js), work
// spots, the patrol loop, the market stalls outside the shop, the wizard's stall in the woods, the
// bandit camp — and its props.

import { makeCampfire, makeTextSprite } from '../village/villageMode.js';
import * as THREE from 'three';
import { createTownNav } from './townNav.js';
import { createDriveGrid } from './townDrive.js';
import { createVeg } from '../items/vegModels.js';
import { createPlanterBox, planterSoilY } from '../items/planterBox.js';
import { TRADE_SHOPS, tradeShopOf } from './townEconomy.js';
import { pickTowerSite } from './townTower.js';

const VEG_CROP_LENGTH = 0.24; // m, the longest side of a field crop's vegetable
import {
  BUILDING_RE, CABIN_RE, RESTAURANT_RE, CAMP_CHASE_DIST, CAMP_DIST, DRIVE_BOUNDS, DOOR_ENTER_DIST, EXTRA_HOUSES, HOUSE_DOORS, HOUSE_DOOR_MAX_OUT, HOUSE_DOOR_OUT, HOUSE_DOOR_STEP, MARKET_STALL_NUDGE, MARKET_STALL_SPOTS, NAV_BOUNDS, NAV_CELL, NAV_START, PLOT_COUNT, FIELD_BOX_LEN, FIELD_BOX_W, FIELD_BOX_H as FIELD_PLANTER_HEIGHT, FIELD_ROW_GAP, FIELD_SLOT_GAP, PLANTER_SLOTS, STUMP_RE, TOWN_BOUNDS, TREE_RE, WOODS_MIN_DIST, WOODS_R,
  TREE_TRUNK_RADIUS, WIZARD_CABIN_STALL, WIZARD_HUT_DIST, WIZARD_STALL_DIST, dist2,
} from './townConfig.js';

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownLayout(T, ctx) {
  // ── Layout (once) ──
  const buildLayout = () => {
    const nav = createTownNav({
      bounds: NAV_BOUNDS,
      cell: NAV_CELL,
      start: NAV_START,
      getGroundY: ctx.getGroundY,
      isOverWater: ctx.isOverWater,
      pathAt: ctx.pathAt,
    });
    const objects = ctx.getMapObjects(TOWN_BOUNDS);
    const isExtra = (o) => !!EXTRA_HOUSES[o.file?.split('/').pop()];
    const buildings = objects.filter((o) => BUILDING_RE.test(o.file) && !isExtra(o));
    // (the extra houses out of town — the player's to buy, nobody lives there: EXTRA_HOUSES)
    const extraHouses = ctx.getMapObjects(NAV_BOUNDS).filter(isExtra);
    const trees = objects.filter((o) => TREE_RE.test(o.file) && !STUMP_RE.test(o.file));
    // Trees aren't ground (the height raycast skips them): walk round their trunks (out of
    // town too — the way to the bandit camp)
    const woods = ctx.getMapObjects(NAV_BOUNDS).filter((t) => TREE_RE.test(t.file));
    for (const t of woods) nav.block(t.x, t.z, TREE_TRUNK_RADIUS);
    nav.refresh();
    // Middle of town: the houses' centroid (or the nav start)
    const C = buildings.length
      ? { x: buildings.reduce((s, b) => s + b.x, 0) / buildings.length, z: buildings.reduce((s, b) => s + b.z, 0) / buildings.length }
      : { ...NAV_START };
    const cellPos = (i) => ({ x: nav.cellX(i), z: nav.cellZ(i) });
    const dC = (i) => dist2(nav.cellX(i), nav.cellZ(i), C.x, C.z);
    const best = (cells, score) => {
      let bi = -1;
      let bs = -Infinity;
      for (const i of cells) {
        const s = score(i);
        if (s > bs) { bs = s; bi = i; }
      }
      return bi;
    };
    const nearRoad = (i, r) => {
      const x = nav.cellX(i);
      const z = nav.cellZ(i);
      for (let dz = -r; dz <= r; dz += NAV_CELL) {
        for (let dx = -r; dx <= r; dx += NAV_CELL) {
          const j = nav.indexAt(x + dx, z + dz);
          if (j >= 0 && nav.walkableIndex(j) && nav.kindAt(j) === 2) return true;
        }
      }
      return false;
    };

    // The market: the house nearest the middle whose model's front door is known (HOUSE_DOORS) —
    // the market stalls by its door — the jail the nearest other house of the same model (nobody
    // lives in it); the campfire a little way off the market. The shop: the walk-in house nearest
    // the market (house.glb's shop tables — townRooms.js addPlaced(…, 'shop')); the market's house
    // is a home then. No walk-in house to make one: the market's house is the shop (its room under
    // the map), as before
    const offRoad = (i) => nav.kindAt(i) !== 2;
    // A house's front door: the spot just outside it, and the way out (null: model unknown, or
    // no walkable ground in front of it)
    // (a walk-in house's: its doorway, walked through — src/environment/walkInHouses.js)
    const walkInOf = (b) => (b?.object ? ctx.walkInHouseOf?.(b.object) ?? null : null);
    const doorOf = (b) => {
      const wi = walkInOf(b);
      const spec = HOUSE_DOORS[b.file?.split('/').pop()];
      if (!wi && (!spec || !b.local || b.local.isEmpty())) return null;
      let wall;
      let normal;
      if (wi) {
        const w = wi.toWorld(wi.door.x, wi.halfD);
        wall = new THREE.Vector3(w.x, 0, w.z);
        normal = new THREE.Vector3(Math.sin(wi.yaw), 0, Math.cos(wi.yaw));
      } else {
        const { min, max } = b.local;
        const mx = (min.x + max.x) / 2;
        const mz = (min.z + max.z) / 2;
        const hx = (max.x - min.x) / 2;
        const hz = (max.z - min.z) / 2;
        ({ wall, normal } = specDoor(spec, mx, mz, hx, hz));
        wall.applyMatrix4(b.matrix);
        normal.transformDirection(b.matrix).setY(0).normalize();
      }
      return doorFrom(wall, normal, spec ?? {});
    };
    // A HOUSE_DOORS spec's door in the model's frame (its bounds' middle mx, mz, half sizes hx, hz)
    const specDoor = (spec, mx, mz, hx, hz) => {
      let wall;
      let normal;
      if (spec.point) {
        wall = new THREE.Vector3(mx + spec.point[0] * hx, 0, mz + spec.point[1] * hz);
        normal = new THREE.Vector3(spec.normal[0], 0, spec.normal[1]).normalize();
      } else {
        const axisX = spec.side.endsWith('x');
        const sign = spec.side[0] === '-' ? -1 : 1;
        const inset = 1 - (spec.inset ?? 0);
        wall = axisX
          ? new THREE.Vector3(mx + sign * hx * inset, 0, mz + spec.at * hz)
          : new THREE.Vector3(mx + spec.at * hx, 0, mz + sign * hz * inset);
        normal = axisX ? new THREE.Vector3(sign, 0, 0) : new THREE.Vector3(0, 0, sign);
      }
      return { wall, normal };
    };
    // The door spot outside a wall's door (world) and the way out
    const doorFrom = (wall, normal, spec) => {
      // (the ground straight out from the door: the height ray lands on a roof overhang there,
      // so the spot is the first one out on the ground — a porch step or two up at most)
      const out = [];
      const first = spec.out ?? HOUSE_DOOR_OUT;
      for (let d = first; d <= Math.max(first, HOUSE_DOOR_MAX_OUT) + 1e-6; d += 0.1) {
        out.push({ d, y: groundAt(wall.x + normal.x * d, wall.z + normal.z * d, NaN) });
      }
      const low = Math.min(...out.map((o) => o.y).filter(Number.isFinite));
      const spot = Number.isFinite(low) ? out.find((o) => o.y <= low + HOUSE_DOOR_STEP) : null;
      const d = spot?.d ?? first;
      const door = { x: wall.x + normal.x * d, z: wall.z + normal.z * d };
      // (townsfolk walk the last bit onto it from the grid)
      const i = nav.nearestWalkable(door.x, door.z);
      if (i < 0 || dist2(nav.cellX(i), nav.cellZ(i), door.x, door.z) > 2) return null;
      // (doorway: the door itself, in the wall — where its marker stands)
      const doorway = { x: wall.x + normal.x * 0.08, z: wall.z + normal.z * 0.08 };
      return { door, doorway, out: d, exitYaw: Math.atan2(normal.x, normal.z), enterDist: spec.enter ?? null };
    };
    const shopHouses = [];   // [the market's house, the jail]
    const byMiddle = [...buildings].sort((a, b2) => dist2(a.x, a.z, C.x, C.z) - dist2(b2.x, b2.z, C.x, C.z));
    const pickShopHouse = (want) => {
      for (const b of byMiddle) {
        if (buildings.length - shopHouses.length <= 1) return false;
        if (want && !want(b)) continue;
        // (not a walk-in house — the market's / the jail's have rooms under the map)
        if (walkInOf(b)) continue;
        if (shopHouses.some((h) => h.building === b || dist2(h.building.x, h.building.z, b.x, b.z) < 6)) continue;
        const d = doorOf(b);
        if (d) { shopHouses.push({ building: b, ...d }); return true; }
      }
      return false;
    };
    if (pickShopHouse()) {
      const file = shopHouses[0].building.file;
      if (!pickShopHouse((b) => b.file === file)) pickShopHouse();
    }
    // (no houses to spare: the doors stand on the most open spots off the road)
    while (shopHouses.length < 2) {
      const taken = shopHouses.map((h) => h.door);
      const cell = best(nav.cellsWhere((i) => offRoad(i) && dC(i) < 18 && nav.clearanceAt(i) >= 2.5
        && taken.every((t) => dist2(nav.cellX(i), nav.cellZ(i), t.x, t.z) > 6)), (i) => nav.clearanceAt(i) * 2 - dC(i) * 0.2);
      const door = cell >= 0 ? cellPos(cell) : { x: NAV_START.x + shopHouses.length * 6, z: NAV_START.z };
      // (walking out: away from the middle)
      const exitYaw = dist2(door.x, door.z, C.x, C.z) > 0.1 ? Math.atan2(door.x - C.x, door.z - C.z) : 0;
      shopHouses.push({ building: null, door, exitYaw });
    }
    // The shop: the walk-in house nearest the market's door that can be one (its door known)
    const marketHouse = shopHouses[0];
    let walkInShop = null;
    const byMarket = buildings.filter((b) => walkInOf(b) && !shopHouses.some((h) => h.building === b))
      .sort((a, b2) => dist2(a.x, a.z, marketHouse.door.x, marketHouse.door.z) - dist2(b2.x, b2.z, marketHouse.door.x, marketHouse.door.z));
    for (const b of byMarket) {
      const d = doorOf(b);
      if (d && T.rooms.addPlaced('shop', walkInOf(b), 'shop')) { walkInShop = { building: b, placed: true, ...d }; break; }
    }
    // The trade shops (townEconomy.js TRADE_SHOPS — the farm shop, the fishmonger, the wood shop,
    // each with its keeper): the next walk-in houses nearest the market that can be shops (their
    // shop tables); one without a house to spare isn't there
    const tradeShops = [];
    for (const def of TRADE_SHOPS) {
      for (const b of byMarket) {
        if (b === walkInShop?.building || tradeShops.some((x) => x.building === b)) continue;
        const d = doorOf(b);
        if (d && T.rooms.addPlaced(def.key, walkInOf(b), 'shop')) { tradeShops.push({ key: def.key, building: b, placed: true, ...d }); break; }
      }
    }
    // Every room a door opens into (townRooms.js): the shop and the jail (the trade shops), then the homes below
    const rooms = {};
    const shops = {};
    [['shop', walkInShop ?? marketHouse], ['jail', shopHouses[1]], ...tradeShops.map((h) => [h.key, h])].forEach(([key, h]) => {
      // (a door on an open spot: walked into within DOOR_ENTER_DIST of it; a walk-in house's
      // doorway is walked through)
      const { building, door, doorway, out = 0, exitYaw, enterDist = DOOR_ENTER_DIST, placed = false } = h;
      shops[key] = { key, kind: tradeShopOf(key) ? 'trade' : key, building, door, doorway, out, exitYaw, enterDist: placed ? null : enterDist, placed };
      rooms[key] = shops[key];
    });
    // The restaurant (townRestaurant.js): the map's restaurant.glb walk-in house, if it has one —
    // a room of its own (townRooms.js addPlaced(…, 'restaurant')), nobody's home
    const restaurantB = objects.find((o) => RESTAURANT_RE.test(o.file ?? ''));
    const restaurantWi = walkInOf(restaurantB);
    const restaurantDoor = restaurantWi ? doorOf(restaurantB) : null;
    let restaurant = null;
    if (restaurantDoor && T.rooms.addPlaced('restaurant', restaurantWi, 'restaurant')) {
      rooms.restaurant = { key: 'restaurant', kind: 'restaurant', building: restaurantB, ...restaurantDoor, enterDist: null, placed: true };
      restaurant = T.planRestaurant?.(restaurantWi) ?? null;
      if (restaurant) T.rooms.addBlock('restaurant', restaurant.fireBlock);
    }
    // (the houses that aren't homes)
    const notHomes = Object.values(shops).map((h) => h.building).filter(Boolean);
    const market = marketHouse.door;
    const jailDoor = shops.jail.door;
    const fireCell = best(nav.cellsWhere((i) => {
      const d = dist2(nav.cellX(i), nav.cellZ(i), market.x, market.z);
      return offRoad(i) && d > 6 && d < 13 && nav.clearanceAt(i) >= 2.5
        && dist2(nav.cellX(i), nav.cellZ(i), jailDoor.x, jailDoor.z) > 4;
    }), (i) => nav.clearanceAt(i) - dC(i) * 0.1);
    const fire = fireCell >= 0 ? cellPos(fireCell) : { x: market.x + 6, z: market.z };

    // Inside the shop: the merchant behind the back counter, customers in front of it
    const merchantSpot = T.stalls.spot('shop', 'merchant');
    const customerSpot = T.stalls.spot('shop', 'customer');
    // Inside the jail: the cell (the prisoner faces out of it: +Z, yaw 0), the sheriff's desk
    const { cell: jailPos, office: officeSpot } = T.rooms.jailSpots();
    const jailYaw = 0;

    nav.block(fire.x, fire.z, 0.9);
    nav.refresh();

    // Homes: a walkable spot by each house (not the shops); a house whose front door is known
    // opens into a room of its own ('home<i>' — its townsfolk sleep in there)
    const homes = [];
    for (const b of buildings) {
      if (notHomes.includes(b)) continue;
      const i = nav.nearestWalkable(b.x, b.z);
      if (i < 0) continue;
      const d = dist2(nav.cellX(i), nav.cellZ(i), b.x, b.z);
      if (d > b.radius + 4) continue;
      const home = { x: nav.cellX(i), z: nav.cellZ(i), building: b, room: null };
      const door = doorOf(b);
      if (door) {
        home.room = `home${homes.length}`;
        // (a walk-in house: the house itself is the room — townRooms.js addPlaced)
        const wi = walkInOf(b);
        if (wi) T.rooms.addPlaced(home.room, wi);
        else T.rooms.add(home.room, 'home');
        rooms[home.room] = { key: home.room, kind: 'home', home: homes.length, building: b, placed: !!wi, ...door };
      }
      homes.push(home);
    }
    if (!homes.length) homes.push({ ...fire, room: null });
    // The extra houses: after the town's (their indices stay put in old saves), only with a door
    for (const b of extraHouses) {
      const door = doorOf(b);
      if (!door) continue;
      const home = { x: door.door.x, z: door.door.z, building: b, room: `home${homes.length}`, extra: true, price: EXTRA_HOUSES[b.file.split('/').pop()].price, mapId: b.id };
      T.rooms.add(home.room, 'home');
      rooms[home.room] = { key: home.room, kind: 'home', home: homes.length, building: b, ...door };
      homes.push(home);
    }
    // The market stalls (townMarket.js): two, at MARKET_STALL_SPOTS (townConfig.js — at the road's
    // edge across from the green before the market, facing the campfire), each nudged to the nearest spot that
    // fits; one that doesn't fit there stands by the market house's door instead, a little out
    // from the house, facing the road in front of it (the way out of the door) — the stall itself
    // off the road / trail (its customers stand at the road's edge), clear of the doors
    const shopDoor = market;
    const outYaw = marketHouse.exitYaw;
    // (a, b: metres along a stall facing `yaw` — a forward, b to its side)
    const at = (x, z, a, b, yaw = outYaw) => ({
      x: x + Math.sin(yaw) * a + Math.cos(yaw) * b,
      z: z + Math.cos(yaw) * a - Math.sin(yaw) * b,
    });
    const cellOk = (p, offRoadToo) => {
      const i = nav.indexAt(p.x, p.z);
      return i >= 0 && nav.walkableIndex(i) && (!offRoadToo || nav.kindAt(i) === 0);
    };
    const marketStalls = [];
    const fits = (c, strict, yaw = outYaw) => {
      // (its footprint: ±0.8 m across, ±0.5 m front to back; behind it the keeper, in front the customer)
      for (const [a, b] of [[0, 0], [0.5, 0.8], [0.5, -0.8], [-0.5, 0.8], [-0.5, -0.8]]) if (!cellOk(at(c.x, c.z, a, b, yaw), strict)) return false;
      if (!cellOk(at(c.x, c.z, -0.8, 0, yaw)) || !cellOk(at(c.x, c.z, 1.3, 0, yaw))) return false;
      return Object.values(rooms).every((r) => !r.door || dist2(c.x, c.z, r.door.x, r.door.z) > 2.2)
        && homes.every((h) => dist2(c.x, c.z, h.x, h.z) > 1.5)
        && marketStalls.every((st) => dist2(c.x, c.z, st.x, st.z) > 4);
    };
    MARKET_STALL_SPOTS.forEach((spot, k) => {
      let found = null;
      let yaw = outYaw;
      for (const strict of [true, false]) {
        for (let r = 0; r <= MARKET_STALL_NUDGE && !found; r += 0.25) {
          const n = r ? Math.ceil(r * 8) : 1;
          for (let j = 0; j < n && !found; j++) {
            const c = { x: spot.x + Math.sin(j / n * Math.PI * 2) * r, z: spot.z + Math.cos(j / n * Math.PI * 2) * r };
            const face = spot.yaw ?? Math.atan2(fire.x - c.x, fire.z - c.z);
            if (fits(c, strict, face)) { found = c; yaw = face; }
          }
        }
        if (found) break;
      }
      // (none: by the market's door, on the side its spot is on)
      const sgn = Math.sign((spot.x - shopDoor.x) * Math.cos(outYaw) - (spot.z - shopDoor.z) * Math.sin(outYaw)) || (k ? 1 : -1);
      for (const strict of [true, false]) {
        for (let b = 2.6; b <= 7.5 && !found; b += 0.4) {
          for (let a = 0.4; a <= 3.6 && !found; a += 0.4) {
            const c = at(shopDoor.x, shopDoor.z, a, b * sgn);
            if (fits(c, strict)) { found = c; yaw = outYaw; }
          }
        }
        if (found) break;
      }
      if (found) marketStalls.push({ key: `mkt${marketStalls.length}`, x: found.x, z: found.z, yaw });
    });
    for (const st of marketStalls) {
      T.stalls.setOutdoor(st.key, { x: st.x, z: st.z, yaw: st.yaw, y: groundAt(st.x, st.z) });
      st.keeper = T.stalls.spot(st.key, 'merchant');
      st.customer = T.stalls.spot(st.key, 'customer');
      nav.block(st.x, st.z, 0.55);
    }
    nav.refresh();

    // Work spots
    const treeSpots = [];
    for (const t of [...trees].sort((a, b) => dist2(a.x, a.z, C.x, C.z) - dist2(b.x, b.z, C.x, C.z))) {
      const i = nav.nearestWalkable(t.x, t.z);
      if (i < 0) continue;
      const p = cellPos(i);
      if (dist2(p.x, p.z, t.x, t.z) > 3.5) continue;
      if (treeSpots.some((s) => dist2(s.x, s.z, p.x, p.z) < 5)) continue;
      treeSpots.push({ ...p, face: { x: t.x, z: t.z } });
      if (treeSpots.length >= 6) break;
    }
    const fields = [];
    for (const i of nav.cellsWhere((j) => nav.kindAt(j) === 0 && nav.clearanceAt(j) >= 3.5 && dC(j) > 16 && dC(j) < 46)
      .sort((a, b) => nav.clearanceAt(b) - nav.clearanceAt(a))) {
      const p = cellPos(i);
      if (dist2(p.x, p.z, market.x, market.z) < 12 || dist2(p.x, p.z, jailDoor.x, jailDoor.z) < 8) continue;
      if (fields.some((f) => dist2(f.x, f.z, p.x, p.z) < 11)) continue;
      fields.push(p);
      if (fields.length >= 3) break;
    }
    const shore = [];
    for (const i of nav.cellsWhere((j) => nav.neighbourIndices(j).some((k) => nav.isWater(k)))
      .sort((a, b) => dC(a) - dC(b))) {
      const p = cellPos(i);
      if (shore.some((s) => dist2(s.x, s.z, p.x, p.z) < 6)) continue;
      const w = nav.neighbourIndices(i).find((k) => nav.isWater(k));
      shore.push({ ...p, face: { x: nav.cellX(w), z: nav.cellZ(w) } });
      if (shore.length >= 4) break;
    }
    // Plots of land for sale by the fields (townFarming.js — bought at their signpost, then up to
    // PLOT_PLANTERS planter boxes built on them): open grass near a field, clear all round
    const plots = [];
    for (const i of nav.cellsWhere((j) => offRoad(j) && nav.kindAt(j) === 0 && nav.clearanceAt(j) >= 3 && dC(j) < 50)
      .sort((a, b) => {
        const near = (j) => Math.min(...fields.map((f) => dist2(nav.cellX(j), nav.cellZ(j), f.x, f.z)));
        return near(a) - near(b);
      })) {
      const p = cellPos(i);
      if (fields.some((f) => dist2(p.x, p.z, f.x, f.z) < 7.5) || !fields.some((f) => dist2(p.x, p.z, f.x, f.z) < 20)) continue;
      if (dist2(p.x, p.z, market.x, market.z) < 12 || dist2(p.x, p.z, jailDoor.x, jailDoor.z) < 8 || dist2(p.x, p.z, fire.x, fire.z) < 9) continue;
      if (plots.some((o) => dist2(o.x, o.z, p.x, p.z) < 7)) continue;
      plots.push(p);
      if (plots.length >= PLOT_COUNT) break;
    }
    // The hose's taps (townFarming.js — shown only by land the player owns): beside each field
    // and plot, on walkable ground
    const tapBeside = (x, z) => {
      const i = nav.nearestWalkable(x, z);
      return i >= 0 && dist2(nav.cellX(i), nav.cellZ(i), x, z) < 2 ? cellPos(i) : { x, z };
    };
    for (const f of fields) f.tap = tapBeside(f.x + 2.5, f.z);
    for (const p of plots) p.tap = tapBeside(p.x + 2.5, p.z);  // (as a field's: past its boxes' end)
    // Patrol: road spots spread around the middle (farthest-point picks), walked in a loop
    // (from the jail's door)
    const roadCells = nav.cellsWhere((i) => nav.kindAt(i) === 2 && dC(i) < 34);
    const patrol = [{ ...jailDoor }];
    for (let k = 0; k < 5 && roadCells.length; k++) {
      const i = best(roadCells, (j) => Math.min(...patrol.map((p) => dist2(nav.cellX(j), nav.cellZ(j), p.x, p.z))));
      patrol.push(cellPos(i));
    }
    patrol.sort((a, b) => Math.atan2(a.z - C.z, a.x - C.x) - Math.atan2(b.z - C.z, b.x - C.x));
    // Where newcomers walk in: the town's road furthest from the middle
    const entranceCell = best(nav.cellsWhere((i) => nav.kindAt(i) >= 1 && dC(i) < 50), (i) => dC(i));
    const entrance = entranceCell >= 0 ? cellPos(entranceCell) : { ...NAV_START };

    // The bandit camp: an open spot far out of town, off the roads (or the furthest open one)
    const campMid = (CAMP_DIST[0] + CAMP_DIST[1]) / 2;
    // (well clear of the extra houses — out of the gang's sight from their doors)
    const awayFromExtras = (i) => extraHouses.every((b) => dist2(nav.cellX(i), nav.cellZ(i), b.x, b.z) > CAMP_CHASE_DIST + b.radius);
    const campOk = (i) => {
      const d = dC(i);
      return d >= CAMP_DIST[0] && d <= CAMP_DIST[1] && nav.clearanceAt(i) >= 3 && !nearRoad(i, 8) && awayFromExtras(i);
    };
    let campCell = best(nav.cellsWhere(campOk), (i) => Math.min(nav.clearanceAt(i), 6) - Math.abs(dC(i) - campMid) * 0.15);
    if (campCell < 0) campCell = best(nav.cellsWhere((i) => nav.clearanceAt(i) >= 3 && !nearRoad(i, 8) && awayFromExtras(i)), (i) => -Math.abs(dC(i) - campMid));
    if (campCell < 0) campCell = best(nav.cellsWhere((i) => nav.clearanceAt(i) >= 2), (i) => dC(i));
    const camp = campCell >= 0 ? cellPos(campCell) : { ...entrance };
    const campFire = { x: camp.x + 2.2, z: camp.z };
    nav.block(camp.x, camp.z, 1.2);
    nav.block(campFire.x, campFire.z, 0.8);
    nav.refresh();

    // The woods: the thickest stand of trees out of town (WOODS_R round an open spot, at least
    // WOODS_MIN_DIST from the middle) — where the bandits come at the town from: the night
    // defense's walk heads into it (townDefense.js), a raid gathers there first (townBandits.js)
    const treeCount = (x, z) => {
      let k = 0;
      for (const t of woods) if (Math.abs(t.x - x) < WOODS_R && Math.abs(t.z - z) < WOODS_R && dist2(t.x, t.z, x, z) < WOODS_R) k += 1;
      return k;
    };
    const woodsCells = nav.cellsWhere((i) => (i % 3 === 0) && nav.clearanceAt(i) >= 1.5 && dC(i) >= WOODS_MIN_DIST
      && buildings.every((b) => dist2(nav.cellX(i), nav.cellZ(i), b.x, b.z) > b.radius + 6));
    const woodsCell = best(woodsCells, (i) => treeCount(nav.cellX(i), nav.cellZ(i)) - dC(i) * 0.01);
    const woodsAt = woodsCell >= 0 ? cellPos(woodsCell) : { ...entrance };

    // (the cabin: its front the side the drive route from the arrival spot comes up to; the
    // stall WIZARD_CABIN_STALL m out past its walls — null if there's no level ground there)
    function wizardAtCabin(b) {
      const spawnAt = nav.nearestWalkable((market.x + fire.x) / 2, (market.z + fire.z) / 2);
      const from = spawnAt >= 0 ? cellPos(spawnAt) : market;
      const r = b.radius + WIZARD_CABIN_STALL;
      const route = drive.route(from, { x: b.x, z: b.z, r: r + 1.5 });
      const base = Math.min(...Array.from({ length: 16 }, (_, k) => groundAt(b.x + Math.sin(k * Math.PI / 8) * r, b.z + Math.cos(k * Math.PI / 8) * r, Infinity)));
      if (!Number.isFinite(base)) return null;
      // (the way out: toward the route's end, else the flattest side)
      const yaw0 = route ? Math.atan2(route[route.length - 1].x - b.x, route[route.length - 1].z - b.z) : 0;
      let yaw = yaw0;
      let bestFlat = Infinity;
      for (let k = 0; k < 16; k++) {
        const a = yaw0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
        const x = b.x + Math.sin(a) * r;
        const z = b.z + Math.cos(a) * r;
        const y = groundAt(x, z, NaN);
        let rough = 0;
        for (const [dx, dz] of [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) rough = Math.max(rough, Math.abs(groundAt(x + dx, z + dz, Infinity) - y));
        const score = rough + Math.abs(y - base) * 0.3 + Math.ceil(k / 2) * 0.12;
        if (Number.isFinite(score) && score < bestFlat) { bestFlat = score; yaw = a; }
        if (k === 0 && route && rough < 0.6) break;
      }
      const x = b.x + Math.sin(yaw) * r;
      const z = b.z + Math.cos(yaw) * r;
      // (his patch of the grid, from just out of the stall's way)
      nav.addStart(x + Math.sin(yaw) * 2, z + Math.cos(yaw) * 2);
      nav.refresh();
      const door = { x: b.x + Math.sin(yaw) * (b.radius + 0.8), z: b.z + Math.cos(yaw) * (b.radius + 0.8) };
      return { x, z, yaw, hutAt: door, cabin: { x: b.x, z: b.z, radius: b.radius, object: b.object, id: b.id } };
    }
    // The wizard's stall out in the woods: the open spot with the most trees round it, well away
    // from the houses and the bandit camp — its front to the most open side; his tent behind it
    function wizardInWoods() {
      const treesNear = (x, z, r) => {
        let k = 0;
        for (const t of woods) if (Math.abs(t.x - x) < r && Math.abs(t.z - z) < r && dist2(t.x, t.z, x, z) < r) k += 1;
        return k;
      };
      const wizCells = nav.cellsWhere((i) => {
        const d = dC(i);
        const x = nav.cellX(i);
        const z = nav.cellZ(i);
        return d >= WIZARD_STALL_DIST[0] && d <= WIZARD_STALL_DIST[1] && offRoad(i) && nav.clearanceAt(i) >= 2.5
          && dist2(x, z, camp.x, camp.z) > 40 && buildings.every((b) => dist2(x, z, b.x, b.z) > b.radius + 10);
      });
      let wizCell = best(wizCells.filter((i, k) => k % 2 === 0), (i) => treesNear(nav.cellX(i), nav.cellZ(i), 11)
        + Math.min(nav.clearanceAt(i), 5) * 0.4 - Math.abs(dC(i) - 45) * 0.03);
      if (wizCell < 0) wizCell = best(nav.cellsWhere((i) => offRoad(i) && nav.clearanceAt(i) >= 2 && dC(i) > 20 && dC(i) < 60), (i) => -Math.abs(dC(i) - 35));
      const wizPos = wizCell >= 0 ? cellPos(wizCell) : { x: C.x + 30, z: C.z };
      let wizYaw = Math.atan2(C.x - wizPos.x, C.z - wizPos.z);
      {
        let bestOpen = -Infinity;
        for (let k = 0; k < 8; k++) {
          const yaw = wizYaw + k * Math.PI / 4;
          const j = nav.indexAt(wizPos.x + Math.sin(yaw) * 1.6, wizPos.z + Math.cos(yaw) * 1.6);
          const open = j >= 0 && nav.walkableIndex(j) ? nav.clearanceAt(j) - k * 0.05 : -1;
          if (open > bestOpen) { bestOpen = open; wizYaw = yaw; }
        }
      }
      return {
        x: wizPos.x, z: wizPos.z, yaw: wizYaw, tent: true,
        hutAt: {
          x: wizPos.x - Math.sin(wizYaw) * WIZARD_HUT_DIST + Math.cos(wizYaw) * 1.5,
          z: wizPos.z - Math.cos(wizYaw) * WIZARD_HUT_DIST - Math.sin(wizYaw) * 1.5,
        },
      };
    }
    // The drive grid (townDrive.js): cart routes over any ground the cart takes — up the mountain
    const driveArgs = {
      bounds: DRIVE_BOUNDS, getGroundY: ctx.getGroundY, waterDepth: ctx.waterDepth, pathAt: ctx.pathAt,
      trees: ctx.getMapObjects(DRIVE_BOUNDS).filter((t) => TREE_RE.test(t.file)).filter((t) => !STUMP_RE.test(t.file)),
      // (the houses — their walls and porch posts: most of the bounds' circle — and the smaller
      // things placed round the map: lamp posts…; not the bridges / docks — driven over)
      props: ctx.getMapObjects(DRIVE_BOUNDS).filter((o) => !TREE_RE.test(o.file) && !/bridge|dock/i.test(o.file))
        .map((o) => ({ x: o.x, z: o.z, r: BUILDING_RE.test(o.file) ? o.radius * 0.9 : Math.min(o.radius, 1.2) })),
    };
    const drive = createDriveGrid(driveArgs);
    T.driveGridArgs = driveArgs; // (dev console: T.createDriveGrid({ ...T.driveGridArgs, maxSlope… }))
    // The wizard lives up the mountain, at the cabin there (the map's cabin.glb): his stall in
    // front of it, facing the way the cart road comes up (the drive route's end), and he sleeps
    // by its door; the patch round it is walked about on its own (nav.addStart — no walk joins
    // it to the town). A map with no cabin: out in the woods, as before (wizardInWoods)
    const cabin = ctx.getMapObjects(NAV_BOUNDS).find((o) => CABIN_RE.test(o.file)) ?? null;
    const wizard = (cabin && wizardAtCabin(cabin)) || wizardInWoods();
    T.stalls.setOutdoor('wizard', { x: wizard.x, z: wizard.z, yaw: wizard.yaw, y: groundAt(wizard.x, wizard.z) });
    nav.block(wizard.x, wizard.z, 0.55); // (solid, like the market stalls)
    nav.refresh();
    {
      const hutCell = nav.nearestWalkable(wizard.hutAt.x, wizard.hutAt.z);
      wizard.hut = hutCell >= 0 && dist2(nav.cellX(hutCell), nav.cellZ(hutCell), wizard.hutAt.x, wizard.hutAt.z) < 3 ? cellPos(hutCell) : { x: wizard.x, z: wizard.z };
    }
    wizard.keeper = T.stalls.spot('wizard', 'merchant');
    wizard.customer = T.stalls.spot('wizard', 'customer');

    // The fishing spot (one for now): the shore spot nearest the middle — the first fisher's too
    const fishSpot = shore[0] ?? null;
    // The archer tower's spot (townTower.js — for sale, built there): on the town's side of the
    // woods, the way the bandits come in; kept clear of townsfolk's paths, built or not
    const tower = pickTowerSite({
      nav, groundAt, center: C, woods: woodsAt, buildings, nearRoad,
      avoid: [market, fire, camp, wizard, ...fields, ...plots],
    });
    if (tower) { nav.block(tower.x, tower.z, tower.blockR); nav.refresh(); }
    // The wizard tower's spot (townTower.js — the same tower, a wizard on top): beside the archer
    // tower's, a way off to one side of the way in from the woods (the other side if not there)
    let wizardTower = null;
    for (const side of [16, -16, 24, -24]) {
      wizardTower = pickTowerSite({
        nav, groundAt, center: C, woods: woodsAt, buildings, nearRoad, side,
        avoid: [market, fire, camp, wizard, ...fields, ...plots, tower],
      });
      if (wizardTower && (!tower || dist2(wizardTower.x, wizardTower.z, tower.x, tower.z) > 10)) break;
      wizardTower = null;
    }
    if (wizardTower) { nav.block(wizardTower.x, wizardTower.z, wizardTower.blockR); nav.refresh(); }
    const places = {
      center: C, market, marketStalls, shops, rooms, fire, restaurant,
      // (the shop / the jail torn down by the bandits — townRebuild.js: the weaponsmith by its
      // rubble, the cell a cage of bars outside the jail, the sheriff beside it)
      get merchantSpot() { return T.ruinSpots?.('shop')?.keeper ?? merchantSpot; },
      get customerSpot() { return T.ruinSpots?.('shop')?.customer ?? customerSpot; },
      get jail() { return T.jailCage?.()?.cell ?? jailPos; },
      get jailYaw() { return T.jailCage?.()?.yaw ?? jailYaw; },
      get officeSpot() { return T.jailCage?.()?.office ?? officeSpot; },
      homes, treeSpots, fields, plots, shore, fishSpot, patrol, entrance, camp, campFire, wizard, tower, wizardTower,
      woods: woodsAt,
      // the player arrives between the shop and the fire
      spawn: (() => {
        const i = nav.nearestWalkable((market.x + fire.x) / 2, (market.z + fire.z) / 2);
        return i >= 0 ? cellPos(i) : { ...fire };
      })(),
    };
    // Every tree in town can be chopped down (townTrees.js; it grows back)
    const choppable = trees.map((t) => ({ x: t.x, z: t.z, id: t.id, object: t.object }));
    // (the houses, shops included: out of their reach at night the player carries a lantern)
    // (not the extra houses out in the woods — far from the town's houses and lamps, the lantern
    // stays out round them; they're `extraBuildings`, drawn on the town book's map)
    const houses = buildings.map((b) => ({ x: b.x, z: b.z, radius: b.radius }));
    const extraBuildings = extraHouses.map((b) => ({ x: b.x, z: b.z, radius: b.radius }));
    const props = buildProps(places);
    // (the felled trees' stumps: the pack's own stump model, wherever it was placed)
    const stump = ctx.getMapObjects({ minX: -1e5, maxX: 1e5, minZ: -1e5, maxZ: 1e5 }).find((o) => STUMP_RE.test(o.file));
    T.buildTrees(props.group, choppable, stump?.object ?? null);
    return { nav, drive, places, trees: choppable, buildings: houses, extraBuildings, props };
  };

  // ── Props: the shops, campfire, jail cell, fields ──
  const PANE_SILL_MAX = 1.2;   // m a door's threshold may be over the door spot outside (porch steps)
  const groundAt = (x, z, fallback = 0) => {
    // (inside a walk-in house: its floor — the map's ground there is its roof)
    const floor = T.rooms?.placedFloorAt?.(x, z);
    if (floor !== undefined) return floor;
    const y = ctx.getGroundY(x, z);
    return Number.isFinite(y) ? y : fallback;
  };
  const buildProps = (places) => {
    const group = new THREE.Group();
    // The rooms (townRooms.js; async GLBs), under the map: the homes', the jail's, then the shop's
    // with its counters (townStalls.js); over the shop's / the jail's door outside, its sign
    for (const key of Object.keys(places.rooms)) if (places.rooms[key].kind === 'home') T.rooms.build(group, key);
    T.rooms.build(group, 'jail');
    T.stalls.build(group, { key: 'shop', label: 'Shop' });
    const trades = TRADE_SHOPS.filter((d) => places.shops[d.key]);
    for (const d of trades) T.stalls.buildTradeShop(group, { key: d.key, label: d.label });
    for (const [key, text] of [['shop', trades.length ? 'Weapons' : 'Shop'], ['jail', 'Sheriff · Jail'], ...trades.map((d) => [d.key, d.label])]) {
      const { door, exitYaw } = places.shops[key];
      // (a little out from the door, away from the house)
      const signSprite = makeTextSprite(text, { height: 0.34 });
      signSprite.position.set(door.x + Math.sin(exitYaw) * 0.3, groundAt(door.x, door.z) + 2.5, door.z + Math.cos(exitYaw) * 0.3);
      group.add(signSprite);
      places.shops[key].sign = signSprite; // (hidden while it's a ruin — townRebuild.js)
    }
    // Each house's door shows its room (townRooms.js setDoor: a pane in the doorway — a faint
    // gold one till the room's captured — and, inside, the street through the doorway)
    for (const [key, r] of Object.entries(places.rooms)) {
      if (!r.door) continue;
      const at = r.doorway ?? r.door;
      // (standing on the threshold: the ground at the doorway itself when that's a porch step up
      // from the door spot — higher, the height ray there has hit the roof: the door spot's ground)
      const spotY = groundAt(r.door.x, r.door.z);
      const sill = groundAt(at.x, at.z, NaN);
      const y = sill > spotY - 0.05 && sill < spotY + PANE_SILL_MAX ? sill : spotY;
      const size = HOUSE_DOORS[r.building?.file?.split('/').pop()]?.pane ?? null;
      T.rooms.setDoor(key, { x: at.x, z: at.z, y, ground: spotY, yaw: r.exitYaw, door: r.door, pane: !!(r.building && r.doorway) && !r.placed, size, group });
    }
    // Campfire
    const fire = makeCampfire();
    fire.group.position.set(places.fire.x, groundAt(places.fire.x, places.fire.z), places.fire.z);
    group.add(fire.group);
    // …with a cooking pot over it (townCooking.js)
    const cookPot = T.makeCookPot();
    cookPot.position.copy(fire.group.position);
    group.add(cookPot);
    // The restaurant's (townRestaurant.js): a fire and pot of its own in its corner — cooked on
    // like the campfire's (townCooking.js) — and its sign over the door
    let restaurantFire = null;
    let restaurantPot = null;
    const R = places.restaurant;
    if (R) {
      restaurantFire = makeCampfire();
      restaurantFire.group.position.set(R.fire.x, R.fire.y, R.fire.z);
      group.add(restaurantFire.group);
      restaurantPot = T.makeCookPot();
      restaurantPot.position.copy(restaurantFire.group.position);
      group.add(restaurantPot);
      const { door, exitYaw } = places.rooms.restaurant;
      const sign = makeTextSprite('🍽️ Restaurant', { height: 0.34 });
      sign.position.set(door.x + Math.sin(exitYaw) * 0.3, groundAt(door.x, door.z) + 3.2, door.z + Math.cos(exitYaw) * 0.3);
      group.add(sign);
    }
    // The jail's cell door (townRooms.js builds the cell): swung open / shut in townMode.js
    const door = T.rooms.cellDoor();
    const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 1, metalness: 0 });
    // The market stalls outside the shop (townMarket.js — who's selling sets their sign / goods)
    for (const st of places.marketStalls) T.stalls.buildMarket(group, { key: st.key, label: 'Free stall' });
    // The wizard's stall (townStalls.js)
    T.stalls.buildOutdoor(group, { key: 'wizard', label: 'Old Wizard · Brooms' });
    // (his tent — only out in the woods: up the mountain he has the cabin)
    const hut = places.wizard.hut;
    if (places.wizard.tent) {
      const robe = new THREE.MeshStandardMaterial({ color: 0x4b2f7a, roughness: 1, metalness: 0, side: THREE.DoubleSide });
      const wizTent = new THREE.Mesh(new THREE.ConeGeometry(1.2, 1.9, 6, 1, true), robe);
      wizTent.position.set(hut.x, groundAt(hut.x, hut.z) + 0.95, hut.z);
      wizTent.castShadow = true;
      group.add(wizTent);
    }
    const star = makeTextSprite('✨', { height: 0.3, size: 96, bg: null, pad: 10 });
    star.position.set(hut.x, groundAt(hut.x, hut.z) + 2.1, hut.z);
    group.add(star);
    // The hoses' taps, the fields' signs, the plots' signposts and planter boxes (townFarming.js)
    T.buildFarm(group, places);
    // The towers' spots (the archer's, the wizard's): a signpost, the tower once bought (townTower.js)
    T.buildTower(group, places);
    // Fields: rows of crops in planter boxes (planter_box.glb)
    const soilY = planterSoilY(FIELD_PLANTER_HEIGHT);
    for (const [fieldNo, f] of places.fields.entries()) {
      f.crops = []; // { mesh, x, z, ripe, growAt } — picked by the player (townMode pick)
      // (the three boxes as one solid block — the gaps between them are too narrow to walk:
      // townFarming.js planterObstacles)
      f.solid = { hx: FIELD_BOX_LEN / 2, hz: FIELD_ROW_GAP + FIELD_BOX_W / 2, top: -Infinity, h: FIELD_PLANTER_HEIGHT };
      // (crops in order: row by row, along each — f.crops[row * PLANTER_SLOTS + spot], townFarming.js)
      for (let r = -1; r <= 1; r++) {
        const rz = f.z + r * FIELD_ROW_GAP;
        const gy = groundAt(f.x, rz);
        const box = createPlanterBox({ length: FIELD_BOX_LEN, width: FIELD_BOX_W, height: FIELD_PLANTER_HEIGHT });
        box.position.set(f.x, gy, rz);
        f.solid.top = Math.max(f.solid.top, gy + FIELD_PLANTER_HEIGHT);
        group.add(box);
        for (let k = 0; k < PLANTER_SLOTS; k++) {
          const c = k - (PLANTER_SLOTS - 1) / 2;
          const cx = f.x + c * FIELD_SLOT_GAP;
          // A vegetable lying on the soil (vegetables.glb — a kind per row of each field, picked
          // by the field's spot)
          const crop = new THREE.Group();
          const veg = createVeg(fieldNo * 3 + r + 1, VEG_CROP_LENGTH);
          veg.rotation.y = 0.4 + c * 0.7;
          crop.add(veg);
          crop.position.set(cx, gy + soilY, rz);
          crop.rotation.y = c * 1.3 + r;
          group.add(crop);
          f.crops.push({ mesh: crop, x: cx, z: rz, ripe: true, growAt: 0 });
        }
      }
    }
    // The bandit camp: a ragged tent, a fire
    const cloth = new THREE.MeshStandardMaterial({ color: 0x6d5a44, roughness: 1, metalness: 0, side: THREE.DoubleSide });
    const tent = new THREE.Mesh(new THREE.ConeGeometry(1.3, 1.7, 4, 1, true), cloth);
    tent.position.set(places.camp.x, groundAt(places.camp.x, places.camp.z) + 0.85, places.camp.z);
    tent.rotation.y = Math.PI / 4;
    tent.castShadow = true;
    group.add(tent);
    const campFire = makeCampfire();
    campFire.group.position.set(places.campFire.x, groundAt(places.campFire.x, places.campFire.z), places.campFire.z);
    group.add(campFire.group);
    // The fishing spot: a signpost on the bank
    if (places.fishSpot) {
      const fs = places.fishSpot;
      const away = Math.atan2(fs.x - fs.face.x, fs.z - fs.face.z); // (from the water, inland)
      const px = fs.x + Math.sin(away) * 0.9;
      const pz = fs.z + Math.cos(away) * 0.9;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.5, 0.1), wood);
      post.position.set(px, groundAt(px, pz) + 0.75, pz);
      post.castShadow = true;
      group.add(post);
      const fishSign = makeTextSprite('Fishing spot', { height: 0.26 });
      fishSign.position.set(px, groundAt(px, pz) + 1.75, pz);
      group.add(fishSign);
    }
    const campSign = makeTextSprite('Bandit camp', { height: 0.28 });
    campSign.position.set(places.camp.x, groundAt(places.camp.x, places.camp.z) + 2.3, places.camp.z);
    group.add(campSign);
    return { group, fire, door, campFire, cookPot, restaurantFire, restaurantPot };
  };

  Object.assign(T, {
    buildLayout, groundAt,
  });
}
