// Town mode: the rooms the town's houses open into — the shop (a walk-in house made one —
// addPlaced(…, 'shop'); only with none to spare the old room: shop.glb, walls on three sides,
// three counters; a front wall with the doorway and a ceiling added here), the jail
// (home_interior.glb with a cell of iron bars round the bed and the sheriff's desk) and every
// other house with a known door a home (home_interior.glb: the same room with its own front
// wall, ceiling, windows and a bed). Walking in through a house's door puts you in its room; each room sits far
// off the island under the seabed (ROOMS_ORIGIN, a grid ROOM_SPACING apart), out of sight, and
// only the room the player's in is drawn.
//
// Each room's floor is ground of its own (a terrain height override, while the town is active —
// it's under the map, so the map's own ground would win otherwise), the player is kept on it
// (constrainPlayer) and the follow camera inside its walls (clampCamera); townsfolk walk in and
// out through the doors (townFolk.js planPath — roomPath / doorInside here).
//
// A walk-in house (src/environment/walkInHouses.js — house.glb, a real inside walked into through its
// doorway) is a *placed* home (addPlaced): its room is the house itself, in its own frame (the
// same local axes: the doorway at +Z), no jump through the door, no pane, its floor the map's;
// the bed / table its model's markers say, a chest at the bed's foot. The shop can be one too: the
// house's shop_ props in, its home furniture out (walkInHouses.js setWalkInShop, while Town's on),
// what stands where from its tables (townShopLayout.js placedShopLayout — shopLayout()).
//
// Geometry, the rooms' shells, lights and day / night only: who goes in and out is townTrade.js
// (the player) / townFolk.js (townsfolk); what's on a shop's counters is townStalls.js.

import * as THREE from 'three';
import { clampToShape, inShape, setWalkInDoorShut, setWalkInShop, shapeRoute } from '../environment/walkInHouses.js';
import { loadHomeInterior, loadShopInterior } from '../village/villageMode.js';
import { registerTerrainHeightOverride } from '../environment/terrainHeight.js';
import { ROOMS_ORIGIN, ROOM_COLUMNS, ROOM_SPACING } from './townConfig.js';
import { TRADE_SHOP_KEYS } from './townEconomy.js';
import { PORTAL_LAYER, createCubeCapture, createInteriorMaterial, createOutsideMaterial, renderCubeFaces, useCapture } from './townPortals.js';
import { COUNTERS, ROOM_SHOP_LAYOUT, placedShopLayout } from './townShopLayout.js';

// ── Room types (room-local metres: the middle of the floor at the origin, the doorway at +Z) ──
const MODEL_FLOOR_Y = -2.977;        // both models' floor (their units = metres)
// (the old shop room's counters: townShopLayout.js COUNTERS)
const BEHIND_Z = -3.95;              // behind the back counter (the shopkeeper)
const SIDE_GAP_X = -2.72;            // the way round the back counter (left end)
// The home's bed (from home_interior.glb), along x, its head by the left wall
const BED = { x0: -2.80, x1: -0.49, z0: -3.81, z1: -1.97, top: 0.55 };
// The chest in the back right corner (built here — a wooden box): what doesn't fit in the
// player's bag / wallet stays in there (townHomes.js); CHEST_FRONT = where to stand to open it
const CHEST = { x0: 1.85, x1: 2.85, z0: -4.4, z1: -3.7, top: 0.62 };
const CHEST_FRONT = { x: 2.35, z: -3.15 };
// The jail: a cell round the bed (bars along its front at z1 and its side at x1 — a block for
// everyone outside it; the door in the front bars, hinged at CELL_DOOR.x0), where the prisoner
// is kept (CELL_FREE), and the sheriff's desk (OFFICE: where the sheriff stands behind it)
const CELL = { x0: -3.6, x1: 0.4, z0: -5.0, z1: -0.6 };
const CELL_DOOR = { x0: -1.5, x1: -0.6 };
const CELL_FREE = { x0: -2.8, x1: 0.1, z0: -1.75, z1: -0.9 };
const CELL_SPOT = { x: -1.3, z: -1.3 };
const DESK = { x0: 1.2, x1: 2.2, z0: -2.6, z1: -1.6, top: 0.74 };
const OFFICE = { x: 2.65, z: -2.1 };
export const ROOM_TYPES = {
  shop: {
    load: loadShopInterior,
    halfW: 3.175, halfD: 4.613, height: 5.95,
    door: { x: 0, halfW: 0.65, h: 2.1, back: 0.08 },   // (back: the doorway's light, m behind the wall's inside)
    frontWall: true,                 // (shop.glb is open at the front: the wall + ceiling are built here)
    blocks: Object.values(COUNTERS),
    // (straight, or round the back counter's end to get behind it)
    route: (from, to) => {
      const behind = (z) => z < COUNTERS.back.z0;
      if (behind(from.z) === behind(to.z)) return [to];
      const gapFront = { x: SIDE_GAP_X, z: (COUNTERS.back.z1 + COUNTERS.left.z0) / 2 };
      const gapBack = { x: SIDE_GAP_X, z: BEHIND_Z };
      return behind(from.z) ? [gapBack, gapFront, to] : [gapFront, gapBack, to];
    },
  },
  home: {
    load: loadHomeInterior,
    halfW: 3.175, halfD: 4.613, height: 5.95,
    door: { x: 0.22, halfW: 0.86, h: 1.8, back: 0.03 },
    frontWall: false,
    blocks: [BED, CHEST],
    chest: CHEST,
    route: (from, to) => [to],
    // home_interior.glb's own dark plane behind the doorway (ours is lit day / night) and its
    // window panes, a sky behind each (node names as GLTFLoader leaves them: 'Plane.001' → 'Plane001')
    hide: /^Plane$/,
    windows: /^Plane\.?\d+$/,
  },
};
ROOM_TYPES.jail = { ...ROOM_TYPES.home, blocks: [CELL, DESK], chest: null, cell: CELL, desk: DESK };
// Where a townsperson stands by the bed before turning in, and the sleepers' places on it
// (feet at x, lying head toward −x; past three, on the floor beside it)
const BEDSIDE = { x: -1.2, z: -1.2 };
const SLEEP_SLOTS = [
  { x: -0.75, z: -2.45, y: BED.top + 0.13 },
  { x: -0.75, z: -2.95, y: BED.top + 0.13 },
  { x: -0.75, z: -3.4, y: BED.top + 0.13 },
  { x: 1.3, z: -2.6, y: 0.13 },
  { x: 1.3, z: -3.3, y: 0.13 },
];
const SLEEP_YAW = Math.PI / 2;
// A placed home: its sleepers' feet this far in from the bed's foot, side by side this far apart;
// the bedside this far out from the bed's side; the chest at the bed's foot (its size, the gap)
const PLACED_FEET_IN = 0.26;
const PLACED_SLEEP_GAP = 0.38;
const PLACED_BEDSIDE_OUT = 0.45;
const PLACED_INSIDE_TOP = 1.6;   // m over a placed home's floor the feet may be and still be inside (higher: on its roof)
const PLACED_DOOR_CHECK_MS = 400;   // how often the placed homes' doors are looked at (shut / open)
const PLACED_DOOR_OPEN_DIST = 2.2;  // m: a townsperson this near a placed home's door opens it
const PLACED_CHEST = { w: 1.0, d: 0.6, top: 0.62, gap: 0.15 };

