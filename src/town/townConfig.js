// Town mode's tuning constants and small helpers, shared by the townMode*.js modules
// (see townMode.js for how the town is put together).

import * as THREE from 'three';
import { glbCharacterConfig } from '../models/glbCharacterModel.js';

// ── Layout ──
// The town's area of the island (world m, the houses are around (−44, −48)), the wider area the
// townsfolk (and the bandits, camped far out) walk, and a point on the town's road (stage 3's
// route runs through town) that the walkable area is grown from
export const TOWN_BOUNDS = { minX: -90, maxX: -4, minZ: -94, maxZ: -8 };
export const NAV_BOUNDS = { minX: -98, maxX: 42, minZ: -100, maxZ: 32 };
// the cart's drive grid (townDrive.js): the town's and on north — the dirt path up the mountain
// to the wizard's cabin loops out past z 50 first
export const DRIVE_BOUNDS = { minX: -98, maxX: 42, minZ: -100, maxZ: 68 };
export const NAV_CELL = 1.25;
export const NAV_START = { x: -24.9, z: -31.5 };
// The two market stalls (townLayout.js): on the grass at the road's edge across from the little
// green before the market, one at the head of each road up either side of it, turned to face
// the campfire (or `yaw`, if given: the way their customers stand). Nudged up to
// MARKET_STALL_NUDGE m to fit; one that doesn't fit (another map) falls back to a spot beside
// the market's door
export const MARKET_STALL_SPOTS = [
  { x: -42.3, z: -55.7 },
  { x: -52.1, z: -46.2 },
];
export const MARKET_STALL_NUDGE = 1;
export const BUILDING_RE = /house|building|cabin/i;
export const RESTAURANT_RE = /restaurant/i;   // (the map's restaurant — townRestaurant.js; not a home)
// (a tree model, not a house built into one — tree_trunk_house.glb)
export const TREE_RE = /tree(?!.*house)/i;
export const STUMP_RE = /tree_12\.glb/i;   // the pack's cut stump (a "tree" file): not chopped; felled trees leave one (townTrees.js)
// Where each house model's front door is (its own frame — the GLB's axes): the wall it's in
// ('+x' / '-x' / '+z' / '-z'), how far along that wall from its middle (`at`, -1 … 1 of the
// half width: x along a ±z wall, z along a ±x wall) and how far the door sits in from the
// model's bounds on that side (`inset`, of the half depth: steps, a porch, overhangs stick out
// past it — measured by a ray at door height). A door in an angled wall gives its spot (`point`,
// [x, z] of the half width / depth from the middle) and the way out (`normal`, [x, z]) instead.
// The shops are entered there. Walking in: across a line DOOR_ENTER_PAST out from the door spot
// outside (`out` m from the door, past a roof overhang — see HOUSE_DOOR_MAX_OUT), or with `enter`
// within that many m of the spot.
export const HOUSE_DOORS = {
  'medieval_building_002.glb': { side: '-x', at: 0.35, inset: 0.65 },
  'medieval_building_004.glb': { side: '+z', at: 0.45, inset: 0.38 },
  'medieval_building_005.glb': { side: '+x', at: 0.36, inset: 0.55 },
  // (the door in the back corner wall — the front one's up a flight of stairs)
  'fantasy_house.glb': { point: [0.53, -0.5], normal: [1, -1] },
  'fantasy_house_(1)_with_interior.glb': { side: '+z', at: 0, inset: 0.06, pane: { w: 0.9, h: 1.7, arch: true } },   // (a walk-in house now — its doorway: walkInHouses.js)
  // (the door in the trunk, under the mossy roof — the base mound sticks out past it)
  'tree_trunk_house.glb': { side: '+z', at: 0.08, inset: 0.75, pane: { w: 1, h: 1.9, arch: true } },
};
// Extra houses out of town (model file → { price }): found anywhere in NAV_BOUNDS, nobody lives
// there — a home the player can buy as well as their own (townHomes.js; first come in a shared town)
export const EXTRA_HOUSES = {
  'tree_trunk_house.glb': { price: 300 },
};
// (pane: the door's size in m — the pane that shows its room (townRooms.js setDoor); 0.9 × 1.8 if not given)
export const HOUSE_DOOR_OUT = 0.45;         // m out from the door: the door spot outside (on the top step)…
export const HOUSE_DOOR_MAX_OUT = 3.5;      // …or further out (up to this), past a roof overhang the height ray lands on
export const HOUSE_DOOR_STEP = 0.5;         // m above the lowest ground in front of the door the spot may stand (porch steps)
export const DOOR_ENTER_PAST = 0.1;         // m out past the door spot: the line where walking toward the house goes in…
export const DOOR_ENTER_HALF_WIDTH = 0.6;   // …this far to either side of the door
export const TREE_TRUNK_RADIUS = 0.6;
// ── Clock ── at night an hour = 20 s; by day the clock runs DAY_SLOWDOWN × slower (an hour = 40 s)
// — the day (NIGHT_TO_H … NIGHT_FROM_H) ~10 min, the night ~3 min (`clockRate`, `realSecsBetween`)
export const MINUTES_PER_SEC = 3;           // town minutes a real second, at night
export const DAY_SLOWDOWN = 2;              // by day: MINUTES_PER_SEC / this
export const START_MINUTES = 8 * 60;
export const NIGHT_FROM_H = 21;
export const NIGHT_TO_H = 5.5;
const isNightHour = (h) => h >= NIGHT_FROM_H || h < NIGHT_TO_H;
// Town minutes a real second at hour h (0…24)
export const clockRate = (h) => (isNightHour(h) ? MINUTES_PER_SEC : MINUTES_PER_SEC / DAY_SLOWDOWN);
// Real seconds the clock takes from town minute `from` to `to` (to ≥ from; any minutes, past 1440 too)
export const realSecsBetween = (from, to) => {
  let s = 0;
  let m = from;
  while (m < to - 1e-6) {
    const base = Math.floor(m / 1440) * 1440;
    const edges = [NIGHT_TO_H * 60, NIGHT_FROM_H * 60, 1440 + NIGHT_TO_H * 60].map((e) => base + e);
    const next = Math.min(to, edges.find((e) => e > m + 1e-6));
    s += (next - m) / clockRate(((m % 1440) + 1440) % 1440 / 60);
    m = next;
  }
  return s;
};
// Twilight: for this many hours before night / after it the town darkens / brightens
// (T.nightLevel 0 → 1): the sun and sky (bootstrapGameApp.js), the sea, the road lamps and
// the campfires' glow fade with it, so nothing jumps at NIGHT_FROM_H / NIGHT_TO_H
export const TWILIGHT_H = 1.5;
// At night the player takes a lantern out (bootstrapGameApp.js) once this far from the nearest
// house (m, past its edge), and puts it away again back within LANTERN_PUT_AWAY_DIST
export const LANTERN_DIST = 12;
export const LANTERN_PUT_AWAY_DIST = 9;
export const LANTERN_FROM_DARK = 0.35;      // T.nightLevel from which it comes out (dusk / dawn)
// Town's lights (townLights.js): the map's road lamps glow at night, and the nearest of them
// and the campfires get one of TOWN_LIGHT_SLOTS real point lights (each costs every lit
// material per pixel, so not one a lamp); the fires' are lit by day too, dimmer
export const TOWN_LIGHT_SLOTS = 4;
export const TOWN_LIGHT_MAX_DIST = 70;      // m from the player: no light for a spot further than this
export const TOWN_LIGHT_FADE_S = 0.6;       // s a slot takes to fade in / out when it moves to another spot
export const TOWN_LAMP_LIGHT = Object.freeze({ color: 0xfff1c1, intensity: 2.6, distance: 26, decay: 0.6 });
export const TOWN_FIRE_LIGHT = Object.freeze({ color: 0xff9440, intensity: 3.2, distance: 18, decay: 0.7, y: 0.6, day: 0.3 });
export const TOWN_FIRE_GLOW_NIGHT = 2.6;    // × the campfire's ground glow at night
// ── People ──
export const TOWN_MAX_BODIES = 12;   // townsfolk drawn at once (the nearest)
export const BODY_DIST = 42;                // m — drawn within this…
export const BODY_RELEASE_DIST = 48;        // …and put away past this
export const WALK_SPEED = 1.25;             // m/s
export const RUN_SPEED = 3.6;               // m/s (fleeing, guards answering a crime)
export const TALK_RANGE = 2.4;              // m — 💬 shows for townsfolk this close
export const SPEECH_DIST = 18;              // m — townsfolk this close are heard (spoken — townMode.js speakNear, quieter further off)…
export const SPEECH_SHOUT_DIST = 34;        // m — …and a shout this far
export const PLAYER_PUSH_DIST = 0.55;       // m — townsfolk step out of the player's way
export const NEEDS = { energyDrain: 1 / 420, sleepGain: 1 / 80, hungerRate: 1 / 300, socialRate: 1 / 260 };
export const WORK_PAY = 1;                  // coins a guard / the sheriff earns per stint of work
export const GIFT_COINS = 5;                // 🪙 Give
export const FRIEND_ATTITUDE = 0.55;        // friends don't tell the guards what they saw
export const NEWCOMER_DELAY_S = [45, 100];  // s until someone moves in after a death (only into a free house)
export const DEAD_BODY_S = 5;               // s a body lies there before it's taken away

