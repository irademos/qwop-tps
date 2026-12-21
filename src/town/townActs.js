// Town: talking with townsfolk (the talk box) and the interact buttons (bottom centre, E / Enter, the phone's
// Block bar).

import { FOLLOW_LINES, fillLine, firstName, giftLine, talkLine } from './townPeople.js';
import { GOODS, SELLER_GOOD } from './townEconomy.js';
import {
  ACT_DIST, BAIL, BRIBE, FRIEND_ATTITUDE, GIFT_COINS, GIVE_UP_DIST, GRUDGE_ATTITUDE, TALK_RANGE,
  dist2, el, pickOf,
} from './townConfig.js';

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownActs(T, ctx) {
  // ── Talking with the player: the talk box at the bottom (townJobs.js createJobTalk) with what
  // they say and what the player can say back; speech bubbles are for townsfolk among themselves ──
  const whoOf = (n) => firstName(n.name);
  // A line of small talk (something they remember the player did, now and then — townMemory.js)
  const smallTalk = (n) => {
    const taskType = n.task?.type === 'talk' ? n.task.prevType : n.task?.type;
    const line = T.memoryLine(n) ?? talkLine(n, { playerName: ctx.getPlayerName(), taskType, market: marketTalk(n) });
    if (T.simT - n.talkBonusAt > 60) {
      n.talkBonusAt = T.simT;
      n.attitude = Math.min(1, n.attitude + 0.04);
    }
    return line;
  };
  // Show what they said, with the player's answers
  const chat = (n, text) => {
    T.talking = { npc: n };
    const choices = [];
    if (n.fear > 0) {
      choices.push({ label: 'Leave them be', primary: true, act: true });
    } else {
      choices.push({ label: 'Chat', primary: true, act: true, onClick: () => { if (n.alive) chat(n, smallTalk(n)); } });
      if (n.following) {
        choices.push({ label: 'Go home', onClick: () => {
          const said = T.dismiss(n, undefined, { quiet: true });
          if (said) farewell(n, said);
        } });
      } else if (T.canRecruit(n)) {
        choices.push({ label: 'Join me', onClick: () => {
          const said = T.recruit(n, { quiet: true });
          if (said) farewell(n, said, 'Let\'s go');
        } });
      }
      // (a pirate by the ship: Hire for tonight — townMercenaries.js)
      if (n.def.mercenary) choices.push(...T.mercChoices(n));
      // (a seller: Buy / Sell their good — townMarket.js)
      choices.push(...T.tradeChoices(n, (line) => { if (n.alive) chat(n, line); }));
      choices.push({ label: `Give ${GIFT_COINS}`, act: true, onClick: () => gift(n) });
      choices.push({ label: 'Goodbye' });
    }
    T.jobTalk.open({ who: whoOf(n), sub: n.def.label, text, choices });
  };
  // Their last word (joining the player / heading home), one button to close
  const farewell = (n, text, label = 'Bye') => {
    T.talking = { npc: n };
    T.jobTalk.open({ who: whoOf(n), sub: n.def.label, text, choices: [{ label, primary: true }] });
  };
  const talkTo = (n) => {
    if (!n.alive || !n.body) return;
    if (n.fear > 0) { chat(n, talkLine(n)); return; }
    if (n.following) { chat(n, fillLine(pickOf(FOLLOW_LINES.join), { name: ctx.getPlayerName() })); return; }
    const taskType = n.task?.type === 'talk' ? n.task.prevType : n.task?.type;
    // (someone busy with another player — shared town — talks without stopping)
    if (n.task?.type !== 'talk') {
      if (T.take(n)) {
        n.task = { type: 'talk', t: 0, phase: 'do', dur: 7, prevType: taskType };
        n.path = null;
        n.moving = false;
      }
    } else {
      n.task.t = 0;
    }
    T.talking = { npc: n };
    // (the first day / a job going on with them — townQuests.js)
    if (T.questTalk(n)) return;
    const job = T.jobOf(n);
    if (job && n.attitude >= GRUDGE_ATTITUDE) { T.openJobTalk(n, job); return; }
    chat(n, smallTalk(n));
  };
  const gift = (n) => {
    if (!n.alive) return;
    if (ctx.getCoins() < GIFT_COINS) { chat(n, giftLine(n, ctx.getPlayerName(), true)); return; }
    ctx.addCoins(-GIFT_COINS);
    ctx.playSfx('coin');
    T.npcMoney(n, GIFT_COINS);
    n.attitude = Math.min(1, n.attitude + 0.25);
    T.remember(n, 'gift');
    if (n.task?.type === 'talk') n.task.t = 0;
    if (n.attitude >= FRIEND_ATTITUDE && !n.friendNoted) {
      n.friendNoted = true;
      T.feedLine(`${firstName(n.name)} is your friend now — they won't tell the guards on you.`);
    }
    chat(n, giftLine(n, ctx.getPlayerName()));
  };
  const clearTalk = (n) => {
    if (T.talking?.npc === n) T.talking = null;
    if (n.task?.type === 'talk') n.task = null;
  };
  // (the talk box closed: they go back to what they were doing)
  const endTalk = () => {
    const n = T.talking?.npc;
    if (n) clearTalk(n);
  };
  const clearAllTalk = () => {
    T.talking = null;
    for (const n of T.npcs) if (n.task?.type === 'talk') n.task = null;
  };

  // What the market's like, for the townsfolk's talk
  // (n: who's talking — a seller mentions their stall)
  const marketTalk = (n = null) => {
    const scarce = T.scarcest();
    const sells = n && T.sellerGood(n);
    return {
      scarce: scarce ? { ...GOODS[scarce], seller: Object.keys(SELLER_GOOD).find((r) => SELLER_GOOD[r] === scarce) } : null,
      foodOut: !T.foodOnSale() && T.hour() >= 7 && T.hour() < 20,
      merchantGone: !T.npcs.some((m) => m.alive && m.role === 'merchant'),
      sells: sells ? GOODS[sells].label : null,
    };
  };

  // ── Interact (bottom-centre buttons, E / Enter, the phone's Block bar) ──
  const nearestTalkable = () => {
    const p = T.playerPos();
    const hostileNear = T.npcs.some((n) => n.fighter && dist2(n.x, n.z, p.x, p.z) < 8);
    if (hostileNear || ctx.isPlayerDead()) return null;
    let best = null;
    let bd = TALK_RANGE;
    for (const n of T.npcs) {
      if (!n.alive || !n.body || n.fighter || n.netFight || n.inside || n.dying || n.def.outlaw) continue;
      if (['brawl', 'mug', 'arrest'].includes(n.task?.type)) continue;
      const d = dist2(n.x, n.z, p.x, p.z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  };
  const computeActs = () => {
    const out = [];
    if (T.sequence) return out;
    // The campfire's Cook list (townCooking.js): cook what's picked, the next, close
    if (T.cookPanelOpen()) return T.cookPanelActs();
    if (T.storage.isOpen()) {
      out.push({ key: 'closechest', label: T.storageKind?.() === 'cart' ? 'Close the cart' : 'Close chest', onClick: () => T.storage.close() });
      return out;
    }
    if (T.stalls.focused()) {
      // At a counter: buy what's picked, the next thing, back
      const buy = T.stalls.buyLabel();
      if (buy) out.push({ key: 'buy', label: buy, onClick: () => { T.stalls.buySelected(); T.actsAt = 0; } });
      out.push({ key: 'next', label: '› Next', onClick: () => { T.stalls.step(1); T.actsAt = 0; } });
      out.push({ key: 'back', label: 'Back', onClick: () => { T.stalls.unfocus(); T.actsAt = 0; } });
      return out;
    }
    if (T.lockpick.isOpen()) {
      out.push({ key: 'pin', label: 'Now!', onClick: () => T.lockpick.press() });
      out.push({ key: 'unpick', label: 'Stop', onClick: () => T.lockpick.stop() });
      return out;
    }
    if (T.jail) {
      out.push({ key: 'bail', label: `Bail (${BAIL} 🪙)`, onClick: T.payBail });
      out.push({ key: 'bribe', label: `Bribe (${BRIBE} 🪙)`, onClick: T.bribe });
      out.push({ key: 'pick', label: 'Pick the lock', onClick: T.startLockpick });
      out.push({ key: 'sleep', label: 'Sleep it off', onClick: T.sleepItOff });
      return out;
    }
    if (T.jobTalk.isOpen()) return out; // (the talk box has its own answers)
    if (T.law.stars > 0) {
      const p = T.playerPos();
      if (T.npcs.some((n) => n.fighter && n.def.law && dist2(n.x, n.z, p.x, p.z) < GIVE_UP_DIST)) {
        out.push({ key: 'giveup', label: 'Give up', onClick: () => T.busted({ surrendered: true }) });
        return out;
      }
    }
    if (T.fishing) {
      out.push(...T.fishingActs(false)); // (the reel / the rod do the rest; no gyro: ⬆ Pull)
      return out;
    }
    // In the canoe (townCanoe.js): 🛶 Get out by the shore, and (no gyro, the rod out) Cast
    if (T.inCanoe()) return [...T.canoeActs(false), ...T.fishingActs(true)];
    // In the cart (townCart.js): Get out first, then whatever's in reach as usual
    if (T.inCart()) out.push(...T.cartActs(false));
    if (T.cooking) {
      out.push(...T.cookActs());
      return out;
    }
    // Something in hand (townGrab.js — the hose): ✋ Drop it, and the farming buttons
    if (T.held) {
      out.push(...T.grabActs(), ...T.farmActs());
      return out.slice(0, 3);
    }
    const calm = T.calmNow();
    // (swimming by the canoe: 🛶 Get in first — out of it anywhere, back in anywhere)
    const swimming = !!ctx.getControls?.()?.isSwimming || !!ctx.isDiving?.();
    // (under water: Grab fish by one / Let go holding one — townDive.js)
    if (ctx.isDiving?.()) out.push(...(ctx.dive?.acts?.() ?? []));
    if (swimming && calm) out.push(...T.canoeActs(true));
    // The houses (walked into through the door — updateRooms): inside, 🚪 Leave by the doorway;
    // the shops' back counter buttons
    if (T.inRoom) {
      const p = T.playerPos();
      const d = T.rooms.doorInside(T.inRoom);
      // (a walk-in house's: just walked out of)
      if (!T.rooms.isPlaced(T.inRoom) && dist2(p.x, p.z, d.x, d.z) < 1.8) out.push({ key: 'leave', label: 'Leave', onClick: T.leaveRoom });
      out.push(...T.chestActs());
      out.push(...T.bedActs());
      // (the restaurant: the back table's — Start serving, Take <food>… — townRestaurant.js)
      if (calm) out.push(...T.restaurantActs(), ...T.chopActs());
    }
    // A locked door (townHomes.js): buy the player's house, knock, pick the lock
    if (calm) out.push(...T.doorActs());
    const stall = calm ? T.nearestStall() : null;
    if (stall === 'shop' && T.shopOpen()) out.push({ key: 'shop', label: 'Shop', onClick: () => T.focusStall('shop') });
    if (stall === 'wizard' && T.stallOpen('wizard')) out.push({ key: 'wizard', label: 'Broom', onClick: () => T.focusStall('wizard') });
    // The market stalls outside the shop (townMarket.js): Buy from <name>, Sell here / Pack up
    if (calm) out.push(...T.marketActs());
    // A drumstick / an egg on the ground (townChickens.js) — before the farm's buttons: the hens keep round the fields
    if (calm) out.push(...T.chickenActs());
    // Farming (townFarming.js): pick a grown veg, buy a field, plant a seed
    if (calm) out.push(...T.farmActs());
    // The archer tower's spot (townTower.js): Build an archer tower
    if (calm) out.push(...T.towerActs());
    // A wrecked building's rubble (townRebuild.js): Add wood / Unload the cart's
    if (calm) out.push(...T.rebuildActs());
    // A job's townsperson within reach (not only the nearest): its 📦 / 💰 first
    if (!ctx.isPlayerDead() && calm) {
      for (const o of T.npcs) {
        if (o.alive && o.body && !o.fighter && !o.inside && T.distToPlayer(o) < ACT_DIST) out.push(...T.jobActsFor(o));
      }
    }
    const n = nearestTalkable();
    if (n) {
      // (❗ a job to give, ❓ a reward waiting — as the marker over them)
      const j = T.jobOf(n);
      const icon = T.isQuestGiver(n) ? '❗' : j && j.status !== 'active' ? (j.status === 'done' ? '❓' : '❗') : null;
      // (a pirate by the ship: 🤝 Hire them for tonight — townMercenaries.js)
      if (n.def.mercenary && calm) out.push(...T.mercActs(n));
      out.push({ key: `talk:${n.id}`, label: icon ? `${icon} ${firstName(n.name)}` : `Talk to ${firstName(n.name)}`, onClick: () => talkTo(n) });
    }
    // (the first day / a job: walk the player to the goal again — townQuests.js / townGuide.js)
    if (calm) out.push(...T.questActs());
    if (calm) out.push(...T.defenseActs()); // (following the sheriff out — townDefense.js)
    if (calm) {
      out.push(...T.cookActs());
      if (!T.inCart()) {
        out.push(...T.cartActs(true));
        if (!swimming) out.push(...T.canoeActs(true));
        out.push(...T.grabActs());
      }
      // (only a field the player may pick: their own, or the farmer's on the first day)
      if (T.ripeCropNear() && T.mayPick()) out.push({ key: 'pick', label: 'Pick veg', onClick: T.pickCrop });
      // (no gyro to swing the sword: a Chop button by a tree / log)
      if (!ctx.hasGyro() && ctx.heldWeapon?.() === 'foamSword' && T.chopTipNear()) out.push({ key: 'chop', label: 'Chop', onClick: T.chopNear });
      out.push(...T.fishingActs(true));
    }
    return out.slice(0, 3);
  };
  // The first day's goal / a job's step: the button it needs rings like the tutorial's (townQuests.js —
  // goalHighlight, questHighlight)
  const PHONE_FOR_GEAR = { pistol: 'gun', foamSword: 'sword', fishing_rod: 'rod', magic_wand: 'wand', shield: 'shield', dive: 'dive' };
  const hlMatch = (hl, a) => !!hl?.act && (hl.act.endsWith(':') ? a.key.startsWith(hl.act) : a.key === hl.act);
  const refreshActs = () => {
    T.acts = computeActs();
    const hl = T.questHighlight();
    const lit = T.acts.findIndex((a) => hlMatch(hl, a));
    // (the weapon buttons and the phone: its own button, or the interact bar for the first act)
    // (a ringed gear button with no phone button named: the phone's matching one)
    const phone = hl?.phone ?? PHONE_FOR_GEAR[hl?.gear] ?? (lit === 0 ? 'interact' : null);
    ctx.setIntroHighlight?.(hl ? { gear: hl.gear ?? null, phone } : null);
    // (the controller's ▲ ▼ arrow — selectOption: kept on the same act while the list changes round it)
    const selKey = T.actSelKey ?? null;
    let sel = selKey ? T.acts.findIndex((a) => a.key === selKey) : 0;
    if (sel < 0) sel = 0;
    T.actSel = sel;
    T.actSelKey = T.acts[sel]?.key ?? null;
    const key = `${lit}#${sel}#${T.acts.map((a) => `${a.key}|${a.label}`).join(',')}`;
    if (key === T.actsKey) return;
    T.actsKey = key;
    T.actsEl.replaceChildren(...T.acts.map((a, i) => {
      const b = el('button', `${i > 0 ? 'ui-btn-secondary' : 'ui-btn'} town-act${i === lit ? ' tutorial-highlight' : ''}${i === sel && T.acts.length > 1 ? ' is-selected' : ''}`, a.label);
      b.type = 'button';
      b.addEventListener('click', () => { if (T.active) a.onClick(); });
      return b;
    }));
    T.actsEl.classList.toggle('hidden', !T.acts.length);
  };
  // (E / Enter / the phone's interact / the controller's A: the selected option — the first one
  // unless the controller's ▲ ▼ moved the arrow)
  const interact = () => {
    if (T.active && T.jobTalk.pressSelected()) { T.actsAt = 0; return true; }
    if (!T.active || !T.acts.length) return false;
    const a = T.acts[T.actSel ?? 0] ?? T.acts[0];
    T.actSelKey = null;
    a.onClick();
    T.actsAt = 0;
    return true;
  };
  // The controller's ▲ ▼ over the options (a talk's answers, else the interact buttons): moves
  // the arrow (body.pad-select shows it); interact() then picks the one it's on
  const selectOption = (delta) => {
    if (!T.active) return false;
    document.body.classList.add('pad-select');
    if (T.jobTalk.isOpen()) return T.jobTalk.moveSelection(delta);
    const n = T.acts.length;
    if (n < 2) return false;
    T.actSel = (((T.actSel ?? 0) + delta) % n + n) % n;
    T.actSelKey = T.acts[T.actSel].key;
    refreshActs();
    return true;
  };
  // The selected option's label (the phone's interact bar shows it)
  const selectedLabel = () => {
    if (!T.active) return null;
    if (T.jobTalk.isOpen()) return T.jobTalk.selectedLabel();
    return (T.acts[T.actSel ?? 0] ?? T.acts[0])?.label ?? null;
  };
  // The phone controller's list (phone-sword.html): the talk's answers while one's open, else the
  // interact buttons — every one of them, in order (the first is also the phone's interact bar)
  const interactOptions = () => {
    if (!T.active) return [];
    if (T.jobTalk.isOpen()) return T.jobTalk.choiceLabels();
    return T.acts.map((a) => a.label);
  };
  const interactAt = (i) => {
    if (!T.active) return false;
    if (T.jobTalk.isOpen()) { T.jobTalk.pressAt(i); T.actsAt = 0; return true; }
    const a = T.acts[i];
    if (!a) return false;
    T.actSelKey = null;
    a.onClick();
    T.actsAt = 0;
    return true;
  };
  const onKey = (e) => {
    if (!T.active || e.repeat) return;
    if (e.target?.closest?.('input, textarea, select')) return;
    if (document.body.classList.contains('settings-open')) return;
    if (e.key === 'Escape' && T.cookPanelOpen()) { T.closeCookPanel(); e.preventDefault(); return; }
    if (e.key === 'Escape' && T.storage.isOpen()) { T.storage.close(); e.preventDefault(); return; }
    if (e.key === 'Escape' && T.stalls.focused()) { T.stalls.unfocus(); e.preventDefault(); return; }
    if (e.key === 'Escape' && T.jobTalk.isOpen()) { T.jobTalk.close(); e.preventDefault(); return; }
    if (e.key === 'Escape' && T.lockpick.isOpen()) { T.lockpick.stop(); e.preventDefault(); return; }
    if (e.key === 'e' || e.key === 'E' || (e.key === 'Enter' && !e.target?.closest?.('button'))) {
      if (interact()) e.preventDefault();
    }
  };

  Object.assign(T, {
    clearAllTalk, clearTalk, endTalk, interact, interactAt, interactOptions, marketTalk, onKey, refreshActs, selectOption, selectedLabel, talkTo,
  });
}
