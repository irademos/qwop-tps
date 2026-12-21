// Town: the night defense. From DEFENSE_HOURS[0], for three town hours, the sheriff goes looking
// for the player (❗ over him) to ask for help holding the bandits off tonight. Accepted, he leads
// the player (townGuide.js' lead, `at: 'point'`) to a spot on the Endless walk — the Showdown stage
// routes joined up — at the edge of the woods (layout places.woods, ctx.waveSpot `toward`), and
// there the wave begins: the walk heads into the woods, the bandits coming out of them ahead
// (ctx.startWave → bootstrapGameApp.js `_townWave`: the player auto-walks a stretch of the
// walk from there while an Endless wave comes at them — the player's own Town gear, no auto-buy;
// the same every night: DEFENSE_LEVEL, DEFENSE_WAVE_KINDS, DEFENSE_MAX_ATTACKERS). The wave IS the
// camp's gang (townBandits.js — GANG_SIZE of them): as many enemies as there are bandits at the
// camp (their frog / the chief's tree looks; the chief is the wave's champion, last), and each one
// beaten in the wave is one of them dead in town (`waveKill`).
//   won     — no raid tonight (nobody's left to raid), the sheriff's reward
//   lost    — (the player went down) the bandits they didn't beat raid the town — on from where
//             they stood, no break (carryOn)
//   missed  — (the window went by, or "Not tonight") the sheriff
//             and the towers hold the trail without the player (townStandIn.js — worked out at
//             once); the bandits they didn't stop raid the town
//   none    — (no sheriff to ask, or nothing to fight with) at the raid's hour, the sheriff / the
//             towers stand in its way all the same (townBandits.js updateNightRaid → townStandIn.js)
// The raid itself is townBandits.js' (startRaidNight(max) — the gang's survivors, up to that many).
// The sheriff fights beside the player with his bow (townAllies.js); badly hurt he runs home and
// hides like everyone else, and the bandits after him turn back on the player.
// While the wave's on, every townsperson (the law too; not the bandits, nor the wizard up his
// mountain) runs home and hides in their room till it's over (`hideFromWave` — townFolk.js' decide
// sends them back if anything else comes up, townLife.js keeps them in).
// The authority's game only (own town / a shared town's host — its own player); not saved: leaving
// Town mid-fight drops it. In the player's own town the clock holds while they're led / fighting.

import { firstName, fillLine } from './townPeople.js';
import {
  DEAD_BODY_S, GANG_MAX, DEFENSE_HOURS, DEFENSE_LEVEL, DEFENSE_MAX_ATTACKERS, DEFENSE_REASK_S, DEFENSE_START_R, DEFENSE_WAVE_KINDS,
  TALK_RANGE, dist2, inHours, pickOf,
} from './townConfig.js';
import { newLead } from './townGuide.js';

const ASK = [
  '{name}! The bandits are gathering tonight — {n} of them. Help me hold them off before they reach town?',
  'There you are, {name}. Scouts say {n} cutthroats are coming. I could use a blade out there.',
];
const ACCEPTED = ['Good. Follow me — we meet them out on the trail.', 'Knew I could count on you. This way!'];
const DECLINED = ['Then lock your door tonight.', 'Suit yourself. Pray they pass you by.'];
const LEAD_TIPS = ['Stay close. They\'ll come down the trail.', 'Keep your blade ready.'];
const AT_START = ['Here they come! Hold the line!', 'This is it — don\'t let them through!'];
// The sheriff fighting beside the player (townAllies.js): his bow; badly hurt, he runs home to hide
const SHERIFF_ALLY = {
  hp: 10, attack: 'bow',
  lowHp: { at: 3, then: 'flee', line: 'I\'m done for — I\'ll bar the door! Give \'em hell, {name}!' },
  shouts: ['Hold the line, {name}!', 'Behind you!', 'Not in my town!', 'Keep at \'em!', 'That\'s one less!'],
};