// ── Law ──
export const WITNESS_DIST = 22;             // m — townsfolk who see a crime this close report it
export const LAW_SIGHT = 28;                // m — guards keep track of a wanted player this close
export const ENGAGE_DIST = 9;               // m — a guard who sees the player this close draws its sword
export const DISENGAGE_DIST = 30;           // m — a fighter further away goes back to running after them
export const HEAT_DECAY_S = 12;             // s unseen per star lost
export const HOSTILE_CALM_S = 15;           // s without being hit before a townsperson who fought back calms down
export const GIVE_UP_DIST = 5;              // m — 🙌 Give up when a guard fighter is this close
export const FINE_PER_STAR = 15;            // coins
export const JAIL_S = 30;                   // s in the cell (or pay bail)
export const BAIL = 20;                     // coins
export const KO_COIN_SHARE = 0.1;           // share of coins lost when knocked out (not wanted)

// ── Economy ──
// What a stint of work makes: [good, min, max] — kept to sell (n.carry, up to CARRY_MAX)
export const PRODUCE = { woodcutter: ['wood', 2, 3], farmer: ['crops', 2, 4], fisher: ['fish', 2, 4] };
// …and besides, now and then (the farmers' hens' eggs — for the farm shop: townEconomy.js TRADE_SHOPS)
export const PRODUCE_EXTRA = { farmer: ['egg', 0, 2] };
export const CARRY_MAX = 14;                // goods a seller keeps on hand (no more made past it)
export const MERCHANT_START_CASH = 60;      // coins the weaponsmith starts out with
export const SELLER_START_CASH = 25;        // coins a seller starts out with (to buy the player's goods)
export const KEEPER_START_CASH = 80;        // coins a shopkeeper starts out with (to buy the suppliers' and the player's goods)
export const KEEPER_STOCK_MAX = 30;         // of each good a shopkeeper keeps (buys no more past it)
export const DELIVER_GAP_S = 60;            // s after taking goods to their shop before a supplier goes again (meanwhile: the market stalls)
// The market (townMarket.js): selling spots open to anyone who stands at one — two stalls
// outside the shop (either side of its door) and three along each of its side counters — the
// sellers in their selling hours (ROLES sellHours — fish in the morning, veg in the afternoon,
// so there's always some food), the player whenever
export const STALL_KEEPER_DIST = 0.9;       // m from a stall's keeper spot (behind it) to be the one selling there
export const STAND_ACT_DIST = 1.6;          // m — Sell here behind a free stall
export const STAND_LEAVE_DIST = 2.2;        // m walked off it closes the player's stand
export const STALL_BUY_DIST = 2.6;          // m from a stall's front — Buy from <name>
export const OFFER_WAIT_S = 18;             // s a customer at the player's spot waits for an answer
export const DECLINED_S = 90;              // s a customer the player said no to keeps away from the player's spot
export const WOOD_BUY_CHANCE = 0.25;        // a townsperson's decision in the day: some firewood (once a day)
export const TRADE_DIST = 3.4;              // m from the shop's back counter (the wizard's stall) for its buttons (🛒 Shop, 🔮 Wizard)
// The rooms (townRooms.js): two of the town's houses are the shop and the jail (the sheriff's
// office and a cell), the rest homes; walking in through a door puts you inside its room — the
// shop's shop.glb, the jail's and the homes' home_interior.glb — each far off the island and
// under the seabed, out of sight: a grid
// from ROOMS_ORIGIN (world m: the middle of the first room's floor), ROOM_SPACING apart (further
// than anyone sees across — WITNESS_DIST / LAW_SIGHT), every room's floor its own ground
export const ROOMS_ORIGIN = { x: -250, y: -40, z: -40 };
export const ROOM_SPACING = 32;
export const ROOM_COLUMNS = 6;
export const DOOR_DIST = 0.4;               // m from a door outside: stepped away from it after coming out
export const DOOR_ENTER_DIST = 0.2;         // m from a door with no house (an open spot) where walking toward it goes in
export const HOME_VISIT_CHANCE = 0.2;       // a stroll in the day: a while at home instead
export const SHOP_BROWSE_CHANCE = 0.12;     // a townsperson's decision: a look round the shop's gear
export const CHEST_PRICE = 30;              // the shop's mystery chest
// Chopping trees (townTrees.js)
export const TREE_FELL_HITS = 5;            // sword hits that fell a tree
export const TREE_LOGS = 3;                 // logs a felled tree leaves (fewer if it's short / fell in water)…
export const LOG_LENGTH = 1.1;              // …each this long (m); a sword hit splits one: +1 🪵
export const TREE_LIE_S = 1.4;              // s a felled tree lies there before sinking away
export const TREE_SINK_S = 1;               // s it takes to sink away
export const TREE_STUMP_S = 90;             // s the stump stands before a sapling comes up…
export const TREE_GROW_S = 150;             // …and grows back into the tree
export const CHOP_REACH = 0.45;             // m from the sword tip to the trunk's bark
export const CROP_REGROW_S = 70;            // s until a picked crop is back
export const PICK_DIST = 1.9;               // m — 🌾 Pick near a ripe crop (the field is solid: its middle row from beside it)
// The wizard's stall (townStalls.js 'wizard', the wizard townsperson behind it): out in the woods
export const WIZARD_STALL_DIST = [30, 75];  // m from the middle of town
export const CABIN_RE = /(^|\/)cabin\.glb$/i;    // the wizard's cabin up the mountain (townLayout.js)
export const WIZARD_CABIN_STALL = 3.6;      // m out past the cabin's walls (its bounding radius): his stall
export const WIZARD_HUT_DIST = 4;           // m from the stall: where the wizard sleeps (his tent)
// Farming (townFarming.js): the farmers' fields can be bought (at the field, no talk needed);
// seeds (from the farmers, or dropped by felled trees) are planted in the player's own planter
// boxes — a veg that grows from tiny to full size in a town day, or in VEG_WET_S once soaked
export const FIELD_PRICE = 100;             // coins (to the field's farmer)
export const FIELD_ACT_DIST = 4.5;          // m from a field's middle: 🌱 Buy this field
// Plots of land by the fields (townLayout.js / townFarming.js): bought at their signpost (cheaper
// than a field), then up to PLOT_PLANTERS planter boxes built on one, PLANTER_WOOD wood each from
// the bag; seeds are planted only in the player's own planter boxes (PLANTER_SLOTS each)
// A planter box — the fields' and the ones built on land alike (townLayout.js / townFarming.js):
// three boxes in rows FIELD_ROW_GAP apart, PLANTER_SLOTS crops along each, FIELD_SLOT_GAP apart
export const FIELD_BOX_LEN = 3.6;           // m, long along x…
export const FIELD_BOX_W = 0.62;            // m …and wide
export const FIELD_BOX_H = 0.36;            // m tall
export const FIELD_ROW_GAP = 1.1;           // m between a field's (a plot's) rows of boxes
export const FIELD_SLOT_GAP = 0.7;          // m between the crops along a box
export const PLOT_COUNT = 4;                // plots for sale round the town's fields
export const PLOT_PRICE = 40;               // coins
export const PLOT_ACT_DIST = 3;             // m from a plot's middle / its signpost: Buy this land, Build a planter box
export const PLOT_PLANTERS = 3;             // planter boxes a plot holds
export const PLANTER_WOOD = 3;              // wood a planter box takes
export const PLANTER_SLOTS = 5;             // seeds a planter box holds
export const PLANT_DIST = 1.9;              // m from a free spot in a planter box: Plant a seed (the middle row from beside)
export const VEG_DRY_S = 790;               // s for a seed to grow unwatered (a town day: realSecsBetween(0, 1440))
export const VEG_WET_S = 40;                // s while its soil is wet
export const VEG_MAX = 90;                  // seeds planted at once
export const VEG_PICK_DIST = 1.9;           // m — 🥕 Pick your veg
export const SEEDS_MAX = 30;
export const TREE_SEEDS = 1;                // seeds a felled tree drops by its crown (walk over them: +1 seed each)…
export const TREE_SEED_CHANCE = 1 / 3;      // …this often (the rest drop none)
export const SEED_PICKUP_DIST = 1.2;        // m
export const SOIL_DRY_S = 60;               // s a soaked dirt pile stays wet
export const WATER_SOAK_S = 1.2;            // s of hose on a pile to soak it
export const HOSE_LENGTH = 16;              // m the hose reaches from the tap
export const HOSE_GRAB_DIST = 1.8;          // m from the tap: 🚿 Grab the hose
export const HOSE_SPEED = 6.5;              // m/s the water leaves the nozzle
export const HOSE_SPLASH_R = 0.55;          // m round where the water lands: the dirt piles there get it
// Fishing (townFishing.js): the rod is bought at the shop and held like the sword. Bubbles rise
// where the fish are: swing the rod forward to cast — the harder, the farther; swung across
// (back-left → out-right, or back-right → out-left) it lands that way — and a bobber on the
// bubbles gets a quick bite from a bigger fish. Pull to hook it; then it swims: left → swipe
// right, right → swipe left, out → swipe up; each counter wears it down. Worn out, the camera
// comes up and is cranked in.
export const FISH_SPOT_RADIUS = 6;          // m — fish from this close to the fishing spot (one for now)
export const FISH_MIN_DEPTH = 0.3;           // m of water a cast straight out in front must land on (Town on foot — T.castAhead)
export const FISH_CAST_DIST = [3, 9];       // m — the gentlest cast … the hardest
export const FISH_CAST_REACH = 10;          // m — the water searched for where the bobber lands
export const FISH_GESTURE_S = 0.25;         // s — a cast / pull is the rod tip's travel within this
export const FISH_CAST_SWING = [0.7, 2];    // m forward: a cast … full power
export const FISH_PULL_SWING = 0.55;        // m back / up: a pull
export const FISH_SETTLE_S = 0.9;           // s after a cast (its follow-through) before a pull counts
export const FISH_WAIT_S = [4, 11];         // s until a bite
export const FISH_NIBBLE_CHANCE = 0.55;     // a nibble first (pulling on it scares the fish off)
export const FISH_NIBBLE_S = 1.4;
export const FISH_HOOK_S = 1.1;             // s to pull after the bobber goes under
export const FISH_LESSON_HOLD_S = 6;        // s the first day's lesson holds a bite (no hooking it) while it explains — townFishLesson.js
// pulls = swims to counter before it's worn out, swim = s to counter each one, n = fish it's
// worth, w = how often it bites (bw: on the bubbles — bigger ones there), scale = how big the
// catch on the hook is drawn (× the smallest, picked in this range for each fish hooked)
export const FISH_SIZES = [
  { label: 'a little one', pulls: 2, swim: 1.9, n: 1, w: 5, bw: 1, scale: [1, 1.6],
    kinds: ['Little Kohaku Koi', 'Little Tancho Koi', 'Little Bekko Koi', 'Little Asagi Koi', 'Little Shusui Koi'] },
  { label: 'a fine fish', pulls: 3, swim: 1.6, n: 1, w: 4, bw: 3, scale: [1.6, 2.6],
    kinds: ['Kohaku Koi', 'Sanke Koi', 'Showa Koi', 'Ogon Koi', 'Utsuri Koi'] },
  { label: 'a big one', pulls: 4, swim: 1.35, n: 2, w: 2, bw: 4, scale: [2.6, 4],
    kinds: ['Big Kohaku Koi', 'Big Chagoi Koi', 'Big Kumonryu Koi', 'Big Showa Koi', 'Big Goshiki Koi'] },
];
// cm long at scale 1 (the catch drawn on the hook — FISH_LENGTH in fishingRod.js — is 26 cm): a
// fish's length in the catch popup = this × its scale, give or take a little
export const FISH_BASE_CM = 26;
// A wild golden fish (no job): this share of the fish hooked — fights as the biggest + FISH_GOLD_PULLS,
// landed it's a Golden Fish (goods `goldenFish`) — townFishing.js
export const FISH_GOLD_CHANCE = 0.03;
export const FISH_GOLD_PULLS = 2;
export const FISH_RUN_SPEED = 1.1;          // m/s of line it takes swimming out (a third of it swimming sideways)
export const FISH_SIDE_SPEED = 1.3;         // m/s it swims off to one side
export const FISH_TURN_S = 0.65;            // s it turns after a good counter before it swims again
export const FISH_PULL_KEEP = 0.75;         // a good counter brings it in to this share of the line out
export const FISH_SWIPE_SIDE = 0.4;         // m sideways of the rod tip: a swipe left / right
export const FISH_WRONG_TENSION = 0.45;     // swiping the wrong way strains the line…
export const FISH_LATE_TENSION = 0.35;      // …so does letting it swim the whole way
export const FISH_REEL_IDLE_S = 9;          // s worn out with no reeling: it gets its breath back
export const FISH_AIM_MAX = 0.7;            // rad — a cast swung across lands up to this far to the side
export const FISH_AIM_GAIN = 1.6;           // the swing's sideways travel × this vs its forward travel → the angle
export const FISH_BUBBLE_S = [11, 18];      // s bubbles rise in one place before they move on
export const FISH_BUBBLE_HIT_R = 1.4;       // m — a bobber this close to them is on the bubbles
export const FISH_BUBBLE_BITE_S = [1, 2.4]; // s until the bite there
export const FISH_REEL_M = 0.9;             // m of line wound in per turn of the reel (a circle of the phone)
export const FISH_TENSION_DECAY = 0.3;      // per s
export const FISH_LINE_MAX = 14;            // m — it takes all the line: gone
export const FISH_LAND_DIST = 1.4;          // m — reeled in this close: landed
export const FISH_KEY_REEL = 1.6;           // turns / s holding R (no phone)
export const FISH_CANCEL_DIST = 1.2;        // m — walking off reels in
export const FISH_CANOE_DRIFT = 4;          // m — fishing from the canoe: drifting this far reels in
export const FISH_HINT_AFTER = 3;           // mistakes (scared off, too slow, wrong way, snapped, lost) before the HUD says which way to swipe

