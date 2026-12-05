// Walk-in houses: the map's houses whose model has a real inside (WALK_IN_HOUSES — house.glb),
// walked into through the doorway like any other map ground (no room under the map). In every
// mode: while the player's inside one, its upper storey (`upper` — the roof and the floor above)
// is hidden (unless its spec says `hideUpper: false`), the follow camera is kept within its walls and the player can't climb them; their
// furniture stands at the model's markers (prop_ / slot_ Empties — scripts/blender/prop_markers.py):
// a prop exported under its marker, shown as placed, else the kind's model from PROP_MODELS stood on
// the marker; shop_ ones are put in hidden, shown when the house is made a shop (setWalkInShop —
// Town's shop: its home furniture inside goes, its shop tables / counter / awning… come). The door (door.glb at prop_door)
// shows only while shut — setWalkInDoorShut (Town: a home locked up for the night). Its surfaces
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
// ceiling between the storeys), the door's marker (the doorway's middle, in the front wall) and
// its surfaces' looks (`surfaces`: material name → a texture in SURFACE_DIR, `tile` model units a
// repeat, box-mapped — the model has no UVs; `roof`: the rows along the eaves. `split`: the
// material's faces parted — its floor (flat at floorY), the door frame (over FRAME_OVER the floor)
// and the rest — each a look: a texture, another surface's, or a plain colour)
export const WALK_IN_HOUSES = {
  'house.glb': {
    walls: { x0: -2, x1: 2, z0: -2.5, z1: 2.85 }, floorY: 0.231, doorTop: 2.98, doorHalfW: 0.62,
    cameraTop: 4.4, upper: 'home_upper', hideUpper: false, doorMarker: 'prop_door',
    surfaces: {
      tint_first_floor: { map: 'stone_wall.webp', tile: 0.71 },
      tint_second_floor: { map: 'plaster.webp', tile: 1.6 },
      tint_roof: { map: 'roof_tiles.webp', tile: 1.1, roof: true },
      'wood.001': { map: 'wood.webp', tile: 1.6 },
      stone: { tile: 1.6, split: { floor: { map: 'planks.webp', tile: 1.6 }, frame: 'wood.001', rest: { color: 0x606466 } } },
    },
  },
};
// The surfaces' textures (bump ?v= when one changes)
const SURFACE_DIR = '/assets/props/house/textures/';
const SURFACE_V = 2;
const FRAME_OVER = 0.07;   // model units over the floor a split face reaches to be the door frame's
const MARKER_TYPES = new Set(['prop', 'slot', 'shop']);
const CAMERA_WALL_GAP = 0.35;   // m the follow camera keeps inside the walls
const INSIDE_TOP = 1.6;         // m over the floor the player's feet may be and still be inside (not on the roof)
const WALL_KEEP = 0.25;         // m the player keeps off the walls and the furniture (crossing a wall
                                // anywhere but the doorway puts them back — a long frame's step
                                // can pass the thin walls and the eaves over them)
const PROP_STEP_OVER = 0.15;   // m: a prop inside lower than this (a rug) is walked over, not round
const DOOR_LEAF_OVERLAP = 0.07;   // model units the door's leaf reaches past the doorway's sides / top
const TELEPORT_DIST = 8;   // m in a frame: a teleport not told of (walkInTeleported) — no wall check

