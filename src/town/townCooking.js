// Town: cooking at the campfire — a pot hangs over the town's fire (buildProps puts it there),
// and the player cooks what they caught or picked into food that heals more and sells for more
// (the cooked GOODS in townEconomy.js): fish → grilled fish, veg → stew, a drumstick → roast
// chicken, an egg → a fried egg, and every other catch (a crab, a squid…) → its own dish. By the fire one Cook button opens the list of what can go on
// the fire — the raw goods, a grid like the town book's bag: tap one and it's cooking (or the
// acts: Cook <it> / › Next / Close, so E / the phone's interact work it too); done, a popup
// (T.popup — townPopup.js) shows the dish and the health it gives. Cooking takes a few seconds standing by the
// fire (walking off stops it), like fishing. The restaurant has a fire and pot of its own in its
// corner (townLayout.js — places.restaurant.fire), cooked on the same way.

import * as THREE from 'three';
import { ELIXIR_S, FISH_KINDS, GOODS, cookedIdOf, shownWhenHeld } from './townEconomy.js';
import { fishGoodIconEl, fishIconsVersion } from './fishGoods.js';
import { dist2, el } from './townConfig.js';

// from: goods it takes; secs: how long it cooks
export const RECIPES = [
  { id: 'grilledFish', from: { fish: 1 }, secs: 3 },
  { id: 'stew', from: { crops: 2 }, secs: 4 },
  { id: 'roastChicken', from: { chicken: 1 }, secs: 4 },
  { id: 'friedEgg', from: { egg: 1 }, secs: 2 },
  { id: 'goldenElixir', from: { goldenFish: 1 }, secs: 6 },
  // (every other catch — its own dish: the clownfish → grilled clownfish… townEconomy.js FISH_KINDS)
  ...FISH_KINDS.map((k) => ({ id: cookedIdOf(k.id), from: { [k.id]: 1 }, secs: 3 })),
];
const COOK_DIST = 2.6;            // m from the fire for the Cook button
const COOK_CANCEL_DIST = 0.8;     // m walked off: cooking stops
const STEAM_PUFFS = 5;

