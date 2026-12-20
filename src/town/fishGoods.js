// Town: the catch as things — every fish good (townEconomy.js `model`: the koi, the golden fish,
// a sea creature's FISH_KINDS one) drawn from its own GLB, raw or cooked (browned):
//   - fishGoodIconEl(g, span) — the bag's / the Cook list's / the restaurant's picture of it: the
//     model rendered once into a small image (a WebGLRenderer of its own, ICON_PX square), the
//     emoji until it's ready. fishIconsVersion() goes up as each one comes in (for the panels'
//     redraw signatures).
//   - createFishGoodMesh(g, len) — a model of it `len` m long lying back up (a stall's / a plate's),
//     filled in once its GLB is in.

import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadFishTemplate } from '../items/fishModels.js';
import { loadSeaCreature } from './diveCreatures.js';
import { GOODS } from './townEconomy.js';

const ICON_PX = 96;
const COOKED_TINT = new THREE.Color(0x8a4a1c);

const modelOf = (g) => GOODS[g]?.model ?? null;
const isFishGood = (g) => !!modelOf(g);

// The model's normalised group (1 long, head +X, back +Y, centred) → a promise
const templateOf = (model) => (model === 'koi' || model === 'golden'
  ? loadFishTemplate(model) : loadSeaCreature(model).then((t) => t?.scene ?? null));

// A copy of the template; cooked: its colours browned (the restaurant's look for cooked food)
function copyOf(template, cooked) {
  const c = cloneSkinned(template);
  if (cooked) {
    c.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const tint = (m) => {
        const n = m.clone();
        if (n.color) n.color.multiplyScalar(0.55).lerp(COOKED_TINT, 0.45);
        if (n.emissive) n.emissive.multiplyScalar(0.3);
        return n;
      };
      o.material = Array.isArray(o.material) ? o.material.map(tint) : tint(o.material);
    });
  }
  return c;
}

// ── The pictures ──
const icons = new Map();     // good → data URL ('' if it couldn't be drawn)
const queued = new Set();
let version = 0;
let renderer = null, scene = null, camera = null;
let chain = Promise.resolve();

function setup() {
  if (renderer) return true;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  } catch (e) {
    console.warn('[fishGoods] no renderer for the pictures:', e);
    return false;
  }
  renderer.setPixelRatio(1);
  renderer.setSize(ICON_PX, ICON_PX, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6f7f90, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.4);
  sun.position.set(0.6, 2, 1.4);
  scene.add(sun);
  camera = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.01, 20);
  return true;
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _mid = new THREE.Vector3();
// The drawn pixels' bounds as shares of the picture (x0, x1, y0, y1 from the top-left), or null
let readCanvas = null;
function drawnBounds() {
  readCanvas ??= Object.assign(document.createElement('canvas'), { width: ICON_PX, height: ICON_PX });
  const c2 = readCanvas.getContext('2d', { willReadFrequently: true });
  c2.clearRect(0, 0, ICON_PX, ICON_PX);
  c2.drawImage(renderer.domElement, 0, 0);
  const px = c2.getImageData(0, 0, ICON_PX, ICON_PX).data;
  let x0 = ICON_PX, x1 = -1, y0 = ICON_PX, y1 = -1;
  for (let y = 0; y < ICON_PX; y++) {
    for (let x = 0; x < ICON_PX; x++) {
      if (px[(y * ICON_PX + x) * 4 + 3] < 16) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 < x0 || y1 < y0) return null;
  return { x0: x0 / ICON_PX, x1: (x1 + 1) / ICON_PX, y0: y0 / ICON_PX, y1: (y1 + 1) / ICON_PX };
}

function draw(g, template) {
  if (!setup()) return '';
  const fish = copyOf(template, !!GOODS[g].cooked);
  // (seen from the front, a little above; head up to the right)
  const holder = new THREE.Group();
  holder.add(fish);
  holder.rotation.set(0.5, -0.35, 0.55, 'ZXY');
  scene.add(holder);
  holder.updateMatrixWorld(true);
  // (posed bones, so the box is the posed body's — measured vertex by vertex)
  holder.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); });
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  _box.setFromObject(holder, true);
  _box.getSize(_size);
  _box.getCenter(_mid);
  const half = Math.max(_size.x, _size.y) * 0.56;
  camera.left = _mid.x - half; camera.right = _mid.x + half;
  camera.top = _mid.y + half; camera.bottom = _mid.y - half;
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  // (then framed again on what was drawn — a skinned model's box can be far bigger than it)
  const seen = drawnBounds();
  if (seen) {
    const w = camera.right - camera.left, h = camera.top - camera.bottom;
    const x0 = camera.left + seen.x0 * w, x1 = camera.left + seen.x1 * w;
    const y1 = camera.top - seen.y0 * h, y0 = camera.top - seen.y1 * h;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const half2 = Math.max(x1 - x0, y1 - y0) * 0.56;
    camera.left = cx - half2; camera.right = cx + half2;
    camera.top = cy + half2; camera.bottom = cy - half2;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }
  const url = renderer.domElement.toDataURL('image/png');
  scene.remove(holder);
  if (GOODS[g].cooked) fish.traverse((o) => { if (o.isMesh) [].concat(o.material).forEach((m) => m.dispose()); });
  return url;
}

function queueIcon(g) {
  if (queued.has(g) || !isFishGood(g)) return;
  queued.add(g);
  chain = chain.then(() => templateOf(modelOf(g))).then((t) => {
    let url = '';
    try { url = t ? draw(g, t) : ''; } catch (e) { console.warn(`[fishGoods] ${g}'s picture failed:`, e); }
    icons.set(g, url);
    if (url) version += 1;
  });
}

/** Bumped as each picture comes in — put it in a panel's redraw signature. */
export const fishIconsVersion = () => version;

/**
 * The picture of fish good `g` in `span` (a `town-book-good-icon` with the emoji in it): the
 * emoji stays till the picture's drawn (it's started here). Other goods: `span` as it is.
 */
export function fishGoodIconEl(g, span) {
  if (!isFishGood(g)) return span;
  const url = icons.get(g);
  if (url == null) { queueIcon(g); return span; }
  if (!url) return span;
  const img = document.createElement('img');
  img.className = 'town-good-pic';
  img.src = url;
  img.alt = GOODS[g].label;
  img.draggable = false;
  span.replaceChildren(img);
  return span;
}

// (the ones laid on their side on a counter / a plate, as a fish is; the rest — the crab, the
// lobster, the squid — lie back up)
const ON_SIDE = new Set(['koi', 'golden', 'clownFish', 'doryFish', 'brownFish', 'tunaFish']);

/**
 * A fish good's model `len` m long, lying on a counter / a plate — its underside at y = 0, head
 * +X (filled in once its GLB is in).
 */
export function createFishGoodMesh(g, len = 0.26) {
  const group = new THREE.Group();
  const model = modelOf(g);
  if (!model) return group;
  templateOf(model).then((t) => {
    if (!t) return;
    const c = copyOf(t, !!GOODS[g].cooked);
    c.scale.multiplyScalar(len);
    c.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    const lie = new THREE.Group();
    if (ON_SIDE.has(model)) lie.rotation.x = Math.PI / 2;
    lie.add(c);
    // (measured on its own, before it's put in: its own space is the world's)
    lie.updateMatrixWorld(true);
    lie.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); });
    const box = new THREE.Box3().setFromObject(lie, true);
    if (Number.isFinite(box.min.y)) lie.position.y = -box.min.y;
    group.add(lie);
  }).catch(() => {});
  return group;
}