// Canoe (townCanoe.js): moored by the fishing spot; standing in it the oar comes out (held by
// its handle, pointing down — the phone up holds it straight down) and the blade moving through
// the water beside the hull pushes it the other way — off its side, so it turns too: paddling
// on the left goes forward and a little right, on the right a little left, a stroke forward
// backs it up (weaker)
export const ARRIVAL_SNAP_DIST = 8;         // m — Town entered from somewhere (the sea start's landing): the walkable spot this close, else the spawn
export const CANOE_BOARD_DIST = 3;          // m from its middle: 🛶 Get in
export const CANOE_SHORE_DIST = 4;          // m — 🛶 Get out with dry ground this close
export const CART_ACT_DIST = 2.2;           // m from the cart's middle: Get in the cart (townCart.js)
export const CANOE_STAND_Z = -0.35;         // m along it (bow = +): where the player stands
export const CANOE_MIN_DEPTH = 0.25;        // m of water it needs under it (else it runs aground)
export const CANOE_PADDLE_BACK = 0.6;       // backing up: this much as hard as paddling on
export const CANOE_DRAG = 0.3;              // per s, along it
export const CANOE_SIDE_DRAG = 3.5;         // per s, sideways (the hull won't slide)
export const CANOE_TURN_DRAG = 1.8;         // per s
export const CANOE_MAX_SPEED = 30;          // m/s
export const CANOE_STEER_ACCEL = 2.5;      // m/s² — the steer (the phone's tilt, the joystick / WASD) all the way forward…
export const CANOE_STEER_TURN = 4;          // rad/s² — …and all the way to one side
export const CANOE_STROKE_SYNC = 0.85;      // this much of the push / turn comes with the strokes' pulls (oarStrokePush), the rest steady
export const CANOE_HEEL_STROKE = 0.09;      // rad — tilting: heeled over toward the side being paddled, at the pull's height…
export const CANOE_HEEL_TURN = 0.05;        // rad per rad/s — …leaning out of a turn…
export const CANOE_PITCH_PER_ACCEL = 0.006; // rad per m/s² — …the bow lifting as it surges on (dipping backing up)
export const CANOE_TILT_RATE = 5;           // per s: easing into the tilt
export const CANOE_SPLASH_EVERY = 0.06;     // s — drops thrown off the blade through a stroke's pull this often
export const CANOE_SETTLE_DRAG = 1.5;       // per s — the rod out: the canoe coming to rest
export const CANOE_BOB = 0.015;             // m up and down on the water

