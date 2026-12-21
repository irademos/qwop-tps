// Town in Multiplayer: a wave fought together. Whoever's game runs a wave out on the walk (the
// night defense — the room's host —, or a player's own job's `wave` beat) is its **owner**: its
// bandits (EnemyPlayers, `_townWave` in bootstrapGameApp.js) and the sword allies fighting them
// beside it (the hired pirates — townAllies.js' swordsmen) are simulated there, as a battle's
// host simulates its bots (matchMode.js). Everyone else in the shared town sees them and joins in:
//
//   owner → everyone   wv {t, k, l: [{ i, u?, n?, a?, p, r, d, b, s?, h? }]} every SEND_MS — the
//                      wave's total / killed and its fighters: id, character url + name (every
//                      FULL_EVERY sends — a late joiner waits that long), the ally's townsperson id
//                      (`a` — a pirate; their body is put away while their swordsman fights —
//                      town.setNetAllyFighter), position, yaw, dead, blocking, sword pose (local to
//                      the body, as matchMode's `bots`) and hand
//                      wvEnd {won} — it's over (their puppets go)
//   other → owner      wvHit {i, dir, k} — our sword / arrow hit that bandit (the owner applies it:
//                      its kill counts as any other — onKill / the bandit dead in town)
//                      wvBlk {i} — our swing was stopped by its blade (its blade gives a little)
//   owner → other      wvHurt {dmg, dir} — a bandit's swing landed on us · wvBlocked — our blade
//                      stopped it
//
// The bandits go for other players too: a plain swordsman (its questTarget — after the allies,
// townAllies.js allyTargetFor) goes for a player who's nearer it than the owner's own player,
// within ENGAGE_DIST (`targetFor`, re-picked every RETARGET_S); the owner decides whether their
// blade / bubble stops the blow from what their `pl` says (as matchMode's resolveBotHit does for a
// human), and tells them. Bombers / archers / wand casters keep to the owner's player.
// On the other games the wave's fighters are remote models (the avatars other players have —
// ctx.setRemotePose, labelled with their names) with a sword at the pose sent, and the bandits are
// targets for the local sword (`getPvpTargets` — the blade / block shape of a player's: their
// block stops our blow) and arrows (`getShotTargets`).
// Not saved; a shared town only (ctx.net on) — alone, nothing is sent.

import * as THREE from 'three';
import { swingCrossesBlade, PLAYER_BLOCK_MIN_ANGLE_DEG } from '../characters/EnemyPlayer.js';

const SEND_MS = 66;            // ~15 Hz, as a battle's bots
const FULL_EVERY = 15;         // every this many sends: urls / names too (~1 s)
const OWNER_TIMEOUT_MS = 3500; // nothing heard this long: their wave's puppets go
const ENGAGE_DIST = 14;        // m — a bandit goes for another player this near it…
const RETARGET_S = 0.5;        // …re-picked this often
const NEAR_BANNER_DIST = 90;   // m — a wave starting this near us: a banner, not just a feed line
const MAX_FIGHTERS = 24;
const ID_RE = /^[a-z]\d{1,6}$/;

