/**
 * GLB character used by the local player, remote players and EnemyPlayers.
 *
 * The character (pumpkin.glb for players; pumpkin.glb, antler_guy.glb, frog_man.glb or
 * gemhorn_rigged.glb for enemies — all share the Mixamo skeleton; pick one with the `url` option) is animated with Mixamo
 * clips through fluffyCharacter.ts, which retargets by world-space rotation deltas
 * and adds fluffy secondary motion + shell fur. The clip drives the whole body
 * EXCEPT the arm chains (Shoulder → Arm → ForeArm → Hand): those are posed every
 * frame by a two-bone IK that reaches for the game's floating-hand targets (gyro
 * sword grip, fixed shield/gun hold, enemy AI swing/block targets). When a target
 * is beyond the arm's reach the arm stretches (up to armMaxStretch), in the spirit
 * of the elastic arms this replaces.
 *
 * Orientation: the GLB and Mixamo clips both face +Z, which is the game's
 * model-forward, so no Y180 correction is needed.
 *
 * Hand labels: the game's floating hands are mirrored — the 'right' hand group sits
 * at local +X, which is the character's anatomical LEFT when it faces +Z (and the
 * 'left' group sits at -X). ARM_CHAIN_FOR_HAND maps each floating hand to the arm on
 * the same side of the body so arms never cross.
 *
 * Frame order per character:
 *   setMoving() → animate(dt) → solveArm(...) for each hand → stepFluff(dt)
 *
 * Walk / run: while moving, the walk clip turns into the run clip once the character's
 * measured ground speed passes runSpeed (animate() measures it from the world position).
 *
 * Death: playDeath() plays deathClip once over the whole body (arm IK suspended, the
 * floating hands just follow the palms) until revive().
 *
 * One-shot actions: playAction(url) plays a clip once over the whole body (arm IK
 * suspended like death), then returns to walk/idle; actionProgress / actionActive
 * let the caller time events (e.g. the bomb thrower's release) against the clip.
 *
 * Reactions: playReaction(url) plays a clip once over the body like playAction(), but the arm
 * IK keeps the hands on whatever they hold (the hit / blocked stagger — smallHitClip /
 * blockedClip); it never cuts off a playAction() / playPose() / death.
 *
 * Poses: playPose(url) loops a clip over the whole body (arm IK suspended) until endPose()
 * (sitting on Town's broom — sitClip); playPose(url, { armIK: true }) keeps the IK arms on it
 * (Story: sitting on the rock, the flute held up).
 *
 * netClip: the clip one of these calls started ({ k: 'a' action | 'r' reaction | 'p' pose |
 * 'd' death, url, ik, n: a number new for each start }), null once back to walk / idle —
 * what a shared Town sends other players (playerModel.js localClipState / applyRemoteClip).
 *
 * Mii characters (isMiiCharacterUrl) have no arm bones: solveArm() leaves the floating
 * hands where the game put them, getPalmWorldPosition() returns a point beside the body,
 * and the hands are drawn by the Wii sword they hold (swordModel.js).
 *
 * Unrigged GLBs (no skeleton — villager.glb for now) get a StaticRig instead of the
 * FluffyCharacter: no clips, just a little procedural motion (breathing, a walking bob,
 * tipping over on death). Once the GLB is rigged it uses the normal path automatically.
 *
 * armIK: false (createGLBCharacterInstance option) leaves the arms to the clips
 * entirely — for characters with no floating-hand targets (the bomb thrower).
 * solveArm() then only snaps the target to the palm.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { FluffyCharacter, preloadAnimation } from './fluffyCharacter.ts';
import { stylizeObject, whenStyleReferenceReady } from '../environment/artStyle.js';
import { addBlobShadow } from '../environment/blobShadows.js';

// Every clip is an action in one GLB, named after the Mixamo FBX it came from. Bump ?v= whenever
// the GLB changes: .glb files are cached for a year (vercel.json) and by the service worker, so
// an old copy (without the new clips) would otherwise keep being used — everyone in a T-pose
const ANIM = '/models/animations/animations.glb?v=2#';
// (netClip's `n`: counts every clip start, across characters — a swapped model never repeats one)
let _netClipSeq = 0;

export const glbCharacterConfig = {
  url: '/models/glb_characters/gemhorn_rigged.glb?v=2',       // default character (enemies, bomber)
  villageBoyUrl: '/models/glb_characters/village_boy.glb?v=2', // default player character (unlocked from the start)
  villageGirlUrl: '/models/glb_characters/village_girl.glb?v=2', // playable from the start (never a Showdown boss); Town townsfolk
  frogManUrl: '/models/glb_characters/frog_man.glb?v=2',       // Showdown's base enemy; Showdown boss unlock
  antlerGuyUrl: '/models/glb_characters/antler_guy.glb?v=2',   // a quarter of the EnemyPlayers
  pumpkinUrl: '/models/glb_characters/pumpkin.glb?v=2',        // Multiplayer roster / Showdown unlock
  wizardUrl: '/models/glb_characters/wizard.glb?v=2',          // Multiplayer roster / Showdown unlock
  treeCreatureUrl: '/models/glb_characters/tree_creature.glb?v=2', // Multiplayer roster / Showdown unlock
  mii1Url: '/models/glb_characters/mii1.glb?v=2',              // Mii (no arms, see isMiiCharacterUrl); Classic only
  frogMomUrl: '/models/glb_characters/frog_mom.glb?v=3',       // Story: sitting on Tree Island (src/story/frogMom.js); roster / Showdown + Endless unlock; Town townsfolk
  oldGuyUrl: '/models/glb_characters/old_guy.glb?v=2',         // Old guy: roster / Showdown + Endless unlock; wand caster like the wizard; Town townsfolk
  pandaUrl: '/models/glb_characters/panda.glb?v=2',        // Panda: roster / Showdown + Endless unlock; Town townsfolk
  giantUrl: '/models/glb_characters/giant.glb?v=2',       // Tree Island's giant (src/characters/giant.js)
  villagerUrl: '/models/glb_characters/villager.glb?v=2',      // Showdown village quest giver; roster (story unlock). Unrigged for now (StaticRig)
  walkClip: ANIM + 'Walking', // the default walk (characterWalkClip — walkClipByUrl overrides it)
  // (bump a url's ?v= when its GLB changes — see ANIM above. The per-model tables below are
  // keyed by the url without its ?v= query: characterUrlKey)
  // Per-model walk clip
  walkClipByUrl: {
    '/models/glb_characters/old_guy.glb': ANIM + 'Old Man Walk',
    '/models/glb_characters/wizard.glb': ANIM + 'Old Man Walk',
    '/models/glb_characters/frog_man.glb': ANIM + 'Monster Walking',
    '/models/glb_characters/gemhorn_rigged.glb': ANIM + 'Monster Walking',
    '/models/glb_characters/frog_mom.glb': ANIM + 'Monster Walking',
    '/models/glb_characters/pumpkin.glb': ANIM + 'Monster Walking',
  },
  idleClip: ANIM + 'Breathing Idle',
  deathClip: ANIM + 'Flying Back Death', // played once (whole body, arms included) by playDeath()
  throwClip: ANIM + 'Throw', // bomb thrower's throw (playAction); right-handed
  runClip: ANIM + 'Slow Run',  // replaces the walk above runSpeed
  rollClip: ANIM + 'Roll',     // player's dodge roll (playAction)
  sitClip: ANIM + 'Sitting',   // riding Town's broom (playPose)
  crouchClip: ANIM + 'Crouch', // riding Town's cart (playPose)
  climbClip: ANIM + 'Climb',   // wall climbing (playPose — PlayerControls._updateClimb)
  swimClip: ANIM + 'Swimming',        // swimming in deep water (playPose — SWIM_CONFIG in controls.js)
  treadClip: ANIM + 'Treading Water', // still in deep water (playPose)
  smallHitClip: ANIM + 'Small Hit Reaction', // a hit that doesn't knock them down (playReaction)
  blockedClip: ANIM + 'Blocked Reaction',    // own swing blocked — the stagger (playReaction)
  clipFade: 0.2,           // seconds to crossfade walk <-> idle
  // Moving characters run once their measured ground speed (m/s, world space — every
  // player, remote player and enemy alike) goes above runSpeed, and walk again below
  // runSpeed * runStopRatio
  runSpeed: 3.0,
  runStopRatio: 0.8,
  targetHeight: 1.0,       // world height of the character (bind pose)
  // Per-model multiplier on targetHeight, keyed by url (every model is otherwise normalised to the same height)
  heightScaleByUrl: {
    '/models/glb_characters/tree_creature.glb': 1.4,
    '/models/glb_characters/gemhorn_rigged.glb': 1.4,
    '/models/glb_characters/village_boy.glb': 0.8,
    '/models/glb_characters/village_girl.glb': 0.8,
    '/models/glb_characters/villager.glb': 1.1, // Pemberton
  },
  // Per-model multiplier on the player camera's height (characterCameraHeight): a smaller
  // character gets a lower camera
  cameraHeightByUrl: {
    '/models/glb_characters/village_boy.glb': 0.9,
    '/models/glb_characters/village_girl.glb': 0.9,
  },
  // Per-model weapon hold (characterHold): `grip` scales where the hands hold the sword /
  // shield / gun (and the unarmed gyro arm) around the feet, `sword` scales the held sword
  holdByUrl: {
    '/models/glb_characters/village_boy.glb': { grip: 0.76, sword: 0.8 },
    '/models/glb_characters/village_girl.glb': { grip: 0.76, sword: 0.8 },
  },

  // Arm IK
  armMaxStretch: 5,        // arms may stretch up to this multiple of their rest length
  armStretchSlack: 0.92,   // start stretching just before full extension so elbows keep a slight bend
  elbowPole: { x: 0.35, y: -1, z: -0.45 }, // elbow direction hint in rig space (x is mirrored per side)

  // fluffyCharacter settings (fur length is in the GLB's own units, before targetHeight scaling)
  fluffy: {
    enabled: true, softness: 0.55, bounce: 0.45, amount: 0.8, flutter: 0.3, fuzz: 0.5,
    movementLag: 0.15, // share of walking / turning the wobble lags behind (1 = full world-space lag)
    shells: 0, furLength: 0.06, shellsHairOnly: false, // shells 0: bouncy motion, no shell fur
  },
  // Models whose textures skip the art-style pass (artStyle.js caps character textures at
  // 384 px and posterizes them) — the giant's, seen up close as it's climbed
  keepTextureUrls: ['/models/glb_characters/giant.glb'],
  // Per-model overrides of `fluffy`, keyed by url (e.g. { shells: 8 } for shell fur)
  fluffyByUrl: {},
  // Mii characters (miiN.glb) get these fluffy overrides
  miiFluffy: {},
};

/**
 * Mii characters: /models/glb_characters/mii1.glb, mii2.glb, … They have no shoulders,
 * arms or hands (legs + body + head only), so the arm IK has nothing to pose; instead
 * they hold the Wii sword, which carries two floating brown ball hands on its handle
 * (swordModel.js, swordVariantForCharacter).
 */
