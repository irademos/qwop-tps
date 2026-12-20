// Walk-in houses: the map's houses whose model has a real inside (WALK_IN_HOUSES — house.glb),
// walked into through the doorway like any other map ground (no room under the map). In every
// mode: while the player's inside one, its upper storey (the spec's `upper` node, if it has one —
// the roof and the floor above) is hidden (unless `hideUpper: false`), the follow camera is kept
// within its walls and the player can't climb them; their furniture comes from the house model's
// props file (PROP_NAME's note: objects named prop_<kind> or slot_ / shop_, in the house's frame),
// drawn where it sits there. shop_
// ones are taken out till the house is made a shop (setWalkInShop — Town's shop: its home
// furniture inside goes, its shop tables / counter / awning… come); prop_door is the door's leaf,
// shown only while shut (setWalkInDoorShut — Town: a home locked up for the night). Its surfaces
// get textures (the spec's `surfaces`: box-mapped UVs — mapSurfaces, dressSurfaces).
// Town makes them homes (townRooms.js — placed rooms) through `house`.
//
// A house's frame ("local", metres): the middle of its inside walls on the floor, +Z out through
// the doorway (three.js yaw `yaw` in the world), so a placed room reads like the rooms under the
// map (townRooms.js: doorway at +Z, halfW / halfD).

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Model file → its inside, in the GLB's own units / axes: the inside walls' box (x0…x1, z0…z1),
// the floor, the doorway's top and half width, the camera's ceiling (under the roof), the
// upper storey's node (`hideUpper`: hidden while the player's inside — for a model with a
// ceiling between the storeys), the doorway's middle (`door`: a point in the front wall), its props
// (`props`: a file in PROP_DIR — PROP_NAME's note; bump ?v= when it changes) and
// its surfaces' looks (`surfaces`: material name → a texture in SURFACE_DIR, `tile` model units a
// repeat, box-mapped — the model has no UVs; `roof`: the rows along the eaves. `split`: the
// material's faces parted — its floor (flat at floorY), the door frame (over FRAME_OVER the floor)
// and the rest — each a look: a texture, another surface's, or a plain colour).
// An inside that isn't a plain box (an L, a T): `notches` — boxes of the walls' box that are
// outside (the corners round a narrower front room), in the same units / axes.
// A house with no props file yet (or one missing a piece): `fallbackProps` — pieces borrowed
// from another house's props file (`from`; `unit`: metres per unit of that file — its house's
// size on the map), each set down on the floor at its `place` [x, z, turn in degrees] (this
// model's units / axes: the piece's middle there), or 'doorway' (the door's leaf: fitted to the
// doorway). Only the pieces the house's own props file lacks (prop_<kind>) are borrowed.
export const WALK_IN_HOUSES = {
  'house.glb': {
    walls: { x0: -2, x1: 2, z0: -2.5, z1: 2.85 }, floorY: 0.231, doorTop: 2.98, doorHalfW: 0.62,
    cameraTop: 4.4, door: [-1.078, 0.121, -2.567],
    props: 'house_props.glb?v=3',
    surfaces: {
      tint_first_floor: { map: 'stone_wall.webp', tile: 0.71 },
      tint_second_floor: { map: 'plaster.webp', tile: 1.6 },
      tint_roof: { map: 'roof_tiles.webp', tile: 1.1, roof: true },
      wood: { map: 'wood.webp', tile: 1.6 },
      tint_floor: { map: 'planks.webp', tile: 1.6 },
      tint_stone: { tile: 1.6, split: { floor: { map: 'planks.webp', tile: 1.6 }, frame: 'wood', rest: { color: 0x606466 } } },
    },
  },
  // (a T: the wide back room, the narrower front room the door opens into — no upper storey,
  // the roof open above)
  'fantasy_house_(1)_with_interior.glb': {
    walls: { x0: -4.48, x1: 4.43, z0: -4.42, z1: 2.237 },
    notches: [{ x0: -4.48, x1: -2.02, z0: -0.555, z1: 2.237 }, { x0: 2.0, x1: 4.43, z0: -0.555, z1: 2.237 }],
    floorY: -0.256, doorTop: 3.13, doorHalfW: 0.85, cameraTop: 4.3, door: [-0.03, -0.256, 2.237],
    props: 'fantasy_house_props.glb?v=2',
    // (anything its props file lacks: house.glb's — 0.6256 on the map × the map's 1.4 m a unit)
    fallbackProps: {
      from: 'house_props.glb?v=3', unit: 0.876,
      place: { bed: [-3.3, -3.45, 0], table: [3.55, -3.0, 0], door: 'doorway' },
    },
  },
  // (the medieval house: built on house.glb's inside — the same size, the doorway in the same
  // place — so house.glb's props file fits it as it is: the home's bed / table / bench, the door
  // leaf, the shop's tables / counter / awning. One storey open up to the roof, no ceiling; its
  // own textures and UVs — no `surfaces`)
  'mideival_building_002_w_interiorglb.glb': {
    walls: { x0: -2.22, x1: 1.91, z0: -2.47, z1: 3.05 }, floorY: 0.211, doorTop: 3.1, doorHalfW: 0.62,
    cameraTop: 5.5, door: [-1.07, 0.211, -2.47],
    props: 'house_props.glb?v=3',
  },
  // (Town's restaurant — one big room under a gabled roof (no upper storey), the doorway in the
  // -x wall; its props file is in house.glb's units: the door leaf, the tables (shop_table — kept
  // in all the time: `keepShopProps`, they're its furniture, not a shop's) and the benches. The
  // big table by the back wall is where the dinner's laid out — src/town/townRestaurant.js)
  'restaurant.glb': {
    walls: { x0: -7.64, x1: 7.74, z0: -7.66, z1: 4.67 }, floorY: 0.03, doorTop: 3.17, doorHalfW: 0.92,
    cameraTop: 4.0, door: [-7.79, 0.03, -1.51],
    props: 'restaurant_props.glb?v=1',
    keepShopProps: true,
    // (its one material's own wood texture comes out smeared across the big walls: box-mapped
    // like the houses' instead — planks on the floor, wood boards on the walls and the roof)
    surfaces: {
      wood: { tile: 1.6, split: { floor: { map: 'planks.webp', tile: 1.6 }, frame: { map: 'wood.webp', tile: 1.6 }, rest: { map: 'wood.webp', tile: 1.6 } } },
    },
  },
};
// The surfaces' textures (bump ?v= when one changes)
const SURFACE_DIR = '/assets/props/house/textures/';
const SURFACE_V = 2;
const FRAME_OVER = 0.07;   // model units over the floor a split face reaches to be the door frame's
// A house's props: one file per house model, exported from the same Blender scene as the house
// (so in its frame — no placing to do: each prop shows where it sits there). Each prop is an
// object named prop_<kind> (furniture: bed, table, bench are the home's pieces; door the door's
// leaf), slot_<kind> (decor) or shop_<kind> (only when the house is a shop) — a mesh, or an Empty
// with the prop under it; ".001" endings are fine (shop_table.001).
const PROP_DIR = '/assets/props/house/';
// (three.js drops the dot: shop_table.001 loads as shop_table001)
const PROP_NAME = /^(prop|slot|shop)_([a-z_]*[a-z])[._]?\d*$/i;   // prop_bed, shop_table.001 → type, kind
const CAMERA_WALL_GAP = 0.35;   // m the follow camera keeps inside the walls
const INSIDE_TOP = 1.6;         // m over the floor the player's feet may be and still be inside (not on the roof)
const WALL_KEEP = 0.25;         // m the player keeps off the walls and the furniture (crossing a wall
                                // anywhere but the doorway puts them back — a long frame's step
                                // can pass the thin walls and the eaves over them)
