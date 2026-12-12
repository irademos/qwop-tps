// Town: where things are in the shop (room-local metres: the middle of the floor at the origin,
// the doorway at +Z) — its counters, the weaponsmith's gear on them, where he and his customers
// stand, the selling spots, the mystery chest, the sign and the camera's view of it. One shape
// for both shops:
//   • a walk-in house made the shop (placedShopLayout — house.glb's shop_ tables: townRooms.js
//     addPlaced(…, 'shop'), src/environment/walkInHouses.js setWalkInShop): the longest run of
//     tables (end to end) is the weaponsmith's counter, every other table a selling spot, and the
//     storefront counter outside (shop_counter) one more;
//   • the old shop room under the map (ROOM_SHOP_LAYOUT — shop.glb's three counters), only when
//     the map has no walk-in house to spare.
// What's on the counters / the buy card is townStalls.js; the selling spots' trade townMarket.js.
//
// A counter: { x0, x1, z0, z1, top, alongX, facing: [x, z] (the side its customers stand on),
// yaw (turns a thing's front that way) }. A thing on it: { counter, along } — `along` the room
// coordinate along its length (x when alongX, else z).

// ── The old shop room (shop.glb) ──
// Its counters as boxes: the side the customers stand on (facing), the yaw that turns a thing's
// front that way, the top
export const COUNTERS = {
  left: { x0: -2.528, x1: -1.701, z0: -1.801, z1: 3.028, top: 0.633, facing: [1, 0], yaw: Math.PI / 2, alongX: false },
  right: { x0: 1.543, x1: 2.370, z0: -1.738, z1: 3.091, top: 0.624, facing: [-1, 0], yaw: -Math.PI / 2, alongX: false },
  back: { x0: -2.202, x1: 1.969, z0: -3.543, z1: -2.717, top: 0.678, facing: [0, 1], yaw: 0, alongX: true },
};
const ROOM_BEHIND_Z = -3.95;          // behind the back counter (the shopkeeper)
const ROOM_GEAR_ALONG = [-1.75, -1.05, -0.3, 0.4, 1.0, 1.6];   // the weaponsmith's things on the back counter (x)
// The selling spots: three along each side counter (room z of its middle); the seller stands just
// off the counter's front facing into the room (the counters are against the walls, no room
// behind), a customer in front of them
const ROOM_SPOT_ALONG = [-1.0, 0.65, 2.3];
const ROOM_KEEPER_OFF = 0.38;
const ROOM_CUSTOMER_OFF = 1.25;
const roomCounterSpot = { x: 0, z: -2.3 };
export const ROOM_SHOP_LAYOUT = {
  counters: COUNTERS,
  gear: (n) => Array.from({ length: n }, (_, i) => ({ counter: 'back', along: ROOM_GEAR_ALONG[i % ROOM_GEAR_ALONG.length] })),
  spots: {
    merchant: { x: -0.2, z: ROOM_BEHIND_Z },
    customer: { x: 0, z: -2.2 },
    counter: roomCounterSpot,           // in front of the back counter (the buttons / market panel)
  },
  sellSpots: ['left', 'right'].flatMap((counter) => ROOM_SPOT_ALONG.map((along, k) => {
    const c = COUNTERS[counter];
    const front = counter === 'left' ? c.x1 : c.x0;
    const dir = counter === 'left' ? 1 : -1;
    return {
      key: `shop${counter === 'left' ? 'L' : 'R'}${k}`, counter, along, dir,
      keeper: { x: front + dir * ROOM_KEEPER_OFF, z: along },
      customer: { x: front + dir * (ROOM_KEEPER_OFF + ROOM_CUSTOMER_OFF), z: along },
      center: { x: (c.x0 + c.x1) / 2, z: along },
    };
  })),
  chest: { x: -2.45, z: 3.85, yaw: Math.PI / 2 - 0.25, size: null },
  sign: { x: 0, y: 2.0, z: (COUNTERS.back.z0 + COUNTERS.back.z1) / 2 - 0.3, height: 0.3 },
  // (the back counter from the middle of the room: halfW / halfH [compact, wide])
  view: { target: { x: 0, y: COUNTERS.back.top + 0.25, z: (COUNTERS.back.z0 + COUNTERS.back.z1) / 2 }, dir: { x: 0, y: 0.5, z: 1 }, halfW: [1.4, 2.3], halfH: [0.6, 0.9], min: 2.2, max: 6.4 },
  // (townsfolk browsing: somewhere in the shop, looking at the side counters)
  browse: { at: { x: 0, z: roomCounterSpot.z + 1.6 }, r: 1.8, face: (to) => ({ x: to.x + (to.x < 0 ? -3 : 3), z: to.z }) },
  itemScale: 1,
};

