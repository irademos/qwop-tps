import * as THREE from 'three';
import { createGLBCharacterInstance, glbCharacterConfig, characterHold, blockedStaggerHand, BLOCKED_STAGGER_S } from './glbCharacterModel.js';

export function createProceduralBody(THREE) {
  const root = new THREE.Group();
  root.name = 'ProceduralGangBeastsPlayerBody';

  // Simple upright capsule body — no legs, no head, no physics simulation
  const CAPSULE_RADIUS = 0.28;
  const CAPSULE_HEIGHT = 1.0; // total height including rounded ends
  const capsuleMat = new THREE.MeshStandardMaterial({ color: 0x2e86de, roughness: 0.75, metalness: 0.05 });
  const capsuleGeo = new THREE.CapsuleGeometry(CAPSULE_RADIUS, CAPSULE_HEIGHT - CAPSULE_RADIUS * 2, 8, 16);
  const capsuleMesh = new THREE.Mesh(capsuleGeo, capsuleMat);
  capsuleMesh.name = 'bodyCapsulemesh';
  capsuleMesh.castShadow = true;
  capsuleMesh.receiveShadow = true;
  // Center the capsule so its bottom is at y=0 and top at y=CAPSULE_HEIGHT
  capsuleMesh.position.y = CAPSULE_HEIGHT / 2;
  root.add(capsuleMesh);

  return { root, parts: {} };
}

const _fsHandTarget = new THREE.Vector3();
const _defaultHandPos = new THREE.Vector3();
const _gyroArmDir = new THREE.Vector3();
const _staggerHand = new THREE.Vector3();

// Gyro-held hand (game 'left' hand = the anatomical right arm): the hand follows the
// direction the phone points like the sword grip does, one-handed, beside the body — only while
// something held in it asks for it (userData.gyroHandAt, refreshed each frame: Town's hose);
// plain empty hands ('Hands') leave both arms to the clip
const GYRO_ARM_MAX_AGE_MS = 500; // gyro older than this → both arms back on the clip
const GYRO_ARM_X = -0.2;
const GYRO_ARM_SPREAD = 0.3;
const GYRO_ARM_Y = 0.6;
const GYRO_ARM_HEIGHT_GAIN = 0.35;
const GYRO_ARM_Z = 0.22;
const GYRO_ARM_DEPTH_GAIN = 0.18;

// Animate the GLB character body, then pose its arms so the hands reach the floating hands.
// The floating hand groups are invisible IK targets / weapon attach points; solveArm() moves
// them to where the GLB hand actually ended up.
function updateGLBCharacter(rig, dt, isMoving) {
  const character = rig.glbCharacter;
  if (!character) return;
  character.setMoving(isMoving);
  character.animate(dt);
  character.solveArm('right', rig.floatingHands.right);
  character.solveArm('left', rig.floatingHands.left);
  character.stepFluff(dt);
}

// Town lantern (userData.lanternHeld, bootstrapGameApp.js): the game 'right' hand (the
// anatomical left arm) carries it low at the side; whatever else is held is one-handed
const LANTERN_HAND = Object.freeze({ x: 0.3, y: 0.52, z: 0.18 });
// The bubble (userData.bubbleCast, bootstrapGameApp.js): the same hand held out in front,
// palm toward the bubble's edge, while it lasts — the sword / wand / bomb go one-handed too
export const BUBBLE_HAND = Object.freeze({ x: 0.38, y: 0.92, z: 0.6 });


