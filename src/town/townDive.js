// Town: diving under water. Swimming at the surface (PlayerControls SWIM_CONFIG), the Dive
// button (held — the on-screen one, the phone's, or Space) takes the player under: while it's
// held they swim the way they face (yaw + pitch — the body tipped nose down / up), playing the
// Swimming clip; let go, they hover where they are treading water, only turning. What they face:
// the phone's gyro like the bow / bomb aim — its turn turns them (an amplified offset, plus a
// steady turn while it's held turned past a dead zone) and its tip tips them forward / back
// (from START_PITCH, nose down a little, at the dive's start) — or, without a gyro, the stick /
// WASD (up = nose down, sideways = turn). The camera follows behind, looking the way they swim.
// Coming back up to the surface (or into water too shallow to be under) ends the dive and the
// normal surface swim takes over; so does a room, going down or leaving Town. Running out of
// breath under water (bootstrapGameApp.js — the swim energy bar drains under water too,
// DIVE_DRAIN×, unless an air bubble's over the head) stops the swim and sinks them from where
// they are (DROWN_SINK) until the fade washes them ashore.
//
// Under the surface the camera sees blue: fog + a blue background (scene.fog is set once, far
// off, when this is made, so turning it on doesn't recompile every material), a CSS tint
// (`.underwater-tint`), a fish or two swimming by now and then (koi_fish.glb — fishModels.js; rarely
// a golden one — DIVE_GOLD_CHANCE, golden_fish.glb)
// and bubbles rising from the player. Now and then a vent on the bottom nearby sends up big air
// bubbles (AIR_*): swum into, one pops and gives breath back (ctx.onAirBubble — the swim bar).
//
// The bow under water: with a bow and an arrow, holding the Bow button while under stops the
// swim — they tread water (the Treading Water clip with the arms on the IK, holding the bow) and
// the gyro (or the stick) aims it as it steers the dive, the camera looking the way they aim. Let
// go and the arrow flies on a string (`shoot`): slowed by the water, it's pulled back to them when
// it misses (past STRING_LEN, too slow, the bottom or the surface) — the arrow comes back, none
// used up. One that hits a fish sticks in it: the fish tries to swim off on the line, and the
// fishing reel comes up (townFishing.js `setExtReel` — the on-screen reel, R, or the phone's) to
// wind it in; brought within HOOK_LAND_DIST it's landed (+fish, `onCatch`); left unreeled for
// HOOK_FREE_S it shakes free. The dive ending (the surface, out of breath…) cuts the line.
//
// A job's fish (the fisher's dive — beats/dive.js): spawnQuestFish({ id, x, y, z, len, golden })
// puts one there that stays — wandering round its spot (QUEST_FISH_R), not swimming off or
// counted among the passers-by — until it's speared and landed (onCatch(len, { id, golden })) or
// the job clears it (clearQuestFish); one that shakes free / is cut off is gone (hasQuestFish → false:
// the job puts another).
//
// The jaguar shark (diveShark.js): now and then one crosses their view out in the murk and charges
// in — three charges (a bite each that lands — ctx.onBite) and it's off. An arrow on its string hitting it first sticks: it bolts, and
// the player's dragged along behind on the string (`towed` — kept within the string's length of
// the arrow, turned to face it, both hands on the string) till it snaps (ctx.onSnap).
// At night the octopus (diveOctopus.js) comes instead now and then: it swims in to just off them
// and attacks with its tentacles (ctx.onOctopusStrike) — a few times, then it's off; an arrow in
// it first and it drags them off behind it the shark's way (the speared one: `shot.tower`).
//
// Dragged along (the speared shark / octopus, or a grabbed fish): the Swimming clip with both
// arms on the IK ('swimAim'), the hands on the string (or round the fish); the phone's tilt / turn
// (or the stick) steers the shark / the fish — it veers that way and the body leans into it
// (`ride.roll`); the phone tipped up / down (or the stick forward / back) points it up / down. The string's tied in toward the shark's / octopus's back (`tailLocal`).
//
// Grabbing a fish: under water within GRAB_DIST of one, the town's interact bar offers 🐟 Grab
// (`grabActs` — townActs.js): both hands close round it and it bolts, pulling them along behind
// it (GRAB_SPEED, tiring, weaving — steered like the shark) for GRAB_S, then it wriggles free and
// swims off (or ✋ Let go). Steered (it only turns back from shallows on its own when it isn't)
// into water under GRAB_LAND_DEPTH — onto the shore — it's caught (ctx.onCatch, like a speared one).
// The shark steered aground lets go of the string and lies on the shore a while (diveShark.js
// `beached` → ctx.onSharkBeached). The octopus can't be steered (no `steerable`).
//
// The controls side: PlayerControls.ride { y, yaw, pitch, roll, pivot, camPitch } + holdStill (like
// the broom), `diveAnim` for the clip (src/controls/controls.js).

import * as THREE from 'three';
import { createGoldenFishMesh, createKoiFishMesh } from '../items/fishModels.js';
import { createDiveShark } from './diveShark.js';
import { createDiveOctopus } from './diveOctopus.js';
import { SEA_CREATURES, KOI_WEIGHT, KOI_DEEP_WEIGHT, BOTTOM_NEAR, HAMMERHEAD, creatureWeight, preloadSeaCreatures, isSeaCreatureReady, createSeaCreature } from './diveCreatures.js';

// ── Movement ──
const SWIM_SPEED = 2.4;         // m/s holding Dive
const ACCEL = 3.5;              // 1/s the speed eases up to it
const STOP_RATE = 3;            // 1/s it eases to a stop let go
const START_PITCH = -0.55;      // rad (nose down) at the dive's start, the phone held as it was
const PITCH_MAX = 1.3;          // rad either way (~75°)
// Reeling in a speared fish: both hands on the string (× the character's height scale)
const REEL_CHEST_Y = 0.68;      // m over the feet the hands pull toward
const REEL_HAND_MID = 0.3;      // m out from the chest, on average
const REEL_HAND_SWING = 0.1;    // m each hand reaches past / pulls back of that
const REEL_HAND_GAP = 0.045;    // m the hands sit apart, side to side
const REEL_HAND_SWAPS = 2;      // hand-over-hand swaps a turn of the reel
const PIVOT = 0.5;              // m over the feet the body tips about (× the character's height scale)
const BOTTOM_CLEAR = 0.45;      // m the body's middle keeps over the bottom
const SURFACE_UNDER = 0.35;     // m under the surface the body's middle keeps while under
const SURFACE_EXIT_S = 0.6;     // s into a dive before coming back up can end it
const MAX_DEPTH = 40;           // m (off the map's ground: the bottom's taken as this deep)
const DIVE_FLOOR_DEPTH = 90;    // m: the deepest a dive goes over real ground (the underwater pack's trench ≈ 76 m)
const START_PUSH = 1.2;         // m/s down at the start (a duck under even before moving)
const DROWN_SINK = 0.8;         // m/s out of breath under water: sinking from where they are
// ── Gyro (as _updateWeaponGyroAim in bootstrapGameApp.js) ──
const YAW_GAIN = 2.2;
const YAW_OFFSET_MAX = THREE.MathUtils.degToRad(45);
const TURN_DEADZONE = THREE.MathUtils.degToRad(8);
const TURN_RATE = 6;            // rad/s per radian past the dead zone
const TURN_RATE_MAX = 3;        // rad/s
const PITCH_GAIN = 2.2;
const GYRO_SMOOTH = 14;         // 1/s
// ── The stick (no gyro) ──
const STICK_TURN = 1.8;         // rad/s full over
const STICK_PITCH = 1.2;        // rad/s full over
// ── Camera ──
const CAM_PITCH_SHARE = 0.85;   // the camera's pitch × the body's (behind and above it diving down)
const CAM_GROUND_CLEAR = 0.4;   // m the camera keeps over the bottom
const CAM_SURFACE_UNDER = 0.15; // m the camera keeps under the surface while the player's under
const TREAD_PITCH_SHARE = 0.5;  // treading still the upright clip is tipped this × as far
const AIM_PITCH_SHARE = 0.2;    // the bow drawn: the body this × (the arms do the rest)

// ── Under water: the look ──
const FOG_NEAR = 1.5;
const FOG_FAR = 30;
// The golden elixir drunk (ctx.speedScale > 1): clearer still, eased in / out over CLEAR_EASE_S
const FOG_CLEAR_NEAR = 4;
const FOG_CLEAR_FAR = 48;
const CLEAR_EASE_S = 1.2;
const DAY_COLOR = new THREE.Color(0x1f6f8b);
const NIGHT_COLOR = new THREE.Color(0x05172a);
const FISH_MAX = 3;
// (swimming faster than SWIM_SPEED — Town's golden elixir: fish turn up ahead of the player, in
// the way they're going, more of them and sooner — else they're left behind before they're seen)
const FISH_FAST = 1.2;          // × SWIM_SPEED: this fast counts
const FISH_FAST_MAX = 5;
const FISH_AHEAD_SPREAD = 0.7;  // rad either side of the heading
const FISH_AHEAD_LEAD_S = 0.8;  // s of swimming farther out than FISH_NEAR they turn up (in FISH_GONE_DIST)
const FISH_EVERY_S = [3, 7];    // s between fish turning up (random in this range)
const FISH_NEAR = [3.5, 7];       // m from the player they turn up
const FISH_LIFE_S = [12, 22];
const FISH_GONE_DIST = 16;
const FISH_SPEED = [0.7, 1.4];  // m/s
const FISH_LEN = [0.5, 0.9];   // m
// The other sea creatures among them (diveCreatures.js — picked by weight against the koi's):
const CREATURE_GRABBED_ANIM = 2.4;  // × its clip's speed held / hooked (thrashing)
const CREATURE_BOTTOM_UP = 0.5;     // × its height its middle walks over the bottom (a crab / lobster)
const CREATURE_HOLD_FROM = 1;       // m long or more: held toward its tail (it's too big to hold by its middle)
const CREATURE_HOLD_BACK = 0.38;    // × its length back from its middle they hold on
// A wild golden fish now and then among them — only in the deep (`deepAt`; this share of the fish
// turning up there — not while a job's fish is out): speared and landed, a Golden Fish in the bag
// (townFishing.js landDiveFish)
const DIVE_GOLD_CHANCE = 0.12;
// ── The deep: the Underwater sea floor's pack (ctx.inDeepSea) where there's this much water or
// more (its middle — the trench's side; its edges are 10–25 m). Only there: the whale, the
// turtle, the squid, the octopus (diveCreatures.js zone 'deep'), wild golden fish, the night
// octopus; the sharks mostly (SHARK_SHALLOW_SHARE of their rolls elsewhere) ──
const DEEP_WATER = 30;          // m of water
const SHARK_SHALLOW_SHARE = 0.3;   // × a shark's chance each roll out of the deep
// ── The sea turtle met out of the deep (diveCreatures.js `guide`): grabbed, it takes them down
// there — heading for the deep's middle (ctx.deepMiddle), down to about GUIDE_DEPTH under the
// surface, not steered, not wriggling free till it's there (then GUIDE_FREE_S more); low on
// breath on the way (under GUIDE_AIR_LOW of the swim bar — ctx.getAir), it puts air bubbles
// right in its path and swims them through (`airOnPath`) ──
const GUIDE_SPEED = 6.5;        // m/s (it doesn't tire)
const GUIDE_TURN = 1.4;         // rad/s it turns toward the deep
const GUIDE_DEPTH = 22;         // m under the surface it takes them down to (over the bottom if shallower)
const GUIDE_ARRIVE_IN = 25;     // m into the deep (over DEEP_WATER) before it lets go…
const GUIDE_FREE_S = [3, 5];    // …this long after
const GUIDE_STUCK_S = 8;        // s with no GUIDE_STUCK_M closer to the deep: it gives up (a normal ride)
const GUIDE_STUCK_M = 2;
const GUIDE_AIR_LOW = 0.5;      // of the swim bar: under this, bubbles on the way
const GUIDE_AIR_AHEAD_S = 1.8;  // s of its travel ahead the bubbles go
const GUIDE_AIR_EVERY_S = 2.2;  // s at least between them
const DIVE_GOLD_LEN = 0.95;    // m
const BUBBLE_MAX = 40;
const BUBBLE_EVERY_S = 0.12;    // swimming (treading: 3× slower)
const BUBBLE_RISE = 0.9;        // m/s
// Air bubbles to swim at: vents on the bottom near the player now and then, each sending up a
// big bubble every AIR_VENT_EVERY_S while it lasts; one swum into (the body's middle within its
// radius + AIR_TOUCH) pops and gives breath back (onAir(AIR_GAIN) — the swim energy bar)
const AIR_VENT_MAX = 2;
const AIR_VENT_EVERY_S = [5, 10];   // s between vents turning up (random in this range)
const AIR_VENT_NEAR = [4, 11];      // m from the player they turn up
const AIR_VENT_LIFE_S = [18, 30];
const AIR_VENT_MIN_DEPTH = 2.2;     // m of water over a vent
const AIR_VENT_GONE_DIST = 26;
// Moving fast (pulled along by a fish / the shark): vents turn up ahead, the way they're going,
// at about their depth — not around (behind) them where they're past before they're seen
const AIR_AHEAD_SPEED = 2.5;        // m/s over the ground this fast or more: ahead of them
const AIR_AHEAD_CONE = 0.45;        // rad either side of the way they're going
const AIR_AHEAD_S = [1.6, 2.6];     // s of travel ahead they turn up
const AIR_AHEAD_MIN = 6;            // m ahead at least
const AIR_AHEAD_EVERY_S = [2.5, 4.5]; // s between vents turning up
const AIR_AHEAD_MAX = 3;            // vents at once
const AIR_BEHIND_GONE = 6;          // m behind them (moving fast) a vent's given up on
const AIR_SWIM_CONE = 1.1;          // rad either side of the way they're swimming (slower): mostly in front
const AIR_RISE_EVERY_S = 1.6;       // s between a vent's big bubbles
const AIR_MAX = 24;
const AIR_R = [0.22, 0.34];         // m, a big bubble's radius
const AIR_RISE = 0.45;              // m/s
const AIR_TOUCH = 0.55;             // m past its radius that counts as swum into
const AIR_GAIN = 0.3;               // of a full swim energy bar, one bubble

