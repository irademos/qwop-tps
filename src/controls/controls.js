import { appContext } from '../core/appContext.js';
import * as THREE from "three";
import RAPIER from '../physics/rapier.js';
import { WALK_UNDER_CLEARANCE, getTerrainHeight, getTerrainLayersAt, isMapWallBetween } from '../environment/terrainHeight.js';
import { pushOutOfObstacles, slideStep } from '../environment/obstacles.js';

// The player's radius against tree trunks (src/environment/obstacles.js)
const TRUNK_PLAYER_RADIUS = 0.3;
import { getSpawnPosition } from '../map/spawnUtils.js';
import { CHARACTER_MOVEMENT } from "../characters/CharacterBase.js";
import { getKnockbackImpulse, getKnockbackMotion } from "../combat/knockback.js";
import { updateProceduralPlayerRig } from '../models/playerModel.js';
import { characterCameraHeight, glbCharacterConfig } from '../models/glbCharacterModel.js';
import { loadNippleJs } from '../core/externalDeps.js';
import { raycastMapSegment } from '../environment/mapCollision.js';
import { arrowShotOptions, ARROW_SPEED_MIN, ARROW_SPEED_MAX } from '../items/projectiles.js';

// (scratch: a ride's tip / lean about its pivot — processMovement)
const _ridePivot = new THREE.Vector3();
const PLAYER_RADIUS = 0.3;
const PLAYER_HALF_HEIGHT = 0.6;
// Normal camera: DEFAULT_CAMERA_DISTANCE behind (and DEFAULT_CAMERA_RAISE above) a point
// DEFAULT_CAMERA_LOOK_HEIGHT above the player's feet, looking at it.
const DEFAULT_CAMERA_DISTANCE = 1.0;
// The phone controller's camera joystick (Town / Story — phone-sword.html): turn rates at full tilt
const REMOTE_LOOK_YAW_RATE = 2.6;    // rad/s
const REMOTE_LOOK_PITCH_RATE = 1.4;  // rad/s
// A lone Joy-Con (one stick: no camera stick — gameController.js): walking forward with the
// stick pushed to a side swings the camera (and the body) round that way, at up to this rate;
// straight sideways still strafes. The pitch eases back level as you walk.
const AUTO_FOLLOW_YAW_RATE = 1.7;   // rad/s
const AUTO_FOLLOW_PITCH_RATE = 0.8; // 1/s
// …and a stick click turns the camera behind the body (swimming / a ride face their own way)
// or, already behind it, right round — eased over this long
const CAM_SNAP_S = 0.25;
const DEFAULT_CAMERA_RAISE = 0.0;
const DEFAULT_CAMERA_LOOK_HEIGHT = 1.5;
// Camera settings (Settings → Display → Camera, saved per device in CAMERA_CONFIG_KEY):
// first person = eyes eyeHeight above the feet, eyeForward metres ahead of the body centre;
// hideBody hides the player's body there, else it's drawn at firstPersonOpacity. The normal
// (third person) view draws it at thirdPersonOpacity. fov = base field of view in either view
// (portrait phones add MOBILE_PORTRAIT_CAMERA_FOV_BONUS).
export const CAMERA_CONFIG_DEFAULTS = Object.freeze({
  firstPerson: false,
  eyeHeight: 1.1,
  eyeForward: 0,
  hideBody: true,
  firstPersonOpacity: 1,
  thirdPersonOpacity: 1,
  fov: 100
});
const CAMERA_CONFIG_KEY = 'sq:firstPersonCam';
const MAX_WALKABLE_SLOPE_DEGREES = 42;
// Ledges: ground dropping more than this below the feet (m) → fall instead of snapping down
const LEDGE_FALL_MIN_DROP = 0.6;
// Moved further than this (m) since the last frame → a teleport, snap to the ground
const LEDGE_FALL_MAX_STEP = 1.5;
// Ground height changes smaller than this are eased in at GROUND_EASE_RATE (1/s) instead of
// snapped to (no jolt stepping up a curb / a bumpy hill); bigger ones (teleports) snap
const GROUND_EASE_MAX_STEP = 0.6;
const GROUND_EASE_RATE = 18;
// Walking under things: a surface higher than the feet can step (CLIMB_CONFIG.minRise) is
// overhead — a bridge deck, a roof overhang — not a wall, where there's ground under it, the
// body fits (WALK_UNDER_CLEARANCE m between the two) and nothing stands in the way at
// WALL_PROBE_HEIGHT above the feet (a sideways map raycast — the wall under a roof is hit)
const WALL_PROBE_HEIGHT = 1.0;
// Third-person camera under something: kept this far below its underside (m), and at
// least CAMERA_UNDER_MIN_HEIGHT above the feet
const CAMERA_UNDER_GAP = 0.25;
const CAMERA_UNDER_MIN_HEIGHT = 0.8;
// Wall climbing: walking head on (forward — the way the player faces — within headOnDot) into a
// wall (ground that rises more than minRise within probeDist ahead, and to either side of
// that, sideProbeAngle off: the wall faces the player) starts a climb instead of popping onto
// it; the Showdown auto-walk climbs whatever it walks into. Walking into a wall any other way
// (backwards, sideways, along it) doesn't climb: the player stops at it / slides along it.
// While climbing every stick direction does something: forward or sideways (within
// upMaxAngleDeg of the wall) climbs at speed m/s until level with the top (then they step onto
// it), pulling back jumps off (onClimbJumpOff hook, bootstrapGameApp.js).
// Swimming: water deeper than enterDepth over the map's real ground (the `swimLevel` hook gives
// the surface, `swimDepth` the water's depth there, under the sea's wading floor too —
// bootstrapGameApp.js) with the feet in it floats the player at the surface instead of wading
// on the bottom: the swim clip moving, treading water still (updateProceduralPlayerRig), slower,
// the body turned toward where they swim. No jumping / rolling meanwhile; walking into a shore
// wall still climbs out. Heights scale with the character's (heightScaleByUrl).
export const SWIM_CONFIG = {
  enterDepth: 0.7,   // m of water over the ground to start swimming
  exitDepth: 0.6,    // m: back to wading below this (hysteresis)
  inWater: 0.3,      // m the surface must be over what's under the feet (not on a deck / bridge)
  swimSink: 0.5,     // m the feet's y sits under the surface swimming (the clip lies flat)
  treadSink: 0.7,    // m treading water (upright, head out)
  easeRate: 5,       // 1/s the height eases to the swim height
  speedScale: 0.6,   // × walking speed
  turnRate: 7,       // 1/s the body turns toward the swim direction
};

export const CLIMB_CONFIG = {
  probeDist: 0.4,       // m ahead of the player where the wall height is sampled
  minRise: 0.9,         // m higher than the feet at probeDist → a wall to climb
  headOnDot: 0.8,       // walking direction · facing direction needed to start a climb (~37°)
  sideProbeAngle: 0.5,  // rad — the wall must be there this far to either side too (head on to it)
  speed: 1.6,           // m/s climbing speed at full input
  inputThreshold: 0.15, // stick share that counts while climbing
  upMaxAngleDeg: 100,   // input within this of the wall direction climbs; the rest jumps off
  wallLead: 0.15,       // m ahead of a step where a wall stops walking (not climbing)
  topStep: 0.15,        // extra m past the probe point the player steps onto at the top
  jumpOffSpeed: 3,      // m/s backward drift while falling after jumping off…
  jumpOffDriftS: 1.2,   // …for at most this long (stopped by a wall, ended by landing)
  maxAnchorDrift: 0.3   // m — moved off the wall by something else (knockback, teleport) → stop climbing
};
// Weapon button id for "put everything away" (Town: nothing in hand)
const HANDS_ID = 'hands';
// The gesture buttons (initializeActionButtons): how far a held finger slides to count as a
// slide, how long a held weapon button waits before its wheel shows, and which way each
// weapon sits on the wheel (the oar takes the sword's place in the canoe)
const SLIDE_PX = 30;
const WHEEL_SHOW_MS = 160;
// (the d-pad round a held button: its chips just off the button's edge, grown by .ps-held)
const PAD_HELD_SCALE = 1.4;
const PAD_GAP_PX = 6;
const WHEEL_DIRS = { foamSword: 'left', canoe_oar: 'left', magic_wand: 'up', fishing_rod: 'right', [HANDS_ID]: 'down' };
const WHEEL_LABELS = { foamSword: 'Sword', canoe_oar: 'Oar', magic_wand: 'Wand', fishing_rod: 'Rod', [HANDS_ID]: 'Hands' };
// The bow drawn (bowAiming, set by bootstrapGameApp.js `_bowDraw`): the third-person camera
// eases in over the right shoulder (bowZoom 0 → 1), the crosshair at the middle of the screen
// is where arrows go (getBowAimPoint)
const BOW_CAM_DISTANCE = 0.8;       // m behind (the normal view: DEFAULT_CAMERA_DISTANCE)
const BOW_CAM_SIDE = 0.3;           // m to the right (× the character's camera height)
const BOW_CAM_LOOK_HEIGHT = 1.18;   // over the shoulder (the normal view: DEFAULT_CAMERA_LOOK_HEIGHT)
const BOW_CAM_FOV_DELTA = 10;       // degrees narrower, fully drawn in
const BOW_CAM_ZOOM_IN_S = 0.85;     // eased in over about the draw…
const BOW_CAM_ZOOM_OUT_S = 0.3;     // …and back out quicker
const BOW_AIM_MAX_DIST = 120;       // m: the crosshair ray's reach (past it: a point that far)
const BOW_AIM_BEHIND = 0.2;         // m: the ray starts this far short of the player's depth

// Dodge roll (startRoll — a swipe on the touch screen or the phone controller): ROLL.distance m
// along the swipe over ROLL.duration s (fastest mid-roll), body turned to face the roll
export const ROLL_CONFIG = {
  distance: 4,
  duration: 1.1,
  swipeMinPx: 50,       // touch screen: a flick at least this long…
  swipeMaxMs: 350       // …and this quick is a swipe (it doesn't turn the camera)
};
const WEAPON_CAMERA_FOV_DELTA = 8;
const CAMERA_FOV_LERP_SPEED = 6;
const GYRO_LERP_SPEED = 12; // rad/s convergence for gyroscope smoothing
const WEAPON_AIM_CAMERA_FOLLOW = 0.4; // third person: share of the phone aim pitch the camera orbit follows
const MOBILE_PORTRAIT_CAMERA_FOV_BONUS = 20;
const GANG_BEASTS_ATTACK_DURATION_MS = 420;
const GANG_BEASTS_PARALYSIS_MS = 1000;

export class PlayerControls {
  constructor({
    scene,
    camera,
    playerModel,
    renderer,
    multiplayer,
    spawnProjectile,
    projectiles,
    audioManager,
    onAmmoChange
  }) {
    this.yaw = 0;
    this.pitch = 0;
    // The phone's camera joystick ({ x right, y up }, −1…1 — bootstrapGameApp.js _applyRemoteLook)
    this.remoteLook = { x: 0, y: 0 };
    // A lone Joy-Con: the camera follows the walk (AUTO_FOLLOW_*) — gameController.js sets it
    this.autoFollowCam = false;
    // snapCamera(): { from, to, t } eased over CAM_SNAP_S
    this._camSnap = null;
    this.renderer = renderer;
    this.domElement = this.renderer.domElement;
    this.scene = scene;
    this.playerModel = playerModel;
    this.camera = camera;
    this.multiplayer = multiplayer;
    this.lastPosition = new THREE.Vector3();
    this.wasMoving = false;
    this.isMoving = false;
    this.spawnProjectile = spawnProjectile;
    this.projectiles = projectiles;
    this.audioManager = audioManager;
    this.isKnocked = false;
    this.knockbackRestYaw = 0;
    this.knockbackEndTime = 0;
    this.knockbackVelocity = new THREE.Vector3();
    this.isInvincible = false;
    this.invincibleUntil = 0;

    // Player state
    this.canJump = true;
    this.keysPressed = new Set();
    this.isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    this.currentSpecialAction = null;

    // Mobile control variables
    this.joystick = null;
    this.joystickAngle = 0;
    this.joystickForce = 0;
    // WASD / joystick speed multiplier (the Showdown village walks slower)
    this.moveSpeedScale = 1;
    // (controls) => void, after each move: may pull playerX / playerZ back inside an area
    this.positionConstraint = null;
    // Inside a walk-in house (src/environment/walkInHouses.js): its walls stop the player, never
    // climbed (they'd go up through the roof)
    this.noClimb = false;
    // (a hook run each step once the player's moved, before the height and the body follow:
    // the walk-in houses' walls — bootstrapGameApp.js)
    this.wallsHook = null;
    // Standing still wherever the game puts the player (Town's canoe): no walking, climbing or
    // rolling — the joystick / WASD are the game's to read
    this.holdStill = false;
    // Riding Town's broom (with holdStill): { y, yaw } — the game moves playerX / playerZ, and
    // the player's height and the body's facing are these (the camera's yaw stays this.yaw)
    this.ride = null;
    // (a ride may also carry `pitch` (rad, nose up +) — the body tipped forward / back about a
    // point `pivot` m over its feet — and `camPitch`: the camera's pitch eased toward it —
    // Town's underwater dive, src/town/townDive.js)
    // The swim clip the game wants while it moves the player itself ('swim' | 'tread' | null —
    // the dive under water)
    this.diveAnim = null;
    // The stick this frame, camera-relative (−1…1): { fwd (up / W), right (D) } — read by a ride
    // that steers by it (the dive without a gyro)
    this.stickInput = { fwd: 0, right: 0 };
    // (x, z) → the water's surface Y there, or null (no water) — swimming (SWIM_CONFIG)
    this.swimLevel = null;
    // (x, z) → m of water over the map's real ground there (Infinity off the map)
    this.swimDepth = null;
    // Out of breath (bootstrapGameApp.js): no moving (treading water) and sunk this many m more
    this.swimLocked = false;
    this.swimSinkExtra = 0;
    this.isSwimming = false;
    this.swimMoving = false;
    // × swimming speed on top of SWIM_CONFIG.speedScale (Town's golden elixir — bootstrapGameApp.js)
    this.swimSpeedBoost = 1;
    this._swimYaw = null;
    // Climbing something that moves (the giant on Tree Island — src/characters/giant.js): a hook
    // (ctrl, movement, dt) → null (not climbing) or { x, y, z, yaw, moving } — where the player
    // is on it this frame; it owns the movement then (no walking, ground snap or wall climbing)
    this.surfaceClimb = null;
    this._surface = null;
    // () => bool: whether a quick swipe on this screen rolls (false: it stays a camera drag —
    // this device is the gyro sword, so swipes are sword moves; the QR phone page still rolls)
    this.swipeRollAllowed = () => true;
    this.touchStartX = 0;
    this.touchStartY = 0;
    this.touchSensitivity = 0.006;
    this.deltaSeconds = 0;

    // Gyroscope state
    this.gyroActive = false;
    this.gyroLastAlpha = null;
    this.gyroLastBeta = null;
    this.gyroLastGamma = null;
    this.gyroCalibQ = null;
    this.gyroCalibYaw = 0;
    this.gyroCalibPitch = 0;
    this._gyroDeviceQ = new THREE.Quaternion();
    this._gyroRelQ = new THREE.Quaternion();
    this._gyroTempQ = new THREE.Quaternion();
    this._gyroQ1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
    this._gyroQ0 = new THREE.Quaternion();
    this._gyroZee = new THREE.Vector3(0, 0, 1);
    this._gyroEuler = new THREE.Euler();
    this._gyroForwardRef = new THREE.Vector3();
    this._gyroForwardCur = new THREE.Vector3();
    this._gyroOrientHandler = null;
    // Gun / shield aim pitch from the phone gyro (radians, + = up; null = aim with the camera).
    // Set each frame by the weapon gyro aim in bootstrapGameApp.js.
    this.weaponAimPitch = null;
    // The bow drawn: over-the-shoulder camera + crosshair aim (see BOW_CAM_*)
    this.bowAiming = false;
    this.bowZoom = 0;
    this.bowAimHit = false;   // the crosshair ray hit the map (getBowAimPoint)
    this._bowAimFrame = -1;
    this._bowAimPoint = new THREE.Vector3();

    // Initial player position
    const spawn = getSpawnPosition();
    const spawnX = Number.isFinite(spawn?.x) ? spawn.x : 0;
    const spawnY = Number.isFinite(spawn?.y) ? spawn.y : 0.9;
    const spawnZ = Number.isFinite(spawn?.z) ? spawn.z : 0;
    this.playerX = spawnX;
    this.playerY = spawnY;
    this.playerZ = spawnZ;

    // Set initial player model position if it exists
    if (this.playerModel) {
      this.playerModel.position.set(this.playerX, this.playerY, this.playerZ);
      this.lastPosition.set(this.playerX, this.playerY, this.playerZ);
      this.playerModel.userData.isKnocked = false;
      this.playerModel.rotation.x = 0;
    }

    // No physics collider — simple direct position movement

    // Set camera to third-person perspective
    this.camera.position.set(this.playerX, this.playerY + 2, this.playerZ + 5);
    this.camera.lookAt(this.playerX, this.playerY + 1, this.playerZ);

    this.cameraConfig = { ...CAMERA_CONFIG_DEFAULTS };
    try {
      const saved = JSON.parse(localStorage.getItem(CAMERA_CONFIG_KEY) || 'null');
      if (saved && typeof saved === 'object') {
        this.cameraConfig = this._mergeCameraConfig(saved);
      }
    } catch (_) { /* defaults */ }
    this.defaultFovDesktop = this.cameraConfig.fov;
    this.applyMobilePortraitCameraTuning();

    // Initialize controls based on device
    this.initializeControls();

    // Setup event listeners
    this.setupEventListeners();

    this.enabled = true; // Add enabled flag for chat input

    this.onAmmoChange = typeof onAmmoChange === 'function' ? onAmmoChange : null;
    this.ammo = 0;
    this.ammoContainerEl = document.getElementById('ammo-display');
    this.ammoCountEl = document.getElementById('ammo-count');
    this.ammoIconEl = document.getElementById('ammo-icon');
    this.ammoLabel = 'Arrows';
    this.ammoIcon = '🏹';
    this.lastAmmoValue = null;
    this.lastAmmoEmpty = null;
    this.lastHasGun = null;
    if (this.ammoIconEl) {
      this.ammoIconEl.textContent = this.ammoIcon;
    }
    this.updateAmmoUI(!!this.getEquippedGun());
  }

