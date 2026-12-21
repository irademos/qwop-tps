/**
 * EnemyPlayer — a horde-mode opponent that looks like the player (the shared GLB
 * character, whose arms reach for the floating hand targets) and always wields a foam sword.
 *
 * AI: chases the player; enters attack mode when close; swings right hand
 * sinusoidally so the sword tip sweeps through the player's hit sphere.
 *
 * Physics: dynamic Rapier capsule.  Sword hit detection is frame-by-frame
 * distance/sweep rather than a dedicated Rapier body (same approach the
 * rest of the game uses for melee weapons).
 */

import { spawnBloodBurst } from '../combat/bloodEffect.js';
import * as THREE from 'three';
import { getKnockbackImpulse, getKnockbackMotion, RAGDOLL_STRENGTH_THRESHOLD } from '../combat/knockback.js';
import { createGLBCharacterInstance, glbCharacterConfig, blockedStaggerHand, BLOCKED_STAGGER_S } from '../models/glbCharacterModel.js';

// Cycles the character model per spawned swordsman: a quarter each pumpkins, antler guys, frog men, gemhorns
let _enemyModelIndex = 0;
// Character for an EnemyPlayer spawned without one: cycles through the roster
function nextDefaultEnemyCharacterUrl() {
  const urls = [glbCharacterConfig.pumpkinUrl, glbCharacterConfig.antlerGuyUrl, glbCharacterConfig.frogManUrl, glbCharacterConfig.url, glbCharacterConfig.wizardUrl, glbCharacterConfig.treeCreatureUrl, glbCharacterConfig.frogMomUrl, glbCharacterConfig.pandaUrl];
  return urls[_enemyModelIndex++ % urls.length];
}
import { WALKER_TELEPORT_DIST, getWalkerGround } from '../environment/terrainHeight.js';
import { createSwordModelInstance } from '../items/swordModel.js';
import { createWandModel, setWandGlow, WAND_TIP_LOCAL } from '../items/magicWand.js';
import { bladeBlocksBlast, createIceEncasing, setIceEncasingLevel, MAGIC_ELEMENTS, randomMagicElement } from '../combat/magicBlast.js';

const _bloodOffset = new THREE.Vector3(0, 0.35, 0); // spray from chest height

// Classic mode name tag canvas (px) and on-screen height (sprite scale, sizeAttenuation off)
const NAME_TAG_W = 512;
const NAME_TAG_H = 256;
const NAME_TAG_ANCHOR_X = 60; // x of the line that points down at the head
const NAME_TAG_SCALE = 0.17;

// ─── constants ───────────────────────────────────────────────────────────────

const CAPSULE_RADIUS   = 0.28;
const CAPSULE_HEIGHT   = 1.0;

const CHASE_SPEED   = 3.2;   // m/s while chasing
const ATTACK_RANGE  = 2.8;   // switch to attack mode when this close
const CHASE_RANGE   = 1.05;  // stop moving closer when this close (during attack)
// Too close to land a swing either way (the blade reaches past the body): step back
// until CHASE_RANGE apart again
const TOO_CLOSE_DIST  = 0.85;
const SPACING_SPEED   = 2.0;   // m/s while stepping back to swing distance
const GAIT_START_SPEED = 0.5; // m/s of ground speed that starts the walk clip
const GAIT_STOP_SPEED  = 0.25; // … and below which it goes back to idle
const BACKOFF_SPEED = 1.6;   // m/s retreat speed when yielding attack slot
const BACKOFF_DIST  = 3.8;   // target distance while backing off

// Sword tip distance threshold for registering a hit
const SWORD_TIP_HIT_RADIUS  = 0.55;

const SWORD_DAMAGE          = 2;  // health segments per hit
const HIT_COOLDOWN_MS       = 1200;

// Sword tip offset in the sword group's local space (+Z points toward tip)
const SWORD_TIP_LOCAL = new THREE.Vector3(0, 0, 0.69);

// ── Blade poses (body-local space; +Z = forward, +Y = up) ─────────────────────
// Blade directions are unit vectors; the sword quaternion is built so its +Z (blade)
// points along them. See bladeQuat() below.
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const N = (x, y, z) => new THREE.Vector3(x, y, z).normalize();

// Swings sweep the blade in an arc from one extreme side, through the front of the body
// (where it hits), to the opposite side. `from` is the wound-up blade direction, `mid` the
// direction as it passes in front, `to` the follow-through. The hand rides the same arc
// around SWING_PIVOT, so the whole sword sweeps rather than poking forward.
const SWING_PIVOT = V(0, 0.9, 0.18);
const SWING_REACH = 0.38;
export const SWING_PRESETS = [
  { from: N( 0.15,  1.0,  -0.35), mid: N( 0.0,  0.10, 1), to: N(-0.10, -0.85, 0.45) }, // overhead → slam down
  { from: N( 1.0,   0.15, -0.25), mid: N( 0.0, -0.05, 1), to: N(-1.0,  -0.10, 0.15) }, // right → left sweep
  { from: N(-1.0,   0.15, -0.25), mid: N( 0.0, -0.05, 1), to: N( 1.0,  -0.10, 0.15) }, // left → right sweep
  { from: N( 0.75,  0.75, -0.20), mid: N( 0.0,  0.0,  1), to: N(-0.70, -0.60, 0.20) }, // upper-right → lower-left
  { from: N(-0.75,  0.75, -0.20), mid: N( 0.0,  0.0,  1), to: N( 0.70, -0.60, 0.20) }, // upper-left → lower-right
  { from: N( 0.85, -0.45,  0.05), mid: N( 0.0,  0.10, 1), to: N(-0.70,  0.70, 0.0 ) }, // low-right → upper-left rising
];
// Roll reference for each swing: the normal of its swing plane, so the blade keeps a
// constant edge orientation through the arc.
for (const p of SWING_PRESETS) {
  p.flat = new THREE.Vector3().crossVectors(p.from, p.mid)
    .add(new THREE.Vector3().crossVectors(p.mid, p.to)).normalize();
}

// ── Block poses: hand position + blade direction (body-local) ─────────────────
// The blade always lies across the body — vertical, horizontal or diagonal — never
// pointing out at the opponent. Each enemy randomly picks one when entering a block.
export const BLOCK_PRESETS = [
  { hand: V( 0.12, 0.85, 0.28), dir: N( 0.0,  1.0, 0.08) }, // vertical, center
  { hand: V( 0.30, 1.10, 0.30), dir: N(-1.0,  0.05, 0.05) }, // horizontal, high (across face)
  { hand: V( 0.30, 0.85, 0.30), dir: N(-1.0,  0.0,  0.05) }, // horizontal, mid (across chest)
  { hand: V( 0.25, 0.80, 0.30), dir: N(-0.7,  0.7,  0.05) }, // diagonal, rising to the left
  { hand: V(-0.20, 0.80, 0.30), dir: N( 0.7,  0.7,  0.05) }, // diagonal, rising to the right
];
const BLOCK_FLAT_REF = V(0, 0, 1);

// ── Idle pose: sword held forward, tip tilted slightly up; neither blocking nor attacking
const IDLE_HAND      = V(0.12, 0.80, 0.30);
const IDLE_BLADE_DIR = N(0.05, 0.35, 1);
const IDLE_FLAT_REF  = V(1, 0, 0);

// ── Wand casters (Sword Showdown, later stages): from range they charge a spell (the orb
// glows in the element's colour, hand out at the start of a swipe), then swipe — the blast
// flies at the target in the swipe's shape (line, body-local)
export const WAND_CAST_LINES = {
  horizontal: N(1, 0, 0),
  vertical: N(0, 1, 0),
  diagonalUp: N(1, 1, 0),
  diagonalDown: N(-1, 1, 0),
};
const WAND_CAST_LINE_LIST = Object.values(WAND_CAST_LINES);
const WAND_CAST_CHARGE_S = 0.9;     // orb glows, hand wound up
const WAND_CAST_SWIPE_S = 0.18;     // the swipe; the blast leaves at its end
const WAND_CAST_RECOVER_S = 0.3;
const WAND_CAST_COOLDOWN_MIN = 3.2, WAND_CAST_COOLDOWN_RAND = 2.6;
const WAND_CAST_FIRST_DELAY = 1.2;  // after first getting in range
// Ranged turns (Showdown / Endless — the game sets `rangedTurns` / `lineOfFire` each frame):
// a wand caster / archer asks for its turn once it has a clear shot (wantsRangedTurn), the game
// gives it to one at a time (rangedTurn = performance.now()), turns the camera to it and holds
// everyone else's attacks; the caster waits RANGED_TURN_LEAD_S before it starts charging
const RANGED_TURN_LEAD_S = 0.7;
// Clear view: no other enemy within this many m of the line to the player (between the two);
// a ranged enemy steps sideways out from behind one (CLEAR_SHOT_SPEED), on until the line is
// CLEAR_SHOT_MARGIN further clear
const CLEAR_SHOT_WIDTH = 0.9;
const CLEAR_SHOT_MARGIN = 0.35;
const CLEAR_SHOT_SPEED = 2.6;        // m/s
const WAND_CAST_PIVOT = V(0.12, 0.82, 0.32);
const WAND_CAST_HAND_REACH = 0.24;  // hand travel either side of the pivot along the line
const WAND_POINT_DIR = N(0, 0.45, 1);
const WAND_BLAST_HEIGHT = 0.55;     // m above the feet: blasts fly at body height

// Attack-loop timing (seconds)
const SWING_WINDUP_MIN = 0.60, SWING_WINDUP_RAND = 0.45; // wind-up before a swing
const SWING_EXEC_MIN   = 0.32, SWING_EXEC_RAND   = 0.10; // the swing itself
const SWING_END_HOLD   = 2.0;                            // follow-through hold
// Wind-up jostle: the sword circles restlessly at the wound-up extreme before the swing
const WINDUP_CIRCLE_HZ     = 2.2;   // revolutions per second
const WINDUP_CIRCLE_HAND   = 0.06;  // hand circle radius (m)
const WINDUP_CIRCLE_BLADE  = 0.22;  // blade-direction circle radius (unit-vector offset)

// Swing telegraph: an additive glow along the blade. Wind-up glows yellow and pulses
// faster/brighter as the swing nears; the swing itself flashes red; it fades after.
const SWING_GLOW_WINDUP_COLOR = new THREE.Color(0xffd21a);
const SWING_GLOW_SWING_COLOR  = new THREE.Color(0xff1a00);
const SWING_GLOW_FADE_RATE    = 6;    // 1/s — fade-out after the swing
const SWING_GLOW_BLADE_START  = 0.08; // sword-local z where the glow starts (just above the guard)

// Trail rendering for sword swings
const TRAIL_DURATION_MS  = 380;  // how long trail history is kept (ms)
// A dead enemy lies where it fell this long before it starts fading out
export const DEATH_FADE_DELAY_MS = 3000;
const TRAIL_FADE_MS      = 450;  // how long trail fades after swing (ms)
const TRAIL_COLORS       = [0xff4986, 0xff79ab, 0xffaad0]; // three stacked lines

// Rapier capsule dimensions (must match body visual)
const PHYS_HALF_HEIGHT = 0.6;
const PHYS_RADIUS      = 0.3;

// Upper limits on the knockback a dead enemy can receive (the killing blow and anything
// after it), so the death ragdoll tumbles back instead of rocketing across the arena.
export const DEATH_KNOCKBACK_CAP = {
  horizSpeed: 7,   // m/s, horizontal
  upVelocity: 3,   // m/s, upward
  torqueMag: 40,   // torque impulse
  angSpeed: 10,    // rad/s, angular velocity
};