// ── A walk-in house as the shop ──
const RUN_GAP = 0.4;        // m between two tables' ends that still makes them one counter
const RUN_ALIGN = 0.15;     // m their middles may be off each other across it
const KEEPER_OFF = 0.35;    // m off a counter's front: its seller / the weaponsmith
const CUSTOMER_OFF = 0.75;  // m further on: their customer
const CLEAR = 0.3;          // m a standing spot keeps off the walls, the tables and the other spots' people
const SPOT_APART = 0.65;    // m between two people's spots
const CHEST_SIZE = 0.55;    // m — the mystery chest's footprint (scaled to it)
const CHEST_IN = 0.5;       // m in from the walls
const ITEM_SCALE = 0.6;     // the things on the tables (small tables)

const boxDist = (b, p) => Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.z0 - p.z, 0, p.z - b.z1));
const unionBox = (list) => ({
  x0: Math.min(...list.map((b) => b.x0)), x1: Math.max(...list.map((b) => b.x1)),
  z0: Math.min(...list.map((b) => b.z0)), z1: Math.max(...list.map((b) => b.z1)),
  top: Math.max(...list.map((b) => b.top)),
});
const lengthOf = (b, alongX) => (alongX ? b.x1 - b.x0 : b.z1 - b.z0);
const midOf = (b, alongX) => (alongX ? (b.x0 + b.x1) / 2 : (b.z0 + b.z1) / 2);
const acrossOf = (b, alongX) => (alongX ? (b.z0 + b.z1) / 2 : (b.x0 + b.x1) / 2);

/**
 * The shop's layout in a walk-in house (setWalkInShop's `shop`: its tables' and storefront
 * counter's footprints, local), or null (no tables).
 */