const PROP_OVERHEAD = 1.6;     // m: a shop_ piece starting higher than this (an awning, a lamp) is overhead, not in the way
const DOORWAY_CLEAR = 0.7;     // m in from the doorway a shop_ piece never blocks (the way in and out)
const PROP_STEP_OVER = 0.15;   // m: a prop inside lower than this (a rug) is walked over, not round
const TELEPORT_DIST = 8;   // m in a frame: a teleport not told of (walkInTeleported) — no wall check

const _v = new THREE.Vector3();
const _box = new THREE.Box3();
const NO_NOTCHES = [];
const _ray = new THREE.Raycaster();
const _down = new THREE.Vector3(0, -1, 0);
const fileOf = (o) => (o.userData?.mapObject?.modelFile ?? '').split('/').pop();

/**
 * The walk-in houses of a loaded map (its group's matrices up to date): one per placed object
 * whose model is in WALK_IN_HOUSES.
 */
export async function collectWalkInHouses(mapGroup, { prepare = null } = {}) {
  const found = [];
  const visit = (o) => {
    const mo = o.userData?.mapObject;
    if (mo) {
      const spec = WALK_IN_HOUSES[fileOf(o)];
      if (spec) found.push([o, spec, mo.id]);
      return;
    }
    o.children.forEach(visit);
  };
  visit(mapGroup);
  const files = found.flatMap(([, spec]) => [spec.props, spec.fallbackProps?.from]).filter(Boolean);
  const props = new Map(await Promise.all([...new Set(files)].map(async (file) => [file, await loadProps(file)])));
  return found.map(([o, spec, id]) => makeHouse(o, spec, id, props.get(spec.props), prepare, props.get(spec.fallbackProps?.from)))
    .filter(Boolean);
}

// A props file's scene, loaded once (null: it failed — the houses stand empty)
const _props = new Map();
const loadProps = (file) => {
  if (!_props.has(file)) {
    _props.set(file, new GLTFLoader().loadAsync(PROP_DIR + file).then((g) => g.scene)
      .catch((e) => { console.warn(`[walkInHouses] ${file} failed to load:`, e); return null; }));
  }
  return _props.get(file);
};

