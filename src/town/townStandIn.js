// Town: the sheriff and the towers hold the trail without the player. On a night the player
// doesn't fight the wave — turned the sheriff down, wasn't found in the window, had nothing to fight
// with, there's no sheriff (townDefense.js miss), or came in after the window (townBandits.js
// updateNightRaid) — the sheriff (if he's about) and each tower with someone on top (townTower.js
// siegeTargets: the archer tower, the wizard tower) take the gang on by themselves: a quick fight
// worked out at once in rounds (`fight` — STAND_* in townConfig.js). Each round the sheriff may take
// one down and may be wounded — down to STAND_SHERIFF_FLEE_HP he falls back home; each tower may take
// one down (the wizard's bolt sometimes two); with the sheriff out, the towers get
// STAND_TOWER_ROUNDS more as the gang runs past. The bandits beaten are dead in town (out at the
// camp, as the wave's are — the chief last); the rest raid the town (`standInDefense` → its `left`).
//
// Nobody in town (`awayRaid`, on loading the town — spawnTown, the authority's): when no player has
// fought a night's wave and no raid has come for AWAY_RAID_AFTER_MS of real time (T.lastStand —
// saved with the town / a shared town's world; set by townDefense.js endFight / miss and
// townBandits.js startRaidNight), a raid came while everyone was away: the same fight, then the
// ones who got through did their worst at once — buildings torn down (townRebuild.js planWrecks →
// ruinBuilding), houses broken into (the residents' coins, the player's chest — robChest), and the
// news when the player arrives. The authority's game only (own town / a shared town's host).

import { firstName } from './townPeople.js';
import {
  AWAY_RAID_AFTER_MS, BURGLE_MAX, BURGLE_SHARE, DEAD_BODY_S, STAND_SHERIFF_FLEE_HP, STAND_SHERIFF_HP, STAND_SHERIFF_HURT,
  STAND_MERC_FLEE_HP, STAND_MERC_HP, STAND_MERC_HURT, STAND_MERC_KILL,
  STAND_SHERIFF_KILL, STAND_TOWER_KILL, STAND_TOWER_ROUNDS, STAND_WIZARD_SPLASH,
} from './townConfig.js';

const TOWER_NAME = { tower: 'the archer tower', wizardTower: 'the wizard tower' };
const AWAY_REPORT_DELAY_MS = 2500; // after the town's in: the news banner
const MAX_ROUNDS = 500;

