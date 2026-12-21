// Town: the pirate mercenaries. MERC_COUNT pirates (ROLES.mercenary — townsfolk who live out, no
// house) stand on the shore by the pirate ship's anchor (ctx.getShip — its anchor, not wherever a
// job's sailed it), looking out at it. At any hour the player can hire one for MERC_PRICE coins
// (the 🤝 Hire act beside them, or Hire in their talk box): they fight for the town that night only
// — "tonight" being the evening of the day hired (after midnight, the night that's on; it ends at
// MERC_NIGHT_ENDS). How they help (townDefense.js / townStandIn.js):
//   · the player fights the sheriff's wave — the hired pirates are there beside them (townAllies.js,
//     MERC_ALLY: a bow, hardier than the townsfolk); hired while the wave's on, they join it at once
//   · nobody fights the wave (turned down, missed, no sheriff…) — they hold the trail with the
//     sheriff and the towers (townStandIn.js' rounds: STAND_MERC_*)
//   · hired, then the player left before that night's fight and nobody played for a day of real
//     time — they fight the raid that came while everyone was away (townStandIn.js awayRaid →
//     awayMercs; the hire's used up then)
// Past the night (or the fighting's done) they're back at their posts; hiring again after the
// night's fight is over is refused ("come back tomorrow"). A dead mercenary's place is taken by a
// newcomer (worldDeath's arrivals) who walks to the ship; there are always MERC_COUNT (ensureMercs).
// The authority's (own town / a shared town's host): a shared town's client sees them, can't hire.

import { characterForRole, firstName, fillLine, randomName } from './townPeople.js';
import { MERC_COUNT, MERC_NIGHT_ENDS, MERC_PRICE, TALK_RANGE, pickOf, rand } from './townConfig.js';

const POST_GAP = 1.7;        // m between the three along the shore
const SHORE_SEARCH = 45;     // m round the anchor for dry ground
const HIRE_LINES = [
  'Thirty coins? Aye. Me blade\'s yours till sunrise.',
  'Pleasure doin\' business. Point me at the bandits tonight.',
  'Coin first, cutlasses later. Tonight we fight for yer town.',
];
const OVER_LINES = ['Fight\'s done for tonight, matey. Come back tomorrow.', 'Too late for tonight. Tomorrow, if ye still want us.'];
const BROKE_LINES = ['Thirty coins or no deal, landlubber.', 'Pirates don\'t work for free. Thirty coins.'];

