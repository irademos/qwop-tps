// Town mode economy: the goods townsfolk (and the player) make, buy and sell. Each producer
// sells their own at a selling spot (townMarket.js — a market stall outside the shop, or a spot
// along the shop's side counters): the fisher fish (and fishing rods), the farmer veg (and
// seeds), the woodcutter wood — goods out of what they carry (n.carry), at a set price; the
// player buys / sells with them by talking, or takes a free spot and sells to whoever comes up.
// The shop's back counter is the weaponsmith's: the rest of the gear.

// price: what one costs (coins, set — no haggling); heal: health a bite gives the player;
// cooked: made at the campfire's pot (townCooking.js — RECIPES) or the restaurant's chopping table — nobody else makes them, so
// only the player sells them (from a stall); wild: gathered by the player (the chickens —
// townChickens.js), no townsperson makes them: like cooked, left out of shortages and shown once
// the player has some; target: for jobs (townMissions.js — what's short)
export const GOODS = {
  wood:  { label: 'Wood', emoji: '🪵', price: 4, target: 6 },
  // (the koi — koi_fish.glb: the rod's catch, the fisher's, the commonest one diving)
  fish:  { label: 'Koi', emoji: '🐟', price: 6, target: 6, food: true, heal: 2, model: 'koi' },
  crops: { label: 'Veg',  emoji: '🥕', price: 3, target: 8, food: true, heal: 1 },
  grilledFish: { label: 'Grilled Koi', emoji: '🍢', price: 12, target: 4, food: true, heal: 4, cooked: true, model: 'koi' },
  stew:  { label: 'Stew', emoji: '🍲', price: 4, target: 4, food: true, heal: 3, cooked: true },
  // (the chickens' — townChickens.js: a hen hit with a weapon drops a drumstick, hens lay eggs)
  chicken: { label: 'Chicken', emoji: '🍗', price: 7, target: 4, food: true, heal: 2, wild: true },
  egg:   { label: 'Egg', emoji: '🥚', price: 3, target: 6, food: true, heal: 1, wild: true },
  // (cooked from them at the campfire — townCooking.js)
  roastChicken: { label: 'Roast Chicken', emoji: '🍖', price: 13, target: 4, food: true, heal: 5, cooked: true },
  friedEgg: { label: 'Fried Egg', emoji: '🍳', price: 3, target: 4, food: true, heal: 2, cooked: true },
  // (a raw fish chopped at the restaurant's chopping table — townChopping.js)
  choppedFish: { label: 'Chopped Fish', emoji: '🍣', price: 10, target: 4, food: true, heal: 3, cooked: true },
  // (the fisher's golden fish — given to the player after his rescue, quests/jobs.js; one of a
  // kind: shown once held, never food, worth a fortune)
  // (the fishmonger / the fisher pay `sell` for one — DEEP_CATCH_SELL below; diving, a wild one
  // only swims in the deep of the Underwater sea floor — townDive.js DIVE_GOLD_CHANCE)
  goldenFish: { label: 'Golden Fish', emoji: '🐠', price: 150, target: 1, wild: true, sell: 90, model: 'golden' },
  // (the golden fish cooked at the campfire — townCooking.js: drunk, it fills the player's health
  // and for ELIXIR_S they glow gold and swim / dive fast without tiring — T.elixirLeft, townTrade.js
  // + the swim / dive in bootstrapGameApp.js. elixir: drunk even at full health, never sold to townsfolk)
  goldenElixir: { label: 'Golden Elixir', emoji: '🌟', price: 250, target: 1, food: true, heal: 99, cooked: true, elixir: true },
  // The rest of the catch (FISH_KINDS below) is added here: a raw good and its cooked dish each
};
// Every catch but the koi and the golden fish: one per sea creature's model you can land diving
// (diveCreatures.js — its `good`), each its own good in the bag, cooked at a fire into its own
// dish (townCooking.js RECIPES). model: the SEA_CREATURES id (the bag's picture — fishGoods.js);
// raw: [price, sell — what the fishmonger / the fisher pay for one, heal]; dish: [label, emoji,
// price, heal]. The rarer (the deep's), the dearer.
export const FISH_KINDS = [
  { id: 'clownfish', model: 'clownFish', label: 'Clownfish', emoji: '🐠', raw: [8, 5, 2], dish: ['Grilled Clownfish', '🍢', 14, 3] },
  { id: 'blueTang', model: 'doryFish', label: 'Blue Tang', emoji: '🐡', raw: [9, 6, 2], dish: ['Grilled Blue Tang', '🍢', 16, 3] },
  { id: 'grouper', model: 'brownFish', label: 'Grouper', emoji: '🐟', raw: [10, 7, 2], dish: ['Grilled Grouper', '🍢', 20, 4] },
  { id: 'crab', model: 'crab', label: 'Crab', emoji: '🦀', raw: [12, 8, 2], dish: ['Boiled Crab', '🦀', 24, 4] },
  { id: 'tuna', model: 'tunaFish', label: 'Tuna', emoji: '🐟', raw: [15, 10, 3], dish: ['Seared Tuna', '🍢', 30, 5] },
  { id: 'lobster', model: 'lobster', label: 'Lobster', emoji: '🦞', raw: [28, 18, 3], dish: ['Boiled Lobster', '🦞', 55, 6] },
  // (only in the deep of the Underwater sea floor)
  { id: 'squid', model: 'squid', label: 'Squid', emoji: '🦑', raw: [40, 25, 3], dish: ['Grilled Squid', '🍢', 65, 6] },
];
export const cookedIdOf = (id) => `cooked${id[0].toUpperCase()}${id.slice(1)}`;
for (const k of FISH_KINDS) {
  const [price, sell, heal] = k.raw;
  const [label, emoji, dishPrice, dishHeal] = k.dish;
  // (raw: wild — no townsperson catches them: shown once held, left out of shortages)
  GOODS[k.id] = { label: k.label, emoji: k.emoji, price, target: 1, wild: true, sell, food: true, heal, model: k.model };
  GOODS[cookedIdOf(k.id)] = { label, emoji, price: dishPrice, target: 2, food: true, heal: dishHeal, cooked: true, model: k.model };
}
// The raw catch → its dish (the koi's grilled fish; every FISH_KINDS one's)
export const FISH_DISH = { fish: 'grilledFish', ...Object.fromEntries(FISH_KINDS.map((k) => [k.id, cookedIdOf(k.id)])) };
export const ELIXIR_S = 300;           // s the golden elixir lasts (its speed: ELIXIR_SWIM_SCALE in bootstrapGameApp.js)
export const GOOD_IDS = Object.keys(GOODS);
export const RAW_IDS = GOOD_IDS.filter((g) => !GOODS[g].cooked && !GOODS[g].wild);
// (cooked / wild goods: shown in the goods pill, the bag, the chest, the cart only once there are some)
export const shownWhenHeld = (g) => !!(GOODS[g].cooked || GOODS[g].wild);
export const FOOD_IDS = GOOD_IDS.filter((g) => GOODS[g].food && !GOODS[g].elixir);
// Who sells what: their own good (made at work — townConfig.js PRODUCE) and the gear of their
// trade (SHOP_GEAR ids — always in stock: they make their own)
export const SELLER_GOOD = { fisher: 'fish', farmer: 'crops', woodcutter: 'wood' };
// (the Wizard Shop's wizard: the potions and the wand — WIZARD_WARES ids)
export const SELLER_GEAR = { fisher: ['rod'], farmer: ['seeds'], grocer: ['seeds'], fishmonger: ['rod'], mage: ['life', 'mana', 'wand'] };
// The trade shops — each in a walk-in house with shop tables after the weaponsmith's (townLayout.js;
// the fantasy houses for now), each with its own shopkeeper (`role` — ROLES `keeper`, out of a
// house of the town's: they live over the shop) behind its counter all day: their `goods` (out of
// what they carry — n.carry, up to KEEPER_STOCK_MAX each) and the `gear` of the trade (always in
// stock). The `supplier` role brings what it makes there and sells it to them (townMarket.js
// deliverTo); with the keeper out, suppliers sell at the market stalls as before.
export const TRADE_SHOPS = [
  { key: 'shopFarm', role: 'grocer', label: 'Farm Shop', emoji: '🧺', goods: ['crops', 'egg', 'chicken'], gear: ['seeds'], supplier: 'farmer' },
  { key: 'shopFish', role: 'fishmonger', label: 'Fishmonger', emoji: '🐟', goods: ['fish'], gear: ['rod'], supplier: 'fisher' },
  { key: 'shopWood', role: 'woodSeller', label: 'Wood Shop', emoji: '🪵', goods: ['wood'], gear: [], supplier: 'woodcutter' },
  // (the wizard — the old wizard up the mountain's nephew: the life / mana potions and the wand,
  // always in stock — he brews them himself; no goods, no supplier)
  { key: 'shopMagic', role: 'mage', label: 'Wizard Shop', emoji: '🔮', goods: [], gear: ['life', 'mana', 'wand'], supplier: null },
];
export const TRADE_SHOP_KEYS = TRADE_SHOPS.map((s) => s.key);
export const tradeShopOf = (key) => TRADE_SHOPS.find((s) => s.key === key) ?? null;
export const keeperShop = (role) => TRADE_SHOPS.find((s) => s.role === role) ?? null;
export const supplierShop = (role) => TRADE_SHOPS.find((s) => s.supplier === role) ?? null;
// Everything a seller sells of the goods (a producer their one; a shopkeeper their shop's)
export const sellerGoodsOf = (role) => keeperShop(role)?.goods ?? (SELLER_GOOD[role] ? [SELLER_GOOD[role]] : []);
// Goods a seller buys from the player besides their own (at buyBackPrice, like their own): the
// farmer takes chicken and eggs off the player's hands
// (and the fishmonger / the fisher the deep catches — DEEP_CATCH_IDS, at their `sell`)
export const DEEP_CATCH_IDS = GOOD_IDS.filter((g) => GOODS[g].sell);
export const SELLER_BUYS = { farmer: ['chicken', 'egg'], fishmonger: DEEP_CATCH_IDS, fisher: DEEP_CATCH_IDS };
// Everything a selling spot can show (townStalls.js)
export const MARKET_WARES = [...Object.keys(GOODS), 'seeds', 'rod', 'life', 'mana', 'wand'];
const BUY_BACK_SHARE = 0.6; // what a seller pays the player for one of their own good, as a share of its price
export const goodPrice = (g) => GOODS[g].price;
export const buyBackPrice = (g) => Math.max(1, Math.floor(GOODS[g].price * BUY_BACK_SHARE));
// Fish is the town's way to coins: the fishmonger and the fisher buy every fish the player brings,
// whatever they have on hand or in their purse (the catch goes off to market), at FISH_SELL_PRICE
export const FISH_BUYERS = new Set(['fishmonger', 'fisher']);
export const FISH_SELL_PRICE = 5;
// …and eggs: the farmer (and the farm shop's grocer) always take every egg, at EGG_SELL_PRICE each
export const EGG_BUYERS = new Set(['farmer', 'grocer']);
export const EGG_SELL_PRICE = 1;
export const buysAllFish = (role, g) => g === 'fish' && FISH_BUYERS.has(role);
// (a good a seller always takes, however much they have or hold — fish / eggs / the deep catches
// — and its price; else null)
export const alwaysBuysPrice = (role, g) => (buysAllFish(role, g) ? FISH_SELL_PRICE
  : GOODS[g]?.sell && FISH_BUYERS.has(role) ? GOODS[g].sell
  : g === 'egg' && EGG_BUYERS.has(role) ? EGG_SELL_PRICE : null);

