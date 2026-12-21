// Town: destroyed buildings. A building of the map (the wizard's cabin up the mountain) can be
// torn down — its placed GLB taken out of the world (ctx.setMapObjectGone: hidden, no ground /
// wall / cover any more) and a ruin put in its place (src/environment/ruins.js: a heap of dirt
// and logs, solid in its middle) — and built back up later. A job does it (the `ruin` beat —
// beats/scene.js): the bandits burning the wizard's cabin, the wizard rebuilding it with the
// logs the player brings up.
//
// Changes happen out of the player's sight (UNSEEN_DIST away, or indoors) so nothing pops in
// view; a rebuild can wait for a morning (`when: 'morning'` — the next day from WAKE_HOUR).
// Saved with the town's world (T.ruins — both the town of your own and a shared town's world
// snapshot); a shared town: `ruin` op to everyone (the host passes it on).
//
// What can be ruined (by key): 'wizardCabin', and the town's houses by their room's key — 'shop',
// 'jail', 'restaurant', 'home<i>' (the bandits wreck them on a big raid night; their owner rebuilds them with
// the wood the player brings — townRebuild.js) → the house's map object ({ object, x, z, radius }).
// `now`: at once, in a cloud of smoke (T.smokeAt — townRebuild.js), even in the player's sight.
// Each change in the world calls T.onRuinChange(key, ruined) (townRebuild.js: the jail's cage,
// whoever was inside).
//
// T.ruinBuilding(key, { now }) / T.rebuildBuilding(key, { when, now }) / T.isRuined(key) / T.ruinObstacles()

import { createRuin, disposeRuin, ruinSeed } from '../environment/ruins.js';
import { WAKE_HOUR, dist2 } from './townConfig.js';
import { TRADE_SHOP_KEYS } from './townEconomy.js';

const UNSEEN_DIST = 45;   // m from the building the player is before it changes (unless indoors)
const CHECK_S = 1;