// ── Reactions ──
export const ATTITUDE_FADE = 0.004;         // per second, toward 0 (fondness fades at half the rate)
export const GRUDGE_ATTITUDE = -0.5;        // won't trade with the player, steps aside from them
export const FRIEND_DISCOUNT = 0.15;        // friends pay this much less at the shop (and get more)
export const AVOID_DIST = 4.5;              // m
export const RALLY_DIST = 15;               // m — the brave this close (family: further) come to help
export const RALLY_MAX = 2;
export const VENDETTA_SIGHT = 9;            // m — the family of someone the player killed attacks on sight
export const FOLLOW_ATTITUDE = 0.8;         // fond enough to come along (🤝 Join me)
export const MAX_FOLLOWERS = 2;
export const FOLLOW_GAP = 2.2;              // m behind the player
export const FOLLOW_HELP_DIST = 12;         // m — a follower takes on hostiles this close to the player
export const FOLLOW_HIT_S = 1.8;            // s between a follower's blows
export const BRAWL_HIT_S = [1.0, 1.7];      // s between blows when townsfolk fight each other
export const BRAWL_REACH = 1.3;             // m
export const MUG_CHANCE = 0.3;              // a drifter out at night goes after someone (per decision)
export const OUTLAW_S = 120;                // s someone seen attacking / robbing is wanted
export const NPC_JAIL_S = 90;               // s an arrested townsperson spends in the cell