const isVec = (v, n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
const round3 = (v) => Math.round(v * 1000) / 1000;
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _to = new THREE.Vector3();
const _blade = new THREE.Vector3();
const BLADE_OFFSETS = [new THREE.Vector3(0, 0, -0.1), new THREE.Vector3(0, 0, 0.3), new THREE.Vector3(0, 0, 0.65)];

// ctx (bootstrapGameApp.js): net (townNet — send / broadcast / peerIds / id / isOn / wavePlayers() /
// wavePlayer(pid): the other players as their `pl` says), scene, isTownActive(), getWave() →
// { enemies, total, killed, championName } | null, getAllyFighters() → [{ id, name, url, e }], getLocalPlayerModel(),
// isLocalDead(), strikeFoe(foe, dir), setRemotePose(id, pos, yaw, name, url), getRemoteModel(id),
// removeRemoteModel(id), createSwordMesh(url), applyHit(dmg, dir), blockFlash(), showBanner(title,
// sub, ms), feedLine(text), setNetAllyFighter(npcId, on), playerName(pid)
export function createTownCoopWave(ctx) {
  const on = () => !!ctx.net?.isOn() && ctx.isTownActive();

  // ── Owner: sending our wave ──
  let nextFoeId = 1;
  let sendAt = 0;
  let sends = 0;
  let sending = false; // (a wave of ours went out: wvEnd once it's over)
  let lastWon = false;  // (how ours ended — waveEnded)
  const foeId = (e) => (e._wvId ??= `f${nextFoeId++}`);
  const fighterEntry = (id, e, full, extra) => {
    const g = e.group;
    const entry = { i: id, p: [round3(g.position.x), round3(g.position.y), round3(g.position.z)], r: round3(g.rotation.y) };
    if (e.isDead) entry.d = 1;
    if (e.isBlocking?.()) entry.b = 1;
    if (full) Object.assign(entry, extra);
    const sg = e._swordGroup;
    if (sg?.visible && !e.isDead) {
      g.updateMatrixWorld();
      _v.copy(sg.position);
      g.worldToLocal(_v);
      _q.copy(g.quaternion).invert().multiply(sg.quaternion);
      entry.s = { p: _v.toArray().map(round3), q: _q.toArray().map(round3) };
      const h = e._rightHandGroup?.position;
      if (h) entry.h = [round3(h.x), round3(h.y), round3(h.z)];
    }
    return entry;
  };
  const sendWave = (now) => {
    const W = ctx.getWave();
    if (!W) {
      if (sending) { sending = false; ctx.net.broadcast({ op: 'wvEnd', won: lastWon ? 1 : 0 }); }
      return;
    }
    if (now - sendAt < SEND_MS || !ctx.net.peerIds().length) return;
    sendAt = now;
    const full = sends++ % FULL_EVERY === 0;
    sending = true;
    const list = [];
    for (const e of W.enemies) {
      if (!e.group?.parent || list.length >= MAX_FIGHTERS) continue;
      list.push(fighterEntry(foeId(e), e, full, { u: e._characterUrl ?? null, n: e._waveChampion && W.championName ? W.championName : 'Bandit' }));
    }
    for (const A of ctx.getAllyFighters()) {
      if (!A.e?.group?.parent || list.length >= MAX_FIGHTERS) continue;
      list.push(fighterEntry(`a${A.id}`, A.e, full, { u: A.url, n: A.name, a: A.id }));
    }
    ctx.net.broadcast({ op: 'wv', t: W.total, k: W.killed, l: list });
  };
  const foeById = (i) => {
    const W = ctx.getWave();
    return W?.enemies.find((e) => e._wvId === i && !e.isDead && e.group?.parent) ?? null;
  };

  // A bandit of ours going for another player (its questTarget, after the allies): the nearest one
  // nearer it than our own player, within ENGAGE_DIST — { model, hitRadius, onHit } or null
  const targetFor = (foe) => {
    if (!on()) return null;
    const t = performance.now() / 1000;
    if (t >= (foe._wvAt ?? 0)) {
      foe._wvAt = t + RETARGET_S;
      const q = foe.group.position;
      const me = ctx.getLocalPlayerModel()?.position;
      let best = null;
      let bd = Math.min(ENGAGE_DIST * ENGAGE_DIST, me && !ctx.isLocalDead() ? (me.x - q.x) ** 2 + (me.z - q.z) ** 2 : Infinity);
      for (const p of ctx.net.wavePlayers()) {
        const model = ctx.getRemoteModel(p.id);
        if (!model?.visible || p.hp === 0) continue;
        const d = (model.position.x - q.x) ** 2 + (model.position.z - q.z) ** 2;
        if (d < bd) { bd = d; best = p.id; }
      }
      foe._wvPid = best;
    }
    if (!foe._wvPid) return null;
    const pid = foe._wvPid;
    if (!ctx.net.wavePlayer(pid) || !ctx.getRemoteModel(pid)?.visible) { foe._wvPid = null; return null; }
    return foe._wvHit?.pid === pid ? foe._wvHit.target : (foe._wvHit = { pid, target: hitTarget(foe, pid) }).target;
  };
  // (its swing reaching them: their bubble / blade — as they last told us — else the blow's theirs)
  const hitTarget = (foe, pid) => ({
    get model() { return ctx.getRemoteModel(pid); },
    hitRadius: null,
    onHit: (_m, swingDir) => {
      const p = ctx.net.wavePlayer(pid);
      const model = ctx.getRemoteModel(pid);
      if (!p || !model) return null;
      if (p.bubble) return 'blocked';
      _to.subVectors(model.position, foe.group.position).setY(0);
      if (p.blocking && p.blade?.visible) {
        _blade.set(0, 0, 1).applyQuaternion(p.blade.quaternion);
        if (swingCrossesBlade(swingDir, _blade, _to, PLAYER_BLOCK_MIN_ANGLE_DEG)) {
          ctx.net.send(pid, { op: 'wvBlocked' });
          return 'blocked';
        }
      }
      const l = Math.hypot(_to.x, _to.z) || 1;
      ctx.net.send(pid, { op: 'wvHurt', dmg: Math.max(1, Math.min(3, foe.swordDamage ?? 1)), dir: [round3(_to.x / l), round3(_to.z / l)] });
      return 'hit';
    },
  });

  // ── Everyone else: the waves others run ──
  const waves = new Map(); // owner id → { heardAt, total, killed, puppets: Map(id → P), announced }
  const puppetId = (owner, i) => `wv:${owner}:${i}`;
  const newPuppet = (owner, i) => {
    const P = {
      id: puppetId(owner, i), i, owner, url: null, name: 'Bandit', ally: null, dead: false, blocking: false,
      swordTarget: { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), has: false }, hand: new THREE.Vector3(0.12, 0.8, 0.3),
      sword: null, made: false,
    };
    P.combat = {
      id: P.id, model: null,
      position: new THREE.Vector3(), center: new THREE.Vector3(),
      bladePoints: BLADE_OFFSETS.map(() => new THREE.Vector3()), bladeDir: new THREE.Vector3(),
      hasBlade: false, blocking: false,
      onHit: (_dmg, dir) => { if (!P.dead) ctx.net.send(owner, { op: 'wvHit', i, dir: [round3(dir.x), round3(dir.z)], k: 'sword' }); },
      onBlocked: () => ctx.net.send(owner, { op: 'wvBlk', i }),
    };
    P.shot = {
      id: P.id, position: null,
      onHit: (shooterId, dir) => {
        if (shooterId !== ctx.net.id() || P.dead) return; // (someone else's arrow, drawn here)
        ctx.net.send(owner, { op: 'wvHit', i, dir: [round3(dir.x), round3(dir.z)], k: 'gun' });
      },
    };
    return P;
  };
  const dropPuppet = (P) => {
    if (P.sword) { P.sword.parent?.remove(P.sword); P.sword = null; }
    if (P.made) ctx.removeRemoteModel(P.id);
    if (P.ally != null) ctx.setNetAllyFighter(P.ally, false);
  };
  const dropWave = (owner) => {
    const V = waves.get(owner);
    if (!V) return;
    for (const P of V.puppets.values()) dropPuppet(P);
    waves.delete(owner);
  };

  const onWave = (from, data) => {
    if (!Array.isArray(data.l)) return;
    let V = waves.get(from);
    if (!V) {
      V = { heardAt: 0, total: 0, killed: 0, puppets: new Map(), announced: false };
      waves.set(from, V);
    }
    V.heardAt = Date.now();
    V.total = Math.max(0, Math.floor(Number(data.t) || 0));
    V.killed = Math.max(0, Math.floor(Number(data.k) || 0));
    const seen = new Set();
    for (const f of data.l.slice(0, MAX_FIGHTERS)) {
      if (!f || typeof f.i !== 'string' || !ID_RE.test(f.i) || !isVec(f.p, 3)) continue;
      seen.add(f.i);
      let P = V.puppets.get(f.i);
      if (!P) { P = newPuppet(from, f.i); V.puppets.set(f.i, P); }
      if (typeof f.u === 'string' && f.u.length < 200 && /\.glb(\?|$)/.test(f.u)) P.url = f.u;
      if (typeof f.n === 'string') P.name = f.n.slice(0, 24);
      if (Number.isInteger(f.a) && P.ally == null) { P.ally = f.a; ctx.setNetAllyFighter(f.a, true); }
      if (!P.url) continue; // (its model's file comes with the next full list)
      ctx.setRemotePose(P.id, f.p, Number.isFinite(f.r) ? f.r : null, P.name, P.url);
      P.made = true;
      const model = ctx.getRemoteModel(P.id);
      if (f.d && !P.dead) {
        P.dead = true;
        model?.userData?.qwopRig?.glbCharacter?.playDeath?.();
      }
      P.blocking = !!f.b;
      const s = f.s;
      if (s && isVec(s.p, 3) && isVec(s.q, 4)) {
        P.swordTarget.pos.fromArray(s.p);
        P.swordTarget.quat.fromArray(s.q).normalize();
        P.swordTarget.has = true;
      } else P.swordTarget.has = false;
      if (isVec(f.h, 3)) P.hand.fromArray(f.h);
    }
    for (const [i, P] of V.puppets) if (!seen.has(i)) { dropPuppet(P); V.puppets.delete(i); }
    if (!V.announced && V.puppets.size) {
      V.announced = true;
      const who = ctx.playerName(from) ?? 'Someone';
      const at = V.puppets.values().next().value;
      const model = at?.made ? ctx.getRemoteModel(at.id) : null;
      const me = ctx.getLocalPlayerModel()?.position;
      const near = model && me && model.position.distanceTo(me) < NEAR_BANNER_DIST;
      ctx.feedLine(`${who} is fighting off the bandits${V.total ? ` — ${V.total} of them` : ''}. Join in!`);
      if (near) ctx.showBanner('BANDITS!', `Help ${who} hold them off`, 2600);
    }
  };

  const handleMessage = (from, data) => {
    if (!on()) return;
    switch (data.op) {
      case 'wv': onWave(from, data); return;
      case 'wvEnd': {
        const V = waves.get(from);
        if (V?.announced) ctx.feedLine(data.won ? 'The bandits were beaten off.' : 'The bandits got past them.');
        dropWave(from);
        return;
      }
      // (to the owner: our wave's bandit hit / blocked by them)
      case 'wvHit': {
        const foe = typeof data.i === 'string' ? foeById(data.i) : null;
        if (!foe || !isVec(data.dir, 2)) return;
        ctx.strikeFoe(foe, { x: data.dir[0], z: data.dir[1] });
        return;
      }
      case 'wvBlk': {
        const foe = typeof data.i === 'string' ? foeById(data.i) : null;
        foe?.applyBlockImpact?.(null, { flash: false });
        return;
      }
      // (from an owner: one of their bandits' swings at us)
      case 'wvHurt':
        if (ctx.isLocalDead()) return;
        ctx.applyHit(Math.max(1, Math.min(3, Math.round(Number(data.dmg) || 1))), isVec(data.dir, 2) ? data.dir : null);
        return;
      case 'wvBlocked':
        ctx.blockFlash();
        return;
      default:
    }
  };

  // ── Each frame ──
  const update = () => {
    if (!on()) {
      if (waves.size) for (const owner of [...waves.keys()]) dropWave(owner);
      sending = false;
      return;
    }
    const now = Date.now();
    sendWave(now);
    for (const [owner, V] of waves) {
      if (now - V.heardAt > OWNER_TIMEOUT_MS) { dropWave(owner); continue; }
      for (const P of V.puppets.values()) {
        const model = P.made ? ctx.getRemoteModel(P.id) : null;
        if (!model) continue;
        // (their sword where the owner's game has it; arms on the IK while it's out)
        model.userData.remoteArmed = P.swordTarget.has && !P.dead;
        model.userData.remoteHandTarget = P.hand;
        if (!P.sword && P.url) {
          P.sword = ctx.createSwordMesh(P.url);
          if (P.sword) ctx.scene.add(P.sword);
        }
        if (!P.sword) continue;
        P.sword.visible = model.visible && P.swordTarget.has && !P.dead;
        if (P.sword.visible) {
          P.sword.position.copy(P.swordTarget.pos);
          model.updateMatrixWorld();
          model.localToWorld(P.sword.position);
          P.sword.quaternion.copy(model.quaternion).multiply(P.swordTarget.quat);
        }
      }
    }
  };

  // The bandits of others' waves, for the local sword (the shape of _getPvpTargets') / arrows
  const pvpOut = [];
  const getPvpTargets = () => {
    pvpOut.length = 0;
    for (const V of waves.values()) {
      for (const P of V.puppets.values()) {
        if (P.dead || P.ally != null || !P.made) continue;
        const model = ctx.getRemoteModel(P.id);
        if (!model?.visible) continue;
        const c = P.combat;
        c.model = model;
        c.position.copy(model.position);
        c.center.copy(model.position);
        c.center.y += 0.8;
        c.hasBlade = !!P.sword?.visible;
        if (c.hasBlade) {
          BLADE_OFFSETS.forEach((o, k) => c.bladePoints[k].copy(o).applyQuaternion(P.sword.quaternion).add(P.sword.position));
          c.bladeDir.set(0, 0, 1).applyQuaternion(P.sword.quaternion);
        }
        c.blocking = P.blocking;
        pvpOut.push(c);
      }
    }
    return pvpOut;
  };
  const shotOut = [];
  const getShotTargets = () => {
    shotOut.length = 0;
    for (const V of waves.values()) {
      for (const P of V.puppets.values()) {
        if (P.dead || P.ally != null || !P.made) continue;
        const model = ctx.getRemoteModel(P.id);
        if (!model?.visible) continue;
        P.shot.position = model.position;
        shotOut.push(P.shot);
      }
    }
    return shotOut;
  };
  // Others' bandits near us (the sword's camera auto-aim — feet positions)
  const threats = (range) => {
    const me = ctx.getLocalPlayerModel()?.position;
    const out = [];
    if (!me) return out;
    for (const V of waves.values()) {
      for (const P of V.puppets.values()) {
        if (P.dead || P.ally != null || !P.made) continue;
        const model = ctx.getRemoteModel(P.id);
        if (model?.visible && model.position.distanceTo(me) < range) out.push(model.position);
      }
    }
    return out;
  };

  return {
    update,
    handleMessage,
    targetFor,
    // Our wave's over (bootstrapGameApp.js _townWaveEnd): the others are told how
    waveEnded: (won) => { lastWon = !!won; },
    getPvpTargets,
    getShotTargets,
    threats,
    // (dev console)
    debug: () => ({ waves: [...waves.entries()].map(([o, V]) => ({ owner: o, total: V.total, killed: V.killed, fighters: [...V.puppets.values()].map((P) => ({ i: P.i, name: P.name, ally: P.ally, dead: P.dead, made: P.made })) })), sending }),
  };
}