export function updateProceduralPlayerRig(playerGroup, keysPressed, deltaSeconds, options = {}) {
  const rig = playerGroup?.userData?.qwopRig;
  if (!rig) return { forwardIntent: 0, balance: 0 };

  const dt = THREE.MathUtils.clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.05);

  // Move the floating hand targets to the held weapon's grip
  if (rig.floatingHands) {
    // FoamSword.update() (and shield/pistol)
    // sets foamSwordMode=true and writes foamSwordHandTarget with the desired grip position.
    // Per-character hold (e.g. the small village boy grips lower and closer in)
    const grip = characterHold(rig.characterUrl).grip;
    // Something held in the hand with the phone gyro live (the hose): it moves only the
    // anatomical right arm ('left'), the clip animates the other one
    const gyroQ = playerGroup.userData.gyroArmQuat;
    const now = performance.now();
    const gyroLive = !!gyroQ && now - (playerGroup.userData.gyroArmTime || 0) < GYRO_ARM_MAX_AGE_MS
      && now - (playerGroup.userData.gyroHandAt || 0) < GYRO_ARM_MAX_AGE_MS;
    const armed = !!playerGroup.userData.foamSwordMode;
    const bubbleCast = !!playerGroup.userData.bubbleCast && !options.climbing;
    // The game 'right' hand (the anatomical left) busy: the lantern / the bubble's hand
    const lantern = !!playerGroup.userData.lanternHeld || bubbleCast;
    // A held two-hand pose (userData.handPose = { left, right }, group-local points — Story's
    // flute): both arms on the IK, the hands there (nothing in hand)
    const handPose = !armed && !options.climbing ? playerGroup.userData.handPose : null;
    rig.glbCharacter?.setArmIKHands(armed || handPose
      ? { left: true, right: true }
      : { left: gyroLive, right: lantern });
    if (lantern) {
      const at = bubbleCast ? BUBBLE_HAND : LANTERN_HAND;
      _fsHandTarget.set(at.x, at.y, at.z).multiplyScalar(grip);
      rig.floatingHands.right.position.lerp(_fsHandTarget, 1 - Math.exp(-18 * dt));
    }
    if (armed) {
      playerGroup.userData.foamSwordMode = false; // consume the flag
      const fst = playerGroup.userData.foamSwordHandTarget;
      if (fst) {
        for (const side of lantern ? ['left'] : ['left', 'right']) {
          // Right tracking slot (support hand) sits slightly lower on the handle; a weapon held
          // two hands apart (Town's canoe oar) gives the other hand its own spot this frame —
          // foamSwordSupport (consumed like foamSwordMode)
          const support = side === 'right' ? playerGroup.userData.foamSwordSupport : null;
          const yOff = side === 'right' && !playerGroup.userData.foamSwordSupport ? -0.08 : 0;
          if (support) _fsHandTarget.set(support.x, support.y, support.z).multiplyScalar(grip);
          else _fsHandTarget.set(fst.x, fst.y + yOff, fst.z).multiplyScalar(grip);
          rig.floatingHands[side].position.lerp(_fsHandTarget, 1 - Math.exp(-18 * dt));
        }
      }
      playerGroup.userData.foamSwordSupport = null;
    } else if (handPose) {
      for (const side of ['left', 'right']) {
        if (handPose[side]) rig.floatingHands[side].position.lerp(handPose[side], 1 - Math.exp(-14 * dt));
      }
    } else if (gyroLive) {
      _gyroArmDir.set(0, 0, 1).applyQuaternion(gyroQ);
      _fsHandTarget.set(
        GYRO_ARM_X + _gyroArmDir.x * GYRO_ARM_SPREAD,
        GYRO_ARM_Y + _gyroArmDir.y * GYRO_ARM_HEIGHT_GAIN,
        Math.max(0.08, GYRO_ARM_Z + _gyroArmDir.z * GYRO_ARM_DEPTH_GAIN),
      ).multiplyScalar(grip);
      rig.floatingHands.left.position.lerp(_fsHandTarget, 1 - Math.exp(-18 * dt));
    } else {
      for (const side of lantern ? ['left'] : ['left', 'right']) {
        const floatingHand = rig.floatingHands[side];
        let targetPos = _defaultHandPos.set(side === 'left' ? -0.5 : 0.5, 0.82, 0.25);
        const depthOverride = playerGroup.userData.handDepthOverride?.[side];
        if (depthOverride !== undefined) {
          targetPos = targetPos.clone();
          targetPos.z = typeof depthOverride === 'function' ? depthOverride(0.5) : depthOverride;
        }
        floatingHand.position.lerp(targetPos, 1 - Math.exp(-18 * dt));
      }
    }
  }

  // Blocked stagger (startBlockedStagger): the free hand lets go and flails out
  if (rig.floatingHands && !options.climbing) applyStaggerHand(playerGroup, rig, dt);

  // Wall climbing (PlayerControls._updateClimb): the Climb clip loops over the
  // whole body while it lasts — the arms included (whatever's in hand stays on the palms —
  // GLBCharacter.solveArm); back to walk / idle when it ends (only the climb's own pose —
  // a ride's sitting / crouching is left alone)
  const glb = rig.glbCharacter;
  if (glb) {
    const climbClip = glbCharacterConfig.climbClip;
    if (options.climbing && !glb.isDead && (!glb._action || glb._action.pose === climbClip)) glb.playPose(climbClip, { fade: 0.15 });
    else if (!options.climbing && glb._action?.pose === climbClip) glb.endPose();
    // (the clip only plays while actually climbing — held still on the wall it eases to a stop)
    if (options.climbing && glb._action?.pose === climbClip) glb.easePoseSpeed(options.climbMoving ? 1 : 0, dt);
    // Swimming (PlayerControls.isSwimming — SWIM_CONFIG): the Swimming clip moving, Treading
    // Water still, looped over the whole body like the climb (what's in hand stays on the
    // palms); only these two poses are taken over / ended here
    const swimClip = glbCharacterConfig.swimClip;
    const treadClip = glbCharacterConfig.treadClip;
    const swimPose = glb._action?.pose === swimClip || glb._action?.pose === treadClip;
    // ('treadAim': treading under water with the bow drawn — Town's dive — the arms on the IK;
    // 'swimAim': swimming, the arms on the IK — dragged along on a string / holding a fish)
    const wantSwim = options.swimming === 'swim' || options.swimming === 'swimAim' ? swimClip
      : options.swimming === 'tread' || options.swimming === 'treadAim' ? treadClip : null;
    const swimIK = options.swimming === 'treadAim' || options.swimming === 'swimAim';
    if (wantSwim && !glb.isDead && (!glb._action || swimPose)) glb.playPose(wantSwim, { fade: 0.35, armIK: swimIK });
    else if (!wantSwim && swimPose) glb.endPose();
  }

  updateGLBCharacter(rig, dt, !!options.isMoving);

  return { forwardIntent: 0, balance: 0, forwardWeight: 0 };
}