// ── The bow under water: an arrow on a string ──
const SHOT_SPEED = [6, 15];     // m/s, a quick tap … fully drawn
const SHOT_DRAG = 1.1;          // 1/s the water slows it
const SHOT_SLOW = 2;            // m/s: slower than this it's pulled back
const STRING_LEN = 14;          // m of string
const SHOT_RETURN_SPEED = 11;   // m/s it's pulled back on a miss
const SHOT_STUCK_S = 0.35;      // s it sticks in the bottom before it's pulled out
const HOOK_REEL_M = 1.4;        // m of string a turn of the reel winds in
const HOOK_PULL_SPEED = 0.8;    // m/s a speared fish swims off on the line (up to STRING_LEN)
const HOOK_LAND_DIST = 1.1;     // m: this close it's landed
const HOOK_FREE_S = 14;         // s without reeling and it shakes free
const HOOK_RADIUS = 0.4;        // × the fish's length: how near its middle the arrow has to pass
const QUEST_FISH_R = 2.5;       // m a job's fish wanders from its spot
const QUEST_FISH_SPEED = 0.55;  // m/s (slow: easy to spear)
const TOW_ROPE_MIN = 3;         // m: the string from a speared shark is at least this long
const TOW_TURN = 5;             // 1/s the player's turned to face the shark while dragged
// ── Steering whatever's dragging them (the shark / octopus / a grabbed fish) ──
const TOW_STEER_DEAD = THREE.MathUtils.degToRad(5);   // the phone's tilt + turn within this: straight on
const TOW_STEER_FULL = THREE.MathUtils.degToRad(30);  // …past the dead zone by this: all the way over
const TOW_STEER_SMOOTH = 8;     // 1/s
const TOW_STEER_V_DEAD = THREE.MathUtils.degToRad(6);   // the phone's tip up / down within this: level
const TOW_STEER_V_FULL = THREE.MathUtils.degToRad(25);  // …past the dead zone by this: all the way up / down
const TOW_ROLL_MAX = 0.6;       // rad the body leans into the turn, all the way over
const TOW_ROLL_RATE = 5;        // 1/s
// ── Grabbing a fish (a ride: it pulls them along) ──
const GRAB_DIST = 2.2;          // m from the head to the fish's middle it can be grabbed
const GRAB_S = [12, 18];        // s it pulls them before it wriggles free
const GRAB_LAND_DEPTH = 1;      // m of water where it is: steered into shallows this shallow, it's landed (caught)
const GRAB_SPEED = 7.2;         // m/s it bolts…
const GRAB_SPEED_END = 3.6;     // …tiring to this by the end
const GRAB_STEER = 1.6;         // rad/s the steer turns it, all the way over
const GRAB_WANDER = 0.9;        // rad/s it weaves about on its own
const GRAB_PITCH = 0.35;        // rad up / down it wanders
const GRAB_STEER_PITCH = 0.9;   // rad up / down the steer points it, all the way over
const GRAB_ARM = 0.42;          // m from the shoulders out to the fish (× the height scale)
const GRAB_HAND_GAP = 0.08;     // m each hand sits either side of the fish
const GRAB_FLEE_SPEED = [2.2, 2.8]; // m/s it swims off let go…
const GRAB_FLEE_S = 4;          // …for this long
// ── Being pulled: the camera drawn back (PlayerControls ride.camDist) ──
const PULL_CAM_BACK = 1.2;      // m further back while anything's pulling them
const PULL_CAM_RATE = 2;        // 1/s eased in / out
// ── Steered ashore: hauled up onto the land behind it ──
const HAUL_DIST = 3.05;         // m (10 ft) onto dry land before it lets them go
const HAUL_DRY = 0.05;          // m of water or less: dry land
const HAUL_FISH_SPEED = 3.5;    // m/s at least, a fish flopping on up the shore
const HAUL_ROPE_MIN = 1.6;      // m: the string from the beached shark reeled in to this…
const HAUL_ROPE_RATE = 2.5;     // …this fast (m/s)
const HAUL_MAX_S = 8;           // s at most
const TOW_ARM = 0.45;           // m from the shoulders the hands reach along the string (× the height scale)

const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The underwater look: fog / background / tint while the camera's under the surface, fish and
 * bubbles while the player's under. update(dt, { camera, under, center, night, swimSpeed, heading, clear }).
 */