// Townsfolk a job's won over (the fisher, rescued from the pirates — T.questDefenders) fight
// beside the player and the sheriff too: a bow, and badly hurt they run home to hide
const DEFENDER_ALLY = {
  hp: 8, attack: 'bow',
  lowHp: { at: 3, then: 'flee', line: 'That\'s me done — I\'ll bar my door! Show \'em, {name}!' },
  shouts: ['For Brindlewick!', 'Like spearing fish!', 'Watch your left, {name}!', 'Ha — got one!', 'You came for me — I\'ll stand with you!'],
};
// The pirates the player's hired for tonight (townMercenaries.js): hardier, into the thick of it
// with swords (townAllies.js 'sword'); badly hurt they fall back to their ship
const MERC_ALLY = {
  hp: 12, attack: 'sword',
  lowHp: { at: 3, then: 'flee', line: 'Arr, I\'m holed below the waterline! Back to the ship!' },
  shouts: ['Yo ho, {name}!', 'Have at ye, ye bilge rats!', 'Worth every coin!', 'Another one for Davy Jones!', 'Arrr!'],
};
const DEFENDER_JOIN_DIST = 30; // m: further off (or indoors) they're there beside the player at once

export function installTownDefense(T, ctx) {
  T.defense = null; // { night, phase: seek | lead | fight | won | lost | missed | none, level, total, left, start, lead, sheriffId }
  // (the night an hour belongs to: the evening's day — as townBandits.js')
  const nightOf = () => (T.hour() >= 12 ? T.clock.day : T.clock.day - 1);
  // (the same every night, however many days the town has seen)
  const levelFor = () => DEFENSE_LEVEL;
  const sheriffOf = () => T.npcs.find((n) => n.alive && n.role === 'sheriff' && !n.fighter && n.jailedUntil <= T.simT
    && !n.questing && !n.following) ?? null;
  const sheriffById = (id) => T.npcs.find((n) => n.id === id && n.alive && !n.fighter) ?? null;
  // The player can be asked / led now
  const playerFree = () => T.law.stars <= 0 && !T.jail && !ctx.isPlayerDead() && !T.sequence;
  const busy = () => !!T.defense && ['lead', 'fight'].includes(T.defense.phase);
  // The gang who'll come tonight — the camp's bandits who're free (not fighting already, jailed,
  // following anyone): the wave, the chief first (the champion)
  const waveGang = () => T.npcs.filter((n) => n.alive && n.def.outlaw && T.mine(n) && !n.fighter && !n.campStandoff
    && n.jailedUntil <= T.simT && !n.following && !n.questing)
    .sort((a, b) => (b.role === 'banditBoss') - (a.role === 'banditBoss'))
    .slice(0, GANG_MAX);
  // One beaten in the wave (the champion: the chief): dead in town too — quietly, out at the camp
  const waveKill = (D, { champion = false } = {}) => {
    let id = null;
    if (champion && D.bossId != null) { id = D.bossId; D.bossId = null; }
    while (id == null && D.queue?.length) id = D.queue.shift();
    const n = id != null ? T.npcById?.(id) : null;
    if (!n?.alive) return;
    if (n.fighter) { ctx.removeFighter?.(n.fighter); n.fighter = null; }
    n.alive = false;
    n.moving = false;
    n.task = null;
    T.clearTalk(n);
    if (n.body) {
      T.clearBubble(n);
      n.body.character.playDeath();
      n.dying = { until: T.simT + DEAD_BODY_S };
    }
    if (T.netMode === 'client') T.net.send(T.net.hostId(), { w: 1, op: 'died', id: n.id, by: T.myId() });
    else T.worldDeath(n, T.myId());
    T.onJobDeath(n, false);
    T.feedLine(`${n.name} is down.`);
  };

  // Missed: the sheriff (if he's about) and the towers hold the trail without the player — the
  // ones they don't stop raid (townStandIn.js)
  const miss = (D, why) => {
    D.phase = 'missed';
    if (why) T.feedLine(why);
    const r = T.standInDefense?.();
    D.left = r ? r.left : D.total;
    T.lastStand = Date.now();
  };

  // ── Each tick (0.5 s, townBandits' updateNightRaid): tonight's defense set up, the window running out ──
  const tickDefense = () => {
    if (!T.isHost()) return;
    const night = nightOf();
    let D = T.defense;
    if (!D || D.night !== night) {
      if (D && ['lead', 'fight'].includes(D.phase)) return; // (a fight going on past midnight: still tonight's)
      if (!inHours(T.hour(), DEFENSE_HOURS)) return;
      const level = levelFor(night);
      D = T.defense = { night, phase: 'seek', level, total: waveGang().length, left: 0, start: null, lead: null, sheriffId: null, askAt: 0 };
      // (no sheriff to ask, nothing to fight with, or no gang left: tonight's raid at its hour —
      // the sheriff / the towers still stand in its way first: townBandits.js updateNightRaid →
      // townStandIn.js)
      if (!sheriffOf() || !ctx.hasWeapon() || !D.total) { D.phase = 'none'; return; }
    }
    if (D.phase !== 'seek') return;
    if (!inHours(T.hour(), DEFENSE_HOURS)) {
      if (T.jobTalk.isOpen() && T.talking?.npc?.id === D.sheriffId) T.jobTalk.close();
      miss(D, 'The sheriff couldn\'t find you in time — the bandits are coming anyway!');
      return;
    }
    // (the sheriff on his way over: his task does the rest)
    const s = D.sheriffId != null ? sheriffById(D.sheriffId) : null;
    if (s?.task?.type === 'defend') return;
    D.total = waveGang().length; // (the gang as it is now — he tells the player how many)
    if (!D.total) { D.phase = 'none'; return; }
    const sheriff = s ?? sheriffOf();
    if (!sheriff) { miss(D, 'The sheriff is gone — nobody stands between the town and the bandits tonight.'); return; }
    if (!playerFree() || T.questEngaged?.() || !T.take(sheriff)) return;
    D.sheriffId = sheriff.id;
    sheriff.inside = false;
    T.clearTalk(sheriff);
    T.setTask(sheriff, { type: 'defend', dur: Infinity });
  };

  // ── The sheriff's frame (townReactions updateSpecialTask → 'defend') ──
  const updateDefenseNpc = (n, t, dt) => {
    const D = T.defense;
    const done = () => { n.task = null; T.decide(n); return true; };
    if (!D || D.sheriffId !== n.id || !n.def.law) return done();
    const p = T.playerPos();
    if (D.phase === 'lead') {
      if (T.inRoom || !playerFree()) { n.moving = false; n.path = null; T.faceToward(n, p.x, p.z, dt); return true; }
      return T.guide.leadFrame(n, D.lead, dt, { tips: LEAD_TIPS });
    }
    if (D.phase !== 'seek') return done();
    // Walking up to the player (indoors / in trouble: waits), then the question
    if (T.inRoom || !playerFree()) { n.moving = false; n.path = null; return true; }
    const d = T.distToPlayer(n);
    if (d > TALK_RANGE - 0.6) { T.chase(n, p.x, p.z, dt, d > 4); return true; }
    n.moving = false;
    n.path = null;
    T.faceToward(n, p.x, p.z, dt);
    if (T.jobTalk.isOpen() || T.simT < D.askAt || !n.body || T.stalls.view?.()) return true;
    D.askAt = T.simT + DEFENSE_REASK_S;
    ask(n, D);
    return true;
  };
  const ask = (n, D) => {
    T.talking = { npc: n };
    T.jobTalk.open({
      who: firstName(n.name), sub: 'Defend the town',
      text: fillLine(pickOf(ASK), { name: ctx.getPlayerName(), n: D.total }),
      choices: [
        { label: 'I\'ll help', primary: true, onClick: () => accept(n, D) },
        { label: 'Not tonight', onClick: () => {
          T.say(n, pickOf(DECLINED));
          miss(D, `You turned the sheriff down — ${D.total} bandits are heading for town.`);
          n.task = null;
          T.decide(n);
        } },
      ],
    });
  };
  const accept = (n, D) => {
    const p = T.playerPos();
    const nav = T.layout.nav;
    // (at the edge of the woods, the walk heading into them: the bandits come out of the woods)
    const woods = T.layout.places.woods ?? null;
    // (the town's archer tower built: the woods' edge nearest it — its archer can reach the fight)
    const near = T.towerSpot?.() ?? n;
    const start = ctx.waveSpot(near.x, near.z, (x, z) => nav.isWalkable(x, z), { toward: woods }) ?? { x: p.x, z: p.z };
    D.start = { x: start.x, z: start.z };
    D.lead = newLead('point', true);
    D.lead.point = D.start;
    D.phase = 'lead';
    T.say(n, pickOf(ACCEPTED), { big: true });
    T.feedLine('Follow the sheriff to meet the bandits.');
    T.actsAt = 0;
  };

  // ── Each frame (townMode update): the player walked along, the start reached ──
  const updateDefense = (dt) => {
    const D = T.defense;
    if (!D || !T.isHost()) return;
    if (D.phase === 'lead') {
      const g = sheriffById(D.sheriffId);
      if (!T.inRoom && playerFree()) T.guide.walkFrame(D.lead, g, dt);
      const p = T.playerPos();
      if (!T.inRoom && playerFree() && dist2(p.x, p.z, D.start.x, D.start.z) < DEFENSE_START_R) startFight(D, g);
    }
  };
  // Off home to hide (true: sent)
  const hideFromWave = (n) => {
    if (!n.alive || n.fighter || n.questing || n.ally || n.def.outlaw || n.def.hermit || n.def.mercenary || !n.home || n.jailedUntil > T.simT) return false;
    if (n.inside && n.task?.type === 'hide') return true;
    const to = n.home.room ? T.rooms.somewhereIn(n.home.room) : n.home;
    T.setTask(n, { type: 'flee', to, dur: 0, run: true, hide: true });
    return true;
  };
  const hideEveryone = () => {
    for (const n of T.npcs) {
      if (!n.alive || n.fighter || n.questing || n.ally || n.def.outlaw || n.def.hermit || n.def.mercenary || !T.mine(n)) continue;
      if (n.inside && (n.task?.type === 'hide' || n.task?.type === 'sleep')) continue;
      if (!T.take(n)) continue;
      if (T.talking?.npc === n && T.jobTalk.isOpen()) T.jobTalk.close();
      T.clearTalk(n);
      T.endBrawl?.(n);
      n.following = false;
      hideFromWave(n);
    }
  };
  const startFight = (D, sheriff) => {
    // The wave: the camp's gang, one enemy each (the chief the champion, last)
    const gang = waveGang();
    const boss = gang.find((n) => n.role === 'banditBoss') ?? null;
    D.ids = gang.map((n) => n.id);
    D.bossId = boss?.id ?? null;
    D.queue = gang.filter((n) => n !== boss).map((n) => n.id);
    D.phase = 'fight';
    if (!gang.length) { endFight(D, { won: true, killed: 0, total: 0 }); return; }
    D.total = ctx.startWave({
      x: D.start.x, z: D.start.z, level: D.level, count: gang.length, champion: !!boss,
      kinds: DEFENSE_WAVE_KINDS, maxAttackers: DEFENSE_MAX_ATTACKERS,
      championName: boss?.name, look: 'bandit', toward: T.layout.places.woods ?? null,
      onKill: (k) => waveKill(D, k),
      onEnd: (res) => endFight(D, res),
    }) || D.total;
    if (sheriff) {
      T.say(sheriff, pickOf(AT_START), { big: true });
      if (sheriff.task?.type === 'defend') sheriff.task = null;
      // (beside the player with his bow; badly hurt: off home to hide — the bandits after him let him go)
      T.allyJoin(sheriff, {
        ...SHERIFF_ALLY,
        onFlee: (n) => {
          T.feedLine(`${firstName(n.name)} is badly hurt — he runs for home.`);
          if (!hideFromWave(n)) T.decide(n);
        },
      });
    }
    // (and whoever else a job's won over — the fisher, bow in hand — and the pirates hired for
    // tonight, swords drawn: there beside the player)
    D.allyIds = [];
    for (const n of [...(T.questDefenders?.() ?? []), ...(T.hiredMercs?.() ?? [])]) joinDefender(D, n);
    hideEveryone();
    T.feedLine('The townsfolk bar their doors.');
    T.actsAt = 0;
  };
  // One more beside the player in tonight's fight (D.allyIds — they leave with the others)
  const joinDefender = (D, n) => {
    if (!n?.alive || n.role === 'sheriff' || n.fighter || T.isAlly?.(n) || !T.mine(n) || !T.take(n)) return false;
    if (T.talking?.npc === n && T.jobTalk.isOpen()) T.jobTalk.close();
    T.clearTalk?.(n);
    n.following = false;
    if (n.inside || T.distToPlayer(n) > DEFENDER_JOIN_DIST) {
      const p = T.playerPos();
      const a = Math.random() * Math.PI * 2;
      n.x = p.x + Math.sin(a) * 2.5;
      n.z = p.z + Math.cos(a) * 2.5;
      n.path = null;
    }
    n.inside = false;
    const merc = !!n.def.mercenary;
    T.allyJoin(n, {
      ...(merc ? MERC_ALLY : DEFENDER_ALLY),
      onFlee: (who) => {
        T.feedLine(merc ? `${firstName(who.name)} is badly hurt — back to the ship.` : `${firstName(who.name)} is badly hurt — off home to hide.`);
        if (!hideFromWave(who)) T.decide(who);
      },
    });
    (D.allyIds ??= []).push(n.id);
    T.say(n, merc ? `Paid an' here, ${ctx.getPlayerName?.() ?? 'matey'}! Let's carve 'em up!` : `I'm with you, ${ctx.getPlayerName?.() ?? 'friend'}!`, { big: true });
    return true;
  };
  // (hired mid-fight — townMercenaries.js: there at once)
  const defenseJoin = (n) => {
    const D = T.defense;
    if (D?.phase === 'fight') joinDefender(D, n);
  };
  // Lost: the wave's bandits still standing go on into town from right where they stood — the
  // gang's survivors put there (the chief where the champion was), the ones the wave hadn't
  // sent out yet just behind them (`ahead` — further along the walk, out of sight), all of them
  // straight into the raid (townBandits.js startRaidNight: no gathering in the woods first)
  const carryOn = (D, { standing = [], ahead = null } = {}) => {
    const nav = T.layout.nav;
    const ok = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.z) && nav.isWalkable(p.x, p.z);
    const spots = standing.filter(ok);
    const champ = spots.find((p) => p.champion) ?? null;
    const rest = spots.filter((p) => p !== champ);
    const back = ok(ahead) ? ahead : (rest[rest.length - 1] ?? champ);
    const ids = [D.bossId, ...(D.queue ?? [])].filter((id) => id != null);
    let i = 0;
    for (const id of ids) {
      const n = T.npcById?.(id);
      if (!n?.alive || n.fighter || !T.mine(n)) continue;
      const own = id === D.bossId ? champ : (rest[i++] ?? null);
      // (no fighter of their own out there: a little apart from each other, behind the others)
      const p = own ?? (back ? T.randomNear(back.x, back.z, 2.5) : null);
      if (!p) continue;
      n.x = p.x;
      n.z = p.z;
      n.path = null;
      n.moving = false;
      n.inside = false;
      n.loot = 0;
      n.fromWave = true;
      n.task = null;
    }
  };
  const endFight = (D, { won, killed = 0, total = D.total, standing, ahead }) => {
    if (D.phase !== 'fight') return;
    D.total = total;
    T.lastStand = Date.now(); // (someone fought tonight's wave — townStandIn.js' away raid waits)
    // (won: every one of them's down — any the kill count missed go too)
    if (won) while (D.bossId != null || D.queue?.length) waveKill(D, { champion: D.bossId != null });
    const ally = sheriffById(D.sheriffId);
    if (won) {
      D.phase = 'won';
      D.left = 0;
      // (no coins for it — fishing's the way to coins; holding them off keeps the town standing)
      if (ally && T.isAlly(ally)) T.say(ally, 'We did it! Nobody\'s raiding this town tonight.', { big: true });
      ctx.showBanner('TOWN DEFENDED', 'The bandits won\'t come tonight', 3200);
      T.feedLine('You held the bandits off — the town stands.');
      const s = sheriffById(D.sheriffId);
      if (s) s.attitude = Math.min(1, (s.attitude ?? 0) + 0.15);
    } else {
      D.phase = 'lost';
      // (the gang's survivors — the ones in the wave still alive)
      D.left = (D.ids ?? []).filter((id) => T.npcById?.(id)?.alive).length || Math.max(0, total - killed);
      T.feedLine(D.left
        ? `${D.left} bandit${D.left > 1 ? 's' : ''} got past you — they're heading into town!`
        : 'You went down, but none of them got past you.');
      // (no break: they carry on into town from where they are, now)
      if (D.left) {
        carryOn(D, { standing, ahead });
        T.startRaidNight?.(D.left);
      }
    }
    // (the fight's over: the sheriff back to his rounds, the others home)
    if (ally) T.allyLeave(ally);
    for (const id of D.allyIds ?? []) { const n = T.npcById?.(id); if (n) T.allyLeave(n); }
    T.save();
  };

  // The player went down (townMode onPlayerDown): a fight going on is lost
  const defenseDown = () => {
    if (T.defense?.phase === 'fight') ctx.stopWave();
  };
  // Leaving Town: the wave taken away, nothing counted
  const resetDefense = () => {
    if (T.defense?.phase === 'fight') ctx.stopWave({ silent: true });
    const s = T.defense?.sheriffId != null ? T.npcById?.(T.defense.sheriffId) : null;
    if (s) T.allyLeave(s, { decide: false });
    for (const id of T.defense?.allyIds ?? []) { const n = T.npcById?.(id); if (n) T.allyLeave(n, { decide: false }); }
    T.defense = null;
  };

  // ── What townBandits.js' raid does tonight: null = as it always did (no defense tonight),
  // 'wait' = not yet, or the number of raiders (0: none) ──
  const defenseRaid = () => {
    const D = T.defense;
    if (!D || D.night !== nightOf() || D.phase === 'none') return null;
    if (['seek', 'lead', 'fight'].includes(D.phase)) return 'wait';
    return D.phase === 'won' ? 0 : D.left;
  };

  // ── HUD: the tracker line, the markers, the Follow act ──
  const defenseEntry = () => {
    const D = T.defense;
    if (!D) return null;
    if (D.phase === 'lead') return { title: 'Defend the town', progress: 'Follow the sheriff', icon: '📍' };
    if (D.phase === 'fight') {
      const s = ctx.waveState?.();
      return { title: 'Defend the town', progress: s ? `${s.killed} / ${s.total} bandits` : 'Hold them off', icon: '⚔️' };
    }
    return null;
  };
  const defenseMarkers = () => {
    const D = T.defense;
    if (!D) return [];
    if (D.phase === 'lead') return [T.guide.marker(D.lead)].filter(Boolean);
    if (D.phase === 'seek') {
      const s = sheriffById(D.sheriffId);
      if (s?.task?.type === 'defend' && !s.inside) return [{ icon: '❗', x: s.x, z: s.z, h: 2.2 }];
    }
    return [];
  };
  const defenseActs = () => {
    const D = T.defense;
    if (D?.phase !== 'lead' || T.inRoom) return [];
    return T.guide.acts(D.lead, sheriffById(D.sheriffId));
  };

  Object.assign(T, {
    tickDefense, updateDefense, hideFromWave, updateDefenseNpc, defenseDown, resetDefense, defenseRaid,
    defenseEntry, defenseMarkers, defenseActs, defenseJoin,
    defenseBusy: busy,
    // (will the sheriff come asking tonight — tickDefense's own test; the raid alarm's countdown, townAlarm.js)
    defenseWillAsk: () => !!sheriffOf() && !!ctx.hasWeapon() && waveGang().length > 0,
    defenseFighting: () => T.defense?.phase === 'fight',
    // (the clock holds while the player's led / fighting — their own town only)
    defenseHoldsClock: () => busy() && !T.mp(),
    defenseDebug: () => ({ D: T.defense, night: nightOf(), level: levelFor(), sheriff: sheriffOf()?.name ?? null }),
    // (the gang who'd come tonight / the sheriff who'd stand — townStandIn.js)
    waveGang, defenseSheriff: sheriffOf,
  });
}