// The box round an object's meshes in `frame`'s axes (the meshes' matrices up to date)
const _inv = new THREE.Matrix4();
const _rel = new THREE.Matrix4();
const _part = new THREE.Box3();
function boxInFrame(object, frame, out) {
  out.makeEmpty();
  _inv.copy(frame.matrixWorld).invert();
  object.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    out.union(_part.copy(o.geometry.boundingBox).applyMatrix4(_rel.multiplyMatrices(_inv, o.matrixWorld)));
  });
  return out;
}

// ---- Surfaces: box-mapped UVs (the model has none) and textures, per its spec's `surfaces` ----
// The UVs go on the geometry (shared by every copy of the model — once each), in the model's own
// frame so all the copies match; a `split` material's faces are put in groups (floor, frame, rest
// — before the map's raycast trees are built: those keep groups) and drawn with three materials.
const _mapped = new WeakSet();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
function mapSurfaces(root, spec) {
  _inv.copy(root.matrixWorld).invert();
  root.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material)) return;
    const look = spec.surfaces[o.material.name];
    const g = o.geometry;
    if (!look || _mapped.has(g) || !g.attributes.normal) return;
    _mapped.add(g);
    _rel.multiplyMatrices(_inv, o.matrixWorld);
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const uv = new Float32Array(pos.count * 2);
    const ys = new Float32Array(pos.count);
    const scale = 1 / (look.tile ?? 1);
    for (let i = 0; i < pos.count; i++) {
      _p.fromBufferAttribute(pos, i).applyMatrix4(_rel);
      _n.fromBufferAttribute(nor, i).transformDirection(_rel);
      ys[i] = _p.y;
      const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z);
      let u, v;
      if (look.roof && ax < Math.max(ay, az)) { u = _p.x; v = _p.y - Math.abs(_p.z); }   // (down the slopes, the ridge along X)
      else if (ay >= ax && ay >= az) { u = _p.x; v = _p.z; }
      else if (ax >= az) { u = _p.z; v = _p.y; }
      else { u = _p.x; v = _p.y; }
      uv[i * 2] = u * scale;
      uv[i * 2 + 1] = v * scale;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (!look.split) return;
    const index = g.index ? Array.from(g.index.array) : Array.from({ length: pos.count }, (_, i) => i);
    const parts = { floor: [], frame: [], rest: [] };
    for (let t = 0; t < index.length; t += 3) {
      const tri = [ys[index[t]], ys[index[t + 1]], ys[index[t + 2]]];
      const part = tri.every((y) => Math.abs(y - spec.floorY) < 0.02) ? parts.floor
        : tri.some((y) => y > spec.floorY + FRAME_OVER) ? parts.frame : parts.rest;
      part.push(index[t], index[t + 1], index[t + 2]);
    }
    g.setIndex([...parts.floor, ...parts.frame, ...parts.rest]);
    g.clearGroups();
    g.addGroup(0, parts.floor.length, 0);
    g.addGroup(parts.floor.length, parts.frame.length, 1);
    g.addGroup(parts.floor.length + parts.frame.length, parts.rest.length, 2);
  });
}

// The surfaces' materials, made once each (a look → its material); textures loaded once each
const _surfaceTextures = new Map();
const loadSurfaceTexture = (file) => {
  if (!_surfaceTextures.has(file)) {
    _surfaceTextures.set(file, new THREE.TextureLoader().loadAsync(`${SURFACE_DIR}${file}?v=${SURFACE_V}`).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    }).catch((e) => { console.warn(`[walkInHouses] ${file} failed to load:`, e); return null; }));
  }
  return _surfaceTextures.get(file);
};
const _surfaceMaterials = new Map();
async function surfaceMaterial(spec, look, base, key) {
  if (typeof look === 'string') return surfaceMaterial(spec, spec.surfaces[look], base, look);
  if (_surfaceMaterials.has(look)) return _surfaceMaterials.get(look);
  const made = (async () => {
    const map = look.map ? await loadSurfaceTexture(look.map) : null;
    if (look.map && !map) return null;
    const m = base.clone();
    m.name = `walkIn_${key}`;   // (not tint_: the house colours leave it be)
    m.color.set(look.color ?? 0xffffff);
    m.map = map;
    m.needsUpdate = true;
    return m;
  })();
  _surfaceMaterials.set(look, made);
  return made;
}

// A house's surfaces in their materials (its own tint_ copies swapped for the shared textured ones);
// `prepare(mesh)` gives them the game's look (the art style). A texture that fails leaves its
// surface as it was.
async function dressSurfaces(h, prepare) {
  const { spec } = h;
  if (!spec.surfaces) return;
  const meshes = [];
  h.root.traverse((o) => { if (o.isMesh && !Array.isArray(o.material) && o.userData.walkInLook == null) meshes.push(o); });
  for (const o of meshes) {
    const key = o.material.name;   // (a tint_ copy keeps its name)
    const look = spec.surfaces[key];
    if (!look) continue;
    o.userData.walkInLook = key;
    const base = o.material;
    if (look.split) {
      const parts = await Promise.all(['floor', 'frame', 'rest'].map((k) => surfaceMaterial(spec, look.split[k], base, `${key}_${k}`)));
      if (parts.some((m) => !m)) continue;
      o.material = parts;
    } else {
      const m = await surfaceMaterial(spec, look, base, key);
      if (!m) continue;
      o.material = m;
    }
    prepare?.(o, h);
  }
}