export function installTownRuins(T, ctx) {
  // key → { state: 'ruin' | 'ruined' | 'rebuild', day? } (saved); 'ruin' / 'rebuild' = waiting
  // to happen out of sight
  T.ruins = {};
  const shown = new Map();  // key → { group, target } — a ruin standing in the world now
  let checkAt = 0;

  const HOUSE_KEY = new RegExp(`^(shop|jail|restaurant|home\\d+|${TRADE_SHOP_KEYS.join('|')})$`);
  const isTarget = (key) => key === 'wizardCabin' || HOUSE_KEY.test(key);
  const targetOf = (key) => {
    if (key === 'wizardCabin') {
      const c = T.layout?.places.wizard.cabin;
      return c?.object ? c : null;
    }
    if (!HOUSE_KEY.test(key)) return null;
    const b = T.layout?.places.rooms[key]?.building;
    return b?.object ? { object: b.object, x: b.x, z: b.z, radius: b.radius } : null;
  };

  // The world as T.ruins says: the ruin in, the building out (or back)
  const show = (key, on, refresh = true) => {
    const t = targetOf(key);
    if (!t) return;
    const have = shown.get(key);
    if (on && !have) {
      ctx.setMapObjectGone?.(t.object, true);
      const r = createRuin({ radius: t.radius, groundAt: (x, z) => T.groundAt(x, z, 0), x: t.x, z: t.z, seed: ruinSeed(key) });
      T.layout.props.group.add(r.group);
      shown.set(key, { group: r.group, obstacles: r.obstacles });
      if (refresh) refreshObstacles();
      T.onRuinChange?.(key, true);
    } else if (!on && have) {
      disposeRuin(have.group);
      shown.delete(key);
      ctx.setMapObjectGone?.(t.object, false);
      if (refresh) refreshObstacles();
      T.onRuinChange?.(key, false);
    }
  };
  const standing = (key) => T.ruins[key]?.state === 'ruined' || T.ruins[key]?.state === 'rebuild';
  const apply = () => { for (const key of new Set([...shown.keys(), ...Object.keys(T.ruins)])) show(key, standing(key)); };
  // (a change made at once: a cloud of smoke over it)
  const fx = (key) => { const t = targetOf(key); if (t) T.smokeAt?.(t, { big: true }); };
  const unseen = (key) => {
    if (T.inRoom || T.jail) return true;
    const t = targetOf(key);
    if (!t) return true;
    const p = T.playerPos();
    return dist2(p.x, p.z, t.x, t.z) > UNSEEN_DIST + t.radius;
  };
  const broadcast = (key, now = false) => {
    if (!T.mp?.() || !T.net) return;
    T.net.broadcast({ w: 1, op: 'ruin', k: key, s: T.ruins[key] ?? null, ...(now ? { fx: 1 } : {}) });
  };

  // ── For a job ──
  const ruinBuilding = (key, { now = false } = {}) => {
    if (!isTarget(key) || !targetOf(key)) return;
    const r = T.ruins[key];
    if (r?.state === 'ruined' || (r?.state === 'ruin' && !now)) return;
    // (waiting to be rebuilt: it just stays a ruin)
    T.ruins[key] = r?.state === 'rebuild' || now ? { state: 'ruined' } : { state: 'ruin' };
    checkAt = 0;
    if (now) { fx(key); show(key, true); }
    broadcast(key, now);
  };
  const rebuildBuilding = (key, { when = 'unseen', now = false } = {}) => {
    const r = T.ruins[key];
    if (!r) return;
    if (r.state === 'ruin') { delete T.ruins[key]; broadcast(key); return; } // (never got torn down)
    if (now) {
      delete T.ruins[key];
      fx(key);
      show(key, false);
      broadcast(key, true);
      return;
    }
    T.ruins[key] = { state: 'rebuild', day: when === 'morning' ? T.clock.day + 1 : 0 };
    checkAt = 0;
    broadcast(key);
  };
  const isRuined = (key) => standing(key);

  // ── Each frame (once a second): what's waiting happens, out of sight ──
  const updateRuins = () => {
    if (!T.ready || T.simT < checkAt) return;
    checkAt = T.simT + CHECK_S;
    for (const [key, r] of Object.entries(T.ruins)) {
      if (r.state === 'ruin' && unseen(key)) {
        r.state = 'ruined';
        show(key, true);
      } else if (r.state === 'rebuild' && (!r.day || T.clock.day > r.day || (T.clock.day === r.day && T.hour() >= WAKE_HOUR)) && unseen(key)) {
        delete T.ruins[key];
        show(key, false);
      }
    }
  };

  // ── Saves / a shared town ──
  const clean = (o) => {
    const out = {};
    if (!o || typeof o !== 'object') return out;
    for (const [k, v] of Object.entries(o)) {
      if (!isTarget(k) || !['ruin', 'ruined', 'rebuild'].includes(v?.state)) continue;
      out[k] = v.state === 'rebuild' ? { state: 'rebuild', day: Math.max(0, Math.floor(Number(v.day) || 0)) } : { state: v.state };
    }
    return out;
  };
  const ruinsSnapshot = () => ({ ruins: Object.keys(T.ruins).length ? { ...T.ruins } : undefined });
  // (a save's / a shared town's world: as it was — the ruin there at once, not waiting)
  // (live: a shared town's later full — what's waiting still waits, out of sight)
  const restoreRuins = (state, { live = false } = {}) => {
    T.ruins = clean(state?.ruins);
    if (!live) for (const r of Object.values(T.ruins)) if (r.state === 'ruin') r.state = 'ruined';
    apply();
  };
  const handleRuinNet = (from, d) => {
    if (d.op !== 'ruin') return false;
    if (!T.ready || !isTarget(d.k)) return true;
    const v = clean({ [d.k]: d.s })[d.k];
    if (v) T.ruins[d.k] = v; else delete T.ruins[d.k];
    checkAt = 0;
    // (made at once there: here too, in its cloud of smoke)
    if (d.fx) { fx(d.k); show(d.k, standing(d.k)); }
    if (T.netMode === 'host') for (const pid of T.net.peerIds()) if (pid !== from) T.net.send(pid, d);
    return true;
  };
  // Leaving Town: the map as it was (it's Showdown's too)
  const resetRuins = () => {
    for (const key of [...shown.keys()]) show(key, false, false);
  };
  const ruinObstacles = () => [...shown.values()].flatMap((s) => s.obstacles);
  // The town's solid props (obstacles.js — the player walks round them; a Rapier body for
  // enemies): the market stalls + the wizard's, the ruins' heaps, the parked cart (townCart.js), the plots' planter boxes (townFarming.js) and the archer tower (townTower.js)
  const refreshObstacles = () => {
    if (!T.layout) return;
    ctx.setPropObstacles?.([...T.stalls.obstacleBoxes(), ...ruinObstacles(), ...(T.cartObstacles?.() ?? []), ...(T.planterObstacles?.() ?? []), ...(T.towerObstacles?.() ?? []), ...(T.cageObstacles?.() ?? []), ...(T.jailCageObstacles?.() ?? [])]);
  };

  Object.assign(T, { ruinBuilding, rebuildBuilding, isRuined, updateRuins, ruinsSnapshot, restoreRuins, handleRuinNet, resetRuins, ruinObstacles, refreshObstacles });
}
