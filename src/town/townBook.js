// The town book (📖 under ⚙️ on the Town HUD; M key): two pages —
//   Map:  the town from above (the nav grid's ground / roads / water, the houses, the places) with
//         everyone on it, live — townsfolk (the law blue, bandits orange, anyone fighting the
//         player red), ❗ / ❓ over whoever has a job / a reward, 📍 where a job's work is, the
//         player's arrow and the other players of a shared town. Tap someone for who they are;
//         drag to move the map, pinch / the wheel / + − to zoom, ⌖ back to the player.
//   Bag:  what the player carries (goods, seeds, lock-picks); tap one for what it is and what can be
//         done with it — Eat (food), Plant (seeds, on open ground), Drop one / Drop all.
//   Jobs: the jobs taken (the quest tracker's entries).
//   People: the town's summary and everyone in town sorted by coins (T.roster(), townMode.js).
//   You:  the player's character — the Endless character chooser (ctx.characterChooser(): its
//         characters, locked the same, unlocked by clearing Endless waves), their name, and for a
//         guest Sign Up / Log In (their town comes along — townMode.js stashGuest).
// Someone in a room (under the map — townRooms.js) is drawn at their house's door, faded.
// Nothing here pauses the town. DOM + canvas only; installed onto T like the other town modules.
import { NAV_BOUNDS, el } from './townConfig.js';
import { TRADE_SHOPS } from './townEconomy.js';
import { fishGoodIconEl, fishIconsVersion } from './fishGoods.js';

const PAGES = [
  { id: 'map', label: 'Map' },
  { id: 'bag', label: 'Bag' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'people', label: 'People' },
  { id: 'you', label: 'You' },
];
const FILTERS = [
  { id: 'all', label: 'Everyone', keep: () => true },
  { id: 'folk', label: 'Townsfolk', keep: (p) => p.kind === 'townsfolk' },
  { id: 'players', label: 'Players', keep: (p) => p.kind === 'you' || p.kind === 'player' },
  { id: 'outlaws', label: 'Bandits', keep: (p) => p.kind === 'outlaw' },
];
const REFRESH_MS = 250;        // the map, while open
const LIST_REFRESH_MS = 1000;  // the Bag / Jobs / People pages, while open
const MAP_PAD_M = 6;           // around the ground the map shows
const TAP_RADIUS_PX = 16;
const ZOOM_MIN = 1;            // the whole map fits
const ZOOM_MAX = 8;
const ZOOM_STEP = 1.5;         // the + / − buttons
const DRAG_START_PX = 6;       // moved further than this, a press is a drag, not a tap
// Map colours (a painted map — not the UI tokens)
const C = {
  sea: '#2f5a74', water: '#3f7896', grass: '#6d8a47', rough: '#4f6a36', trail: '#b39a68', road: '#cdb684',
  house: '#8a5a3c', houseEdge: '#3a2416', mine: '#d9a441',
  folk: '#f3ead8', law: '#6fa8ff', outlaw: '#ff8a3d', enemy: '#ff3b3b', you: '#ffd25a', player: '#5fe0e6',
  ink: '#1b1410', label: 'rgba(255, 248, 230, 0.92)',
};