// ---- The inside's shape: the walls' box (halfW × halfD, local) less its notches ----
/** (x, z) local within a house's (or a placed room's) walls, `m` m in from every wall. */
export function inShape(s, x, z, m = 0) {
  if (!(Math.abs(x) < s.halfW - m && Math.abs(z) < s.halfD - m)) return false;
  for (const n of s.notches ?? NO_NOTCHES) if (x > n.x0 - m && x < n.x1 + m && z > n.z0 - m && z < n.z1 + m) return false;
  return true;
}
/** (x, z) local pulled back within the walls, `m` m in (out of a notch the nearest way). */
export function clampToShape(s, x, z, m = 0) {
  x = THREE.MathUtils.clamp(x, -s.halfW + m, s.halfW - m);
  z = THREE.MathUtils.clamp(z, -s.halfD + m, s.halfD - m);
  for (const n of s.notches ?? NO_NOTCHES) {
    if (!(x > n.x0 - m && x < n.x1 + m && z > n.z0 - m && z < n.z1 + m)) continue;
    // (a notch's sides on the walls' box are out at infinity: never the nearest)
    const outs = [[n.x0 - m - x, 0], [n.x1 + m - x, 0], [0, n.z0 - m - z], [0, n.z1 + m - z]];
    outs.sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]));
    x += outs[0][0];
    z += outs[0][1];
  }
  return { x, z };
}
// Does the segment a → b cross box n (grown by m)?
function segmentHits(a, b, n, m) {
  let t0 = 0;
  let t1 = 1;
  for (const [p, d, lo, hi] of [[a.x, b.x - a.x, n.x0 - m, n.x1 + m], [a.z, b.z - a.z, n.z0 - m, n.z1 + m]]) {
    if (Math.abs(d) < 1e-9) { if (p <= lo || p >= hi) return false; continue; }
    let ta = (lo - p) / d;
    let tb = (hi - p) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 >= t1) return false;
  }
  return true;
}
/** A walk inside from `from` to `to` (local): straight, or round a notch's inner corner. */
export function shapeRoute(s, from, to, m = 0) {
  for (const n of s.notches ?? NO_NOTCHES) {
    if (!segmentHits(from, to, n, m)) continue;
    const x = Number.isFinite(n.x1) && !Number.isFinite(n.x0) ? n.x1 + m * 2 : n.x0 - m * 2;
    const z = Number.isFinite(n.z0) && !Number.isFinite(n.z1) ? n.z0 - m * 2 : n.z1 + m * 2;
    return [{ x, z }, to];
  }
  return [to];
}

// A fallback piece (spec.fallbackProps): the donor file's prop_<kind>, as `prop_<kind>` in the
// house model's frame — set on the floor at `at` ([x, z, degrees]) or fitted to the doorway
function fallbackPiece(spec, donor, kind, at, houseScale, doorAxisX) {
  let src = null;
  for (const c of donor.children) {
    const named = PROP_NAME.exec(c.name);
    if (named?.[1] === 'prop' && named[2].toLowerCase() === kind) { src = c; break; }
  }
  if (!src) return null;
  donor.updateMatrixWorld(true);
  boxInFrame(src, donor, _box);
  if (_box.isEmpty()) return null;
  const copy = src.clone(true);
  copy.name = `fallback_${kind}`;
  const inner = new THREE.Group();
  inner.add(copy);
  inner.position.set(-(_box.min.x + _box.max.x) / 2, -_box.min.y, -(_box.min.z + _box.max.z) / 2);
  const piece = new THREE.Group();
  piece.name = `prop_${kind}`;
  piece.add(inner);
  const k = spec.fallbackProps.unit / houseScale;   // (model units a donor unit)
  if (at === 'doorway') {
    // (its flat face across the doorway, just inside the wall)
    const [dx, , dz] = spec.door;
    const w = _box.max.x - _box.min.x;
    const h = _box.max.y - _box.min.y;
    piece.scale.set((spec.doorHalfW * 2) / w, (spec.doorTop - spec.floorY) / h, k);
    piece.rotation.y = doorAxisX ? Math.PI / 2 : 0;
    piece.position.set(dx, spec.floorY, dz);
  } else {
    piece.scale.setScalar(k);
    piece.rotation.y = THREE.MathUtils.degToRad(at[2] ?? 0);
    piece.position.set(at[0], spec.floorY, at[1]);
  }
  return piece;
}