// The gear (townStalls.js — the weaponsmith's on the shop's back counter, but seeds — the
// farmers' — and the rod — the fishers' — SELLER_GEAR). kind = what ctx.grantItem gets
// (seeds / lockpick are the town's own: townTrade.js); needs = a weapon that must be owned first
export const SHOP_GEAR = [
  { id: 'sword',  kind: 'sword',  label: 'Sword',      emoji: '🗡️', price: 30,  desc: 'Swing it with the phone. Chops trees too.' },
  { id: 'rod',    kind: 'rod',    label: 'Fishing Rod', emoji: '🎣', price: 25,  desc: 'Swing it forward to cast at the fishing spot, pull back to hook, reel it in.' },
  { id: 'shield', kind: 'shield', label: 'Shield',     emoji: '🛡️', price: 40,  desc: 'Stops swings, arrows and bombs from in front.' },
  { id: 'gun',    kind: 'gun',    label: 'Bow',        emoji: '🏹', price: 80,  desc: 'Hold Bow to draw, let go to shoot. Comes with 12 arrows.' },
  { id: 'ammo',   kind: 'ammo',   label: '10 Arrows',  emoji: '🪶', price: 15,  n: 10, needs: 'gun' },
  { id: 'bomb',   kind: 'bomb',   label: 'Bomb',       emoji: '💣', price: 12,  n: 1 },
  { id: 'seeds',  kind: 'seeds',  label: '3 Veg Seeds', emoji: '🌱', price: 6, n: 3, desc: 'Plant them anywhere: a veg by tomorrow, or in under a minute watered with the hose.' },
  { id: 'lockpick', kind: 'lockpick', label: 'Lock-pick', emoji: '🔧', price: 15, desc: 'Opens one locked door, then it breaks. A break-in is a crime if anyone sees.' },
];
// The magic things: the life / mana potions and the wand — the Wizard Shop's (SELLER_GEAR mage) —
// and the flying broom (src/items/broom.js) — the old wizard's, at his stall up the mountain
// (townStalls.js 'wizard': OLD_WIZARD_WARES). life = health back to full (townTrade.js)
export const WIZARD_WARES = [
  { id: 'life',   kind: 'life',   label: 'Life Potion', emoji: '❤️', price: 25,  desc: 'Drink it for full health.' },
  { id: 'mana',   kind: 'mana',   label: 'Mana Potion', emoji: '🧪', price: 20,  desc: '+50 mana — for the wand, the bubble and the broom\'s boost.' },
  { id: 'wand',   kind: 'wand',   label: 'Magic Wand', emoji: '🪄', price: 150, desc: 'Swipe to cast fire / ice. Runs on mana.' },
  { id: 'broom',  kind: 'broom',  label: 'Flying Broom', emoji: '🧹', price: 200, desc: 'Sit on it and fly — tilt the phone (or the joystick) the way to go.' },
];
export const OLD_WIZARD_WARES = WIZARD_WARES.filter((x) => x.id === 'broom');
// Any piece of gear by id (the weaponsmith's, a seller's, the wizards')
const ALL_GEAR = [...SHOP_GEAR, ...WIZARD_WARES];
export const gearItem = (id) => ALL_GEAR.find((x) => x.id === id) ?? null;
// (the list holding it — for T.gearState)
export const gearListOf = (id) => (SHOP_GEAR.some((x) => x.id === id) ? SHOP_GEAR : WIZARD_WARES);