// ── Law (more) ──
export const BRIBE = 35;                    // coins
export const BRIBE_ODDS = 0.5;              // when no officer near likes the player
export const LOCK_SLIP_S = 10;              // s added to the sentence by a slipped lockpick
export const WAKE_HOUR = 7;                 // sleeping it off: out at this hour
export const CAMP_DIST = [80, 120];         // m from the middle of town to the bandit camp
export const WOODS_R = 14;                  // m round a spot its trees are counted (the woods — townLayout.js)
export const WOODS_MIN_DIST = 35;           // m from the middle of town the woods are at least
export const RAID_GATHER_R = 6;             // m round the woods a raid gathers before going into town
export const RAID_UNSEEN_DIST = 50;         // m from the player a raider (and the woods) is to be put there unseen
export const CAMP_WARN_DIST = 30;           // m from the camp: the gang warns the player off…
export const CAMP_ATTACK_DIST = 15;         // …inside this, draws swords (a standoff, no attacks yet)…
export const CAMP_GRACE_S = 30;             // …and after this long there, fights (armed) or robs them (unarmed)
export const CAMP_REMIND_S = 7;             // s between the countdown's reminders
export const CAMP_DEFENDERS = 3;            // bandits who draw / fight at once
export const CAMP_ROB = 12;                 // coins taken off an unarmed trespasser
export const CAMP_CHASE_DIST = 34;          // m from the camp: the gang gives up the chase
export const BANDIT_CAMP_R = 7;             // m they loiter around the camp
export const RAID_TAKE = 2;                 // crops a raider takes
// Night raids (townBandits.js): every night the gang comes into town — breaking into houses (the
// player's too, now and then: its chest), robbing whoever's out, stripping the fields
export const NIGHT_RAID_HOURS = [22, 4];    // the raid sets off at the first, nobody starts anything new after the second
export const NIGHT_RAID_ACTS = 2;           // break-ins / robberies / fields each raider does in a night
export const NIGHT_RAID_STAY = 1;           // bandits (the chief first) who stay to watch the camp
export const RAID_PLAYER_HOUSE_CHANCE = 0.35; // a night a player's (bought) house is one of the break-ins
// Wrecking (townRebuild.js): a raid of WRECK_MIN_RAIDERS or more bandits tears down a building —
// one more for every WRECK_PER_RAIDERS past that, at most WRECK_MAX a night (a townsperson's home,
// the shop, the jail, the restaurant — first on WRECK_RESTAURANT_CHANCE of nights); a raider lights a bomb's fuse WRECK_S, then lobs it at it; the building's owner rebuilds it with
// REBUILD_WOOD wood brought to the rubble (the job pays REBUILD_REWARD)
export const WRECK_MIN_RAIDERS = 5;
export const WRECK_PER_RAIDERS = 4;
export const WRECK_MAX = 3;
export const WRECK_S = [6, 9];
export const WRECK_RESTAURANT_CHANCE = 0.5;
export const REBUILD_WOOD = 15;
export const REBUILD_REWARD = 10;          // (small: fishing's the way to coins)
export const REBUILD_S = 8;                 // s the owner works at the rubble (in a cloud of smoke) before it stands again
export const BURGLE_S = [4, 7];             // s a burglar spends inside
export const BURGLE_SHARE = 0.3;            // of a townsperson's money a break-in takes…
export const BURGLE_MAX = 15;               // …at most
export const BURGLE_CHEST_SHARE = 0.35;     // of the coins in the player's chest…
export const BURGLE_CHEST_MAX = 60;         // …at most
export const BURGLE_GOODS = 3;              // goods taken out of it
export const RAID_NOTICE_DIST = 7;          // m — a raider who sees the player this close goes for them (armed) or robs them
export const NIGHT_ROB = 10;                // coins a raider asks of an unarmed player (pay or run — a fight)…
export const NIGHT_ROB_EVERY_S = 60;        // …at most once in this long
export const HOLDUP_REACH_S = 12;           // s a bandit holding the player up walks after them before giving up
// The gang (townBandits.js): the bandits at the camp are the ones who raid — and the night
// defense's wave (townDefense.js): the ones the player beats are gone for good, and each morning
// the gang's topped back up (a gang of `T.gangSize`), never fewer than GANG_MIN by nightfall
// (for now the gang is always GANG_SIZE strong: topped back up to it each morning and evening)
export const GANG_SIZE = 20;
export const GANG_GROW_PER_DAY = 0;         // newcomers at the camp each morning…
export const GANG_GROW_HOUR = 7;            // …at this hour…
export const GANG_MAX = GANG_SIZE;          // …up to this many
export const GANG_MIN = GANG_SIZE;          // the gang's never smaller than this come the morning…
export const GANG_TOPUP_HOUR = 18;          // …nor at this hour (beaten down by day: more turn up for the night)
// A bigger gang is better armed: from this many bandits, some carry this (the chief all of it)
export const BANDIT_GEAR_FROM = { bombs: 8, shield: 10, gun: 12, wand: 15, bubble: 18 };
export const BANDIT_GEAR_SHARE = 0.5;       // of the bandits who carry each piece unlocked
// The night defense (townDefense.js): from the first hour, for three hours, the sheriff looks for
// the player to help hold the bandits off — accepted, he leads them to a spot on the Endless walk
// near where he asked and a wave comes at them along it (their own gear, no auto-buy). The wave
// IS the camp's gang: each one beaten in it is dead in town. Missed, turned down or lost: the
// ones the player didn't beat raid the town; won: no raid tonight (and no gang left)
export const DEFENSE_HOURS = [21, 24];      // the sheriff's window to find the player
// The wave's the same every night, however many days the town has seen: the Endless wave it plays
// (hearts / swings / speed), its line-up besides the chief (the rest swordsmen), one swordsman
// attacking at a time
export const DEFENSE_LEVEL = 1;
export const DEFENSE_WAVE_KINDS = Object.freeze({ bomber: 3, wand: 2, archer: 1, shield: 2 });
export const DEFENSE_MAX_ATTACKERS = 1;
export const DEFENSE_START_R = 3;           // m from the start spot: the wave begins
export const DEFENSE_REASK_S = 10;          // s after walking off his question before he asks again
export const SHERIFF_SEEK_S = 120;          // s the sheriff looks for the player before leaving it to them (❓ / ❗ stays)
// The sheriff and the towers hold the trail without the player (townStandIn.js — turned down,
// not found, nothing to fight with, or nobody in town): a quick fight worked out at once, the
// bandits beaten dead in town, the rest raid. Each round the sheriff (while up) and each tower
// with someone on top may take one down; the bandits may wound the sheriff — down to
// STAND_SHERIFF_FLEE_HP he runs for home; the towers then get STAND_TOWER_ROUNDS more at them
export const STAND_SHERIFF_HP = 10;
export const STAND_SHERIFF_FLEE_HP = 3;
export const STAND_SHERIFF_KILL = 0.45;     // chance a round he takes one down…
export const STAND_SHERIFF_HURT = 0.3;      // …and that he's wounded
export const STAND_TOWER_KILL = Object.freeze({ tower: 0.5, wizardTower: 0.4 });
export const STAND_WIZARD_SPLASH = 0.3;     // chance the wizard's bolt takes a second one too
export const STAND_TOWER_ROUNDS = 6;
// The pirate mercenaries by the ship (townMercenaries.js): hired for one night's fighting
export const MERC_COUNT = 3;
export const MERC_PRICE = 30;               // coins each
export const MERC_NIGHT_ENDS = 6;           // hour: before it, "tonight" is the night that's on
// …standing in for the player (townStandIn.js): each hired one, each round, like the sheriff
export const STAND_MERC_HP = 6;
export const STAND_MERC_FLEE_HP = 2;
export const STAND_MERC_KILL = 0.4;
export const STAND_MERC_HURT = 0.25;
// Nobody in town to defend it: when no player has fought a night's wave and no raid has happened
// for this long (real time — T.lastStand), the next one into the town finds it raided
export const AWAY_RAID_AFTER_MS = 24 * 60 * 60 * 1000;
// The raid alarm (townAlarm.js): a red beacon by the jail flashes and wails for the last
// ALARM_LEAD_S real seconds before the bandits come (a countdown under the clock)
export const ALARM_LEAD_S = 60;
export const ALARM_FLASH_HZ = 2;            // flashes a second
export const ALARM_SIREN_EVERY_S = 1.6;     // s between the siren's wails (each ~1.5 s)
export const ALARM_LIGHT = Object.freeze({ color: 0xff1a1a, intensity: 9, distance: 34, decay: 0.8, halo: 3.2, haloOpacity: 0.95 });

