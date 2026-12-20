// Town: homes. One resident to a house — the townsfolk and the players together fill the town's
// houses (places.homes), so a town has as many townsfolk as it has houses left over. Each player
// has a house kept for them (T.houses: home index → { k: member key, n: name, b: bought }) and
// buys it at its door (HOUSE_PRICE); in a shared town a player moving in takes a free house, or
// a townsperson moves out to make room (the least needed — FOUNDING_ROLES order — never below
// MIN_TOWNSFOLK). The host (or a town of your own) decides who lives where; the others are told
// ('houses').
//
// Doors: a townsperson's home is open in the day and locked at night unless they've asked the
// player in (a job they gave, following the player, or answering a knock — invites); ✊ Knock:
// someone at home asks them in (friends, job), comes to the door (talk to them there) or doesn't
// answer. Another player's home is always locked; the player's own is theirs once bought. A
// bought lock-pick (single use, the shop) opens any locked door — the lockpick minigame —
// and it's a break-in (a theft) if anyone sees.
//
// Extra houses (EXTRA_HOUSES — the tree trunk house in the woods): nobody lives there; any player
// can buy one at its door for its own price, on top of the house kept for them (first come in a
// shared town — the host decides: 'buyExtra'). Bought, it's theirs like their own house — the same
// chest (T.store), the bed. The player's own record: T.extraHomes (the houses' map object ids).
//
// Belongings: the player's bag holds BAG_MAX goods and the wallet WALLET_MAX coins (the wallet's
// cap is the game's — bootstrapGameApp.js: coins that don't fit stay on the ground); the rest
// goes in the chest in their home (📦 Chest — townStoragePanel.js; T.store, saved with the
// player's own things).
//
// Planned, not built yet:
//   - Open invites / alliances: a player lets chosen players (or everyone, or a townsperson
//     friend) into their home — an `allow` list on T.houses[i] the host keeps, checked in
//     doorAccess; alliances could share it both ways and stop PvP between them.
//   - Knocking on another player's door: a 'knock' op to them (if online) with Let in / Ignore.
//   - Breaking into another player's home to steal: their chest would have to live in the room
//     state (the host's) instead of on their device; for now it's locked tight.
//   - Townsfolk's belongings in their homes (savings, goods) to steal after a break-in.
//   - Freeing the house of a member whose place in the room lapsed (townNet.js prunes them) —
//     for now only an unbought one, and only when a newcomer finds no house (reserveHome).
//   - Gear (weapons, bombs…) kept in the chest too, and a bigger bag to buy.

import { FOUNDING_ROLES, firstName, livesOut } from './townPeople.js';
import { GOODS, GOOD_IDS, shownWhenHeld, tradeShopOf } from './townEconomy.js';
import { makeTextSprite } from '../village/villageMode.js';
import { createStoragePanel } from './townStoragePanel.js';
import {
  BAG_MAX, BED_ACT_DIST, CHEST_ACT_DIST, COME_OUT_S, DOOR_ACT_DIST, FRIEND_ATTITUDE, GRUDGE_ATTITUDE, HOUSE_PRICE, INVITE_S,
  KNOCK_AGAIN_S, KNOCK_S, LOCKPICK_MAX, MIN_TOWNSFOLK, NIGHT_FROM_H, WAKE_HOUR, WALLET_MAX, dist2, pickOf,
} from './townConfig.js';

