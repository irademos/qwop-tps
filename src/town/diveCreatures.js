// Town diving: the sea creatures that swim by under water besides the koi — rigged, animated
// low-poly animals from rkuhlf's "Aquatic Animal Models" pack (credits.json), each trimmed to
// one clip (renamed "Swim") and meshopt-compressed (public/assets/props/sea/*.glb).
//
// Three kinds (`kind`):
//   - 'fish'  — catchable like a koi: speared on the underwater bow's string and reeled in, or
//               grabbed and steered ashore → onCatch (townFishing.js landDiveFish: +fish, the
//               popup named after it — `label` / `icon`; each lands as its own `good` — a
//               Grouper, a Crab, a Squid… in the bag, cooked into its own dish: townEconomy.js
//               FISH_KINDS). The crab and lobster are 'fish' too, but walk
//               along the bottom (`bottom`).
//   - 'ride'  — grab on and be pulled along (steered like a grabbed fish), but never caught: it
//               turns back from the shallows even when steered there, and an arrow glances off
//               it (townDive.js `bounceOff`).
// Some only swim in the deep of the Underwater sea floor (`zone: 'deep'` — the whale, the turtle,
// the squid, the octopus, mostly the tuna); see `creatureWeight`.
// The aggressive one, the hammerhead, isn't here: it's diveShark.js with HAMMERHEAD (below) —
// it prowls, charges, bites, and tows / runs aground like the jaguar shark.
//
// Every model is normalised like fishModels.js' koi: 1 long along the way it swims (its
// `axis` — most face −Z; the squid jets mantle first, +Z; the octopus darts body first, +Y; the
// crab walks sideways, +X), centred, head turned to +X, back +Y — so townDive.js turns them all
// the same way (rotation.y = heading − π/2). `girth` (its thickest across ÷ its length) gives
// how far from its body line it can be grabbed / hit, and how big ones are held (`holdBack`).

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { stylizeObject } from '../environment/artStyle.js';

const SEA = '/assets/props/sea/';

// weight: how often one turns up among the passers-by (the koi's KOI_WEIGHT, below)
// len: m along its axis (random in the range) · speed: m/s wandering · grabSpeed: × townDive's
// GRAB_SPEED once grabbed · anim: the clip's speed wandering (× more grabbed / hooked)
// near / gone / life / minDepth: override townDive's FISH_NEAR / FISH_GONE_DIST / FISH_LIFE_S /
// the 1.2 m of water a fish needs · bottom: walks the bottom (turns up only within BOTTOM_NEAR
// under the player)
// Where: zone 'deep' — only in the deep of the Underwater sea floor (townDive.js `deepAt`: its
// pack, over DEEP_WATER of water) unless it has a `shallowWeight` (then that, elsewhere — rarely);
// `deepWeight`: its weight down there instead of `weight` (the reef fish thin out)
// good: a 'fish' landed is one of this good (townEconomy.js FISH_KINDS — its own price / dish)
// guide: grabbed outside the deep it takes them down there (townDive.js `grab.guide`)
export const SEA_CREATURES = {
  brownFish: { label: 'Grouper', icon: '🐟', url: `${SEA}brown_fish.glb?v=1`, axis: '-z', kind: 'fish', good: 'grouper', weight: 12, len: [0.55, 0.85], speed: [0.7, 1.3], grabSpeed: 1 },
  clownFish: { label: 'Clownfish', icon: '🐠', url: `${SEA}clown_fish.glb?v=1`, axis: '-z', kind: 'fish', good: 'clownfish', weight: 9, deepWeight: 2, len: [0.3, 0.42], speed: [0.8, 1.4], grabSpeed: 0.8 },
  doryFish: { label: 'Blue Tang', icon: '🐡', url: `${SEA}dory_fish.glb?v=1`, axis: '-z', kind: 'fish', good: 'blueTang', weight: 9, deepWeight: 2, len: [0.35, 0.5], speed: [0.8, 1.4], grabSpeed: 0.85 },
  tunaFish: { label: 'Tuna', icon: '🐟', url: `${SEA}tuna_fish.glb?v=1`, axis: '-z', kind: 'fish', good: 'tuna', zone: 'deep', weight: 9, shallowWeight: 2, len: [0.9, 1.3], speed: [1, 1.7], grabSpeed: 1.15 },
  crab: { label: 'Crab', icon: '🦀', url: `${SEA}crab.glb?v=1`, axis: '+x', kind: 'fish', good: 'crab', bottom: true, weight: 6, len: [0.35, 0.55], speed: [0.35, 0.6], grabSpeed: 0.45, anim: 1.4 },
  lobster: { label: 'Lobster', icon: '🦞', url: `${SEA}lobster.glb?v=1`, axis: '-z', kind: 'fish', good: 'lobster', bottom: true, weight: 5, len: [0.45, 0.65], speed: [0.3, 0.55], grabSpeed: 0.5 },
  // (rarely up in the shallows — grabbed there, it takes them down to the deep: `guide`)
  turtle: { label: 'Sea turtle', icon: '🐢', url: `${SEA}turtle.glb?v=1`, axis: '-z', kind: 'ride', zone: 'deep', weight: 6, shallowWeight: 1.2, guide: true, len: [1, 1.4], speed: [0.6, 1], grabSpeed: 0.75, anim: 0.8 },
  stingray: { label: 'Stingray', icon: '🐟', url: `${SEA}stingray.glb?v=1`, axis: '-z', kind: 'ride', weight: 5, len: [1.4, 2], speed: [0.7, 1.2], grabSpeed: 0.9, anim: 0.8 },
  eel: { label: 'Eel', icon: '🐍', url: `${SEA}eel.glb?v=1`, axis: '-z', kind: 'ride', weight: 4, len: [1.2, 1.8], speed: [0.7, 1.2], grabSpeed: 0.85 },
  // (speared and landed: a Squid in the bag — the dearest catch)
  squid: { label: 'Squid', icon: '🦑', url: `${SEA}squid.glb?v=1`, axis: '+z', kind: 'fish', good: 'squid', zone: 'deep', weight: 7, len: [0.8, 1.2], speed: [0.8, 1.4], grabSpeed: 1.1 },
  octopus: { label: 'Octopus', icon: '🐙', url: `${SEA}octopus.glb?v=1`, axis: '+y', kind: 'ride', zone: 'deep', weight: 4, len: [0.8, 1.1], speed: [0.5, 0.9], grabSpeed: 0.9, anim: 0.6 },
  whale: { label: 'Whale', icon: '🐋', url: `${SEA}whale.glb?v=1`, axis: '-z', kind: 'ride', zone: 'deep', weight: 3, len: [8, 11], speed: [1.2, 1.8], grabSpeed: 0.6, anim: 0.5,
    near: [13, 18], gone: 40, life: [28, 40], minDepth: 10 },
};
/** A creature's weight where the water is deep (`deep` — townDive.js deepAt) or not. */
export const creatureWeight = (sp, deep) => (deep ? sp.deepWeight ?? sp.weight
  : sp.zone === 'deep' ? sp.shallowWeight ?? 0 : sp.weight);