export function installTownMercenaries(T, ctx) {
  // ── Their posts on the shore ──
  let posts = null; // [{ x, z, room: null }] | null (not worked out yet / no ship)
  let face = null;
  const shipAnchor = () => {
    const s = ctx.getShip?.();
    if (!s?.holder?.parent || !s.anchor) return null;
    const p = s.holder.parent.localToWorld(s.anchor.position.clone());
    return { x: p.x, z: p.z };
  };
  const buildPosts = () => {
    const nav = T.layout?.nav;
    const a = shipAnchor();
    if (!nav || !a) return null;
    // (the dry ground nearest the anchor: the shore facing it)
    let best = null;
    for (let r = 2; r <= SHORE_SEARCH && !best; r += 1) {
      let bd = Infinity;
      for (let k = 0; k < 48; k++) {
        const ang = (k / 48) * Math.PI * 2;
        const x = a.x + Math.sin(ang) * r;
        const z = a.z + Math.cos(ang) * r;
        if (!nav.isWalkable(x, z) || ctx.isOverWater?.(x, z)) continue;
        // (a little way in from the water's edge too)
        const ix = a.x + Math.sin(ang) * (r + 1.5);
        const iz = a.z + Math.cos(ang) * (r + 1.5);
        if (!nav.isWalkable(ix, iz) || ctx.isOverWater?.(ix, iz)) continue;
        const d = Math.hypot(x - a.x, z - a.z);
        if (d < bd) { bd = d; best = { x: ix, z: iz, ox: Math.sin(ang), oz: Math.cos(ang) }; }
      }
    }
    if (!best) return null;
    face = a;
    // (side by side along the shore, facing the ship)
    const tx = best.oz;
    const tz = -best.ox;
    // (the first MERC_COUNT spots along it with footing, out from the middle — in a row along the shore)
    const dry = (x, z) => nav.isWalkable(x, z) && !ctx.isOverWater?.(x, z);
    const found = [];
    for (let j = 0; j < MERC_COUNT * 4 && found.length < MERC_COUNT; j++) {
      const k = (j % 2 ? 1 : -1) * Math.ceil(j / 2) * POST_GAP;
      const x = best.x + tx * k;
      const z = best.z + tz * k;
      if (dry(x, z)) found.push({ k, x, z });
    }
    while (found.length < MERC_COUNT) found.push({ k: 0, x: best.x, z: best.z });
    const out = found.sort((p, q) => p.k - q.k).map(({ x, z }) => ({ x, z, room: null }));
    return out;
  };
  const mercPosts = () => {
    // (worked out once there's a ship and a layout — till then, asked again)
    if (!posts && T.layout) posts = buildPosts();
    return posts ?? null;
  };
  // A post for a new mercenary (makeNpc): the first nobody's standing at
  const mercHome = () => {
    const ps = mercPosts();
    if (!ps?.length) return null;
    const taken = new Set(T.npcs.filter((n) => n.alive && n.def?.mercenary).map((n) => n.home));
    return ps.find((p) => !taken.has(p)) ?? ps[0];
  };

  // ── Who's hired, for which night ──
  T.mercHire = null; // { night, ids: [id…] }
  const tonight = () => (T.hour() < MERC_NIGHT_ENDS ? T.clock.day - 1 : T.clock.day);
  const isHired = (n) => !!n && T.mercHire?.night === tonight() && T.mercHire.ids.includes(n.id);
  const hiredMercs = () => (T.mercHire?.night === tonight()
    ? T.mercHire.ids.map((id) => T.npcById?.(id)).filter((n) => n?.alive && n.def?.mercenary && n.jailedUntil <= T.simT)
    : []);
  // (tonight's fight's already been — won, lost, held or missed — or the raid's come: too late)
  const nightOver = () => {
    const D = T.defense;
    if (D && D.night === tonight() && ['won', 'lost', 'missed'].includes(D.phase)) return true;
    return T.raidNight === tonight();
  };
  // (the away raid's — townStandIn.js: hired for a night whose fight hadn't come yet when the
  // player left; the town's clock stood still while they were gone)
  const awayMercs = () => (nightOver() ? [] : hiredMercs());
  const canHire = (n) => !!n?.alive && n.def?.mercenary && T.isHost() && !isHired(n) && !n.fighter && !n.ally;

  const hire = (n) => {
    if (!canHire(n)) return;
    T.talking = { npc: n };
    const say = (text, label = 'Bye') => T.jobTalk.open({ who: firstName(n.name), sub: n.def.label, text, choices: [{ label, primary: true }] });
    if (nightOver()) { say(pickOf(OVER_LINES)); return; }
    if (ctx.getCoins() < MERC_PRICE) { say(pickOf(BROKE_LINES)); return; }
    ctx.addCoins(-MERC_PRICE);
    ctx.playSfx?.('coin');
    T.npcMoney?.(n, MERC_PRICE);
    if (T.mercHire?.night !== tonight()) T.mercHire = { night: tonight(), ids: [] };
    T.mercHire.ids.push(n.id);
    n.hired = true;
    T.feedLine(`You hired ${firstName(n.name)} the pirate — they'll fight for the town tonight.`);
    // (the sheriff's wave already on: there beside the player at once — townDefense.js)
    if (T.defenseFighting?.()) T.defenseJoin?.(n);
    say(fillLine(pickOf(HIRE_LINES), { name: ctx.getPlayerName?.() ?? '' }), 'Deal');
    T.actsAt = 0;
    T.save?.();
  };

  // ── Their frame: at their post, looking out at the ship (townFolk.js decide) ──
  const decideMercenary = (n) => {
    n.hired = isHired(n);
    const p = n.home ?? mercHome();
    if (!p) { T.setTask(n, { type: 'wander', to: T.randomNear(n.x, n.z, 3), dur: rand(6, 12) }); return; }
    const to = Math.hypot(n.x - p.x, n.z - p.z) > 0.4 ? { x: p.x, z: p.z } : null;
    T.setTask(n, { type: 'post', to, dur: rand(25, 50), face: face ?? shipAnchor() });
  };

  // ── There are always MERC_COUNT of them (the authority's; on loading the town) ──
  const ensureMercs = () => {
    if (!T.isHost() || !mercPosts()?.length) return;
    let have = T.npcs.filter((n) => n.alive && n.def?.mercenary).length + T.arrivals.filter((a) => a.role === 'mercenary').length;
    while (have++ < MERC_COUNT) {
      const others = T.npcs.filter((n) => n.alive && n.def?.mercenary).map((n) => n.url);
      T.npcs.push(T.makeNpc({ id: T.nextId++, name: randomName('mercenary', T.usedNames()), role: 'mercenary', url: characterForRole('mercenary', others) }));
    }
  };

  // ── The act beside them: 🤝 Hire (30 🪙) ──
  const mercActs = (n) => {
    if (!canHire(n) || T.distToPlayer(n) > TALK_RANGE) return [];
    return [{ key: `hire:${n.id}`, label: `🤝 Hire ${firstName(n.name)} (${MERC_PRICE} 🪙)`, onClick: () => hire(n) }];
  };
  // …and in their talk box
  const mercChoices = (n) => (canHire(n) ? [{ label: `Hire (${MERC_PRICE} 🪙)`, onClick: () => hire(n) }] : []);

  const mercSnapshot = () => (T.mercHire?.night === tonight() ? { mercHire: T.mercHire } : {});
  const restoreMercs = (state) => {
    const h = state?.mercHire;
    T.mercHire = h && Number.isFinite(h.night) && Array.isArray(h.ids) ? { night: h.night, ids: h.ids.slice(0, MERC_COUNT) } : null;
  };
  // (a new map / layout: their posts worked out again)
  const resetMercPosts = () => { posts = null; face = null; };

  Object.assign(T, {
    mercPosts, mercHome, decideMercenary, ensureMercs, mercActs, mercChoices, isHiredMerc: isHired, hiredMercs, awayMercs,
    mercSnapshot, restoreMercs, resetMercPosts,
    mercDebug: () => ({ posts: mercPosts(), anchor: shipAnchor(), hire: T.mercHire, tonight: tonight(), over: nightOver() }),
  });
}