const _steamTexture = (() => {
  let tex = null;
  return () => {
    if (tex) return tex;
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,0.9)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    tex = new THREE.CanvasTexture(c);
    return tex;
  };
})();

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownCooking(T, ctx) {
  // The pot over the fire: a tripod of sticks, a chain and an iron pot (and its steam)
  const makeCookPot = () => {
    const group = new THREE.Group();
    const wood = new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 1, metalness: 0 });
    const iron = new THREE.MeshStandardMaterial({ color: 0x26262b, roughness: 0.7, metalness: 0.2 });
    const apex = 1.2;
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const foot = new THREE.Vector3(Math.sin(a) * 0.62, 0, Math.cos(a) * 0.62);
      const top = new THREE.Vector3(0, apex, 0);
      const len = foot.distanceTo(top);
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, len + 0.12, 5), wood);
      stick.position.copy(foot).lerp(top, 0.5);
      stick.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().sub(foot).normalize());
      stick.castShadow = true;
      group.add(stick);
    }
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.42, 4), iron);
    chain.position.y = apex - 0.21;
    group.add(chain);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.16, 0.24, 12), iron);
    pot.position.y = apex - 0.54;
    pot.castShadow = true;
    group.add(pot);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.018, 5, 14), iron);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = pot.position.y + 0.12;
    group.add(rim);
    const steam = [];
    for (let i = 0; i < STEAM_PUFFS; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: _steamTexture(), transparent: true, depthWrite: false, opacity: 0 }));
      s.position.y = rim.position.y;
      s.userData.phase = i / STEAM_PUFFS;
      group.add(s);
      steam.push(s);
    }
    group.userData.steam = steam;
    group.userData.steamBase = rim.position.y;
    return group;
  };

  // The fires to cook on (the campfire, the restaurant's) with their pots
  const fires = () => {
    const P = T.layout?.places;
    const props = T.layout?.props;
    if (!P) return [];
    const out = [{ at: P.fire, pot: props?.cookPot }];
    if (P.restaurant && !T.isRuined?.('restaurant')) out.push({ at: P.restaurant.fire, pot: props?.restaurantPot });
    return out;
  };
  const nearFire = () => {
    const p = T.playerPos();
    return fires().some((f) => f.at && dist2(p.x, p.z, f.at.x, f.at.z) < COOK_DIST);
  };
  const canMake = (r) => Object.entries(r.from).every(([g, n]) => T.goods[g] >= n);

  // ── The Cook list: what can go on the fire — the raw goods (fish, veg, chicken, egg), the
  // bag's grid look; tap one and it's cooking ──
  const ingredientOf = (r) => Object.keys(r.from)[0];
  const panel = el('div', 'town-market town-cook ui-panel hidden');
  panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  T.hud.append(panel);
  const head = el('div', 'town-market-head');
  const closeBtn = el('button', 'ui-btn-secondary town-market-btn town-market-close', '✕');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.addEventListener('click', () => closeCookPanel());
  head.append(el('div', 'town-market-title', 'Cook'), closeBtn);
  const sub = el('div', 'town-market-purse', 'Tap something to put it on the fire.');
  const grid = el('div', 'town-book-bag town-cook-grid');
  panel.append(head, sub, grid);
  let open = false;
  let picked = null;   // the recipe picked (by its ingredient) — for the acts: E / the phone's interact
  let sig = '';
  const cookPanelOpen = () => open;
  const closeCookPanel = () => {
    open = false;
    panel.classList.add('hidden');
    T.actsAt = 0;
  };
  const openCookPanel = () => {
    open = true;
    picked = (RECIPES.find(canMake) ?? RECIPES[0]).id;
    sig = '';
    panel.classList.remove('hidden');
    renderCookPanel();
    T.actsAt = 0;
  };
  const cook = (r) => {
    if (!r || !canMake(r)) return;
    closeCookPanel();
    startCooking(r);
  };
  const pickedRecipe = () => RECIPES.find((r) => r.id === picked) ?? null;
  const stepPick = (k) => {
    const list = RECIPES.filter(canMake);
    if (!list.length) return;
    const i = list.findIndex((r) => r.id === picked);
    picked = list[(i + k + list.length) % list.length].id;
    sig = '';
    renderCookPanel();
    T.actsAt = 0;
  };
  const renderCookPanel = () => {
    if (!open) return;
    const s = JSON.stringify([RECIPES.map((r) => T.goods[ingredientOf(r)] || 0), picked, fishIconsVersion()]);
    if (s === sig) return;
    sig = s;
    // (the catches but the koi — a crab, a squid, the golden fish… — only once there's one to cook)
    grid.replaceChildren(...RECIPES.filter((r) => canMake(r) || !(GOODS[ingredientOf(r)].model && shownWhenHeld(ingredientOf(r)))).map((r) => {
      const g = ingredientOf(r);
      const G = GOODS[g];
      const n = T.goods[g] || 0;
      const ok = canMake(r);
      const b = el('button', `town-book-good${r.id === picked && ok ? ' is-active' : ''}${ok ? '' : ' is-empty'}`);
      b.type = 'button';
      b.title = r.from[g] > 1 ? `${G.label} (takes ${r.from[g]})` : G.label;
      b.append(fishGoodIconEl(g, el('span', 'town-book-good-icon', G.emoji)), el('span', 'town-book-good-n', String(n)),
        el('span', 'town-book-good-label', G.label));
      b.disabled = !ok;
      if (ok) b.addEventListener('click', () => cook(r));
      return b;
    }));
  };
  // (the acts while the list is open — E / the phone's interact press the first)
  const cookPanelActs = () => {
    const out = [];
    const r = pickedRecipe();
    if (r && canMake(r)) out.push({ key: 'cook:go', label: `Cook ${GOODS[ingredientOf(r)].label.toLowerCase()}`, onClick: () => cook(r) });
    if (RECIPES.filter(canMake).length > 1) out.push({ key: 'cook:next', label: '› Next', onClick: () => stepPick(1) });
    out.push({ key: 'cook:close', label: 'Close', onClick: closeCookPanel });
    return out;
  };

  const startCooking = (r) => {
    if (T.cooking || !canMake(r)) return;
    const p = T.playerPos();
    T.cooking = { recipe: r, left: r.secs, x: p.x, z: p.z };
    ctx.playSfx?.('match');
    T.feedLine(`${GOODS[r.id].label} on the fire…`);
  };
  const stopCooking = () => { T.cooking = null; };
  const updateCooking = (dt) => {
    for (const { at, pot } of fires()) {
      if (!pot) continue;
      // (steam while something's cooking on this one)
      const on = !!T.cooking && dist2(T.cooking.x, T.cooking.z, at.x, at.z) < COOK_DIST + COOK_CANCEL_DIST;
      for (const s of pot.userData.steam) {
        const k = (T.simT * 0.6 + s.userData.phase) % 1;
        s.position.y = pot.userData.steamBase + k * 0.9;
        s.position.x = Math.sin((k + s.userData.phase) * 5) * 0.06;
        s.scale.setScalar(0.18 + k * 0.4);
        const target = on ? 0.5 * (1 - k) : 0;
        s.material.opacity += (target - s.material.opacity) * Math.min(1, dt * 4);
      }
    }
    if (open) {
      // (walked off / something came up: the list goes)
      if (!nearFire() || T.cooking || T.sequence || T.jail || (T.inRoom && T.inRoom !== 'restaurant') || ctx.isPlayerDead()) closeCookPanel();
      else renderCookPanel();
    }
    const c = T.cooking;
    if (!c) return;
    const p = T.playerPos();
    if (dist2(p.x, p.z, c.x, c.z) > COOK_CANCEL_DIST || ctx.isPlayerDead() || T.sequence || T.jail) {
      T.cooking = null;
      return;
    }
    c.left -= dt;
    if (c.left > 0) return;
    T.cooking = null;
    const r = c.recipe;
    if (!canMake(r)) return;
    for (const [g, n] of Object.entries(r.from)) T.goods[g] -= n;
    T.goods[r.id] += 1;
    T.renderGoods();
    const G = GOODS[r.id];
    if (G.elixir) {
      T.feedLine(`${G.label}! Drink it: full health, and you swim and dive fast without tiring for ${Math.round(ELIXIR_S / 60)} minutes.`);
      T.popup?.({ icon: G.emoji, title: G.label, sub: 'Full health · swim & dive fast' });
    } else {
      T.feedLine(`${G.label}! Heals +${G.heal} health — and sells for more than it's made of.`);
      T.popup?.({ icon: G.emoji, title: G.label, sub: `+${G.heal} health` });
    }
    T.questNote('cook', { good: r.id });
  };
  // The fire's button: Cook (the list) when the player carries anything that cooks
  const cookActs = () => {
    if (T.cooking) return [{ key: 'cooking', label: `Cooking… ${Math.ceil(T.cooking.left)}s`, onClick: stopCooking }];
    if (!nearFire() || !RECIPES.some(canMake)) return [];
    return [{ key: 'cook:open', label: 'Cook', onClick: openCookPanel }];
  };

  Object.assign(T, {
    cookActs, cookPanelActs, cookPanelOpen, closeCookPanel, makeCookPot, updateCooking,
  });
}