// Bomb blast: the enemy is thrown back a little harder than a death knockback and plays the
// flying-back death clip once, then gets up after BLAST_STUN_MS (if the blast didn't kill it).
// Also the velocity cap for an enemy the blast kills.
export const BLAST_KNOCKBACK = {
  horizSpeed: 9,   // m/s, horizontal
  upVelocity: 4,   // m/s, upward
  torqueMag: 20,   // torque impulse
  angSpeed: 12,    // rad/s, angular velocity
};
const BLAST_STUN_MS = 2200;

// Sword blade goes in +Z; default rest orientation (Euler, YXZ)
const DEG = Math.PI / 180;
const REST_SWORD_EULER = new THREE.Euler(360 * DEG, 90 * DEG, -90 * DEG, 'YXZ');

// ─── scratch objects (not per-instance, module-level) ────────────────────────
const _rootQ   = new THREE.Quaternion();
const _toTarget = new THREE.Vector3();
const _chaseVia = new THREE.Vector3();
const _tmpV    = new THREE.Vector3();
const _tmpQ    = new THREE.Quaternion();
const _staggerHand = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);
const _tipV = new THREE.Vector3();
const _swordTipWorld  = new THREE.Vector3();
const _swordGuardWorld = new THREE.Vector3();
const _bladeDir = new THREE.Vector3();
const _swingDirWorld    = new THREE.Vector3();
const _whiteColor       = new THREE.Color(0xffffff);
const _playerBladeWorld = new THREE.Vector3();
const _upAxis  = new THREE.Vector3(0, 1, 0);
const _bladeX  = new THREE.Vector3();
const _bladeY  = new THREE.Vector3();
const _bladeM  = new THREE.Matrix4();

/** Body-local quaternion whose +Z (blade) points along `dir`; `flatRef` fixes the roll. */
function bladeQuat(dir, flatRef, out) {
  _bladeY.crossVectors(dir, flatRef);
  if (_bladeY.lengthSq() < 1e-6) _bladeY.crossVectors(dir, _upAxis);
  _bladeY.normalize();
  _bladeX.crossVectors(_bladeY, dir);
  _bladeM.makeBasis(_bladeX, _bladeY, dir);
  return out.setFromRotationMatrix(_bladeM);
}

/** Blade direction at progress `u` (0..1) of a swing: quadratic arc from → mid → to. */
function swingBladeDir(preset, u, out) {
  const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
  return out.set(0, 0, 0)
    .addScaledVector(preset.from, a)
    .addScaledVector(preset.mid, b)
    .addScaledVector(preset.to, c)
    .normalize();
}

// ── Directional blocking ──────────────────────────────────────────────────────
// A block only stops a swing that crosses the blocking blade. Seen from the attacker,
// if the swing's line of motion is within BLOCK_MIN_ANGLE_DEG of the blade's line
// (same or opposite direction), the swing slides along the blade and lands; otherwise
// it is blocked. E.g. a horizontal block stops an overhead chop but not a side sweep.
export const BLOCK_MIN_ANGLE_DEG = 30;
// The player's block is more forgiving: a wider reach around their blade, and only swings
// within this (smaller) angle of their blade's line slip past it.
export const PLAYER_BLOCK_MIN_ANGLE_DEG = 15;
const PLAYER_BLOCK_REACH         = 0.85;  // m, from any point of the player's blade
// How far a blocking enemy's blade gives along the blocked swing before easing back (applyBlockImpact)
const BLOCK_IMPACT_ANGLE = (12 * Math.PI) / 180;
const _blkS = new THREE.Vector3();
const _blkB = new THREE.Vector3();
const _blkV = new THREE.Vector3();

/**
 * True if a swing moving along `swingDir` is stopped by a blade lying along `bladeDir`.
 * Both are projected onto the plane facing the attacker (`viewDir` = attacker → defender).
 * Swings within `minAngleDeg` of the blade's line get through.
 */
export function swingCrossesBlade(swingDir, bladeDir, viewDir, minAngleDeg = BLOCK_MIN_ANGLE_DEG) {
  _blkV.copy(viewDir);
  if (_blkV.lengthSq() < 1e-8) _blkV.set(0, 0, 1);
  _blkV.normalize();
  _blkS.copy(swingDir).addScaledVector(_blkV, -swingDir.dot(_blkV));
  _blkB.copy(bladeDir).addScaledVector(_blkV, -bladeDir.dot(_blkV));
  if (_blkB.lengthSq() < 1e-6) return false; // blade pointed at the attacker covers nothing
  if (_blkS.lengthSq() < 1e-6) return true;  // straight thrust into the guard
  const cos = Math.abs(_blkS.normalize().dot(_blkB.normalize()));
  return cos < Math.cos(minAngleDeg * Math.PI / 180);
}

/**
 * Wind-up jostle: an offset of length `radius` circling in the plane perpendicular to the
 * wound-up blade direction (`preset.from`), at WINDUP_CIRCLE_HZ.
 */
const _circA = new THREE.Vector3();
const _circB = new THREE.Vector3();
function windupCircleOffset(preset, t, seed, radius, out) {
  _circA.copy(preset.flat);
  _circB.crossVectors(preset.from, preset.flat).normalize();
  const ang = t * WINDUP_CIRCLE_HZ * Math.PI * 2 + seed;
  return out.copy(_circA).multiplyScalar(Math.cos(ang) * radius)
    .addScaledVector(_circB, Math.sin(ang) * radius);
}

/** Ease-in-out used for swing progress. */
function easeSwing(p) {
  return p < 0.5 ? 2 * p * p : -1 + (4 - 2 * p) * p;
}

// ─── EnemyPlayer ─────────────────────────────────────────────────────────────

export class EnemyPlayer {
  /**
   * @param {THREE.Scene}  scene
   * @param {object}       rapier   – the RAPIER module
   * @param {object}       rapierWorld – the live Rapier World
   * @param {object}       [options]
   * @param {THREE.Vector3} [options.position]
   */
  constructor(scene, rapier, rapierWorld, options = {}) {
    this.scene       = scene;
    this.rapier      = rapier;
    this.rapierWorld = rapierWorld;

    const initHearts = options.hearts ?? 3;
    this.hearts    = initHearts;
    this.maxHearts = initHearts;
    this.isDead    = false;
    this.speedScale = options.speedScale ?? 1.0;
    // Chance each attack-phase decision is a swing (rest is block/idle); set per stage
    this.swingChance = options.swingChance ?? 0.35;
    // Never walks (tutorial targets); still faces the player and fights if the player comes close
    this.stationary = !!options.stationary;
    // Ranged fighter (bosses with a gun): no sword, never swings, keeps
    // between `min` and `max` metres from the target — { min, max } or null
    this.ranged = options.ranged ?? null;
    // Both hands on one grip point (model space) instead of the sword AI's hand poses —
    // a held gun / shield, posed like the player's (bosses), or null
    this.gripTarget = null;
    // Tutorial override of the attack AI (see _applyScript), or null for the normal loop:
    //   { mode: 'passive' }                    – stands idle, never attacks
    //   { mode: 'block', preset }              – holds BLOCK_PRESETS[preset] indefinitely
    //   { mode: 'windup', preset, release }    – winds up SWING_PRESETS[preset] and only swings
    //                                            when `release` is set (cleared on the swing;
    //                                            `swings` counts them)
    this.script = options.script ?? null;
    // Optional (pos, targetPos, out) → point to walk toward instead of the target while chasing,
    // or null (Showdown: keep to the stage path when far off)
    this.chaseVia = null;
    // Times this sword has been knocked back (player block, shield, bubble or a blocked swing)
    this.swordBounces = 0;
    // Health segments a sword hit on the local player takes (Multiplayer bots use 1)
    this.swordDamage = options.swordDamage ?? SWORD_DAMAGE;
    // Character GLB (default: cycle pumpkin / antler guy / frog man / gemhorn / wizard / tree creature per spawn)
    this._characterUrl = options.characterUrl ?? nextDefaultEnemyCharacterUrl();
    this._showHealthBar = options.showHealthBar ?? true;
    // Classic mode: name tag (yellow triangle, hearts + name) on the closest enemy only,
    // instead of the hearts that pop up after a hit
    this.nameTag = typeof options.nameTag === 'string' && options.nameTag ? options.nameTag : null;
    this._targeted = false;
    // Multiplayer bots: when the target isn't the local player, a sword swing reaching it is
    // resolved by this callback instead: (targetModel, swingDirWorld) => 'hit' | 'blocked' | null
    this.targetHitHandler = null;
    // Wand caster (Sword Showdown, later stages; use with `ranged`): no sword, casts spells.
    // onCast({ origin, forward, line, element }) fires the blast (set by the game).
    this.wand = !!options.wand;
    this.onCast = null;
    this.castsHeld = false;   // tutorial: no casting on its own…
    this.forceCast = null;    // …only when given { line: WAND_CAST_LINES key, element? }
    this._cast = null;        // { t, line (body-local), element, fired }
    this._castCooldown = WAND_CAST_FIRST_DELAY + Math.random() * 1.5;
    // Ranged turns + clear view (Showdown / Endless — see RANGED_TURN_LEAD_S / CLEAR_SHOT_WIDTH)
    this.rangedTurns = false;     // set by the game each frame
    this.lineOfFire = null;       // the enemies that mustn't be in the way (array), or null
    this.wantsRangedTurn = false; // ready to shoot / cast with a clear shot
    this.rangedTurn = 0;          // performance.now() when given its turn, 0 = none
    this._clearSide = 0;          // stepping that way (±1) out from behind another enemy
    // Ice (magic blast): frozen in place for this many more seconds
    this._frozenLeft = 0;
    this._frozenFor = 0;
    this._ice = null;

    this._swingT       = 0;
    this._lastHitTime  = 0;
    this._aiState      = 'chase';  // 'chase' | 'attack' | 'backoff' | 'hold'

    // ── Attack phase state machine ──────────────────────────────────────────
    // Phases: 'decide' | 'block' | 'idle' | 'swing_hold' | 'swing_execute' | 'swing_end_hold'
    this._attackPhase    = 'decide';
    this._attackPhaseT   = 0;
    this._attackPhaseDur = 0;

    // Block state
    this._blockPreset  = BLOCK_PRESETS[0];
    this._blockSeed    = Math.random() * 100;  // unique wobble offset per enemy

    // Swing state
    this._swingPreset    = null;          // chosen SWING_PRESETS entry

    // Trail state (sampled during swing_execute, fades afterwards)
    this._trailPoints    = [];            // { pos: THREE.Vector3, t: number }[]
    this._trailLines     = [];            // THREE.Line objects in scene
    this._trailFadeStart = -1;            // ms timestamp when fade began

    this._isRagdoll    = false;
    this._ragdollTimeout = null;
    this._deathKnockbackCap = DEATH_KNOCKBACK_CAP; // BLAST_KNOCKBACK once a bomb blast kills us

    // Sword bounce state (triggered when player sword collides with this sword)
    this._bounceActive  = false;
    this._bounceEndTime = 0;
    // Blocked stagger (applySwordBounce): sword in one hand, the other flung out, no blocking
    this._staggerStart = 0;
    this._staggerUntil = 0;

    // Sword quaternion (updated each frame)
    this._swordQuaternion = new THREE.Quaternion().setFromEuler(REST_SWORD_EULER);

    // ── Three.js hierarchy ──────────────────────────────────────────────────
    this.group = new THREE.Group();
    this.group.name = 'EnemyPlayer';

    const startPos = options.position ?? new THREE.Vector3(5, 0, 5);
    this.group.position.copy(startPos);

    this._buildBody();
    this._buildSword();
    if (this.ranged && !this.wand) this._swordGroup.visible = false;
    this._buildTrail();
    this._buildHealthBar();
    this._buildPhysics(startPos);

    scene.add(this.group);
  }

  // ─── body / arms ───────────────────────────────────────────────────────────