const COME_IN_LINES = ['Oh — it\'s you. Come in, come in.', 'Door\'s open, come on in.', 'Ah, good. Come in, quick, it\'s cold.'];
const COME_OUT_LINES = ['Who\'s knocking at this hour?', 'Mm? What is it? It\'s the middle of the night.', 'This had better be good.'];
const JOB_IN_LINES = ['About the job? Come in.', 'You\'re here about the job — come in.'];

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownHomes(T, ctx) {
  T.houses = {};
  T.store = { coins: 0, goods: Object.fromEntries(GOOD_IDS.map((g) => [g, 0])) };
  T.lockpicks = 0;
  T.homeBought = false;       // (the player's own record: a shared town's host is told on joining)
  T.extraHomes = [];          // (the extra houses the player bought: their map object ids — the same)
  T.invites = {};             // room key → sim time the invitation lapses
  T.knock = null;             // { key, at } — waiting on an answer
  T.knockedAt = {};           // room key → sim time
  T.doorPick = null;          // the door being picked (the lockpick minigame)
  const noteAt = {};          // room key → sim time a locked door last said so
  const signs = {};           // home index → { sprite, text }: over the player's house's door, the extra houses'
  let pendingExtra = null;    // (a shared town's client) { i, price } — bought, the host not yet heard from

  // (one panel for every store: the chest at home, the cart's bed — townCart.js — `source` the
  // one open: { model(), move(id, n), near() })
  let source = null;
  const storage = createStoragePanel(T.hud, {
    onMove: (id, n) => (source ? source.move(id, n) : moveToChest(id, n)),
    onClose: () => storage.close(),
  });
  const openStorage = (src) => { source = src; storage.open(src.model()); };

  // ── Who lives where ──
  const myKey = () => (T.mp() ? ctx.memberKey() : 'me');
  const P = () => T.layout.places;
  const isExtra = (i) => !!P().homes[i]?.extra;
  // (the house kept for the player — not an extra one they bought)
  const myHome = () => {
    const k = myKey();
    for (const [i, h] of Object.entries(T.houses)) if (h.k === k && !isExtra(Number(i))) return Number(i);
    return -1;
  };
  // Every house that's the player's, bought (their own + extra ones)
  const myHomes = () => Object.entries(T.houses).filter(([, h]) => h.k === myKey() && h.b).map(([i]) => Number(i));
  const extraIndexOf = (mapId) => P().homes.findIndex((h) => h.extra && h.mapId === mapId);
  const residents = (i) => T.npcs.filter((n) => n.alive && !n.def.outlaw && n.homeIndex === i);
  const roomOf = (i) => P().homes[i]?.room ?? null;
  const homeOfRoom = (key) => {
    const r = P().rooms[key];
    return r?.kind === 'home' ? r.home : -1;
  };
  const takenHomes = () => {
    const used = new Set(Object.keys(T.houses).map(Number));
    for (const n of T.npcs) if (n.alive && !n.def.outlaw && n.homeIndex >= 0) used.add(n.homeIndex);
    P().homes.forEach((h, i) => { if (h.extra) used.add(i); });
    return used;
  };
  // A house nobody lives in (one with a room first — those can be walked into)
  const freeHome = ({ needRoom = false } = {}) => {
    const used = takenHomes();
    const free = P().homes.map((h, i) => i).filter((i) => !used.has(i));
    const roomed = free.filter((i) => roomOf(i));
    if (needRoom) return roomed[0] ?? -1;
    return roomed[0] ?? free[0] ?? -1;
  };
  // How much the town needs a townsperson (lower: more): the k-th of a role takes the place of
  // the k-th of that role in FOUNDING_ROLES; newcomers of a role there's no place for come last
  const ranks = () => {
    const seen = {};
    const out = new Map();
    const people = T.npcs.filter((n) => n.alive && !livesOut(n.def)).sort((a, b) => a.id - b.id);
    for (const n of people) {
      const k = seen[n.role] ?? 0;
      seen[n.role] = k + 1;
      let at = -1;
      for (let i = 0, c = 0; i < FOUNDING_ROLES.length; i++) {
        if (FOUNDING_ROLES[i] !== n.role) continue;
        if (c++ === k) { at = i; break; }
      }
      out.set(n, at >= 0 ? at : FOUNDING_ROLES.length + n.id);
    }
    return out;
  };
  const setHome = (n, i) => {
    n.homeIndex = i;
    n.home = P().homes[i];
  };
  // Packs up and leaves town (no house for them): gone from the roster, their jobs with them
  const moveAway = (n, why = 'no house free') => {
    if (n.fighter) { ctx.removeFighter(n.fighter); n.fighter = null; }
    for (const j of [...T.jobs]) {
      if ([j.giverId, j.data?.toId, j.data?.debtorId, j.data?.creditorId, j.data?.kidId].includes(n.id)) T.dropJob(j);
    }
    T.clearTalk(n);
    T.releaseBody(n);
    n.alive = false;
    n.dying = null;
    T.npcs = T.npcs.filter((m) => m !== n);
    return `${n.name} the ${n.def.label} packed up and left — ${why}.`;
  };
  // A house for a player (the town's authority only: a town of your own, or the host). An
  // empty one with a room, else the least needed townsperson in a house with a room moves out
  // (moved: their feed lines), else any empty house. → the home index, or -1
  const reserveHome = (k, name, moved = []) => {
    for (const [i, h] of Object.entries(T.houses)) if (h.k === k) { h.n = name || h.n; return Number(i); }
    let i = freeHome({ needRoom: true });
    if (i < 0) {
      const r = ranks();
      const count = r.size;
      const out = [...r.keys()]
        .filter((n) => roomOf(n.homeIndex) && !n.ctrl && !n.fighter && !n.following && !n.lost && !n.escort && !(n.jailedUntil > T.simT))
        .sort((a, b) => r.get(b) - r.get(a))[0];
      if (out && count > MIN_TOWNSFOLK) {
        i = out.homeIndex;
        moved.push(moveAway(out, `to make room for ${name || 'a newcomer'}`));
        // (anyone else in that house finds another, or leaves too)
        for (const n of residents(i)) {
          const f = freeHome();
          if (f >= 0 && f !== i) setHome(n, f);
          else moved.push(moveAway(n, `to make room for ${name || 'a newcomer'}`));
        }
      }
    }
    if (i < 0) i = freeHome();
    // (none left: a house kept — not bought — for someone whose place in the room has gone)
    if (i < 0 && T.mp()) {
      const gone = Object.entries(T.houses).find(([, h]) => !h.b && h.k !== k && T.net?.isMember?.(h.k) === false);
      if (gone) { i = Number(gone[0]); delete T.houses[i]; }
    }
    if (i < 0) return -1;
    T.houses[i] = { k, n: name || '', b: false };
    return i;
  };
  // One resident to a house: the most needed keep theirs, the rest find a free one or leave
  // (old saves had families sharing). Authority only.
  const settleHomes = () => {
    const used = new Set(Object.keys(T.houses).map(Number));
    P().homes.forEach((h, i) => { if (h.extra) used.add(i); });
    const r = ranks();
    const moved = [];
    for (const n of [...r.keys()].sort((a, b) => r.get(a) - r.get(b))) {
      if (n.homeIndex >= 0 && !used.has(n.homeIndex)) { used.add(n.homeIndex); continue; }
      const roomed = P().homes.findIndex((h, i) => !used.has(i) && h.room);
      const f = roomed >= 0 ? roomed : P().homes.findIndex((h, i) => !used.has(i));
      if (f >= 0) { setHome(n, f); used.add(f); } else moved.push(moveAway(n));
    }
    return moved;
  };
  const cleanHouses = (h) => {
    const out = {};
    if (!h || typeof h !== 'object') return out;
    for (const [i, v] of Object.entries(h)) {
      const idx = Number(i);
      if (!Number.isInteger(idx) || idx < 0 || idx >= P().homes.length || typeof v?.k !== 'string') continue;
      out[idx] = { k: T.ownerKey(v.k), n: typeof v.n === 'string' ? v.n.slice(0, 40) : '', b: !!v.b };
    }
    // (one house kept for each player — not counting extra ones: a town that dropped to just you
    // can have kept the player a second one; the bought one stays, else the first)
    const kept = {};
    for (const [i, v] of Object.entries(out)) {
      if (isExtra(Number(i))) continue;
      const was = kept[v.k];
      if (was == null) { kept[v.k] = i; continue; }
      if (v.b && !out[was].b) { delete out[was]; kept[v.k] = i; } else delete out[i];
    }
    return out;
  };

  // ── The houses by the map's buildings (a save's home indices after the mappack changed) ──
  // A home is its index in places.homes — the map's buildings in the order the map lists them,
  // so a mappack with houses added / swapped / moved shifts them. Saves keep what each index
  // was (homeIds: [building id, x, z]), and a save from another map has its houses, residents,
  // ruins and rebuild jobs moved to where those buildings are now: the same building (its id),
  // else one standing where it stood (another model in its place), else gone.
  const HOME_MATCH_DIST = 4;  // m — a building this near where a saved one stood takes its place
  const homeIdsSnapshot = () => P().homes.map((h) => (h.building
    ? [h.building.id ?? null, Math.round(h.building.x * 10) / 10, Math.round(h.building.z * 10) / 10] : null));
  // → old index → new index (-1: gone), or null when nothing moved
  const homeMap = (saved) => {
    if (!Array.isArray(saved) || !saved.length) return null;
    const now = P().homes;
    const map = new Map();
    const used = new Set();
    saved.forEach((s, i) => {
      if (!Array.isArray(s) || s[0] == null) return;
      const j = now.findIndex((h, k) => !used.has(k) && h.building?.id != null && h.building.id === s[0]);
      if (j >= 0) { map.set(i, j); used.add(j); }
    });
    saved.forEach((s, i) => {
      if (map.has(i) || !Array.isArray(s) || !Number.isFinite(s[1]) || !Number.isFinite(s[2])) return;
      let best = -1;
      let bd = HOME_MATCH_DIST;
      now.forEach((h, k) => {
        if (used.has(k) || !h.building) return;
        const d = dist2(h.building.x, h.building.z, s[1], s[2]);
        if (d < bd) { bd = d; best = k; }
      });
      if (best >= 0) { map.set(i, best); used.add(best); }
    });
    const moved = saved.some((s, i) => (map.has(i) ? map.get(i) !== i : !!s)) || saved.length !== now.length;
    return moved ? (i) => (map.has(i) ? map.get(i) : -1) : null;
  };
  const HOME_ROOM = /^home(\d+)$/;
  const remapRoomKey = (key, to) => {
    const m = HOME_ROOM.exec(key);
    if (!m) return key;
    const j = to(Number(m[1]));
    const k = j >= 0 ? `home${j}` : null;
    return k && P().rooms[k] ? k : null;
  };
  // A save (the town's state, the player's own things) with its homes moved onto this map's
  const remapHomes = (state, own) => {
    const to = homeMap(state?.homeIds);
    if (!to) return { state, own };
    const houses = {};
    for (const [i, v] of Object.entries(state.houses ?? {})) { const j = to(Number(i)); if (j >= 0) houses[j] = v; }
    const ruins = {};
    for (const [key, v] of Object.entries(state.ruins ?? {})) { const k = remapRoomKey(key, to); if (k) ruins[k] = v; }
    const people = Array.isArray(state.people) ? state.people.map((p) => (Number.isInteger(p?.home) && p.home >= 0 ? { ...p, home: to(p.home) } : p)) : state.people;
    const jobsOf = (list) => (Array.isArray(list) ? list.flatMap((j) => {
      if (j?.kind !== 'rebuild' || typeof j.data?.key !== 'string') return [j];
      const k = remapRoomKey(j.data.key, to);
      return k ? [{ ...j, data: { ...j.data, key: k } }] : [];
    }) : list);
    const next = { ...state, houses, ruins, people, jobs: jobsOf(state.jobs) };
    console.info('[Town] the map\'s houses changed since the save — homes moved onto the new ones');
    return { state: next, own: own === state ? next : own && { ...own, jobs: jobsOf(own.jobs) } };
  };

  // spawnTown: the town's houses (world) and the player's own things back
  const restoreHomes = (state, own) => {
    T.houses = cleanHouses(state?.houses);
    T.store.coins = Math.max(0, Math.floor(own?.store?.coins || 0));
    GOOD_IDS.forEach((g) => { T.store.goods[g] = Math.max(0, Math.floor(own?.store?.goods?.[g] || 0)); });
    T.lockpicks = Math.max(0, Math.min(LOCKPICK_MAX, Math.floor(own?.lockpicks || 0)));
    T.homeBought = !!own?.homeBought;
    T.extraHomes = Array.isArray(own?.extraHomes) ? own.extraHomes.filter((id) => id != null).slice(0, 8) : [];
    pendingExtra = null;
    T.invites = {};
    T.knock = null;
    T.knockedAt = {};
    T.doorPick = null;
    storage.close();
  };
  // Before the founding townsfolk move in (a fresh town): the player's house first, the one
  // with a room nearest the spawn
  const reserveFirst = () => {
    if (!T.isHost()) return;
    const S = P().spawn;
    const order = P().homes.map((h, i) => i).filter((i) => roomOf(i) && !T.houses[i] && !isExtra(i))
      .sort((a, b) => dist2(P().homes[a].x, P().homes[a].z, S.x, S.z) - dist2(P().homes[b].x, P().homes[b].z, S.x, S.z));
    if (myHome() < 0 && order.length) T.houses[order[0]] = { k: myKey(), n: ctx.getPlayerName(), b: T.homeBought };
  };
  // After the townsfolk are in: one to a house, the player's house kept (a shared town's client
  // asks the host for one)
  const settleAfterSpawn = () => {
    if (T.isHost()) {
      const moved = [];
      const i = reserveHome(myKey(), ctx.getPlayerName(), moved);
      if (i >= 0 && T.homeBought) T.houses[i].b = true;
      claimExtras(myKey(), ctx.getPlayerName(), T.extraHomes);
      moved.push(...settleHomes());
      for (const line of moved) T.feedLine(line);
      if (T.mp()) broadcastHouses(moved);
    } else {
      T.net.send(T.net.hostId(), { w: 1, op: 'home', k: myKey(), n: ctx.getPlayerName(), b: T.homeBought, x: T.extraHomes });
    }
    // (more than fits in the wallet / bag — an old save: it's in the chest at home)
    const extraCoins = ctx.getCoins() - WALLET_MAX;
    if (extraCoins > 0) {
      ctx.addCoins(-extraCoins);
      T.store.coins += extraCoins;
      T.feedLine(`${extraCoins} coins didn't fit in your wallet — they're in your chest at home.`);
    }
    let extra = bagCount() - BAG_MAX;
    for (const g of GOOD_IDS) {
      if (extra <= 0) break;
      const n = Math.min(extra, T.goods[g]);
      T.goods[g] -= n;
      T.store.goods[g] += n;
      extra -= n;
    }
    T.renderGoods();
    const i = myHome();
    if (i >= 0 && !T.houses[i].b) T.feedLine(`A house is kept for you — buy it at its door (${HOUSE_PRICE} coins) to keep your things there.`);
  };

  // ── Shared town: the houses over the wire ──
  const broadcastHouses = (moved = []) => {
    if (T.netMode !== 'host') return;
    T.net.broadcast({ w: 1, op: 'houses', h: T.houses, moved });
  };
  // (authority) the extra houses a player bought (their own record: map object ids) — theirs
  // again unless someone else has it now
  const claimExtras = (k, name, ids) => {
    for (const id of Array.isArray(ids) ? ids.slice(0, 8) : []) {
      const i = extraIndexOf(id);
      if (i >= 0 && !T.houses[i]) T.houses[i] = { k, n: name || '', b: true };
    }
  };
  // (host) a player asks for their house; bought: they bought it already (their own record)
  const onHomeAsk = (d) => {
    if (typeof d.k !== 'string' || !d.k) return;
    const moved = [];
    const name = typeof d.n === 'string' ? d.n.slice(0, 40) : '';
    const i = reserveHome(d.k, name, moved);
    if (i >= 0 && d.b) T.houses[i].b = true;
    claimExtras(d.k, name, d.x);
    for (const line of moved) T.feedLine(line);
    broadcastHouses(moved);
    T.save();
  };
  const onBuyHome = (d) => {
    for (const [i, h] of Object.entries(T.houses)) if (h.k === d.k && !isExtra(Number(i))) h.b = true;
    broadcastHouses();
  };
  // (host) a player bought an extra house: theirs if it's still free (else the broadcast says
  // whose it is and their game gives the coins back)
  const onBuyExtra = (d) => {
    const i = Number(d.i);
    if (isExtra(i) && !T.houses[i]) T.houses[i] = { k: d.k, n: typeof d.n === 'string' ? d.n.slice(0, 40) : '', b: true };
    broadcastHouses();
    T.save();
  };
  const onHouses = (d) => {
    const before = myHome();
    T.houses = cleanHouses(d.h);
    for (const line of Array.isArray(d.moved) ? d.moved.slice(0, 4) : []) if (typeof line === 'string') T.feedLine(line.slice(0, 160));
    const i = myHome();
    if (i >= 0 && before < 0 && !T.houses[i].b) T.feedLine(`A house is kept for you — buy it at its door (${HOUSE_PRICE} coins).`);
    if (i < 0 && before < 0 && T.ready) T.feedLine('No house free in town for you right now.');
    // (an extra house bought here that someone else got first: the coins back)
    if (pendingExtra) {
      const h = T.houses[pendingExtra.i];
      if (h && h.k !== myKey()) {
        ctx.addCoins(pendingExtra.price);
        T.extraHomes = T.extraHomes.filter((id) => id !== P().homes[pendingExtra.i]?.mapId);
        T.feedLine(`${h.n || 'Another player'} bought that house first — your ${pendingExtra.price} coins are back.`);
        T.save();
      }
      if (h) pendingExtra = null;
    }
  };
  const handleHomesNet = (from, d) => {
    if (d.op === 'houses') { if (from === T.net.hostId() && T.netMode === 'client') onHouses(d); return true; }
    if (T.netMode !== 'host' || !T.ready) return d.op === 'home' || d.op === 'buyHome' || d.op === 'buyExtra';
    if (d.op === 'home') { onHomeAsk(d); return true; }
    if (d.op === 'buyExtra') { if (typeof d.k === 'string') onBuyExtra(d); return true; }
    if (d.op === 'buyHome') { if (typeof d.k === 'string') onBuyHome(d); return true; }
    return false;
  };

  // ── Doors ──
  // Asked in: an invitation standing (a knock), a job one of them gave the player, or one of
  // them following the player
  const invitedTo = (key) => {
    if ((T.invites[key] ?? -1) > T.simT) return true;
    const i = homeOfRoom(key);
    return residents(i).some((n) => n.following || T.jobs.some((j) => j.giverId === n.id && (j.status === 'active' || j.status === 'done')));
  };
  // Can the player walk into that room? { open, why: 'forSale' | 'kept' | 'player' | 'night' | 'closed', owner }
  // (the shop shuts up for the night — 'closed'; a locked door shows no room through it — townRooms.js)
  const doorAccess = (key) => {
    // (a heap of rubble — townRebuild.js)
    if (T.isRuined?.(key)) return { open: false, why: 'ruined' };
    if ((key === 'shop' || key === 'restaurant' || tradeShopOf(key)) && T.isNight) return { open: false, why: 'closed' };
    const i = homeOfRoom(key);
    if (i < 0) return { open: true };
    const h = T.houses[i];
    if (isExtra(i)) {
      if (!h) return { open: false, why: 'forSale', home: i, price: P().homes[i].price };
      return h.k === myKey() ? { open: true, mine: true } : { open: false, why: 'player', owner: h };
    }
    if (h) {
      if (h.k === myKey()) return h.b ? { open: true, mine: true } : { open: false, why: 'forSale' };
      return { open: false, why: h.b ? 'player' : 'kept', owner: h };
    }
    if (!T.isNight || !residents(i).length || invitedTo(key)) return { open: true };
    return { open: false, why: 'night' };
  };
  const whose = (key) => {
    const names = residents(homeOfRoom(key)).map((n) => firstName(n.name));
    return names.length ? `${names.join(' and ')}'s door is` : 'The door\'s';
  };
  // Walking into a locked door: why (now and then)
  const lockedNote = (key, a) => {
    if (T.simT - (noteAt[key] ?? -1e9) < 4) return;
    noteAt[key] = T.simT;
    if (a.why !== 'forSale') ctx.playSfx?.('locked');
    if (a.why === 'forSale') {
      T.feedLine(a.price ? `A house for sale — ${a.price} coins. Buy it here at the door.` : `Your house — for sale, ${HOUSE_PRICE} coins. Buy it here at the door.`);
    }
    else if (a.why === 'player') T.feedLine(`${a.owner.n || 'Another player'}'s home — locked.`);
    else if (a.why === 'kept') T.feedLine(`This house is kept for ${a.owner.n || 'another player'}.`);
    else if (a.why === 'closed') T.feedLine(key === 'restaurant' ? 'The restaurant\'s shut for the night. Dinner\'s from 4 to 9.' : 'The shop\'s shut for the night. Come back in the morning.');
    else if (a.why === 'ruined') T.feedLine('Nothing left of it but rubble.');
    else T.feedLine(`${whose(key)} locked for the night. Knock?`);
  };
  const knock = (key) => {
    if (T.knock || T.simT - (T.knockedAt[key] ?? -1e9) < KNOCK_AGAIN_S) return;
    T.knock = { key, at: T.simT };
    T.knockedAt[key] = T.simT;
    T.feedLine('Knock knock…');
    ctx.playSfx?.('knock');
    T.actsAt = 0;
  };
  // Someone at home answers the door
  const answerKnock = (key) => {
    const i = homeOfRoom(key);
    const home = residents(i).filter((n) => !n.fighter && !(n.jailedUntil > T.simT)
      && (n.inside || T.rooms.roomAt(n.x, n.z) === key));
    if (!home.length) { T.feedLine('No answer — nobody\'s home.'); return; }
    const n = home.reduce((a, b) => (b.attitude > a.attitude ? b : a));
    const first = firstName(n.name);
    const job = T.jobs.some((j) => j.giverId === n.id && (j.status === 'active' || j.status === 'done'));
    if (job || n.following || n.attitude >= FRIEND_ATTITUDE) {
      T.invites[key] = T.simT + INVITE_S;
      T.feedLine(`${first}: “${pickOf(job ? JOB_IN_LINES : COME_IN_LINES)}”`);
      return;
    }
    if (n.vendetta || n.attitude < GRUDGE_ATTITUDE) { T.feedLine('No answer… but someone\'s moving about in there.'); return; }
    const asleep = n.task?.type === 'sleep';
    if (Math.random() < (asleep ? 0.45 : 0.65) && comeOut(n, key)) return;
    T.feedLine(asleep ? 'No answer. Snoring, from somewhere inside.' : `No answer. ${first} must be busy.`);
  };
  // They come out to the door (talk to them there); back in after a while (decide)
  const comeOut = (n, key) => {
    if (!T.take(n)) return false;
    const r = P().rooms[key];
    const nx = Math.sin(r.exitYaw);
    const nz = Math.cos(r.exitYaw);
    n.inside = false;
    n.x = r.door.x;
    n.z = r.door.z;
    n.yaw = r.exitYaw;
    n.path = null;
    T.setTask(n, { type: 'wander', to: { x: r.door.x + nx * 0.7, z: r.door.z + nz * 0.7 }, dur: COME_OUT_S });
    // (woken for this)
    n.attitude = Math.max(-1, n.attitude - 0.05);
    T.say(n, pickOf(COME_OUT_LINES), { big: true });
    T.feedLine(`${firstName(n.name)} came to the door.`);
    return true;
  };
  // A lock-pick at a locked door: the lockpick minigame, the pick used up either way; in, it's a
  // break-in if anyone sees
  const pickDoor = (key) => {
    if (T.lockpicks <= 0 || T.lockpick.isOpen()) return;
    T.lockpicks -= 1;
    T.doorPick = key;
    T.actsAt = 0;
    T.lockpick.start((success) => {
      T.doorPick = null;
      if (!success) { ctx.playSfx?.('locked'); T.feedLine('Snap — the lock-pick broke.'); T.save(); return; }
      ctx.playSfx?.('unlock');
      const victim = residents(homeOfRoom(key))[0] ?? null;
      T.crime('theft', victim);
      if (T.law.stars > 0) { T.feedLine('The lock gave — but you were seen.'); T.save(); return; }
      T.feedLine('Click. You slip inside.');
      T.enterRoom(key, { forced: true });
      T.save();
    });
  };
  const buyHouse = () => {
    const i = myHome();
    const h = T.houses[i];
    if (!h || h.b) return;
    if (ctx.getCoins() < HOUSE_PRICE) { T.feedLine(`You need ${HOUSE_PRICE} coins for the house.`); return; }
    ctx.addCoins(-HOUSE_PRICE);
    h.b = true;
    T.homeBought = true;
    if (T.netMode === 'client') T.net.send(T.net.hostId(), { w: 1, op: 'buyHome', k: myKey() });
    broadcastHouses();
    ctx.showBanner('HOME SWEET HOME', 'Your things are safe in the chest inside', 2600);
    T.feedLine('The house is yours. Keep what doesn\'t fit in your bag in the chest.');
    T.actsAt = 0;
    T.save();
  };
  // An extra house (EXTRA_HOUSES): bought outright at its door, the player's as well as their own
  const buyExtra = (i) => {
    const home = P().homes[i];
    if (!home?.extra || T.houses[i]) return;
    if (ctx.getCoins() < home.price) { T.feedLine(`You need ${home.price} coins for this house.`); return; }
    ctx.addCoins(-home.price);
    T.houses[i] = { k: myKey(), n: ctx.getPlayerName(), b: true };
    if (!T.extraHomes.includes(home.mapId)) T.extraHomes.push(home.mapId);
    if (T.netMode === 'client') {
      pendingExtra = { i, price: home.price };
      T.net.send(T.net.hostId(), { w: 1, op: 'buyExtra', k: myKey(), n: ctx.getPlayerName(), i });
    }
    broadcastHouses();
    ctx.showBanner('A NEW HOME', 'The house is yours — your chest is inside', 2600);
    T.feedLine('The house is yours. Your chest is in the corner, the same as at home.');
    T.actsAt = 0;
    T.save();
  };

  // ── The bag, the wallet, the chest ──
  const bagCount = () => GOOD_IDS.reduce((s, g) => s + T.goods[g], 0);
  const bagRoom = () => Math.max(0, BAG_MAX - bagCount());
  let fullNoteAt = -1e9;
  const bagFullNote = () => {
    if (T.simT - fullNoteAt < 5) return;
    fullNoteAt = T.simT;
    T.feedLine(`Your bag's full (${BAG_MAX}) — sell some, or keep it in your chest at home.`);
  };
  const chestModel = () => ({
    title: 'Your chest',
    wallet: ctx.getCoins(),
    walletMax: WALLET_MAX,
    bag: bagCount(),
    bagMax: BAG_MAX,
    stored: T.store.coins,
    goods: GOOD_IDS.filter((g) => !shownWhenHeld(g) || T.goods[g] > 0 || T.store.goods[g] > 0).map((g) => ({
      id: g, emoji: GOODS[g].emoji, label: GOODS[g].label, have: T.goods[g], stored: T.store.goods[g],
    })),
  });
  // n > 0: into the chest; n < 0: out of it (what fits)
  const moveToChest = (id, n) => {
    if (!atChest()) { storage.close(); return; }
    if (id === 'coins') {
      const amt = n > 0 ? Math.min(n, ctx.getCoins()) : -Math.min(-n, T.store.coins, Math.max(0, WALLET_MAX - ctx.getCoins()));
      if (!amt) return;
      ctx.addCoins(-amt);
      T.store.coins += amt;
    } else if (GOODS[id]) {
      const amt = n > 0 ? Math.min(n, T.goods[id]) : -Math.min(-n, T.store.goods[id], bagRoom());
      if (!amt) return;
      T.goods[id] -= amt;
      T.store.goods[id] += amt;
      T.renderGoods();
    }
    storage.render(chestModel());
    T.save();
  };
  const atChest = () => {
    if (!T.inRoom || homeOfRoom(T.inRoom) < 0) return false;
    const c = T.rooms.chestSpot(T.inRoom);
    const p = T.playerPos();
    return !!c && dist2(p.x, p.z, c.x, c.z) < CHEST_ACT_DIST;
  };
  const chestSource = { kind: 'chest', model: chestModel, move: (id, n) => moveToChest(id, n), near: atChest };
  const openChest = () => {
    const i = homeOfRoom(T.inRoom);
    const h = T.houses[i];
    if (!h || h.k !== myKey()) { T.feedLine(`${h?.n ? `${h.n}'s` : 'Their'} chest is locked tight.`); return; }
    openStorage(chestSource);
  };

  // ── Buttons ──
  // At a locked door outside: buy (the player's house), knock, pick the lock
  const doorActs = () => {
    if (T.inRoom || T.jail || T.lockpick.isOpen()) return [];
    const key = T.nearDoor(DOOR_ACT_DIST);
    if (!key) return [];
    const a = doorAccess(key);
    if (a.open) return [];
    const out = [];
    if (a.why === 'forSale') {
      out.push(a.price
        ? { key: `buyextra:${a.home}`, label: `Buy house · ${a.price} 🪙`, onClick: () => buyExtra(a.home) }
        : { key: 'buyhouse', label: `Buy house · ${HOUSE_PRICE} 🪙`, onClick: buyHouse });
    }
    if (a.why === 'night' && !T.knock && T.simT - (T.knockedAt[key] ?? -1e9) >= KNOCK_AGAIN_S) {
      out.push({ key: `knock:${key}`, label: 'Knock', onClick: () => knock(key) });
    }
    if (a.why !== 'forSale' && a.why !== 'closed' && a.why !== 'ruined' && T.lockpicks > 0) out.push({ key: `lockpick:${key}`, label: `Pick the lock (${T.lockpicks})`, onClick: () => pickDoor(key) });
    return out;
  };
  // Inside a home, by its chest
  const chestActs = () => (atChest() && !storage.isOpen() ? [{ key: 'chest', label: 'Chest', onClick: openChest }] : []);

  // In the player's own home, by the bed: sleep till night / till morning (the clock jumps — not
  // in a shared town, whose clock is everyone's — and the player wakes up rested, at full health)
  const atBed = () => {
    if (!T.inRoom || !myHomes().includes(homeOfRoom(T.inRoom))) return false;
    const b = T.rooms.bedside(T.inRoom);
    const p = T.playerPos();
    return !!b && dist2(p.x, p.z, b.x, b.z) < BED_ACT_DIST;
  };
  const sleepInBed = (untilH) => {
    if (T.sequence || !atBed()) return;
    if (T.law.stars > 0) { T.feedLine('Too wound up to sleep with the guards after you.'); return; }
    const token = {};
    T.sequence = token;
    T.storage.close();
    T.fadeTo(true);
    setTimeout(() => {
      if (!T.active || T.sequence !== token) return;
      const shared = T.mp();
      if (!shared) T.advanceClock(((untilH - T.hour() + 24) % 24 || 24) * 60);
      const { health, max } = ctx.getHealth();
      if (max > health) ctx.heal(max - health);
      T.feedLine(shared ? 'You nap a while and wake up rested. (The town\'s clock is everyone\'s — it didn\'t wait.)'
        : untilH === WAKE_HOUR ? 'Good morning! You wake up rested.' : 'You wake up as night falls, rested.');
      T.save();
      setTimeout(() => {
        if (T.sequence === token) T.sequence = null;
        T.fadeTo(false);
        T.actsAt = 0;
      }, 600);
    }, 900);
  };
  const bedActs = () => {
    if (!atBed() || T.storage.isOpen()) return [];
    const out = [];
    const h = T.hour();
    // (till night only by day — from evening on, it's till morning)
    if (h >= WAKE_HOUR && h < NIGHT_FROM_H - 0.5) out.push({ key: 'sleepnight', label: 'Sleep till night', onClick: () => sleepInBed(NIGHT_FROM_H) });
    out.push({ key: 'sleepmorning', label: 'Sleep till morning', onClick: () => sleepInBed(WAKE_HOUR) });
    return out;
  };

  // ── Each frame ──
  const updateHomes = () => {
    if (T.knock && T.simT - T.knock.at > KNOCK_S) {
      const { key } = T.knock;
      T.knock = null;
      // (walked off meanwhile: nobody to answer to)
      if (T.nearDoor(DOOR_ACT_DIST + 1.5) === key) answerKnock(key);
      T.actsAt = 0;
    }
    if (T.doorPick && T.lockpick.isOpen() && T.nearDoor(DOOR_ACT_DIST + 1) !== T.doorPick) {
      T.lockpick.stop();
      T.feedLine('You walked off — the lock-pick snapped in the lock.');
    }
    if (T.doorPick && !T.lockpick.isOpen()) T.doorPick = null;
    if (storage.isOpen() && !(source ?? chestSource).near()) storage.close();
    updateSign();
  };
  // Over the player's house's door (for sale / home) and the extra houses' (for sale / home —
  // nothing once another player's)
  const signTextOf = (i) => {
    const h = T.houses[i];
    if (isExtra(i)) return !h ? `For sale · ${P().homes[i].price} 🪙` : h.k === myKey() ? 'Home' : '';
    return i === myHome() ? (h.b ? 'Home' : `For sale · ${HOUSE_PRICE} 🪙`) : '';
  };
  const dropSign = (i) => {
    const s = signs[i]?.sprite;
    if (s) { s.parent?.remove(s); s.material.map?.dispose(); s.material.dispose(); }
    delete signs[i];
  };
  const updateSign = () => {
    const want = new Set([myHome(), ...P().homes.map((h, i) => (h.extra ? i : -1))].filter((i) => i >= 0));
    for (const i of Object.keys(signs).map(Number)) if (!want.has(i)) dropSign(i);
    for (const i of want) {
      const r = P().rooms[roomOf(i)];
      const text = r ? signTextOf(i) : '';
      if ((signs[i]?.text ?? '') === text) continue;
      dropSign(i);
      if (!text) continue;
      const sprite = makeTextSprite(text, { height: 0.32 });
      sprite.position.set(r.door.x, T.groundAt(r.door.x, r.door.z, 0) + 2.6, r.door.z);
      T.root.add(sprite);
      signs[i] = { sprite, text };
    }
  };
  const resetHomes = () => {
    storage.close();
    T.knock = null;
    T.doorPick = null;
    for (const i of Object.keys(signs)) dropSign(i);
  };
  const homesSnapshot = () => ({
    store: { coins: T.store.coins, goods: { ...T.store.goods } },
    lockpicks: T.lockpicks,
    homeBought: T.homeBought,
    extraHomes: [...T.extraHomes],
  });

  // (a later full town from the host: its houses, quietly)
  const applyHouses = (h) => { T.houses = cleanHouses(h); };

  Object.assign(T, {
    applyHouses, homeIdsSnapshot, remapHomes, openStorage, storageKind: () => (source ?? chestSource).kind, bagCount, bagFullNote, bagRoom, bedActs, chestActs, doorAccess, doorActs, freeHome, handleHomesNet, homeKey: myKey, homesSnapshot,
    lockedNote, myHome, myHomes, reserveFirst, resetHomes, restoreHomes, settleAfterSpawn, storage, updateHomes,
  });
}