export const KOI_WEIGHT = 30;       // the koi's share among the weights above
export const KOI_DEEP_WEIGHT = 18;  // …in the deep (fewer koi, more of the rest)
export const BOTTOM_NEAR = 8;       // m: the bottom within this under the player for a crab / lobster to turn up

// The hammerhead: diveShark.js with these (the jaguar shark's defaults otherwise)
export const HAMMERHEAD = {
  name: 'hammerhead',
  url: `${SEA}hammerhead.glb?v=1`,
  len: 3.6,
  headNegZ: true,     // (its head is −Z, swimming)
  meshopt: true,
};

// Axis → the turn that brings it to +Z (then +Z → +X like the koi)
const AXIS_TURN = {
  '-z': new THREE.Euler(0, Math.PI, 0),
  '+z': new THREE.Euler(0, 0, 0),
  '+x': new THREE.Euler(0, -Math.PI / 2, 0),
  '+y': new THREE.Euler(Math.PI / 2, 0, 0),
};

const templates = new Map();   // id → { scene, clip, girth }
const loading = new Map();     // id → promise
let loader = null;

function loadCreature(id) {
  if (loading.has(id)) return loading.get(id);
  const sp = SEA_CREATURES[id];
  loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const p = loader.loadAsync(sp.url).then((g) => {
    const model = g.scene;
    stylizeObject(model);
    model.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.frustumCulled = false; } });
    const clip = g.animations[0] || null;
    // (measured posed — the clip's first frame — turned so it swims along +Z)
    const turn = new THREE.Group();
    turn.rotation.copy(AXIS_TURN[sp.axis] || AXIS_TURN['-z']);
    turn.add(model);
    if (clip) { const mx = new THREE.AnimationMixer(model); mx.clipAction(clip).play(); mx.update(0); }
    turn.updateMatrixWorld(true);
    const box = new THREE.Box3(), part = new THREE.Box3();
    model.traverse((o) => {
      if (o.isSkinnedMesh) { o.computeBoundingBox(); box.union(part.copy(o.boundingBox).applyMatrix4(o.matrixWorld)); }
      else if (o.isMesh) box.expandByObject(o);
    });
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const L = Math.max(size.z, 1e-6);
    turn.position.copy(c).multiplyScalar(-1);
    const unit = new THREE.Group();   // 1 long along +Z, centred
    unit.add(turn);
    unit.scale.setScalar(1 / L);
    const scene = new THREE.Group();  // head +X (as the koi)
    scene.rotation.y = Math.PI / 2;
    scene.add(unit);
    const t = { scene, clip, girth: Math.max(size.x, size.y) / L, height: size.y / L };
    templates.set(id, t);
    return t;
  }).catch((err) => { console.warn(`[diveCreatures] ${id} failed to load:`, err); return null; });
  loading.set(id, p);
  return p;
}

/** A creature's template → a promise of { scene, clip, girth, height } (null if it failed). */
export const loadSeaCreature = (id) => (SEA_CREATURES[id] ? loadCreature(id) : Promise.resolve(null));

/** Start every creature loading (the first dive). */
export function preloadSeaCreatures() {
  for (const id of Object.keys(SEA_CREATURES)) loadCreature(id);
}
export const isSeaCreatureReady = (id) => templates.has(id);

/**
 * A creature `len` m long, head +X, back +Y, centred, playing its clip — or null if it isn't
 * loaded yet. → { mesh, mixer, action, girth, height }
 */
export function createSeaCreature(id, len) {
  const t = templates.get(id);
  if (!t) { loadCreature(id); return null; }
  const mesh = new THREE.Group();
  const inner = cloneSkinned(t.scene);
  mesh.add(inner);
  mesh.scale.setScalar(len);
  let mixer = null, action = null;
  if (t.clip) {
    // (the skinned model inside the clone: the mixer runs on it, so the clip's bone names resolve)
    const model = inner.children[0].children[0].children[0];
    mixer = new THREE.AnimationMixer(model);
    action = mixer.clipAction(t.clip);
    action.time = Math.random() * t.clip.duration;
    action.play();
  }
  return { mesh, mixer, action, girth: t.girth, height: t.height };
}