  getCameraConfig() {
    return { ...this.cameraConfig };
  }

  // cameraConfig + the valid fields of `partial` (firstPerson boolean, the rest numbers)
  _mergeCameraConfig(partial = {}) {
    const next = { ...this.cameraConfig };
    for (const key of Object.keys(CAMERA_CONFIG_DEFAULTS)) {
      const value = partial[key];
      if (typeof CAMERA_CONFIG_DEFAULTS[key] === 'boolean' ? typeof value === 'boolean' : Number.isFinite(value)) {
        next[key] = value;
      }
    }
    return next;
  }

  // Partial update ({ firstPerson, eyeHeight, eyeForward, fov }), saved per device
  // First-person camera in use: the saved setting (forceFirstPerson — temporary, never saved;
  // nothing sets it now: the bow stays third person)
  get isFirstPersonView() {
    return !!(this.cameraConfig?.firstPerson || this.forceFirstPerson);
  }

  setCameraConfig(partial = {}) {
    this.cameraConfig = this._mergeCameraConfig(partial);
    this.defaultFovDesktop = this.cameraConfig.fov;
    this.applyMobilePortraitCameraTuning();
    try { localStorage.setItem(CAMERA_CONFIG_KEY, JSON.stringify(this.cameraConfig)); } catch (_) { /* ignore */ }
  }

  // Draws the player's body at `opacity` (1 = as authored). Each material remembers its own
  // opacity/transparency and the factor last applied, so this is cheap to call every frame.
  // Materials shared with other characters (the GLB's originals, e.g. while the fur is off)
  // are cloned for the player first; the fur's own materials are already the player's.
  _applyBodyOpacity(bodyRoot, opacity) {
    const furMaterials = this.playerModel.userData?.qwopRig?.glbCharacter?.fluffy?.fluffyMaterials || [];
    const prepare = (mat) => {
      if (!mat) return mat;
      if (!mat.userData.playerBodyMaterial && !furMaterials.includes(mat)) {
        if (opacity >= 1) return mat; // leave shared materials alone until a fade is wanted
        mat = mat.clone();
      }
      const data = mat.userData;
      if (!data.playerBodyMaterial) {
        data.playerBodyMaterial = true;
        data.baseOpacity = mat.opacity;
        data.baseTransparent = mat.transparent;
        data.appliedOpacity = 1;
      }
      if (data.appliedOpacity !== opacity) {
        const transparent = data.baseTransparent || opacity < 1;
        if (mat.transparent !== transparent) {
          mat.transparent = transparent;
          mat.needsUpdate = true;
        }
        mat.opacity = data.baseOpacity * opacity;
        data.appliedOpacity = opacity;
      }
      return mat;
    };
    bodyRoot.traverse((obj) => {
      if (!obj.isMesh || !obj.visible || obj.userData.isBlobShadow) return;
      if (Array.isArray(obj.material)) {
        obj.material.forEach((mat, i) => { obj.material[i] = prepare(mat); });
      } else {
        obj.material = prepare(obj.material);
      }
    });
  }

  // Portrait phones get a wider field of view
  applyMobilePortraitCameraTuning() {
    const isPortraitMobile = this.isMobile && window.innerHeight > window.innerWidth;
    this.defaultFov = this.defaultFovDesktop + (isPortraitMobile ? MOBILE_PORTRAIT_CAMERA_FOV_BONUS : 0);
  }

  initializeControls() {
    this.initializeActionButtons();
    if (this.isMobile) {
      this.initializeMobileControls().catch((error) => {
        console.warn('Mobile controls failed to initialize.', error);
      });
    }
  }
  
  safePreventDefault(event) {
    if (event?.cancelable) {
      event.preventDefault();
    }
  }

  async initializeMobileControls() {
    const nipplejs = await loadNippleJs();
    // Add joystick container for mobile
    const joystickContainer = document.getElementById('joystick-container');
    if (!joystickContainer) {
      const newJoystickContainer = document.createElement('div');
      newJoystickContainer.id = 'joystick-container';
      document.body.appendChild(newJoystickContainer);
    }

    // Add jump button for mobile
    const jumpButton = document.getElementById('jump-button');
    if (!jumpButton) {
      const newJumpButton = document.createElement('div');
      newJumpButton.id = 'jump-button';
      newJumpButton.innerText = 'JUMP';
      document.body.appendChild(newJumpButton);
    }

    // Jump button event listeners
    // The jump itself runs in the game loop (see phoneSwordJumpPressed in bootstrapGameApp.js)
    document.getElementById('jump-button').addEventListener('touchstart', (event) => {
      if (!this.enabled) return;
      window.phoneSwordJumpPressed = true;
      this.safePreventDefault(event);
    });

    document.getElementById('jump-button').addEventListener('touchend', (event) => {
      this.safePreventDefault(event);
    });

    // Initialize joystick with improved behavior
    this.joystick = nipplejs.create({
      zone: document.getElementById('joystick-container'),
      mode: 'static',
      position: { left: '50%', top: '50%' },
      color: 'rgba(255, 255, 255, 0.5)',
      size: 100,
      // Re-read the stick's centre on every move: it moves with the layout (no Block bar in
      // Town → it drops to the bottom; hidden / shown at village stations…), and nipplejs
      // otherwise keeps the centre from when it was made (or the last window resize)
      dynamicPage: true
    });

    this.joystick.on('move', (evt, data) => {
      const angle = data.angle.radian;
      this.joystickAngle = angle;
      this.joystickForce = Math.min(data.force, 1);
    });

    this.joystick.on('end', () => {
      this.joystickForce = 0;
    });

    // Touch camera control
    this.cameraTouchId = null;
    this.domElement.addEventListener('touchstart', (event) => {
      if (!this.enabled) return;
      for (const touch of event.changedTouches) {
        const target = document.elementFromPoint(touch.clientX, touch.clientY);
        if (target && !target.closest('#joystick-container') && !target.closest('#jump-button') && !target.closest('#action-buttons')) {
          this.cameraTouchId = touch.identifier;
          this.touchStartX = touch.clientX;
          this.touchStartY = touch.clientY;
          // A quick flick is a swipe (roll), not a camera drag: the camera goes back on release
          this._swipe = {
            x: touch.clientX, y: touch.clientY, t: performance.now(),
            yaw: this.yaw, pitch: this.pitch, calibYaw: this.gyroCalibYaw, calibPitch: this.gyroCalibPitch
          };
          this.safePreventDefault(event);
          break;
        }
      }
    }, { passive: false });

    this.domElement.addEventListener('touchmove', (event) => {
      if (!this.enabled || this.cameraTouchId === null) return;
      for (const touch of event.changedTouches) {
        if (touch.identifier === this.cameraTouchId) {
          const deltaX = touch.clientX - this.touchStartX;
          const deltaY = touch.clientY - this.touchStartY;
          this.touchStartX = touch.clientX;
          this.touchStartY = touch.clientY;

          const maxPitch = Math.PI / 3;
          const minPitch = -Math.PI / 8;
          if (this.gyroActive) {
            // Shift the gyro calibration reference so touch drag offsets the gyro aim
            this.gyroCalibYaw = (this.gyroCalibYaw + deltaX * this.touchSensitivity) % (2 * Math.PI);
            this.gyroCalibPitch = Math.max(minPitch, Math.min(maxPitch, this.gyroCalibPitch - deltaY * this.touchSensitivity));
          } else {
            this.yaw -= deltaX * this.touchSensitivity;
            this.pitch -= deltaY * this.touchSensitivity;
            this.pitch = Math.max(minPitch, Math.min(maxPitch, this.pitch));
          }
          this.safePreventDefault(event);
          break;
        }
      }
    }, { passive: false });

    this.domElement.addEventListener('touchend', (event) => {
      for (const touch of event.changedTouches) {
        if (touch.identifier === this.cameraTouchId) {
          this.cameraTouchId = null;
          const sw = this._swipe;
          this._swipe = null;
          const dx = touch.clientX - (sw?.x ?? touch.clientX);
          const dy = touch.clientY - (sw?.y ?? touch.clientY);
          if (sw && this.enabled && typeof this.onSwipe === 'function' && this.swipeRollAllowed() &&
              performance.now() - sw.t <= ROLL_CONFIG.swipeMaxMs && Math.hypot(dx, dy) >= ROLL_CONFIG.swipeMinPx) {
            this.yaw = sw.yaw;
            this.pitch = sw.pitch;
            this.gyroCalibYaw = sw.calibYaw;
            this.gyroCalibPitch = sw.calibPitch;
            this.onSwipe(dx, dy);
          }
          break;
        }
      }
    });

    // Remove any existing gyro button (no longer supported)
    const _existingGyroBtn = document.getElementById('gyro-button');
    if (_existingGyroBtn) _existingGyroBtn.remove();
  }

  // Compute device-orientation quaternion using the Three.js DeviceOrientationControls approach
  _computeDeviceOrientationQ(alpha, beta, gamma) {
    const DEG2RAD = Math.PI / 180;
    this._gyroEuler.set(beta * DEG2RAD, alpha * DEG2RAD, -gamma * DEG2RAD, 'YXZ');
    this._gyroDeviceQ.setFromEuler(this._gyroEuler);
    this._gyroDeviceQ.multiply(this._gyroQ1);
    const screenAngle = ((window.screen.orientation?.angle) ?? 0) * DEG2RAD;
    this._gyroQ0.setFromAxisAngle(this._gyroZee, -screenAngle);
    this._gyroDeviceQ.multiply(this._gyroQ0);
  }

  // Store current phone orientation as the neutral "looking forward" pose
  calibrateGyroscope() {
    if (this.gyroLastAlpha === null) return;
    this._computeDeviceOrientationQ(this.gyroLastAlpha, this.gyroLastBeta, this.gyroLastGamma);
    this.gyroCalibQ = this._gyroDeviceQ.clone();
    this.gyroCalibYaw = this.yaw;
    this.gyroCalibPitch = this.pitch;
  }

  async initGyroscope() {
    if (typeof DeviceOrientationEvent === 'undefined') {
      console.warn('[Gyro] DeviceOrientationEvent not supported on this device.');
      return false;
    }
    // iOS 13+ requires explicit permission request from a user gesture
    if (typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const permission = await DeviceOrientationEvent.requestPermission();
        if (permission !== 'granted') return false;
      } catch (e) {
        console.warn('[Gyro] Permission denied:', e);
        return false;
      }
    }

    // Remove any previous listener
    if (this._gyroOrientHandler) {
      window.removeEventListener('deviceorientation', this._gyroOrientHandler, true);
    }

    this._gyroOrientHandler = (event) => {
      if (event.alpha === null) return;
      this.gyroLastAlpha = event.alpha;
      this.gyroLastBeta = event.beta;
      this.gyroLastGamma = event.gamma;
    };
    window.addEventListener('deviceorientation', this._gyroOrientHandler, true);

    // Wait for first sensor reading, then calibrate
    await new Promise((resolve) => {
      const once = (event) => {
        if (event.alpha === null) return;
        window.removeEventListener('deviceorientation', once, true);
        resolve();
      };
      window.addEventListener('deviceorientation', once, true);
    });