function makeHouse(object, spec, id, propsScene, prepare, donorScene = null) {
  // (the GLB's scene — the map's copy of it, under the placement: its frame is the spec's)
  const root = object.children[0];
  if (!root) return null;
  root.updateMatrixWorld(true);
  const M = root.matrixWorld;
  if (spec.surfaces) mapSurfaces(root, spec);
  const { x0, x1, z0, z1 } = spec.walls;
  const mid = new THREE.Vector3((x0 + x1) / 2, spec.floorY, (z0 + z1) / 2);
  // Out through the door: the wall it's in (the nearest of the four to it)
  const d = new THREE.Vector3(...spec.door);
  const sides = [[d.x - x0, -1, 0], [x1 - d.x, 1, 0], [d.z - z0, 0, -1], [z1 - d.z, 0, 1]];
  sides.sort((a, b) => Math.abs(a[0]) - Math.abs(b[0]));
  const [, nx, nz] = sides[0];
  const origin = mid.clone().applyMatrix4(M);
  const out = new THREE.Vector3(mid.x + nx, mid.y, mid.z + nz).applyMatrix4(M).sub(origin);
  const scale = out.length();   // m per model unit (the placement's and the map's scale)
  const yaw = Math.atan2(out.x, out.z);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const toWorld = (lx, lz) => ({ x: origin.x + lx * cos + lz * sin, z: origin.z - lx * sin + lz * cos });
  const toLocal = (x, z) => {
    const dx = x - origin.x;
    const dz = z - origin.z;
    return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
  };
  // Model point → local (x, z) and height over the floor
  const local = (p) => {
    _v.copy(p).applyMatrix4(M);
    return { ...toLocal(_v.x, _v.z), y: _v.y - origin.y };
  };
  const corner = local(new THREE.Vector3(x1, spec.floorY, z1));
  const halfW = Math.abs(corner.x);
  const halfD = Math.abs(corner.z);
  // (the notches, local — a side on the walls' box out at infinity)
  const notches = (spec.notches ?? NO_NOTCHES).map((n) => {
    const a = local(_p.set(n.x0, spec.floorY, n.z0));
    const b = local(_p.set(n.x1, spec.floorY, n.z1));
    const box = { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) };
    if (box.x0 <= -halfW + 0.01) box.x0 = -Infinity;
    if (box.x1 >= halfW - 0.01) box.x1 = Infinity;
    if (box.z0 <= -halfD + 0.01) box.z0 = -Infinity;
    if (box.z1 >= halfD - 0.01) box.z1 = Infinity;
    return box;
  });
  const shape = { halfW, halfD, notches };
  const doorLocal = local(d);
  // The props: objects named prop_ / slot_ / shop_<kind> (extras `marker` / `kind` also do), each
  // measured where it sits (`own` — its footprint: local box, top over the floor). Inside, its
  // meshes are solid, not ground (walked round: updateWalkInHouses); outside (a bench by the door)
  // map ground like the rest. shop_ ones are out of the house till it's a shop (setWalkInShop);
  // the door's leaf is hidden till shut, never solid.
  const markers = [];
  const shopProps = [];
  let doorLeaf = null;
  // (the props file's copy in the house's frame, coloured in its scheme and art-styled; the
  // pieces it lacks borrowed — spec.fallbackProps)
  let props = propsScene?.clone(true) ?? null;
  const fallback = spec.fallbackProps;
  if (fallback && donorScene) {
    const have = new Set();
    props?.traverse((o) => {
      const named = PROP_NAME.exec(o.name);
      if (named?.[1] === 'prop') have.add(named[2].toLowerCase());
    });
    for (const [kind, at] of Object.entries(fallback.place ?? {})) {
      if (have.has(kind)) continue;
      const piece = fallbackPiece(spec, donorScene, kind, at, scale, nx !== 0);
      if (!piece) continue;
      props ??= new THREE.Group();
      props.add(piece);
    }
  }
  if (props) {
    props.name = 'walkIn_props';
    root.add(props);
    prepare?.(props, { object });
    props.updateMatrixWorld(true);
  }
  const visit = (m) => {
    const named = PROP_NAME.exec(m.name);
    let type = m.userData?.marker ?? named?.[1];
    if (type === 'shop' && spec.keepShopProps) type = 'prop';
    if (!type) { [...m.children].forEach(visit); return; }
    const kind = m.userData.kind ?? named?.[2] ?? 'prop';
    let meshes = false;
    m.traverse((o) => { if (o.isMesh) meshes = true; });
    if (!meshes) return;
    m.updateMatrixWorld(true);
    if (type === 'shop') {
      m.removeFromParent();
      shopProps.push({ kind, object: m, parent: props });
      return;
    }
    if (kind === 'door') {
      m.traverse((o) => { if (o.isMesh) o.userData.walkInProp = true; });
      m.visible = false;
      doorLeaf = m;
      return;
    }
    const own = measure(m);
    if (own.inside) m.traverse((o) => { if (o.isMesh) o.userData.walkInProp = true; });
    markers.push({ marker: type, kind, name: m.name, own, object: m });
  };
  if (props) [...props.children].forEach(visit);
  // A prop's footprint (local box, its top over the floor where things lie on it)
  function measure(m) {
    // (its box in the model's own axes — the house's, give or take quarter turns — so a
    // turned house's prop isn't measured by a world box round it)
    m.updateMatrixWorld(true);
    boxInFrame(m, root, _box);
    const xs = [];
    const zs = [];
    let topY = -Infinity;
    for (const x of [_box.min.x, _box.max.x]) for (const y of [_box.min.y, _box.max.y]) for (const z of [_box.min.z, _box.max.z]) {
      _v.set(x, y, z).applyMatrix4(M);
      const l = toLocal(_v.x, _v.z);
      xs.push(l.x);
      zs.push(l.z);
      topY = Math.max(topY, _v.y);
    }
    const own = {
      x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs),
      top: topY - origin.y,
    };
    own.cx = (own.x0 + own.x1) / 2;
    own.cz = (own.z0 + own.z1) / 2;
    // (its top where things lie / stand on it: straight down onto it at its middle — a bed's
    // mattress, not its headboard)
    const mid = toWorld(own.cx, own.cz);
    _ray.set(_v.set(mid.x, origin.y + own.top + 1, mid.z), _down);
    const hit = _ray.intersectObject(m, true)[0];
    if (hit) own.top = hit.point.y - origin.y;
    own.alongX = own.x1 - own.x0 >= own.z1 - own.z0;
    own.inside = inShape(shape, own.cx, own.cz);
    return own;
  }
  // A prop's separate pieces' footprints (local boxes, `bottom` / `top` over the floor): its meshes'
  // triangles joined where they touch — one shop_ object can be a counter, a crate, posts and an
  // awning all in one (shop_items), walked round piece by piece, not as one box
  function measureParts(m) {
    m.updateMatrixWorld(true);
    const pts = [];
    const parent = [];
    const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const join = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[ra] = rb; };
    const weld = new Map();
    m.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position;
      const base = pts.length;
      for (let i = 0; i < pos.count; i++) {
        _v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        const l = toLocal(_v.x, _v.z);
        const k = pts.length;
        pts.push({ x: l.x, y: _v.y - origin.y, z: l.z });
        parent.push(k);
        // (the same corner in two places — split normals / UVs — one point)
        const key = `${Math.round(l.x * 500)},${Math.round(_v.y * 500)},${Math.round(l.z * 500)}`;
        const at = weld.get(key);
        if (at === undefined) weld.set(key, k); else join(k, at);
      }
      const idx = o.geometry.index;
      const n = idx ? idx.count : pos.count;
      for (let t = 0; t + 2 < n; t += 3) {
        const a = base + (idx ? idx.getX(t) : t);
        join(a, base + (idx ? idx.getX(t + 1) : t + 1));
        join(a, base + (idx ? idx.getX(t + 2) : t + 2));
      }
    });
    const parts = new Map();
    pts.forEach((q, i) => {
      const r = find(i);
      let b = parts.get(r);
      if (!b) parts.set(r, b = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, bottom: Infinity, top: -Infinity });
      b.x0 = Math.min(b.x0, q.x); b.x1 = Math.max(b.x1, q.x);
      b.z0 = Math.min(b.z0, q.z); b.z1 = Math.max(b.z1, q.z);
      b.bottom = Math.min(b.bottom, q.y); b.top = Math.max(b.top, q.y);
    });
    return [...parts.values()].map((b) => {
      b.cx = (b.x0 + b.x1) / 2;
      b.cz = (b.z0 + b.z1) / 2;
      b.alongX = b.x1 - b.x0 >= b.z1 - b.z0;
      b.inside = inShape(shape, b.cx, b.cz);
      return b;
    });
  }
  // The furniture's footprints (local): the first prop_ of each kind's; the rest inside walked
  // round too (not a rug — under PROP_STEP_OVER)
  const pieces = { bed: null, table: null, bench: null };
  for (const m of markers) if (m.marker === 'prop' && m.kind in pieces && !pieces[m.kind]) pieces[m.kind] = { ...m.own, marker: m };
  const blocks = markers
    .filter((m) => m.own.inside && m.own.top >= PROP_STEP_OVER && !Object.values(pieces).some((p) => p?.marker === m))
    .map((m) => m.own);
  return {
    id, object, root, file: fileOf(object), spec, pieces,
    upper: spec.upper ? object.getObjectByName(spec.upper) ?? null : null,
    origin: { x: origin.x, y: origin.y, z: origin.z }, yaw, scale, halfW, halfD,
    notches,           // (local boxes of the walls' box that are outside — inShape / clampToShape)
    door: { x: doorLocal.x, halfW: spec.doorHalfW * scale, h: (spec.doorTop - spec.floorY) * scale },
    cameraTop: (spec.cameraTop - spec.floorY) * scale,
    markers, toWorld, toLocal, measure, measureParts,   // (markers: the props in the house — { marker, kind, name, own, object })
    shopProps,         // (the shop_ props, taken out: { kind, object, parent } — setWalkInShop)
    shop: null,        // setWalkInShop(): { tables, counter, blocks } — made once, kept
    shopOn: false,
    homeLook: null,    // (its own pieces / blocks while it's a shop)
    doorLeaf,          // (prop_door — shown while shut: setWalkInDoorShut)
    doorShut: false,
    blocks,            // more footprints kept off (local boxes — the other props inside, Town's chest: townRooms.js)
    hidden: false,     // (the upper storey, while the player's inside)
    gone: false,       // (a ruin — Town: nothing of it stands)
  };
}