export function isMiiCharacterUrl(url) {
  return typeof url === 'string' && /\/mii\d+\.glb(?:[?#]|$)/.test(url);
}

// Floating-hand label → Mixamo arm on the same local-X side (see header)
const ARM_CHAIN_FOR_HAND = { right: 'Left', left: 'Right' };
// Clip-excluded subtrees: the clavicles and everything below them
const ARM_ROOT_BONES = ['LeftShoulder', 'RightShoulder'];

// ── Blocked stagger (a swing that was blocked) ──────────────────────────────
// The sword stays in one hand and recoils; the other hand lets go and is flung out to the
// other side, waggling for balance, while blockedClip plays (playReaction). Players and
// enemies can't block meanwhile — they're open to a counter.
export const BLOCKED_STAGGER_S = 1.0;
const STAGGER_IN_S = 0.1;   // the free hand flies out this fast…
const STAGGER_OUT_S = 0.3;  // …and comes back to the grip over the last of the stagger

/**
 * Where the free hand goes `t` s into a blocked stagger (character-local, the game's hand
 * coordinates; `side` = +1 out to local +X, -1 to -X) — written to `out`. Returns how much of
 * it to use (0..1: easing in / out over the stagger), so the caller blends from its own target.
 */
export function blockedStaggerHand(t, side, out, duration = BLOCKED_STAGGER_S) {
  if (!(t >= 0) || t >= duration) return 0;
  const wobble = Math.exp(-t * 1.6); // flailing that settles as the balance comes back
  out.set(
    side * (0.62 + 0.07 * Math.sin(t * 15) * wobble),
    0.95 + 0.14 * Math.sin(t * 11 + 0.6) * wobble,
    0.02 + 0.1 * Math.sin(t * 8.5 + 1.7) * wobble,
  );
  return Math.min(1, t / STAGGER_IN_S, (duration - t) / STAGGER_OUT_S);
}

/** A character url without its ?v= query: the key of the per-model tables (…ByUrl). */
export function characterUrlKey(url) {
  return url ? String(url).split('?')[0] : '';
}

/**
 * The current url (with today's ?v=) of the character `url` names, which may carry an old
 * ?v= or none (a saved Town's townsfolk, a peer on an older build); other urls as they are.
 */
export function currentCharacterUrl(url) {
  if (!url) return url;
  const key = characterUrlKey(url);
  for (const [k, v] of Object.entries(glbCharacterConfig)) {
    if ((k === 'url' || k.endsWith('Url')) && typeof v === 'string' && characterUrlKey(v) === key) return v;
  }
  return url;
}

const DEFAULT_HOLD = Object.freeze({ grip: 1, sword: 1 });
/** How a character holds weapons: { grip, sword } scales (glbCharacterConfig.holdByUrl). */
export function characterHold(url) {
  const hold = url && glbCharacterConfig.holdByUrl[characterUrlKey(url)];
  return hold ? { ...DEFAULT_HOLD, ...hold } : DEFAULT_HOLD;
}

/** The walk clip a character plays (glbCharacterConfig.walkClipByUrl, else walkClip). */
export function characterWalkClip(url) {
  return glbCharacterConfig.walkClipByUrl[characterUrlKey(url)] ?? glbCharacterConfig.walkClip;
}

/** Player camera height multiplier for a character (glbCharacterConfig.cameraHeightByUrl). */
export function characterCameraHeight(url) {
  return (url && glbCharacterConfig.cameraHeightByUrl[characterUrlKey(url)]) ?? 1;
}

const _gltfLoader = new GLTFLoader();
const _gltfPromises = new Map(); // url → Promise<gltf>
const _gltfSettled = new Set();   // urls whose load has finished (loaded, or failed)

function getCharacterGLTF(url = glbCharacterConfig.url) {
  let promise = _gltfPromises.get(url);
  if (!promise) {
    // Textures are matched to the map's art style once, on the cached scene (clones share them)
    // (a model in `keepTextureUrls` keeps its own texture as it is: no downscale / posterize)
    const keep = glbCharacterConfig.keepTextureUrls.includes(characterUrlKey(url));
    promise = Promise.all([_gltfLoader.loadAsync(url), keep ? null : whenStyleReferenceReady()])
      .then(([gltf]) => { if (!keep) stylizeObject(gltf.scene, { character: true }); return gltf; });
    promise.then(() => _gltfSettled.add(url), () => { _gltfPromises.delete(url); _gltfSettled.add(url); });
    _gltfPromises.set(url, promise);
  }
  return promise;
}

/** Start loading a character's GLB (+ its art-style pass) ahead of the first instance. */
export function preloadCharacterModel(url = glbCharacterConfig.url) {
  getCharacterGLTF(url).catch(() => {});
}

// The reaction clips play the moment someone's hit / blocked: loaded with the first character
let _reactionClipsPreloaded = false;
function preloadReactionClips() {
  if (_reactionClipsPreloaded) return;
  _reactionClipsPreloaded = true;
  preloadAnimation(glbCharacterConfig.smallHitClip);
  preloadAnimation(glbCharacterConfig.blockedClip);
  preloadAnimation(glbCharacterConfig.climbClip);
}

/** True once a character's GLB has finished loading (or failed) — a new instance then shows at once. */
export function isCharacterModelSettled(url = glbCharacterConfig.url) {
  return _gltfSettled.has(url);
}

// ── Scratch objects ─────────────────────────────────────────────────────────

const _Y = new THREE.Vector3(0, 1, 0);
const _rigInv = new THREE.Matrix4();
const _shRig = new THREE.Matrix4();
const _mU = new THREE.Matrix4();
const _mF = new THREE.Matrix4();
const _mH = new THREE.Matrix4();
const _mTmp = new THREE.Matrix4();
const _shQ = new THREE.Quaternion();
const _qU = new THREE.Quaternion();
const _qF = new THREE.Quaternion();
const _qH = new THREE.Quaternion();
const _qSwing = new THREE.Quaternion();
const _target = new THREE.Vector3();
const _S = new THREE.Vector3();
const _E = new THREE.Vector3();
const _W = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _stretch = new THREE.Vector3();

// ── Unrigged characters ─────────────────────────────────────────────────────

// Stand-in for FluffyCharacter on a GLB without a skeleton (same surface as GLBCharacter
// uses). Clips can't play: walk = bob + sway, idle = breathing, death = tip over backwards.
class StaticRig {
  constructor(scene) {
    this.scene = scene;
    this.rigSpace = scene;
    this._baseScaleY = scene.scale.y;
    this._baseY = scene.position.y;
    this._mode = 'idle';
    this._t = Math.random() * 10;
    this._fall = 0;
  }

  getBone() { return undefined; }

  play(url) {
    const cfg = glbCharacterConfig;
    this._mode = url === cfg.deathClip ? 'death'
      : url === cfg.walkClip || url === cfg.runClip || Object.values(cfg.walkClipByUrl).includes(url) ? 'walk'
      : url === cfg.idleClip ? 'idle' : this._mode;
    if (this._mode !== 'death') this._fall = 0;
    return Promise.resolve();
  }

  get clipProgress() { return 1; }
  get clipFinished() { return true; }

  animate(dt) {
    this._t += dt;
    const s = this.scene;
    const t = this._t;
    s.scale.y = this._baseScaleY;
    s.position.y = this._baseY;
    s.rotation.set(0, 0, 0);
    if (this._mode === 'death') {
      this._fall = Math.min(1, this._fall + dt * 3);
      s.rotation.x = -Math.PI / 2 * (1 - (1 - this._fall) ** 2);
    } else if (this._mode === 'walk') {
      s.position.y = this._baseY + Math.abs(Math.sin(t * 9)) * 0.04 * this._baseScaleY;
      s.rotation.z = Math.sin(t * 9) * 0.06;
    } else {
      s.scale.y = this._baseScaleY * (1 + Math.sin(t * 2.2) * 0.012);
    }
  }

  stepFluff() {}
  setFluffy() {}
  dispose() {}
}

const hasSkeleton = (root) => {
  let found = false;
  root.traverse((o) => { if (o.isBone) found = true; });
  return found;
};

// ── Character ───────────────────────────────────────────────────────────────

export class GLBCharacter {
  constructor(scene, { armIK = true, fluffy = glbCharacterConfig.fluffy, palmFallback = null, walkClip = glbCharacterConfig.walkClip } = {}) {
    this.scene = scene;
    this.walkClip = walkClip; // this model's walk (characterWalkClip)
    // Scene-local stand-in palm points for arms the rig doesn't have (Mii characters)
    this._palmFallback = palmFallback;
    this._armIK = armIK;
    // Which floating hands the IK drives (setArmIKHands); the clip drives the other arm
    this._ikHands = { left: true, right: true };
    this._ownMixer = null; // the GLB's own clips (e.g. frog mom's 'Eye Move'), looped — setOwnClips
    this.fluffy = hasSkeleton(scene) ? new FluffyCharacter(scene, fluffy) : new StaticRig(scene);
    this.arms = {};
    scene.updateMatrixWorld(true);
    for (const [hand, side] of Object.entries(ARM_CHAIN_FOR_HAND)) {
      this.arms[hand] = this._buildArm(side);
    }
    this._moving = null;
    this._running = false;
    this._gaitClip = null; // walk / run / idle clip playing (null: restart it)
    this._speed = 0;       // smoothed horizontal speed, m/s (world)
    this._lastX = null;
    this._lastZ = null;
    this._dead = false;
    this._action = null; // { started, pose? } while a playAction() / playPose() clip owns the body
    this._net = null;    // netClip
    if (!armIK) this._setArmIK(false);
    this.setMoving(false);
  }

  _buildArm(side) {
    const upper = this.fluffy.getBone(`${side}Arm`);
    const fore = this.fluffy.getBone(`${side}ForeArm`);
    const hand = this.fluffy.getBone(`${side}Hand`);
    if (!upper || !fore || !hand || !upper.parent) return null;
    // The IK writes these bones' matrices directly (they can be stretched)
    for (const b of [upper, fore, hand]) {
      b.updateMatrix();
      b.matrixAutoUpdate = false;
    }
    const restHandWorld = hand.getWorldPosition(new THREE.Vector3());
    const restShoulderWorld = upper.getWorldPosition(new THREE.Vector3());
    const len2 = hand.position.length();
    return {
      upper, fore, hand,
      upperPos: upper.position.clone(), upperRest: upper.quaternion.clone(),
      forePos: fore.position.clone(), foreRest: fore.quaternion.clone(),
      handPos: hand.position.clone(), handRest: hand.quaternion.clone(), handScale: hand.scale.clone(),
      len1: fore.position.length(),
      len2,
      palm: this._measurePalm(hand) || len2 * 0.3,
      // Which way is "outward" for the elbow hint, in rig space
      sideSign: Math.sign(this.fluffy.rigSpace.worldToLocal(restHandWorld).x
        - this.fluffy.rigSpace.worldToLocal(restShoulderWorld).x) || 1,
    };
  }

  // Distance from the wrist to the middle of the hand mesh, along the hand bone (+Y)
  _measurePalm(hand) {
    let maxY = 0;
    const v = new THREE.Vector3();
    const m = new THREE.Matrix4();
    this.scene.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      const idx = o.skeleton.bones.indexOf(hand);
      if (idx < 0) return;
      const { position, skinIndex, skinWeight } = o.geometry.attributes;
      if (!position || !skinIndex || !skinWeight) return;
      m.multiplyMatrices(o.skeleton.boneInverses[idx], o.bindMatrix);
      for (let i = 0; i < position.count; i++) {
        let best = 0;
        for (let c = 1; c < 4; c++) if (skinWeight.getComponent(i, c) > skinWeight.getComponent(i, best)) best = c;
        if (skinIndex.getComponent(i, best) !== idx) continue;
        v.fromBufferAttribute(position, i).applyMatrix4(m);
        if (v.y > maxY) maxY = v.y;
      }
    });
    return maxY * 0.5;
  }

  /**
   * Switches between the walk (run, when fast — see animate()) and idle clips
   * (crossfaded); no-op if unchanged.
   */
  setMoving(moving) {
    if (this._dead) return;
    moving = !!moving;
    if (moving === this._moving) return;
    this._moving = moving;
    this._playGait();
  }

  /**
   * Plays the run clip whatever the measured speed: 1 = forward, -1 = played backwards (backing
   * off while facing the other way — the player's bow / wand hop back), 0 = off (the gait goes
   * back to the speed's).
   */
  setForcedRun(dir = 0) {
    dir = dir > 0 ? 1 : dir < 0 ? -1 : 0;
    if (dir === (this._forcedRun || 0)) return;
    this._forcedRun = dir;
    this._playGait();
  }

  _playGait() {
    if (this._dead || this._action) return; // picked up by revive() / when the action clip ends
    const cfg = glbCharacterConfig;
    const forced = this._forcedRun || 0;
    const clip = forced ? cfg.runClip : !this._moving ? cfg.idleClip : this._running ? cfg.runClip : this.walkClip;
    const key = forced < 0 ? `${clip}#back` : clip;
    if (key === this._gaitClip) return;
    this._gaitClip = key;
    this.fluffy.play(clip, {
      inPlace: true,
      fade: cfg.clipFade,
      speed: forced < 0 ? -1 : 1,
      excludeBones: this._armIK ? this._ikShoulders() : [],
    }).catch((e) => console.warn('[GLBCharacter] clip load failed:', e));
  }

  // Measures the ground speed from the world position (last frame's matrix) and flips
  // walk <-> run around runSpeed
  _updateSpeed(dt) {
    // (`noRun`: always the walk — the giant, whose clips play slowed down)
    if (!(dt > 0) || this.noRun) return;
    const e = this.scene.matrixWorld.elements;
    const x = e[12];
    const z = e[14];
    if (this._lastX !== null) {
      const v = Math.hypot(x - this._lastX, z - this._lastZ) / dt;
      // (a jump this big is a teleport, not movement)
      if (v < 25) this._speed += (v - this._speed) * (1 - Math.exp(-dt / 0.12));
    }
    this._lastX = x;
    this._lastZ = z;
    const cfg = glbCharacterConfig;
    const running = this._running
      ? this._speed > cfg.runSpeed * cfg.runStopRatio
      : this._speed > cfg.runSpeed;
    if (running === this._running) return;
    this._running = running;
    if (this._moving) this._playGait();
  }

  /** Smoothed horizontal speed (m/s) the walk / run choice is made on. */
  get speed() { return this._speed; }

  // Clavicles of the IK-driven arms (the clip must leave those subtrees alone)
  _ikShoulders() {
    return Object.entries(ARM_CHAIN_FOR_HAND)
      .filter(([hand]) => this._ikHands[hand])
      .map(([, side]) => `${side}Shoulder`);
  }

  /**
   * Picks which floating hands the arm IK follows ({ left, right }, game labels; both by
   * default); the walk / idle clip animates the other arm. The clip restarts (crossfaded)
   * when this changes.
   */
  setArmIKHands({ left = true, right = true } = {}) {
    if (left === this._ikHands.left && right === this._ikHands.right) return;
    this._ikHands = { left, right };
    if (this._action?.reaction && !this._dead) { this._setArmIK(this._armIK); return; } // (the clip plays on)
    if (this._action?.armIK && !this._dead) {
      // (a pose with the arms on the IK: the clip again, leaving the IK arms to it)
      this._setArmIK(this._armIK);
      this._playPoseClip(this._action, 0.15);
      return;
    }
    if (this._dead || this._action) return; // applied by revive() / _endAction()
    this._setArmIK(this._armIK);
    this._gaitClip = null;
    this._playGait();
  }

  /**
   * Plays `url` once over the whole body (arm IK suspended), then crossfades back to
   * walk/idle. Ignored while dead; a later playDeath() cancels it.
   */
  // `keepIK` ({ left?, right? }): those hands stay on the IK through the clip (the player's
  // bomb throw with the bubble's hand held out — the game 'right' one)
  playAction(url, { fade = 0.1, keepIK = null } = {}) {
    if (this._dead) return;
    const action = { started: false, keepIK };
    this._action = action;
    this._net = { k: 'a', url, ik: !!keepIK?.right, n: ++_netClipSeq };
    this._gaitClip = null;
    this._setArmIK(false);
    this.fluffy.play(url, { inPlace: true, fade, loop: false })
      .then(() => { if (this._action === action) action.started = true; })
      .catch((e) => {
        console.warn('[GLBCharacter] action clip load failed:', e);
        if (this._action === action) this._endAction();
      });
  }

  /**
   * Plays `url` once over the body with the IK arms left on the IK (the hands keep their
   * weapon), then back to walk / idle. A reaction replaces a reaction; it is ignored while
   * dead or while a playAction() / playPose() clip owns the body (a throw / roll / sitting).
   */
  playReaction(url, { fade = 0.08 } = {}) {
    if (this._dead || !url || (this._action && !this._action.reaction)) return;
    const action = { started: false, reaction: true };
    this._action = action;
    this._net = { k: 'r', url, ik: false, n: ++_netClipSeq };
    this._gaitClip = null;
    this.fluffy.play(url, {
      inPlace: true, fade, loop: false,
      excludeBones: this._armIK ? this._ikShoulders() : [],
    })
      .then(() => { if (this._action === action) action.started = true; })
      .catch((e) => {
        console.warn('[GLBCharacter] reaction clip load failed:', e);
        if (this._action === action) this._endAction();
      });
  }

  /**
   * Loops `url` over the whole body (arm IK suspended) until endPose() — a held pose such as
   * sitting. Same clip again: no-op. Ignored while dead; playAction() / playDeath() replace it.
   */
  playPose(url, { fade = 0.25, armIK = false } = {}) {
    if (this._dead || (this._action?.pose === url && !!this._action.armIK === !!armIK)) return;
    // (armIK: the arms the IK drives stay on it — sitting with a flute held up — Story)
    const action = { started: false, pose: url, armIK: !!armIK && this._armIK };
    this._action = action;
    this._net = { k: 'p', url, ik: !!armIK, n: ++_netClipSeq };
    this._gaitClip = null;
    this._setArmIK(action.armIK);
    this._playPoseClip(action, fade);
  }

  _playPoseClip(action, fade) {
    this.fluffy.play(action.pose, {
      inPlace: true, fade, loop: true,
      excludeBones: action.armIK ? this._ikShoulders() : [],
    })
      .then(() => { if (this._action === action) action.started = true; })
      .catch((e) => {
        console.warn('[GLBCharacter] pose clip load failed:', e);
        if (this._action === action) this._endAction();
      });
  }

  /** Eases the playing pose clip's speed toward `target` (0 = held on its current frame). */
  easePoseSpeed(target, dt, rate = 10) {
    const f = this.fluffy;
    if (!this._action?.pose || !f || !('clipSpeed' in f)) return;
    const k = 1 - Math.exp(-rate * Math.max(0, dt || 0));
    let v = f.clipSpeed + (target - f.clipSpeed) * k;
    if (Math.abs(v - target) < 0.01) v = target;
    f.clipSpeed = v;
  }

  /** Back to walk / idle from playPose(). */
  endPose() {
    if (this._action?.pose) this._endAction();
  }

  /** True from playAction() until its clip has finished (not for a playReaction()). */
  get actionActive() { return !!this._action && !this._action.reaction; }

  /** True while a playReaction() clip plays. */
  get reactionActive() { return !!this._action?.reaction; }

  /** Playback position (0..1) of the playAction() clip; 0 while it is still loading. */
  get actionProgress() {
    if (!this._action || this._action.reaction) return 1;
    return this._action.started ? this.fluffy.clipProgress : 0;
  }

  _endAction() {
    this._action = null;
    if (this._dead) return;
    this._net = null;
    this._setArmIK(this._armIK);
    this._gaitClip = null;
    this._playGait();
  }

  /**
   * Plays the death clip once and holds its last frame. The clip drives the arms too
   * (IK is suspended) until revive(); setMoving() is ignored meanwhile.
   * `atEnd`: straight to the clip's last frame (lying on the ground — no fall).
   */
  playDeath({ atEnd = false } = {}) {
    if (this._dead) return;
    this._dead = true;
    this._action = null;
    this._net = { k: 'd', url: null, ik: false, n: ++_netClipSeq };
    this._gaitClip = null;
    this._setArmIK(false);
    const cfg = glbCharacterConfig;
    this.fluffy.play(cfg.deathClip, { inPlace: true, fade: atEnd ? 0 : 0.15, loop: false, atEnd })
      .catch((e) => console.warn('[GLBCharacter] death clip load failed:', e));
  }

  /** Undoes playDeath(): arms back on IK, walk/idle clips resume. */
  revive() {
    if (!this._dead) return;
    this._dead = false;
    this._net = null;
    this._setArmIK(this._armIK);
    this._moving = false;
    this._gaitClip = null;
    this._playGait();
  }

  get isDead() { return this._dead; }

  /** The clip a playAction() / playReaction() / playPose() / playDeath() started (null: walk / idle). */
  get netClip() { return this._net; }

  // IK on: solveArm() writes the arm bones' matrices. Off: the clip drives them normally.
  // Per arm: only the hands picked by setArmIKHands(). An arm leaving the IK keeps the
  // IK's rotations so the clip crossfades from where it was.
  _setArmIK(enabled) {
    for (const [hand, arm] of Object.entries(this.arms)) {
      if (!arm) continue;
      const ik = (enabled && this._ikHands[hand]) || (!this._dead && !!this._action?.keepIK?.[hand]);
      for (const b of [arm.upper, arm.fore, arm.hand]) {
        if (!ik && !b.matrixAutoUpdate) b.matrix.decompose(_v, b.quaternion, _v2);
        b.matrixAutoUpdate = !ik;
        if (!ik) b.updateMatrix();
      }
    }
  }

  /** Body animation for this frame (arms excluded). */
  animate(dt) {
    this._updateSpeed(dt);
    this.fluffy.animate(dt);
    this._ownMixer?.update(dt);
    if (this._action?.started && !this._action.pose && this.fluffy.clipFinished) this._endAction();
    // Bring the rig (and its ancestors) up to date so solveArm() works on this frame's pose
    this.fluffy.rigSpace.updateWorldMatrix(true, true);
  }

  /**
   * Poses the arm for floating hand `hand` ('left' | 'right', the game's labels) so the
   * palm reaches `targetObject`'s world position. With `writeBack`, `targetObject` is moved
   * to where the palm actually ended up (differs only when the target is out of reach),
   * so anything attached to it (weapons, the enemy sword) stays in the hand.
   */
  solveArm(hand, targetObject, { writeBack = true } = {}) {
    const arm = this.arms[hand];
    if (!arm || !targetObject) return;
    const kept = !this._dead && !!this._action?.keepIK?.[hand];
    if (!kept && (this._dead || (this._action && !this._action.reaction && !this._action.armIK) || !this._armIK || !this._ikHands[hand])) {
      // A clip owns the arm: just keep the floating hand (and anything held) on the palm
      if (writeBack && targetObject.parent) {
        targetObject.position.copy(targetObject.parent.worldToLocal(this.getPalmWorldPosition(hand, _v)));
      }
      return;
    }
    const cfg = glbCharacterConfig;
    const rig = this.fluffy.rigSpace;
    _rigInv.copy(rig.matrixWorld).invert();

    // Everything below is in rig space
    targetObject.getWorldPosition(_target).applyMatrix4(_rigInv);
    _shRig.multiplyMatrices(_rigInv, arm.upper.parent.matrixWorld);
    _S.copy(arm.upperPos).applyMatrix4(_shRig);
    _shRig.decompose(_v, _shQ, _v2);

    _dir.subVectors(_target, _S);
    const d = _dir.length();
    if (d < 1e-5) return;
    _dir.divideScalar(d);

    // Stretch the upper arm + forearm (not the hand) when the target is far away
    const restReach = arm.len1 + arm.len2 + arm.palm;
    const k = THREE.MathUtils.clamp(d / (restReach * cfg.armStretchSlack), 1, cfg.armMaxStretch);
    const l1 = arm.len1 * k;
    const l2 = arm.len2 * k + arm.palm;
    const dc = THREE.MathUtils.clamp(d, Math.abs(l1 - l2) + 1e-4, (l1 + l2) * 0.999);

    // Elbow position: law of cosines, bent toward the pole hint
    const a = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    _pole.set(cfg.elbowPole.x * arm.sideSign, cfg.elbowPole.y, cfg.elbowPole.z);
    _pole.addScaledVector(_dir, -_pole.dot(_dir));
    if (_pole.lengthSq() < 1e-8) _pole.set(0, 0, -1).addScaledVector(_dir, _dir.z); // reaching straight down/up
    if (_pole.lengthSq() < 1e-8) _pole.set(arm.sideSign, 0, 0);
    _pole.normalize();
    _E.copy(_S).addScaledVector(_dir, a).addScaledVector(_pole, h);

    // Upper arm: swing the orientation it would inherit from the clavicle onto S→E
    _stretch.set(1, k, 1);
    _qU.copy(_shQ).multiply(arm.upperRest);
    _v.copy(_Y).applyQuaternion(_qU);
    _v2.subVectors(_E, _S).normalize();
    _qU.premultiply(_qSwing.setFromUnitVectors(_v, _v2));
    _mU.compose(_S, _qU, _stretch);

    // Forearm: inherit the upper arm's twist, then bend at the elbow toward the target
    _E.copy(arm.forePos).applyMatrix4(_mU);
    _qF.copy(_qU).multiply(arm.foreRest);
    _v.copy(_Y).applyQuaternion(_qF);
    _v2.copy(_S).addScaledVector(_dir, dc).sub(_E).normalize();
    _qF.premultiply(_qSwing.setFromUnitVectors(_v, _v2));
    _mF.compose(_E, _qF, _stretch);

    // Hand: straight wrist, unstretched
    _W.copy(arm.handPos).applyMatrix4(_mF);
    _qH.copy(_qF).multiply(arm.handRest);
    _mH.compose(_W, _qH, arm.handScale);

    arm.upper.matrix.copy(_mTmp.copy(_shRig).invert().multiply(_mU));
    arm.fore.matrix.copy(_mTmp.copy(_mU).invert().multiply(_mF));
    arm.hand.matrix.copy(_mTmp.copy(_mF).invert().multiply(_mH));
    arm.upper.updateMatrixWorld(true);

    if (writeBack && targetObject.parent) {
      _v.set(0, arm.palm, 0).applyMatrix4(_mH).applyMatrix4(rig.matrixWorld);
      targetObject.position.copy(targetObject.parent.worldToLocal(_v));
    }
  }

  /**
   * World position of the middle of the palm for floating hand `hand` (game labels:
   * 'left' is the anatomical right arm). Valid after animate()/solveArm() this frame.
   */
  getPalmWorldPosition(hand, out = new THREE.Vector3()) {
    const arm = this.arms[hand];
    if (!arm) {
      // No arm (Mii): a point beside the body where that hand would float
      const fallback = this._palmFallback?.[hand];
      if (!fallback) return out;
      this.scene.updateWorldMatrix(true, false);
      return this.scene.localToWorld(out.copy(fallback));
    }
    arm.hand.updateMatrixWorld(true);
    return out.set(0, arm.palm, 0).applyMatrix4(arm.hand.matrixWorld);
  }

  /** Fur springs; call after solveArm() so the fur follows the final arm pose. */
  stepFluff(dt) {
    this.fluffy.stepFluff(dt);
  }

  /** Turns the fur shader on/off (e.g. off before fading materials out on death). */
  setFurEnabled(enabled) {
    this.fluffy.setFluffy({ enabled: !!enabled });
  }

  /**
   * Loops the GLB's own clips (ones that move loose props of the model, not the skeleton —
   * frog mom's 'Eye Move' turns her eye meshes) on a mixer of their own, alongside the body.
   */
  setOwnClips(clips) {
    if (!clips?.length) return;
    this._ownMixer = new THREE.AnimationMixer(this.scene);
    for (const clip of clips) {
      const action = this._ownMixer.clipAction(clip);
      action.time = Math.random() * clip.duration; // townsfolk don't all blink in step
      action.play();
    }
  }

  dispose() {
    this._ownMixer?.stopAllAction();
    this.fluffy.dispose();
  }
}