// ── Missions ──
export const JOB_REFRESH_S = 120;           // s between new jobs being handed out
export const ACT_DIST = 2.4;                // m — a job's 📦 / 💰 near its townsperson

// ── Homes (townHomes.js) ── one resident to a house: the townsfolk and the players together
// fill the houses; each player has a house kept for them (bought before it's theirs)
export const HOUSE_PRICE = 100;             // coins for the player's house
export const MIN_TOWNSFOLK = 6;             // a player moving in never pushes the town below this (FOUNDING_ROLES' first ones)
export const BAG_MAX = 40;                  // goods the player can carry (the rest stays in the chest at home)
export const WALLET_MAX = 300;              // coins in the player's wallet (more stays on the ground / in the chest)
export const LOCKPICK_MAX = 3;              // lock-picks carried (single use)
// The jail (townRooms.js ROOM_TYPES.jail — home_interior.glb with a cell of bars and the
// sheriff's desk) is one of the town's houses
export const KNOCK_S = 2.2;                 // s from a knock to an answer
export const KNOCK_AGAIN_S = 20;            // s before the same door can be knocked on again
export const INVITE_S = 90;                 // s an invitation in stands
export const COME_OUT_S = 25;               // s a townsperson who came to the door stays out
export const DOOR_ACT_DIST = 1.6;           // m from a locked door outside: its buttons (knock / pick / buy)
export const FEED_SHOW_MS = 7500;           // ms a feed line stays on screen (then in the 🔔 list)
export const FEED_MAX_SHOWN = 2;            // feed lines on screen at once (the rest wait their turn)
export const FEED_LOG_MAX = 30;             // feed lines kept for the 🔔 list
export const BED_ACT_DIST = 2.0;            // m from the bedside in the player's home: 😴 Sleep till night / morning
export const CHEST_ACT_DIST = 1.7;          // m from the chest in the player's home: 📦 Chest