/** The house whose walls (x, z) is within (strictly, or `margin` m round them), or null. */
export function walkInHouseAt(houses, x, z, margin = 0) {
  for (const h of houses) {
    if (h.gone) continue;
    const l = h.toLocal(x, z);
    if (inShape(h, l.x, l.z, -margin)) return h;
  }
  return null;
}

/**
 * Dresses each house's surfaces in their textures (the spec's `surfaces`); `prepare(mesh, house)`
 * gives them the game's look (the art style). Async (the textures).
 */
export async function dressWalkInHouses(houses, { prepare = null } = {}) {
  await Promise.all(houses.map((h) => dressSurfaces(h, prepare)));
}

// A house's home furniture inside (its bed, table… — not what stands outside)
const homeInside = (h) => h.markers.filter((m) => m.marker !== 'shop' && m.own.inside).map((m) => m.object);

/**
 * Makes a walk-in house a shop (Town's — on) or a home again (off): as a shop its home furniture
 * inside (the bed, the table…) is hidden and its shop_ props put in, walked round instead
 * (`pieces` / `blocks`).
 * → its shop: { tables: [footprint], counter: footprint | null, props: [{ kind, own }], blocks }
 * (footprints local, as `measure` gives them; `blocks` the ones inside walked round — the same
 * array while it's a shop, so what's pushed in (Town's mystery chest) stays). null: no shop_ props
 * (or `h` none).
 */