// Furniture's sizes till its model's in (metres, at a marker — its +X along the marker's local X):
// the bed's long side, its width and top; the table's; the bench's
const BED_SIZE = { length: 1.7, width: 1.35, top: 0.5 };
const TABLE_SIZE = { length: 1.1, width: 0.6, top: 0.55 };
const BENCH_SIZE = { length: 1.2, width: 0.35, top: 0.48 };
// A marker kind → its model, drawn under each marker of that kind the way it sits relative to the
// marker it was exported at — so the Empty gives its place, turn and size:
//   • exported as placed in the house (its node where the prop stood in the house model): that
//     marker is the kind's one nearest the node (within SOURCE_NEAR model units);
//   • exported by scripts/blender/prop_frames.py (node extra prop_frame = "marker"): already in
//     its marker's frame.
// Neither (no marker of the kind near it): stood on the marker — its box's bottom middle —
// keeping its own turn and size. The door's leaf is fitted to the doorway instead. Bump ?v= when
// a file changes.
const PROP_DIR = '/assets/props/house/';
const SOURCE_NEAR = 0.75;
const PROP_MODELS = {
  bed: 'bed.glb?v=2', table: 'table.glb?v=2', bench: 'bench.glb?v=2', door: 'door.glb?v=2',
  awning: 'awning.glb?v=2', counter: 'counter.glb?v=2', crate: 'crate.glb?v=2', sign: 'sign.glb?v=2',
};

const _v = new THREE.Vector3();
const _box = new THREE.Box3();
const _ray = new THREE.Raycaster();
const _down = new THREE.Vector3(0, -1, 0);
const _q = new THREE.Quaternion();
const _fwd = new THREE.Vector3();
const fileOf = (o) => (o.userData?.mapObject?.modelFile ?? '').split('/').pop();

/**
 * The walk-in houses of a loaded map (its group's matrices up to date): one per placed object
 * whose model is in WALK_IN_HOUSES.
 */
export function collectWalkInHouses(mapGroup) {
  const houses = [];
  const visit = (o) => {
    const mo = o.userData?.mapObject;
    if (mo) {
      const spec = WALK_IN_HOUSES[fileOf(o)];
      if (spec) {
        const house = makeHouse(o, spec, mo.id);
        if (house) houses.push(house);
      }
      return;
    }
    o.children.forEach(visit);
  };
  visit(mapGroup);
  return houses;
}

