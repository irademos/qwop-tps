// Town: the restaurant's chopping table (the far-left big table at the back — townRestaurant.js
// planRestaurant's `chop`). With a raw fish in the bag, Chop fish lays one out along the table
// and a knife hangs over its left end: a guided chop. With the phone, only its up / down counts
// (the blade's pitch — playerModel.userData.gyroArmQuat, the sword's pose): swing it down and the
// knife comes down and cuts; lift it and the knife moves along to the next cut on the right.
// CUTS cuts and the fish is chopped fish (GOODS choppedFish — served at dinner). Without a gyro,
// a Chop button does each cut. The pieces are the fish model clipped to each slice (world-space
// clipping planes), pushed apart a little at every cut.

import * as THREE from 'three';
import { GOODS } from './townEconomy.js';
import { createKoiFishMesh } from '../items/fishModels.js';

const CUTS = 4;                  // chops along a fish
const FISH_LEN = 0.72;           // m long, laid on the table
const CUT_AT = [-0.3, -0.1, 0.1, 0.3];   // × FISH_LEN along the fish (left → right): the cuts
const GAP = 0.035;               // m each cut pushes the pieces right of it along
const FISH_IN = 0.4;             // m in from the table's room-side edge: the fish
const REACH = 1.4;               // m off the table's edge: its buttons
const LEAVE = 2.4;               // m off it: walked away (the chop's dropped)
const DOWN_DEG = 20;             // the blade's pitch under this: a chop…
const UP_DEG = 48;               // …over this: lifted (the knife moves on)
const PITCH_LOW = 8;             // the knife's height follows the pitch between these
const PITCH_HIGH = 62;
const KNIFE_LIFT = 0.3;          // m over the fish at the top of its swing
const KNIFE_SLIDE = 10;          // /s the knife slides along to the next cut
const BUTTON_CHOP_S = 0.32;      // s a button chop takes (down and up again)
const DONE_S = 0.9;              // s the chopped fish stays before it's bagged
const GYRO_MAX_AGE_MS = 400;     // the phone's pose counts this long
const CAM_BACK = 0.95;           // m back from the fish (toward the player) the camera looks down from…
const CAM_UP = 0.8;              // …and up over the table
const CAM_FOV = 50;
const CAM_LERP = 6;              // /s the camera eases to the board (and back)
const CAM_DONE = 0.03;           // m — back with the player controls' camera
const KNIFE_TURN = 0.45;         // rad the knife's turned off square, so its blade shows

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _u = new THREE.Vector3();