const WALL_MARGIN = 0.28;            // m the player keeps off the walls / counters / the bed
const CAMERA_CEILING_GAP = 0.45;     // m the follow camera keeps under the ceiling
const HEIGHT_MARGIN = 2;             // m round a room that's floor too (no ledge to fall off)
// The doorway's light and the windows' sky: just behind the opening and a good bit bigger than
// it (seen at a slant, nothing of the real world past its edges)
const BACKDROP_PAD = 0.6;            // m past the opening's edges (hidden behind the wall)
const WINDOW_BACK = 0.04;            // m behind a window pane

// Seeing through the doors (townPortals.js): outside, each house's door pane shows its room
// (a small cube capture of the room, taken while the player's near); inside, the doorway and the
// windows show a generic sky + grass (one cheap shader for every room — no capture of the street)
const PORTAL_PANE = { w: 0.9, h: 1.8 };   // m — the pane in a house's door unless its model says (HOUSE_DOORS `pane`); its room's doorway is fitted to its height
const PORTAL_DIST = 35;              // m from the player: a door within this shows its room (the nearest
                                     // PORTAL_MAX_CUBES of them — a nearer one takes the furthest's capture)
const PORTAL_MAX_CUBES = 8;          // room captures kept at once
const PORTAL_CUBE_SIZE = 128;        // px a face — a room
const PORTAL_REFRESH_S = 30;         // s before a room seen through its door is captured again
const PORTAL_PROBE_Y = 1.6;          // m over the floor / the ground: where the captures are taken from

const _v = new THREE.Vector3();

// ── Room geometry (room-local) ──
const inBlock = (type, x, z, m = 0) => type.blocks.some((c) => x > c.x0 - m && x < c.x1 + m && z > c.z0 - m && z < c.z1 + m);
// Free floor (walls / counters / the bed kept off by m; a placed room's notches — walkInHouses.js inShape)
const freeLocal = (type, x, z, m = WALL_MARGIN) => inShape(type, x, z, m) && !inBlock(type, x, z, m);
// Pulled back onto the free floor
const clampLocal = (type, x, z) => {
  const m = WALL_MARGIN;
  ({ x, z } = clampToShape(type, x, z, m));
  for (const c of type.blocks) {
    if (!(x > c.x0 - m && x < c.x1 + m && z > c.z0 - m && z < c.z1 + m)) continue;
    // (out the nearest side)
    const outs = [[c.x0 - m - x, 0], [c.x1 + m - x, 0], [0, c.z0 - m - z], [0, c.z1 + m - z]];
    outs.sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]));
    x += outs[0][0];
    z += outs[0][1];
  }
  return { x, z };
};
const doorInsideLocal = (type) => ({ x: type.door.x, z: type.halfD - 0.9 });   // where you stand on coming in
// A wooden chest filling box c (room-local): body, lid, iron bands
const makeChest = (c) => {
  const g = new THREE.Group();
  const w = c.x1 - c.x0;
  const d = c.z1 - c.z0;
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a4f2a, roughness: 1, metalness: 0 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x3a3a40, roughness: 0.8, metalness: 0.3 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, c.top * 0.72, d), wood);
  body.position.y = c.top * 0.36;
  const lid = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, c.top * 0.28, d + 0.04), wood);
  lid.position.y = c.top * 0.86;
  g.add(body, lid);
  for (const fx of [-0.3, 0.3]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.06, c.top + 0.02, d + 0.06), iron);
    band.position.set(fx * w, c.top / 2, 0);
    g.add(band);
  }
  g.traverse((m) => { if (m.isMesh) m.castShadow = true; });
  g.position.set((c.x0 + c.x1) / 2, 0, (c.z0 + c.z1) / 2);
  return g;
};
// The jail's cell: iron bars along its front / side (the door a group of its own — swung open
// by townMode.js) and the sheriff's desk
const makeCell = (c) => {
  const g = new THREE.Group();
  const iron = new THREE.MeshStandardMaterial({ color: 0x2f2f35, roughness: 0.6, metalness: 0.3 });
  const barGeo = new THREE.CylinderGeometry(0.025, 0.025, 2.2, 6).translate(0, 1.1, 0);
  const railGeo = new THREE.BoxGeometry(1, 0.06, 0.06);
  const bars = (parent, x0, z0, x1, z1, n) => {
    for (let k = 0; k <= n; k++) {
      const bar = new THREE.Mesh(barGeo, iron);
      bar.position.set(x0 + (x1 - x0) * (k / n), 0, z0 + (z1 - z0) * (k / n));
      bar.castShadow = true;
      parent.add(bar);
    }
    for (const y of [0.08, 2.15]) {
      const rail = new THREE.Mesh(railGeo, iron);
      rail.scale.x = Math.hypot(x1 - x0, z1 - z0);
      rail.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      rail.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
      parent.add(rail);
    }
  };
  const wallX = -3.175;
  const wallZ = -4.613;
  bars(g, wallX, c.z1, CELL_DOOR.x0, c.z1, 9);
  bars(g, CELL_DOOR.x1, c.z1, c.x1, c.z1, 5);
  bars(g, c.x1, c.z1, c.x1, wallZ, 20);
  const door = new THREE.Group();
  door.position.set(CELL_DOOR.x0, 0, c.z1);
  bars(door, 0, 0, CELL_DOOR.x1 - CELL_DOOR.x0, 0, 5);
  g.add(door);
  return { group: g, door };
};
const makeDesk = (d) => {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0x5e3d22, roughness: 1, metalness: 0 });
  const top = new THREE.Mesh(new THREE.BoxGeometry(d.x1 - d.x0, 0.06, d.z1 - d.z0), wood);
  top.position.y = d.top - 0.03;
  g.add(top);
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, d.top - 0.06, 0.07), wood);
    leg.position.set(sx * ((d.x1 - d.x0) / 2 - 0.06), (d.top - 0.06) / 2, sz * ((d.z1 - d.z0) / 2 - 0.06));
    g.add(leg);
  }
  g.traverse((m) => { if (m.isMesh) m.castShadow = true; });
  g.position.set((d.x0 + d.x1) / 2, 0, (d.z0 + d.z1) / 2);
  return g;
};
const DOOR_EXIT_IN = 0.5;            // m from the front wall: walking this far into the doorway = out