// A box footprint (local, axis-aligned — the markers turn in quarter turns) for a piece at a
// marker: its long side along the marker's X
const footprint = (m, length, width, top) => {
  const along = Math.abs(Math.cos(m.yaw)) > 0.7;   // (its X along the house's X)
  const hx = (along ? length : width) / 2;
  const hz = (along ? width : length) / 2;
  return { x0: m.x - hx, x1: m.x + hx, z0: m.z - hz, z1: m.z + hz, top, cx: m.x, cz: m.z, alongX: along };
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

function makeHouse(object, spec, id) {
  const door = object.getObjectByName(spec.doorMarker);
  // (the GLB's scene: the door marker's parent — its frame is the spec's)
  const root = door?.parent;
  if (!root) return null;
  root.updateMatrixWorld(true);
  const M = root.matrixWorld;
  if (spec.surfaces) mapSurfaces(root, spec);
  const { x0, x1, z0, z1 } = spec.walls;
  const mid = new THREE.Vector3((x0 + x1) / 2, spec.floorY, (z0 + z1) / 2);
  // Out through the door: the wall it's in (the nearest of the four to the marker)
  const d = door.position;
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
  const doorLocal = local(d);
  // The markers in the house's frame (yaw: their +Z's turn there); `own`: the prop exported under
  // it (its footprint — local box, top over the floor)
  const markers = [];
  const shopProps = [];
  [...root.children].forEach((m) => {
    const type = m.userData?.marker;
    if (!MARKER_TYPES.has(type)) return;
    m.getWorldPosition(_v);
    const at = { ...toLocal(_v.x, _v.z), y: _v.y - origin.y };
    m.getWorldQuaternion(_q);
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    const kind = m.userData.kind ?? m.name.replace(/^(prop|slot|shop)_/, '').replace(/\.\d+$/, '');
    let own = null;
    let meshes = false;
    m.traverse((o) => { if (o.isMesh) meshes = true; });
    if (meshes && type === 'shop') {
      // (a shop's prop: out of the house till it's a shop — not drawn, not solid: setWalkInShop)
      m.removeFromParent();
      shopProps.push({ kind, object: m, parent: root });
    } else if (meshes) {
      own = measure(m);
      // (inside: its meshes solid, not ground — walked round like the loaded ones:
      // updateWalkInHouses; outside (a bench by the door), map ground like the rest)
      if (own.inside) m.traverse((o) => { if (o.isMesh) o.userData.walkInProp = true; });
    }
    markers.push({
      marker: type, kind, ...at, yaw: Math.atan2(_fwd.x, _fwd.z) - yaw, name: m.name, own, at: m.position.clone(),
      object: meshes ? m : null,   // (its own prop: the marker itself)
      node: m,                     // (the Empty: a kind's model in its frame goes under it)
    });
  });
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
    own.inside = Math.abs(own.cx) < halfW && Math.abs(own.cz) < halfD;
    return own;
  }
  // The furniture's footprints (local): at the first prop_ marker of each kind — its own prop's,
  // or till its model's in (furnishWalkInHouses measures it then — the same objects) a guess
  const pieces = { bed: null, table: null, bench: null };
  for (const m of markers) {
    if (m.marker !== 'prop' || !(m.kind in pieces) || pieces[m.kind]) continue;
    const size = m.kind === 'bed' ? BED_SIZE : m.kind === 'table' ? TABLE_SIZE : BENCH_SIZE;
    pieces[m.kind] = { ...(m.own ?? footprint(m, size.length, size.width, size.top)), marker: m };
  }
  // The rest of the props inside, walked round too (not a rug — under PROP_STEP_OVER)
  const blocks = markers
    .filter((m) => m.own?.inside && m.own.top >= PROP_STEP_OVER && !Object.values(pieces).some((p) => p?.marker === m))
    .map((m) => m.own);
  return {
    id, object, root, file: fileOf(object), spec, pieces,
    upper: object.getObjectByName(spec.upper) ?? null,
    origin: { x: origin.x, y: origin.y, z: origin.z }, yaw, scale, halfW, halfD,
    door: { x: doorLocal.x, halfW: spec.doorHalfW * scale, h: (spec.doorTop - spec.floorY) * scale },
    cameraTop: (spec.cameraTop - spec.floorY) * scale,
    markers, toWorld, toLocal, measure,
    shopProps,         // (shop_ props exported with the house, taken out: { kind, object, parent } — setWalkInShop)
    furniture: null,   // furnishWalkInHouses(): the props it put in (under `root`)
    shopFurniture: [], // (…the shop_ markers' among them: { marker, prop } — hidden till it's a shop)
    shop: null,        // setWalkInShop(): { tables, counter, blocks } — made once, kept
    shopOn: false,
    homeLook: null,    // (its own pieces / blocks while it's a shop)
    doorLeaf: null,    // (door.glb in the doorway — shown while shut: setWalkInDoorShut)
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
    if (Math.abs(l.x) < h.halfW + margin && Math.abs(l.z) < h.halfD + margin) return h;
  }
  return null;
}

// The props' models, loaded once each (a kind's model → its scene, or null)
const propModels = new Map();
const loadPropModel = (kind) => {
  if (!PROP_MODELS[kind]) return Promise.resolve(null);
  if (!propModels.has(kind)) {
    propModels.set(kind, new GLTFLoader().loadAsync(PROP_DIR + PROP_MODELS[kind]).then((gltf) => gltf.scene)
      .catch((e) => { console.warn(`[walkInHouses] ${kind} model failed to load:`, e); return null; }));
  }
  return propModels.get(kind);
};

// A kind's model (its scene) into a marker's frame: the matrix that takes it from where it was
// exported to under a marker (PROP_MODELS' note), or null (stand it on the marker instead)
const _frame = new THREE.Matrix4();
function markerFrame(h, kind, src) {
  if (src.children.some((c) => c.userData?.prop_frame === 'marker')) return _frame.identity();
  const at = src.children[0]?.position;
  if (!at) return null;
  let source = null;
  let best = SOURCE_NEAR;
  for (const m of h.markers) {
    if (m.kind !== kind || !m.node) continue;
    const d = m.node.position.distanceTo(at);
    if (d < best) { best = d; source = m.node; }
  }
  if (!source) return null;
  source.updateMatrix();
  return _frame.copy(source.matrix).invert();
}