// Loose meshes beside a skeleton (no skin — frog mom's eyes) sit at the scene's root in the
// GLB, so they'd stay put while the body moves: hang them off the Head bone through a pivot
// that keeps their old parent's frame, so their own clips (in that frame) still play as made.
function attachLooseMeshesToHead(scene) {
  let head = null;
  scene.traverse((o) => { if (!head && o.isBone && /head$/i.test(o.name)) head = o; });
  if (!head) return;
  // The whole loose branch moves (an eye's node — what its clip turns — and its meshes)
  const rigged = (o) => { let r = false; o.traverse((c) => { if (c.isBone || c.isSkinnedMesh) r = true; }); return r; };
  const loose = new Set();
  scene.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    for (let p = o.parent; p; p = p.parent) if (p.isBone) return; // already on the rig
    let top = o;
    while (top.parent && top.parent !== scene && !rigged(top.parent)) top = top.parent;
    loose.add(top);
  });
  scene.updateMatrixWorld(true);
  const m = new THREE.Matrix4();
  for (const mesh of loose) {
    const pivot = new THREE.Object3D();
    pivot.name = `${mesh.name}_pivot`;
    m.copy(head.matrixWorld).invert().multiply(mesh.parent.matrixWorld);
    m.decompose(pivot.position, pivot.quaternion, pivot.scale);
    head.add(pivot);
    pivot.add(mesh); // its own position / rotation / scale kept, now in the pivot's frame
  }
}