export function placedShopLayout(house, shop) {
  const tables = (shop?.tables ?? []).map((t, i) => ({ ...t, id: `t${i}` }));
  if (!tables.length) return null;
  const { halfW, halfD } = house;
  // Tables end to end along the same line are one counter (a run)
  const runOf = tables.map((_, i) => i);
  const find = (i) => (runOf[i] === i ? i : (runOf[i] = find(runOf[i])));
  for (let i = 0; i < tables.length; i++) {
    for (let j = i + 1; j < tables.length; j++) {
      const a = tables[i];
      const b = tables[j];
      if (a.alongX !== b.alongX || Math.abs(acrossOf(a, a.alongX) - acrossOf(b, a.alongX)) > RUN_ALIGN) continue;
      const gap = a.alongX ? Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) : Math.max(a.z0, b.z0) - Math.min(a.z1, b.z1);
      if (gap < RUN_GAP) runOf[find(j)] = find(i);
    }
  }
  const runs = [];
  tables.forEach((t, i) => {
    const r = find(i);
    let run = runs.find((x) => x.root === r);
    if (!run) runs.push(run = { root: r, tables: [] });
    run.tables.push(t);
  });
  for (const run of runs) {
    run.alongX = run.tables[0].alongX;
    run.tables.sort((a, b) => midOf(a, run.alongX) - midOf(b, run.alongX));
    run.box = unionBox(run.tables);
    run.len = run.tables.reduce((s, t) => s + lengthOf(t, run.alongX), 0);
    // (its customers' side: the long side toward the room's middle)
    const c = { x: (run.box.x0 + run.box.x1) / 2, z: (run.box.z0 + run.box.z1) / 2 };
    run.facing = run.alongX ? [0, c.z > 0 ? -1 : 1] : [c.x > 0 ? -1 : 1, 0];
  }
  // The weaponsmith's counter: the longest run (a tie: the one furthest back)
  runs.sort((a, b) => b.len - a.len || (a.box.z0 + a.box.z1) - (b.box.z0 + b.box.z1));
  const gearRun = runs[0];

  const counters = {};
  const counterOf = (box, facing) => ({ ...box, facing, yaw: Math.atan2(facing[0], facing[1]), alongX: !!box.alongX });
  for (const run of runs) for (const t of run.tables) counters[t.id] = counterOf(t, run.facing);

  // Standing spots: off a counter's front at `along`, clear of the walls, the tables and `taken`
  const solid = [...tables, ...(shop.counter && Math.abs((shop.counter.x0 + shop.counter.x1) / 2) < halfW && Math.abs((shop.counter.z0 + shop.counter.z1) / 2) < halfD ? [shop.counter] : [])];
  const front = (box, facing, along, alongX, off) => {
    const edge = facing[0] > 0 ? box.x1 : facing[0] < 0 ? box.x0 : facing[1] > 0 ? box.z1 : box.z0;
    return alongX ? { x: along, z: edge + facing[1] * off } : { x: edge + facing[0] * off, z: along };
  };
  const clampIn = (p) => ({ x: Math.max(-halfW + CLEAR, Math.min(halfW - CLEAR, p.x)), z: Math.max(-halfD + CLEAR, Math.min(halfD - CLEAR, p.z)) });
  const taken = [];
  // How far a spot is from trouble (walls, tables, others' spots): ≥ 0 when it's clear
  const room = (p) => Math.min(
    Math.min(halfW - Math.abs(p.x), halfD - Math.abs(p.z)) - CLEAR,
    ...solid.map((b) => boxDist(b, p) - CLEAR),
    ...taken.map((q) => Math.hypot(q.x - p.x, q.z - p.z) - SPOT_APART),
  );
  // (the place nearest the middle of [a0, a1] where both the seller and their customer fit — the
  // customer a little nearer if they must; in a cramped room, the roomiest place)
  const standAt = (box, facing, alongX, a0, a1) => {
    const mid = (a0 + a1) / 2;
    const half = Math.max(0, (a1 - a0) / 2);
    let best = null;
    let roomiest = null;
    for (const off of [CUSTOMER_OFF, 0.6, 0.5]) {
      for (let k = 0; k <= 20 && !best; k++) {
        for (const s of k ? [1, -1] : [1]) {
          const along = mid + s * k * 0.05;
          if (Math.abs(along - mid) > half + 1e-6) continue;
          const keeper = front(box, facing, along, alongX, KEEPER_OFF);
          const customer = clampIn(front(box, facing, along, alongX, KEEPER_OFF + off));
          const score = Math.min(room(keeper), room(customer));
          if (score >= -1e-6) { best = { along, keeper, customer }; break; }
          if (!roomiest || score > roomiest.score) roomiest = { score, along, keeper, customer };
        }
      }
      if (best) break;
    }
    best ??= roomiest;
    best = { along: best.along, keeper: best.keeper, customer: best.customer };
    taken.push(best.keeper, best.customer);
    return best;
  };

  // The weaponsmith: in front of his counter, his customer before him
  const ga = gearRun.alongX;
  const g = standAt(gearRun.box, gearRun.facing, ga, ga ? gearRun.box.x0 : gearRun.box.z0, ga ? gearRun.box.x1 : gearRun.box.z1);
  // His things: shared out over its tables by their length, evenly along each
  const gear = (n) => {
    const out = [];
    let left = n;
    gearRun.tables.forEach((t, i) => {
      const share = i === gearRun.tables.length - 1 ? left : Math.min(left, Math.round(n * lengthOf(t, ga) / gearRun.len));
      left -= share;
      const a0 = ga ? t.x0 : t.z0;
      const len = lengthOf(t, ga);
      for (let k = 0; k < share; k++) out.push({ counter: t.id, along: a0 + len * (k + 0.5) / share });
    });
    return out;
  };

  // Selling spots: one at every other table, and the storefront counter outside
  const sellSpots = [];
  let k = 0;
  for (const run of runs.slice(1)) {
    for (const t of run.tables) {
      const a = run.alongX;
      const s = standAt(t, run.facing, a, a ? t.x0 : t.z0, a ? t.x1 : t.z1);
      sellSpots.push({
        key: `shopT${k++}`, counter: t.id, along: s.along, dir: 1, keeper: s.keeper, customer: s.customer,
        center: { x: (t.x0 + t.x1) / 2, z: (t.z0 + t.z1) / 2 },
      });
    }
  }
  if (shop.counter) {
    const c = shop.counter;
    const cx = (c.x0 + c.x1) / 2;
    const cz = (c.z0 + c.z1) / 2;
    const outside = !(Math.abs(cx) < halfW && Math.abs(cz) < halfD);
    // (outside: its front away from the house — the seller stands out there, the street before them)
    const facing = outside
      ? (Math.abs(cz) - halfD > Math.abs(cx) - halfW ? [0, Math.sign(cz) || 1] : [Math.sign(cx) || 1, 0])
      : (c.alongX ? [0, cz > 0 ? -1 : 1] : [cx > 0 ? -1 : 1, 0]);
    const alongX = facing[0] === 0;
    counters.front = counterOf({ ...c, alongX }, facing);
    const along = alongX ? cx : cz;
    const keeper = front(c, facing, along, alongX, KEEPER_OFF);
    const customer = front(c, facing, along, alongX, KEEPER_OFF + CUSTOMER_OFF);
    sellSpots.push({ key: 'shopC', counter: 'front', along, dir: 1, keeper, customer, center: { x: cx, z: cz }, outside });
  }

  // The mystery chest: in the corner furthest from the tables and everyone's spots (not the doorway's)
  const door = house.door;
  const people = [g.keeper, g.customer, ...sellSpots.filter((s) => !s.outside).flatMap((s) => [s.keeper, s.customer])];
  let chest = null;
  let bestScore = -Infinity;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const p = { x: sx * (halfW - CHEST_IN), z: sz * (halfD - CHEST_IN) };
      if (sz > 0 && Math.abs(p.x - door.x) < door.halfW + CHEST_SIZE) continue;
      const score = Math.min(...tables.map((b) => boxDist(b, p)), ...people.map((q) => Math.hypot(q.x - p.x, q.z - p.z)));
      if (score > bestScore) { bestScore = score; chest = p; }
    }
  }
  chest ??= { x: 0, z: 0 };
  chest = { ...chest, yaw: Math.atan2(-chest.x, -chest.z), size: CHEST_SIZE };
  const chestBlock = { x0: chest.x - CHEST_SIZE / 2, x1: chest.x + CHEST_SIZE / 2, z0: chest.z - CHEST_SIZE / 2, z1: chest.z + CHEST_SIZE / 2, top: 0.5 };

  const b = gearRun.box;
  const mid = { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 };
  const [fx, fz] = gearRun.facing;
  const halfLen = (ga ? b.x1 - b.x0 : b.z1 - b.z0) / 2;
  return {
    counters,
    gear,
    spots: { merchant: g.keeper, customer: g.customer, counter: g.customer },
    sellSpots,
    // (every table, his counter's first — a trade shop's goods go round them all: townStalls.js buildTradeShop)
    tableIds: runs.flatMap((r) => r.tables.map((t) => t.id)),
    chest,
    chestBlock,
    sign: { x: mid.x + fx * 0.15, y: b.top + 0.9, z: mid.z + fz * 0.15, height: 0.2 },
    view: { target: { x: mid.x, y: b.top + 0.2, z: mid.z }, dir: { x: fx, y: 0.55, z: fz }, halfW: [halfLen + 0.15, halfLen + 0.3], halfH: [0.4, 0.5], min: 0.9, max: 2.4 },
    browse: { at: g.customer, r: 0.5, face: () => ({ ...mid }) },
    itemScale: ITEM_SCALE,
  };
}