/**
 * Puts each house's props in: at every marker with no prop of its own, the kind's
 * model (PROP_MODELS) under the house model's scene, in its frame — its box's bottom middle on the
 * marker; shop_ ones hidden till the house is made a shop (setWalkInShop). The bed / table / bench footprints are measured from them
 * (`pieces`, the same objects Town's rooms hold), the other props inside walked round (`blocks`);
 * the door's leaf hidden till shut. `prepare(object, house)`: the game's look on each (colours,
 * art style). Async (the models); a house furnished already is skipped.
 */
export async function furnishWalkInHouses(houses, { prepare = null } = {}) {
  const wanted = new Set();
  for (const h of houses) for (const m of h.markers) if (!m.own && !m.object && PROP_MODELS[m.kind]) wanted.add(m.kind);
  const models = new Map(await Promise.all([...wanted].map(async (k) => [k, await loadPropModel(k)])));
  await Promise.all(houses.map((h) => dressSurfaces(h, prepare)));
  for (const h of houses) {
    if (h.furniture) continue;
    h.furniture = [];
    for (const m of h.markers) {
      const src = !m.own && !m.object ? models.get(m.kind) : null;
      if (!src) continue;
      // (relative to its marker: under the marker — the door's leaf is fitted to the doorway instead)
      const rel = m.kind !== 'door' ? markerFrame(h, m.kind, src) : null;
      let prop = src.clone(true);
      if (rel) {
        const wrap = new THREE.Group();
        wrap.matrixAutoUpdate = false;
        wrap.matrix.copy(rel);
        wrap.add(prop);
        prop = wrap;
      }
      prop.name = `walkIn_${m.kind}`;
      prop.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      prepare?.(prop, h);
      (rel ? m.node : h.root).add(prop);
      prop.updateMatrixWorld(true);
      if (rel) {
        prop.userData.walkInMarker = m;
        if (m.marker === 'shop') {
          prop.visible = h.shopOn;
          h.shopFurniture.push({ marker: m, prop });
          h.furniture.push(prop);
          continue;
        }
        h.furniture.push(prop);
        const own = h.measure(prop);
        const piece = h.pieces[m.kind];
        if (piece?.marker === m) Object.assign(piece, own);
        else if (own.inside && own.top >= PROP_STEP_OVER) h.blocks.push(own);
        continue;
      }
      boxInFrame(prop, h.root, _box);
      // The door's leaf fits the doorway (DOOR_LEAF_OVERLAP past its sides and top, into the frame)
      if (m.kind === 'door') {
        const { doorHalfW, doorTop } = h.spec;
        prop.scale.x *= (doorHalfW * 2 + DOOR_LEAF_OVERLAP * 2) / Math.max(1e-3, _box.max.x - _box.min.x);
        prop.scale.y *= (doorTop + DOOR_LEAF_OVERLAP - m.at.y) / Math.max(1e-3, _box.max.y - _box.min.y);
        prop.updateMatrixWorld(true);
        boxInFrame(prop, h.root, _box);
      }
      // (stood on its marker: its box's bottom middle there, in the model's frame)
      prop.position.x += m.at.x - (_box.min.x + _box.max.x) / 2;
      prop.position.y += m.at.y - _box.min.y;
      prop.position.z += m.at.z - (_box.min.z + _box.max.z) / 2;
      h.furniture.push(prop);
      prop.userData.walkInMarker = m;
      if (m.marker === 'shop') {
        // (a shop's: hidden till the house is one — setWalkInShop measures it then)
        prop.visible = h.shopOn;
        h.shopFurniture.push({ marker: m, prop });
        continue;
      }
      if (m.kind === 'door') {
        prop.visible = h.doorShut;
        h.doorLeaf = prop;
        continue;
      }
      const own = h.measure(prop);
      const piece = h.pieces[m.kind];
      if (piece?.marker === m) Object.assign(piece, own);
      else if (own.inside && own.top >= PROP_STEP_OVER) h.blocks.push(own);
    }
  }
}