// Front wall (the doorway in it) + ceiling: boxes with the walls' material, its UVs stretched
// to about the walls' texture size
const WALL_UV = [0.35, 0.44];        // texture repeats per metre (shop.glb's walls)
const wallBox = (w, h, d, material) => {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w * WALL_UV[0], uv.getY(i) * Math.max(h, d) * WALL_UV[1]);
  return new THREE.Mesh(geo, material);
};

// Room keys: the shop, the jail, then a home per house ('home<i>' = places.homes[i]) — each its
// own place in the grid
// (the trade shops — townEconomy.js TRADE_SHOPS — far past any home's)
const roomIndex = (key) => (key === 'shop' ? 0 : key === 'jail' ? 1 : /^home\d+$/.test(key) ? 2 + Number(key.slice(4))
  : TRADE_SHOP_KEYS.includes(key) ? TRADE_ROOM_INDEX + TRADE_SHOP_KEYS.indexOf(key)
    : key === 'restaurant' ? RESTAURANT_ROOM_INDEX : -1);
const TRADE_ROOM_INDEX = 900;
const RESTAURANT_ROOM_INDEX = 950;

// A walk across a furnished room (the restaurant — its rows of tables and benches): a grid of
// GRID_CELL m cells over its floor, the walls and every block kept off by GRID_KEEP, searched
// (A*, 8 ways) from one spot to the other and pulled straight where nothing's in the way.
// → route(from, to): the local waypoints after `from`, ending at `to`. The grid's made once.
const GRID_CELL = 0.2;
const GRID_KEEP = 0.24;
function gridRouter(type) {
  const nx = Math.max(1, Math.ceil((type.halfW * 2) / GRID_CELL));
  const nz = Math.max(1, Math.ceil((type.halfD * 2) / GRID_CELL));
  const cx = (i) => -type.halfW + (i + 0.5) * GRID_CELL;
  const cz = (j) => -type.halfD + (j + 0.5) * GRID_CELL;
  let free = null;
  const build = () => {
    free = new Uint8Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) free[j * nx + i] = freeLocal(type, cx(i), cz(j), GRID_KEEP) ? 1 : 0;
  };
  const cellOf = (p) => ({
    i: THREE.MathUtils.clamp(Math.floor((p.x + type.halfW) / GRID_CELL), 0, nx - 1),
    j: THREE.MathUtils.clamp(Math.floor((p.z + type.halfD) / GRID_CELL), 0, nz - 1),
  });
  // (the free cell nearest a spot — one on a bench is next to it)
  const nearestFree = (p) => {
    const { i, j } = cellOf(p);
    for (let r = 0; r < Math.max(nx, nz); r++) {
      let best = -1;
      let bd = Infinity;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const a = i + di;
        const b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz || !free[b * nx + a]) continue;
        const d = (cx(a) - p.x) ** 2 + (cz(b) - p.z) ** 2;
        if (d < bd) { bd = d; best = b * nx + a; }
      }
      if (best >= 0) return best;
    }
    return -1;
  };
  // (a straight walk from a to b stays on free cells)
  const clear = (a, b) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (GRID_CELL * 0.5));
    for (let k = 1; k < n; k++) {
      const { i, j } = cellOf({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
      if (!free[j * nx + i]) return false;
    }
    return true;
  };
  return (from, to) => {
    if (!free) build();
    if (clear(from, to)) return [to];
    const s = nearestFree(from);
    const g = nearestFree(to);
    if (s < 0 || g < 0) return [to];
    const cost = new Float32Array(nx * nz).fill(Infinity);
    const prev = new Int32Array(nx * nz).fill(-1);
    const done = new Uint8Array(nx * nz);
    const open = [s];
    cost[s] = 0;
    const gi = g % nx;
    const gj = Math.floor(g / nx);
    const h = (c) => Math.hypot((c % nx) - gi, Math.floor(c / nx) - gj);
    while (open.length) {
      let bi = 0;
      for (let k = 1; k < open.length; k++) if (cost[open[k]] + h(open[k]) < cost[open[bi]] + h(open[bi])) bi = k;
      const c = open[bi];
      open[bi] = open[open.length - 1];
      open.pop();
      if (c === g) break;
      if (done[c]) continue;
      done[c] = 1;
      const ci = c % nx;
      const cj = Math.floor(c / nx);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const a = ci + di;
        const b = cj + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const k = b * nx + a;
        // (no cutting a corner past a blocked cell)
        if (!free[k] || done[k] || (di && dj && (!free[cj * nx + a] || !free[b * nx + ci]))) continue;
        const nc = cost[c] + (di && dj ? Math.SQRT2 : 1);
        if (nc < cost[k]) { cost[k] = nc; prev[k] = c; open.push(k); }
      }
    }
    if (prev[g] < 0 && g !== s) return [to];
    const cells = [];
    for (let c = g; c >= 0; c = prev[c]) { cells.push({ x: cx(c % nx), z: cz(Math.floor(c / nx)) }); if (c === s) break; }
    cells.reverse();
    cells.push(to);
    // (pulled straight: from each point, on to the furthest one in sight)
    const out = [];
    let at = from;
    let k = 0;
    while (k < cells.length) {
      let far = k;
      for (let m = cells.length - 1; m > k; m--) if (clear(at, cells[m])) { far = m; break; }
      at = cells[far];
      out.push(at);
      k = far + 1;
    }
    return out;
  };
}
const originOf = (index) => ({
  x: ROOMS_ORIGIN.x - (index % ROOM_COLUMNS) * ROOM_SPACING,
  y: ROOMS_ORIGIN.y,
  z: ROOMS_ORIGIN.z - Math.floor(index / ROOM_COLUMNS) * ROOM_SPACING,
});

/**
 * @param {object} ctx
 *  camera, getPlayerPosition() → Vector3, renderer + scene (the doors' captures — none without them)
 */