export const SAVE_EVERY_S = 20;
export const SAVE_PREFIX = 'town_';
// ── Shared town (Multiplayer) ──
export const NET_SEND_S = 0.25;             // townsfolk positions (host → everyone, a claimant → host)
export const NET_WORLD_S = 1;               // the clock + the market's stock
export const NET_FULL_S = 15;               // the whole town (late joiners, a new host)
export const NET_JOIN_TIMEOUT_S = 30;       // no shared town by then: a town of your own
export const NET_CLAIM_TIMEOUT_S = 10;      // a claimant not heard from: the host takes them back
export const NET_CLAIM_GRACE_S = 3;         // s a fresh claim / release waits on the host's word
export const BOUNTY_PER_STAR = 10;          // coins for bringing a wanted player down
export const PVP_CREDIT_S = 6;              // s a player's blow counts as what brought us down
export const MP_SAVE_PREFIX = 'town_mp_';   // + profile key + room: a player's own things in a shared town

export const _v = new THREE.Vector3();
export const _v2 = new THREE.Vector3();
export const _UP = new THREE.Vector3(0, 1, 0);
export const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
export const rand = (a, b) => a + Math.random() * (b - a);
export const pickOf = (list) => list[Math.floor(Math.random() * list.length)];
export const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
export const angleLerp = (a, b, t) => {
  const d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return a + d * t;
};
// Hour h in [a, b) — b may pass midnight
export const inHours = (h, hours) => (hours[0] < hours[1] ? h >= hours[0] && h < hours[1] : h >= hours[0] || h < hours[1]);
export const heightScale = (url) => glbCharacterConfig.heightScaleByUrl[url] ?? 1;