  _buildBody() {
    // Capsule — kept as physics reference but hidden; replaced by GLB character below
    const capsuleMat = new THREE.MeshStandardMaterial({ color: 0xcc3300, roughness: 0.75, metalness: 0.05 });
    const capsuleGeo = new THREE.CapsuleGeometry(CAPSULE_RADIUS, CAPSULE_HEIGHT - CAPSULE_RADIUS * 2, 8, 16);
    const capsuleMesh = new THREE.Mesh(capsuleGeo, capsuleMat);
    capsuleMesh.name = 'enemyBodyCapsule';
    capsuleMesh.castShadow = true;
    capsuleMesh.receiveShadow = true;
    capsuleMesh.position.y = CAPSULE_HEIGHT / 2;
    capsuleMesh.visible = false;
    this.group.add(capsuleMesh);
    this._capsuleMesh = capsuleMesh;

    // GLB character — loaded async. Its arms reach for the floating hand groups below.
    this._glbCharacter = null;
    createGLBCharacterInstance({ targetHeight: CAPSULE_HEIGHT, url: this._characterUrl }).then(({ container, character }) => {
      if (this._destroyed) { character.dispose(); return; }
      this.group.add(container);
      this._glbCharacter = character;
      if (this.isDead) { character.setFurEnabled(false); character.playDeath(); }
    }).catch(e => console.warn('[EnemyPlayer] GLB character load failed:', e));

    // Floating hand groups — invisible targets that move around each frame; the GLB
    // arms reach for them and the sword follows the right one.
    this._leftHandGroup  = new THREE.Group();
    this._leftHandGroup.name  = 'enemyLeftFloatingHand';
    this._leftHandGroup.position.set(-0.5, 0.82, 0.25);
    this.group.add(this._leftHandGroup);

    this._rightHandGroup = new THREE.Group();
    this._rightHandGroup.name = 'enemyRightFloatingHand';
    this._rightHandGroup.position.set( 0.5, 0.82, 0.25);
    this.group.add(this._rightHandGroup);
  }

  /** Pose the GLB arm for `side` so its hand reaches (and snaps) the floating hand group. */
  _solveArm(side) {
    this._glbCharacter?.solveArm(side, side === 'right' ? this._rightHandGroup : this._leftHandGroup);
  }

  // ─── sword trail ──────────────────────────────────────────────────────────

  _buildTrail() {
    for (let i = 0; i < TRAIL_COLORS.length; i++) {
      const mat = new THREE.LineBasicMaterial({
        color: TRAIL_COLORS[i],
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const geo = new THREE.BufferGeometry();
      const line = new THREE.Line(geo, mat);
      line.frustumCulled = false;
      this.scene.add(line);
      this._trailLines.push(line);
    }
  }

  _sampleTrail(nowMs) {
    // Sample the sword tip world position
    const tip = new THREE.Vector3();
    tip.copy(SWORD_TIP_LOCAL).applyQuaternion(this._swordGroup.quaternion).add(this._swordGroup.position);
    this._trailPoints.push({ pos: tip, t: nowMs });
    // Trim old points
    const cutoff = nowMs - TRAIL_DURATION_MS;
    while (this._trailPoints.length && this._trailPoints[0].t < cutoff) {
      this._trailPoints.shift();
    }
  }

  _updateTrailMeshes(nowMs) {
    const pts = this._trailPoints;
    const fading = this._trailFadeStart > 0;

    if (pts.length < 2) {
      this._trailLines.forEach(l => { l.material.opacity = 0; });
      return;
    }

    // Fade multiplier
    let fadeMult = 1;
    if (fading) {
      fadeMult = Math.max(0, 1 - (nowMs - this._trailFadeStart) / TRAIL_FADE_MS);
      if (fadeMult <= 0) {
        // Trail fully faded — clear points so we stop rendering
        this._trailPoints = [];
        this._trailFadeStart = -1;
        this._trailLines.forEach(l => { l.material.opacity = 0; });
        return;
      }
    }

    // Build positions for each stacked line (slight horizontal offsets for width)
    const offsets = [-0.018, 0, 0.018];
    this._trailLines.forEach((line, li) => {
      const off = offsets[li];
      const positions = new Float32Array(pts.length * 3);
      pts.forEach((p, i) => {
        positions[i * 3]     = p.pos.x + off;
        positions[i * 3 + 1] = p.pos.y;
        positions[i * 3 + 2] = p.pos.z;
      });
      line.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      line.geometry.setDrawRange(0, pts.length);
      line.geometry.computeBoundingSphere();

      const baseOpacity = li === 0 ? 0.82 : li === 1 ? 0.55 : 0.35;
      line.material.opacity = baseOpacity * fadeMult;
    });
  }

  // ─── foam sword ────────────────────────────────────────────────────────────

  _buildSword() {
    const swordGroup = new THREE.Group();
    swordGroup.name = 'enemyFoamSword';
    this._swordGroup = swordGroup;
    this.scene.add(swordGroup); // added directly to scene so world transforms are straightforward

    // sword.glb — the Wii sword with ball hands for a Mii (loaded with the player's
    // sword); own materials for the hit flash
    this._buildSwingGlow(swordGroup);
    if (this.wand) {
      this._wandModel = createWandModel();
      swordGroup.add(this._wandModel);
      return;
    }
    const model = createSwordModelInstance({ cloneMaterials: true, characterUrl: this._characterUrl });
    if (model) {
      swordGroup.add(model);
      return;
    }

    // Fallback: procedural foam sword
    // Blade
    const bladeGeo = new THREE.CylinderGeometry(0.022, 0.032, 0.62, 12);
    bladeGeo.rotateX(Math.PI / 2);
    const blade = new THREE.Mesh(bladeGeo, new THREE.MeshStandardMaterial({ color: 0x2255dd, roughness: 0.55 }));
    blade.position.set(0, 0, 0.31);
    blade.castShadow = true;
    swordGroup.add(blade);

    // Tip
    const tipGeo = new THREE.CylinderGeometry(0, 0.022, 0.07, 10);
    tipGeo.rotateX(Math.PI / 2);
    const tip = new THREE.Mesh(tipGeo, new THREE.MeshStandardMaterial({ color: 0x66aaff }));
    tip.position.set(0, 0, 0.655);
    swordGroup.add(tip);

    // Guard
    const guardGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.035, 14);
    guardGeo.rotateX(Math.PI / 2); // circular face perpendicular to blade
    const guard = new THREE.Mesh(
      guardGeo,
      new THREE.MeshStandardMaterial({ color: 0xcc2222 })
    );
    guard.position.set(0, 0, 0);
    swordGroup.add(guard);

    // Handle
    const handleGeo = new THREE.CylinderGeometry(0.028, 0.032, 0.16, 10);
    handleGeo.rotateX(Math.PI / 2);
    const handle = new THREE.Mesh(handleGeo, new THREE.MeshStandardMaterial({ color: 0xdd3333 }));
    handle.position.set(0, 0, -0.08);
    swordGroup.add(handle);

    // Pommel
    const pommel = new THREE.Mesh(
      new THREE.SphereGeometry(0.038, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xaa1111 })
    );
    pommel.position.set(0, 0, -0.175);
    swordGroup.add(pommel);
  }

  // ─── heart display ─────────────────────────────────────────────────────────

  _buildHealthBar() {
    if (this.nameTag) {
      this._buildNameTag();
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width  = 96;
    canvas.height = 32;
    this._hpCanvas  = canvas;
    this._hpCtx     = canvas.getContext('2d');
    this._hpTexture = new THREE.CanvasTexture(canvas);

    const mat = new THREE.MeshBasicMaterial({ map: this._hpTexture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.24), mat);
    plane.name = 'enemyHealthBar';
    plane.position.y = CAPSULE_HEIGHT + 0.3;
    plane.visible = false;
    this.group.add(plane);
    this._hpPlane = plane;
    this._hpShowUntil = 0;
    this._updateHealthBarCanvas(true);
  }

  // Classic mode name tag: a constant-size sprite anchored above the head — yellow
  // triangle, a line down to the head, hearts + name on an underline. Only the targeted
  // enemy (the closest one) shows it.
  _buildNameTag() {
    const canvas = document.createElement('canvas');
    canvas.width = NAME_TAG_W;
    canvas.height = NAME_TAG_H;
    this._hpCanvas = canvas;
    this._hpCtx = canvas.getContext('2d');
    this._hpTexture = new THREE.CanvasTexture(canvas);
    this._hpTexture.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: this._hpTexture, transparent: true, depthWrite: false, sizeAttenuation: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'enemyNameTag';
    sprite.center.set(NAME_TAG_ANCHOR_X / NAME_TAG_W, 0); // the line's foot sits on the head
    sprite.scale.set(NAME_TAG_SCALE * NAME_TAG_W / NAME_TAG_H, NAME_TAG_SCALE, 1);
    sprite.position.y = CAPSULE_HEIGHT + 0.08;
    sprite.renderOrder = 10;
    sprite.visible = false; // shown only on the targeted (closest) enemy — setTargeted
    this.group.add(sprite);
    this._hpPlane = sprite;
    this._hpShowUntil = Infinity;
    this._drawNameTag();
  }

  _drawNameTag() {
    const ctx = this._hpCtx;
    const W = NAME_TAG_W, H = NAME_TAG_H, ax = NAME_TAG_ANCHOR_X;
    ctx.clearRect(0, 0, W, H);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const lineY = 176;
    const outlined = (draw, width) => {
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = width + 4;
      draw();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = width;
      draw();
    };
    // Line from the label down to the head, and the underline to the right
    outlined(() => { ctx.beginPath(); ctx.moveTo(ax, 96); ctx.lineTo(ax, H - 2); ctx.stroke(); }, 4);
    const underline = ctx.createLinearGradient(ax, 0, W, 0);
    underline.addColorStop(0, 'rgba(255,255,255,1)');
    underline.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(ax, lineY); ctx.lineTo(W - 20, lineY); ctx.stroke();
    ctx.strokeStyle = underline;
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(ax, lineY); ctx.lineTo(W - 4, lineY); ctx.stroke();
    // Yellow "target" triangle
    {
      ctx.beginPath();
      ctx.moveTo(ax - 36, 10); ctx.lineTo(ax + 36, 10); ctx.lineTo(ax, 94); ctx.closePath();
      const tri = ctx.createLinearGradient(0, 10, 0, 94);
      tri.addColorStop(0, '#fff7a8');
      tri.addColorStop(0.45, '#ffd92e');
      tri.addColorStop(1, '#e8a200');
      ctx.fillStyle = tri;
      ctx.fill();
      ctx.strokeStyle = '#5b3b00';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(ax - 22, 20); ctx.lineTo(ax + 22, 20); ctx.stroke();
    }
    // Hearts, then the name
    const heart = (x, y, size, filled) => {
      const s = size / 2;
      ctx.beginPath();
      ctx.moveTo(x, y + s * 0.9);
      ctx.bezierCurveTo(x - s * 1.25, y + s * 0.05, x - s * 0.95, y - s * 1.05, x, y - s * 0.4);
      ctx.bezierCurveTo(x + s * 0.95, y - s * 1.05, x + s * 1.25, y + s * 0.05, x, y + s * 0.9);
      ctx.closePath();
      ctx.fillStyle = filled ? '#e8122c' : 'rgba(70,70,70,0.75)';
      ctx.fill();
      ctx.strokeStyle = filled ? '#ffffff' : 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 4;
      ctx.stroke();
    };
    const heartSize = 46;
    const textY = 148;
    let x = ax + 16 + heartSize / 2;
    for (let i = 0; i < this.maxHearts; i++) {
      heart(x, textY - 2, heartSize, i < this.hearts);
      x += heartSize + 4;
    }
    ctx.font = '900 52px "Arial Rounded MT Bold", "Trebuchet MS", Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(20,20,20,0.9)';
    const nameX = x - heartSize / 2 + 8;
    const maxW = W - nameX - 8;
    ctx.strokeText(this.nameTag, nameX, textY, maxW);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.nameTag, nameX, textY, maxW);
    this._hpTexture.needsUpdate = true;
  }