/**
 * Per-frame update for remote players' models (no local input): walk/idle is picked
 * from how fast the model moved since the last frame; hands stay at their defaults.
 */
export function updateRemotePlayerRig(playerGroup, deltaSeconds) {
  const rig = playerGroup?.userData?.qwopRig;
  if (!rig) return;
  const dt = THREE.MathUtils.clamp(Number.isFinite(deltaSeconds) ? deltaSeconds : 0, 0, 0.05);
  const pos = playerGroup.position;
  if (!rig.lastRemotePos) rig.lastRemotePos = pos.clone();
  const speed = dt > 0 ? Math.hypot(pos.x - rig.lastRemotePos.x, pos.z - rig.lastRemotePos.z) / dt : 0;
  const climbSpeed = dt > 0 ? Math.hypot(pos.x - rig.lastRemotePos.x, pos.y - rig.lastRemotePos.y, pos.z - rig.lastRemotePos.z) / dt : 0;
  rig.lastRemotePos.copy(pos);
  // (a shared Town's climbing player: the clip runs while they move, held while they hang still)
  const glb = rig.glbCharacter;
  if (glb?._action?.pose === glbCharacterConfig.climbClip) glb.easePoseSpeed(climbSpeed > 0.15 ? 1 : 0, dt);
  // Duel opponent: both hands grip the sword where the other player's game says it is.
  // Empty-handed (Town: `remoteArmed` false — no sword in their hand) the clip moves the arms.
  const armed = playerGroup.userData.remoteArmed !== false;
  rig.glbCharacter?.setArmIKHands(armed ? { left: true, right: true } : { left: false, right: false });
  const handTarget = armed ? playerGroup.userData.remoteHandTarget : null;
  if (handTarget && rig.floatingHands) {
    for (const side of ['left', 'right']) {
      const yOff = side === 'right' ? -0.08 : 0;
      _fsHandTarget.set(handTarget.x, handTarget.y + yOff, handTarget.z).multiplyScalar(characterHold(rig.characterUrl).grip);
      rig.floatingHands[side].position.lerp(_fsHandTarget, 1 - Math.exp(-18 * dt));
    }
  }
  if (armed && rig.floatingHands) applyStaggerHand(playerGroup, rig, dt);
  updateGLBCharacter(rig, dt, speed > 0.4);
}

// ── A shared Town: the body clip other players see ──────────────────────────
// What goes over the wire is the clip's glbCharacterConfig key (by its index here), never a
// URL: a peer can only make us play one of these
const NET_CLIP_KEYS = ['throwClip', 'rollClip', 'sitClip', 'crouchClip', 'climbClip', 'swimClip', 'treadClip', 'smallHitClip', 'blockedClip'];
const NET_CLIP_KINDS = ['a', 'r', 'p', 'd'];

/**
 * The local player's body clip for the others ([kind, clip index, n, ik] — GLBCharacter.netClip:
 * kind 'a' action, 'r' reaction, 'p' pose, 'd' down / dead; n: new for each start), or 0 while
 * the body walks / idles (or plays a clip that isn't sent).
 */