// A house's home furniture inside (its bed, table… — not the door, nor what stands outside):
// the objects (furnished, or exported with the house)
const homeInside = (h) => {
  const out = [];
  for (const m of h.markers) if (m.marker !== 'shop' && m.object && m.own?.inside) out.push(m.object);
  for (const prop of h.furniture ?? []) {
    const m = prop.userData.walkInMarker;
    if (!m || m.marker === 'shop' || m.kind === 'door') continue;
    const own = h.measure(prop);
    if (own.inside) out.push(prop);
  }
  return out;
};

/**
 * Makes a walk-in house a shop (Town's — on) or a home again (off): as a shop its home furniture
 * inside (the bed, the table…) is hidden and its shop_ props shown — exported with the house, or
 * the kind's model (furnishWalkInHouses) — and walked round instead (`pieces` / `blocks`).
 * → its shop: { tables: [footprint], counter: footprint | null, props: [{ kind, own }], blocks }
 * (footprints local, as `measure` gives them; `blocks` the ones inside walked round — the same
 * array while it's a shop, so what's pushed in (Town's mystery chest) stays). null: no shop_ props
 * (or `h` none). Furnish the house first (its shop_ models).
 */
export function setWalkInShop(h, on) {
  if (!h) return null;
  if (on && !h.shopOn) {
    const home = homeInside(h);
    const objects = [
      ...h.shopProps.map((s) => { if (!s.object.parent) s.parent.add(s.object); return { kind: s.kind, object: s.object }; }),
      ...h.shopFurniture.map((f) => ({ kind: f.marker.kind, object: f.prop })),
    ];
    if (!objects.length) {
      for (const s of h.shopProps) s.object.removeFromParent();
      return null;
    }
    h.shopOn = true;
    h.homeLook = { pieces: h.pieces, blocks: h.blocks, hidden: home };
    for (const o of home) o.visible = false;
    for (const { object } of objects) object.visible = true;
    if (!h.shop) {
      const props = objects.map(({ kind, object }) => ({ kind, own: h.measure(object) }));
      h.shop = {
        props,
        tables: props.filter((p) => p.kind === 'table').map((p) => p.own),
        counter: props.find((p) => p.kind === 'counter')?.own ?? null,
        blocks: props.filter((p) => p.own.inside && p.own.top >= PROP_STEP_OVER).map((p) => p.own),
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
    for (const f of h.shopFurniture) f.prop.visible = false;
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
const inWalls = (h, l) => Math.abs(l.x) < h.halfW && Math.abs(l.z) < h.halfD;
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
    const c = { x: THREE.MathUtils.clamp(l.x, -h.halfW + WALL_KEEP, h.halfW - WALL_KEEP), z: THREE.MathUtils.clamp(l.z, -h.halfD + WALL_KEEP, h.halfD - WALL_KEEP) };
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
  const mx = h.halfW - CAMERA_WALL_GAP;
  const mz = h.halfD - CAMERA_WALL_GAP;
  const cx = THREE.MathUtils.clamp(l.x, -mx, mx);
  const cz = THREE.MathUtils.clamp(l.z, -mz, mz);
  const lost = Math.hypot(l.x - cx, l.z - cz);
  const top = h.origin.y + h.cameraTop;
  if (lost < 1e-4 && camera.position.y <= top) return;
  const w = h.toWorld(cx, cz);
  camera.position.set(w.x, Math.min(top, camera.position.y + lost * 0.7), w.z);
  camera.lookAt(_v.set(controls.playerX, controls.playerY + 0.75, controls.playerZ));
  camera.updateMatrixWorld();
}