  /** Classic mode: show/hide the name tag (only the closest enemy shows it). */
  setTargeted(on) {
    const next = !!on && !this.isDead;
    if (!this.nameTag || next === this._targeted) return;
    this._targeted = next;
    if (this._hpPlane) this._hpPlane.visible = next;
  }

  _updateHealthBarCanvas(silent = false) {
    if (this.nameTag) {
      this._drawNameTag();
      return;
    }
    const ctx = this._hpCtx;
    const W = 96, H = 32;
    ctx.clearRect(0, 0, W, H);
    // Shrink the hearts to fit when there are many (Multiplayer bots have 8)
    const gap = this.maxHearts > 3 ? 2 : 4;
    const heartSize = Math.min(24, Math.floor((W - gap * (this.maxHearts - 1)) / Math.max(1, this.maxHearts)));
    const totalW = this.maxHearts * heartSize + (this.maxHearts - 1) * gap;
    const startX = (W - totalW) / 2;
    ctx.font = `${heartSize}px serif`;
    for (let i = 0; i < this.maxHearts; i++) {
      const x = startX + i * (heartSize + gap);
      const filled = i < this.hearts;
      ctx.globalAlpha = filled ? 1 : 0.25;
      ctx.fillStyle = filled ? '#ff2244' : '#000000';
      ctx.fillText('❤', x, H - 4);
    }
    ctx.globalAlpha = 1;
    this._hpTexture.needsUpdate = true;
    if (!silent) {
      // Show hearts for 3 seconds after a hit
      this._hpShowUntil = Date.now() + 3000;
      if (this._hpPlane && this._showHealthBar) this._hpPlane.visible = true;
    }
  }

  // ─── Rapier physics ────────────────────────────────────────────────────────

  _buildPhysics(pos) {
    const RAPIER = this.rapier;
    const world  = this.rapierWorld;

    const rbDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y + CAPSULE_HEIGHT / 2, pos.z)
      .setLinearDamping(2.0)
      .setAngularDamping(5.0);
    this.rigidBody = world.createRigidBody(rbDesc);
    // Lock rotations so the capsule stays upright
    this.rigidBody.setEnabledRotations(false, true, false, true);