export function createUnderwater({ scene, getWaterLevel, getBottom: groundBottom, onAir = null, isDeep = null }) {
  // (off the map's ground — the open sea — the bottom's MAX_DEPTH down, as the dive takes it:
  // else no fish turn up out there, and those that do take it for shallows)
  const getBottom = (x, z) => {
    const b = groundBottom(x, z);
    if (Number.isFinite(b)) return b;
    const level = getWaterLevel(x, z);
    return Number.isFinite(level) ? level - MAX_DEPTH : b;
  };
  // (set once, far off, so the materials' shaders compile with fog from the start)
  if (!scene.fog) scene.fog = new THREE.Fog(0x000000, 1e6, 2e6);
  const fog = scene.fog;
  const idleFog = { color: fog.color.clone(), near: fog.near, far: fog.far };
  const color = new THREE.Color();
  let savedBackground;      // the background while the camera's under (undefined: not under)
  let camUnder = false;
  let clearK = 0;           // 0 … 1: how far the golden elixir's cleared the water
  const tint = document.createElement('div');
  tint.className = 'underwater-tint';
  document.body.appendChild(tint);

  const setCamUnder = (on, night) => {
    if (on) {
      color.copy(DAY_COLOR).lerp(NIGHT_COLOR, THREE.MathUtils.clamp(night || 0, 0, 1));
      fog.color.copy(color);
      fog.near = THREE.MathUtils.lerp(FOG_NEAR, FOG_CLEAR_NEAR, clearK);
      fog.far = THREE.MathUtils.lerp(FOG_FAR, FOG_CLEAR_FAR, clearK);
      // (whatever the sky's set to meanwhile is kept for after — Town's sun may change it)
      if (scene.background !== color) { savedBackground = scene.background; scene.background = color; }
    } else if (camUnder) {
      fog.color.copy(idleFog.color);
      fog.near = idleFog.near;
      fog.far = idleFog.far;
      if (scene.background === color) scene.background = savedBackground ?? null;
      savedBackground = undefined;
    }
    if (on !== camUnder) tint.classList.toggle('on', on);
    tint.classList.toggle('clear', on && clearK > 0.5);
    camUnder = on;
  };

  // ── Fish ──
  const fish = [];
  let fishWait = rand(1, 3);
  const spawnFish = (center, fast = 0, heading = 0) => {
    for (let tries = 0; tries < 8; tries++) {
      const a = fast ? heading + rand(-FISH_AHEAD_SPREAD, FISH_AHEAD_SPREAD) : Math.random() * Math.PI * 2;
      const r = rand(FISH_NEAR[0], FISH_NEAR[1]) + fast * FISH_AHEAD_LEAD_S;
      const x = center.x + Math.sin(a) * r, z = center.z + Math.cos(a) * r;
      const level = getWaterLevel(x, z);
      const bottom = getBottom(x, z);
      if (!Number.isFinite(level) || !Number.isFinite(bottom) || level - bottom < 1.2) continue;
      // (a sea creature now and then instead of a koi — one that suits the water here: the
      // deep's own only in the deep — diveCreatures.js zone)
      const deep = !!isDeep?.(x, z);
      const sid = pickCreature(level - bottom, center.y - bottom, deep);
      if (sid) {
        const sp = SEA_CREATURES[sid];
        if (sp.near && tries === 0) {
          // (a big one: farther out — it'd fill the view turning up close)
          const r2 = rand(sp.near[0], sp.near[1]);
          const x2 = center.x + Math.sin(a) * r2, z2 = center.z + Math.cos(a) * r2;
          const l2 = getWaterLevel(x2, z2), b2 = getBottom(x2, z2);
          if (!Number.isFinite(l2) || !Number.isFinite(b2) || l2 - b2 < (sp.minDepth || 1.2)) continue;
          if (addCreature(sid, x2, center.y, z2, center, l2, b2)) return;
          continue;
        }
        if (!sp.near && addCreature(sid, x, center.y, z, center, level, bottom)) return;
      }
      const gold = deep && Math.random() < DIVE_GOLD_CHANCE && !fish.some((f) => f.quest || f.wildGold);
      const len = gold ? DIVE_GOLD_LEN : rand(FISH_LEN[0], FISH_LEN[1]);
      const lo = bottom + 0.4, hi = level - 0.4;
      const y = THREE.MathUtils.clamp(center.y + rand(-1.5, 1.5), lo, hi);
      addFish(x, y, z, len, center, null, gold);
      return;
    }
  };
  // A creature for water `depth` deep, the player `overBottom` over its bottom, in the deep or
  // not (`deep` — creatureWeight) — or null (a koi)
  const creatureIds = Object.keys(SEA_CREATURES);
  let creaturesLoading = false;
  const pickCreature = (depth, overBottom, deep = false) => {
    if (!creaturesLoading) { creaturesLoading = true; preloadSeaCreatures(); }
    const koi = deep ? KOI_DEEP_WEIGHT : KOI_WEIGHT;
    let total = koi;
    const ok = [];
    for (const id of creatureIds) {
      const sp = SEA_CREATURES[id];
      const w = creatureWeight(sp, deep);
      if (!(w > 0) || !isSeaCreatureReady(id) || depth < (sp.minDepth || 1.2)) continue;
      if (sp.bottom && overBottom > BOTTOM_NEAR) continue;
      // (only one whale at a time)
      if (sp.near && fish.some((f) => f.species === id)) continue;
      ok.push(id); total += w;
    }
    let r = Math.random() * total - koi;
    if (r < 0) return null;
    for (const id of ok) { r -= creatureWeight(SEA_CREATURES[id], deep); if (r < 0) return id; }
    return null;
  };
  const addCreature = (id, x, y, z, center, level, bottom) => {
    const sp = SEA_CREATURES[id];
    const len = rand(sp.len[0], sp.len[1]);
    const c = createSeaCreature(id, len);
    if (!c) return null;
    const half = c.height * len * 0.5;
    const lo = bottom + Math.max(0.4, half), hi = level - Math.max(0.4, half);
    const py = sp.bottom ? bottom + c.height * len * CREATURE_BOTTOM_UP : THREE.MathUtils.clamp(y + rand(-1.5, 1.5), lo, Math.max(lo, hi));
    const f = addFish(x, py, z, len, center, null, false, { id, c });
    if (sp.speed) { f.speed = f.baseSpeed = rand(sp.speed[0], sp.speed[1]); }
    if (sp.life) f.life = rand(sp.life[0], sp.life[1]);
    return f;
  };
  const addFish = (x, y, z, len, center, quest = null, wildGold = false, creature = null) => {
    const holder = new THREE.Group();
    const mesh = creature ? creature.c.mesh : quest?.golden || wildGold ? createGoldenFishMesh(len) : createKoiFishMesh(len);
    holder.add(mesh);
    holder.position.set(x, y, z);
    scene.add(holder);
    // (heading roughly across the player's view — past them, not straight at them)
    const toward = Math.atan2(center.x - x, center.z - z);
    fish.push({
      holder, mesh, len,
      heading: toward + (Math.random() < 0.5 ? 1 : -1) * rand(0.5, 1.2),
      speed: rand(FISH_SPEED[0], FISH_SPEED[1]),
      turn: 0, turnT: 0, ph: Math.random() * 6, life: rand(FISH_LIFE_S[0], FISH_LIFE_S[1]),
      // (a job's: stays round its spot — `home`)
      quest: quest ? { id: quest.id, golden: !!quest.golden, home: new THREE.Vector3(x, y, z) } : null,
      wildGold,
    });
    const nf = fish[fish.length - 1];
    if (quest) nf.speed = QUEST_FISH_SPEED;
    nf.baseSpeed = nf.speed;
    nf.grabbed = false;
    nf.fleeT = 0;
    // (a sea creature: its kind, its clip; catchable — a koi always is)
    const sp = creature ? SEA_CREATURES[creature.id] : null;
    nf.species = creature?.id ?? null;
    nf.sp = sp;
    nf.mixer = creature?.c.mixer ?? null;
    nf.anim = sp?.anim ?? 1;
    nf.catchable = !sp || sp.kind === 'fish';
    nf.bottom = !!sp?.bottom;
    nf.walkY = creature ? creature.c.height * len * CREATURE_BOTTOM_UP : 0;
    nf.radius = creature ? creature.c.girth * len * 0.5 : 0;
    nf.holdBack = len >= CREATURE_HOLD_FROM ? len * CREATURE_HOLD_BACK : 0;
    nf.gone = sp?.gone ?? FISH_GONE_DIST;
    if (nf.mixer) nf.mixer.timeScale = nf.anim;
    return nf;
  };
  const removeFish = (f) => {
    f.holder.removeFromParent();
    // (a sea creature's geometry is its template's, shared by every one of its kind)
    if (f.species) { f.mixer?.stopAllAction(); return; }
    f.holder.traverse((o) => { if (o.isMesh) o.geometry?.dispose?.(); });
  };
  const updateFish = (dt, center, under, swimSpeed = 0, heading = 0) => {
    if (under && center) {
      // (fast: m/s, else 0 — FISH_FAST)
      const fast = swimSpeed > SWIM_SPEED * FISH_FAST ? swimSpeed : 0;
      fishWait -= dt * (fast ? fast / SWIM_SPEED : 1);
      if (fishWait <= 0 && fish.filter((f) => !f.quest).length < (fast ? FISH_FAST_MAX : FISH_MAX)) {
        spawnFish(center, fast, heading);
        fishWait = rand(FISH_EVERY_S[0], FISH_EVERY_S[1]);
      }
    }
    for (let i = fish.length - 1; i >= 0; i--) {
      const f = fish[i];
      f.life -= dt;
      // (a sea creature's clip — faster held, thrashing)
      if (f.mixer) { f.mixer.timeScale = f.anim * (f.grabbed ? CREATURE_GRABBED_ANIM : f.fleeT > 0 ? 1.8 : 1); f.mixer.update(dt); }
      // (held by the player: townDive.js moves it)
      if (f.grabbed) continue;
      // (let go: swimming off fast for a while)
      if (f.fleeT > 0) { f.fleeT -= dt; if (f.fleeT <= 0) f.speed = f.baseSpeed; }
      const p = f.holder.position;
      const far = !center || Math.hypot(p.x - center.x, p.z - center.z) > f.gone;
      if (!f.quest && (!under || f.life <= 0 || far)) { removeFish(f); fish.splice(i, 1); continue; }
      // (a gentle wander, turning back from shallows / the bottom / the surface)
      f.turnT -= dt;
      if (f.turnT <= 0) { f.turn = rand(-0.5, 0.5); f.turnT = rand(1, 3); }
      // (a job's fish: turned back toward its spot once it's strayed)
      if (f.quest) {
        const h = f.quest.home;
        if (Math.hypot(p.x - h.x, p.z - h.z) > QUEST_FISH_R) f.turn = wrap(Math.atan2(h.x - p.x, h.z - p.z) - f.heading) > 0 ? 1.4 : -1.4;
        p.y += (h.y - p.y) * Math.min(1, dt * 0.5);
      }
      const ahead = 1.5;
      const ax = p.x + Math.sin(f.heading) * ahead, az = p.z + Math.cos(f.heading) * ahead;
      const levA = getWaterLevel(ax, az), botA = getBottom(ax, az);
      const shallow = !Number.isFinite(levA) || !Number.isFinite(botA) || levA - botA < (f.sp?.minDepth ? f.sp.minDepth * 0.7 : 1);
      f.heading += (shallow ? 1.6 : f.turn) * dt;
      f.ph += dt * (6 + f.speed * 5);
      const step = f.speed * dt;
      p.x += Math.sin(f.heading) * step;
      p.z += Math.cos(f.heading) * step;
      const lev = getWaterLevel(p.x, p.z), bot = getBottom(p.x, p.z);
      if (Number.isFinite(lev) && Number.isFinite(bot)) {
        // (a crab / lobster walks the bottom; a big one keeps its body clear of it / the surface)
        if (f.bottom) p.y += (bot + f.walkY - p.y) * Math.min(1, dt * 4);
        else {
          const r = Math.max(0.3, f.radius);
          p.y = THREE.MathUtils.clamp(p.y + Math.sin(f.ph * 0.15) * 0.08 * dt, bot + r, Math.max(bot + r, lev - r));
        }
      }
      // (model head = +X: turned so it heads along `heading`; a koi's tail wags it — a sea
      // creature's clip swims it; let go, it's levelled out again)
      f.holder.rotation.y = f.heading - Math.PI / 2 + (f.mixer ? 0 : Math.sin(f.ph) * 0.18);
      if (f.mixer) f.holder.rotation.z *= Math.exp(-3 * dt);
    }
  };

  // ── Bubbles (rising from the player's head) ──
  const bubbleGeo = new THREE.SphereGeometry(1, 6, 4);
  const bubbleMat = new THREE.MeshBasicMaterial({ color: 0xd9f6ff, transparent: true, opacity: 0.55, depthWrite: false });
  const bubbleMesh = new THREE.InstancedMesh(bubbleGeo, bubbleMat, BUBBLE_MAX);
  bubbleMesh.frustumCulled = false;
  bubbleMesh.count = 0;
  scene.add(bubbleMesh);
  const bubbles = [];
  let bubbleT = 0;
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sv = new THREE.Vector3();
  const pv = new THREE.Vector3();
  const updateBubbles = (dt, under, head, moving) => {
    if (under && head) {
      bubbleT -= dt;
      if (bubbleT <= 0 && bubbles.length < BUBBLE_MAX) {
        bubbleT = BUBBLE_EVERY_S * (moving ? 1 : 3) * rand(0.6, 1.4);
        bubbles.push({ x: head.x + rand(-0.1, 0.1), y: head.y, z: head.z + rand(-0.1, 0.1), r: rand(0.012, 0.03), ph: Math.random() * 6 });
      }
    }
    let n = 0;
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const b = bubbles[i];
      b.y += BUBBLE_RISE * dt * (1 + b.r * 6);
      b.ph += dt * 4;
      const lev = getWaterLevel(b.x, b.z);
      if (!Number.isFinite(lev) || b.y > lev - 0.03 || (!under && b.y > lev - 0.03)) { bubbles.splice(i, 1); continue; }
    }
    for (const b of bubbles) {
      pv.set(b.x + Math.sin(b.ph) * 0.03, b.y, b.z + Math.cos(b.ph * 0.8) * 0.03);
      m4.compose(pv, q, sv.setScalar(b.r));
      bubbleMesh.setMatrixAt(n++, m4);
    }
    bubbleMesh.count = n;
    bubbleMesh.instanceMatrix.needsUpdate = true;
  };

  // ── Air bubbles to swim at (AIR_* — see the constants): vents on the bottom, big bubbles rising ──
  const airMat = new THREE.MeshBasicMaterial({ color: 0xe8fbff, transparent: true, opacity: 0.5, depthWrite: false });
  const airMesh = new THREE.InstancedMesh(bubbleGeo, airMat, AIR_MAX);
  airMesh.frustumCulled = false;
  airMesh.count = 0;
  airMesh.name = 'DiveAirBubbles';
  scene.add(airMesh);
  const vents = [];             // { x, y, z, life, t }
  const airs = [];              // { x, y, z, r, ph }
  let ventWait = rand(1.5, 3);
  // (the player's travel over the ground, eased — from where the middle goes frame to frame)
  let travelX = 0, travelZ = 0, lastCX = NaN, lastCZ = NaN;
  const trackTravel = (dt, center) => {
    if (!center || !(dt > 0)) { lastCX = NaN; travelX = 0; travelZ = 0; return; }
    if (Number.isFinite(lastCX)) {
      const vx = (center.x - lastCX) / dt, vz = (center.z - lastCZ) / dt;
      const k = 1 - Math.exp(-4 * dt);
      if (Math.hypot(vx, vz) < 30) { travelX += (vx - travelX) * k; travelZ += (vz - travelZ) * k; }
    }
    lastCX = center.x; lastCZ = center.z;
  };
  const spawnVent = (center) => {
    const sp = Math.hypot(travelX, travelZ);
    const fast = sp >= AIR_AHEAD_SPEED;
    const dir = Math.atan2(travelX, travelZ);
    for (let tries = 0; tries < 12; tries++) {
      // (fast: straight ahead; swimming: mostly in front; still: anywhere round them)
      const a = fast ? dir + rand(-AIR_AHEAD_CONE, AIR_AHEAD_CONE)
        : sp > 0.5 ? dir + rand(-AIR_SWIM_CONE, AIR_SWIM_CONE)
        : Math.random() * Math.PI * 2;
      const d = fast ? Math.max(AIR_AHEAD_MIN, sp * rand(AIR_AHEAD_S[0], AIR_AHEAD_S[1]))
        : rand(AIR_VENT_NEAR[0], AIR_VENT_NEAR[1]);
      const x = center.x + Math.sin(a) * d, z = center.z + Math.cos(a) * d;
      const level = getWaterLevel(x, z);
      const bottom = getBottom(x, z);
      if (!Number.isFinite(level) || !Number.isFinite(bottom) || level - bottom < AIR_VENT_MIN_DEPTH) continue;
      // (a deep sea's vent: no lower than a little under the player, so its bubbles are reachable)
      // (fast: about their depth, its bubbles right in their path as they come by)
      const y = Math.max(bottom, Math.min(level - AIR_VENT_MIN_DEPTH, center.y - (fast ? 0.8 : 3)));
      vents.push({ x, y, z, life: rand(AIR_VENT_LIFE_S[0], AIR_VENT_LIFE_S[1]), t: fast ? 0 : rand(0, 0.5) });
      return;
    }
  };
  // (a popped one: a puff of little bubbles where it was)
  const puff = (x, y, z, n) => {
    for (let i = 0; i < n && bubbles.length < BUBBLE_MAX; i++) {
      bubbles.push({ x: x + rand(-0.2, 0.2), y: y + rand(-0.15, 0.15), z: z + rand(-0.2, 0.2), r: rand(0.015, 0.04), ph: Math.random() * 6 });
    }
  };
  const updateAir = (dt, under, center) => {
    trackTravel(under ? dt : 0, under ? center : null);
    const sp = Math.hypot(travelX, travelZ);
    const fast = sp >= AIR_AHEAD_SPEED;
    if (under && center) {
      ventWait -= dt;
      // (pulled along fast: sooner, and the first one ahead of them right away)
      if (fast && ventWait > AIR_AHEAD_EVERY_S[1]) ventWait = rand(0, 0.6);
      if (ventWait <= 0 && vents.length < (fast ? AIR_AHEAD_MAX : AIR_VENT_MAX)) {
        spawnVent(center);
        ventWait = fast ? rand(AIR_AHEAD_EVERY_S[0], AIR_AHEAD_EVERY_S[1]) : rand(AIR_VENT_EVERY_S[0], AIR_VENT_EVERY_S[1]);
      }
    }
    for (let i = vents.length - 1; i >= 0; i--) {
      const v = vents[i];
      v.life -= dt;
      let far = !center || Math.hypot(v.x - center.x, v.z - center.z) > AIR_VENT_GONE_DIST;
      // (left well behind while pulled along fast: given up on, so another turns up ahead)
      if (!far && fast && ((v.x - center.x) * travelX + (v.z - center.z) * travelZ) / sp < -AIR_BEHIND_GONE) far = true;
      if (!under || v.life <= 0 || far) { vents.splice(i, 1); continue; }
      v.t -= dt;
      if (v.t <= 0 && airs.length < AIR_MAX) {
        v.t = AIR_RISE_EVERY_S * rand(0.7, 1.3);
        airs.push({ x: v.x + rand(-0.15, 0.15), y: v.y + 0.2, z: v.z + rand(-0.15, 0.15), r: rand(AIR_R[0], AIR_R[1]), ph: Math.random() * 6 });
      }
      // (a trickle of little ones off the vent too, so it's seen from afar)
      if (Math.random() < dt * 6 && bubbles.length < BUBBLE_MAX) {
        bubbles.push({ x: v.x + rand(-0.1, 0.1), y: v.y + 0.1, z: v.z + rand(-0.1, 0.1), r: rand(0.015, 0.035), ph: Math.random() * 6 });
      }
    }
    for (let i = airs.length - 1; i >= 0; i--) {
      const b = airs[i];
      b.y += AIR_RISE * dt;
      b.ph += dt * 2.5;
      const lev = getWaterLevel(b.x, b.z);
      if (!under || !Number.isFinite(lev) || b.y > lev - b.r * 0.5) { airs.splice(i, 1); continue; }
      if (center) {
        const reach = b.r + AIR_TOUCH;
        const dx = b.x - center.x, dy = b.y - center.y, dz = b.z - center.z;
        if (dx * dx + dy * dy + dz * dz <= reach * reach) {
          airs.splice(i, 1);
          puff(b.x, b.y, b.z, 8);
          onAir?.(AIR_GAIN, pv.set(b.x, b.y, b.z));
        }
      }
    }
    let n = 0;
    for (const b of airs) {
      // (wobbling a little as it rises — squashed and stretched)
      pv.set(b.x + Math.sin(b.ph) * 0.06, b.y, b.z + Math.cos(b.ph * 0.8) * 0.06);
      const w = Math.sin(b.ph * 2.2) * 0.08;
      m4.compose(pv, q, sv.set(b.r * (1 + w), b.r * (1 - w), b.r * (1 + w)));
      airMesh.setMatrixAt(n++, m4);
    }
    airMesh.count = n;
    airMesh.instanceMatrix.needsUpdate = true;
  };

  // The first fish the segment a → b passes through (taken out of the wanderers — the caller
  // owns it now: its holder / mesh / len), or null
  const _seg = new THREE.Vector3();
  const _toF = new THREE.Vector3();
  // (catchable: a koi / a catchable sea creature, speared — taken out; else one the arrow just
  // glances off — a turtle, a whale…: `bounce`, left where it is)
  const segHits = (f, a) => {
    _toF.subVectors(f.holder.position, a);
    const lenSq = _seg.lengthSq();
    const t = lenSq > 1e-8 ? THREE.MathUtils.clamp(_toF.dot(_seg) / lenSq, 0, 1) : 0;
    _toF.addScaledVector(_seg, -t);
    // (a long one: from its body line, not just its middle — the closest point along it)
    const r = Math.max(0.2, f.len * HOOK_RADIUS, f.radius);
    if (f.len >= CREATURE_HOLD_FROM) {
      const h = f.heading;
      const along = THREE.MathUtils.clamp(_toF.x * Math.sin(h) + _toF.z * Math.cos(h), -f.len * 0.45, f.len * 0.45);
      _toF.x -= Math.sin(h) * along; _toF.z -= Math.cos(h) * along;
    }
    return _toF.lengthSq() <= r * r;
  };
  const takeFishOn = (a, b) => {
    _seg.subVectors(b, a);
    for (let i = 0; i < fish.length; i++) {
      const f = fish[i];
      if (f.grabbed || !segHits(f, a)) continue;
      if (!f.catchable) return { bounce: f };
      fish.splice(i, 1);
      return f;
    }
    return null;
  };

  // The nearest fish within maxDist of p (not one held already), or null
  const nearestFish = (p, maxDist) => {
    let best = null, bd = maxDist * maxDist;
    for (const f of fish) {
      // (not one held, nor one just let go — swimming off)
      if (f.grabbed || f.fleeT > 0) continue;
      // (from its body line, less its thickness — a big one can be grabbed anywhere along it)
      _toF.subVectors(p, f.holder.position);
      if (f.len >= CREATURE_HOLD_FROM) {
        const h = f.heading;
        const along = THREE.MathUtils.clamp(_toF.x * Math.sin(h) + _toF.z * Math.cos(h), -f.len * 0.45, f.len * 0.45);
        _toF.x -= Math.sin(h) * along; _toF.z -= Math.cos(h) * along;
      }
      const d0 = Math.max(0, _toF.length() - f.radius);
      const d = d0 * d0;
      if (d <= bd) { bd = d; best = f; }
    }
    return best;
  };
  const isFish = (f) => fish.includes(f);
  // Let go of a held fish: it swims off fast the way it was going (a passer-by goes soon after)
  const releaseFish = (f, heading) => {
    if (!f) return;
    f.grabbed = false;
    f.heading = heading;
    f.holder.rotation.z = 0;
    f.speed = rand(GRAB_FLEE_SPEED[0], GRAB_FLEE_SPEED[1]);
    f.fleeT = GRAB_FLEE_S;
    if (!f.quest) f.life = Math.min(f.life, GRAB_FLEE_S + 2);
  };

  const questIndex = (id) => fish.findIndex((f) => f.quest?.id === id);
  return {
    takeFishOn,
    nearestFish,
    isFish,
    releaseFish,
    // (fromList: one still among the wanderers — a held one landed — taken out of them too)
    removeFish: (f, fromList = false) => {
      if (fromList) { const i = fish.indexOf(f); if (i >= 0) fish.splice(i, 1); }
      removeFish(f);
    },
    // A job's fish (see the header)
    spawnQuestFish: ({ id, x, y, z, len = 0.7, golden = false }) => {
      const k = questIndex(id);
      if (k >= 0) { removeFish(fish[k]); fish.splice(k, 1); }
      addFish(x, y, z, len, new THREE.Vector3(x + 1, y, z), { id, golden });
    },
    hasQuestFish: (id) => questIndex(id) >= 0,
    questFishPos: (id) => fish[questIndex(id)]?.holder.position ?? null,
    clearQuestFish: () => {
      for (let i = fish.length - 1; i >= 0; i--) if (fish[i].quest) { removeFish(fish[i]); fish.splice(i, 1); }
    },
    /** (dev) a sea creature (diveCreatures.js id) at x, y, z — townDive.debug().creatureAt(id, dx, dz) */
    creatureAt: (id, x, y, z, center) => {
      preloadSeaCreatures();
      const lev = getWaterLevel(x, z), bot = getBottom(x, z);
      return addCreature(id, x, y, z, center, lev, bot);
    },
    /** (dev) a fish at x, y, z — townDive.debug().fishAt(…) */
    fishAt: (x, y, z, len = 0.7) => addFish(x, y, z, len, new THREE.Vector3(x, y, z - 1)),
    update(dt, { camera, under, center, head, moving, night, swimSpeed = 0, heading = 0, clear = false }) {
      clearK = THREE.MathUtils.clamp(clearK + (clear ? 1 : -1) * (dt || 0) / CLEAR_EASE_S, 0, 1);
      const cp = camera?.position;
      const lev = cp ? getWaterLevel(cp.x, cp.z) : null;
      setCamUnder(!!under && Number.isFinite(lev) && cp.y < lev, night);
      updateFish(dt, center, !!under, swimSpeed, heading);
      updateAir(dt, !!under, center);
      updateBubbles(dt, !!under, head, moving);
    },
    /** Air right in the way: a short-lived vent just under x, y, z with its big bubbles already
     *  up round the spot (the guiding turtle swims them through — townDive.js GUIDE_AIR_*). */
    airOnPath: (x, y, z) => {
      const lev = getWaterLevel(x, z);
      if (!Number.isFinite(lev)) return false;
      const top = lev - 0.6;
      vents.push({ x, y: Math.min(y - 1.6, top - 1), z, life: 6, t: 0.3 });
      for (let i = 0; i < 3 && airs.length < AIR_MAX; i++) {
        airs.push({ x: x + rand(-0.12, 0.12), y: Math.min(top, y - 0.9 + i * 0.55), z: z + rand(-0.12, 0.12), r: rand(AIR_R[0], AIR_R[1]), ph: Math.random() * 6 });
      }
      return true;
    },
    /** (dev) an air vent 2 m under c (+ dx, dz) — townDive.debug().ventAt(dx, dz) */
    ventAt: (c, dx = 0, dz = 0) => { vents.push({ x: c.x + dx, y: c.y - 2, z: c.z + dz, life: 30, t: 0 }); },
    /** (dev) the vents now, and the travel they were placed by */
    ventList: () => ({ vents: vents.map((v) => ({ x: v.x, y: v.y, z: v.z })), travel: { x: travelX, z: travelZ } }),
    airCount: () => airs.length,
    clear() {
      setCamUnder(false);
      for (const f of fish) removeFish(f);
      fish.length = 0;
      bubbles.length = 0;
      bubbleMesh.count = 0;
      vents.length = 0;
      airs.length = 0;
      airMesh.count = 0;
    },
    isCameraUnder: () => camUnder,
    fishCount: () => fish.length,
  };
}