/**
 * Loads (once) and clones the character.
 * @param {object} [opts]
 * @param {number} [opts.targetHeight] world height of the character
 * @param {boolean} [opts.armIK] false: the clips drive the arms (no floating-hand IK)
 * @param {string} [opts.url] character GLB (Mixamo skeleton, or unrigged → StaticRig); defaults to glbCharacterConfig.url
 * @returns {Promise<{ container: THREE.Group, character: GLBCharacter }>}
 */
export async function createGLBCharacterInstance(opts = {}) {
  const url = opts.url ?? glbCharacterConfig.url;
  preloadReactionClips();
  const targetHeight = (opts.targetHeight ?? glbCharacterConfig.targetHeight)
    * (glbCharacterConfig.heightScaleByUrl[characterUrlKey(url)] ?? 1);
  const gltf = await getCharacterGLTF(url);

  const scene = SkeletonUtils.clone(gltf.scene);
  scene.name = 'GLBCharacterScene';
  scene.traverse((obj) => {
    if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; }
  });
  if (gltf.animations?.length && hasSkeleton(scene)) attachLooseMeshesToHead(scene);

  // Normalise height from the bind-pose geometry and stand the feet on y = 0
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3();
  scene.traverse((obj) => {
    if (!obj.isMesh) return;
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    box.union(obj.geometry.boundingBox.clone().applyMatrix4(obj.matrixWorld));
  });
  if (!box.isEmpty()) {
    const height = box.max.y - box.min.y;
    const scale = height > 1e-3 ? targetHeight / height : 1;
    scene.scale.setScalar(scale);
    scene.position.y = -box.min.y * scale;
  }

  const container = new THREE.Group();
  container.name = 'GLBCharacterContainer';
  container.add(scene);
  addBlobShadow(container, targetHeight * 0.7);

  const fluffy = {
    ...glbCharacterConfig.fluffy,
    ...(isMiiCharacterUrl(url) ? glbCharacterConfig.miiFluffy : null),
    ...glbCharacterConfig.fluffyByUrl[characterUrlKey(url)],
  };
  // Where the hands would be on a rig without arms (scene-local, bind pose): beside the
  // body at mid height, a little forward. 'right' is the game's +X hand (see header).
  const palmFallback = box.isEmpty() ? null : {
    right: new THREE.Vector3(box.max.x, box.min.y + (box.max.y - box.min.y) * 0.45, box.max.z * 0.5),
    left: new THREE.Vector3(box.min.x, box.min.y + (box.max.y - box.min.y) * 0.45, box.max.z * 0.5),
  };
  const character = new GLBCharacter(scene, { armIK: opts.armIK ?? true, fluffy, palmFallback, walkClip: characterWalkClip(url) });
  character.setOwnClips(gltf.animations);
  container.userData.glbCharacter = character;
  return { container, character };
}