export function localClipState(playerGroup) {
  const net = playerGroup?.userData?.qwopRig?.glbCharacter?.netClip;
  if (!net) return 0;
  const i = net.k === 'd' ? -1 : NET_CLIP_KEYS.findIndex((k) => glbCharacterConfig[k] === net.url);
  if (net.k !== 'd' && i < 0) return 0;
  return [net.k, i, net.n, net.ik ? 1 : 0];
}

/**
 * Another player's body clip (their localClipState, `a` in Town's `pl`) on their model: a clip
 * starts once per `n` (checked every frame — a model swapped for another character picks it up
 * again); 0 ends a pose / gets them up from one it started. One-shots end on their own.
 */
export function applyRemoteClip(playerGroup, a) {
  const g = playerGroup?.userData?.qwopRig?.glbCharacter;
  if (!g) return;
  const valid = Array.isArray(a) && NET_CLIP_KINDS.includes(a[0]) && Number.isFinite(a[2])
    && (a[0] === 'd' || NET_CLIP_KEYS[a[1]]);
  if (!valid) {
    if (g._netApplied == null) return;
    g._netApplied = null;
    if (g.isDead) g.revive();
    else g.endPose();
    return;
  }
  if (g._netApplied === a[2]) return;
  g._netApplied = a[2];
  const [k, i, , ik] = a;
  if (k === 'd') { g.playDeath(); return; }
  const url = glbCharacterConfig[NET_CLIP_KEYS[i]];
  // (a hit / blocked stagger this game already started on them — our blow, their block — plays on)
  if (k === 'r') { if (!g.reactionActive) g.playReaction(url); return; }
  if (g.isDead) g.revive();
  if (k === 'p') g.playPose(url, { armIK: !!ik });
  else g.playAction(url, ik ? { keepIK: { right: true } } : undefined);
}

// ── Reactions ───────────────────────────────────────────────────────────────

/**
 * A swing of this player's was blocked (local player, or another player whose swing our
 * block stopped): blockedClip plays over the body and the free hand — the game 'right' one,
 * the sword is in the 'left' — lets go and is flung out to +X, waggling, for
 * BLOCKED_STAGGER_S (applyStaggerHand). The sword's recoil is the caller's.
 */
export function startBlockedStagger(playerGroup) {
  const ud = playerGroup?.userData;
  if (!ud) return;
  const now = performance.now();
  ud.blockedStagger = { start: now, until: now + BLOCKED_STAGGER_S * 1000 };
  ud.qwopRig?.glbCharacter?.playReaction(glbCharacterConfig.blockedClip);
}

/** True during this player's blocked stagger (they can't block meanwhile). */
export function isBlockedStaggered(playerGroup) {
  return performance.now() < (playerGroup?.userData?.blockedStagger?.until ?? 0);
}

/** A hit that doesn't knock this player down: smallHitClip plays over the body. */
export function playHitReaction(playerGroup) {
  playerGroup?.userData?.qwopRig?.glbCharacter?.playReaction(glbCharacterConfig.smallHitClip);
}

// The free hand ('right'; not while it carries Town's lantern) during a blocked stagger
function applyStaggerHand(playerGroup, rig, dt) {
  const ud = playerGroup.userData;
  const st = ud.blockedStagger;
  if (!st || ud.lanternHeld || ud.bubbleCast) return;
  const w = blockedStaggerHand((performance.now() - st.start) / 1000, 1, _staggerHand);
  if (w <= 0) {
    if (performance.now() >= st.until) ud.blockedStagger = null;
    return;
  }
  _staggerHand.multiplyScalar(characterHold(rig.characterUrl).grip);
  const hand = rig.floatingHands.right;
  // (the hand's own path out — smoothed — blended over the grip target it was just given)
  st.pos ??= hand.position.clone();
  st.pos.lerp(_staggerHand, 1 - Math.exp(-30 * dt));
  hand.position.lerp(st.pos, w);
}

// Another player's dodge roll (their duel / battle `state` says `ro` while it lasts): the
// roll clip plays once when it starts; their own yaw already faces the roll
export function setRemoteRolling(playerGroup, rolling) {
  const ud = playerGroup?.userData;
  if (!ud) return;
  rolling = !!rolling;
  if (rolling && !ud.remoteRolling) ud.qwopRig?.glbCharacter?.playAction(glbCharacterConfig.rollClip);
  ud.remoteRolling = rolling;
}