    const colDesc = RAPIER.ColliderDesc.capsule(PHYS_HALF_HEIGHT, PHYS_RADIUS)
      .setFriction(0.5)
      .setRestitution(0.1);
    world.createCollider(colDesc, this.rigidBody);
  }

  // ─── update (called each frame) ────────────────────────────────────────────

  /**
   * @param {number}        dt          – seconds since last frame
   * @param {THREE.Object3D} targetModel – the player's Three.js group
   * @param {object|null}   targetControls – PlayerControls (for applyKnockback / applyDamage)
   * @param {boolean}       shieldActive – whether the player has shield equipped and facing us
   * @param {boolean}       allowAttack  – if false, yield attack slot: retreat and hold idle pose
   * @param {boolean}       attacksPaused – if true, hold position with an idle guard (no swings/hits);
   *                                        used while a bomb is flying at the player
   */
  update(dt, targetModel, targetControls, shieldActive, allowAttack = true, attacksPaused = false) {
    if (!this.rigidBody) return;

    // ── Sync visual group from physics ──────────────────────────────────────
    const t = this.rigidBody.translation();
    const physY = t.y - (PHYS_HALF_HEIGHT + PHYS_RADIUS);
    // (the ground under its feet: under a bridge, not the deck over it — getWalkerGround)
    // (moved far since the last frame: put somewhere — the top surface, like a spawn)
    const prev = this.group.position;
    const terrainY = this._walkerY === undefined || Math.hypot(t.x - prev.x, t.z - prev.z) > WALKER_TELEPORT_DIST
      ? getWalkerGround(t.x, NaN, t.z, t.x, t.z)
      : getWalkerGround(prev.x, this._walkerY, prev.z, t.x, t.z);
    this._walkerY = terrainY;
    const groupY = Number.isFinite(terrainY) ? Math.max(physY, terrainY) : physY;
    this.group.position.set(t.x, groupY, t.z);

    // Dead: ragdoll rotation from physics + the death clip; skip all AI and combat logic
    if (this.isDead) {
      if (this._ice) this._thaw();
      this._clampDeathVelocity();
      if (this._isRagdoll) {
        const rot = this.rigidBody.rotation();
        this.group.quaternion.set(rot.x, rot.y, rot.z, rot.w);
      }
      this._glbCharacter?.animate(dt);
      this._solveArm('right');
      this._solveArm('left');
      this._glbCharacter?.stepFluff(dt);
      return;
    }

    // ── Ragdoll: sync full rotation from physics body ──────────────────────
    if (this._isRagdoll) {
      const rot = this.rigidBody.rotation();
      this.group.quaternion.set(rot.x, rot.y, rot.z, rot.w);
      // Still update arms/sword visuals but skip AI
      this._glbCharacter?.setMoving(false);
      this._glbCharacter?.animate(dt);
      if (!this._applyGripTarget(dt)) this._updateHandPositions(dt, Infinity);
      this._solveArm('right');
      this._updateSword(dt);
      this._updateSwingGlow(dt);
      if (!this.gripTarget) this._updateLeftHandToPommel(dt);
      this._solveArm('left');
      this._glbCharacter?.stepFluff(dt);
      this._updateTrailMeshes(Date.now());
      if (this._frozenLeft > 0) this._tickFrozen(dt);
      return;
    }

    // ── Frozen in ice: no moving, turning, swinging or casting ─────────────
    if (this._frozenLeft > 0) {
      const vel = this.rigidBody.linvel();
      this.rigidBody.setLinvel({ x: 0, y: Math.min(0, vel.y), z: 0 }, true);
      this._tickFrozen(dt);
      return;
    }

    // ── Face the player ────────────────────────────────────────────────────
    if (targetModel) {
      _toTarget.subVectors(targetModel.position, this.group.position);
      _toTarget.y = 0;
      if (_toTarget.lengthSq() > 0.001) {
        const targetYaw = Math.atan2(_toTarget.x, _toTarget.z);
        this.group.rotation.y = THREE.MathUtils.lerp(
          this.group.rotation.y, targetYaw, 1 - Math.exp(-8 * dt)
        );
      }
    }

    const distToTarget = targetModel
      ? this.group.position.distanceTo(targetModel.position)
      : Infinity;

    // ── AI state ───────────────────────────────────────────────────────────
    const scriptMode = this.script?.mode;
    this._guardOnly = attacksPaused && !scriptMode;
    if (scriptMode === 'passive') {
      this._aiState = 'hold';
    } else if (scriptMode === 'block' || scriptMode === 'windup') {
      // Scripted stances ignore attack slots and bomb pauses (a stationary one holds its
      // stance from any distance)
      this._aiState = distToTarget < ATTACK_RANGE || this.stationary ? 'attack' : 'chase';
    } else if (attacksPaused && distToTarget < ATTACK_RANGE) {
      // Attacks held (an incoming bomb / blast / arrow, another's ranged turn…): no swings,
      // but it stands its ground in a block stance (guardOnly — _updateHandPositions)
      this._aiState = 'attack';
    } else if (!allowAttack && distToTarget < BACKOFF_DIST) {
      this._aiState = 'backoff';
    } else if (distToTarget < ATTACK_RANGE && allowAttack) {
      this._aiState = 'attack';
    } else {
      this._aiState = 'chase';
    }
    if (this.ranged && scriptMode !== 'passive') {
      this._aiState = distToTarget > this.ranged.max ? 'chase'
        : distToTarget < this.ranged.min ? 'backoff' : 'hold';
    }
    if (this.stationary && (this._aiState === 'chase' || this._aiState === 'backoff')) {
      this._aiState = 'hold';
    }

    // ── Spacing: step back when the player has crowded in too close ─────────
    if (this.stationary || !targetModel || this._aiState === 'backoff') {
      this._makingSpace = false;
    } else if (distToTarget < TOO_CLOSE_DIST) {
      this._makingSpace = true;
    } else if (distToTarget >= CHASE_RANGE) {
      this._makingSpace = false;
    }

    // ── Movement ───────────────────────────────────────────────────────────
    if (this._makingSpace) {
      _toTarget.subVectors(this.group.position, targetModel.position);
      _toTarget.y = 0;
      if (_toTarget.lengthSq() < 0.0001) _toTarget.set(0, 0, -1).applyQuaternion(this.group.quaternion);
      _toTarget.y = 0;
      _toTarget.normalize().multiplyScalar(SPACING_SPEED * this.speedScale);
      const vel = this.rigidBody.linvel();
      this.rigidBody.setLinvel({ x: _toTarget.x, y: vel.y, z: _toTarget.z }, true);
    } else if (this._aiState === 'backoff') {
      // Retreat away from player until we reach BACKOFF_DIST
      if (targetModel) {
        _toTarget.subVectors(this.group.position, targetModel.position);
        _toTarget.y = 0;
        if (_toTarget.lengthSq() > 0.001) {
          _toTarget.normalize().multiplyScalar(BACKOFF_SPEED * this.speedScale);
          const vel = this.rigidBody.linvel();
          this.rigidBody.setLinvel({ x: _toTarget.x, y: vel.y, z: _toTarget.z }, true);
        }
      }
    } else if (this._aiState === 'hold') {
      // Paused: slow to a stop and wait
      const vel = this.rigidBody.linvel();
      this.rigidBody.setLinvel({ x: vel.x * 0.8, y: vel.y, z: vel.z * 0.8 }, true);
    } else if (!this.stationary && (this._aiState === 'chase' || distToTarget > CHASE_RANGE * 1.5)) {
      if (targetModel && distToTarget > CHASE_RANGE) {
        const via = this.chaseVia?.(this.group.position, targetModel.position, _chaseVia);
        _toTarget.subVectors(via ?? targetModel.position, this.group.position);
        _toTarget.y = 0;
        if (_toTarget.lengthSq() > 0.001) {
          _toTarget.normalize().multiplyScalar(CHASE_SPEED * this.speedScale);
          const vel = this.rigidBody.linvel();
          this.rigidBody.setLinvel(
            { x: _toTarget.x, y: vel.y, z: _toTarget.z }, true
          );
        }
      }
    } else {
      // Slow to a stop horizontally
      const vel = this.rigidBody.linvel();
      this.rigidBody.setLinvel({ x: vel.x * 0.8, y: vel.y, z: vel.z * 0.8 }, true);
    }

    // ── Clear view: a ranged one steps out from behind other enemies ───────
    const clearing = this.ranged && this.lineOfFire && targetModel && !this.stationary
      && scriptMode !== 'passive' && !this._makingSpace
      ? this._lineOfFireBlock(targetModel.position, this._clearSide ? CLEAR_SHOT_WIDTH + CLEAR_SHOT_MARGIN : CLEAR_SHOT_WIDTH)
      : 0;
    this._clearSide = clearing;
    if (clearing) {
      // (sideways to the line to the player, keeping whatever it was doing along it)
      _toTarget.subVectors(targetModel.position, this.group.position).setY(0);
      if (_toTarget.lengthSq() > 1e-6) {
        _toTarget.normalize();
        const px = -_toTarget.z * clearing, pz = _toTarget.x * clearing;
        const vel = this.rigidBody.linvel();
        const along = vel.x * _toTarget.x + vel.z * _toTarget.z;
        const speed = CLEAR_SHOT_SPEED * this.speedScale;
        this.rigidBody.setLinvel({ x: _toTarget.x * along + px * speed, y: vel.y, z: _toTarget.z * along + pz * speed }, true);
      }
    }

    // ── GLB character body animation (walk / idle; arms are posed below) ──
    // (from how fast it's actually going, not the AI state: in 'attack' it still closes in
    // at chase speed, and in 'chase' it can be standing within CHASE_RANGE — hysteresis
    // so it doesn't flicker between walk / idle around the threshold)
    const lv = this.rigidBody.linvel();
    const hSpeed = Math.hypot(lv.x, lv.z);
    this._gaitMoving = this._gaitMoving ? hSpeed > GAIT_STOP_SPEED : hSpeed > GAIT_START_SPEED;
    this._glbCharacter?.setMoving(this._gaitMoving);
    this._glbCharacter?.animate(dt);

    // ── Right hand (drives sword position) ────────────────────────────────
    if (!this._applyGripTarget(dt)) this._updateHandPositions(dt, distToTarget);
    this._solveArm('right');

    // ── Sword (orientation depends on right hand) ──────────────────────────
    this._updateSword(dt);
    this._updateSwingGlow(dt);
    if (this.wand) this._updateWandCast(dt, targetModel, distToTarget, !attacksPaused && !!targetModel);

    // ── Left hand grips pommel (depends on sword orientation) ─────────────
    if (!this.gripTarget) this._updateLeftHandToPommel(dt);
    this._applyStaggerHand(dt);
    this._solveArm('left');
    this._glbCharacter?.stepFluff(dt);

    // ── Billboard health bar toward camera ─────────────────────────────────
    if (this._camera) {
      this._hpPlane.lookAt(this._camera.position);
    }
    if (this._hpPlane.visible && Date.now() > this._hpShowUntil) {
      this._hpPlane.visible = false;
    }

    // ── Update sword swing trail ───────────────────────────────────────────
    this._updateTrailMeshes(Date.now());

    // ── Sword hit detection ────────────────────────────────────────────────
    // Only the swing itself can hurt — blocking/idle/wind-up swords never poke the player.
    if (this._aiState === 'attack' && this._attackPhase === 'swing_execute' && targetModel) {
      this._checkSwordHitOnTarget(targetModel, targetControls, shieldActive);
    }
  }

  // ─── internal helpers ──────────────────────────────────────────────────────

  /**
   * Pick next attack phase randomly: `swingChance` swing, the rest split 40:25 between
   * block and idle (default 0.35 → 40% block, 25% idle, 35% swing).
   */
  _decideNextPhase() {
    const swing = Math.min(0.9, Math.max(0, this.swingChance));
    const blockCut = (1 - swing) * (40 / 65);
    // Attacks held → a block (idle while staggered), never a swing
    const r = !this._guardOnly ? Math.random() : this.isStaggered() ? blockCut : 0;
    if (r < blockCut && !this.isStaggered()) {
      this._attackPhase    = 'block';
      this._attackPhaseDur = 1.5 + Math.random() * 2.5;
      this._blockSeed      = Math.random() * 100;
      this._blockPreset    = BLOCK_PRESETS[Math.floor(Math.random() * BLOCK_PRESETS.length)];
    } else if (r < 1 - swing) {
      this._attackPhase    = 'idle';
      this._attackPhaseDur = 1.0 + Math.random() * 1.5;
      this._blockSeed      = Math.random() * 100;
    } else {
      // Wind up for a swing
      this._attackPhase    = 'swing_hold';
      this._attackPhaseDur = SWING_WINDUP_MIN + Math.random() * SWING_WINDUP_RAND;
      this._swingPreset    = SWING_PRESETS[Math.floor(Math.random() * SWING_PRESETS.length)];
      this._blockSeed      = Math.random() * 100;  // randomizes the wind-up circle's phase
    }
    this._attackPhaseT = 0;
  }

  /** Pins the attack phase to the tutorial script's stance (see `this.script`). */
  _applyScript() {
    const script = this.script;
    if (script?.mode === 'block') {
      const preset = BLOCK_PRESETS[script.preset] ?? BLOCK_PRESETS[0];
      if (this._attackPhase !== 'block' || this._blockPreset !== preset) {
        this._attackPhase = 'block';
        this._blockPreset = preset;
        this._attackPhaseT = 0;
      }
      this._attackPhaseDur = Infinity;
    } else if (script?.mode === 'windup') {
      const preset = SWING_PRESETS[script.preset] ?? SWING_PRESETS[0];
      const phase = this._attackPhase;
      // Let a released swing play out, with a short follow-through
      if (phase === 'swing_execute') return;
      if (phase === 'swing_end_hold' && this._attackPhaseT < 1.0) return;
      if (phase !== 'swing_hold' || this._swingPreset !== preset) {
        this._attackPhase = 'swing_hold';
        this._swingPreset = preset;
        this._attackPhaseT = 0;
      }
      if (script.release) {
        script.release = false;
        script.swings = (script.swings || 0) + 1;
        this._attackPhaseDur = 0; // swing on this frame's transition
      } else {
        this._attackPhaseDur = Infinity;
      }
    }
  }

  _updateHandPositions(dt, distToTarget) {
    if (!this._handTargetR) {
      this._handTargetR = new THREE.Vector3();
      this._handTargetL = new THREE.Vector3();
    }
    const lerpR = 1 - Math.exp(-(this._attackPhase === 'swing_execute' || this._cast ? 22 : 12) * dt);

    if (this._aiState === 'attack') {
      this._attackPhaseT += dt;
      this._applyScript();
      // Attacks held: drop any swing / idle and hold a block (idle while staggered)
      if (this._guardOnly && !this.ranged) {
        const ph = this._attackPhase;
        if (this.isStaggered()) {
          if (ph !== 'idle') { this._attackPhase = 'idle'; this._attackPhaseDur = 0.5; this._attackPhaseT = 0; this._blockSeed = Math.random() * 100; }
        } else if (ph !== 'block') {
          this._attackPhase = 'decide';
        }
      }

      // ── Phase transitions ────────────────────────────────────────────────
      if (this._attackPhase === 'decide' || this._attackPhaseT >= this._attackPhaseDur) {
        if (this._attackPhase === 'swing_hold') {
          // Wind-up done — swing across
          this._attackPhase    = 'swing_execute';
          this._attackPhaseDur = SWING_EXEC_MIN + Math.random() * SWING_EXEC_RAND;
          this._attackPhaseT   = 0;
          // Clear old trail points, start fresh
          this._trailPoints    = [];
          this._trailFadeStart = -1;
        } else if (this._attackPhase === 'swing_execute') {
          // Swing done — hold the follow-through, then fade trail and decide next
          this._trailFadeStart = Date.now();
          this._attackPhase    = 'swing_end_hold';
          this._attackPhaseDur = SWING_END_HOLD;
          this._attackPhaseT   = 0;
        } else {
          // block, idle, follow-through or decide
          this._decideNextPhase();
        }
      }

      // ── Per-phase hand targeting ─────────────────────────────────────────
      const p = Math.min(this._attackPhaseT / Math.max(0.001, this._attackPhaseDur), 1);
      const t = this._attackPhaseT;

      switch (this._attackPhase) {

        case 'block':
        case 'idle': {
          // Natural wobble: two overlapping sin waves at different frequencies
          const base = this._attackPhase === 'block' ? this._blockPreset.hand : IDLE_HAND;
          const wx = Math.sin(t * 3.1 + this._blockSeed) * 0.048
                   + Math.sin(t * 1.9 + this._blockSeed * 0.5) * 0.022;
          const wy = Math.sin(t * 2.4 + this._blockSeed * 0.7) * 0.035
                   + Math.sin(t * 4.3 + this._blockSeed * 1.3) * 0.018;
          const k = this._attackPhase === 'block' ? 1 : 0.6;
          this._handTargetR.set(base.x + wx * k, base.y + wy * k, base.z);
          break;
        }

        case 'swing_hold': {
          // Hand out at the wound-up extreme, jostling around in small circles
          this._handTargetR.copy(SWING_PIVOT).addScaledVector(this._swingPreset.from, SWING_REACH);
          windupCircleOffset(this._swingPreset, t, this._blockSeed, WINDUP_CIRCLE_HAND, _tmpV);
          this._handTargetR.add(_tmpV);
          break;
        }

        case 'swing_execute':
        case 'swing_end_hold': {
          // Hand rides the swing arc (held at the end of it during the follow-through)
          const u = this._attackPhase === 'swing_execute' ? easeSwing(p) : 1;
          swingBladeDir(this._swingPreset, u, _bladeDir);
          this._handTargetR.copy(SWING_PIVOT).addScaledVector(_bladeDir, SWING_REACH);
          if (this._attackPhase === 'swing_execute') this._sampleTrail(Date.now());
          break;
        }

        default:
          this._handTargetR.copy(IDLE_HAND);
      }

    } else if (this.wand && (this._cast || this._aiState === 'hold')) {
      // Wand caster: wand out in front, riding the swipe while casting
      this._handTargetR.copy(WAND_CAST_PIVOT);
      if (this._cast) this._handTargetR.addScaledVector(this._cast.line, this._castSwipeAmount() * WAND_CAST_HAND_REACH);
      this._attackPhase  = 'decide';
      this._attackPhaseT = 0;
    } else {
      // idle / chase / backoff — arms at sides, reset attack phase
      const gait = this._aiState === 'backoff' ? 0 : Math.sin(Date.now() * 0.004);
      this._handTargetR.set( 0.4,  0.75 + gait * 0.06, 0.2);
      this._swingT       = 0;
      this._attackPhase  = 'decide';
      this._attackPhaseT = 0;
    }

    this._rightHandGroup.position.lerp(this._handTargetR, lerpR);
  }

  /** Both hands to `gripTarget` (the +X hand a bit lower, as on the player rig). */
  _applyGripTarget(dt) {
    const grip = this.gripTarget;
    if (!grip) return false;
    const k = 1 - Math.exp(-18 * dt);
    this._handTargetR ??= new THREE.Vector3();
    this._handTargetL ??= new THREE.Vector3();
    this._handTargetR.set(grip.x, grip.y - 0.08, grip.z);
    this._handTargetL.set(grip.x, grip.y, grip.z);
    this._rightHandGroup.position.lerp(this._handTargetR, k);
    this._leftHandGroup.position.lerp(this._handTargetL, k);
    return true;
  }

  /**
   * Position the left hand at the sword pommel so both hands grip the sword.
   * Must be called AFTER _updateSword() so the sword quaternion is current.
   */
  _updateLeftHandToPommel(dt) {
    if (this._aiState !== 'attack') {
      // Idle/chase: natural arm swing at the side
      const gait = this._aiState === 'backoff' ? 0 : Math.sin(Date.now() * 0.004);
      this._handTargetL.set(-0.4, 0.75 - gait * 0.06, 0.2);
      this._leftHandGroup.position.lerp(this._handTargetL, 1 - Math.exp(-8 * dt));
      return;
    }

    // Pommel is at z = -0.175 in sword-local space; map to world then body-local
    _tmpV.set(0, 0, -0.175)
      .applyQuaternion(this._swordGroup.quaternion)
      .add(this._swordGroup.position);
    this.group.worldToLocal(_tmpV);
    this._handTargetL.copy(_tmpV);
    // Fast lerp during swing, a bit slower during block/hold so it feels natural
    const speed = this._attackPhase === 'swing_execute' ? 22 : 12;
    this._leftHandGroup.position.lerp(this._handTargetL, 1 - Math.exp(-speed * dt));
  }

  /** True while the enemy is deliberately holding a block stance. */
  isBlocking() {
    return !this.isDead && !(this._frozenLeft > 0) && this._aiState === 'attack' && this._attackPhase === 'block';
  }

  /** True during the blocked stagger (applySwordBounce): open to a counter, no blocking. */
  isStaggered() {
    return Date.now() < this._staggerUntil;
  }

  // The free hand (the -X one; the sword is in the +X hand) flung out and waggling while
  // staggered — blended over the grip it was given this frame
  _applyStaggerHand(dt) {
    if (!this._staggerUntil) return;
    const w = blockedStaggerHand((Date.now() - this._staggerStart) / 1000, -1, _staggerHand);
    if (w <= 0) {
      if (Date.now() >= this._staggerUntil) { this._staggerUntil = 0; this._staggerPos = null; }
      return;
    }
    this._staggerPos ??= this._leftHandGroup.position.clone();
    this._staggerPos.lerp(_staggerHand, 1 - Math.exp(-30 * dt));
    this._leftHandGroup.position.lerp(this._staggerPos, w);
  }

  /**
   * Whether this enemy's block stops a magic blast (see magicBlast.js): only in the block
   * stance, with the blade along the blast's line.
   */
  blocksBlast(blast) {
    if (!this.isBlocking() || !blast) return false;
    this.group.getWorldQuaternion(_rootQ);
    _bladeDir.copy(this._blockPreset.dir).applyQuaternion(_rootQ);
    return bladeBlocksBlast(_bladeDir, blast.line, blast.forward);
  }

  // ─── ice (magic blast) ─────────────────────────────────────────────────────

  /** Frozen in ice cubes for `seconds` (no moving, swinging or casting). */
  freeze(seconds) {
    if (this.isDead || !(seconds > 0)) return;
    this._frozenLeft = Math.max(this._frozenLeft, seconds);
    this._frozenFor = Math.max(this._frozenFor, this._frozenLeft);
    if (!this._ice) {
      this._ice = createIceEncasing(CAPSULE_HEIGHT);
      this.group.add(this._ice);
    }
    // A frozen swing or spell never lands
    if (this._attackPhase === 'swing_execute' || this._attackPhase === 'swing_hold') {
      this._attackPhase = 'decide';
      this._trailFadeStart = Date.now();
    }
    this._cast = null;
    if (this._wandModel) setWandGlow(this._wandModel, 0);
    this._glbCharacter?.setMoving(false);
  }

  isFrozen() {
    return this._frozenLeft > 0;
  }

  _tickFrozen(dt) {
    this._frozenLeft -= dt;
    setIceEncasingLevel(this._ice, this._frozenLeft / Math.max(0.001, this._frozenFor));
    if (this._frozenLeft <= 0) this._thaw();
  }

  _thaw() {
    this._frozenLeft = 0;
    this._frozenFor = 0;
    this._ice?.parent?.remove(this._ice);
    this._ice = null;
  }

  // ─── wand casting ──────────────────────────────────────────────────────────

  /** -1 (wound up) → +1 (end of the swipe) along the cast's line. */
  _castSwipeAmount() {
    const c = this._cast;
    if (!c) return 0;
    if (c.t < WAND_CAST_CHARGE_S) return -1;
    return Math.min(1, -1 + (2 * (c.t - WAND_CAST_CHARGE_S)) / WAND_CAST_SWIPE_S);
  }

  _updateWandCast(dt, targetModel, distToTarget, canCast) {
    dt = Math.min(dt, 0.1); // (a frame hitch never skips the charge-up telegraph)
    if (this._cast && !this._cast.fired && !canCast) { // (player down / bomb inbound)
      this._cast = null;
      this.releaseRangedTurn();
    }
    const c = this._cast;
    if (c) {
      c.t += dt;
      const charge = Math.min(1, c.t / WAND_CAST_CHARGE_S);
      setWandGlow(this._wandModel, c.fired ? Math.max(0, 1 - (c.t - WAND_CAST_CHARGE_S - WAND_CAST_SWIPE_S) * 4) : charge,
        new THREE.Color(MAGIC_ELEMENTS[c.element].glow));
      if (!c.fired && c.t >= WAND_CAST_CHARGE_S + WAND_CAST_SWIPE_S) {
        c.fired = true;
        if (targetModel) this._fireCast(c, targetModel);
      }
      if (c.t >= WAND_CAST_CHARGE_S + WAND_CAST_SWIPE_S + WAND_CAST_RECOVER_S) {
        this._cast = null;
        this.releaseRangedTurn();
        this._castCooldown = WAND_CAST_COOLDOWN_MIN + Math.random() * WAND_CAST_COOLDOWN_RAND;
      }
      return;
    }
    setWandGlow(this._wandModel, 0);
    if (!canCast) return;
    const forced = this.forceCast;
    if (forced) {
      this.forceCast = null;
      this._startCast(WAND_CAST_LINES[forced.line] ?? WAND_CAST_LINES.horizontal, forced.element);
      return;
    }
    if (this.castsHeld) return;
    const inRange = !this.ranged || distToTarget <= this.ranged.max + 1.5;
    if (!inRange) { this.wantsRangedTurn = false; return; }
    this._castCooldown -= dt;
    if (this._castCooldown > 0) return;
    if (this.rangedTurns) {
      // (one ranged attacker at a time, with a clear shot, once the camera has turned to it)
      if (!this.rangedTurn) {
        this.wantsRangedTurn = !!targetModel && this.hasClearShot(targetModel.position);
        return;
      }
      if ((performance.now() - this.rangedTurn) / 1000 < RANGED_TURN_LEAD_S) return;
    }
    this._startCast(WAND_CAST_LINE_LIST[Math.floor(Math.random() * WAND_CAST_LINE_LIST.length)]);
  }

  /** Done with (or never got to use) its ranged turn. */
  releaseRangedTurn() {
    this.rangedTurn = 0;
    this.wantsRangedTurn = false;
  }

  /**
   * Another living enemy of `lineOfFire` between this one and `targetPos`, within `width` m of
   * the line: the way to step out from behind it (+1 / −1, sideways to the line) — 0 when clear.
   */
  _lineOfFireBlock(targetPos, width = CLEAR_SHOT_WIDTH) {
    const others = this.lineOfFire;
    if (!others || !targetPos) return 0;
    const p = this.group.position;
    let ux = targetPos.x - p.x, uz = targetPos.z - p.z;
    const len = Math.hypot(ux, uz);
    if (len < 1.2) return 0;
    ux /= len; uz /= len;
    let push = 0;
    let blocked = false;
    for (const o of others) {
      if (!o || o === this || o.isDead) continue;
      const op = o.group?.position;
      if (!op) continue;
      const rx = op.x - p.x, rz = op.z - p.z;
      const along = rx * ux + rz * uz;
      if (along < 0.4 || along > len - 0.6) continue;
      const side = rx * -uz + rz * ux; // + = the side we'd step to with +1
      if (Math.abs(side) >= width) continue;
      blocked = true;
      const away = side > 0.05 ? -1 : side < -0.05 ? 1 : (this._clearSide || (Math.random() < 0.5 ? 1 : -1));
      push += away * (width - Math.abs(side) + 0.1);
    }
    if (!blocked) return 0;
    return push > 0 ? 1 : push < 0 ? -1 : (this._clearSide || 1);
  }

  /** No other enemy in the way of a shot at `targetPos` (always true without a `lineOfFire`). */
  hasClearShot(targetPos) {
    return !this.lineOfFire || this._lineOfFireBlock(targetPos) === 0;
  }

  _startCast(line, element = randomMagicElement()) {
    this._cast = { t: 0, line, element, fired: false };
    this.casts = (this.casts || 0) + 1;
  }

  _fireCast(cast, targetModel) {
    if (typeof this.onCast !== 'function') return;
    this.group.getWorldQuaternion(_rootQ);
    const line = cast.line.clone().applyQuaternion(_rootQ);
    const tip = WAND_TIP_LOCAL.clone().applyQuaternion(this._swordGroup.quaternion).add(this._swordGroup.position);
    const origin = new THREE.Vector3(tip.x, this.group.position.y + WAND_BLAST_HEIGHT, tip.z);
    const aimAt = targetModel.position.clone();
    aimAt.y += WAND_BLAST_HEIGHT;
    const forward = aimAt.sub(origin);
    if (forward.lengthSq() < 1e-6) forward.set(0, 0, 1).applyQuaternion(_rootQ);
    this.onCast({ origin, forward: forward.normalize(), line, element: cast.element });
  }

  /**
   * Whether this enemy's block stops a swing moving along `swingDir` (world space) from an
   * attacker at `attackerPos`. Only true in the block stance, and only when the swing crosses
   * the blade at more than BLOCK_MIN_ANGLE_DEG (see swingCrossesBlade).
   */
  blocksSwing(swingDir, attackerPos) {
    if (!this.isBlocking()) return false;
    // Use the stance's blade direction (not the live sword, which may be mid-recoil)
    this.group.getWorldQuaternion(_rootQ);
    _bladeDir.copy(this._blockPreset.dir).applyQuaternion(_rootQ);
    _toTarget.subVectors(this.group.position, attackerPos).setY(0);
    return swingCrossesBlade(swingDir, _bladeDir, _toTarget);
  }

  /**
   * Called when this enemy's block stops a hit (sword swing / blast). Unlike applySwordBounce
   * the blade stays in the block stance — it only gives a little along `swingDir` (world
   * space, optional) and eases back — so the visible blade always matches what blocksSwing checks.
   */
  // (flash: false — a block in a fight between others, Town's allies and bandits: no block flash on
  // the player's screen / phone buzz)
  applyBlockImpact(swingDir = null, { flash = true } = {}) {
    this.swordBounces += 1;
    this._bounceActive = false;
    if (swingDir && this._attackPhase === 'block') {
      this.group.getWorldQuaternion(_rootQ);
      _bladeDir.copy(this._blockPreset.dir).applyQuaternion(_rootQ);
      _tmpV.crossVectors(_bladeDir, swingDir);
      if (_tmpV.lengthSq() > 1e-8) {
        _tmpQ.setFromAxisAngle(_tmpV.normalize(), BLOCK_IMPACT_ANGLE);
        this._swordQuaternion.premultiply(_tmpQ); // block-stance slerp in _updateSword eases it back
      }
    }
    if (flash) window._pswShowBlockFlash?.('enemy');
  }

  /** Called externally when this sword is blocked / bounced (its own swing stopped). */
  applySwordBounce({ flash = true } = {}) {
    // A blocking enemy did the blocking — never recoil out of its stance
    if (this.isBlocking()) { this.applyBlockImpact(null, { flash }); return; }
    const dur = (window.phoneSwordSwingCfg?.enemyBounceHoldDur ?? 2.0) * 1000;
    this.swordBounces += 1;
    this._bounceActive    = true;
    this._bounceEndTime   = Date.now() + dur;
    this._bounceInitDone  = false; // force recoil target rebuild on next _updateSword
    // Staggered: the sword recoils in one hand, the other is flung out, the blocked clip
    // plays and no block until it's over (isStaggered) — open to a counter
    this._staggerStart = Date.now();
    this._staggerUntil = this._staggerStart + BLOCKED_STAGGER_S * 1000;
    this._staggerPos = null;
    this._glbCharacter?.playReaction(glbCharacterConfig.blockedClip);
    // Cancel any in-flight swing so the bounce doesn't immediately re-hit (and no new swing
    // before the stagger is over)
    if (this._attackPhase === 'swing_execute') {
      this._attackPhase    = 'swing_hold';
      this._attackPhaseT   = 0;
      this._attackPhaseDur = Math.max(0.6, BLOCKED_STAGGER_S);
    }
    // Show enemy block flash (gray spiky) if a callback is registered
    if (flash) window._pswShowBlockFlash?.('enemy');
  }

  _updateSword(dt) {
    // Sword origin = right hand world position
    this._rightHandGroup.getWorldPosition(_tmpV);

    // Bounce overrides normal sword motion for 0.5 s
    if (this._bounceActive) {
      // (a block stance takes the sword back at once, so the blade shown is the one that blocks)
      if (Date.now() > this._bounceEndTime || this._attackPhase === 'block') {
        this._bounceActive = false;
      } else {
        const cfg = window.phoneSwordSwingCfg;
        const snapSpeed  = cfg?.bounceSnapSpeed ?? 18;
        const bounceAngle = ((cfg?.bounceAngle ?? 90) * Math.PI) / 180;
        // Build recoil target: rotate current sword Q by bounceAngle around world Y
        if (!this._bounceTargetQ) this._bounceTargetQ = new THREE.Quaternion();
        if (!this._bounceInitDone) {
          // Recoil toward the sword hand's side (local +X) — the free hand goes the other way
          this.group.getWorldQuaternion(_rootQ).invert();
          const tipX = (a) => _tipV.set(0, 0, 1)
            .applyQuaternion(_tmpQ.setFromAxisAngle(_yAxis, a).multiply(this._swordQuaternion))
            .applyQuaternion(_rootQ).x;
          const angle = tipX(-bounceAngle) > tipX(bounceAngle) ? -bounceAngle : bounceAngle;
          this._bounceTargetQ.setFromAxisAngle(_yAxis, angle).multiply(this._swordQuaternion);
          this._bounceInitDone = true;
        }
        this._swordQuaternion.slerp(this._bounceTargetQ, 1 - Math.exp(-snapSpeed * dt));
        this._swordGroup.position.copy(_tmpV);
        this._swordGroup.quaternion.copy(this._swordQuaternion);
        return;
      }
    }

    const phase = this._attackPhase;
    if (this.wand) {
      // Wand: pointed ahead and a little up; it sweeps along the spell's line while casting
      _bladeDir.copy(WAND_POINT_DIR);
      if (this._cast) _bladeDir.addScaledVector(this._cast.line, this._castSwipeAmount() * 0.9).normalize();
      this.group.getWorldQuaternion(_rootQ);
      bladeQuat(_bladeDir, IDLE_FLAT_REF, _tmpQ).premultiply(_rootQ);
      this._swordQuaternion.slerp(_tmpQ, 1 - Math.exp(-(this._cast ? 20 : 8) * dt));
    } else if (phase === 'block' || phase === 'idle') {
      // ── Block: blade across the body (vertical / horizontal / diagonal).
      // ── Idle: blade held forward, tip tilted slightly up. Both with a gentle sway.
      const isBlock = phase === 'block';
      const dir  = isBlock ? this._blockPreset.dir : IDLE_BLADE_DIR;
      const flat = isBlock ? BLOCK_FLAT_REF : IDLE_FLAT_REF;
      _bladeDir.set(
        dir.x + Math.sin(this._attackPhaseT * 1.8 + this._blockSeed * 0.6) * 0.05,
        dir.y + Math.sin(this._attackPhaseT * 2.7 + this._blockSeed) * 0.05,
        dir.z
      ).normalize();
      this.group.getWorldQuaternion(_rootQ);
      bladeQuat(_bladeDir, flat, _tmpQ).premultiply(_rootQ);
      this._swordQuaternion.slerp(_tmpQ, 1 - Math.exp(-8 * dt));

    } else if (phase === 'swing_hold' || phase === 'swing_execute' || phase === 'swing_end_hold') {
      // ── Wind-up: blade out to the starting extreme. Swing: blade sweeps across the
      // front of the body to the opposite extreme. Follow-through: held at the end.
      const preset = this._swingPreset;
      const p = Math.min(this._attackPhaseT / Math.max(0.001, this._attackPhaseDur), 1);
      const u = phase === 'swing_hold' ? 0 : phase === 'swing_execute' ? easeSwing(p) : 1;
      swingBladeDir(preset, u, _bladeDir);
      if (phase === 'swing_hold') {
        // Blade tip circles along with the hand while winding up
        windupCircleOffset(preset, this._attackPhaseT, this._blockSeed, WINDUP_CIRCLE_BLADE, _swingDirWorld);
        _bladeDir.add(_swingDirWorld).normalize();
      }
      this.group.getWorldQuaternion(_rootQ);
      bladeQuat(_bladeDir, preset.flat, _tmpQ).premultiply(_rootQ);
      const rate = phase === 'swing_hold' ? 16 : 30;
      this._swordQuaternion.slerp(_tmpQ, 1 - Math.exp(-rate * dt));

    } else {
      // Rest / chase orientation: blade points forward from hand
      this._rightHandGroup.getWorldQuaternion(_tmpQ);
      const restQ = new THREE.Quaternion().setFromEuler(REST_SWORD_EULER);
      _tmpQ.multiply(restQ);
      this._swordQuaternion.slerp(_tmpQ, 1 - Math.exp(-4 * dt));
    }

    this._swordGroup.position.copy(_tmpV);
    this._swordGroup.quaternion.copy(this._swordQuaternion);
  }

  _checkSwordHitOnTarget(targetModel, targetControls, shieldActive) {
    const now = Date.now();
    if (now - this._lastHitTime < HIT_COOLDOWN_MS) return;

    // Compute sword tip in world space
    // (scaled with the sword: the final boss carries a bigger one)
    _swordTipWorld.copy(SWORD_TIP_LOCAL).multiplyScalar(this._swordGroup.scale.z)
      .applyQuaternion(this._swordGroup.quaternion).add(this._swordGroup.position);

    const targetCenter = _tmpV.copy(targetModel.position);
    targetCenter.y += 0.7; // roughly torso height

    const dist = _swordTipWorld.distanceTo(targetCenter);

    // Multiplayer bot swinging at someone other than the local player
    if (this.targetHitHandler) {
      // (targetHitRadius: a target of another size — Town's allies, townAllies.js)
      if (dist > (this.targetHitRadius ?? SWORD_TIP_HIT_RADIUS)) return;
      this.group.getWorldQuaternion(_rootQ);
      _swingDirWorld.subVectors(this._swingPreset.to, this._swingPreset.from).applyQuaternion(_rootQ);
      const result = this.targetHitHandler(targetModel, _swingDirWorld);
      // (blocked by someone other than the local player: no block flash on the player's screen)
      if (result === 'blocked') this.applySwordBounce({ flash: false });
      else if (result === 'hit') this._flashSword();
      if (result) this._lastHitTime = now;
      return;
    }

    // Protective bubble: the sword bounces off the bubble surface, no damage
    const bubbleRadius = window.getPlayerBubbleRadius?.() || 0;
    if (bubbleRadius > 0 && dist <= Math.max(bubbleRadius, SWORD_TIP_HIT_RADIUS)) {
      this.applySwordBounce();
      window.audioManager?.playSFX('SFX/Attacks/Sword Attacks Hits and Blocks/Sword Impact Hit 3.ogg', 0.45, { cooldownKey: 'psw-bubble-block', cooldownMs: 200 });
      this._lastHitTime = now;
      return;
    }

    if (dist > SWORD_TIP_HIT_RADIUS) return;

    // Player sword block: only while the player holds the block button, with their blade in
    // the way of this sword, and only if the swing crosses their blade (see swingCrossesBlade).
    const playerBladePoints = window.phoneSwordBladePoints;
    if (window.phoneSwordGyro?.blocking && !window.isPlayerStaggered?.() && playerBladePoints?.length >= 2) {
      // Forgiving reach: the enemy's tip or guard anywhere near the player's blade counts
      _swordGuardWorld.copy(this._swordGroup.position);
      const intercepted = playerBladePoints.some(pp =>
        _swordTipWorld.distanceTo(pp) < PLAYER_BLOCK_REACH ||
        _swordGuardWorld.distanceTo(pp) < PLAYER_BLOCK_REACH);
      if (intercepted) {
        // Swing direction = chord of the swing arc (wind-up side → follow-through side)
        this.group.getWorldQuaternion(_rootQ);
        _swingDirWorld.subVectors(this._swingPreset.to, this._swingPreset.from).applyQuaternion(_rootQ);
        _playerBladeWorld.subVectors(playerBladePoints[playerBladePoints.length - 1], playerBladePoints[0]);
        _toTarget.subVectors(targetModel.position, this.group.position).setY(0);
        if (swingCrossesBlade(_swingDirWorld, _playerBladeWorld, _toTarget, PLAYER_BLOCK_MIN_ANGLE_DEG)) {
          // Player's block holds — bounce this enemy sword, no damage
          this.applySwordBounce();
          window._pswShowBlockFlash?.('player');
          window.audioManager?.playSFX('SFX/Attacks/Sword Attacks Hits and Blocks/Sword Parry 2.ogg', 0.65, { cooldownKey: 'psw-parry', cooldownMs: 300 });
          this._lastHitTime = now;
          return;
        }
      }
    }

    // Shield check — delegate to existing game logic
    if (shieldActive && typeof window.tryBlockLocalPlayerHitWithShield === 'function') {
      const blocked = window.tryBlockLocalPlayerHitWithShield({
        attackerModel: this.group,
        damage: SWORD_DAMAGE
      });
      if (blocked) {
        this.applySwordBounce();
        window._pswShowBlockFlash?.('player');
        this._lastHitTime = now;
        return; // hit absorbed by shield
      }
    }

    // Apply knockback & damage to player
    const hitDir = new THREE.Vector3().subVectors(targetModel.position, this.group.position).normalize();
    hitDir.y = 0;

    // Visual knockback via callback set by the game loop
    if (typeof this._onHitPlayer === 'function') {
      this._onHitPlayer(hitDir);
    }

    // Reduce player health via window.localHealth
    if (typeof window.localHealth === 'number') {
      window.localHealth = Math.max(0, window.localHealth - this.swordDamage);
    }
    window.audioManager?.playSFX('SFX/Attacks/Sword Attacks Hits and Blocks/Sword Impact Hit 3.ogg', 0.6, { cooldownKey: 'psw-hit', cooldownMs: 200 });

    this._lastHitTime = now;

    // Flash the sword red briefly
    this._flashSword();
  }

  /** Additive blade glow used to telegraph swings (see SWING_GLOW_*). */
  _buildSwingGlow(swordGroup) {
    const len = SWORD_TIP_LOCAL.z + 0.04 - SWING_GLOW_BLADE_START;
    const makeLayer = (radius, name) => {
      const geo = new THREE.CylinderGeometry(radius * 0.45, radius, len, 12, 1, true);
      geo.rotateX(Math.PI / 2);
      geo.translate(0, 0, SWING_GLOW_BLADE_START + len / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: SWING_GLOW_WINDUP_COLOR.clone(), transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = name;
      mesh.userData.swingGlow = true;
      mesh.renderOrder = 2;
      mesh.frustumCulled = false;
      return mesh;
    };
    const glow = new THREE.Group();
    glow.name = 'enemySwingGlow';
    glow.add(makeLayer(0.035, 'enemySwingGlowCore'), makeLayer(0.09, 'enemySwingGlowHalo'));
    glow.visible = false;
    swordGroup.add(glow);
    this._swingGlow = glow;
    this._swingGlowLevel = 0;
    this._swingGlowTime = 0;
  }

  _updateSwingGlow(dt) {
    const glow = this._swingGlow;
    if (!glow) return;
    const phase = this._attackPhase;
    const active = this._aiState === 'attack' && !this._isRagdoll && !this.isDead;
    let target = 0;
    let color = SWING_GLOW_WINDUP_COLOR;
    let pulse = 1;
    this._swingGlowTime += dt;
    if (active && phase === 'swing_hold') {
      // Brightens and pulses faster as the wind-up nears its release
      const dur = this._attackPhaseDur;
      const p = Number.isFinite(dur) ? Math.min(1, this._attackPhaseT / Math.max(0.001, dur)) : 0.6;
      const freq = 6 + p * 14;
      pulse = 0.65 + 0.35 * Math.sin(this._swingGlowTime * freq);
      target = 0.55 + 0.45 * p;
    } else if (active && phase === 'swing_execute') {
      color = SWING_GLOW_SWING_COLOR;
      target = 1;
    } else if (active && phase === 'swing_end_hold') {
      color = SWING_GLOW_SWING_COLOR;
    }
    if (target > this._swingGlowLevel) this._swingGlowLevel = target;
    else this._swingGlowLevel = Math.max(target, this._swingGlowLevel - SWING_GLOW_FADE_RATE * dt);
    const level = this._swingGlowLevel * pulse;
    glow.visible = level > 0.01;
    if (!glow.visible) return;
    const [core, halo] = glow.children;
    core.material.color.copy(color).lerp(_whiteColor, 0.35);
    core.material.opacity = Math.min(1, level * 1.1);
    halo.material.color.copy(color);
    halo.material.opacity = level * 0.55;
    const s = 1 + 0.25 * level;
    halo.scale.set(s, s, 1);
  }

  _flashSword() {
    this._swordGroup.traverse(obj => {
      if (!obj.isMesh || obj.userData.swingGlow) return;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (!mat) return;
      const origColor = mat.color.getHex();
      mat.color.setHex(0xff2200);
      setTimeout(() => { if (mat) mat.color.setHex(origColor); }, 120);
    });
  }

  // ─── take damage (called externally when player's sword hits this enemy) ────

  applyDamage(amount) {
    if (this.isDead) return false;
    this.hearts = Math.max(0, this.hearts - 1);
    this._updateHealthBarCanvas();
    spawnBloodBurst(this.scene, this.getCenterWorldPos().add(_bloodOffset), { groundY: this.group.position.y });
    window.audioManager?.playEnemyOuch(`ouch-enemy-${this.group.uuid}`, this.group.position);
    if (this.hearts <= 0) {
      this._die();
      return true; // killing blow
    }
    // A hit that doesn't knock them down (a blast's knock-down / ragdoll clip wins)
    this._glbCharacter?.playReaction(glbCharacterConfig.smallHitClip);
    return false; // survived
  }

  // Direct knockback — bypasses the strength/profile system for easy tuning.
  applyDirectKnockback({ direction, horizSpeed = 6, upVelocity = 2, torqueMag = 80, ragdoll = false } = {}) {
    if (!direction || !this.rigidBody) return;
    if (this.isDead) {
      const cap = this._deathKnockbackCap;
      horizSpeed = Math.min(horizSpeed, cap.horizSpeed);
      upVelocity = Math.min(upVelocity, cap.upVelocity);
      torqueMag  = Math.min(torqueMag, cap.torqueMag);
    }
    const vel = this.rigidBody.linvel();
    this.rigidBody.setLinvel({ x: direction.x * horizSpeed, y: vel.y + upVelocity, z: direction.z * horizSpeed }, true);
    if (ragdoll) {
      if (this._ragdollTimeout) clearTimeout(this._ragdollTimeout);
      this._isRagdoll = true;
      try {
        this.rigidBody.setEnabledRotations(true, true, true, true);
        const torqueAxis = new THREE.Vector3(-direction.z, 0.1, direction.x).normalize();
        this.rigidBody.applyTorqueImpulse(
          { x: torqueAxis.x * torqueMag, y: torqueAxis.y * torqueMag, z: torqueAxis.z * torqueMag }, true
        );
      } catch (e) {
        console.warn('[EnemyPlayer] direct ragdoll error:', e);
      }
      this._ragdollTimeout = setTimeout(() => this._endRagdoll(), 2000);
    }
    this._clampDeathVelocity();
  }

  /**
   * Bomb blast: thrown back (ragdoll) while the flying-back death clip plays once; gets up
   * after BLAST_STUN_MS. Call after applyDamage() — if that killed us, the death plays instead.
   * @param {THREE.Vector3} direction – horizontal unit vector away from the blast
   * @param {number} [falloff]        – 0..1 force scale (1 = centre of the blast)
   */
  applyBlastKnockback({ direction, falloff = 1 } = {}) {
    if (!direction || !this.rigidBody) return;
    const k = THREE.MathUtils.clamp(falloff, 0, 1);
    if (this.isDead) this._deathKnockbackCap = BLAST_KNOCKBACK;
    this.applyDirectKnockback({
      direction,
      horizSpeed: BLAST_KNOCKBACK.horizSpeed * k,
      upVelocity: BLAST_KNOCKBACK.upVelocity * k,
      torqueMag: BLAST_KNOCKBACK.torqueMag,
      ragdoll: !this.isDead,
    });
    if (this.isDead) return;
    this._glbCharacter?.playDeath();
    if (this._ragdollTimeout) clearTimeout(this._ragdollTimeout);
    this._ragdollTimeout = setTimeout(() => this._endRagdoll(), BLAST_STUN_MS);
  }

  applyKnockback({ direction, strength = 2 } = {}) {
    if (!direction || !this.rigidBody) return;
    const { impulse } = getKnockbackImpulse(direction, strength);
    const { velocity } = getKnockbackMotion(direction, strength);

    // Small upward pop that grows with strength — strong enough to feel physical, not
    // enough to send the enemy straight into the sky.
    const upwardVelocity = Math.max(0, (strength - 2) * 0.3);
    this.rigidBody.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
    const vel = this.rigidBody.linvel();
    this.rigidBody.setLinvel({ x: velocity.x, y: vel.y + upwardVelocity, z: velocity.z }, true);

    if (strength >= RAGDOLL_STRENGTH_THRESHOLD) {
      this._startRagdoll(direction, strength);
    }
    this._clampDeathVelocity();
  }

  /** Once dead, keep the body's linear/angular velocity within the death knockback cap. */
  _clampDeathVelocity() {
    if (!this.isDead || !this.rigidBody) return;
    const cap = this._deathKnockbackCap;
    const v = this.rigidBody.linvel();
    const h = Math.hypot(v.x, v.z);
    const k = h > cap.horizSpeed ? cap.horizSpeed / h : 1;
    const y = Math.min(v.y, cap.upVelocity);
    if (k < 1 || y !== v.y) this.rigidBody.setLinvel({ x: v.x * k, y, z: v.z * k }, true);
    const w = this.rigidBody.angvel();
    const ws = Math.hypot(w.x, w.y, w.z);
    if (ws > cap.angSpeed) {
      const s = cap.angSpeed / ws;
      this.rigidBody.setAngvel({ x: w.x * s, y: w.y * s, z: w.z * s }, true);
    }
  }

  _startRagdoll(direction, strength) {
    if (this._ragdollTimeout) clearTimeout(this._ragdollTimeout);
    this._isRagdoll = true;
    try {
      this.rigidBody.setEnabledRotations(true, true, true, true);
      const torqueAxis = new THREE.Vector3(-direction.z, 0.1, direction.x).normalize();
      const torqueMag = this.isDead ? Math.min(strength * 10, this._deathKnockbackCap.torqueMag) : strength * 10;
      this.rigidBody.applyTorqueImpulse(
        { x: torqueAxis.x * torqueMag, y: torqueAxis.y * torqueMag, z: torqueAxis.z * torqueMag },
        true
      );
    } catch (e) {
      console.warn('[EnemyPlayer] ragdoll start error:', e);
    }
    const durationMs = 1800 + (strength - RAGDOLL_STRENGTH_THRESHOLD) * 150;
    this._ragdollTimeout = setTimeout(() => this._endRagdoll(), durationMs);
  }

  _endRagdoll() {
    if (!this.rigidBody || this.isDead) return;
    this._isRagdoll = false;
    // Back on our feet after a bomb blast's flying-back clip (no-op otherwise)
    this._glbCharacter?.revive();
    try {
      this.rigidBody.setEnabledRotations(false, true, false, true);
      this.rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    } catch (e) {
      console.warn('[EnemyPlayer] ragdoll end error:', e);
    }
    this.group.rotation.x = 0;
    this.group.rotation.z = 0;
  }

  _die() {
    this.isDead = true;
    if (this.nameTag && this._hpPlane) this._hpPlane.visible = false;
    if (this._ragdollTimeout) { clearTimeout(this._ragdollTimeout); this._ragdollTimeout = null; }
    this._swordGroup.visible = false;

    // Ragdoll stays on for the whole death (free rotation, synced in update()) while the
    // flying-back death clip plays once on top of it.
    this._isRagdoll = true;
    try {
      this.rigidBody?.setEnabledRotations(true, true, true, true);
    } catch (e) {
      console.warn('[EnemyPlayer] death ragdoll error:', e);
    }
    this._glbCharacter?.playDeath();

    // Keep rigid body alive so knockback applied after _die() still has something to push.
    // destroy() will remove it when the fade finishes.

    // Lie there DEATH_FADE_DELAY_MS, then fade out the group over 2 s and destroy.
    // Switch the fur off first: its shells/shader don't survive material.clone().
    this._glbCharacter?.setFurEnabled(false);
    // Clone materials first so the fade doesn't corrupt shared material state
    // (SkeletonUtils.clone shares materials by reference across all character instances).
    this.group.traverse(obj => {
      if (obj.isMesh && obj.material) {
        obj.material = obj.material.clone();
      }
    });
    const _startMs = Date.now() + DEATH_FADE_DELAY_MS;
    const _fadeDur = 2000;
    const _fadeGroup = this.group;
    const _fadeHp = this._hpPlane;
    const _tick = () => {
      if (this._destroyed) return; // (cleared meanwhile)
      const t = Math.max(0, Math.min(1, (Date.now() - _startMs) / _fadeDur));
      const opacity = 1 - t;
      _fadeGroup.traverse(obj => {
        if (obj.material) {
          obj.material.transparent = true;
          obj.material.opacity = opacity;
        }
      });
      if (_fadeHp) _fadeHp.material.opacity = opacity;
      if (t < 1) requestAnimationFrame(_tick);
      else this.destroy();
    };
    requestAnimationFrame(_tick);
  }

  /**
   * Call when the enemy should be fully removed from the scene.
   */
  destroy() {
    this._destroyed = true;
    this._glbCharacter?.dispose();
    this._glbCharacter = null;
    if (this._ragdollTimeout) { clearTimeout(this._ragdollTimeout); this._ragdollTimeout = null; }
    if (this._swordGroup.parent) this.scene.remove(this._swordGroup);
    this._swingGlow?.children.forEach(m => { m.geometry.dispose(); m.material.dispose(); });
    if (this.group.parent)       this.scene.remove(this.group);
    // Remove trail lines
    this._trailLines.forEach(l => {
      if (l.parent) l.parent.remove(l);
      l.geometry?.dispose?.();
      l.material?.dispose?.();
    });
    this._trailLines = [];
    if (this.rigidBody && this.rapierWorld?.getRigidBody?.(this.rigidBody.handle)) {
      this.rapierWorld.removeRigidBody(this.rigidBody);
      this.rigidBody = null;
    }
  }

  /**
   * World-space position of the sword tip — used by external hit checks.
   */
  getSwordTipWorldPos() {
    _swordTipWorld.copy(SWORD_TIP_LOCAL).multiplyScalar(this._swordGroup.scale.z)
      .applyQuaternion(this._swordGroup.quaternion)
      .add(this._swordGroup.position);
    return _swordTipWorld.clone();
  }

  /**
   * World-space AABB center of the enemy capsule — used for sword hit tests
   * against the enemy from the player's side.
   */
  getCenterWorldPos() {
    return this.group.position.clone().add(new THREE.Vector3(0, CAPSULE_HEIGHT / 2, 0));
  }
}