export function installTownBook(T, ctx) {
  // ── DOM ──
  const btn = el('button', 'town-book-btn');
  btn.type = 'button';
  btn.title = 'Town book (M)';
  btn.append(el('span', null, '📖'));
  const overlay = el('div', 'town-book-overlay hidden');
  const book = el('div', 'town-book ui-panel');
  const head = el('div', 'town-book-head');
  const tabs = el('div', 'town-book-tabs');
  const tabBtns = {};
  for (const p of PAGES) {
    const b = el('button', 'ui-chip', p.label);
    b.type = 'button';
    b.addEventListener('click', () => showPage(p.id));
    tabBtns[p.id] = b;
    tabs.append(b);
  }
  const close = el('button', 'ui-btn-ghost town-book-close', '✕');
  close.type = 'button';
  close.title = 'Close';
  close.addEventListener('click', () => toggle(false));
  head.append(el('div', 'town-book-title', 'Town Book'), tabs, close);

  // Map page
  const mapPage = el('div', 'town-book-page');
  const mapWrap = el('div', 'town-book-map');
  const canvas = el('canvas', 'town-book-canvas');
  mapWrap.append(canvas);
  // Zoom in / out, back to the player
  const zoomBtns = el('div', 'town-book-zoom');
  for (const [text, title, fn] of [['+', 'Zoom in', () => zoomBy(ZOOM_STEP)], ['−', 'Zoom out', () => zoomBy(1 / ZOOM_STEP)], ['⌖', 'Centre on you', () => centreOnMe()]]) {
    const b = el('button', 'ui-btn-secondary town-book-zoom-btn', text);
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', fn);
    zoomBtns.append(b);
  }
  mapWrap.append(zoomBtns);
  const info = el('div', 'town-book-info', 'Tap someone on the map. Drag to move it, pinch or scroll to zoom.');
  mapPage.append(mapWrap, info);

  // People page: the town's summary, then everyone in it
  const peoplePage = el('div', 'town-book-page');
  const summary = el('div', 'settings-stats-grid');
  const summaryFields = {};
  for (const [key, label] of [['people', 'People'], ['players', 'Players'], ['coins', 'Coins in town'], ['day', 'Day']]) {
    const stat = el('div', 'settings-stat');
    const value = el('span', 'settings-stat-value', '—');
    stat.append(el('span', 'settings-stat-label', label), value);
    summary.append(stat);
    summaryFields[key] = value;
  }
  const filters = el('div', 'town-roster-filters');
  const filterBtns = {};
  let filter = 'all';
  for (const f of FILTERS) {
    const chip = el('button', 'ui-chip', f.label);
    chip.type = 'button';
    chip.addEventListener('click', () => { filter = f.id; renderPeople(); });
    filterBtns[f.id] = chip;
    filters.append(chip);
  }
  const list = el('ol', 'town-roster');
  peoplePage.append(summary, filters, list);

  // Bag page: a grid of what's carried, and the picked thing's card with its actions
  const bagPage = el('div', 'town-book-page');
  const bagTitle = el('h3', 'settings-section-title', 'Your Bag');
  const bag = el('div', 'town-book-bag');
  const itemCard = el('div', 'town-book-item ui-panel hidden');
  bagPage.append(bagTitle, bag, itemCard);
  let pickedItem = null; // id of the thing picked in the bag
  let bagSig = '';        // what the Bag page last showed

  // Jobs page
  const jobsPage = el('div', 'town-book-page');
  const jobs = el('div', 'town-book-jobs');
  jobsPage.append(jobs);

  // You page: the character chooser (drawn by the game's renderer — characterChooser.js), the
  // name, and signing in for a guest
  const youPage = el('div', 'town-book-page');
  const chooserWrap = el('div', 'endless-chooser town-book-chooser');
  const stage = el('div', 'endless-stage');
  const prev = el('button', 'endless-nav endless-prev', '‹');
  const next = el('button', 'endless-nav endless-next', '›');
  prev.type = next.type = 'button';
  prev.setAttribute('aria-label', 'Previous character');
  next.setAttribute('aria-label', 'Next character');
  const charInfo = el('div', 'endless-char');
  const charName = el('div', 'endless-char-name');
  const charLock = el('div', 'endless-char-lock');
  const dots = el('div', 'endless-dots');
  charInfo.append(charName, charLock, dots);
  chooserWrap.append(stage, prev, next, charInfo);
  const playAs = el('button', 'ui-btn town-book-play-as');
  playAs.type = 'button';
  const nameField = el('div', 'settings-field');
  const nameLabel = el('label', 'settings-label', 'Name');
  nameLabel.htmlFor = 'town-book-name';
  const nameRow = el('div', 'settings-name-row');
  const nameInput = el('input', 'settings-input');
  nameInput.id = 'town-book-name';
  nameInput.type = 'text';
  nameInput.autocomplete = 'nickname';
  nameInput.maxLength = 24;
  const nameSave = el('button', 'ui-btn-secondary', 'Save');
  nameSave.type = 'button';
  const nameStatus = el('div', 'settings-name-status hidden');
  nameRow.append(nameInput, nameSave);
  nameField.append(nameLabel, nameRow, nameStatus);
  const account = el('div', 'town-book-account hidden');
  const accountText = el('div', 'settings-muted', 'Playing as a guest: your town isn\'t saved when you leave. Sign up to keep it.');
  const accountBtns = el('div', 'town-book-account-btns');
  for (const [text, cls, mode] of [['Sign Up', 'ui-btn', 'signup'], ['Log In', 'ui-btn-secondary', 'login']]) {
    const b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', () => ctx.signIn?.(mode));
    accountBtns.append(b);
  }
  account.append(accountText, accountBtns);
  youPage.append(el('h3', 'settings-section-title', 'Character'), chooserWrap, playAs, nameField, account);

  const pageEls = { map: mapPage, bag: bagPage, jobs: jobsPage, people: peoplePage, you: youPage };
  book.append(head, mapPage, bagPage, jobsPage, peoplePage, youPage);
  overlay.append(book);
  T.hud.append(btn, overlay);
  // (a tap on the dark around the book closes it)
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) toggle(false); });
  btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });

  let page = 'map';
  let timer = null;
  const isOpen = () => !overlay.classList.contains('hidden');
  const showPage = (id) => {
    page = id;
    for (const p of PAGES) tabBtns[p.id].classList.toggle('is-active', p.id === id);
    for (const [pid, pe] of Object.entries(pageEls)) pe.classList.toggle('hidden', pid !== id);
    if (id === 'you') openYou();
    restart();
  };
  const RENDER = { bag: () => renderBag(), jobs: () => renderJobs(), people: () => renderPeople(), you: () => renderYou() };
  const tick = () => { if (page === 'map') drawMap(); else RENDER[page]?.(); };
  const restart = () => {
    clearInterval(timer);
    timer = null;
    if (!isOpen()) return;
    tick();
    timer = setInterval(tick, page === 'map' ? REFRESH_MS : LIST_REFRESH_MS);
  };
  const toggle = (open = !isOpen()) => {
    if (open && !T.active) return;
    overlay.classList.toggle('hidden', !open);
    btn.classList.toggle('is-active', open);
    document.body.classList.toggle('town-book-open', open);
    if (open) { T.toggleLog?.(false); showPage(page); ctx.playSfx?.('book'); } else restart();
  };
  window.addEventListener('keydown', (e) => {
    if (!T.active || e.target?.closest?.('input, textarea, select')) return;
    if (e.key === 'Escape' && isOpen()) { toggle(false); e.preventDefault(); e.stopImmediatePropagation(); return; }
    if ((e.key === 'm' || e.key === 'M') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) toggle();
  }, true);
  window.addEventListener('resize', () => { if (isOpen() && page === 'map') drawMap(); });

  // ── The map ──
  // The ground under it, drawn once per layout: a pixel per nav cell, cropped to where there's ground
  let base = null; // { layout, img, minX, minZ, w, h }
  const buildBase = () => {
    const nav = T.layout.nav;
    const { cols, rows, cell } = nav;
    const img = document.createElement('canvas');
    img.width = cols;
    img.height = rows;
    const g = img.getContext('2d');
    const data = g.createImageData(cols, rows);
    const rgb = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));
    const col = { sea: rgb(C.sea), water: rgb(C.water), grass: rgb(C.grass), rough: rgb(C.rough), trail: rgb(C.trail), road: rgb(C.road) };
    let c0 = cols, c1 = -1, r0 = rows, r1 = -1;
    for (let i = 0; i < cols * rows; i++) {
      const hasGround = nav.heightAt(i) > -1e5; // (-1e6: nothing there — townNav.js)
      const ground = hasGround && !nav.isWater(i);
      let c;
      if (nav.isWater(i)) c = col.water;
      else if (!hasGround) c = col.sea;
      else if (!nav.walkableIndex(i)) c = col.rough;
      else c = [col.grass, col.trail, col.road][nav.kindAt(i)] ?? col.grass;
      data.data.set([...c, 255], i * 4);
      if (ground) {
        const cc = i % cols, rr = Math.floor(i / cols);
        c0 = Math.min(c0, cc); c1 = Math.max(c1, cc); r0 = Math.min(r0, rr); r1 = Math.max(r1, rr);
      }
    }
    g.putImageData(data, 0, 0);
    const b = nav.bounds ?? NAV_BOUNDS;
    const pad = MAP_PAD_M;
    const minX = c1 >= 0 ? Math.max(b.minX, b.minX + c0 * cell - pad) : b.minX;
    const maxX = c1 >= 0 ? Math.min(b.maxX, b.minX + (c1 + 1) * cell + pad) : b.maxX;
    const minZ = r1 >= 0 ? Math.max(b.minZ, b.minZ + r0 * cell - pad) : b.minZ;
    const maxZ = r1 >= 0 ? Math.min(b.maxZ, b.minZ + (r1 + 1) * cell + pad) : b.maxZ;
    base = { layout: T.layout, img, bounds: b, minX, minZ, w: maxX - minX, h: maxZ - minZ };
  };

  // Where something is on the map: a room's people at its house's door (faded)
  const mapSpot = (x, z) => {
    const room = T.rooms?.roomAt?.(x, z);
    if (!room) return { x, z, inside: false };
    const door = T.layout.places.rooms[room]?.door;
    return door ? { x: door.x, z: door.z, inside: true } : null;
  };
  const icons = () => window.pixelIcons;
  const drawIcon = (g, text, x, y, size) => {
    g.font = `700 ${size}px Inter, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (icons()?.drawText) icons().drawText(g, text, x, y, size, () => { if (isOpen()) drawMap(); });
    else g.fillText(text, x, y);
  };
  const drawLabel = (g, text, x, y, size = 11) => {
    g.font = `700 ${size}px Inter, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // (kept inside the map)
    const half = g.measureText(text).width / 2 + 2;
    x = Math.min(Math.max(x, half), Math.max(half, view.cw - half));
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(20, 14, 8, 0.85)';
    g.strokeText(text, x, y);
    g.fillStyle = C.label;
    g.fillText(text, x, y);
  };

  let hits = [];   // [{ x, y, text }] the dots last drawn (for taps)
  let picked = null; // { id } of whoever was tapped
  // The view: zoom (× the whole-map fit) and the world spot in the middle; cw / ch / scale as last drawn
  const view = { zoom: 1, cx: 0, cz: 0, cw: 0, ch: 0, fit: 1, scale: 1 };
  const clampView = () => {
    view.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, view.zoom));
    view.cx = Math.min(base.minX + base.w, Math.max(base.minX, view.cx));
    view.cz = Math.min(base.minZ + base.h, Math.max(base.minZ, view.cz));
  };
  // Zoom by `k` keeping the world spot under (sx, sy) (canvas px; the middle by default) where it is
  const zoomBy = (k, sx = view.cw / 2, sy = view.ch / 2) => {
    if (!base) return;
    const wx = view.cx + (sx - view.cw / 2) / view.scale;
    const wz = view.cz + (sy - view.ch / 2) / view.scale;
    view.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, view.zoom * k));
    view.scale = view.fit * view.zoom;
    view.cx = wx - (sx - view.cw / 2) / view.scale;
    view.cz = wz - (sy - view.ch / 2) / view.scale;
    clampView();
    drawMap();
  };
  const panBy = (dx, dy) => {
    if (!base) return;
    view.cx -= dx / view.scale;
    view.cz -= dy / view.scale;
    clampView();
    drawMap();
  };
  const centreOnMe = () => {
    if (!base) return;
    const me = T.playerPos();
    const at = mapSpot(me.x, me.z) ?? me;
    view.cx = at.x;
    view.cz = at.z;
    if (view.zoom < 2.5) view.zoom = 2.5;
    clampView();
    drawMap();
  };
  const drawMap = () => {
    if (!T.active || !T.layout) return;
    if (!base || base.layout !== T.layout) {
      buildBase();
      Object.assign(view, { zoom: 1, cx: base.minX + base.w / 2, cz: base.minZ + base.h / 2 });
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = mapWrap.clientWidth || 320;
    const ch = mapWrap.clientHeight || cw;
    view.fit = Math.min(cw / base.w, ch / base.h);
    const scale = view.fit * view.zoom;
    Object.assign(view, { cw, ch, scale });
    if (canvas.width !== cw * dpr || canvas.height !== ch * dpr) {
      canvas.width = cw * dpr;
      canvas.height = ch * dpr;
      canvas.style.width = `${cw}px`;
      canvas.style.height = `${ch}px`;
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Top view: world +X right, +Z down
    const px = (x) => (x - view.cx) * scale + cw / 2;
    const pz = (z) => (z - view.cz) * scale + ch / 2;
    const b = base.bounds;
    // (zoomed in, the ground's cells stay crisp)
    g.imageSmoothingEnabled = view.zoom < 2;
    g.fillStyle = C.sea;
    g.fillRect(0, 0, cw, ch);
    g.drawImage(base.img, 0, 0, base.img.width, base.img.height, px(b.minX), pz(b.minZ), (b.maxX - b.minX) * scale, (b.maxZ - b.minZ) * scale);

    const P = T.layout.places;
    // Houses (the player's own outlined gold)
    const myHouses = [...new Set([T.myHome?.() ?? -1, ...(T.myHomes?.() ?? [])])].filter((i) => i >= 0).map((i) => P.homes[i]).filter(Boolean);
    for (const h of [...T.layout.buildings, ...(T.layout.extraBuildings ?? [])]) {
      const r = Math.max(4, h.radius * 0.72 * scale);
      const own = myHouses.some((m) => Math.hypot(m.x - h.x, m.z - h.z) < h.radius + 4);
      g.fillStyle = C.house;
      g.strokeStyle = own ? C.mine : C.houseEdge;
      g.lineWidth = own ? 2.5 : 1.5;
      g.beginPath();
      g.roundRect(px(h.x) - r, pz(h.z) - r, r * 2, r * 2, 3);
      g.fill();
      g.stroke();
    }
    // Places
    const place = (p, icon, name) => {
      if (!p) return;
      drawIcon(g, icon, px(p.x), pz(p.z), 15);
      if (name) drawLabel(g, name, px(p.x), pz(p.z) + 13, 10);
    };
    for (const f of P.fields ?? []) place(f, '🌾', null);
    (P.plots ?? []).forEach((pl, i) => { if (T.ownsPlot?.(i)) place(pl, '🌱', null); });
    // (the shops by name, as their signs say — townLayout.js buildProps)
    const trades = TRADE_SHOPS.filter((d) => P.shops?.[d.key]);
    place(P.rooms?.shop?.door, trades.length ? '⚒️' : '🛒', trades.length ? 'Weapons' : 'Shop');
    for (const d of trades) place(P.shops[d.key].door, d.emoji, d.label);
    place(P.rooms?.jail?.door, '🔒', 'Jail');
    place(P.rooms?.restaurant?.door, '🍽️', 'Restaurant');
    place(P.fire, '🔥', null);
    place(P.fishSpot, '🎣', null);
    place(P.wizard, '🧙', 'Old Wizard');
    place(P.camp, '⛺', 'Bandit camp');
    for (const m of myHouses) place(m, '🏠', 'Home');

    // People
    hits = [];
    const dot = (x, y, r, fill, { faded = false, ring = null, arrow = null } = {}) => {
      g.globalAlpha = faded ? 0.45 : 1;
      if (arrow != null) {
        // (the player: an arrow the way they face — +Z is down the map)
        const fx = Math.sin(arrow), fz = Math.cos(arrow);
        g.beginPath();
        g.moveTo(x + fx * r * 1.6, y + fz * r * 1.6);
        g.lineTo(x - fx * r + fz * r, y - fz * r - fx * r);
        g.lineTo(x - fx * r * 0.4, y - fz * r * 0.4);
        g.lineTo(x - fx * r - fz * r, y - fz * r + fx * r);
        g.closePath();
      } else {
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
      }
      g.fillStyle = fill;
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = C.ink;
      g.stroke();
      if (ring) {
        g.beginPath();
        g.arc(x, y, r + 3 + Math.sin(performance.now() / 160) * 1.2, 0, Math.PI * 2);
        g.strokeStyle = ring;
        g.lineWidth = 2;
        g.stroke();
      }
      g.globalAlpha = 1;
    };
    for (const n of T.npcs) {
      if (!n.alive || n.dying) continue;
      const fighting = n.fighter && !n.fighter.isDead;
      const at = mapSpot(fighting ? n.fighter.group.position.x : n.x, fighting ? n.fighter.group.position.z : n.z);
      if (!at) continue;
      const kind = fighting ? 'enemy' : n.def.outlaw ? 'outlaw' : n.def.law ? 'law' : 'folk';
      const x = px(at.x), y = pz(at.z);
      const r = n.role === 'kid' ? 3.2 : 4.2;
      dot(x, y, r, C[kind], { faded: at.inside, ring: fighting ? C.enemy : picked?.id === n.id ? '#fff' : null });
      const status = T.npcStatus?.(n) ?? '';
      const bounty = n.def.bounty ? ` · 💰 ${n.def.bounty} bounty` : '';
      hits.push({ x, y, id: n.id, text: `${n.def.emoji ?? ''} ${n.name} · ${n.def.label}${status ? ` · ${status}` : ''}${bounty}` });
    }
    for (const p of T.net?.players?.() ?? []) {
      if (!Number.isFinite(p.x)) continue;
      const at = mapSpot(p.x, p.z);
      if (!at) continue;
      const x = px(at.x), y = pz(at.z);
      dot(x, y, 4.6, C.player, { faded: at.inside, ring: p.stars > 0 ? C.enemy : null });
      drawLabel(g, `${p.name}${p.stars > 0 ? ` ${'★'.repeat(p.stars)}` : ''}`, x, y - 11, 10);
      hits.push({ x, y, id: `p:${p.id}`, text: `🧍 ${p.name} · Player${p.stars > 0 ? ` · ${'★'.repeat(p.stars)} wanted` : ''}` });
    }
    // Jobs: ❗ / ❓ over the giver, 📍 at the work
    for (const m of T.jobMarks?.() ?? []) {
      const at = mapSpot(m.x, m.z);
      if (!at) continue;
      drawIcon(g, m.icon, px(at.x), pz(at.z) - (m.icon === '📍' ? 8 : 12), m.icon === '📍' ? 16 : 14);
    }
    // The player (on top)
    const me = T.playerPos();
    const at = mapSpot(me.x, me.z);
    if (at) {
      const yaw = ctx.getPlayerModel?.()?.rotation?.y ?? 0;
      dot(px(at.x), pz(at.z), 5.5, C.you, { arrow: yaw });
      hits.push({ x: px(at.x), y: pz(at.z), id: 'me', text: `🧍 ${ctx.getPlayerName()} (you)${T.law.stars > 0 ? ` · ${'★'.repeat(T.law.stars)} wanted` : ''}` });
    }
    if (picked) {
      const h = hits.find((e) => e.id === picked.id);
      info.textContent = h ? h.text : 'They\'re gone.';
    }
  };
  // Taps pick someone; one finger / the mouse drags the map, two fingers pinch it; the wheel zooms
  const pointers = new Map(); // pointer id → { x, y } (canvas px)
  let press = null;           // { moved, multi } since the first finger went down
  const canvasXY = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pick = ({ x, y }) => {
    let best = null;
    let bd = TAP_RADIUS_PX;
    for (const h of hits) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d < bd) { bd = d; best = h; }
    }
    picked = best ? { id: best.id } : null;
    info.textContent = best ? best.text : 'Tap someone on the map. Drag to move it, pinch or scroll to zoom.';
    drawMap();
  };
  const pinchOf = () => {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  canvas.addEventListener('pointerdown', (e) => {
    try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* (a pointer that's already gone) */ }
    pointers.set(e.pointerId, canvasXY(e));
    if (pointers.size === 1) press = { moved: 0, multi: false };
    else if (press) press.multi = true;
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const now = canvasXY(e);
    if (pointers.size >= 2) {
      const before = pinchOf();
      pointers.set(e.pointerId, now);
      const after = pinchOf();
      if (before.d > 0) {
        view.cx -= (after.x - before.x) / view.scale;
        view.cz -= (after.y - before.y) / view.scale;
        zoomBy(after.d / before.d, after.x, after.y);
      }
      return;
    }
    pointers.set(e.pointerId, now);
    if (press) press.moved += Math.hypot(now.x - last.x, now.y - last.y);
    if (press && press.moved > DRAG_START_PX) panBy(now.x - last.x, now.y - last.y);
  });
  const release = (e) => {
    const at = pointers.get(e.pointerId);
    if (!at) return;
    pointers.delete(e.pointerId);
    if (!pointers.size) {
      if (press && !press.multi && press.moved <= DRAG_START_PX && e.type === 'pointerup') pick(at);
      press = null;
    }
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const { x, y } = canvasXY(e);
    zoomBy(Math.exp(-e.deltaY * 0.0015), x, y);
  }, { passive: false });

  // ── The Bag page: tap food to eat it (at full health: its card, to drop it); tap anything else for its card (Plant / Drop) ──
  const renderBag = () => {
    const roster = T.roster?.();
    if (!roster?.bag) return;
    const goods = roster.bag.goods ?? [];
    const items = [...goods, ...(roster.bag.extras ?? [])];
    bagTitle.textContent = `Your Bag · 🎒 ${goods.reduce((sum, g) => sum + g.n, 0)}/${roster.bag.max}`;
    if (pickedItem && !items.some((it) => it.id === pickedItem && it.n > 0)) pickedItem = null;
    // (rebuilt only when something changed — a rebuild under a finger would lose the tap)
    const { health, max } = ctx.getHealth?.() ?? {};
    const full = Number.isFinite(health) && health >= max;
    const canPlant = !!T.canPlant?.();
    // (a food's card is only for dropping it at full health: hurt again, it closes — a tap eats)
    if (!full && items.some((it) => it.id === pickedItem && it.food)) pickedItem = null;
    const sig = JSON.stringify([items.map((it) => [it.id, it.n]), pickedItem, full, canPlant, roster.bag.max, fishIconsVersion()]);
    if (sig === bagSig) return;
    bagSig = sig;
    bag.replaceChildren(...items.map((it) => {
      const b = el('button', `town-book-good${it.id === pickedItem ? ' is-active' : ''}${it.n > 0 ? '' : ' is-empty'}`);
      b.type = 'button';
      b.title = it.label;
      b.append(fishGoodIconEl(it.id, el('span', 'town-book-good-icon', it.emoji)), el('span', 'town-book-good-n', String(it.n)),
        el('span', 'town-book-good-label', it.label));
      b.disabled = it.n <= 0;
      if (it.n > 0) b.addEventListener('click', () => {
        // (food: eaten at a tap — no card — unless the player's at full health: then its card, to drop it)
        const hp = ctx.getHealth?.() ?? {};
        const fullNow = Number.isFinite(hp.health) && hp.health >= hp.max;
        if (it.food && !fullNow) { pickedItem = null; T.eat(it.id); renderBag(); return; }
        pickedItem = pickedItem === it.id ? null : it.id;
        renderBag();
      });
      return b;
    }));
    const it = items.find((e) => e.id === pickedItem);
    itemCard.classList.toggle('hidden', !it);
    if (!it) {
      itemCard.replaceChildren();
      if (!bag.querySelector('.town-book-hint')) bag.append(el('div', 'settings-muted town-book-hint', 'Tap food to eat it, anything else for what you can do with it.'));
      return;
    }
    const facts = [];
    if (it.elixir) facts.push('full health, then 5 minutes of fast swimming and diving that never tires — and a golden glow');
    else if (it.food) facts.push(`+${it.heal} health when eaten`);
    if (it.good) facts.push(`worth 🪙 ${it.price}`);
    if (it.plant) facts.push('plant one on open ground in front of you');
    if (it.id === 'lockpick') facts.push('opens one locked door, then breaks');
    const actions = el('div', 'town-book-item-actions');
    const act = (label, fn, { primary = false, disabled = false, title = '' } = {}) => {
      const b = el('button', primary ? 'ui-btn' : 'ui-btn-secondary', label);
      b.type = 'button';
      b.disabled = disabled;
      if (title) b.title = title;
      b.addEventListener('click', () => { fn(); renderBag(); });
      actions.append(b);
    };
    // (food's card only shows at full health — a tap eats it otherwise: the elixir can still be drunk
    // for its swim, anything else only dropped)
    if (it.food && it.elixir) act('Drink', () => T.eat(it.id), { primary: true });
    if (it.plant) {
      act('Plant', () => T.plantSeed?.(), { primary: true, disabled: !canPlant, title: canPlant ? '' : (T.plantHint?.() ?? '') });
    }
    act('Drop one', () => T.dropItem?.(it.id, 1));
    if (it.n > 1) act(`Drop all (${it.n})`, () => T.dropItem?.(it.id, it.n));
    itemCard.replaceChildren(
      el('div', 'town-book-item-name', `${it.emoji} ${it.label} × ${it.n}`),
      el('div', 'town-book-item-meta', facts.join(' · ')),
      actions,
    );
  };

  // ── The Jobs page ──
  const renderJobs = () => {
    const roster = T.roster?.();
    if (!roster) return;
    const js = roster.jobs ?? [];
    jobs.replaceChildren(...(js.length ? js.map((j) => {
      const row = el('div', 'town-roster-row');
      const who = el('div', 'town-roster-who');
      who.append(el('div', 'town-roster-name', `${j.icon ?? '📍'} ${j.title}`), el('div', 'town-roster-meta', j.progress ?? ''));
      row.append(who);
      return row;
    }) : [el('div', 'settings-muted', 'No jobs right now — look for ❗ over townsfolk (or on the map).')]));
  };

  // ── The People page: summary, everyone and their coins (the richest crowned) ──
  const renderPeople = () => {
    const roster = T.roster?.();
    if (!roster) return;
    const people = roster.people ?? [];
    const known = (p) => Number.isFinite(p.coins);
    summaryFields.people.textContent = String(people.filter((p) => p.kind === 'townsfolk' || p.kind === 'outlaw').length);
    summaryFields.players.textContent = String(people.filter((p) => p.kind === 'you' || p.kind === 'player').length);
    summaryFields.coins.textContent = `🪙 ${people.reduce((sum, p) => sum + (known(p) ? p.coins : 0), 0)}`;
    summaryFields.day.textContent = String(roster.day ?? '—');

    for (const [id, chip] of Object.entries(filterBtns)) {
      chip.classList.toggle('is-active', id === filter);
      chip.classList.toggle('hidden', id === 'outlaws' && !people.some((p) => p.kind === 'outlaw'));
    }
    const keep = (FILTERS.find((f) => f.id === filter) ?? FILTERS[0]).keep;
    const top = people.reduce((m, p) => (known(p) ? Math.max(m, p.coins) : m), 0);
    const shown = people.filter(keep)
      .sort((a, b) => (known(b) ? b.coins : -1) - (known(a) ? a.coins : -1) || a.name.localeCompare(b.name));
    list.replaceChildren(...(shown.length ? shown.map((p) => {
      const crowned = top > 0 && known(p) && p.coins === top;
      const row = el('li', `town-roster-row${p.kind === 'you' ? ' is-you' : ''}${crowned ? ' is-richest' : ''}`);
      const who = el('div', 'town-roster-who');
      const name = el('div', 'town-roster-name');
      if (crowned) name.append(el('span', 'town-roster-crown', '👑'));
      name.append(el('span', null, `${p.emoji ?? ''} ${p.name}${p.kind === 'you' ? ' (you)' : ''}`.trim()));
      who.append(name, el('div', 'town-roster-meta', [p.role, p.status].filter(Boolean).join(' · ')));
      const stats = el('div', 'town-roster-stats');
      if (Number.isFinite(p.hp)) stats.append(el('span', null, `❤️ ${p.hp}${Number.isFinite(p.maxHp) ? `/${p.maxHp}` : ''}`));
      if (p.mood) { const mood = el('span', null, p.mood.emoji); mood.title = p.mood.label; stats.append(mood); }
      if (p.stars > 0) stats.append(el('span', 'town-roster-stars', '★'.repeat(p.stars)));
      if (p.bounty > 0) stats.append(el('span', null, `💰 ${p.bounty} bounty`));
      if (p.kind === 'you') {
        stats.append(el('span', null, `🎒 ${p.goods ?? 0}`));
        if (p.chest > 0) stats.append(el('span', null, `📦 🪙 ${p.chest}`));
      }
      who.append(stats);
      row.append(who, el('div', 'town-roster-coins', known(p) ? `🪙 ${p.coins}` : '🪙 ?'));
      return row;
    }) : [el('li', 'settings-muted', 'Nobody here.')]));
  };

  // ── The You page: character, name, signing in ──
  let chooser = null;
  const openYou = () => {
    chooser = ctx.characterChooser?.() ?? null;
    chooserWrap.classList.toggle('hidden', !chooser);
    playAs.classList.toggle('hidden', !chooser);
    if (chooser) {
      if (dots.childElementCount !== chooser.roster.length) {
        dots.replaceChildren(...chooser.roster.map(() => el('span', 'endless-dot')));
      }
      chooser.mount(stage);
      chooser.onChange(() => renderChar());
      chooser.select(chooser.current(), { instant: true });
    }
    nameInput.value = ctx.getPlayerName?.() ?? '';
    setNameStatus('');
    renderYou();
  };
  const renderChar = () => {
    if (!chooser) return;
    const k = chooser.selected();
    const i = chooser.roster.findIndex((r) => r.key === k);
    const unlocked = chooser.isUnlocked(k);
    charName.textContent = unlocked ? chooser.label(k) : '???';
    charLock.textContent = unlocked ? '' : `🔒 Clear wave ${chooser.unlockWave(k)} in Endless to unlock`;
    charLock.classList.toggle('hidden', unlocked);
    prev.disabled = i <= 0;
    next.disabled = i >= chooser.roster.length - 1;
    [...dots.children].forEach((d, j) => {
      d.classList.toggle('is-active', j === i);
      d.classList.toggle('is-locked', !chooser.isUnlocked(chooser.roster[j].key));
    });
    const current = k === chooser.current();
    playAs.textContent = !unlocked ? '🔒 Locked' : current ? `Playing as ${chooser.label(k)}` : `Play as ${chooser.label(k)}`;
    playAs.disabled = !unlocked || current;
  };
  const renderYou = () => {
    renderChar();
    account.classList.toggle('hidden', !ctx.isGuest?.());
    if (document.activeElement !== nameInput) {
      const name = ctx.getPlayerName?.() ?? '';
      if (!nameInput.value.trim()) nameInput.value = name;
    }
    const proposed = nameInput.value.trim();
    nameSave.disabled = !proposed || proposed === (ctx.getPlayerName?.() ?? '');
  };
  const setNameStatus = (text, error = false) => {
    nameStatus.textContent = text || '';
    nameStatus.classList.toggle('hidden', !text);
    nameStatus.classList.toggle('is-error', !!error);
  };
  prev.addEventListener('click', () => chooser?.next(-1));
  next.addEventListener('click', () => chooser?.next(1));
  playAs.addEventListener('click', () => {
    if (!chooser) return;
    const k = chooser.selected();
    if (chooser.choose(k)) { ctx.playSfx?.('equip'); renderChar(); }
  });
  // (typing a name: the game's keys — WASD, space, M — left alone)
  for (const type of ['keydown', 'keyup']) {
    nameInput.addEventListener(type, (e) => {
      e.stopPropagation();
      if (type === 'keydown' && e.key === 'Enter') saveName();
      if (type === 'keydown' && e.key === 'Escape') nameInput.blur();
    });
  }
  nameInput.addEventListener('input', () => { setNameStatus(''); renderYou(); });
  const NAME_ERRORS = {
    taken: 'That name is taken — choose another one.',
    invalid: 'Enter a name first.',
    'missing-pin': 'Couldn\'t check the name is yours — log in again.',
    error: 'The name wasn\'t saved. Try again.',
  };
  const saveName = async () => {
    const want = nameInput.value.trim();
    if (!want || want === ctx.getPlayerName?.() || !ctx.savePlayerName) return;
    nameSave.disabled = true;
    setNameStatus('Saving…');
    let result = null;
    try { result = await ctx.savePlayerName(want); } catch (_) { result = { status: 'error' }; }
    const err = NAME_ERRORS[result?.status];
    setNameStatus(err ?? 'Saved.', !!err);
    if (!err) nameInput.value = ctx.getPlayerName?.() ?? want;
    renderYou();
  };
  nameSave.addEventListener('click', saveName);

  const resetBook = () => {
    toggle(false);
    base = null;
    picked = null;
    pickedItem = null;
    bagSig = '';
    pointers.clear();
    info.textContent = 'Tap someone on the map. Drag to move it, pinch or scroll to zoom.';
  };
  Object.assign(T, { toggleBook: toggle, isBookOpen: isOpen, resetBook });
}