// The knife: a broad blade (edge down) on a wooden handle, along +X, the blade's middle at 0
function makeKnife() {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xd6dbe0, roughness: 0.25, metalness: 0.8 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4325, roughness: 0.8, metalness: 0 });
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.008), steel);
  blade.position.y = 0.05;
  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.032, 0.026), wood);
  handle.position.set(0.19, 0.08, 0);
  g.add(blade, handle);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  return g;
}
// A line across the fish where the next cut goes (its group turned along the fish: +X)
function makeGuide() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.012, 0.22), new THREE.MeshBasicMaterial({
    color: 0xffe08a, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false,
  }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = 10;   // (drawn over the fish)
  g.add(m);
  return g;
}
function disposeObject(o) {
  o.parent?.remove(o);
  o.traverse((m) => {
    if (!m.isMesh) return;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    for (const x of mats) x?.dispose?.();
  });
}

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownChopping(T, ctx) {
  let C = null;   // the chop under way: { table, o, u, w, y, pieces, cut, phase, x, knife, guide, … }
  const P = () => T.layout?.places.restaurant ?? null;
  const table = () => P()?.chop ?? null;
  const inside = () => T.inRoom === 'restaurant';
  // How far the player is off the chopping table's edge (m)
  const tableDist = () => {
    const t = table();
    if (!t || !inside()) return Infinity;
    const p = T.playerPos();
    const l = P().house.toLocal(p.x, p.z);
    return Math.hypot(Math.max(t.x0 - l.x, 0, l.x - t.x1), Math.max(t.z0 - l.z, 0, l.z - t.z1));
  };
  // The phone's blade pitch (degrees up from level), or null with no live gyro
  const phonePitch = () => {
    if (!ctx.hasGyro()) return null;
    const ud = ctx.getPlayerModel?.()?.userData;
    const gq = ud?.gyroArmQuat;
    if (!gq || performance.now() - (ud.gyroArmTime || 0) > GYRO_MAX_AGE_MS) return null;
    _v.set(0, 0, 1).applyQuaternion(gq);
    return THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(_v.y, -1, 1)));
  };

  // Each piece's clipping planes, from where its slice of the fish is now
  const clipPiece = (pc) => {
    const a = C.o.dot(C.u);
    pc.planes[0].normal.copy(C.u);
    pc.planes[0].constant = -(a + pc.a + pc.off);
    pc.planes[1].normal.copy(C.u).negate();
    pc.planes[1].constant = a + pc.b + pc.off;
    pc.g.position.copy(C.o).addScaledVector(C.u, pc.off);
  };
  // (the fish's materials, each piece its own — once its model's in)
  const fillPiece = (pc) => {
    if (pc.filled || !pc.g.children[0]?.children.length) return;
    pc.filled = true;
    pc.g.traverse((m) => {
      if (!m.isMesh || !m.material) return;
      m.material = m.material.clone();
      m.material.clippingPlanes = pc.planes;
      m.material.clipShadows = true;
      m.material.side = THREE.DoubleSide;   // (the cut face shows the inside, not nothing)
    });
  };

  const start = () => {
    const t = table();
    if (!t || C) return;
    if (T.restaurant?.carrying) { T.feedLine('Hands full — put the dish down first.'); return; }
    if ((T.goods.fish || 0) < 1) { T.feedLine('You need a raw fish to chop — catch one, or buy one at the Fishmonger.'); return; }
    ctx.putWeaponsAway?.();
    if (ctx.renderer) ctx.renderer.localClippingEnabled = true;
    const R = P();
    const house = R.house;
    const y = house.origin.y + t.top;
    // (along the table's long way, near its room-side edge)
    const half = (t.alongX ? t.z1 - t.z0 : t.x1 - t.x0) / 2;
    const inset = Math.max(0, half - FISH_IN);
    const lx = t.cx + t.roomSide.x * inset;
    const lz = t.cz + t.roomSide.z * inset;
    const c = house.toWorld(lx, lz);
    const e = house.toWorld(lx + (t.alongX ? 1 : 0), lz + (t.alongX ? 0 : 1));
    const u = new THREE.Vector3(e.x - c.x, 0, e.z - c.z).normalize();
    // (left → right as the player sees it: from where they stand, facing the table)
    const p = T.playerPos();
    _v.set(c.x - p.x, 0, c.z - p.z).normalize();
    const right = _u.set(-_v.z, 0, _v.x);
    if (u.dot(right) < 0) u.negate();
    const o = new THREE.Vector3(c.x, y, c.z);
    C = {
      // (w: across the fish, toward the player; with the phone, lifted first — 'lift')
      o, u, w: new THREE.Vector3(-u.z, 0, u.x), y, cut: 0, phase: phonePitch() != null ? 'lift' : 'ready', x: CUT_AT[0] * FISH_LEN - 0.2,
      height: KNIFE_LIFT, pieces: [], knife: makeKnife(), guide: makeGuide(), doneAt: 0, buttonAt: 0,
      gyro: phonePitch() != null,
    };
    // (the slices between the cuts: CUTS + 1 pieces, the ends open)
    const edges = [-1, ...CUT_AT, 1];
    const yaw = Math.atan2(-u.z, u.x);
    for (let i = 0; i + 1 < edges.length; i++) {
      const g = new THREE.Group();
      const fish = createKoiFishMesh(FISH_LEN);
      // (on its side: the koi lies along +X, back +Y — rolled over onto the table)
      fish.rotation.x = Math.PI / 2;
      fish.position.y = 0.045;
      g.add(fish);
      g.rotation.y = yaw;
      const pc = {
        g, a: edges[i] * FISH_LEN, b: edges[i + 1] * FISH_LEN, off: 0, to: 0, filled: false,
        planes: [new THREE.Plane(), new THREE.Plane()],
      };
      T.root.add(g);
      C.pieces.push(pc);
      clipPiece(pc);
    }
    C.knife.rotation.y = yaw - Math.PI / 2 + KNIFE_TURN;   // (across the fish, its handle toward the player)
    C.guide.rotation.y = yaw;
    placeKnife(0);
    T.root.add(C.knife, C.guide);
    ctx.playSfx?.('pickup');
    T.feedLine(C.gyro
      ? 'Swing the phone down to chop — lift it to move along the fish.'
      : 'Press Chop for each cut along the fish.');
    T.actsAt = 0;
  };
  const stop = ({ quiet = false } = {}) => {
    if (!C) return;
    for (const pc of C.pieces) disposeObject(pc.g);
    disposeObject(C.knife);
    disposeObject(C.guide);
    C = null;
    if (!quiet) T.feedLine('Left the fish for now.');
    T.actsAt = 0;
  };
  // (the knife over the fish: along at C.x, up off it by C.height)
  const placeKnife = (dt) => {
    // (lifted after a cut: on to the next one; down: stays on the one it made)
    const i = C.phase === 'ready' ? C.cut : C.cut - 1;
    const target = i < 0 ? CUT_AT[0] * FISH_LEN : CUT_AT[Math.min(i, CUTS - 1)] * FISH_LEN;
    C.x += (target - C.x) * Math.min(1, dt * KNIFE_SLIDE);
    // (the handle toward the player: the blade's across the fish, its middle over the cut)
    C.knife.position.copy(C.o).addScaledVector(C.u, C.x).addScaledVector(C.w, 0.02);
    C.knife.position.y = C.y + 0.02 + C.height;
    // (the cut line: where the next chop lands)
    const next = C.cut < CUTS && C.phase === 'ready';
    C.guide.visible = next;
    if (next) {
      C.guide.position.copy(C.o).addScaledVector(C.u, CUT_AT[C.cut] * FISH_LEN);
      C.guide.position.y = C.y + 0.08;
    }
  };
  // A cut: the pieces right of it pushed along
  const chop = () => {
    if (!C || C.phase !== 'ready' || C.cut >= CUTS) return;
    for (let i = C.cut + 1; i < C.pieces.length; i++) C.pieces[i].to += GAP;
    C.cut += 1;
    C.phase = 'lift';
    ctx.playSfx?.('chop', C.knife.position);
    if (C.cut >= CUTS) {
      C.phase = 'done';
      C.doneAt = T.simT + DONE_S;
    }
    T.actsAt = 0;
  };
  const finish = () => {
    if ((T.goods.fish || 0) < 1) { stop({ quiet: true }); return; }
    T.goods.fish -= 1;
    T.goods.choppedFish = (T.goods.choppedFish || 0) + 1;
    T.renderGoods();
    ctx.playSfx?.('pickup');
    const g = GOODS.choppedFish;
    T.popup?.({ icon: g.emoji, title: g.label, sub: '+1 — serve it at dinner' });
    T.feedLine(`${g.emoji} Chopped fish! ${T.goods.fish ? `${T.goods.fish} raw fish left.` : ''}`.trim());
    stop({ quiet: true });
  };

  // ── The camera: down on the board while chopping, then back to the player controls' (after
  // they posed it this frame — townMode.js update, last) ──
  const cam = { on: false, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 60 };
  const _m = new THREE.Matrix4();
  const _want = new THREE.Vector3();
  const _look = new THREE.Vector3();
  const _cq = new THREE.Quaternion();
  const chopCamera = (dt) => {
    const camera = ctx.camera;
    if (!camera || (!C && !cam.on)) return;
    const k = 1 - Math.exp(-CAM_LERP * dt);
    if (C) {
      if (!cam.on) {
        cam.on = true;
        cam.pos.copy(camera.position);
        cam.quat.copy(camera.quaternion);
        cam.fov = camera.fov;
      }
      _look.copy(C.o).addScaledVector(C.u, C.x * 0.5);
      _look.y += 0.05;
      _want.copy(C.o).addScaledVector(C.w, CAM_BACK);
      _want.y += CAM_UP;
      _m.lookAt(_want, _look, THREE.Object3D.DEFAULT_UP);
      _cq.setFromRotationMatrix(_m);
      cam.pos.lerp(_want, k);
      cam.quat.slerp(_cq, k);
      cam.fov += (CAM_FOV - cam.fov) * k;
    } else {
      cam.pos.lerp(camera.position, Math.min(1, k * 1.6));
      cam.quat.slerp(camera.quaternion, Math.min(1, k * 1.6));
      cam.fov += (camera.fov - cam.fov) * Math.min(1, k * 1.6);
      if (cam.pos.distanceTo(camera.position) < CAM_DONE) {
        cam.on = false;
        ctx.setPlayerHidden?.(false);
        return;
      }
    }
    camera.position.copy(cam.pos);
    camera.quaternion.copy(cam.quat);
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    // (the board's framed from where the player stands: out of the way meanwhile)
    ctx.setPlayerHidden?.(true);
  };

  // ── Each frame (townMode.js update) ──
  const updateChopping = (dt) => {
    if (!C) return;
    // (walked off, down, in a fight, the fish gone)
    if (!inside() || tableDist() > LEAVE || ctx.isPlayerDead() || ctx.isPlayerArmed() || (T.goods.fish || 0) < 1) {
      stop({ quiet: !inside() || ctx.isPlayerDead() });
      return;
    }
    for (const pc of C.pieces) {
      fillPiece(pc);
      if (pc.off !== pc.to) {
        pc.off += (pc.to - pc.off) * Math.min(1, dt * 14);
        if (Math.abs(pc.to - pc.off) < 1e-4) pc.off = pc.to;
        clipPiece(pc);
      }
    }
    const pitch = phonePitch();
    if (pitch != null) {
      C.gyro = true;
      // (only the phone's up / down: the knife's height follows it)
      const k = THREE.MathUtils.clamp((pitch - PITCH_LOW) / (PITCH_HIGH - PITCH_LOW), 0, 1);
      C.height = KNIFE_LIFT * k;
      if (C.phase === 'ready' && pitch < DOWN_DEG) chop();
      else if (C.phase === 'lift' && pitch > UP_DEG) { C.phase = 'ready'; T.actsAt = 0; }
      // (just cut: the knife stays down in the fish till the phone's lifted)
      if ((C.phase === 'lift' && C.cut > 0) || C.phase === 'done') C.height = Math.min(C.height, 0.04);
    } else {
      // (a button chop: down, then back up and along)
      const s = C.buttonAt ? (T.simT - C.buttonAt) / BUTTON_CHOP_S : 1;
      if (s < 0.4) C.height = KNIFE_LIFT * (1 - s / 0.4);
      else {
        // (down: the cut — once a press, however long the frame)
        if (C.pressed) { C.pressed = false; chop(); }
        if (s < 0.5) C.height = 0;
        else { C.height = KNIFE_LIFT * Math.min(1, (s - 0.5) / 0.5); if (C.phase === 'lift') C.phase = 'ready'; }
      }
      if (C.phase === 'done') C.height = 0;
    }
    placeKnife(dt);
    if (C.phase === 'done' && T.simT >= C.doneAt) finish();
  };
  const buttonChop = () => {
    if (!C || C.phase !== 'ready' || C.pressed || (C.buttonAt && T.simT - C.buttonAt < BUTTON_CHOP_S)) return;
    C.buttonAt = T.simT;
    C.pressed = true;
  };

  // The chopping table's buttons (townActs.js computeActs — inside the restaurant)
  const chopActs = () => {
    if (!inside() || !table()) return [];
    if (C) {
      const out = [];
      if (!C.gyro && C.phase !== 'done') out.push({ key: 'chop:cut', label: `Chop (${C.cut + 1}/${CUTS})`, onClick: buttonChop });
      out.push({ key: 'chop:stop', label: 'Stop chopping', onClick: () => stop() });
      return out;
    }
    if (T.restaurant?.carrying || tableDist() > REACH) return [];
    const n = T.goods.fish || 0;
    return [{ key: 'chop:start', label: n ? `Chop fish (${n})` : 'Chop fish', onClick: start }];
  };
  const resetChopping = () => {
    stop({ quiet: true });
    if (cam.on) { cam.on = false; ctx.setPlayerHidden?.(false); }
  };

  Object.assign(T, {
    chopActs, chopCamera, resetChopping, updateChopping,
    chopDebug: () => ({ C, start, stop, chop, buttonChop, phonePitch, tableDist }),
  });
}