export function setWalkInShop(h, on) {
  if (!h) return null;
  if (on && !h.shopOn) {
    const home = homeInside(h);
    if (!h.shopProps.length) return null;
    for (const s of h.shopProps) s.parent.add(s.object);
    const objects = h.shopProps;
    h.shopOn = true;
    h.homeLook = { pieces: h.pieces, blocks: h.blocks, hidden: home };
    for (const o of home) o.visible = false;
    if (!h.shop) {
      const props = objects.map(({ kind, object }) => ({ kind, own: h.measure(object) }));
      // (walked round: the tables / the counter whole; anything else — shop_items — piece by
      // piece: the ones inside, from the floor up — not an awning or a lamp overhead — and never
      // across the way in from the door)
      const d = h.door;
      const inDoorway = (b) => b.x1 > d.x - d.halfW - 0.1 && b.x0 < d.x + d.halfW + 0.1 && Math.abs((b.z0 + b.z1) / 2 - h.halfD) < DOORWAY_CLEAR + (b.z1 - b.z0) / 2;
      const solid = (b) => b.inside && b.top >= PROP_STEP_OVER && !inDoorway(b);
      const blocks = [];
      objects.forEach(({ kind, object }, i) => {
        if (kind === 'table' || kind === 'counter') { if (solid(props[i].own)) blocks.push(props[i].own); return; }
        for (const b of h.measureParts(object)) if (b.bottom < PROP_OVERHEAD && solid(b)) blocks.push(b);
      });
      h.shop = {
        props,
        tables: props.filter((p) => p.kind === 'table').map((p) => p.own),
        counter: props.find((p) => p.kind === 'counter')?.own ?? null,
        blocks,
      };
    }
    // (what's left of the home's to walk round: a bench outside — inside, it's gone)
    const bench = h.pieces.bench;
    const benchOut = bench && !(Math.abs(bench.cx) < h.halfW && Math.abs(bench.cz) < h.halfD);
    h.pieces = { bed: null, table: null, bench: benchOut ? bench : null };
    h.blocks = h.shop.blocks;
  } else if (!on && h.shopOn) {
    h.shopOn = false;
    for (const o of h.homeLook.hidden) o.visible = true;
    for (const s of h.shopProps) s.object.removeFromParent();
    h.pieces = h.homeLook.pieces;
    h.blocks = h.homeLook.blocks;
    h.homeLook = null;
  }
  return h.shopOn ? h.shop : null;
}

/** Shows / hides a walk-in house's door leaf (shut: a home locked up — Town). */
export function setWalkInDoorShut(h, shut) {
  if (!h || h.doorShut === shut) return;
  h.doorShut = shut;
  if (h.doorLeaf) h.doorLeaf.visible = shut;
}

// Where the player was last frame (world), for the walls' check
let lastX = NaN;
let lastZ = NaN;
const inWalls = (h, l) => inShape(h, l.x, l.z);
const inDoorway = (h, l) => Math.abs(l.x - h.door.x) < h.door.halfW;