export function installTownStandIn(T, ctx) {
  // (the sheriff who'd stand: alive, not in the cell — wherever he is, he goes)
  const sheriffOf = () => T.npcs.find((n) => n.alive && n.role === 'sheriff' && !n.fighter && n.jailedUntil <= T.simT) ?? null;
  const towersUp = () => (T.siegeTargets?.() ?? []).filter((k) => k in STAND_TOWER_KILL);

  // The fight in rounds: how many of `total` each defender takes down, and whether the sheriff fell back
  // (mercs: how many pirates the player hired for tonight — townMercenaries.js; each fights like
  // the sheriff, with STAND_MERC_* odds)
  const fight = (total, sheriff, towers, mercs = 0) => {
    const by = { sheriff: 0, tower: 0, wizardTower: 0, mercs: 0 };
    const mercHp = Array.from({ length: mercs }, () => STAND_MERC_HP);
    let left = total;
    let hp = STAND_SHERIFF_HP;
    let up = sheriff;
    let fled = false;
    let extra = STAND_TOWER_ROUNDS;
    for (let round = 0; left > 0 && round < MAX_ROUNDS; round++) {
      const mercsUp = mercHp.some((h) => h > STAND_MERC_FLEE_HP);
      if (up) {
        if (Math.random() < STAND_SHERIFF_KILL) { left -= 1; by.sheriff += 1; }
        if (left > 0 && Math.random() < STAND_SHERIFF_HURT && --hp <= STAND_SHERIFF_FLEE_HP) { up = false; fled = true; }
      } else if (!mercsUp && (!towers.length || extra-- <= 0)) break;
      for (let i = 0; i < mercHp.length && left > 0; i++) {
        if (mercHp[i] <= STAND_MERC_FLEE_HP) continue;
        if (Math.random() < STAND_MERC_KILL) { left -= 1; by.mercs += 1; }
        if (left > 0 && Math.random() < STAND_MERC_HURT) mercHp[i] -= 1;
      }
      if (left <= 0) break;
      for (const k of towers) {
        if (left <= 0) break;
        if (Math.random() >= STAND_TOWER_KILL[k]) continue;
        left -= 1;
        by[k] += 1;
        if (k === 'wizardTower' && left > 0 && Math.random() < STAND_WIZARD_SPLASH) { left -= 1; by[k] += 1; }
      }
    }
    return { by, killed: total - left, left, fled };
  };

  // One of the gang beaten: dead in town, quietly, out at the camp (as townDefense.js waveKill)
  const fell = (n) => {
    if (n.fighter) { ctx.removeFighter?.(n.fighter); n.fighter = null; }
    n.alive = false;
    n.moving = false;
    n.task = null;
    T.clearTalk?.(n);
    if (n.body) {
      T.clearBubble?.(n);
      n.body.character.playDeath();
      n.dying = { until: T.simT + DEAD_BODY_S };
    }
    T.worldDeath(n, null);
    T.onJobDeath?.(n, false);
  };

  // Who stood: "Sheriff Bo, the hired pirates and the archer tower"
  const whoStood = (sheriff, towers, mercs = 0) => {
    const names = [sheriff ? `Sheriff ${firstName(sheriff.name)}` : null, mercs ? (mercs > 1 ? 'the hired pirates' : 'the hired pirate') : null,
      ...towers.map((k) => TOWER_NAME[k])].filter(Boolean);
    if (!names.length) return null;
    const s = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    return s[0].toUpperCase() + s.slice(1);
  };

  // ── Tonight's gang against the sheriff and the towers, without the player ──
  // → { total, killed, left, fled, text } (null: not the authority's / no gang)
  const standInDefense = ({ away = false } = {}) => {
    if (!T.isHost()) return null;
    const gang = T.waveGang?.() ?? [];
    if (!gang.length) return null;
    const sheriff = sheriffOf();
    const towers = towersUp();
    // (the pirates hired for tonight — away: the ones hired before the player left, for a night
    // whose fight hadn't come yet — townMercenaries.js awayMercs)
    const mercs = ((away ? T.awayMercs?.() : T.hiredMercs?.()) ?? []).length;
    const r = fight(gang.length, !!sheriff, towers, mercs);
    // (the chief last: the cutthroats in front of him go down first)
    const order = gang.slice().sort((a, b) => (a.role === 'banditBoss') - (b.role === 'banditBoss'));
    for (const n of order.slice(0, r.killed)) fell(n);
    const who = whoStood(sheriff, towers, mercs);
    const lines = [];
    if (!who) lines.push(`Nobody stood in the bandits' way${away ? '' : ' tonight'}.`);
    else if (!r.left) lines.push(`${who} held off all ${gang.length} bandits${away ? '' : ' — nobody\'s raiding the town tonight'}!`);
    else lines.push(`${who} took down ${r.killed} of the ${gang.length} bandits${r.fled ? `, until the sheriff was wounded and fell back` : ''}.`);
    if (r.left && !away) lines.push(`${r.left} bandit${r.left > 1 ? 's' : ''} got through — they're heading into town!`);
    if (!away) {
      for (const l of lines) T.feedLine(l);
      if (!r.left) ctx.showBanner?.('TOWN DEFENDED', `${who ?? 'The town'} held the bandits off`, 3200);
      // (wounded: off home to hide for now)
      if (r.fled && sheriff && T.ready) { T.say?.(sheriff, 'They got me — I\'m falling back!', { big: true }); T.hideFromWave?.(sheriff); }
    }
    return { total: gang.length, killed: r.killed, left: r.left, fled: r.fled, text: lines };
  };

  // ── Loading the town: a raid came while nobody was here ──
  const residentsOf = (i) => T.npcs.filter((o) => o.alive && !o.def.outlaw && o.homeIndex === i);
  const awayRaid = () => {
    if (!T.isHost()) return;
    const now = Date.now();
    if (!Number.isFinite(T.lastStand)) { T.lastStand = now; return; }
    if (now - T.lastStand < AWAY_RAID_AFTER_MS) return;
    T.lastStand = now;
    const r = standInDefense({ away: true });
    // (the pirates hired before the player left: that was their night — paid for, fought)
    T.mercHire = null;
    if (!r) return;
    const tally = { wrecked: 0, houses: 0, chest: false };
    if (r.left) {
      const raiders = T.npcs.filter((n) => n.alive && n.def.outlaw);
      // Buildings torn down (as many as a raid that size wrecks)
      for (const key of T.planWrecks?.(r.left) ?? []) {
        T.ruinBuilding?.(key, { now: true });
        if (T.isRuined?.(key)) tally.wrecked += 1;
      }
      // Houses broken into — one a raider: the residents' coins
      const homes = T.layout.places.homes;
      const ok = homes.map((h, i) => i).filter((i) => !T.houses[i] && residentsOf(i).length && !(homes[i].room && T.isRuined?.(homes[i].room)));
      for (let i = ok.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ok[i], ok[j]] = [ok[j], ok[i]]; }
      for (const i of ok.slice(0, r.left)) {
        let coins = 0;
        for (const o of residentsOf(i)) {
          const took = Math.min(BURGLE_MAX, Math.floor(o.money * BURGLE_SHARE));
          if (took <= 0) continue;
          T.npcMoney(o, -took);
          coins += took;
        }
        if (coins && raiders.length) T.npcMoney(raiders[Math.floor(Math.random() * raiders.length)], coins);
        tally.houses += 1;
      }
      // …and the player's own house, if they have one: its chest
      if (Object.values(T.houses ?? {}).some((h) => h?.b && h.k === T.homeKey?.())) {
        T.robChest?.();
        tally.chest = true;
      }
    }
    const done = [
      tally.wrecked ? `tore down ${tally.wrecked} building${tally.wrecked > 1 ? 's' : ''}` : null,
      tally.houses ? `broke into ${tally.houses} house${tally.houses > 1 ? 's' : ''}` : null,
    ].filter(Boolean);
    const lines = ['While nobody was here to defend the town, the bandits raided it.', ...r.text];
    if (done.length) lines.push(`The ${r.left} who got through ${done.join(' and ')}.`);
    for (const l of lines) T.feedLine(l);
    const token = T.enterToken;
    setTimeout(() => {
      if (!T.active || T.enterToken !== token) return;
      if (r.left) ctx.showBanner?.('RAIDED WHILE YOU WERE AWAY', done.length ? `The bandits ${done.join(' and ')}` : `${r.left} bandits got into town`, 4200);
      else ctx.showBanner?.('THE TOWN HELD', 'A raid came while you were away — it was held off', 3600);
    }, AWAY_REPORT_DELAY_MS);
  };

  Object.assign(T, { standInDefense, awayRaid });
}