/**
 * The dive. ctx: {
 *   scene, getControls, getPlayerModel,
 *   getWaterLevel(x, z) → surface Y | null, getBottom(x, z) → the bottom's Y (real ground),
 *   heightScale() → the character's height scale,
 *   readGyro(reset) → { yaw, pitch } (rad, the phone's turn / tip since its pose at the last
 *     reset — + = left / up; reset true, or 'keepYaw': all but its turn) or null (no gyro),
 *   allowed() → may the player be under water now (Town, alive, not indoors…),
 *   putAway() → put whatever's in hand away, getNight() → 0…1,
 *   onChange() → the buttons / phone status, onDive(center) → a splash going under,
 *   onAirBubble(gain, at) → an air bubble swum into: gain (of a full swim bar) back,
 *   getAir() → 0…1, the swim bar now (the guiding turtle's bubbles — GUIDE_AIR_LOW),
 *   inDeepSea(x, z) → over the Underwater sea floor's pack (deep where DEEP_WATER — `deepAt`),
 *   deepMiddle() → { x, z } the deep's middle (the guiding turtle heads there) | null,
 *   onTurtleGuide() / onTurtleArrive() → a turtle grabbed out of the deep takes them down / got there,
 *   the shark: onSharkAppear(), onSharkBite(mouthPos, damage), onSharkHit(at), onSnap(at),
 *   the night octopus: onOctopusAppear(), onOctopusArrive(at), onOctopusStrike(at, damage),
 *     onOctopusHit(at), onOctopusLeave(),
 * }
 */