// Swap the GLB character a player group wears (Multiplayer team / free-for-all picks).
// The newest request wins if several loads are in flight.
export function setPlayerCharacterUrl(playerGroup, url) {
  const rig = playerGroup?.userData?.qwopRig;
  if (!rig || !url || rig.characterUrl === url) return;
  rig.characterUrl = url;
  const token = (rig.characterLoadToken || 0) + 1;
  rig.characterLoadToken = token;
  createGLBCharacterInstance({ targetHeight: 1.0, url }).then(({ container, character }) => {
    if (rig.characterLoadToken !== token) { character.dispose(); return; }
    const old = rig.glbCharacter;
    const oldContainer = rig.characterContainer;
    if (oldContainer?.parent) oldContainer.parent.remove(oldContainer);
    old?.dispose();
    rig.bodyRoot.add(container);
    rig.characterContainer = container;
    rig.glbCharacter = character;
    if (old?.isDead) character.playDeath();
  }).catch(e => console.warn('[PlayerModel] GLB character swap failed:', e));
}

export function createPlayerModel(
  THREE,
  username,
  onLoad,
  { characterUrl = glbCharacterConfig.villageBoyUrl } = {}
) {
  const playerGroup = new THREE.Group();
  playerGroup.name = 'ProceduralGangBeastsPlayer';

  const { root: bodyRoot, parts } = createProceduralBody(THREE);
  playerGroup.add(bodyRoot);

  // Floating hands: invisible targets the GLB character's arms reach for (see
  // glbCharacterModel.js) and the attach points held weapons follow. They are direct
  // children of playerGroup so weapons stay placed in first-person when bodyRoot is hidden.
  // `proceduralHand` marks them for Weapon._getHandBone() so the GLB's own
  // mixamorig hand bones are never picked as weapon attach points.
  const leftFloatingHand = new THREE.Group();
  leftFloatingHand.name = 'leftFloatingHand';
  leftFloatingHand.userData.proceduralHand = 'left';
  leftFloatingHand.position.set(-0.5, 0.82, 0.25);
  playerGroup.add(leftFloatingHand);

  const rightFloatingHand = new THREE.Group();
  rightFloatingHand.name = 'rightFloatingHand';
  rightFloatingHand.userData.proceduralHand = 'right';
  rightFloatingHand.position.set(0.5, 0.82, 0.25);
  playerGroup.add(rightFloatingHand);

  playerGroup.userData.qwopRig = {
    parts,
    bodyRoot,
    floatingHands: { left: leftFloatingHand, right: rightFloatingHand },
    forwardIntent: 0,
    balance: 0,
    description: 'GLB character with IK arms reaching for floating hand targets',
    glbCharacter: null,
    characterContainer: null,
    characterUrl,
    characterLoadToken: 0,
  };
  playerGroup.userData.currentAction = 'idle';
  playerGroup.userData.actions = {};
  playerGroup.userData.mixer = null;

  // Hide the capsule and load the GLB character in its place
  const capsuleMesh = bodyRoot.getObjectByName('bodyCapsulemesh');
  if (capsuleMesh) capsuleMesh.visible = false;

  createGLBCharacterInstance({ targetHeight: 1.0, url: characterUrl }).then(({ container, character }) => {
    const rig = playerGroup.userData.qwopRig;
    // Superseded by setPlayerCharacterUrl() while loading
    if (rig.characterLoadToken !== 0) { character.dispose(); return; }
    bodyRoot.add(container);
    rig.characterContainer = container;
    rig.glbCharacter = character;
  }).catch(e => console.warn('[PlayerModel] GLB character load failed:', e));

  if (onLoad) {
    queueMicrotask(() => onLoad({ mixer: null, actions: {} }));
  }

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  context.fillStyle = 'rgba(0, 0, 0, 0)';
  context.fillRect(0, 0, canvas.width, canvas.height);

  const texture = new THREE.CanvasTexture(canvas);
  const chatMaterial = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const chatPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.25), chatMaterial);
  chatPlane.position.y = 1.61;
  chatPlane.rotation.x = Math.PI / 12;
  chatPlane.visible = false;
  chatPlane.name = 'chatBillboard';
  playerGroup.add(chatPlane);

  const label = document.createElement('div');
  label.className = 'name-label';
  label.innerText = username;
  label.style.position = 'absolute';
  label.style.color = 'white';
  label.style.fontSize = '14px';
  label.style.pointerEvents = 'none';
  label.style.textShadow = '0 0 4px black';

  return { model: playerGroup, nameLabel: label };
}