    this.calibrateGyroscope();
    this.gyroActive = true;
    return true;
  }

  disableGyroscope() {
    this.gyroActive = false;
    if (this._gyroOrientHandler) {
      window.removeEventListener('deviceorientation', this._gyroOrientHandler, true);
      this._gyroOrientHandler = null;
    }
  }

  // Called each frame to slerp camera yaw/pitch toward the gyroscope target
  _applyGyroUpdate(delta) {
    if (!this.gyroActive || !this.gyroCalibQ || this.gyroLastAlpha === null) return;

    this._computeDeviceOrientationQ(this.gyroLastAlpha, this.gyroLastBeta, this.gyroLastGamma);

    // Relative rotation from calibration pose to current pose
    this._gyroTempQ.copy(this.gyroCalibQ).invert();
    this._gyroRelQ.copy(this._gyroTempQ).multiply(this._gyroDeviceQ);

    // Apply relative rotation to the reference forward direction (at calibration time)
    this._gyroForwardRef.set(
      Math.sin(this.gyroCalibYaw) * Math.cos(this.gyroCalibPitch),
      Math.sin(this.gyroCalibPitch),
      Math.cos(this.gyroCalibYaw) * Math.cos(this.gyroCalibPitch)
    );
    this._gyroForwardCur.copy(this._gyroForwardRef).applyQuaternion(this._gyroRelQ);

    const targetYaw = Math.atan2(this._gyroForwardCur.x, this._gyroForwardCur.z);
    const targetPitch = Math.asin(Math.max(-1, Math.min(1, this._gyroForwardCur.y)));

    const maxPitch = Math.PI / 3;
    const minPitch = -Math.PI / 8;
    const clampedPitch = Math.max(minPitch, Math.min(maxPitch, targetPitch));

    const lerpFactor = 1 - Math.exp(-GYRO_LERP_SPEED * delta);
    // Shortest-path yaw lerp (handles 0/360 wraparound)
    const yawDelta = ((targetYaw - this.yaw + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
    this.yaw += yawDelta * lerpFactor;
    this.pitch += (clampedPitch - this.pitch) * lerpFactor;
  }

  initializeActionButtons() {
    const actionContainer = document.getElementById('action-buttons');
    if (!actionContainer) return;

    actionContainer.innerHTML = '';
    this.lastTouchButtonTime = 0;

    const createButton = (id, className, label) => {
      const button = document.createElement('button');
      button.id = id;
      button.className = `action-button ${className}`;
      button.textContent = label;
      actionContainer.appendChild(button);
      return button;
    };
    const getAppState = () => appContext.uiState.appState ?? window.appState;
    // Touch fires first on mobile; ignore the emulated mouse event that follows it
    const bindPress = (button, onPress) => {
      button.addEventListener('touchstart', (event) => {
        this.lastTouchButtonTime = performance.now();
        onPress(event);
      }, { passive: false });
      button.addEventListener('mousedown', (event) => {
        if ((performance.now() - this.lastTouchButtonTime) <= 550) return;
        onPress(event);
      });
    };

    // Block (sword) / Fire (gun) button
    this.punchButton = createButton('punch-button', 'mobile-primary-action ps-block-btn', 'Attack');

    // Three gesture buttons hold the gear (each held, then slid — SLIDE_PX — or tapped):
    // · the weapon button (psWeaponBtn1): sword / wand / rod / hands (the oar / rod in the
    //   canoe) — a tap takes the default (the sword, or empty hands while the sword's in hand),
    //   held a wheel of the rest comes up round it (WHEEL_DIRS) and sliding that way picks one
    // · Bow / Bomb (psBowBtn): held draws the bow, let go looses; slid up mid-draw, the draw is
    //   dropped and a bomb aimed instead (let go throws it); slid down, either is called off.
    //   No bow: it's the bomb button
    // · Shield / Bubble (psShieldBtn): a tap takes the shield out (or puts it back), slid up
    //   casts a bubble. No shield: a tap casts the bubble
    const part = (button, cls) => {
      const span = document.createElement('span');
      span.className = `ps-combo-part ${cls}`;
      button.appendChild(span);
      return span;
    };
    this.psWeaponBtn1 = createButton('ps-weapon-btn-1', 'mobile-primary-action ps-weapon-btn ps-wheel-btn', '');
    this.psWeaponBtn1.setAttribute('aria-label', 'Tap to switch weapon, hold and slide to pick one');
    this.psBowBtn = createButton('ps-bow-btn', 'mobile-primary-action ps-weapon-btn ps-bow-btn ps-combo-btn', '');
    this.psBowBtn.setAttribute('aria-label', 'Hold to draw the bow, slide up for a bomb, let go to shoot / throw');
    // (the parts' labels / counts are kept fresh by the game: updateBowButton here, the bomb's
    // updatePsBombButton in bootstrapGameApp.js — psBombBtn is its part)
    this.psBombBtn = part(this.psBowBtn, 'ps-bomb-part');
    this.psBombBtn.textContent = `💣 ${getAppState()?.getBombCount?.() ?? 0}`;
    this.psBowPart = part(this.psBowBtn, 'ps-bow-part');
    this.psShieldBtn = createButton('ps-shield-btn', 'mobile-primary-action ps-weapon-btn ps-shield-btn ps-combo-btn', '');
    this.psShieldBtn.setAttribute('aria-label', 'Tap for the shield, slide up for a protective bubble');
    this.psBubbleBtn = part(this.psShieldBtn, 'ps-bubble-part');
    this.psBubbleBtn.textContent = `🫧 ${getAppState()?.getBubbleCount?.() ?? 0}`;
    this.psShieldPart = part(this.psShieldBtn, 'ps-shield-part');
    this.psShieldPart.textContent = 'Shield';

    // A button held down: `start()` on the press (true = it took — the button grows while held,
    // `ps-held`, so the finger doesn't slip off it), `move(dx, dy)` as the finger slides (px from
    // where it went down), `release(cancel, dx, dy)` when that finger lifts. The finger is
    // followed on the window, so only it lifting lets go — nothing that happens to the button
    // meanwhile (the bow coming out, the buttons changing, a label redrawn under the finger) ends it
    const bindGesture = (button, { start, move, release }) => {
      let touchUsed = false;
      let touchId = null;
      let mouseDown = false;
      let x0 = 0, y0 = 0, dx = 0, dy = 0;
      const down = (event, x, y) => {
        if (event) this.safePreventDefault(event);
        if (!this.enabled) return false;
        x0 = x; y0 = y; dx = 0; dy = 0;
        if (start()) button.classList.add('ps-held');
        return true;
      };
      const moved = (x, y) => {
        dx = x - x0;
        dy = y - y0;
        move?.(dx, dy);
      };
      const up = (cancel) => {
        button.classList.remove('ps-held');
        release(cancel, dx, dy);
      };
      const touchOf = (e) => Array.from(e.changedTouches || []).find((t) => t.identifier === touchId);
      button.addEventListener('touchstart', (e) => {
        touchUsed = true;
        this.lastTouchButtonTime = performance.now();
        if (touchId !== null) { this.safePreventDefault(e); return; } // (a second finger on it)
        const t = e.changedTouches?.[0];
        touchId = t?.identifier ?? null;
        if (!down(e, t?.clientX ?? 0, t?.clientY ?? 0)) touchId = null;
      }, { passive: false });
      window.addEventListener('touchmove', (e) => {
        if (touchId === null) return;
        const t = touchOf(e);
        if (t) moved(t.clientX, t.clientY);
      }, { passive: true, capture: true });
      window.addEventListener('touchend', (e) => {
        if (touchId === null || !touchOf(e)) return;
        if (e.target === button || button.contains(e.target)) this.safePreventDefault(e);
        touchId = null;
        up(false);
      }, { passive: false, capture: true });
      // (the system taking the touch over: let go rather than throw it away)
      window.addEventListener('touchcancel', (e) => {
        if (touchId === null || !touchOf(e)) return;
        touchId = null;
        up(false);
      }, { passive: false, capture: true });
      button.addEventListener('mousedown', (e) => {
        if (touchUsed || (performance.now() - this.lastTouchButtonTime) <= 550) return;
        mouseDown = down(e, e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', (e) => { if (mouseDown) moved(e.clientX, e.clientY); });
      window.addEventListener('mouseup', () => {
        if (!mouseDown) return;
        mouseDown = false;
        up(false);
      });
      button.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    // Which way a slide went ('up' / 'down' / 'left' / 'right'), or null short of SLIDE_PX
    const slideDir = (dx, dy) => {
      if (Math.hypot(dx, dy) < SLIDE_PX) return null;
      return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down');
    };

    // The weapon button
    const pickWeapon = (itemId) => {
      if (!itemId) return;
      if (itemId === HANDS_ID) getAppState()?.putWeaponsAway?.();
      else getAppState()?.equipInventoryItem?.(itemId);
      this.refreshActionButtons();
    };
    const wheelPick = (dx, dy) => {
      const dir = slideDir(dx, dy);
      return dir ? (this._wheel?.options || []).find((o) => o.dir === dir) ?? null : null;
    };
    let wheelTimer = 0;
    bindGesture(this.psWeaponBtn1, {
      start: () => {
        if (!this._wheel?.options.length) return false;
        // (a quick tap never shows the wheel)
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => this._showWeaponWheel(), WHEEL_SHOW_MS);
        return true;
      },
      move: (dx, dy) => {
        if (Math.hypot(dx, dy) >= SLIDE_PX / 2) this._showWeaponWheel();
        this._padMark(wheelPick(dx, dy)?.dir ?? null);
      },
      release: (cancel, dx, dy) => {
        clearTimeout(wheelTimer);
        this._padHide();
        if (cancel || !this.enabled) return;
        const slid = Math.hypot(dx, dy) >= SLIDE_PX;
        const pick = slid ? wheelPick(dx, dy) : this._wheel?.default;
        if (pick && pick.id !== this._wheel?.equipped) pickWeapon(pick.id);
      }
    });

    // Bow / Bomb
    let bowBombMode = null; // 'bow' | 'bomb' | 'cancelled' | null (what this hold has out)
    // (its d-pad: Bomb above while the bow's drawn and there are bombs, Cancel below)
    let bowPadTimer = 0;
    const showBowPad = () => {
      if (bowBombMode === 'cancelled') return;
      const app = getAppState();
      const opts = [];
      if (bowBombMode !== 'bomb' && this._bowShown() && (app?.getBombCount?.() ?? 0) > 0) opts.push({ dir: 'up', label: '💣 Bomb' });
      if (bowBombMode) opts.push({ dir: 'down', label: 'Cancel', cancel: true });
      this._padShow(this.psBowBtn, opts);
    };
    bindGesture(this.psBowBtn, {
      start: () => {
        const app = getAppState();
        clearTimeout(bowPadTimer);
        if (this._bowShown()) {
          bowBombMode = app?.startBowDraw?.() ? 'bow' : null;
        } else {
          bowBombMode = app?.startBombAim?.() ? 'bomb' : null;
          if (!bowBombMode) return false;
        }
        bowPadTimer = setTimeout(showBowPad, WHEEL_SHOW_MS);
        return true; // (held either way: sliding up can still aim a bomb)
      },
      move: (dx, dy) => {
        const dir = slideDir(dx, dy);
        const app = getAppState();
        if (bowBombMode === 'cancelled') return;
        if (Math.hypot(dx, dy) >= SLIDE_PX / 2 && this._padOwner !== this.psBowBtn) { clearTimeout(bowPadTimer); showBowPad(); }
        this._padMark(dir);
        if (dir === 'down') {
          // (slid down: the draw / the aim is called off — nothing shot or thrown, what was in
          // hand comes back; the rest of this hold does nothing)
          if (bowBombMode === 'bow') app?.releaseBowDraw?.(true);
          else if (bowBombMode === 'bomb') app?.releaseBombAim?.(true);
          bowBombMode = 'cancelled';
          clearTimeout(bowPadTimer);
          this._padHide();
          this.psBowBtn.classList.remove('ps-held');
          this.updateBowButton();
          return;
        }
        if (bowBombMode === 'bomb' || !this._bowShown() || dir !== 'up') return;
        if ((app?.getBombCount?.() ?? 0) <= 0) return;
        if (app?.switchBowToBomb?.()) { bowBombMode = 'bomb'; showBowPad(); }
        this.updateBowButton();
      },
      release: (cancel) => {
        const app = getAppState();
        const mode = bowBombMode;
        bowBombMode = null;
        clearTimeout(bowPadTimer);
        if (this._padOwner === this.psBowBtn) this._padHide();
        if (mode === 'bow') app?.releaseBowDraw?.(cancel);
        else if (mode === 'bomb') app?.releaseBombAim?.(cancel);
        this.updateBowButton();
      }
    });

    // Shield / Bubble (its d-pad: Bubble above)
    let bubbled = false;
    let shieldPadTimer = 0;
    const showShieldPad = () => {
      if (bubbled) return;
      this._padShow(this.psShieldBtn, [{ dir: 'up', label: '🫧 Bubble' }]);
    };
    bindGesture(this.psShieldBtn, {
      start: () => {
        bubbled = false;
        clearTimeout(shieldPadTimer);
        if (this._shieldShown()) {
          shieldPadTimer = setTimeout(showShieldPad, WHEEL_SHOW_MS);
          return true;
        }
        // (no shield: it's the bubble button — cast at once)
        bubbled = true;
        getAppState()?.activateBubble?.();
        return false;
      },
      move: (dx, dy) => {
        if (bubbled) return;
        if (Math.hypot(dx, dy) >= SLIDE_PX / 2 && this._padOwner !== this.psShieldBtn) { clearTimeout(shieldPadTimer); showShieldPad(); }
        const dir = slideDir(dx, dy);
        this._padMark(dir);
        if (dir !== 'up') return;
        bubbled = true;
        clearTimeout(shieldPadTimer);
        this._padHide();
        getAppState()?.activateBubble?.();
      },
      release: (cancel) => {
        clearTimeout(shieldPadTimer);
        if (this._padOwner === this.psShieldBtn) this._padHide();
        if (cancel || bubbled || !this.enabled) return;
        const app = getAppState();
        if (this.getEquippedItemId() === 'shield') {
          // (back to the sword — or empty hands where the sword has to be bought)
          if (app?.ownsSword?.() ?? true) app?.equipInventoryItem?.('foamSword');
          else app?.putWeaponsAway?.();
        } else {
          app?.equipInventoryItem?.('shield');
        }
        this.refreshActionButtons();
      }
    });

    // Town's flying broom (bought from the wizard): on it ↔ off it (refreshActionButtons shows it)
    this.psBroomBtn = createButton('ps-broom-btn', 'mobile-primary-action ps-broom-btn', 'Broom');
    this.psBroomBtn.style.display = 'none';
    bindPress(this.psBroomBtn, (event) => {
      if (!this.enabled) return;
      getAppState()?.toggleBroom?.();
      if (event) this.safePreventDefault(event);
    });

    // …and on it: Boost (higher + faster, a mana a second)
    this.psBoostBtn = createButton('ps-boost-btn', 'mobile-primary-action ps-boost-btn', 'Boost');
    this.psBoostBtn.style.display = 'none';
    bindPress(this.psBoostBtn, (event) => {
      if (!this.enabled) return;
      getAppState()?.setBroomBoost?.(true);
      if (event) this.safePreventDefault(event);
    });
    const endBoost = () => getAppState()?.setBroomBoost?.(false);
    ['touchend', 'touchcancel', 'mouseup', 'mouseleave'].forEach((type) => this.psBoostBtn.addEventListener(type, endBoost));

    // Town, swimming: Dive — held, the player swims under water the way they face (the gyro /
    // the stick steers); let go, they hover still (src/town/townDive.js)
    this.psDiveBtn = createButton('ps-dive-btn', 'mobile-primary-action ps-dive-btn', 'Dive');
    this.psDiveBtn.style.display = 'none';
    bindPress(this.psDiveBtn, (event) => {
      if (!this.enabled) return;
      getAppState()?.setDiveHeld?.(true);
      this.psDiveBtn.classList.add('ps-dive-held');
      if (event) this.safePreventDefault(event);
    });
    const endDive = () => {
      this.psDiveBtn.classList.remove('ps-dive-held');
      getAppState()?.setDiveHeld?.(false);
    };
    ['touchend', 'touchcancel', 'mouseup', 'mouseleave'].forEach((type) => this.psDiveBtn.addEventListener(type, endDive));

    // The Block bar does what fits the weapon in hand (getBlockBarMode), decided on press:
    // block while held (sword), fire on release (gun), back to the sword (shield), or the
    // shield up while held and the wand back on release (wand)
    const setBlocking = (val) => {
      if (!window.phoneSwordGyro) return;
      window.phoneSwordGyro.blocking = val;
      this.punchButton.classList.toggle('ps-blocking-active', val);
    };
    let pressMode = null;
    const pressBar = () => {
      if (pressMode) return;
      pressMode = this.getBlockBarMode();
      if (pressMode === 'water') {
        // (Town: the hose in hand — water while held)
        if (this.enabled) getAppState()?.useTownHeld?.(true);
        this.punchButton.classList.add('ps-blocking-active');
      } else if (pressMode === 'block') {
        setBlocking(true);
      } else if (pressMode === 'shield') {
        if (this.enabled) getAppState()?.setWandShieldHold?.(true);
        this.punchButton.classList.add('ps-blocking-active');
      } else if (pressMode === 'sword' && this.enabled) {
        getAppState()?.equipInventoryItem?.('foamSword');
        this.refreshActionButtons();
      }
    };
    const releaseBar = (cancel = false) => {
      const mode = pressMode;
      pressMode = null;
      if (mode === 'water') {
        this.punchButton.classList.remove('ps-blocking-active');
        getAppState()?.useTownHeld?.(false);
      } else if (mode === 'block') {
        setBlocking(false);
      } else if (mode === 'shield') {
        this.punchButton.classList.remove('ps-blocking-active');
        getAppState()?.setWandShieldHold?.(false);
      } else if (mode === 'fire' && !cancel && this.enabled && this.getEquippedWeapon('right')?.itemId === 'pistol') {
        this.attemptFireProjectile();
      }
    };
    this.punchButton.addEventListener('touchstart', (e) => {
      this.safePreventDefault(e);
      pressBar();
    }, { passive: false });
    this.punchButton.addEventListener('touchend', (e) => {
      this.safePreventDefault(e);
      releaseBar();
    }, { passive: false });
    this.punchButton.addEventListener('touchcancel', () => releaseBar(true), { passive: false });
    this.punchButton.addEventListener('mousedown', pressBar);
    this.punchButton.addEventListener('mouseup', () => releaseBar());
    this.punchButton.addEventListener('mouseleave', () => releaseBar(true));

    this.refreshActionButtons();
    // (a mode's body class can hide the bubble / bomb: the touch columns close up again)
    if (typeof MutationObserver === 'function') {
      let lastClass = document.body.className;
      new MutationObserver(() => {
        if (document.body.className === lastClass) return;
        lastClass = document.body.className;
        this.layoutMobileActionButtons();
      }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    }
  }

  // Equipped right-hand item id; the magic wand (and Town's fishing rod) is the sword weapon in
  // another form
  getEquippedItemId() {
    const appState = appContext.uiState.appState ?? window.appState;
    if (appState?.isWandEquipped?.()) return 'magic_wand';
    if (appState?.isRodEquipped?.()) return 'fishing_rod';
    if (appState?.isOarEquipped?.()) return 'canoe_oar';
    // (Town lets the player put everything away: then nothing is in hand)
    return this.getEquippedWeapon('right')?.itemId ?? (appState?.isUnarmedAllowed?.() ? null : 'foamSword');
  }

  // What the Block bar does for the weapon in hand: 'block' (sword; the wand with no shield),
  // 'fire' (gun), 'sword' (shield: back to the sword), 'shield' (wand: shield up while held),
  // 'water' (Town: the hose grabbed — water while held; townGrab.js `bar`)
  getBlockBarMode() {
    const appState = appContext.uiState.appState ?? window.appState;
    const heldBar = appState?.getTownHeldBar?.();
    if (heldBar) return heldBar;
    // (the bow out for a draw: the bar stays what it was for the item that comes back)
    const bowDraw = appState?.getBowDrawPrev?.();
    const itemId = bowDraw ? (bowDraw.prev ?? (appState?.isUnarmedAllowed?.() ? null : 'foamSword')) : this.getEquippedItemId();
    if (itemId === 'pistol') return 'fire';
    if (itemId === 'shield') return appState?.isWandShieldHeld?.() ? 'shield' : 'sword';
    if (itemId === 'magic_wand') {
      const hasShield = ((appState?.getInventory?.() || {}).shield?.count ?? 0) > 0;
      return hasShield ? 'shield' : 'block';
    }
    if (itemId === 'foamSword') return 'block';
    return null;
  }

  getMobileAttackLabel() {
    const mode = this.getBlockBarMode();
    if (mode === 'water') return 'Water';
    if (mode === 'fire') return 'Fire';
    if (mode === 'shield') return 'Shield';
    if (mode === 'sword') return 'Sword';
    if (mode === 'block') return 'Block';
    return 'Attack';
  }

  // The weapon wheel's items (the weapon button's options) — also what the phone controller shows
  _weaponWheelIds() {
    const appState = appContext.uiState.appState ?? window.appState;
    const hasWand = !!appState?.isWandAllowed?.();
    const hasRod = !!appState?.isRodAllowed?.();
    // (Town: the sword is bought like the rest, and ✋ Hands puts everything away)
    const unarmedAllowed = !!appState?.isUnarmedAllowed?.();
    const hasSword = appState?.ownsSword?.() ?? true;
    // (in Town's canoe: just the oar, and the rod to fish from it)
    const inCanoe = !!appState?.isInCanoe?.();
    // (Story: the rod once found, the sword once given — nothing from Showdown)
    const story = !!appState?.isStoryMode?.();
    // (a job's fight from the canoe — the fisher's pirates: the sword, and nothing to switch to)
    const canoeArmed = inCanoe && !!appState?.isCanoeArmed?.();
    // (the night octopus beaten: the sword stays till the oar's picked — the oar offered)
    const untilOar = canoeArmed && !!appState?.isCanoeArmedUntilOar?.();
    const ids = canoeArmed ? [...(hasWand || untilOar ? ['foamSword'] : []), ...(hasWand ? ['magic_wand'] : []), ...(untilOar ? ['canoe_oar'] : [])] : inCanoe ? (hasRod ? ['canoe_oar', 'fishing_rod'] : [])
      : [
        ...(hasSword ? ['foamSword'] : []),
        ...(hasWand && !story ? ['magic_wand'] : []),
        ...(hasRod ? ['fishing_rod'] : []),
        ...(unarmedAllowed ? [HANDS_ID] : []),
      ];
    return { ids, untilOar, unarmedAllowed };
  }

  // What the phone controller shows (phone-sword.html — the same as the on-screen buttons): the
  // weapon wheel's items, the bow, the shield, and whether the player's under water (there only
  // Dive, the air bubble and a bow — townDive.js; styles.css body.player-diving)
  phoneGearShown() {
    const appState = appContext.uiState.appState ?? window.appState;
    const diving = !!appState?.isDiving?.();
    return {
      weapons: diving ? [] : this._weaponWheelIds().ids,
      bow: this._bowShown(),
      shield: this._shieldShown(),
      diving,
    };
  }

  // A lone Joy-Con's camera (no camera stick — gameController.js): the stick click's snap
  // (eased), and the walk swinging the camera round (autoFollowCam)
  _followCamera(delta) {
    const dt = Math.min(0.1, delta);
    const snap = this._camSnap;
    if (snap) {
      snap.t = Math.min(1, snap.t + dt / CAM_SNAP_S);
      const e = snap.t * snap.t * (3 - 2 * snap.t);
      this.yaw = snap.from + (snap.to - snap.from) * e;
      if (snap.t >= 1) this._camSnap = null;
      return;
    }
    if (!this.autoFollowCam || !(this.joystickForce > 0.1) || this.holdStill || this.swimLocked) return;
    if (this.remoteLook.x || this.remoteLook.y) return;
    const f = this.joystickForce;
    const fwd = Math.sin(this.joystickAngle) * f;
    const right = Math.cos(this.joystickAngle) * f;
    if (fwd <= 0.05) return; // (backing up / strafing: the camera stays put)
    // (most at a diagonal: forward × sideways, so straight ahead or straight sideways don't turn)
    this.yaw -= right * Math.min(1, fwd * 1.5) * AUTO_FOLLOW_YAW_RATE * dt;
    this.pitch += (0 - this.pitch) * (1 - Math.exp(-AUTO_FOLLOW_PITCH_RATE * fwd * dt));
  }

  // The stick click: the camera behind the body if it faces another way (swimming, a ride),
  // else right round (the way back)
  snapCamera() {
    if (this.gyroActive) return;
    const bodyYaw = this.playerModel?.rotation?.y;
    let to = this.yaw + Math.PI;
    if (Number.isFinite(bodyYaw)) {
      const d = Math.atan2(Math.sin(bodyYaw - this.yaw), Math.cos(bodyYaw - this.yaw));
      if (Math.abs(d) > 0.2) to = this.yaw + d;
    }
    this._camSnap = { from: this.yaw, to, t: 0 };
  }

  // ── A lone Joy-Con's gear wheel (gameController.js: X held, the stick picks) ──
  // Every option: the weapon wheel's (WHEEL_DIRS — the same sides as the on-screen button's) and,
  // on the diagonals, ↖ Shield, ↗ Bubble, ↘ Broom when they're on offer
  controllerWheel() {
    this.refreshActionButtons();
    const wheel = this._wheel;
    const appState = appContext.uiState.appState ?? window.appState;
    const out = (wheel?.options || []).map((o) => ({
      id: o.id, dir: o.dir, label: o.label, current: o.id === wheel.equipped, def: o.id === wheel.default?.id,
    }));
    const diving = !!appState?.isDiving?.();
    const story = !!appState?.isStoryMode?.();
    if (this._shieldShown()) out.push({ action: 'shield', dir: 'up-left', label: '🛡️ Shield', current: wheel?.equipped === 'shield' });
    if (!story) out.push({ action: 'bubble', dir: 'up-right', label: '🫧 Bubble' });
    if (!diving && appState?.hasBroom?.()) out.push({ action: 'broom', dir: 'down-right', label: appState?.isRidingBroom?.() ? 'Land' : '🧹 Broom' });
    return out;
  }

  // A weapon from it (the on-screen button's pick)
  controllerPick(itemId) {
    const appState = appContext.uiState.appState ?? window.appState;
    if (!itemId || itemId === this._wheel?.equipped) return;
    if (itemId === HANDS_ID) appState?.putWeaponsAway?.();
    else appState?.equipInventoryItem?.(itemId);
    this.refreshActionButtons();
  }

  // The wheel on screen: in the middle (no button held — the d-pad chips round the centre)
  controllerPadShow(options) {
    if (!options?.length) { this.controllerPadHide(); return; }
    if (!this._ctrlPadEl) {
      this._ctrlPadEl = document.createElement('div');
      this._ctrlPadEl.className = 'ps-pad ps-pad-center';
      document.body.appendChild(this._ctrlPadEl);
    }
    const pad = this._ctrlPadEl;
    pad.innerHTML = '';
    for (const o of options) {
      const chip = document.createElement('div');
      chip.className = `ps-pad-chip is-${o.dir}`;
      chip.dataset.dir = o.dir;
      chip.textContent = o.label;
      chip.classList.toggle('is-current', !!o.current);
      chip.classList.toggle('is-default', !!o.def);
      chip.classList.toggle('is-cancel', !!o.cancel);
      pad.appendChild(chip);
    }
    pad.classList.add('is-on');
  }

  controllerPadMark(dir) {
    if (!this._ctrlPadEl) return;
    for (const chip of this._ctrlPadEl.children) chip.classList.toggle('is-pick', !!dir && chip.dataset.dir === dir);
  }

  controllerPadHide() {
    this._ctrlPadEl?.classList.remove('is-on');
  }

  refreshActionButtons() {
    if (!this.punchButton) return;
    const appState = appContext.uiState.appState ?? window.appState;
    const { ids, untilOar, unarmedAllowed } = this._weaponWheelIds();
    // What's in hand (the sword when nothing's detected, unless nothing in hand is allowed);
    // while the bow is out for a draw, the item that comes back after
    const bowDraw = appState?.getBowDrawPrev?.();
    const equippedId = (bowDraw ? bowDraw.prev : this.getEquippedItemId()) ?? (unarmedAllowed ? HANDS_ID : 'foamSword');
    const options = ids.map((id) => ({ id, dir: WHEEL_DIRS[id], label: WHEEL_LABELS[id] }));
    const others = options.filter((o) => o.id !== equippedId);
    // A tap: the sword — or, with the sword in hand, empty hands — else the first of the rest
    const preferred = untilOar ? 'canoe_oar' : equippedId === 'foamSword' ? HANDS_ID : 'foamSword';
    const def = others.find((o) => o.id === preferred) ?? others[0] ?? null;
    this._wheel = def ? { options, default: def, equipped: equippedId } : null;
    const wheel = this.psWeaponBtn1;
    wheel.dataset.psWeaponId = def ? def.id : '';
    wheel.dataset.psWeaponIds = def ? options.map((o) => o.id).join(',') : '';
    if (wheel.dataset.label !== (def?.label ?? '')) { wheel.dataset.label = def?.label ?? ''; wheel.textContent = def?.label ?? ''; }
    wheel.style.display = def ? '' : 'none';
    wheel.classList.toggle('ps-wand-btn', def?.id === 'magic_wand');
    wheel.classList.toggle('ps-wheel-more', others.length > 1);
    if (!def && this._padOwner === this.psWeaponBtn1) this._padHide();
    // Shield / Bubble: the shield part only once a shield is owned (not in Story / the canoe)
    const shieldShown = this._shieldShown();
    this.psShieldPart.style.display = shieldShown ? '' : 'none';
    this.psBubbleBtn.classList.toggle('ps-combo-alt', shieldShown);
    this.psShieldBtn.classList.toggle('ps-shield-on', shieldShown && equippedId === 'shield');
    this.updateBowButton(false);
    // Town's broom: Broom (get on) / Land (get off)
    if (this.psBroomBtn) {
      const riding = !!appState?.isRidingBroom?.();
      this.psBroomBtn.style.display = appState?.hasBroom?.() ? '' : 'none';
      this.psBroomBtn.textContent = riding ? 'Land' : 'Broom';
      this.psBroomBtn.classList.toggle('ps-broom-active', riding);
      this.psBoostBtn.style.display = riding ? '' : 'none';
      this.psBoostBtn.classList.toggle('ps-broom-active', !!appState?.isBroomBoosting?.());
    }
    // Town, swimming / under water: Dive (held)
    if (this.psDiveBtn) {
      const diveShown = !!(appState?.canDive?.() || appState?.isDiving?.());
      this.psDiveBtn.style.display = diveShown ? '' : 'none';
      if (!diveShown) this.psDiveBtn.classList.remove('ps-dive-held');
    }
    // Block bar: Block (sword / wand), Fire (gun), Sword (shield), Shield (wand + a shield)
    const showPunch = !!this.getBlockBarMode();
    this.punchButton.textContent = this.getMobileAttackLabel();
    this.punchButton.style.display = showPunch ? '' : 'none';
    // On touch screens Block/Fire is a full-width bar along the bottom; the joystick and
    // other buttons move up above it (styles.css, body.mobile-block-bar)
    document.body.classList.toggle('mobile-block-bar', showPunch && this.isTouchLayout());
    this.layoutMobileActionButtons();
  }

  // The bow part of Bow / Bomb: owned and not in the canoe
  _bowShown() {
    const appState = appContext.uiState.appState ?? window.appState;
    return !!appState?.ownsBow?.() && (!appState?.isInCanoe?.() || !!appState?.isCanoeArmed?.());
  }

  // The shield part of Shield / Bubble: owned, not in Story, the canoe or under water (there the
  // button is the dive's air bubble alone)
  _shieldShown() {
    const appState = appContext.uiState.appState ?? window.appState;
    const hasShield = ((appState?.getInventory?.() || {}).shield?.count ?? 0) > 0;
    return hasShield && !appState?.isStoryMode?.() && !appState?.isInCanoe?.() && !appState?.isDiving?.();
  }

  /** The on-screen button that holds an item ('pistol' / 'bomb' / 'shield' / 'bubble' / a weapon id) */
  weaponButtonFor(itemId) {
    if (itemId === 'pistol' || itemId === 'gun' || itemId === 'bomb') return this.psBowBtn ?? null;
    if (itemId === 'shield' || itemId === 'bubble') return this.psShieldBtn ?? null;
    const wheel = this.psWeaponBtn1;
    return wheel && wheel.style.display !== 'none' && (wheel.dataset.psWeaponIds || '').split(',').includes(itemId) ? wheel : null;
  }

  // The weapon wheel: the weapon button's options round it while it's held (fixed on the
  // page, centred on the button), the one the slide points at marked
  // The d-pad of a held gesture button: its options as buttons attached round it (up / down /
  // left / right of it, `options` = [{ dir, label, current?, def? }]), the rest of the action
  // buttons hidden meanwhile (body.ps-pad-open — visibility only, so nothing re-lays out) so
  // there's room for them; the one the slide points at is marked (_padMark)
  _padShow(owner, options) {
    if (!owner || !options?.length) { this._padHide(); return; }
    if (!this._padEl) {
      this._padEl = document.createElement('div');
      this._padEl.className = 'ps-pad';
      document.body.appendChild(this._padEl);
    }
    const pad = this._padEl;
    pad.innerHTML = '';
    for (const o of options) {
      const chip = document.createElement('div');
      chip.className = `ps-pad-chip is-${o.dir}`;
      chip.dataset.dir = o.dir;
      chip.textContent = o.label;
      chip.classList.toggle('is-current', !!o.current);
      chip.classList.toggle('is-default', !!o.def);
      chip.classList.toggle('is-cancel', !!o.cancel);
      pad.appendChild(chip);
    }
    // (round the button as it is held — grown by .ps-held's scale, which may still be easing in)
    const r = owner.getBoundingClientRect();
    const held = Math.max(r.width, owner.offsetWidth * PAD_HELD_SCALE);
    pad.style.left = `${r.left + r.width / 2}px`;
    pad.style.top = `${r.top + r.height / 2}px`;
    pad.style.setProperty('--pad-reach', `${Math.round(held / 2 + PAD_GAP_PX)}px`);
    this._padOwner?.classList.remove('ps-pad-owner');
    this._padOwner = owner;
    owner.classList.add('ps-pad-owner');
    pad.classList.add('is-on');
    document.body.classList.add('ps-pad-open');
  }

  _padMark(dir) {
    if (!this._padEl) return;
    for (const chip of this._padEl.children) chip.classList.toggle('is-pick', !!dir && chip.dataset.dir === dir);
  }

  _padHide() {
    this._padEl?.classList.remove('is-on');
    this._padOwner?.classList.remove('ps-pad-owner');
    this._padOwner = null;
    document.body.classList.remove('ps-pad-open');
  }

  // The weapon button's d-pad: every weapon on its side (WHEEL_DIRS), the one in hand dimmed
  _showWeaponWheel() {
    const wheel = this._wheel;
    if (!wheel || this._padOwner === this.psWeaponBtn1) return;
    this._padShow(this.psWeaponBtn1, wheel.options.map((o) => ({
      dir: o.dir, label: o.label, current: o.id === wheel.equipped, def: o.id === wheel.default.id
    })));
  }

  // Bow / Bomb: the bow part with the arrows left on it (kept fresh each frame by the game —
  // bootstrapGameApp.js _updateBowDraw; the bomb part's count by its updatePsBombButton);
  // a change of shown / hidden re-lays out
  updateBowButton(relayout = true) {
    const btn = this.psBowBtn;
    if (!btn) return;
    const appState = appContext.uiState.appState ?? window.appState;
    const bowShown = this._bowShown();
    const display = bowShown ? '' : 'none';
    if (this.psBowPart.style.display !== display) {
      this.psBowPart.style.display = display;
      if (relayout) this.layoutMobileActionButtons();
    }
    const arrows = appState?.getPistolAmmoCount?.() ?? 0;
    const label = `🏹 ${arrows}`;
    if (this.psBowPart.dataset.label !== label) { this.psBowPart.dataset.label = label; this.psBowPart.textContent = label; }
    this.psBowPart.classList.toggle('ps-bow-empty', arrows <= 0);
    const drawing = !!appState?.isBowDrawing?.();
    const aiming = !!appState?.isBombAiming?.();
    btn.classList.toggle('ps-bow-drawing', drawing);
    btn.classList.toggle('ps-bomb-aiming', aiming);
    // (the bomb is the main part with no bow, or while one's aimed)
    this.psBombBtn.classList.toggle('ps-combo-alt', bowShown && !aiming);
    this.psBowPart.classList.toggle('ps-combo-alt', aiming);
    if (!drawing && !aiming) btn.classList.remove('ps-held');
    if (!this._holdingButton() && this._touchLayoutStale) this.layoutMobileActionButtons();
  }

  // A held button (the bow drawn, a bomb aimed): the touch layout stays put under the finger
  _holdingButton() {
    const appState = appContext.uiState.appState ?? window.appState;
    return !!(appState?.isBowDrawing?.() || appState?.isBombAiming?.() || appState?.isDiveHeld?.());
  }

  isTouchLayout() {
    return !!window.matchMedia?.('(pointer: coarse)').matches;
  }

  applyMobileButtonPosition(button, slot) {
    if (!button || !slot) return;
    button.style.setProperty('--mobile-grid-x', String(slot.x));
    button.style.setProperty('--mobile-grid-y', String(slot.y));
  }

  // Block/fire button + the weapon button, Bow / Bomb, Shield / Bubble (+ the broom's)
  layoutMobileActionButtons() {
    const buttons = [this.punchButton, this.psWeaponBtn1, this.psBowBtn, this.psShieldBtn, this.psBroomBtn, this.psBoostBtn, this.psDiveBtn];
    buttons.forEach((button) => {
      button?.style?.removeProperty('--mobile-grid-x');
      button?.style?.removeProperty('--mobile-grid-y');
    });
    // Touch screens: two columns only — the jump column (jump, the gyro button over it) and
    // Shield / Bubble, Bow / Bomb beside it; the weapon button on top (the middle of the
    // screen stays clear for the interact buttons)
    if (this.isTouchLayout()) {
      // (mid-draw / mid-aim the buttons stay where they are — the finger's on the button;
      // laid out again after)
      if (this._holdingButton() && this._touchLayout) {
        for (const [b, slot] of this._touchLayout) this.applyMobileButtonPosition(b, slot);
        this._touchLayoutStale = true;
        return;
      }
      this._touchLayoutStale = false;
      const placed = [];
      this._touchLayout = placed;
      const place = (b, slot) => { placed.push([b, slot]); this.applyMobileButtonPosition(b, slot); };
      const shown = (b) => !!b && b.style.display !== 'none' && getComputedStyle(b).display !== 'none';
      const gyro = document.getElementById('gyro-button');
      const rows = [shown(gyro) ? 2 : 1, 0];   // next free row: [jump column, other column]
      // (the weapon button in the inner column, off the screen's edge, so its wheel can be
      // slid right as well as left; Bow / Bomb on top of the jump column)
      for (const b of [this.psShieldBtn, this.psWeaponBtn1, this.psBroomBtn, this.psBoostBtn]) {
        if (shown(b)) place(b, { x: 1, y: rows[1]++ });
      }
      if (shown(this.psBowBtn)) place(this.psBowBtn, { x: 0, y: rows[0]++ });
      // (Dive on top of the jump column — the thumb's spot; the jump does nothing in the water)
      if (shown(this.psDiveBtn)) place(this.psDiveBtn, { x: 0, y: rows[0]++ });
      return;
    }
    if (this.punchButton.style.display !== 'none') this.applyMobileButtonPosition(this.punchButton, { x: 1, y: 0 });
    this.applyMobileButtonPosition(this.psBowBtn, { x: 2, y: 0 });
    this.applyMobileButtonPosition(this.psShieldBtn, { x: 1, y: 1 });
    this.applyMobileButtonPosition(this.psWeaponBtn1, { x: 1, y: 2 });
    // (Town's broom: the weapon column)
    this.applyMobileButtonPosition(this.psBroomBtn, { x: 2, y: 1 });
    this.applyMobileButtonPosition(this.psBoostBtn, { x: 2, y: 2 });
    this.applyMobileButtonPosition(this.psDiveBtn, { x: 2, y: 3 });
  }

  setupEventListeners() {
    // Listen for key events (for desktop controls)
    document.addEventListener("keydown", (e) => {
      if (!this.enabled) return;
      const key = e.key.toLowerCase();
      this.keysPressed.add(key);
      if (key === 'w' || key === 'a' || key === 's' || key === 'd' || key === ' ') {
        this.safePreventDefault(e);
      }
      // Q held: draw the bow (let go to loose)
      if (key === 'q' && !e.repeat && !e.target?.closest?.('input, textarea')) {
        (appContext.uiState.appState ?? window.appState)?.startBowDraw?.();
      }
      // B: on / off Town's flying broom
      if (key === 'b' && !e.repeat && !e.target?.closest?.('input, textarea')) {
        const appState = appContext.uiState.appState ?? window.appState;
        if (appState?.hasBroom?.()) { appState.toggleBroom?.(); this.refreshActionButtons(); }
      }
      // Shift held: boost on the broom
      if (key === 'shift' && !e.repeat && !e.target?.closest?.('input, textarea')) {
        const appState = appContext.uiState.appState ?? window.appState;
        if (appState?.isRidingBroom?.()) appState.setBroomBoost?.(true);
      }
      if (e.key === " ") {
        if (e.repeat) return;
        // (Town, swimming / under water: Space is Dive, held)
        const appState = appContext.uiState.appState ?? window.appState;
        if (appState?.canDive?.() || appState?.isDiving?.()) { appState.setDiveHeld?.(true); return; }
        // The jump itself runs in the game loop (see phoneSwordJumpPressed in bootstrapGameApp.js)
        window.phoneSwordJumpPressed = true;
      }
    });

    document.addEventListener("keyup", (e) => {
      this.keysPressed.delete(e.key.toLowerCase());
      if (e.key === 'Shift') (appContext.uiState.appState ?? window.appState)?.setBroomBoost?.(false);
      if (e.key === ' ') (appContext.uiState.appState ?? window.appState)?.setDiveHeld?.(false);
      if (e.key.toLowerCase() === 'q') (appContext.uiState.appState ?? window.appState)?.releaseBowDraw?.();
    });
    
    // Handle window resize
    window.addEventListener('resize', () => {
      this.applyMobilePortraitCameraTuning();
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      if (this.renderer) {
        this.renderer.setSize(window.innerWidth, window.innerHeight);
      }
    });

    window.addEventListener('orientationchange', () => {
      this.applyMobilePortraitCameraTuning();
    });

    // The right mouse button held on the game: draw the bow (let go to loose)
    this.domElement.addEventListener('mousedown', (e) => {
      if (e.button !== 2 || !this.enabled || this.isMobile) return;
      (appContext.uiState.appState ?? window.appState)?.startBowDraw?.();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button !== 2) return;
      (appContext.uiState.appState ?? window.appState)?.releaseBowDraw?.();
    });
    this.domElement.addEventListener('contextmenu', (e) => {
      if ((appContext.uiState.appState ?? window.appState)?.ownsBow?.()) e.preventDefault();
    });
  }

  getAnimationAction(actionName) {
    if (!actionName || !this.playerModel?.userData?.actions) return null;
    const action = this.playerModel.userData.actions[actionName];
    return action && typeof action.reset === 'function' ? action : null;
  }

  setMovementAction(actionName, fadeDuration = 0.2) {
    if (!this.playerModel?.userData || !actionName) return false;
    const action = this.getAnimationAction(actionName);
    if (!action) return false;

    const current = this.playerModel.userData.currentAction;
    if (current === actionName) return true;

    const currentAction = this.getAnimationAction(current);
    currentAction?.fadeOut(fadeDuration);
    action.reset().fadeIn(fadeDuration).play();
    this.playerModel.userData.currentAction = actionName;
    return true;
  }

  // Plays a one-shot action (e.g. 'projectile' when firing the gun)
  playAction(actionName) {
    if (!this.playerModel) return false;
    const action = this.getAnimationAction(actionName);
    const usingProceduralRig = !!this.playerModel.userData.qwopRig;
    if (!action && !usingProceduralRig) return false;

    const current = this.playerModel.userData.currentAction;
    this.getAnimationAction(current)?.fadeOut(0.1);
    action?.reset?.().fadeIn(0.1).play();
    this.playerModel.userData.currentAction = actionName;
    this.currentSpecialAction = actionName;

    const mixer = this.playerModel.userData.mixer;
    if (mixer && action) {
      const onFinished = (e) => {
        if (e.action === action) {
          mixer.removeEventListener("finished", onFinished);
          this.currentSpecialAction = null;
        }
      };
      mixer.addEventListener("finished", onFinished);
    } else {
      setTimeout(() => {
        if (this.currentSpecialAction === actionName) {
          this.currentSpecialAction = null;
        }
        if (this.playerModel?.userData?.currentAction === actionName) {
          this.playerModel.userData.currentAction = 'idle';
        }
      }, GANG_BEASTS_ATTACK_DURATION_MS);
    }
    return true;
  }

  applyKnockback({ direction, strength } = {}) {
    if (!direction || !this.playerModel) return;
    const { impulse, profile } = getKnockbackImpulse(direction, strength);
    const { velocity } = getKnockbackMotion(direction, strength);
    if (this.body) {
      this.body.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
      const vel = this.body.linvel();
      this.body.setLinvel({ x: velocity.x, y: vel.y, z: velocity.z }, true);
    }
    this.knockbackVelocity.copy(velocity);
    this.isKnocked = true;
    this.playerModel.userData.isKnocked = true;
    const now = Date.now();
    const recoveryMs = this.playerModel.userData.qwopRig ? GANG_BEASTS_PARALYSIS_MS : profile.recoveryMs;
    this.knockbackEndTime = Math.max(this.knockbackEndTime || 0, now + recoveryMs);
    this.knockbackRestYaw = this.playerModel.rotation.y;
    this.playerModel.userData.attack = null;
    if (this.playerModel.userData.qwopRig) {
      this.playerModel.userData.qwopRig.knockedUntil = this.knockbackEndTime;
      this.playerModel.userData.qwopRig.knockDirection = direction.clone?.() || null;
    }
    const actions = this.playerModel.userData.actions;
    const current = this.playerModel.userData.currentAction;
    const hitAction = actions?.hit;
    this.currentSpecialAction = null;
    if (hitAction) {
      actions[current]?.fadeOut(0.1);
      hitAction.reset().fadeIn(0.1).play();
    }
    this.playerModel.userData.currentAction = 'hit';
  }

  resolveGroundY(x, y, z, options = {}) {
    const {
      includeSolidHit = true,
      reach = NaN, // (set: only ground at or under this height — what's above it is overhead)
      maxRayDistance = 12,
      walkableSlopeDegrees = MAX_WALKABLE_SLOPE_DEGREES,
      fallbackGroundY = Number.isFinite(y) ? y - (PLAYER_HALF_HEIGHT + PLAYER_RADIUS) : 0,
      excludedColliderHandles = null
    } = options;

    const metadata = {
      surfaceType: 'terrain',
      slopeDegrees: 0,
      walkable: true
    };

    let terrainHeight = Number.isFinite(this.groundOverrideY) ? this.groundOverrideY : NaN;
    if (!Number.isFinite(terrainHeight)) {
      terrainHeight = Number.isFinite(reach) ? getTerrainLayersAt(x, z, reach).below : getTerrainHeight(x, z);
    }
    if (!Number.isFinite(terrainHeight)) {
      terrainHeight = fallbackGroundY;
      metadata.surfaceType = 'fallback';
    }

    let groundY = terrainHeight;
    const world = window.rapierWorld;
    if (includeSolidHit && world && !Number.isFinite(this.groundOverrideY)) {
      const ray = new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 });
      const blockedColliderHandles = new Set();
      if (this.body && typeof this.body.numColliders === 'function' && typeof this.body.collider === 'function') {
        const colliderCount = this.body.numColliders();
        for (let i = 0; i < colliderCount; i += 1) {
          const collider = this.body.collider(i);
          if (typeof collider?.handle === 'number') {
            blockedColliderHandles.add(collider.handle);
          }
        }
      }
      if (excludedColliderHandles) {
        const handles = Array.isArray(excludedColliderHandles)
          ? excludedColliderHandles
          : Array.from(excludedColliderHandles);
        handles.forEach((handle) => {
          if (typeof handle === 'number') {
            blockedColliderHandles.add(handle);
          }
        });
      }
      const excludeSelfCollider = blockedColliderHandles.size
        ? (collider) => !blockedColliderHandles.has(collider?.handle)
        : undefined;
      const rayHit = world.castRayAndGetNormal
        ? world.castRayAndGetNormal(
          ray,
          maxRayDistance,
          true,
          undefined,
          undefined,
          undefined,
          undefined,
          excludeSelfCollider
        )
        : null;
      const simpleHit = rayHit
        ? null
        : world.castRay(
          ray,
          maxRayDistance,
          true,
          undefined,
          undefined,
          undefined,
          undefined,
          excludeSelfCollider
        );
      const hitDistance = rayHit?.toi ?? rayHit?.timeOfImpact ?? simpleHit?.toi ?? simpleHit?.timeOfImpact;
      if (Number.isFinite(hitDistance)) {
        const hitY = y - hitDistance;
        if (hitY > groundY) {
          groundY = hitY;
          metadata.surfaceType = 'solid';
        }
      }

      const normal = rayHit?.normal;
      if (normal && Number.isFinite(normal.y)) {
        const upDot = Math.min(Math.max(normal.y, -1), 1);
        metadata.slopeDegrees = THREE.MathUtils.radToDeg(Math.acos(upDot));
      }
    }

    if (!Number.isFinite(groundY)) {
      groundY = fallbackGroundY;
      metadata.surfaceType = 'fallback';
    }

    metadata.walkable = metadata.slopeDegrees <= walkableSlopeDegrees;

    return {
      groundY,
      terrainHeight,
      metadata
    };
  }

  // Height of the ground (map only) at x, z for the player: where they'd stand there, or the
  // top of a wall in the way (higher than CLIMB_CONFIG.minRise over the feet). Something
  // overhead they fit under (a bridge, a roof overhang — WALK_UNDER_CLEARANCE) isn't a wall.
  _groundHeightAt(x, z) {
    if (Number.isFinite(this.groundOverrideY)) return this.groundOverrideY;
    const reach = this.playerY + CLIMB_CONFIG.minRise;
    const { below, above, onSurface, aboveSolid } = getTerrainLayersAt(x, z, reach);
    if (!Number.isFinite(above)) return below;
    if (onSurface && !aboveSolid && above - below >= WALK_UNDER_CLEARANCE) {
      const probeY = this.playerY + WALL_PROBE_HEIGHT;
      if (!isMapWallBetween(this.playerX, probeY, this.playerZ, x, z)) return below;
    }
    return above;
  }

  // Third-person camera under a bridge / an overhang the player stands under: kept below it
  _keepCameraUnder() {
    const feet = this.playerY;
    const reach = feet + CLIMB_CONFIG.minRise;
    if (!Number.isFinite(getTerrainLayersAt(this.playerX, this.playerZ, reach).above)) return;
    const cam = this.camera.position;
    const ceiling = getTerrainLayersAt(cam.x, cam.z, reach).above;
    if (!Number.isFinite(ceiling)) return;
    const maxY = Math.max(feet + CAMERA_UNDER_MIN_HEIGHT, ceiling - CAMERA_UNDER_GAP);
    if (cam.y > maxY) cam.y = maxY;
  }

  /**
   * Where the player floats swimming at x, z over ground `groundY` (null: not deep enough —
   * wading / dry, or riding / held still). SWIM_CONFIG.
   */
  swimSurfaceY(x, z, groundY) {
    if (typeof this.swimLevel !== 'function' || this.holdStill || this.ride || !Number.isFinite(groundY)) return null;
    const level = this.swimLevel(x, z);
    if (!Number.isFinite(level)) return null;
    const cfg = SWIM_CONFIG;
    const h = glbCharacterConfig.heightScaleByUrl[this.playerModel?.userData?.qwopRig?.characterUrl] ?? 1;
    if (level - groundY < cfg.inWater * h) return null;   // (standing on something over the water)
    const depthRaw = typeof this.swimDepth === 'function' ? this.swimDepth(x, z) : level - groundY;
    const depth = Number.isFinite(depthRaw) ? depthRaw : 1e3;
    if (depth <= (this.isSwimming ? cfg.exitDepth : cfg.enterDepth) * h) return null;
    const sink = (this.swimMoving ? cfg.swimSink : cfg.treadSink) * h + (this.swimSinkExtra || 0);
    return Math.max(level - depth, level - sink);
  }

  get isClimbing() {
    return !!this._climb || (!!this._surface && !this._surface.standing);
  }

  /**
   * Dodge roll toward a screen-space swipe (dx right, dy down, any units): up = away from the
   * camera, sideways = strafe. Moves ROLL_CONFIG.distance over ROLL_CONFIG.duration with the
   * body turned toward the roll; other movement input is ignored meanwhile. The caller plays
   * the clip. Returns false when it can't roll now.
   */
  startRoll(dx, dy) {
    if (this._roll || this._climb || this._surface || this.holdStill || this.isSwimming || window.phoneSwordAirborne) return false;
    const len = Math.hypot(dx, dy);
    if (!(len > 1e-6)) return false;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 1e-8) forward.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const dir = forward.multiplyScalar(-dy / len).addScaledVector(right, dx / len).normalize();
    this._roll = { dirX: dir.x, dirZ: dir.z, yaw: Math.atan2(dir.x, dir.z), t: 0, moving: true };
    return true;
  }

  get isRolling() {
    return !!this._roll;
  }

  cancelRoll() {
    this._roll = null;
  }

  // This frame's roll step (m along the roll), easing in and out; ends the roll when done
  _rollStep(deltaSeconds) {
    const roll = this._roll;
    const { distance, duration } = ROLL_CONFIG;
    const t0 = roll.t / duration;
    roll.t = Math.min(duration, roll.t + deltaSeconds);
    const t1 = roll.t / duration;
    if (roll.t >= duration) this._roll = null;
    if (!roll.moving) return 0;
    // ∫ of sin(πt): the distance covered from t0 to t1
    return distance * (Math.cos(Math.PI * t0) - Math.cos(Math.PI * t1)) / 2;
  }

  cancelClimb() {
    this._climb = null;
    this._climbFall = null;
  }

  // The jump code (bootstrapGameApp.js) put the player back on the ground: the drift off a
  // wall is over
  landed() {
    this._climbFall = null;
  }

  // Ground ahead of the feet that rises more than CLIMB_CONFIG.minRise: a wall
  _isWallAt(x, z) {
    const y = this._groundHeightAt(x, z);
    return Number.isFinite(y) && y - this.playerY > CLIMB_CONFIG.minRise;
  }

  // A walking step that isn't a climb: stops at a wall (sliding along it on the free axis)
  // instead of popping on top of it. In the air too (a wall is ground more than minRise over
  // the feet as they are now, so a jump still lands on a ledge it clears): drifting through a
  // wall in the air left the player inside a building, standing on nothing to be seen.
  // Returns false when the wall stopped the step altogether.
  _walkStep(stepX, stepZ) {
    if (Math.hypot(stepX, stepZ) < 1e-6) return true;
    // (tree trunks: slides round them — straight at one, steps round it)
    ({ x: stepX, z: stepZ } = slideStep(this.playerX, this.playerZ, this.playerY, stepX, stepZ, TRUNK_PLAYER_RADIUS));
    const lead = CLIMB_CONFIG.wallLead;
    const blocked = (dx, dz) => {
      const l = Math.hypot(dx, dz);
      return l > 1e-6 && this._isWallAt(this.playerX + dx + (dx / l) * lead, this.playerZ + dz + (dz / l) * lead);
    };
    if (blocked(stepX, stepZ)) {
      if (!blocked(stepX, 0)) stepZ = 0;
      else if (!blocked(0, stepZ)) stepX = 0;
      else return false;
    }
    this.playerX += stepX;
    this.playerZ += stepZ;
    return true;
  }

  // Wall climbing (CLIMB_CONFIG). Returns true when it owns this frame's movement.
  // autoWalk: the input includes the auto-walk (it climbs whatever it walks into).
  _updateClimb(movement, deltaSeconds, autoWalk = false) {
    const cfg = CLIMB_CONFIG;
    let climb = this._climb;
    if (climb && (window.phoneSwordAirborne ||
        Math.hypot(this.playerX - climb.x, this.playerZ - climb.z) > cfg.maxAnchorDrift)) {
      // Jumped, blasted or carried away from the wall
      this._climb = climb = null;
    }

    if (!climb) {
      if (this.noClimb || window.phoneSwordAirborne || movement.lengthSq() < 1e-6) return false;
      const dirX = movement.x / movement.length();
      const dirZ = movement.z / movement.length();
      if (!autoWalk) {
        // Head on only: walking the way the player faces (not backwards / sideways)…
        if (dirX * Math.sin(this.yaw) + dirZ * Math.cos(this.yaw) < cfg.headOnDot) return false;
      }
      const aheadY = this._groundHeightAt(this.playerX + dirX * cfg.probeDist, this.playerZ + dirZ * cfg.probeDist);
      if (!Number.isFinite(aheadY) || aheadY - this.playerY <= cfg.minRise) return false;
      if (!autoWalk) {
        // …and square on to the wall (not glancing along it)
        const a = cfg.sideProbeAngle;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        for (const s of [1, -1]) {
          const px = dirX * ca - dirZ * sa * s;
          const pz = dirZ * ca + dirX * sa * s;
          if (!this._isWallAt(this.playerX + px * cfg.probeDist, this.playerZ + pz * cfg.probeDist)) return false;
        }
      }
      this._climb = climb = { x: this.playerX, z: this.playerZ, dirX, dirZ, topY: aheadY };
      this._climbFall = null;
    }

    // Every stick direction does something: toward the wall or sideways climbs, away jumps off
    const mag = Math.min(1, movement.length());
    const along = movement.x * climb.dirX + movement.z * climb.dirZ;
    const upMin = Math.cos(THREE.MathUtils.degToRad(cfg.upMaxAngleDeg)) * mag;
    this.playerX = climb.x;
    this.playerZ = climb.z;
    this._climbMoving = false;
    if (mag > cfg.inputThreshold && along >= upMin) {
      this._climbMoving = true; // (the climb clip only plays while this is on — playerModel.js)
      this.playerY += cfg.speed * mag * deltaSeconds;
      if (this.playerY >= climb.topY) {
        const topX = climb.x + climb.dirX * (cfg.probeDist + cfg.topStep);
        const topZ = climb.z + climb.dirZ * (cfg.probeDist + cfg.topStep);
        const topY = this._groundHeightAt(topX, topZ);
        if (Number.isFinite(topY) && topY - this.playerY > cfg.minRise) {
          // Another, higher wall above: keep climbing
          climb.topY = topY;
        } else {
          this._climb = null;
          this.playerX = topX;
          this.playerZ = topZ;
          if (Number.isFinite(topY)) this.playerY = Math.max(this.playerY, topY);
        }
      }
    } else if (mag > cfg.inputThreshold) {
      // Jump off backward (falls with the game's jump gravity, no climbing back down)
      this._climb = null;
      this._climbFall = { x: -climb.dirX * cfg.jumpOffSpeed, z: -climb.dirZ * cfg.jumpOffSpeed, left: cfg.jumpOffDriftS };
      if (typeof this.onClimbJumpOff === 'function') {
        this.onClimbJumpOff();
      } else {
        this._climbFall = null;
        this.playerY = this._groundHeightAt(this.playerX, this.playerZ);
      }
    }
    return true;
  }

  // Auto-walk (Showdown path, duel walk-in): move by (dx, dz) metres on the next
  // processMovement, through the same ground / wall-climb handling as manual movement
  queueAutoMove(dx, dz) {
    if (!Number.isFinite(dx) || !Number.isFinite(dz)) return;
    const m = this._autoMove || (this._autoMove = { x: 0, z: 0 });
    m.x += dx;
    m.z += dz;
  }

  /** A step this frame that only walks (stops at / slides along walls, never climbs) — backing off. */
  queueStepMove(dx, dz) {
    if (!Number.isFinite(dx) || !Number.isFinite(dz)) return;
    const m = this._stepMove || (this._stepMove = { x: 0, z: 0 });
    m.x += dx;
    m.z += dz;
  }

  processMovement() {
    if (!this.enabled) {
      this._autoMove = null;
      this._stepMove = null;
      return;
    }

    // Simple direct position movement — no physics, no gravity, no collider
    {
      // Build move direction from WASD or joystick (on-screen, or the phone-sword page's
      // remote joystick, which also drives desktop)
      const moveDirection = new THREE.Vector3(0, 0, 0);
      const useJoystick = this.isMobile || this.joystickForce > 0.1;
      if (useJoystick) {
        if (this.joystickForce > 0.1) {
          const cameraForward = new THREE.Vector3();
          this.camera.getWorldDirection(cameraForward);
          cameraForward.y = 0;
          cameraForward.normalize();
          const cameraRight = new THREE.Vector3().crossVectors(cameraForward, new THREE.Vector3(0, 1, 0)).normalize();
          const dx = Math.cos(this.joystickAngle);
          const dz = Math.sin(this.joystickAngle);
          moveDirection.addScaledVector(cameraForward, dz * this.joystickForce);
          moveDirection.addScaledVector(cameraRight, dx * this.joystickForce);
        }
      } else {
        if (this.keysPressed.has("w")) moveDirection.z = 1;
        if (this.keysPressed.has("s")) moveDirection.z = -1;
        if (this.keysPressed.has("a")) moveDirection.x = 1;
        if (this.keysPressed.has("d")) moveDirection.x = -1;
      }

      if (useJoystick) {
        const f = this.joystickForce > 0.1 ? this.joystickForce : 0;
        this.stickInput.fwd = Math.sin(this.joystickAngle) * f;
        this.stickInput.right = Math.cos(this.joystickAngle) * f;
      } else {
        this.stickInput.fwd = moveDirection.z;
        this.stickInput.right = -moveDirection.x;
      }

      const cameraDirection = new THREE.Vector3();
      this.camera.getWorldDirection(cameraDirection);
      cameraDirection.y = 0;
      cameraDirection.normalize();
      const rightVector = new THREE.Vector3().crossVectors(this.camera.up, cameraDirection).normalize();

      const movement = new THREE.Vector3();
      if (!useJoystick) {
        if (moveDirection.z !== 0) movement.add(cameraDirection.clone().multiplyScalar(moveDirection.z));
        if (moveDirection.x !== 0) movement.add(rightVector.clone().multiplyScalar(moveDirection.x));
        if (movement.length() > 0) movement.normalize();
      } else {
        movement.copy(moveDirection);
      }
      if (this.holdStill || this.swimLocked) movement.set(0, 0, 0);

      const deltaSeconds = Number.isFinite(this.deltaSeconds) && this.deltaSeconds > 0
        ? this.deltaSeconds
        : 0.016;
      const speed = CHARACTER_MOVEMENT.walkSpeed * 1.05 * (this.moveSpeedScale ?? 1)
        * (this.isSwimming ? SWIM_CONFIG.speedScale * (this.swimSpeedBoost || 1) : 1);

      // Auto-walk counts as full forward input along its direction for wall climbing
      const autoMove = this.holdStill || this.swimLocked ? null : this._autoMove;
      this._autoMove = null;
      const stepMove = this.holdStill || this.swimLocked ? null : this._stepMove;
      this._stepMove = null;
      let autoLen = autoMove ? Math.hypot(autoMove.x, autoMove.z) : 0;
      let climbInput = movement;
      if (autoLen > 1e-6) {
        climbInput = movement.clone();
        climbInput.x += autoMove.x / autoLen;
        climbInput.z += autoMove.z / autoLen;
        if (climbInput.length() > 1) climbInput.normalize();
      }

      const roll = this._roll;
      if (roll) {
        // Rolling: the roll alone moves the player (no walking, auto-walk or climbing)
        movement.set(0, 0, 0);
        autoLen = 0;
        climbInput = movement;
        const step = this._rollStep(deltaSeconds);
        if (step > 0) {
          // Stops short of a wall instead of popping on top of it
          const cfg = CLIMB_CONFIG;
          const aheadY = this._groundHeightAt(this.playerX + roll.dirX * cfg.probeDist, this.playerZ + roll.dirZ * cfg.probeDist);
          if (Number.isFinite(aheadY) && aheadY - this.playerY > cfg.minRise) {
            roll.moving = false;
          } else {
            this.playerX += roll.dirX * step;
            this.playerZ += roll.dirZ * step;
          }
        }
      }

      // (on the giant: its hook places the player — src/characters/giant.js)
      const surf = !roll && !this.holdStill && typeof this.surfaceClimb === 'function'
        ? this.surfaceClimb(this, climbInput, deltaSeconds) : null;
      this._surface = surf;
      if (surf) {
        this._climb = null;
        this.playerX = surf.x;
        this.playerY = surf.y;
        this.playerZ = surf.z;
      }
      const climbHandled = !!surf || (!roll && this._updateClimb(climbInput, deltaSeconds, autoLen > 1e-6));
      if (!climbHandled) {
        this._walkStep(
          movement.x * speed * deltaSeconds + (autoLen > 1e-6 ? autoMove.x : 0),
          movement.z * speed * deltaSeconds + (autoLen > 1e-6 ? autoMove.z : 0)
        );
        if (stepMove && !roll && !this._climb) this._walkStep(stepMove.x, stepMove.z);
      }
      // (never inside a tree trunk — a roll, a climb's drift or a knock that ended up there)
      const outOfTrunk = !surf && pushOutOfObstacles(this.playerX, this.playerZ, this.playerY, TRUNK_PLAYER_RADIUS);
      if (outOfTrunk) {
        this.playerX = outOfTrunk.x;
        this.playerZ = outOfTrunk.z;
      }
      // (a hook that keeps the player inside an area — the pirate ship's deck on a voyage)
      if (!surf && typeof this.positionConstraint === 'function') this.positionConstraint(this);
      if (!surf && typeof this.wallsHook === 'function') this.wallsHook(this);

      let swimming = false;
      if (this.ride && !surf) {
        // (riding Town's broom: it sets the height — no ground snap, no ledge falls)
        if (Number.isFinite(this.ride.y)) this.playerY = this.ride.y;
      } else if (!climbHandled && !window.phoneSwordAirborne) {
        // (under a bridge / an overhang: the ground under it, not the deck — _groundHeightAt)
        const groundY = this._groundHeightAt(this.playerX, this.playerZ);
        const swimY = this.swimSurfaceY(this.playerX, this.playerZ, groundY);
        const swimMoved = Number.isFinite(this._lastStepX)
          ? Math.hypot(this.playerX - this._lastStepX, this.playerZ - this._lastStepZ) : Infinity;
        if (swimY != null && this.playerY - swimY > LEDGE_FALL_MIN_DROP && swimMoved < LEDGE_FALL_MAX_STEP
          && typeof this.onLedgeFall === 'function') {
          // (off a dock / the shore's edge: fall in — the jump code lands at the swim height)
          this.onLedgeFall();
        } else if (swimY != null) {
          // Swimming: float at the surface (eased — coming in from wading / a fall)
          swimming = true;
          const k = 1 - Math.exp(-SWIM_CONFIG.easeRate * Math.min(deltaSeconds, 0.1));
          this.playerY = Number.isFinite(this.playerY) && Math.abs(swimY - this.playerY) < 3
            ? this.playerY + (swimY - this.playerY) * k : swimY;
        } else {
          // Walked off a ledge: fall with the jump gravity (onLedgeFall hook) instead of
          // snapping down. A big jump in position this frame is a teleport (respawn, stage
          // start…) and still snaps.
          const drop = this.playerY - groundY;
          const moved = Number.isFinite(this._lastStepX)
            ? Math.hypot(this.playerX - this._lastStepX, this.playerZ - this._lastStepZ)
            : Infinity;
          if (drop > LEDGE_FALL_MIN_DROP && moved < LEDGE_FALL_MAX_STEP && typeof this.onLedgeFall === 'function') {
            this.onLedgeFall();
          } else if (
            Number.isFinite(this.playerY) && !Number.isFinite(this.groundOverrideY) &&
            moved < LEDGE_FALL_MAX_STEP && Math.abs(groundY - this.playerY) < GROUND_EASE_MAX_STEP
          ) {
            // A small step up / down (a curb, a rock, a bumpy slope): eased instead of a jolt —
            // quick enough that the feet are never far off the ground
            const k = 1 - Math.exp(-GROUND_EASE_RATE * Math.min(deltaSeconds, 0.1));
            this.playerY += (groundY - this.playerY) * k;
            if (Math.abs(groundY - this.playerY) < 0.002) this.playerY = groundY;
          } else {
            this.playerY = groundY;
          }
        }
      }
      this.isSwimming = swimming;
      this.swimMoving = swimming && climbInput.length() > 0;
      if (swimming) {
        // (the body turns toward where they swim; treading water it stays as it was)
        if (this._swimYaw == null) this._swimYaw = this.yaw;
        if (this.swimMoving) {
          let d = Math.atan2(climbInput.x, climbInput.z) - this._swimYaw;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          this._swimYaw += d * (1 - Math.exp(-SWIM_CONFIG.turnRate * Math.min(deltaSeconds, 0.1)));
        }
      } else {
        this._swimYaw = null;
      }
      this._lastStepX = this.playerX;
      this._lastStepZ = this.playerZ;

      const fall = this._climbFall;
      if (fall) {
        // Jumped off a wall: drift backward until landing (or a wall, or jumpOffDriftS — it
        // never carries the player on and on)
        fall.left -= deltaSeconds;
        const stopped = !window.phoneSwordAirborne || !(fall.left > 0) ||
          !this._walkStep(fall.x * deltaSeconds, fall.z * deltaSeconds);
        if (stopped) this._climbFall = null;
      }

      const newX = this.playerX;
      const newY = this.playerY;
      const newZ = this.playerZ;
      const isMovingNow = climbInput.length() > 0;
      // (standing on the giant's head walks; hanging on it climbs)
      this.isMoving = surf ? !!surf.standing && !!surf.moving : isMovingNow && !this._climb && !roll;

      if (this.playerModel) {
        this.playerModel.position.set(newX, newY, newZ);
        // (YXZ: a ride's pitch tips the body about its own sideways axis, then the yaw turns it)
        this.playerModel.rotation.order = 'YXZ';
        this.playerModel.rotation.set(0, surf ? surf.yaw : roll ? roll.yaw : this.ride ? this.ride.yaw
          : swimming && this._swimYaw != null ? this._swimYaw : this.yaw, 0);
        const ridePitch = !surf && !roll && this.ride && Number.isFinite(this.ride.pitch) ? this.ride.pitch : 0;
        // (+ = leaning left, about the body's own forward axis — Town's dive, dragged along)
        const rideRoll = !surf && !roll && this.ride && Number.isFinite(this.ride.roll) ? this.ride.roll : 0;
        if (ridePitch || rideRoll) {
          // Tipped about a point `pivot` m over the feet (it stays put): the feet move instead
          this.playerModel.rotation.x = -ridePitch;
          this.playerModel.rotation.z = -rideRoll;
          const c = Number.isFinite(this.ride.pivot) ? this.ride.pivot : 0;
          // pivot − R·(0, c, 0), R = Ry(yaw)·Rx(−pitch)·Rz(−roll)
          _ridePivot.set(0, c, 0).applyEuler(this.playerModel.rotation);
          this.playerModel.position.x -= _ridePivot.x;
          this.playerModel.position.y += c - _ridePivot.y;
          this.playerModel.position.z -= _ridePivot.z;
        }
        this.playerModel.up.set(0, 1, 0);
        this.camera.up.set(0, 1, 0);

        const newTarget = new THREE.Vector3(newX, newY + 1, newZ);
        if (this.controls) {
          this.controls.target.copy(newTarget);
        }
        if (this.multiplayer && (Math.abs(this.lastPosition.x - newX) > 0.01 || Math.abs(this.lastPosition.z - newZ) > 0.01 || this.isMoving !== this.wasMoving)) {
          this.lastPosition.set(newX, newY, newZ);
          this.wasMoving = this.isMoving;
        }
      } else {
        this.camera.position.set(newX, newY + 1.2, newZ);
      }
      if (this.isMobile && this.controls) {
        this.controls.target.set(newX, newY + 1, newZ);
        this.controls.update();
      } else if (!this.isMobile && this.controls) {
        this.controls.update();
      }
    }
  }
  
  // The camera is placed above from the body's spot before this frame's movement (processMovement
  // runs after it), and the cart / broom place the body after that again — a frame behind, which
  // at speed wobbles with the frame time (the cart jittering back and forth). Called once
  // everything has placed the body: the camera moved along by however far it went since, and
  // the body's springy secondary motion (fluffyCharacter.ts, world space) carried along too.
  followPlayerModel() {
    if (!this._camAnchorSet || !this.playerModel) return;
    this._camAnchorSet = false;
    // (the body's springy secondary motion too — it was stepped before the move, in world space)
    this.playerModel.updateMatrixWorld(true);
    this.playerModel.userData?.qwopRig?.glbCharacter?.fluffy?.followRoot?.();
    const pm = this.playerModel.position;
    const dx = pm.x - this._camAnchor.x, dy = pm.y - this._camAnchor.y, dz = pm.z - this._camAnchor.z;
    if (!Number.isFinite(dx + dy + dz) || dx * dx + dy * dy + dz * dz > 25) return; // (a teleport)
    this.camera.position.x += dx;
    this.camera.position.y += dy;
    this.camera.position.z += dz;
    this.camera.updateMatrixWorld();
  }

  update() {
    if (!this.keys) {
      this.keys = new Set();
      document.addEventListener('keydown', (e) => this.keys.add(e.key));
      document.addEventListener('keyup', (e) => this.keys.delete(e.key));
    }

    const now = performance.now();
    if (!this.lastUpdate) this.lastUpdate = now;
    const delta = (now - this.lastUpdate) / 1000;
    this.lastUpdate = now;
    this.time = (now * 0.01) % 1000; // Use performance.now() for consistent timing
    this.deltaSeconds = delta;

    updateProceduralPlayerRig(this.playerModel, this.keysPressed, delta, {
      swimming: this.diveAnim
        || (this.isSwimming && !this._climb && !this._surface ? (this.swimMoving ? 'swim' : 'tread') : null),
      isMoving: !!this.isMoving && !this._climb && !(this._surface && !this._surface.standing),
      climbing: !!this._climb || (!!this._surface && !this._surface.standing),
      climbMoving: (!!this._climb && !!this._climbMoving) || !!this._surface?.moving
    });

    // Arrow keys turn the camera (or shift the gyro reference while the camera gyro is active)
    const rotateSpeed = CHARACTER_MOVEMENT.turnRate * 3.5;
    if (this.keys.has('ArrowLeft')) {
      if (this.gyroActive) {
        this.gyroCalibYaw = (this.gyroCalibYaw + rotateSpeed) % (2 * Math.PI);
      } else {
        this.yaw += rotateSpeed;
      }
    }
    if (this.keys.has('ArrowRight')) {
      if (this.gyroActive) {
        this.gyroCalibYaw = (this.gyroCalibYaw - rotateSpeed + 2 * Math.PI) % (2 * Math.PI);
      } else {
        this.yaw -= rotateSpeed;
      }
    }

    const maxPitch = Math.PI / 3;   // ~60° upward
    const minPitch = -Math.PI / 8;  // ~30° downward
    // The phone's camera joystick: like the arrow keys, at a rate (eased in — small tilts turn slowly)
    const lookX = this.remoteLook.x;
    const lookY = this.remoteLook.y;
    if ((lookX || lookY) && this.enabled) {
      const dt = Math.min(0.1, delta);
      const yawStep = -lookX * Math.abs(lookX) * REMOTE_LOOK_YAW_RATE * dt;
      const pitchStep = lookY * Math.abs(lookY) * REMOTE_LOOK_PITCH_RATE * dt;
      if (this.gyroActive) {
        this.gyroCalibYaw = (this.gyroCalibYaw + yawStep + 2 * Math.PI) % (2 * Math.PI);
        this.gyroCalibPitch = Math.max(minPitch, Math.min(maxPitch, this.gyroCalibPitch + pitchStep));
      } else {
        this.yaw += yawStep;
        this.pitch = Math.max(minPitch, Math.min(maxPitch, this.pitch + pitchStep));
      }
    }
    if (this.enabled && !this.gyroActive) this._followCamera(delta);
    if (this.keys.has('ArrowUp')) {
      if (this.gyroActive) {
        this.gyroCalibPitch = Math.min(maxPitch, this.gyroCalibPitch + 0.02);
      } else {
        this.pitch = Math.min(maxPitch, this.pitch + 0.02);
      }
    }
    if (this.keys.has('ArrowDown')) {
      if (this.gyroActive) {
        this.gyroCalibPitch = Math.max(minPitch, this.gyroCalibPitch - 0.02);
      } else {
        this.pitch = Math.max(minPitch, this.pitch - 0.02);
      }
    }

    if (Number.isFinite(this.ride?.camPitch)) {
      // (a ride that tips the body — the dive: the camera looks the way it swims)
      const targetPitch = Math.max(-Math.PI / 3, Math.min(Math.PI / 3, this.ride.camPitch));
      this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-GYRO_LERP_SPEED * delta));
    } else if (Number.isFinite(this.weaponAimPitch)) {
      // Phone-aimed gun / shield: the camera tilts with the aim (third person orbits the
      // other way — a lower camera looks up)
      const targetPitch = this.isFirstPersonView
        ? Math.max(-Math.PI / 3, Math.min(Math.PI / 3, this.weaponAimPitch))
        : this.bowAiming
          // (the bow: the crosshair is the aim, so the camera follows all of it)
          ? Math.max(-Math.PI / 4, Math.min(Math.PI / 4, -this.weaponAimPitch))
          : Math.max(-Math.PI / 8, Math.min(Math.PI / 4, -this.weaponAimPitch * WEAPON_AIM_CAMERA_FOLLOW));
      this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-GYRO_LERP_SPEED * delta));
    } else {
      // Gyroscope: smoothly slerp yaw/pitch toward device orientation target
      this._applyGyroUpdate(delta);
    }

    // The bow drawn: eased in over the shoulder (in quicker than out — BOW_CAM_*)
    {
      const target = this.bowAiming ? 1 : 0;
      const span = target > this.bowZoom ? BOW_CAM_ZOOM_IN_S : BOW_CAM_ZOOM_OUT_S;
      const step = Math.min(1, (Number.isFinite(delta) ? delta : 0.016) / span);
      this.bowZoom = target > this.bowZoom ? Math.min(target, this.bowZoom + step) : Math.max(target, this.bowZoom - step);
    }
    const bowEase = this.bowZoom * this.bowZoom * (3 - 2 * this.bowZoom);
    const fovLerpFactor = 1 - Math.exp(-CAMERA_FOV_LERP_SPEED * this.deltaSeconds);
    const targetFov = Math.max(30, this.defaultFov - WEAPON_CAMERA_FOV_DELTA - BOW_CAM_FOV_DELTA * bowEase);
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, fovLerpFactor);
    this.camera.updateProjectionMatrix();

    const lookDirection = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch)
    );
    const { eyeHeight, eyeForward, hideBody, firstPersonOpacity, thirdPersonOpacity } = this.cameraConfig;
    const firstPerson = this.isFirstPersonView;
    // (lower for a smaller character)
    const heightScale = characterCameraHeight(this.playerModel?.userData?.qwopRig?.characterUrl);
    if (firstPerson) {
      // First-person view: camera at the player's eyes, looking in the yaw/pitch direction
      const eyePosition = this.playerModel.position.clone().add(new THREE.Vector3(
        Math.sin(this.yaw) * eyeForward,
        eyeHeight * heightScale,
        Math.cos(this.yaw) * eyeForward
      ));
      this.camera.position.copy(eyePosition);
      this.camera.lookAt(eyePosition.clone().add(lookDirection));
    } else {
      // Normal view: orbit the look point using yaw + pitch
      // (the bow drawn: lower, closer and off to the right — over the shoulder)
      const lookHeight = THREE.MathUtils.lerp(DEFAULT_CAMERA_LOOK_HEIGHT, BOW_CAM_LOOK_HEIGHT, bowEase);
      const side = BOW_CAM_SIDE * bowEase * heightScale;
      const lookPoint = this.playerModel.position.clone().add(new THREE.Vector3(
        -Math.cos(this.yaw) * side, lookHeight * heightScale, Math.sin(this.yaw) * side
      ));
      const pitchClamped = Math.max(-Math.PI / 3, Math.min(Math.PI / 3, this.pitch));
      // (further back on the broom, the faster it flies — broom.js `ride.camDist`)
      const camDistance = THREE.MathUtils.lerp(DEFAULT_CAMERA_DISTANCE, BOW_CAM_DISTANCE, bowEase)
        + (Number.isFinite(this.ride?.camDist) ? this.ride.camDist : 0);
      const horizontalDist = camDistance * Math.cos(pitchClamped);
      const verticalOffset = DEFAULT_CAMERA_RAISE + camDistance * Math.sin(pitchClamped);
      this.camera.position.set(
        lookPoint.x - Math.sin(this.yaw) * horizontalDist,
        lookPoint.y + verticalOffset,
        lookPoint.z - Math.cos(this.yaw) * horizontalDist
      );
      this._keepCameraUnder();
      this.camera.lookAt(lookPoint);
    }
    // (where the body was when the camera was placed — followPlayerModel)
    if (!this._camAnchor) this._camAnchor = new THREE.Vector3();
    this._camAnchor.copy(this.playerModel.position);
    this._camAnchorSet = true;
    if (this.playerModel) {
      // Hiding / fading touches the body only: floating hands/arms and the sword are direct
      // playerGroup children
      const opacity = firstPerson ? (hideBody ? 0 : firstPersonOpacity) : thirdPersonOpacity;
      const bodyRoot = this.playerModel.userData?.qwopRig?.bodyRoot;
      if (bodyRoot) {
        bodyRoot.visible = opacity > 0.001;
        if (bodyRoot.visible) this._applyBodyOpacity(bodyRoot, opacity);
      } else {
        this.playerModel.visible = opacity > 0.001;
      }
    }

    if (this.playerModel && this.playerModel.userData.mixer) {
      this.playerModel.userData.mixer.update(delta);
    }

    if (this.enabled) {
      this.processMovement();
    }

    const hasGun = !!this.getEquippedGun();
    if (hasGun !== this.lastHasGun) {
      this.updateAmmoUI(hasGun);
    }
  }

  getWeapons() {
    const weapons = Object.values(appContext.entities.weapons || window.weapons || {}).filter(Boolean);
    const pickups = Array.isArray(window.weaponPickups) ? window.weaponPickups : [];
    return weapons.concat(pickups);
  }

  getEquippedWeapon(hand = 'right') {
    return this.getWeapons().find(weapon => weapon.holder === this && (hand === 'left' ? weapon.hand === 'left' : weapon.hand !== 'left')) || null;
  }

  getEquippedGun(hand = 'right') {
    return this.getWeapons().find(
      weapon => weapon.holder === this
        && (hand === 'left' ? weapon.hand === 'left' : weapon.hand !== 'left')
        && weapon.type === 'gun'
    ) || null;
  }

  /**
   * Trigger a jump action programmatically.
   * Useful for alternative input methods like voice commands.
   */

  /**
   * Trigger a projectile fire action programmatically.
   * Useful for alternative input methods like voice commands.
   */

  /**
   * Process fist state for one MediaPipe tracking slot.
   * trackingSlot 'left' corresponds to the in-game RIGHT hand (and vice versa)
   * because the back-camera swaps the slots.
   */

  canFireProjectile(hand = 'right') {
    const gun = this.getEquippedGun(hand);
    if (!gun || !this.playerModel) return false;
    return this.ammo > 0;
  }

  consumeAmmo() {
    if (this.ammo <= 0) return false;
    this.setAmmo(this.ammo - 1);
    return true;
  }

  attemptFireProjectile() {
    return this.attemptFireProjectileForHand('right');
  }

  attemptFireProjectileForHand(hand = 'right') {
    if (!this.canFireProjectile(hand)) return false;
    const direction = this.getAimDirection();
    const position = this.getProjectileSpawnPosition(direction);

    this.consumeAmmo();
    // Single-player modes have no multiplayer connection
    const shooterId = this.multiplayer?.getId?.() ?? 'local';
    if (this.multiplayer) {
      const payload = {
        type: 'projectile',
        id: shooterId,
        position: position.toArray(),
        direction: direction.toArray()
      };
      if (this.sendProjectile) this.sendProjectile(payload);
      else this.multiplayer.send?.(payload);
    }

    this.playAction('projectile');
    this.spawnProjectile(this.scene, this.projectiles, position, direction, shooterId, arrowShotOptions());
    return true;
  }

  /**
   * Where the crosshair (the middle of the screen) points: the first map surface along the
   * camera's centre ray from the player's depth on (bowAimHit = true), else a point
   * BOW_AIM_MAX_DIST out.
   * Worked out once a frame.
   */
  getBowAimPoint(out = new THREE.Vector3()) {
    const frame = this.renderer?.info?.render?.frame ?? -2;
    if (frame !== this._bowAimFrame || frame < 0) {
      this._bowAimFrame = frame;
      const cam = this.camera;
      cam.updateMatrixWorld();
      const origin = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
      const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion())).normalize();
      // (from the player's depth on: nothing between the camera and the player counts)
      const toPlayer = this.playerModel ? this.playerModel.position.clone().sub(origin).dot(dir) : 0;
      const start = origin.clone().addScaledVector(dir, Math.max(0, toPlayer - BOW_AIM_BEHIND));
      const end = origin.clone().addScaledVector(dir, Math.max(0, toPlayer) + BOW_AIM_MAX_DIST);
      const hit = raycastMapSegment(start, end);
      this.bowAimHit = !!hit;
      this._bowAimPoint.copy(hit ? hit.point : end);
    }
    return out.copy(this._bowAimPoint);
  }

  /**
   * Looses an arrow from `from` along `direction` (normalised), as fast as the bow was drawn
   * (`power` 0 … 1). Uses an arrow (ammo); false with none left.
   */
  fireArrow(power, from, direction) {
    if (!this.canFireProjectile('right')) return false;
    const speed = THREE.MathUtils.lerp(ARROW_SPEED_MIN, ARROW_SPEED_MAX, THREE.MathUtils.clamp(power, 0, 1));
    const position = from.clone();
    this.consumeAmmo();
    const shooterId = this.multiplayer?.getId?.() ?? 'local';
    if (this.multiplayer) {
      const payload = {
        type: 'projectile',
        id: shooterId,
        position: position.toArray(),
        direction: direction.toArray(),
        weapon: 'bow',
        speed
      };
      if (this.sendProjectile) this.sendProjectile(payload);
      else this.multiplayer.send?.(payload);
    }
    this.spawnProjectile(this.scene, this.projectiles, position, direction.clone(), shooterId, arrowShotOptions({ speed }));
    return true;
  }

  getAimDirection() {
    if (Number.isFinite(this.weaponAimPitch)) {
      const p = this.weaponAimPitch;
      return new THREE.Vector3(Math.sin(this.yaw) * Math.cos(p), Math.sin(p), Math.cos(this.yaw) * Math.cos(p));
    }
    const sourceQuaternion = this.camera?.quaternion ?? this.playerModel.quaternion;
    // Camera looks down its -Z axis, so (0,0,-1) is the actual forward direction.
    return new THREE.Vector3(0, 0, -1).applyQuaternion(sourceQuaternion).normalize();
  }

  getProjectileSpawnPosition(direction) {
    const gun = this.getEquippedGun();
    const offsetDistance = 0.6;
    const normalizedDirection = direction.clone().normalize();

    const activeGunMesh = gun?.useHeldMeshWhenHeld && gun?.heldMesh
      ? gun.heldMesh
      : gun?.mesh;

    if (activeGunMesh) {
      const gunPosition = new THREE.Vector3();
      activeGunMesh.getWorldPosition(gunPosition);
      return gunPosition.add(normalizedDirection.clone().multiplyScalar(offsetDistance));
    }

    return this.playerModel.position
      .clone()
      .add(new THREE.Vector3(0, 0.7, 0))
      .add(normalizedDirection.clone().multiplyScalar(offsetDistance));
  }

  setAmmo(value, label = this.ammoLabel, icon = this.ammoIcon) {
    const nextAmmo = Math.max(0, Math.floor(value));
    if (label) {
      this.ammoLabel = label;
    }
    if (icon) {
      this.ammoIcon = icon;
      if (this.ammoIconEl) {
        this.ammoIconEl.textContent = icon;
      }
    }
    if (nextAmmo === this.ammo) return;
    this.ammo = nextAmmo;
    this.updateAmmoUI(!!this.getEquippedGun());
    this.onAmmoChange?.(this.ammo);
  }

  updateAmmoUI(hasGun = !!this.getEquippedGun()) {
    if (this.ammoCountEl && this.lastAmmoValue !== this.ammo) {
      this.ammoCountEl.textContent = `${this.ammo}`;
      this.lastAmmoValue = this.ammo;
    }

    if (this.ammoContainerEl) {
      // Hide completely unless a gun is equipped
      if (this.lastHasGun !== hasGun) {
        this.ammoContainerEl.classList.toggle('hidden', !hasGun);
      }

      const isEmpty = this.ammo === 0;
      if (this.lastAmmoEmpty !== isEmpty) {
        this.ammoContainerEl.classList.toggle('empty', isEmpty);
        this.lastAmmoEmpty = isEmpty;
      }
    }

    this.lastHasGun = hasGun;
  }

}