export function createTownDive(ctx) {
  const look = createUnderwater({ scene: ctx.scene, getWaterLevel: ctx.getWaterLevel, getBottom: ctx.getBottom,
    onAir: (gain, at) => ctx.onAirBubble?.(gain, at), isDeep: (x, z) => deepAt(x, z) });
  const ride = { y: 0, yaw: 0, pitch: 0, roll: 0, pivot: PIVOT, camPitch: 0 };
  const center = new THREE.Vector3();   // the body's middle (the pivot)
  const head = new THREE.Vector3();
  let held = false;
  let under = false;
  let t = 0;
  let speed = 0;
  let vDown = 0;
  let baseYaw = 0, lastYaw = 0, basePitch = START_PITCH;
  let gyroYaw = 0, gyroPitch = 0, gyroOn = false;
  let aimingWas = false;        // the bow out last frame (a change rebases the gyro)
  let stickPitch = START_PITCH;
  let aimPitch = START_PITCH;   // the way they face (ride.pitch = how far the body's shown tipped)
  let canWas = false;
  let shot = null;              // the arrow on its string (shoot) — { phase, pos, vel, mesh, fish, rope, … }
  let grab = null;              // a fish held, pulling them along — { fish, t, dur, heading, pitch, … }
  let towSteer = 0;             // −1 … 1 (+ = left): the phone's tilt / the stick steering what drags them
  let towSteerV = 0;            // −1 … 1 (+ = up): the phone's tip / the stick steering it up or down
  let haul = null;              // steered ashore: { kind: 'fish' | 'shark', dry, t } — hauled up the land
  // The jaguar shark and the hammerhead (diveCreatures.js HAMMERHEAD): the same beast, each
  // rolling for itself — never both at once (nor with the octopus: `quiet`)
  const makeShark = (kind) => createDiveShark({
    ...kind,
    scene: ctx.scene,
    getWaterLevel: ctx.getWaterLevel,
    getBottom: (x, z, level) => bottomAt(x, z, level),
    getGround: (x, z) => groundAt(x, z),
    onAppear: () => ctx.onSharkAppear?.(kind.name || 'shark'),
    onBite: (at, damage) => ctx.onSharkBite?.(at, damage),
  });
  const shark = makeShark({});
  const hammerhead = makeShark(HAMMERHEAD);
  const sharks = [shark, hammerhead];
  const sharkHere = () => sharks.some((k) => k.isHere());
  const octopus = createDiveOctopus({
    scene: ctx.scene,
    getWaterLevel: ctx.getWaterLevel,
    getBottom: (x, z, level) => bottomAt(x, z, level),
    onAppear: () => ctx.onOctopusAppear?.(),
    onArrive: (at) => ctx.onOctopusArrive?.(at),
    onStrike: (at, damage) => ctx.onOctopusStrike?.(at, damage),
    onLeave: () => ctx.onOctopusLeave?.(),
  });

  const pivot = () => PIVOT * (ctx.heightScale?.() || 1);
  // The map's own ground (on land too — getBottom there is the water's level), else the bottom
  const groundAt = (x, z) => {
    const g = ctx.getGround?.(x, z);
    return Number.isFinite(g) ? g : ctx.getBottom(x, z);
  };
  // m of water at x, z (0: dry land)
  const depthAt = (x, z) => {
    const level = ctx.getWaterLevel(x, z);
    if (!Number.isFinite(level)) return 0;
    const g = groundAt(x, z);
    return Number.isFinite(g) ? Math.max(0, level - g) : MAX_DEPTH;
  };
  // What they lie on: the bottom in the water, the ground on land
  const floorAt = (x, z) => {
    const level = ctx.getWaterLevel(x, z);
    return Number.isFinite(level) && depthAt(x, z) > HAUL_DRY ? bottomAt(x, z, level) : groundAt(x, z);
  };
  const bottomAt = (x, z, level) => {
    const b = ctx.getBottom(x, z);
    return Number.isFinite(b) ? Math.max(b, level - DIVE_FLOOR_DEPTH) : level - MAX_DEPTH;
  };
  // The deep (DEEP_WATER — see there): the Underwater sea floor's pack, over that much water
  const deepAt = (x, z) => {
    if (!ctx.inDeepSea?.(x, z)) return false;
    const level = ctx.getWaterLevel(x, z);
    return Number.isFinite(level) && level - bottomAt(x, z, level) >= DEEP_WATER;
  };
  const canDive = () => {
    const c = ctx.getControls();
    return !under && !!c && !!c.isSwimming && !c.swimLocked && !c.ride && !c.holdStill && !!ctx.allowed();
  };

  const start = () => {
    const c = ctx.getControls();
    const pm = ctx.getPlayerModel();
    if (!c || !pm) return false;
    under = true;
    t = 0;
    speed = 0;
    vDown = START_PUSH;
    const yaw = Number.isFinite(c._swimYaw) ? c._swimYaw : pm.rotation.y;
    baseYaw = yaw;
    c.yaw = yaw;
    lastYaw = yaw;
    basePitch = START_PITCH;
    stickPitch = START_PITCH;
    aimPitch = START_PITCH;
    gyroOn = false;
    gyroYaw = 0; gyroPitch = 0;
    aimingWas = false;
    ctx.readGyro(true);
    center.set(c.playerX, c.playerY + pivot(), c.playerZ);
    ride.yaw = yaw;
    ride.pitch = START_PITCH;
    ride.roll = 0;
    ride.pivot = pivot();
    ride.camPitch = -START_PITCH * CAM_PITCH_SHARE;
    ride.y = c.playerY;
    c.ride = ride;
    c.holdStill = true;
    c.diveAnim = 'tread';
    ctx.putAway?.();
    document.body.classList.add('player-diving');
    ctx.onDive?.(center);
    ctx.onChange?.();
    return true;
  };

  // ── The arrow on a string ──
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
  const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xf4f1e6, transparent: true, opacity: 0.85 }));
  line.frustumCulled = false;
  line.visible = false;
  ctx.scene.add(line);
  const _from = new THREE.Vector3();
  const _to = new THREE.Vector3();
  const _prev = new THREE.Vector3();
  const _away = new THREE.Vector3();
  const _look = new THREE.Vector3();
  // Where the string starts: the bow (or the hand — the front one while reeling in) — else
  // just in front of the head
  const lineStart = (out) => (ctx.lineStart?.(out, reelHands ? reelFront : null) ? out : out.copy(head));
  // Reeling a speared fish in: both hands on the string, out toward the fish, pulling it in
  // hand over hand as the reel turns (userData.handPose — playerModel.js; the 'treadAim' clip
  // keeps the arms on the IK)
  let reelPh = 0;
  let reelHands = false;
  let reelFront = 'left';
  const _handL = new THREE.Vector3();
  const _handR = new THREE.Vector3();
  const _toFish = new THREE.Vector3();
  const _side = new THREE.Vector3();
  // The middle of the shoulders in the player model's own frame (the bones as last drawn, the
  // model where it was then — so they agree), or null (no arms)
  const _shW = new THREE.Vector3();
  const _shL = new THREE.Vector3();
  let shoulderOk = false;
  const measureShoulders = () => {
    const pm = ctx.getPlayerModel();
    shoulderOk = !!pm && !!ctx.shoulderWorld?.(_shW);
    if (shoulderOk) pm.worldToLocal(_shL.copy(_shW));
  };
  // Dragged (swimming, both arms out): the hands along the string from the shoulders toward the
  // arrow, one a little ahead of the other
  const _towTo = new THREE.Vector3();
  const setTowHands = (pm) => {
    const h = ctx.heightScale?.() || 1;
    shot.mesh.getWorldPosition(_towTo);
    pm.updateMatrixWorld();
    pm.worldToLocal(_toFish.copy(_towTo));
    const from = shoulderOk ? _shL : _side.set(0, REEL_CHEST_Y * h, 0);
    _toFish.sub(from);
    if (_toFish.lengthSq() < 1e-6) _toFish.set(0, 0, 1);
    _toFish.normalize();
    const sx = _toFish.z, sz = -_toFish.x, sl = Math.hypot(sx, sz) || 1;
    // (left = the player's right side — the mirrored hand labels)
    _handL.copy(from).addScaledVector(_toFish, TOW_ARM * h);
    _handL.x -= sx / sl * REEL_HAND_GAP * h; _handL.z -= sz / sl * REEL_HAND_GAP * h;
    _handR.copy(from).addScaledVector(_toFish, (TOW_ARM - 0.12) * h);
    _handR.x += sx / sl * REEL_HAND_GAP * h; _handR.z += sz / sl * REEL_HAND_GAP * h;
    reelFront = 'left';
    pm.userData.handPose = { left: _handL, right: _handR };
    reelHands = true;
    return true;
  };
  const setReelHands = (on) => {
    const pm = ctx.getPlayerModel();
    if (on) {
      if (pm && shot?.phase === 'towed') return setTowHands(pm);
      const f = shot?.fish;
      if (!pm || !f) return false;
      const h = ctx.heightScale?.() || 1;
      // (toward the fish in the body's own frame, kept in front of the chest)
      pm.updateMatrixWorld();
      pm.worldToLocal(_toFish.copy(f.holder.position));
      _toFish.y -= REEL_CHEST_Y * h;
      _toFish.z = Math.max(_toFish.z, 0.2);
      if (_toFish.lengthSq() < 1e-6) _toFish.set(0, 0, 1);
      _toFish.normalize();
      _side.set(_toFish.z, 0, -_toFish.x).normalize();
      // (hand over hand: each turn of the reel the back hand reaches past the front one)
      const u = Math.sin(reelPh * Math.PI);
      const dl = (REEL_HAND_MID + REEL_HAND_SWING * u) * h;
      const dr = (REEL_HAND_MID - REEL_HAND_SWING * u) * h;
      _handL.copy(_toFish).multiplyScalar(dl).addScaledVector(_side, -REEL_HAND_GAP * h);
      _handR.copy(_toFish).multiplyScalar(dr).addScaledVector(_side, REEL_HAND_GAP * h);
      _handL.y += REEL_CHEST_Y * h + Math.max(0, Math.cos(reelPh * Math.PI)) * 0.03 * h;
      _handR.y += REEL_CHEST_Y * h + Math.max(0, -Math.cos(reelPh * Math.PI)) * 0.03 * h;
      reelFront = dl >= dr ? 'left' : 'right';
      pm.userData.handPose = { left: _handL, right: _handR };
      reelHands = true;
      return true;
    }
    if (reelHands && pm && pm.userData.handPose?.left === _handL) pm.userData.handPose = null;
    reelHands = false;
    return false;
  };
  const disposeArrow = (mesh) => {
    mesh.removeFromParent();
    mesh.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose?.();
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m?.dispose?.());
    });
  };
  const setReel = (on) => {
    ctx.setReel?.(on ? {
      onTurns: (turns) => { if (shot?.phase === 'hooked') { shot.reel += turns; shot.idle = 0; reelPh += turns * REEL_HAND_SWAPS; } },
      text: () => 'Reel it in!',
    } : null);
  };
  // The line gone: the arrow and a fish still on it with it (it swims free — out of sight)
  function cutLine() {
    if (!shot) return;
    disposeArrow(shot.mesh);
    if (shot.fish) { look.removeFish(shot.fish); setReel(false); }
    if (shot.phase === 'towed') { shot.tower.release(); gyroRebase(); }
    shot = null;
    line.visible = false;
    ctx.onChange?.();
  }
  /** Looses an arrow on a string from `from` along `dir` (normalised), power 0 … 1. */
  const shoot = (from, dir, power) => {
    if (!under || shot || grab || !ctx.createArrow) return false;
    const mesh = ctx.createArrow();
    mesh.position.copy(from);
    mesh.lookAt(_look.copy(from).add(dir));
    ctx.scene.add(mesh);
    const speed = THREE.MathUtils.lerp(SHOT_SPEED[0], SHOT_SPEED[1], THREE.MathUtils.clamp(power, 0, 1));
    shot = { phase: 'fly', pos: from.clone(), vel: dir.clone().multiplyScalar(speed), mesh, fish: null, t: 0, reel: 0, idle: 0 };
    line.visible = true;
    ctx.onChange?.();
    return true;
  };
  const updateShot = (dt) => {
    if (!shot) return;
    const s = shot;
    s.t += dt;
    lineStart(_from);
    if (s.phase === 'fly') {
      _prev.copy(s.pos);
      s.vel.multiplyScalar(Math.exp(-SHOT_DRAG * dt));
      s.pos.addScaledVector(s.vel, dt);
      const tower = sharks.find((k) => k.hitBy(_prev, s.pos)) || (octopus.hitBy(_prev, s.pos) ? octopus : null);
      let f = tower ? null : look.takeFishOn(_prev, s.pos);
      // (one that can't be caught — a turtle, a whale…: the arrow glances off it and comes back)
      if (f?.bounce) {
        ctx.onGlance?.(f.bounce.sp?.label || 'it', s.pos);
        f = null;
        s.phase = 'back';
        s.mesh.position.copy(s.pos);
      } else if (tower) {
        // Into the shark / octopus: the arrow sticks in it and it bolts, dragging them along the string
        s.phase = 'towed';
        s.tower = tower;
        s.mesh.position.copy(s.pos);
        tower.holder.attach(s.mesh);
        // (the string tied in toward its back, the arrow stuck in pointing forward — it bolts
        // away, so the string trails from its tail to the player)
        if (tower.tailLocal) { s.mesh.position.copy(tower.tailLocal); s.mesh.quaternion.identity(); }
        s.mesh.getWorldPosition(_to);
        s.rope = THREE.MathUtils.clamp(_to.distanceTo(center), TOW_ROPE_MIN, STRING_LEN);
        tower.hook(center);
        startSteer();
        if (tower === octopus) ctx.onOctopusHit?.(s.pos); else ctx.onSharkHit?.(s.pos, tower.name);
        ctx.onChange?.();
      } else if (f) {
        // Speared: the arrow stays in it (moved with it from now on), the reel comes up
        s.phase = 'hooked';
        s.fish = f;
        s.mesh.position.copy(s.pos).lerp(f.holder.position, 0.6);
        f.holder.attach(s.mesh);
        s.idle = 0;
        setReel(true);
        ctx.onSpear?.(f.holder.position);
        ctx.onChange?.();
      } else if (s.phase === 'fly') {
        const level = ctx.getWaterLevel(s.pos.x, s.pos.z);
        const bottom = Number.isFinite(level) ? bottomAt(s.pos.x, s.pos.z, level) : -Infinity;
        if (!Number.isFinite(level) || s.pos.y > level - 0.05) { s.pos.y = Number.isFinite(level) ? level - 0.05 : s.pos.y; s.phase = 'back'; }
        else if (s.pos.y < bottom) { s.pos.y = bottom; s.phase = 'stuck'; s.t = 0; }
        else if (s.pos.distanceTo(_from) >= STRING_LEN || s.vel.length() < SHOT_SLOW) s.phase = 'back';
        s.mesh.position.copy(s.pos);
        if (s.phase === 'fly') s.mesh.lookAt(_look.copy(s.pos).add(s.vel));
      }
    } else if (s.phase === 'towed') {
      // (the shark / octopus is done dragging them: the string snaps)
      if (!s.tower.isTowing() && !haul) {
        s.mesh.getWorldPosition(_to);
        // (run aground: it hauls them on up the shore — updateHaul — else the string snapped)
        if (s.tower.isBeached?.()) {
          haul = { kind: 'shark', dry: 0, t: 0 };
          s.tower.haul?.(true);
          ctx.onSharkBeached?.(_to);
        } else {
          cutLine();
          ctx.onSnap?.(_to);
          return;
        }
      }
    } else if (s.phase === 'stuck') {
      if (s.t >= SHOT_STUCK_S) s.phase = 'back';
    } else if (s.phase === 'back') {
      // Pulled back on the string, tail first
      _away.subVectors(s.pos, _from);
      const d = _away.length();
      if (d < 0.5) { cutLine(); return; }
      s.pos.addScaledVector(_away, -Math.min(d, SHOT_RETURN_SPEED * dt) / d);
      s.mesh.position.copy(s.pos);
      s.mesh.lookAt(_look.copy(s.pos).add(_away));
    } else if (s.phase === 'hooked') {
      const f = s.fish;
      const p = f.holder.position;
      _away.subVectors(p, center);
      let d = _away.length();
      if (d > 1e-4) _away.divideScalar(d); else _away.set(0, 0, 1);
      s.idle += dt;
      // (it swims off on the line; the reel winds it in)
      const wound = s.reel * HOOK_REEL_M;
      s.reel = 0;
      const nd = THREE.MathUtils.clamp(d + HOOK_PULL_SPEED * dt - wound, 0, STRING_LEN);
      f.ph += dt * 16;
      if (f.mixer) { f.mixer.timeScale = f.anim * CREATURE_GRABBED_ANIM; f.mixer.update(dt); }
      const side = Math.sin(f.ph * 0.35) * 0.35 * dt;
      p.set(center.x + _away.x * nd + _away.z * side, center.y + _away.y * nd, center.z + _away.z * nd - _away.x * side);
      const level = ctx.getWaterLevel(p.x, p.z);
      if (Number.isFinite(level)) p.y = THREE.MathUtils.clamp(p.y, bottomAt(p.x, p.z, level) + 0.3, level - 0.3);
      // (head = +X, turned to swim away from the player, thrashing)
      f.holder.rotation.y = Math.atan2(_away.x, _away.z) - Math.PI / 2 + Math.sin(f.ph) * (f.mixer ? 0.25 : 0.45);
      if (nd <= HOOK_LAND_DIST + f.len * 0.3) {
        const len = f.len;
        const info = catchInfo(f);
        cutLine();
        ctx.onCatch?.(len, info);
        return;
      }
      if (s.idle >= HOOK_FREE_S) { cutLine(); ctx.onFree?.(); return; }
    }
    if (!shot) return;
    (s.fish || s.phase === 'towed' ? s.mesh.getWorldPosition(_to) : _to.copy(s.pos));
    const a = lineGeo.attributes.position;
    a.setXYZ(0, _from.x, _from.y, _from.z);
    a.setXYZ(1, _to.x, _to.y, _to.z);
    a.needsUpdate = true;
  };

  // Back to the surface swim (or wherever the controls put them next)
  const end = () => {
    if (!under) return;
    if (haul?.kind === 'shark') shot?.tower?.haul?.(false);
    haul = null;
    cutLine();
    letGo();
    setReelHands(false);
    ride.roll = 0;
    ride.camDist = 0;
    under = false;
    held = false;
    const c = ctx.getControls();
    if (c) {
      if (c.ride === ride) c.ride = null;
      c.holdStill = false;
      c.diveAnim = null;
      c._swimYaw = ride.yaw;
      c.yaw = ride.yaw;
      c.playerY = center.y - pivot();
      c.pitch = Math.min(c.pitch, 0.35);
    }
    const pm = ctx.getPlayerModel();
    if (pm) pm.rotation.x = 0;
    document.body.classList.remove('player-diving');
    ctx.onChange?.();
  };

  // The bow drawn / let down, or after being dragged (faced the shark's way, not the phone's):
  // the phone's tip now is the new rest, so steering picks up from where they face. Its turn isn't
  // ('keepYaw'): the phone held turned left stays turned left — else that became the middle, and
  // straightening the phone turned them right (steer() takes the offset out of baseYaw: no jump)
  function gyroRebase() {
    ctx.readGyro('keepYaw');
    gyroOn = false;
    gyroYaw = 0; gyroPitch = 0;
    baseYaw = ride.yaw;
    stickPitch = aimPitch;
  }
  // Being dragged (the speared shark / octopus, a grabbed fish): the phone's tip now is the
  // steering's rest (its turn kept, as above)
  function startSteer() {
    ctx.readGyro('keepYaw');
    gyroOn = false;
    gyroYaw = 0; gyroPitch = 0;
    towSteer = 0;
    towSteerV = 0;
  }
  // −1 … 1 (+ = left): the phone tilted (leaned about the way it points) or turned left / right
  // since — or the stick sideways; eased
  const readSteer = (dt, c) => {
    const g = ctx.readGyro(false);
    let raw;
    if (g) {
      const a = (g.roll || 0) + g.yaw;
      const m = Math.max(0, Math.abs(a) - TOW_STEER_DEAD);
      raw = THREE.MathUtils.clamp(Math.sign(a) * m / TOW_STEER_FULL, -1, 1);
    } else raw = THREE.MathUtils.clamp(-(c.stickInput?.right || 0), -1, 1);
    towSteer += (raw - towSteer) * (1 - Math.exp(-TOW_STEER_SMOOTH * dt));
    return towSteer;
  };
  // −1 … 1 (+ = up): the phone tipped up / down since — or the stick forward / back (forward =
  // down, as when swimming); eased
  const readSteerV = (dt, c) => {
    const g = ctx.readGyro(false);
    let raw;
    if (g) {
      const a = g.pitch || 0;
      const m = Math.max(0, Math.abs(a) - TOW_STEER_V_DEAD);
      raw = THREE.MathUtils.clamp(Math.sign(a) * m / TOW_STEER_V_FULL, -1, 1);
    } else raw = THREE.MathUtils.clamp(-(c.stickInput?.fwd || 0), -1, 1);
    towSteerV += (raw - towSteerV) * (1 - Math.exp(-TOW_STEER_SMOOTH * dt));
    return towSteerV;
  };

  // What's landed: a job's fish, a wild golden one, a sea creature (its name / icon) or a koi
  const catchInfo = (f) => (f.quest ? { id: f.quest.id, golden: f.quest.golden }
    : f.wildGold ? { wildGold: true }
    : f.sp ? { kind: f.sp.label, icon: f.sp.icon, good: f.sp.good } : {});

  // ── Grabbing a fish ──
  const _grabFwd = new THREE.Vector3();
  const _grabOff = new THREE.Vector3();
  const _grabE = new THREE.Euler(0, 0, 0, 'YXZ');
  const _grabSide = new THREE.Vector3();
  const _grabQ = new THREE.Quaternion();
  const grabTarget = () => (under && !shot && !grab && !ctx.getControls()?.swimLocked && !ctx.bowOut?.()
    ? look.nearestFish(head, GRAB_DIST) : null);
  const grabFish = () => {
    const f = grabTarget();
    if (!f) return false;
    f.grabbed = true;
    // (it bolts on the way it was going, more or less away from them)
    const p = f.holder.position;
    const away = Math.atan2(p.x - center.x, p.z - center.z);
    grab = {
      fish: f, t: 0, dur: rand(GRAB_S[0], GRAB_S[1]),
      heading: away + wrap(f.heading - away) * 0.5, pitch: aimPitch * 0.5, pitchWant: 0,
      speed: GRAB_SPEED * 0.6 * (f.sp?.grabSpeed ?? 1), wander: 0, wanderT: 0,
      mul: f.sp?.grabSpeed ?? 1,
    };
    // (the sea turtle met out of the deep: it takes them down there — GUIDE_*)
    const mid = f.sp?.guide && !deepAt(p.x, p.z) ? ctx.deepMiddle?.() : null;
    if (mid) {
      grab.guide = { x: mid.x, z: mid.z, inDeep: 0, best: Infinity, stuckT: 0, airT: 0, air: null };
      grab.dur = Infinity;
      grab.speed = Math.max(grab.speed, GUIDE_SPEED * 0.6);
    }
    held = false;
    startSteer();
    ctx.onGrab?.(p);
    if (grab.guide) ctx.onTurtleGuide?.();
    ctx.onChange?.();
    return true;
  };
  // Steered onto the shore: caught — out of the water and into the bag (as a speared one)
  const landGrabbed = () => {
    const f = grab.fish;
    grab = null;
    look.removeFish(f, true);
    setReelHands(false);
    gyroRebase();
    ctx.onCatch?.(f.len, { ...catchInfo(f), landed: true });
    ctx.onChange?.();
  };
  function letGo() {
    if (!grab) return;
    const g = grab;
    grab = null;
    if (look.isFish(g.fish)) look.releaseFish(g.fish, g.heading);
    // (gliding on a little the way it was pulling them)
    speed = Math.min(SWIM_SPEED, g.speed);
    setReelHands(false);
    gyroRebase();
    ctx.onChange?.();
  }
  // From the player's middle to the fish in their hands: out from the shoulders along the way
  // they face (the body as last tipped / leaned)
  const grabOffset = (out) => {
    const h = ctx.heightScale?.() || 1;
    const cp = Math.cos(aimPitch);
    _grabFwd.set(Math.sin(ride.yaw) * cp, Math.sin(aimPitch), Math.cos(ride.yaw) * cp);
    if (shoulderOk) {
      _grabE.set(-ride.pitch, ride.yaw, -ride.roll, 'YXZ');
      out.set(_shL.x, _shL.y - pivot(), _shL.z).applyEuler(_grabE);
    } else out.set(0, 0, 0).addScaledVector(_grabFwd, 0.5 * h);
    // (a big one's held toward its tail — its middle farther on)
    return out.addScaledVector(_grabFwd, GRAB_ARM * h + (grab?.fish.holdBack || 0));
  };
  // It swims on (weaving, tiring, steered; turned back from shallows / the surface / the
  // bottom) and they come along behind, facing it — nx/ny/nz: where the body's middle goes
  const _grabPos = new THREE.Vector3();
  // The guiding turtle (GUIDE_*): it heads for the deep's middle — or air in its path, low on
  // breath — down to GUIDE_DEPTH; → the pitch it wants, its heading turned that way
  const _guideAir = new THREE.Vector3();
  const guideTurtle = (dt, g, p) => {
    const gd = g.guide;
    const lev = ctx.getWaterLevel(p.x, p.z);
    const fwd = Math.max(1, g.speed);
    // (getting there: into the deep far enough → it lets go a little later)
    const dist = Math.hypot(gd.x - p.x, gd.z - p.z);
    if (deepAt(p.x, p.z)) gd.inDeep += fwd * dt;
    if (gd.inDeep >= GUIDE_ARRIVE_IN || dist < 6) {
      g.guide = null;
      g.dur = g.t + rand(GUIDE_FREE_S[0], GUIDE_FREE_S[1]);
      ctx.onTurtleArrive?.();
      return null;
    }
    // (no closer for a while — a shore in the way: it gives up, a ride like any other)
    if (dist < gd.best - GUIDE_STUCK_M) { gd.best = dist; gd.stuckT = 0; }
    else if ((gd.stuckT += dt) > GUIDE_STUCK_S) { g.guide = null; g.dur = g.t + rand(GRAB_S[0], GRAB_S[1]) * 0.5; return null; }
    // (low on breath: bubbles put right in its way, and it swims them through)
    gd.airT -= dt;
    if (gd.air) {
      const ax = gd.air.x - p.x, az = gd.air.z - p.z;
      // (passed it — or it's well off to one side: done with it)
      if (ax * Math.sin(g.heading) + az * Math.cos(g.heading) < -0.5 || Math.hypot(ax, az) > fwd * GUIDE_AIR_AHEAD_S * 2.5) gd.air = null;
    }
    if (!gd.air && gd.airT <= 0 && (ctx.getAir?.() ?? 1) < GUIDE_AIR_LOW && Number.isFinite(lev)) {
      const ahead = fwd * GUIDE_AIR_AHEAD_S;
      const cp = Math.cos(g.pitch);
      const x = p.x + Math.sin(g.heading) * cp * ahead, z = p.z + Math.cos(g.heading) * cp * ahead;
      const l2 = ctx.getWaterLevel(x, z);
      if (Number.isFinite(l2)) {
        const y = THREE.MathUtils.clamp(p.y + Math.sin(g.pitch) * ahead, bottomAt(x, z, l2) + 1.5, l2 - 1.2);
        if (look.airOnPath(x, y, z)) { gd.air = _guideAir.set(x, y, z); gd.airT = GUIDE_AIR_EVERY_S; }
      }
    }
    // (where it heads: the air, else the deep's middle — down to GUIDE_DEPTH)
    let tx = gd.x, tz = gd.z, ty = Number.isFinite(lev) ? Math.max(bottomAt(p.x, p.z, lev) + 2, lev - GUIDE_DEPTH) : p.y;
    // (the player's held behind and a little under it: aimed a little over the bubbles)
    if (gd.air) { tx = gd.air.x; tz = gd.air.z; ty = gd.air.y + 0.25; }
    const want = Math.atan2(tx - p.x, tz - p.z);
    const turn = gd.air ? GUIDE_TURN * 2 : GUIDE_TURN;
    g.heading += THREE.MathUtils.clamp(wrap(want - g.heading), -turn * dt, turn * dt);
    const hd = Math.max(1, Math.hypot(tx - p.x, tz - p.z));
    return THREE.MathUtils.clamp(Math.atan2(ty - p.y, gd.air ? hd : Math.max(hd, 8)), -0.7, 0.5);
  };
  const updateGrab = (dt, steerS, steerV = 0) => {
    const g = grab;
    const f = g.fish;
    g.t += dt;
    if (g.guide) {
      const p = f.holder.position;
      const pw = guideTurtle(dt, g, p);
      if (pw != null) {
        g.speed += (GUIDE_SPEED - g.speed) * (1 - Math.exp(-2 * dt));
        g.pitch += (pw - g.pitch) * (1 - Math.exp(-2.5 * dt));
        const cp = Math.cos(g.pitch);
        _grabPos.set(p.x + Math.sin(g.heading) * cp * g.speed * dt, p.y + Math.sin(g.pitch) * g.speed * dt, p.z + Math.cos(g.heading) * cp * g.speed * dt);
        const levN = ctx.getWaterLevel(_grabPos.x, _grabPos.z);
        if (!Number.isFinite(levN) || levN - ctx.getBottom(_grabPos.x, _grabPos.z) < Math.max(GRAB_LAND_DEPTH * 1.5, f.radius * 2)) _grabPos.copy(p);
        const k = 1 - Math.exp(-TOW_TURN * 1.4 * dt);
        ride.yaw += wrap(g.heading - ride.yaw) * k;
        aimPitch += (g.pitch - aimPitch) * k;
        return _grabPos.sub(grabOffset(_grabOff));
      }
    }
    const want = THREE.MathUtils.lerp(GRAB_SPEED, GRAB_SPEED_END, Math.min(1, g.t / g.dur)) * g.mul;
    g.speed += (want - g.speed) * (1 - Math.exp(-3 * dt));
    g.wanderT -= dt;
    if (g.wanderT <= 0) {
      g.wander = rand(-1, 1) * GRAB_WANDER; g.wanderT = rand(0.5, 1.4);
      g.pitchWant = rand(-GRAB_PITCH, GRAB_PITCH);
    }
    g.heading += (g.wander * (1 - Math.abs(steerS)) + steerS * GRAB_STEER) * dt;
    const p = f.holder.position;
    const ax = p.x + Math.sin(g.heading) * 1.5, az = p.z + Math.cos(g.heading) * 1.5;
    const levA = ctx.getWaterLevel(ax, az);
    // (shallows ahead: it turns back on its own — unless it's being steered there; one that
    // can't be caught — a turtle, a whale… — always turns back: it won't be run ashore)
    const shoal = f.sp?.minDepth ? f.sp.minDepth * 0.6 : 1.2;
    if (!Number.isFinite(levA) || levA - bottomAt(ax, az, levA) < shoal) g.heading += (f.catchable ? 1.8 * (1 - Math.abs(steerS)) : 2.6) * dt;
    // (steered up / down: it points that way — less of its own wandering the more it's steered)
    const av = Math.abs(steerV);
    let pw = g.pitchWant * (1 - av) + steerV * GRAB_STEER_PITCH;
    const lev = ctx.getWaterLevel(p.x, p.z);
    if (Number.isFinite(lev)) {
      if (p.y > lev - 1) pw = Math.min(pw, -GRAB_PITCH * (1 - av));
      else if (p.y < bottomAt(p.x, p.z, lev) + 1) pw = Math.max(pw, GRAB_PITCH * (1 - av));
    }
    g.pitch += (pw - g.pitch) * (1 - Math.exp(-(1.5 + 2 * av) * dt));
    const cp = Math.cos(g.pitch);
    _grabPos.set(p.x + Math.sin(g.heading) * cp * g.speed * dt, p.y + Math.sin(g.pitch) * g.speed * dt, p.z + Math.cos(g.heading) * cp * g.speed * dt);
    // (into water too shallow for it — the shore: landed)
    const levN = ctx.getWaterLevel(_grabPos.x, _grabPos.z);
    if (f.catchable && (!Number.isFinite(levN) || levN - ctx.getBottom(_grabPos.x, _grabPos.z) < GRAB_LAND_DEPTH)) g.landed = true;
    // (one that can't be: kept off the shore — it only swims where it's deep enough)
    else if (!f.catchable && (!Number.isFinite(levN) || levN - ctx.getBottom(_grabPos.x, _grabPos.z) < Math.max(GRAB_LAND_DEPTH * 1.5, f.radius * 2))) _grabPos.copy(p);
    // (they face it — eased, so a sharp turn swings them round behind it)
    const k = 1 - Math.exp(-TOW_TURN * 1.4 * dt);
    ride.yaw += wrap(g.heading - ride.yaw) * k;
    aimPitch += (g.pitch - aimPitch) * k;
    return _grabPos.sub(grabOffset(_grabOff));
  };
  // The fish kept in their hands where the body ended up; thrashing; the hands round it
  const placeGrabbed = (dt) => {
    const f = grab.fish;
    const p = f.holder.position;
    p.copy(center).add(grabOffset(_grabOff));
    f.ph += dt * 18;
    f.holder.rotation.set(0, grab.heading - Math.PI / 2 + Math.sin(f.ph) * 0.3, grab.pitch);
    const pm = ctx.getPlayerModel();
    if (!pm) return;
    // (in the body's own frame, as the controls are about to place it — no lag behind the fish:
    // the way they face and their left turned back by the body's tip / lean)
    const h = ctx.heightScale?.() || 1;
    _grabQ.setFromEuler(_grabE.set(-ride.pitch, ride.yaw, -ride.roll, 'YXZ')).invert();
    _grabFwd.applyQuaternion(_grabQ);   // (grabOffset left it the way they face, in the world)
    _grabSide.set(Math.cos(ride.yaw), 0, -Math.sin(ride.yaw)).applyQuaternion(_grabQ);   // (the player's left)
    if (shoulderOk) _grabOff.copy(_shL);
    else _grabOff.set(0, pivot(), 0).addScaledVector(_grabFwd, 0.5 * h);
    _grabOff.addScaledVector(_grabFwd, GRAB_ARM * h);
    // (left = the player's right side — the mirrored hand labels)
    _handL.copy(_grabOff).addScaledVector(_grabSide, -GRAB_HAND_GAP * h);
    _handR.copy(_grabOff).addScaledVector(_grabSide, GRAB_HAND_GAP * h);
    pm.userData.handPose = { left: _handL, right: _handR };
    reelHands = true;
  };

  // Steered ashore: dragged on their front up out of the water behind the fish / the beached
  // shark till they're HAUL_DIST onto dry land — then the fish is caught / the shark let go, and
  // the dive's over (they're on land)
  const _haulTo = new THREE.Vector3();
  const updateHaul = (dt, c) => {
    const h = haul;
    h.t += dt;
    const k = 1 - Math.exp(-6 * dt);
    aimPitch += (0 - aimPitch) * k;
    ride.roll += (0 - ride.roll) * k;
    const px = center.x, pz = center.z;
    let nx = px, nz = pz, leadY = center.y;
    if (h.kind === 'fish' && grab) {
      // (the fish flops on the way it was going, over the ground; they come behind it)
      const g = grab;
      g.pitch += (0 - g.pitch) * k;
      g.speed = Math.max(HAUL_FISH_SPEED, g.speed * Math.exp(-0.5 * dt));
      const fp = g.fish.holder.position;
      fp.x += Math.sin(g.heading) * g.speed * dt;
      fp.z += Math.cos(g.heading) * g.speed * dt;
      ride.yaw += wrap(g.heading - ride.yaw) * k;
      grabOffset(_grabOff);
      nx = fp.x - _grabOff.x; nz = fp.z - _grabOff.z; leadY = fp.y - _grabOff.y;
    } else if (h.kind === 'shark' && shot?.phase === 'towed') {
      // (the string reeled short as the shark slides on up the shore; they're pulled after it)
      shot.rope = Math.max(HAUL_ROPE_MIN, shot.rope - HAUL_ROPE_RATE * dt);
      shot.mesh.getWorldPosition(_haulTo);
      const dx = _haulTo.x - px, dz = _haulTo.z - pz;
      const d = Math.hypot(dx, dz);
      if (d > shot.rope) { nx = px + dx * (d - shot.rope) / d; nz = pz + dz * (d - shot.rope) / d; }
      if (d > 1e-3) ride.yaw += wrap(Math.atan2(dx, dz) - ride.yaw) * k;
      leadY = _haulTo.y;
    }
    // (lying on their front: the middle BOTTOM_CLEAR over the ground / the shallows' bottom —
    // in deeper water still swimming, easing toward the height of what pulls them)
    let ny = floorAt(nx, nz) + BOTTOM_CLEAR;
    const level = ctx.getWaterLevel(nx, nz);
    if (Number.isFinite(level) && depthAt(nx, nz) > HAUL_DRY && level - SURFACE_UNDER > ny) {
      ny = THREE.MathUtils.clamp(center.y + (leadY - center.y) * k, ny, level - SURFACE_UNDER);
    }
    if (depthAt(nx, nz) <= HAUL_DRY) h.dry += Math.hypot(nx - px, nz - pz);
    center.set(nx, Number.isFinite(ny) ? ny : center.y, nz);
    c.yaw = ride.yaw;
    lastYaw = c.yaw;
    const piv = pivot();
    ride.pivot = piv;
    ride.y = center.y - piv;
    c.playerX = center.x;
    c.playerZ = center.z;
    c.playerY = ride.y;
    ride.pitch += (0 - ride.pitch) * k;
    ride.camPitch = 0.25;
    c.diveAnim = 'swimAim';
    if (h.kind === 'fish' && grab) placeGrabbed(dt); else setReelHands(true);
    // (far enough up the shore — or it's taking too long, or what pulled them is gone)
    const lost = h.kind === 'fish' ? !grab : shot?.phase !== 'towed';
    if (h.dry >= HAUL_DIST || h.t >= HAUL_MAX_S || lost) {
      if (h.kind === 'fish' && grab) landGrabbed();
      end();
    }
  };

  // Dragged by the speared shark / octopus: kept within the string's length of the arrow, turned to face it
  const _towAt = new THREE.Vector3();
  const tow = (dt, c, pos) => {
    shot.mesh.getWorldPosition(_towAt);
    _away.subVectors(pos, _towAt);
    const d = _away.length();
    if (d > shot.rope) pos.addScaledVector(_away, -(d - shot.rope) / d);
    const dx = _towAt.x - pos.x, dy = _towAt.y - pos.y, dz = _towAt.z - pos.z;
    const k = 1 - Math.exp(-TOW_TURN * dt);
    ride.yaw += wrap(Math.atan2(dx, dz) - ride.yaw) * k;
    aimPitch += (THREE.MathUtils.clamp(Math.atan2(dy, Math.hypot(dx, dz)), -PITCH_MAX, PITCH_MAX) - aimPitch) * k;
    c.yaw = ride.yaw;
    lastYaw = c.yaw;
  };
  const yawOffset = (yaw) => THREE.MathUtils.clamp(yaw * YAW_GAIN, -YAW_OFFSET_MAX, YAW_OFFSET_MAX);
  // The way they face: the gyro (absolute tip, offset + steady turn), else the stick
  const steer = (dt, c) => {
    // (yaw turned by something else since — a touch drag on the camera)
    baseYaw += wrap(c.yaw - lastYaw);
    const g = ctx.readGyro(false);
    if (g) {
      if (!gyroOn) {
        // (from the way they face now, however the phone's turned / tipped)
        gyroOn = true; gyroYaw = g.yaw; gyroPitch = g.pitch;
        baseYaw -= yawOffset(g.yaw);
        basePitch = aimPitch - g.pitch * PITCH_GAIN;
      }
      const k = 1 - Math.exp(-GYRO_SMOOTH * dt);
      gyroYaw += wrap(g.yaw - gyroYaw) * k;
      gyroPitch += (g.pitch - gyroPitch) * k;
      const yawAbs = Math.abs(gyroYaw);
      if (yawAbs > TURN_DEADZONE) {
        baseYaw += Math.sign(gyroYaw) * Math.min(TURN_RATE_MAX, (yawAbs - TURN_DEADZONE) * TURN_RATE) * dt;
      }
      ride.yaw = baseYaw + yawOffset(gyroYaw);
      aimPitch = THREE.MathUtils.clamp(basePitch + gyroPitch * PITCH_GAIN, -PITCH_MAX, PITCH_MAX);
      stickPitch = aimPitch;
    } else {
      if (gyroOn) { gyroOn = false; baseYaw = ride.yaw; }
      const s = c.stickInput || { fwd: 0, right: 0 };
      baseYaw -= s.right * STICK_TURN * dt;   // (yaw + = left)
      stickPitch = THREE.MathUtils.clamp(stickPitch - s.fwd * STICK_PITCH * dt, -PITCH_MAX, PITCH_MAX);
      ride.yaw = baseYaw;
      aimPitch = stickPitch;
    }
    c.yaw = ride.yaw;
    lastYaw = c.yaw;
  };

  return {
    /** Each frame before the controls place the player. */
    update(dt) {
      const c = ctx.getControls();
      const can = canDive();
      if (under && (!c || !ctx.allowed() || c.ride !== ride)) end();
      if (!under && held && can) start();
      if (can !== canWas) { canWas = can; ctx.onChange?.(); }
      if (!under) return;
      dt = Math.min(Math.max(dt || 0, 0), 0.1);
      t += dt;
      // (anything pulling them: the camera drawn back a little)
      const pulled = !!haul || !!grab || shot?.phase === 'towed';
      ride.camDist = (ride.camDist || 0) + ((pulled ? PULL_CAM_BACK : 0) - (ride.camDist || 0)) * (1 - Math.exp(-PULL_CAM_RATE * dt));
      if (haul) { updateHaul(dt, c); return; }
      // (nothing comes out under water — the phone's buttons included — but the bow, drawn)
      // Out of breath (bootstrapGameApp.js — c.swimLocked): no more swimming, just sinking
      // from where they are, down to the bottom (not back up to the surface first)
      const drowning = !!c.swimLocked;
      if (drowning) { held = false; if (shot) cutLine(); }
      // (a fish held: out of breath / gone from the water — a job cleared it — lets it go)
      if (grab && (drowning || !look.isFish(grab.fish))) letGo();
      measureShoulders();
      const towed = !drowning && shot?.phase === 'towed';
      const grabbing = !drowning && !!grab;
      const aiming = !drowning && !towed && !grabbing && !!ctx.bowOut?.();
      if (!aiming) ctx.putAway?.();
      // (the bow drawn / let down: the phone's tip now is the gyro's new rest, keeping the way
      // they face and the phone's turn — the pose at the dive's start, often the phone tipped back flat to press Dive,
      // is a bad frame for a bow held up like a gun: its turn read as a tip, aim off or backwards)
      if (aiming !== aimingWas) { aimingWas = aiming; gyroRebase(); }
      // (dragged along: the phone's tilt / the stick steers whatever's pulling)
      // (the octopus goes where it likes)
      // (the guiding turtle goes where it's going — GUIDE_*)
      const steerable = (grabbing && !grab.guide) || (towed && !!shot.tower.steerable);
      const steerS = steerable ? readSteer(dt, c) : 0;
      const steerV = steerable ? readSteerV(dt, c) : 0;
      if (towed) shot.tower.steer?.(steerS, steerV);
      if (towed || grabbing) { /* (faced by tow / updateGrab, below) */ } else if (!drowning) steer(dt, c);
      else { aimPitch += (0 - aimPitch) * (1 - Math.exp(-2 * dt)); c.yaw = ride.yaw; lastYaw = c.yaw; }
      // (leaning into the turn)
      ride.roll += ((steerable ? steerS * TOW_ROLL_MAX : 0) - ride.roll) * (1 - Math.exp(-TOW_ROLL_RATE * dt));
      // (the bow drawn, the line out or a fish held: not swimming themselves)
      const moving = held && !aiming && !shot && !grab;
      const boost = ctx.speedScale?.() ?? 1;   // (Town's golden elixir)
      speed += ((moving ? SWIM_SPEED * boost : 0) - speed) * (1 - Math.exp(-(moving ? ACCEL * boost : STOP_RATE) * dt));
      vDown *= Math.exp(-2.5 * dt);
      const cp = Math.cos(aimPitch), sp = Math.sin(aimPitch);
      let nx = center.x + Math.sin(ride.yaw) * cp * speed * dt;
      let nz = center.z + Math.cos(ride.yaw) * cp * speed * dt;
      let ny = center.y + sp * speed * dt - vDown * dt - (drowning ? DROWN_SINK * dt : 0);
      if (towed) { _prev.set(nx, ny, nz); tow(dt, c, _prev); nx = _prev.x; ny = _prev.y; nz = _prev.z; }
      else if (grabbing) {
        const gp = updateGrab(dt, steerS, steerV);
        nx = gp.x; ny = gp.y; nz = gp.z;
        c.yaw = ride.yaw;
        lastYaw = c.yaw;
        // (into the shallows: it hauls them on up the shore, then it's caught — updateHaul)
        if (grab.landed) haul = { kind: 'fish', dry: 0, t: 0 };
      }
      const level = ctx.getWaterLevel(nx, nz);
      if (!Number.isFinite(level)) { end(); return; }
      // (the bottom slides them up along it; water too shallow to be under → up, out of the dive)
      const bottom = bottomAt(nx, nz, level);
      const top = level - SURFACE_UNDER;
      if (ny < bottom + BOTTOM_CLEAR) ny = bottom + BOTTOM_CLEAR;
      if (ny > top) {
        if (bottom + BOTTOM_CLEAR > top || (!drowning && !towed && !grabbing && t > SURFACE_EXIT_S && aimPitch > 0.05)) {
          center.set(nx, Math.min(ny, level), nz);
          end();
          return;
        }
        ny = top;
      }
      center.set(nx, ny, nz);
      const piv = pivot();
      ride.pivot = piv;
      ride.y = center.y - piv;
      c.playerX = center.x;
      c.playerZ = center.z;
      c.playerY = ride.y;
      const swimming = speed > 0.35;
      // (a fish on the line, the bow put away: both hands on the string — setReelHands)
      const reeling = !aiming && !drowning && (shot?.phase === 'hooked' || towed) && setReelHands(true);
      if (!reeling && !grabbing) setReelHands(false);
      // (a fish held: kept in their hands, the hands round it; it wriggles free in time)
      if (grabbing && grab) {
        placeGrabbed(dt);
        if (grab.t >= grab.dur) { letGo(); ctx.onGrabFree?.(); }
      }
      // (the bow: treading, the arms on the IK holding it — or holding the string; dragged along
      // — the string, a fish: swimming, the arms on the IK reaching out)
      c.diveAnim = towed || grabbing ? 'swimAim' : swimming ? 'swim' : aiming || reeling ? 'treadAim' : 'tread';
      // (treading upright, the body isn't tipped all the way — eased between the two; aiming,
      // hardly at all: the arms point the bow)
      const shown = swimming || towed || grabbing ? aimPitch : aimPitch * (aiming ? AIM_PITCH_SHARE : TREAD_PITCH_SHARE);
      ride.pitch += (shown - ride.pitch) * (1 - Math.exp(-6 * dt));
      // (aiming, the camera looks right along the aim — the crosshair's where the arrow goes)
      ride.camPitch = -aimPitch * (aiming ? 1 : CAM_PITCH_SHARE);
    },
    /** After the controls: the camera kept over the bottom; the look; fish and bubbles. */
    afterControls(dt, camera) {
      if (under && camera) {
        const p = camera.position;
        const lev = ctx.getWaterLevel(p.x, p.z);
        if (Number.isFinite(lev)) {
          // (kept over the bottom, and under the surface — it looks on from under the water)
          const lo = bottomAt(p.x, p.z, lev) + CAM_GROUND_CLEAR;
          const hi = lev - CAM_SURFACE_UNDER;
          const y = Math.max(lo, Math.min(hi, p.y));
          if (y !== p.y) { p.y = y; camera.lookAt(center.x, center.y + 0.2, center.z); camera.updateMatrixWorld(); }
        }
      }
      head.set(center.x + Math.sin(ride.yaw) * Math.cos(aimPitch) * 0.45,
        center.y + Math.sin(aimPitch) * 0.45 + 0.1, center.z + Math.cos(ride.yaw) * Math.cos(aimPitch) * 0.45);
      const sdt = Math.min(Math.max(dt || 0, 0), 0.1);
      const night = ctx.getNight?.() ?? 0;
      // (the deep: the sharks' home — out of it, SHARK_SHALLOW_SHARE of their chance; the night
      // octopus only there)
      const deep = under && deepAt(center.x, center.z);
      for (const k of sharks) {
        k.update(sdt, { under, center: under ? center : null, facing: ride.yaw, night, chance: deep ? 1 : SHARK_SHALLOW_SHARE, quiet: octopus.isHere() || sharks.some((o) => o !== k && o.isHere()) });
      }
      // (holding on to a grabbed fish, they're pulled away from the octopus: it lets them go)
      octopus.update(sdt, { under, center: under ? center : null, facing: ride.yaw, night, chance: deep ? 1 : 0, quiet: sharkHere(), escape: !!grab });
      if (under) updateShot(sdt);
      look.update(dt, { camera, under, center: under ? center : null, head: under ? head : null, moving: speed > 0.35, night, swimSpeed: speed, heading: ride.yaw, clear: (ctx.speedScale?.() ?? 1) > 1 });
    },
    setHeld(on) {
      held = !!on;
      if (held && !under && canDive()) start();
    },
    isHeld: () => held,
    isUnder: () => under,
    /** Where the head is (a spot just ahead of the body's middle, the way they face). */
    headPos: (out) => out.copy(head),
    shoot,
    /** An arrow out on its string (no other shot till it's back / the fish is landed). */
    lineOut: () => !!shot,
    isHooked: () => shot?.phase === 'hooked',
    canDive,
    end,
    spawnQuestFish: (o) => look.spawnQuestFish(o),
    hasQuestFish: (id) => look.hasQuestFish(id),
    questFishPos: (id) => look.questFishPos(id),
    clearQuestFish: () => look.clearQuestFish(),
    clear() { end(); held = false; look.clear(); for (const k of sharks) k.clear(); octopus.clear(); },
    /** Being dragged by a speared shark / octopus. */
    isTowed: () => shot?.phase === 'towed',
    /** A fish held, pulling them along. */
    isGrabbing: () => !!grab,
    /** The town's interact bar under water: Grab fish (one within reach) / Let go (holding one). */
    grabActs: () => (grab ? [{ key: 'divelet', label: 'Let go', onClick: letGo }]
      : grabTarget() ? [{ key: 'divegrab', label: `Grab ${grabTarget().sp?.label.toLowerCase() || 'fish'}`, onClick: grabFish }] : []),
    grabFish,
    letGo,
    debug: () => ({ haul: haul && { ...haul }, camDist: ride.camDist, under, held, speed, grab: grab && { t: grab.t, dur: grab.dur, heading: grab.heading, speed: grab.speed, pitch: grab.pitch, guide: grab.guide && { ...grab.guide } }, deep: () => deepAt(center.x, center.z), air: () => ctx.getAir?.(), roll: ride.roll, steer: towSteer, steerV: towSteerV, grabFish, aimGrab: (h) => { if (grab) grab.heading = h; }, nearest: () => look.nearestFish(head, 99)?.holder.position.clone() ?? null, shot: shot && { phase: shot.phase, pos: shot.pos.clone(), fish: !!shot.fish }, yaw: ride.yaw, pitch: aimPitch, shownPitch: ride.pitch, center: center.clone(), gyroOn,
      cameraUnder: look.isCameraUnder(), fish: look.fishCount(), start, end, fishAt: look.fishAt,
      shark: shark.debug, spawnShark: () => shark.spawnNow(center, ride.yaw),
      hammerhead: hammerhead.debug, spawnHammerhead: () => hammerhead.spawnNow(center, ride.yaw),
      creatureAt: (id, dx = 0, dz = 2) => look.creatureAt(id, center.x + dx, center.y, center.z + dz, center),
      octopus: octopus.debug, spawnOctopus: () => octopus.spawnNow(center, ride.yaw),
      ventAt: (dx, dz) => look.ventAt(center, dx, dz), airCount: () => look.airCount(), vents: () => look.ventList() }),
  };
}