export function createTownRooms(ctx) {
  const { camera, renderer, scene } = ctx;
  // index → { key, type, origin, root, doorway, windows: [mesh] }
  const rooms = [];
  let night = false;
  // Every room's doorway / windows: one generic outdoors (townPortals.js), its uNight = the town's night level
  const outsideMat = createOutsideMaterial(0);
  let insideKey = null;
  let unregisterHeight = null;
  // The lamp inside + a soft fill (faces turned from the lamp aren't black at night): one pair for
  // every room, in the scene the whole time Town's on and only turned up (and moved to the room)
  // while the player's in one — lights coming and going would recompile every material in the
  // scene (the hitch on first walking into a house)
  const lightRig = new THREE.Group();
  const rigLamp = new THREE.PointLight(0xffe2b0, 0, 18, 0.6);
  const rigFill = new THREE.HemisphereLight(0xffe8c8, 0x5a4030, 0);
  lightRig.add(rigLamp, rigFill);
  const ROOM_LAMP = 4;
  const ROOM_FILL = 0.7;
  const lightRoom = (room) => {
    if (!room) { rigLamp.intensity = 0; rigFill.intensity = 0; return; }
    const { type, origin } = room;
    if (type.placed) rigLamp.position.set(origin.x, origin.y + Math.min(2.4, type.height * 0.62), origin.z);
    else rigLamp.position.set(origin.x, origin.y + type.height * 0.62, origin.z + 0.4);
    lightRig.updateMatrixWorld(true);
    rigLamp.intensity = ROOM_LAMP;
    rigFill.intensity = ROOM_FILL;
  };

  // A room for that key (the shop and the jail are there from the start; townLayout adds the homes)
  const add = (key, typeName) => {
    const index = roomIndex(key);
    if (index < 0) throw new Error(`[Town] bad room key ${key}`);
    rooms[index] ??= {
      key, type: ROOM_TYPES[typeName], typeName, origin: originOf(index), root: null, doorway: null, windows: [],
      loaded: false, outMat: null, portal: null, panes: [], cube: null, capturedAt: -Infinity, capturedNight: null,
    };
    return rooms[index];
  };
  add('shop', 'shop');
  add('jail', 'jail');
  const get = (key) => rooms[roomIndex(key)] ?? null;

  // A walk-in house as a home: its room is the house (src/environment/walkInHouses.js), its type
  // its own (the size, the doorway, the bed / table / chest as blocks); as the shop (typeName
  // 'shop'): its shop_ props in, the layout from its tables (null: it has none — no shop)
  const placedRooms = [];
  const addPlaced = (key, house, typeName = 'home') => {
    const index = roomIndex(key);
    if (index < 0) throw new Error(`[Town] bad room key ${key}`);
    if (typeName === 'shop') return addPlacedShop(key, index, house);
    if (typeName === 'restaurant') return addPlacedRestaurant(key, index, house);
    if (rooms[index]) return rooms[index];
    const bed = house.pieces.bed;
    const chest = bed ? placedChest(house, bed) : null;
    if (chest) house.blocks.push(chest);
    const type = {
      placed: true,
      halfW: house.halfW, halfD: house.halfD, notches: house.notches, height: house.cameraTop,
      door: { x: house.door.x, halfW: house.door.halfW, h: house.door.h, back: 0 },
      blocks: [bed, house.pieces.table, ...house.blocks].filter(Boolean),   // (house.blocks: its other props, the chest)
      chest, bed,
      route: (from, to) => shapeRoute(house, from, to, WALL_MARGIN),   // (round a T's corners)
    };
    const room = {
      key, type, typeName: 'home', origin: { ...house.origin }, house, root: null, doorway: null, windows: [],
      loaded: true, outMat: null, portal: null, panes: [], cube: null, capturedAt: -Infinity, capturedNight: null,
    };
    rooms[index] = room;
    placedRooms.push(room);
    return room;
  };
  const addPlacedShop = (key, index, house) => {
    if (rooms[index]?.type.placed) return rooms[index];
    if (rooms[index]?.root) return null;   // (the old room's built already)
    const shop = setWalkInShop(house, true);
    const layout = shop ? placedShopLayout(house, shop) : null;
    if (!layout) { setWalkInShop(house, false); return null; }
    // (the mystery chest walked round too — kept in the house's shop blocks; the weaponsmith's only)
    if (key === 'shop' && !shop.blocks.includes(shop.chestBlock)) {
      shop.chestBlock = layout.chestBlock;
      shop.blocks.push(shop.chestBlock);
    }
    const type = {
      placed: true, shop: layout,
      halfW: house.halfW, halfD: house.halfD, notches: house.notches, height: house.cameraTop,
      door: { x: house.door.x, halfW: house.door.halfW, h: house.door.h, back: 0 },
      blocks: shop.blocks,
      chest: null, bed: null,
      route: (from, to) => shapeRoute(house, from, to, WALL_MARGIN),
    };
    const room = {
      key, type, typeName: 'shop', origin: { ...house.origin }, house, root: null, doorway: null, windows: [],
      loaded: true, outMat: null, portal: null, panes: [], cube: null, capturedAt: -Infinity, capturedNight: null,
    };
    rooms[index] = room;
    placedRooms.push(room);
    return room;
  };
  // The restaurant (src/town/townRestaurant.js): the house as it is — its tables and benches walked
  // round (the player: walkInHouses.js; townsfolk: the grid — gridRouter), `extraBlocks` too (its
  // cooking fire — local boxes)
  const addPlacedRestaurant = (key, index, house, extraBlocks = []) => {
    if (rooms[index]) return rooms[index];
    const type = {
      placed: true,
      halfW: house.halfW, halfD: house.halfD, notches: house.notches, height: house.cameraTop,
      door: { x: house.door.x, halfW: house.door.halfW, h: house.door.h, back: 0 },
      blocks: [house.pieces.table, house.pieces.bench, house.pieces.bed, ...house.blocks, ...extraBlocks].filter(Boolean),
      chest: null, bed: null,
    };
    type.route = gridRouter(type);
    const room = {
      key, type, typeName: 'restaurant', origin: { ...house.origin }, house, root: null, doorway: null, windows: [],
      loaded: true, outMat: null, portal: null, panes: [], cube: null, capturedAt: -Infinity, capturedNight: null,
    };
    rooms[index] = room;
    placedRooms.push(room);
    return room;
  };
  // (something more to walk round in a placed room — local box: the restaurant's fire)
  const addBlock = (key, box) => {
    const r = get(key);
    if (!r?.type.placed) return;
    r.type.blocks.push(box);
    if (r.typeName === 'restaurant') r.type.route = gridRouter(r.type);
  };
  // Where things are in a shop (townShopLayout.js): the walk-in house's, else the old room's
  // (a trade shop's — townEconomy.js TRADE_SHOPS: null till it's one)
  const shopLayout = (key = 'shop') => get(key)?.type.shop ?? (key === 'shop' ? ROOM_SHOP_LAYOUT : null);
  // The chest at the foot of a placed home's bed (local box; CHEST_FRONT's like: `front`)
  const placedChest = (house, bed) => {
    const { foot } = bedAxes(bed);
    const len = bed.alongX ? bed.x1 - bed.x0 : bed.z1 - bed.z0;
    const c = { x: bed.cx + foot.x * (len / 2 + PLACED_CHEST.gap + PLACED_CHEST.d / 2), z: bed.cz + foot.z * (len / 2 + PLACED_CHEST.gap + PLACED_CHEST.d / 2) };
    const hx = (bed.alongX ? PLACED_CHEST.d : PLACED_CHEST.w) / 2;
    const hz = (bed.alongX ? PLACED_CHEST.w : PLACED_CHEST.d) / 2;
    // (in from the walls)
    c.x = THREE.MathUtils.clamp(c.x, -house.halfW + hx + 0.05, house.halfW - hx - 0.05);
    c.z = THREE.MathUtils.clamp(c.z, -house.halfD + hz + 0.05, house.halfD - hz - 0.05);
    if (house.notches?.length) Object.assign(c, clampToShape(house, c.x, c.z, Math.max(hx, hz) + 0.05));
    // (in front of it, on the side away from the bed)
    const out = PLACED_CHEST.d / 2 + 0.5;
    const front = { x: c.x + foot.x * out, z: c.z + foot.z * out };
    return { x0: c.x - hx, x1: c.x + hx, z0: c.z - hz, z1: c.z + hz, top: PLACED_CHEST.top, front };
  };
  // A placed home's bed: the way to its foot (away from the nearer wall at its ends) and across
  // it, toward the room's middle (local unit vectors)
  const bedAxes = (bed) => {
    const ax = bed.alongX ? { x: 1, z: 0 } : { x: 0, z: 1 };
    // (the head against the wall it's nearer to: the room's middle is past its foot)
    const c = bed.alongX ? bed.cx : bed.cz;
    const sign = c > 0 ? -1 : 1;
    const foot = { x: ax.x * sign, z: ax.z * sign };
    const acrossC = bed.alongX ? bed.cz : bed.cx;
    const across = bed.alongX ? { x: 0, z: acrossC > 0 ? -1 : 1 } : { x: acrossC > 0 ? -1 : 1, z: 0 };
    return { foot, across };
  };
  const isPlaced = (key) => !!get(key)?.type.placed;

  // ── Where the rooms are (world) ──
  const toWorld = (key, p) => {
    const r = get(key);
    if (r.house) return r.house.toWorld(p.x, p.z);
    const o = r.origin;
    return { x: o.x + p.x, z: o.z + p.z };
  };
  const toLocal = (key, x, z) => {
    const r = get(key);
    if (r.house) return r.house.toLocal(x, z);
    const o = r.origin;
    return { x: x - o.x, z: z - o.z };
  };
  // The placed home (x, z) is within the walls of (not a ruin), or null; with a height `y`, only
  // with feet on its floor (on its roof isn't in it)
  const placedAt = (x, z, y) => {
    for (const r of placedRooms) {
      if (r.house.gone) continue;
      if (Number.isFinite(y) && y > r.origin.y + PLACED_INSIDE_TOP) continue;
      const l = r.house.toLocal(x, z);
      if (inShape(r.type, l.x, l.z)) return r;
    }
    return null;
  };
  // Its floor there (the map's own — the roof's over it): Town's ground for the townsfolk
  const placedFloorAt = (x, z) => placedAt(x, z)?.origin.y;
  // The room whose grid place (x, z) is in (a room's grid place is far bigger than the room)
  const near = (x, z) => {
    const col = Math.round((ROOMS_ORIGIN.x - x) / ROOM_SPACING);
    const row = Math.round((ROOMS_ORIGIN.z - z) / ROOM_SPACING);
    if (col < 0 || col >= ROOM_COLUMNS || row < 0) return null;
    return rooms[row * ROOM_COLUMNS + col] ?? null;
  };
  // The room (x, z) is in (a little round it too — a placed one: within its walls), or null
  // (`y`, optional: a placed home only with feet on its floor — the player on its roof isn't in it)
  const roomAt = (x, z, y) => {
    if (placedRooms.length) {
      const p = placedAt(x, z, y);
      if (p) return p.key;
    }
    const r = near(x, z);
    if (!r) return null;
    return Math.abs(x - r.origin.x) < r.type.halfW + 0.5 && Math.abs(z - r.origin.z) < r.type.halfD + 0.5 ? r.key : null;
  };
  const kindAt = (x, z) => { const key = roomAt(x, z); return key ? get(key).typeName : null; };
  // (the floor is the ground there)
  const floorHeight = (x, z) => {
    const r = near(x, z);
    if (!r) return undefined;
    const { halfW, halfD } = r.type;
    return Math.abs(x - r.origin.x) < halfW + HEIGHT_MARGIN && Math.abs(z - r.origin.z) < halfD + HEIGHT_MARGIN ? r.origin.y : undefined;
  };
  const isFree = (x, z) => {
    const key = roomAt(x, z);
    if (!key) return false;
    const l = toLocal(key, x, z);
    return freeLocal(get(key).type, l.x, l.z);
  };
  const doorInside = (key) => toWorld(key, doorInsideLocal(get(key).type));
  // Townsfolk inside a room: the waypoints from (x0, z0) to (x1, z1) (both in that room; world)
  const roomPath = (key, x0, z0, x1, z1) => {
    const { type } = get(key);
    const l = toLocal(key, x1, z1);
    const to = clampLocal(type, l.x, l.z);
    return type.route(toLocal(key, x0, z0), to).map((p) => toWorld(key, p));
  };
  // A free spot within r of (x, z) in that room (world)
  const spotNear = (key, x, z, r) => {
    for (let k = 0; k < 12; k++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * r;
      const tx = x + Math.sin(a) * d;
      const tz = z + Math.cos(a) * d;
      if (isFree(tx, tz)) return { x: tx, z: tz };
    }
    return { x, z };
  };
  // A home: by the bed (turning in), or anywhere on its floor (pottering about)
  const bedside = (key) => {
    const { type, house } = get(key);
    if (type.placed && type.bed) {
      const bed = type.bed;
      const { across } = bedAxes(bed);
      const w = (bed.alongX ? bed.z1 - bed.z0 : bed.x1 - bed.x0) / 2 + PLACED_BEDSIDE_OUT;
      const b = toWorld(key, { x: bed.cx + across.x * w, z: bed.cz + across.z * w });
      return spotNear(key, b.x, b.z, 0.3);
    }
    if (type.placed) return somewhereIn(key);
    const b = toWorld(key, BEDSIDE);
    return spotNear(key, b.x, b.z, 0.5);
  };
  const somewhereIn = (key) => {
    const { type } = get(key);
    const c = toWorld(key, { x: 0, z: 0 });
    return spotNear(key, c.x, c.z, Math.min(type.halfW, type.halfD));
  };
  // The k-th sleeper's place in a home (world, its y the body's)
  const sleepPose = (key, k) => {
    const { type, house, origin } = get(key);
    if (type.placed && type.bed) {
      // (on the bed side by side, feet by its foot, the head toward its head; past two, beside it)
      const bed = type.bed;
      const { foot, across } = bedAxes(bed);
      const len = bed.alongX ? bed.x1 - bed.x0 : bed.z1 - bed.z0;
      const wid = bed.alongX ? bed.z1 - bed.z0 : bed.x1 - bed.x0;
      const slot = k % 4;
      const onBed = slot < 2;
      const off = onBed ? (slot === 0 ? -PLACED_SLEEP_GAP : PLACED_SLEEP_GAP) : wid / 2 + 0.4 + (slot - 2) * 0.7;
      const along = len / 2 - PLACED_FEET_IN;
      const l = { x: bed.cx + foot.x * along + across.x * off, z: bed.cz + foot.z * along + across.z * off };
      const w = toWorld(key, l);
      const yaw = Math.atan2(-foot.x, -foot.z) + Math.PI + house.yaw;
      return { x: w.x, y: origin.y + (onBed ? bed.top + 0.13 : 0.13), z: w.z, yaw };
    }
    if (type.placed) {
      // (no bed — a shopkeeper over their shop: on the floor in the middle, side by side)
      const w = toWorld(key, { x: ((k % 3) - 1) * 0.7, z: 0 });
      return { x: w.x, y: origin.y + 0.13, z: w.z, yaw: house.yaw };
    }
    const s = SLEEP_SLOTS[k % SLEEP_SLOTS.length];
    const w = toWorld(key, s);
    return { x: w.x, y: get(key).origin.y + s.y, z: w.z, yaw: SLEEP_YAW };
  };
  // In front of a home's chest (world), or null (a shop)
  const chestSpot = (key) => {
    const chest = get(key)?.type.chest;
    if (!chest) return null;
    return toWorld(key, chest.front ?? CHEST_FRONT);
  };
  // The jail (world): the prisoner's spot in the cell, behind the sheriff's desk
  const jailSpots = () => ({ cell: toWorld('jail', CELL_SPOT), office: toWorld('jail', OFFICE) });
  // The positionConstraint while the player's locked in the cell
  const constrainToCell = (controls) => {
    const l = toLocal('jail', controls.playerX, controls.playerZ);
    if (Math.hypot(l.x, l.z) > 30) return;
    const w = toWorld('jail', {
      x: THREE.MathUtils.clamp(l.x, CELL_FREE.x0, CELL_FREE.x1),
      z: THREE.MathUtils.clamp(l.z, CELL_FREE.z0, CELL_FREE.z1),
    });
    controls.playerX = w.x;
    controls.playerZ = w.z;
  };
  // Just out of the cell's door (world): where a prisoner set free stands
  const outsideCell = () => toWorld('jail', { x: (CELL_DOOR.x0 + CELL_DOOR.x1) / 2, z: CELL.z1 + 0.7 });
  // The cell door's group (swung open / shut — townMode.js), once the jail's built
  const cellDoor = () => get('jail')?.cellDoor ?? null;
  // The player controls' positionConstraint while inside: on the floor, off the counters / bed
  // (the room they're in — setInside: a long frame's step may land past its walls; a teleport
  // far away — knocked out, the game's own — isn't pulled back)
  const constrainPlayer = (controls) => {
    const key = insideKey;
    if (!key) return;
    const { type, origin } = get(key);
    if (Math.hypot(controls.playerX - origin.x, controls.playerZ - origin.z) > 30) return;
    const l = toLocal(key, controls.playerX, controls.playerZ);
    // (the doorway: let them step into it — leaving is townTrade's; out of a placed home's
    // they just walk)
    const inDoor = Math.abs(l.x - type.door.x) < type.door.halfW - 0.15 && l.z > type.halfD - 1.2;
    if (inDoor && type.placed) return;
    if (type.placed && controls.playerY > origin.y + PLACED_INSIDE_TOP) return;   // (up on its roof)
    const c = inDoor ? { x: l.x, z: Math.min(l.z, type.halfD - 0.1) } : clampLocal(type, l.x, l.z);
    const w = toWorld(key, c);
    controls.playerX = w.x;
    controls.playerZ = w.z;
  };
  // Walked out through the doorway (the room's key), or null
  const leftThroughDoor = (x, z) => {
    const key = roomAt(x, z);
    if (!key) return null;
    const { type } = get(key);
    if (type.placed) return null; // (walked out of)
    const l = toLocal(key, x, z);
    return l.z > type.halfD - DOOR_EXIT_IN && Math.abs(l.x - type.door.x) < type.door.halfW ? key : null;
  };

  // ── Build: a room's shell (its model, the walls it lacks, a lamp, the doorway / windows' light) ──
  // → the room's root (room-local), for what goes in it (townStalls.js: the shops' counters)
  const build = (group, key) => {
    const room = get(key);
    if (room.root) return room.root;
    const { type, origin } = room;
    if (type.placed) {
      // (the house is the room: just what Town adds to it — the chest — in its frame, always drawn)
      const root = new THREE.Group();
      root.position.set(origin.x, origin.y, origin.z);
      root.rotation.y = room.house.yaw;
      group.add(root);
      room.root = root;
      if (type.chest) root.add(makeChest(type.chest));
      return root;
    }
    const root = new THREE.Group();
    root.position.set(origin.x, origin.y, origin.z);
    root.visible = insideKey === key;
    group.add(root);
    room.root = root;

    // (its light: the shared lightRig, while the player's in it — setInside)
    // The doorway: the outdoors (sky + grass — the shared outsideMat, dimmed at night)
    room.outMat = outsideMat;
    room.windowMat = outsideMat;
    syncPortal(room);
    const doorway = new THREE.Mesh(new THREE.PlaneGeometry(type.door.halfW * 2 + BACKDROP_PAD * 2, type.door.h + BACKDROP_PAD * 2), room.outMat);
    doorway.position.set(type.door.x, type.door.h / 2, type.halfD + type.door.back);
    doorway.rotation.y = Math.PI;
    root.add(doorway);
    room.doorway = doorway;

    if (type.chest) root.add(makeChest(type.chest));
    if (type.cell) {
      const cell = makeCell(type.cell);
      root.add(cell.group);
      room.cellDoor = cell.door;
    }
    if (type.desk) root.add(makeDesk(type.desk));

    type.load().then((model) => {
      const shell = new THREE.Group();
      model.position.set(0, -MODEL_FLOOR_Y, 0);
      shell.add(model);
      root.add(shell);
      // The walls: the mesh that's taller than a counter (its material dresses the front wall /
      // ceiling); the walls' and the floor's faces point out of the room (seen from inside
      // they'd be culled): two-sided; the counters / the bed (closed shapes) cast shadows
      let wallMat = null;
      const panes = [];
      shell.updateMatrixWorld(true);
      model.traverse((m) => {
        if (!m.isMesh) return;
        if (type.hide?.test(m.name)) { m.visible = false; return; }
        if (type.windows?.test(m.name)) { m.material.side = THREE.DoubleSide; panes.push(m); return; }
        const size = new THREE.Box3().setFromObject(m).getSize(_v);
        if (size.y > 2 || size.y < 0.1) m.material.side = THREE.DoubleSide;
        if (size.y > 2) wallMat ??= m.material;
        else if (size.y >= 0.1) m.castShadow = true;
      });
      // Behind each window pane, the sky (the room's under the map: the real outside isn't there)
      const toRoom = new THREE.Matrix4().copy(root.matrixWorld).invert();
      for (const pane of panes) {
        const box = new THREE.Box3().setFromObject(pane).applyMatrix4(toRoom);
        const c = box.getCenter(new THREE.Vector3());
        const s = box.getSize(new THREE.Vector3());
        const onX = s.x < s.z; // (in a side wall)
        const sign = Math.sign(onX ? c.x : c.z) || 1;
        const sky = new THREE.Mesh(new THREE.PlaneGeometry((onX ? s.z : s.x) + BACKDROP_PAD * 2, s.y + BACKDROP_PAD * 2), room.windowMat);
        sky.position.copy(c);
        if (onX) sky.position.x += sign * WINDOW_BACK;
        else sky.position.z += sign * WINDOW_BACK;
        // (facing into the room)
        sky.rotation.y = onX ? (sign > 0 ? -Math.PI / 2 : Math.PI / 2) : (sign > 0 ? Math.PI : 0);
        root.add(sky);
        room.windows.push(sky);
      }
      if (type.frontWall) {
        wallMat ??= new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 1, metalness: 0, side: THREE.DoubleSide });
        const { halfW, halfD, height } = type;
        const { halfW: doorHalfW, h: doorH } = type.door;
        const t = 0.12;
        const side = halfW - doorHalfW;
        for (const sx of [-1, 1]) {
          const part = wallBox(side, height, t, wallMat);
          part.position.set(sx * (doorHalfW + side / 2), height / 2, halfD + t / 2);
          part.receiveShadow = true;
          root.add(part);
        }
        const lintel = wallBox(doorHalfW * 2, height - doorH, t, wallMat);
        lintel.position.set(0, doorH + (height - doorH) / 2, halfD + t / 2);
        root.add(lintel);
        const ceiling = wallBox(halfW * 2 + t * 2, t, halfD * 2 + t * 2, wallMat);
        ceiling.position.set(0, height + t / 2, 0);
        root.add(ceiling);
      }
      room.loaded = true;
    }).catch((e) => console.warn(`[Town] ${key} room failed to load:`, e));
    return root;
  };

  // ── Seeing through the doors (townPortals.js) ──
  // A room's door outside (townLayout.js): the doorway in the house's wall (x, z — where the pane
  // stands), its threshold (y), the ground at the door spot (ground), the way out (yaw), the door spot outside (door) and whether a
  // pane goes in it (pane: a house's door; a door on an open spot has none); `group` = the layout's
  const setDoor = (key, { x, z, y, ground = y, yaw, door, pane, size = null, group }) => {
    const room = get(key);
    if (!room || room.type.placed) return; // (a placed home's doorway is open: its inside's seen)
    const w = size?.w ?? PORTAL_PANE.w;
    const h = size?.h ?? PORTAL_PANE.h;
    room.portal = { x, z, y, ground, yaw, door, w, h };
    syncPortal(room);
    if (!pane || !renderer) return;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0), paneMat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    mesh.renderOrder = 1;
    group.add(mesh);
    room.panes.push(mesh);
    room.interiorMat ??= createInteriorMaterial();
    room.interiorMat.uniforms.uArch.value = size?.arch ? h / w : 0;
    syncPortal(room);
  };
  // The faint gold pane where a door's room isn't captured (yet / too far)
  const paneMat = new THREE.MeshBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
  // The two doors' transform (world outside → the room, fitted so the pane's height is the room's
  // doorway's) and the captures' places, into the materials
  const _fh = new THREE.Matrix4();
  const _fr = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const syncPortal = (room) => {
    const P = room.portal;
    if (!P) return;
    const { type, origin } = room;
    const s = type.door.h / P.h;
    _fh.compose(_v.set(P.x, P.y, P.z), _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), P.yaw), new THREE.Vector3(1, 1, 1));
    _fr.compose(_v.set(origin.x + type.door.x, origin.y, origin.z + type.halfD), _q.identity(), new THREE.Vector3(s, s, s));
    const toRoom = _fr.clone().multiply(_fh.clone().invert());
    room.toRoom = toRoom;
    const im = room.interiorMat;
    if (im) {
      im.uniforms.uToRoom.value.copy(toRoom);
      im.uniforms.uBoxMin.value.set(origin.x - type.halfW, origin.y, origin.z - type.halfD);
      im.uniforms.uBoxMax.value.set(origin.x + type.halfW, origin.y + type.height, origin.z + type.halfD);
      im.uniforms.uProbe.value.set(origin.x, origin.y + PORTAL_PROBE_Y, origin.z);
    }
  };
  const showInterior = (room, on) => {
    for (const m of room.panes) m.material = on ? room.interiorMat : paneMat;
  };
  const dropCube = (room) => {
    if (!room.cube) return;
    room.cube.dispose();
    room.cube = null;
    if (room.interiorMat) useCapture(room.interiorMat, null);
    room.capturedAt = -Infinity;
    showInterior(room, false);
  };
  // A room captured into its cube: only it (its meshes and the scene's own lights on PORTAL_LAYER
  // meanwhile), lit as if the player were in it
  const captureRoom = (room) => {
    room.cube ??= createCubeCapture(PORTAL_CUBE_SIZE);
    const { root, origin } = room;
    const lights = scene.children.filter((o) => o.isLight);
    const tagged = [];
    const tag = (o) => { if (!o.layers.isEnabled(PORTAL_LAYER)) { o.layers.enable(PORTAL_LAYER); tagged.push(o); } };
    root.traverse(tag);
    lightRig.traverse(tag);
    for (const l of lights) tag(l);
    const wasRoot = root.visible;
    root.visible = true;
    lightRoom(room);
    room.cube.position.set(origin.x, origin.y + PORTAL_PROBE_Y, origin.z);
    try {
      renderCubeFaces(renderer, scene, room.cube, 0, 6, { layer: PORTAL_LAYER });
    } finally {
      root.visible = wasRoot;
      lightRoom(insideKey ? get(insideKey) : null);
      for (const o of tagged) o.layers.disable(PORTAL_LAYER);
    }
    useCapture(room.interiorMat, room.cube);
    room.capturedAt = performance.now() / 1000;
    room.capturedNight = night;
    showInterior(room, true);
  };

  // Each frame (townMode.js): the night level into the outdoors seen from inside; outside, the
  // room captures that are due — at most one a frame (the nearest due)
  // A door the player can't walk through now (locked for the night, for sale, another's, the shop
  // shut — townHomes.js doorAccess, `isOpen`) shows no pane: just the house's own door
  const setPaneShown = (room, on) => {
    if (room.paneShown === on) return;
    room.paneShown = on;
    for (const m of room.panes) m.visible = on;
    if (!on) dropCube(room);
  };
  const updatePortals = (level = 0, isOpen = null) => {
    if (!renderer || !unregisterHeight) return;
    outsideMat.uniforms.uNight.value = THREE.MathUtils.clamp(level, 0, 1);
    if (insideKey) return;
    const now = performance.now() / 1000;
    const p = ctx.getPlayerPosition();
    let due = null;
    let dueD = Infinity;
    let held = 0;
    for (const r of rooms) {
      if (!r?.panes.length) continue;
      setPaneShown(r, !isOpen || isOpen(r.key) !== false);
      if (!r.paneShown) continue;
      const d = Math.hypot(r.portal.x - p.x, r.portal.z - p.z);
      r.portalDist = d;
      if (r.cube) held += 1;
      if (d > PORTAL_DIST || !r.loaded) continue;
      if (r.cube && now - r.capturedAt < PORTAL_REFRESH_S && r.capturedNight === night) continue;
      if (d < dueD) { due = r; dueD = d; }
    }
    if (!due) return;
    if (!due.cube && held >= PORTAL_MAX_CUBES) {
      // (let go of the furthest one, if it's further than this one — none: wait)
      let far = null;
      for (const r of rooms) if (r?.cube && (!far || r.portalDist > far.portalDist)) far = r;
      if (!far || far.portalDist <= dueD) return;
      dropCube(far);
    }
    captureRoom(due);
  };
  const releasePortals = () => {
    for (const r of rooms) if (r) dropCube(r);
  };

  // The follow camera inside a room: kept within its walls and under the ceiling (squeezed
  // in, it rises — looking down on the player)
  const clampCamera = () => {
    const p = ctx.getPlayerPosition();
    const key = roomAt(p.x, p.z);
    if (!key) return;
    const { type, origin } = get(key);
    if (type.placed) return; // (src/environment/walkInHouses.js keeps it in, every mode)
    const l = toLocal(key, camera.position.x, camera.position.z);
    const m = WALL_MARGIN + 0.1;
    const cx = THREE.MathUtils.clamp(l.x, -type.halfW + m, type.halfW - m);
    const cz = THREE.MathUtils.clamp(l.z, -type.halfD + m, type.halfD - m);
    const lost = Math.hypot(l.x - cx, l.z - cz);
    const top = origin.y + type.height - CAMERA_CEILING_GAP;
    if (lost < 1e-4 && camera.position.y <= top) return;
    camera.position.set(origin.x + cx, Math.min(top, camera.position.y + lost * 0.7), origin.z + cz);
    camera.lookAt(_v.set(p.x, p.y + 0.75, p.z));
    camera.updateMatrixWorld();
  };

  // The player's in that room (or none): it's drawn and lit, the others aren't
  const setInside = (key) => {
    insideKey = key;
    for (const r of rooms) {
      if (!r?.root) continue;
      r.root.visible = r.key === key || (r.type.placed && !r.house.gone);
    }
    lightRoom(key ? get(key) : null);
  };
  const setNight = (on) => {
    night = !!on;
  };
  const setActive = (on) => {
    // (a walk-in house that's the shop: a shop only while Town's on)
    for (const r of placedRooms) if (r.typeName === 'shop') setWalkInShop(r.house, on);
    if (on) {
      unregisterHeight ??= registerTerrainHeightOverride(floorHeight);
      scene?.add(lightRig);
    } else {
      unregisterHeight?.();
      unregisterHeight = null;
      setInside(null);
      releasePortals();
      lightRig.removeFromParent();
      for (const r of placedRooms) setWalkInDoorShut(r.house, false);   // (open again outside Town)
      doorsAt = -Infinity;
    }
  };

  // A ruin's placed home: nothing of it drawn (its walls are gone — walkInHouses' `gone`)
  const syncPlaced = () => {
    for (const r of placedRooms) if (r.root) r.root.visible = !r.house.gone;
  };
  // Placed homes' doors (the door leaf — door.glb in the doorway): shut while `shutOf(key)`
  // (townMode.js: locked up for the night), looked at every PLACED_DOOR_CHECK_MS
  let doorsAt = -Infinity;
  const updatePlacedDoors = (shutOf) => {
    const now = performance.now();
    if (now - doorsAt < PLACED_DOOR_CHECK_MS) return;
    doorsAt = now;
    for (const r of placedRooms) setWalkInDoorShut(r.house, !r.house.gone && !!shutOf(r.key));
  };
  // (x, z) within that placed home's walls, a ruin or not
  const withinWalls = (key, x, z) => {
    const r = get(key);
    if (!r?.type.placed) return false;
    const l = r.house.toLocal(x, z);
    return inShape(r.type, l.x, l.z);
  };
  // A world point (a Vector3 — the shop's camera) kept within a placed room's walls and under its
  // roof (`margin` m in); a room under the map: as is
  const clampInside = (key, v, margin = 0.2) => {
    const r = get(key);
    if (!r?.type.placed) return v;
    const l = r.house.toLocal(v.x, v.z);
    const c = clampToShape(r.type, l.x, l.z, margin);
    const w = r.house.toWorld(c.x, c.z);
    v.x = w.x;
    v.z = w.z;
    v.y = Math.min(v.y, r.origin.y + r.type.height - margin);
    return v;
  };
  // The placed home a walk-in house is (its key), or null
  const placedKeyOf = (house) => placedRooms.find((r) => r.house === house)?.key ?? null;

  return {
    PLACED_DOOR_OPEN_DIST, add, addBlock, addPlaced, isPlaced, placedKeyOf, shopLayout, clampInside, placedFloorAt, syncPlaced, updatePlacedDoors, withinWalls, build, get, toWorld, toLocal,
    roomAt, kindAt, isFree, doorInside, roomPath, spotNear, bedside, somewhereIn, sleepPose, chestSpot,
    jailSpots, constrainToCell, outsideCell, cellDoor,
    constrainPlayer, leftThroughDoor, clampCamera,
    setInside, setNight, setActive,
    setDoor, updatePortals,
    portalDebug: () => ({ outsideMat, rooms }),
    inside: () => insideKey,
  };
}