// The player through a house's walls only by its doorway, and off its furniture (inside) —
// moved back when not; → whether they're inside it
function keepToWalls(h, controls, keepOut) {
  const l = h.toLocal(controls.playerX, controls.playerZ);
  const jumped = !Number.isFinite(lastX) || Math.hypot(controls.playerX - lastX, controls.playerZ - lastZ) > TELEPORT_DIST;
  const was = jumped ? null : h.toLocal(lastX, lastZ);
  const nowIn = inWalls(h, l);
  const wasIn = was ? inWalls(h, was) : nowIn;
  const onFloor = controls.playerY < h.origin.y + INSIDE_TOP;
  if (!onFloor || nowIn === wasIn) {
    if (nowIn && onFloor) pushOffFurniture(h, controls, l);
    return nowIn && onFloor;
  }
  // (in or out: across the front wall, within the doorway — else back where they were)
  const viaDoor = inDoorway(h, l) && inDoorway(h, was) && Math.max(l.z, was.z) > h.halfD - WALL_KEEP;
  if (viaDoor && !(nowIn && keepOut?.(h))) return nowIn;
  if (wasIn) {
    const c = clampToShape(h, l.x, l.z, WALL_KEEP);
    const w = h.toWorld(c.x, c.z);
    controls.playerX = w.x;
    controls.playerZ = w.z;
    return true;
  }
  controls.playerX = lastX;
  controls.playerZ = lastZ;
  return false;
}
function pushOffFurniture(h, controls, l) {
  for (const b of [h.pieces.bed, h.pieces.table, h.pieces.bench, ...h.blocks]) {
    if (!b) continue;
    const m = WALL_KEEP;
    if (!(l.x > b.x0 - m && l.x < b.x1 + m && l.z > b.z0 - m && l.z < b.z1 + m)) continue;
    // (out the nearest side)
    const outs = [[b.x0 - m - l.x, 0], [b.x1 + m - l.x, 0], [0, b.z0 - m - l.z], [0, b.z1 + m - l.z]];
    outs.sort((a, c) => Math.abs(a[0] + a[1]) - Math.abs(c[0] + c[1]));
    l.x += outs[0][0];
    l.z += outs[0][1];
    const w = h.toWorld(l.x, l.z);
    controls.playerX = w.x;
    controls.playerZ = w.z;
  }
}

/**
 * Each frame, right after the controls have moved the player: through the houses' walls only by
 * their doorways; the house they're inside (feet on its floor) shows no upper storey and stops
 * them climbing. → that house or null (for clampWalkInCamera once the camera's placed).
 * `keepOut`: (house) → true when its door won't let the player in (Town's locked doors).
 */
export function updateWalkInHouses(houses, { controls, keepOut = null }) {
  if (!controls) return null;
  let inside = null;
  for (const h of houses) {
    if (h.gone) continue;
    // (only the houses near the player — the walls' check)
    const l = h.toLocal(controls.playerX, controls.playerZ);
    if (Math.abs(l.x) > h.halfW + 6 || Math.abs(l.z) > h.halfD + 6) continue;
    if (keepToWalls(h, controls, keepOut) && !inside) inside = h;
  }
  lastX = controls.playerX;
  lastZ = controls.playerZ;
  for (const h of houses) {
    const hide = h === inside && h.spec.hideUpper !== false;
    if (h.hidden === hide) continue;
    h.hidden = hide;
    if (h.upper) h.upper.visible = !hide;
  }
  controls.noClimb = !!inside;
  return inside;
}

/** The player was just moved (teleported): no wall check between there and here. */
export function walkInTeleported() {
  lastX = NaN;
  lastZ = NaN;
}

/** Shows every house's upper storey again (leaving the map / the mode). */
export function resetWalkInHouses(houses, controls) {
  lastX = NaN;
  lastZ = NaN;
  for (const h of houses) {
    if (h.upper) h.upper.visible = true;
    h.hidden = false;
  }
  if (controls) controls.noClimb = false;
}

/** The follow camera within the house's walls and under its roof (squeezed in, it rises —
 * looking down on the player, the upper storey gone). */
export function clampWalkInCamera(h, camera, controls) {
  if (!h || !camera || !controls) return;
  const l = h.toLocal(camera.position.x, camera.position.z);
  const { x: cx, z: cz } = clampToShape(h, l.x, l.z, CAMERA_WALL_GAP);
  const lost = Math.hypot(l.x - cx, l.z - cz);
  const top = h.origin.y + h.cameraTop;
  if (lost < 1e-4 && camera.position.y <= top) return;
  const w = h.toWorld(cx, cz);
  camera.position.set(w.x, Math.min(top, camera.position.y + lost * 0.7), w.z);
  camera.lookAt(_v.set(controls.playerX, controls.playerY + 0.75, controls.playerZ));
  camera.updateMatrixWorld();
}
