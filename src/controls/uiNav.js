// Menus driven from the phone controller's d-pad (phone-sword.html's nav mode): while a menu is on
// the game's screen — Settings, the leaderboard, Town's book, chest or cook panel — the phone shows
// arrows, Select and Exit instead of its game buttons. The arrows move a highlight (.ui-nav-focus)
// across the menu's buttons / inputs by where they sit on screen (the nearest one that way), Select
// clicks it (a checkbox toggles, a text box gets focus), left / right change a slider or a
// drop-down while one's highlighted, and Exit closes the menu. Pure DOM — no game state.
//
// const nav = createUiNav(menus, { autoFocus }); menus = [{ id, label, root: () => Element | null,
// close(), start? }] (start: a selector for the item the highlight starts on), first open one wins
// (put the ones that sit on top first). nav.current() → the open menu or null;
// nav.press('up' | 'down' | 'left' | 'right' | 'select' | 'exit').
// autoFocus() true (a controller / the phone connected): a menu that comes up is highlighted at
// once (on the next current()) rather than on the first press; Select is ignored for
// SELECT_GRACE_MS after it came up (an A press meant for the game doesn't pick in it).

const FOCUSABLE = 'button, input:not([type="hidden"]), select, textarea, a[href], [role="button"], [role="tab"]';
const FOCUS_CLASS = 'ui-nav-focus';
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
// How much a candidate off to the side counts against it, next to how far it is that way
const SIDE_WEIGHT = 3;
const CLOSE_SEL = '.settings-close, .town-book-close, .town-market-close';
const SELECT_GRACE_MS = 400;

const isShown = (el) => {
  if (!el.isConnected || el.disabled || el.getClientRects().length === 0) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.pointerEvents !== 'none';
};

export function createUiNav(menus, { autoFocus = () => false } = {}) {
  let focused = null;
  let focusedMenu = null;
  // (the menu on screen at the last look, and since when — Select's grace)
  let seenRoot = null;
  let seenAt = 0;

  const current = () => {
    for (const m of menus) {
      const root = m.root();
      if (root && root.isConnected && root.getClientRects().length > 0) {
        if (root !== seenRoot) { seenRoot = root; seenAt = performance.now(); }
        return { ...m, rootEl: root };
      }
    }
    seenRoot = null;
    return null;
  };
  const clearFocus = () => {
    focused?.classList.remove(FOCUS_CLASS);
    focused = null;
    focusedMenu = null;
  };
  const items = (root) => Array.from(root.querySelectorAll(FOCUSABLE)).filter(isShown);
  const setFocus = (el, menuId) => {
    if (focused !== el) focused?.classList.remove(FOCUS_CLASS);
    focused = el;
    focusedMenu = menuId;
    el.classList.add(FOCUS_CLASS);
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (_) { /* ignore */ }
  };
  // Where the highlight starts: the active tab / chip if there is one, else the first thing that
  // isn't the close button
  const startOf = (list, menu) => (menu?.start ? list.find((el) => el.matches(menu.start)) : null)
    ?? list.find((el) => el.classList.contains('is-active') && !el.matches(CLOSE_SEL))
    ?? list.find((el) => !el.matches(CLOSE_SEL)) ?? list[0] ?? null;
  const hasFocusIn = (menu, list) => !!focused && focusedMenu === menu.id && list.includes(focused);
  // (a controller / the phone connected: the menu highlighted as soon as it's there)
  const ensureFocus = (menu) => {
    const list = items(menu.rootEl);
    if (!list.length || hasFocusIn(menu, list)) return;
    const start = startOf(list, menu);
    if (start) setFocus(start, menu.id);
  };

  // The nearest item that way from `from` (null: nothing that way)
  const neighbour = (from, list, dir) => {
    const [dx, dy] = DIRS[dir];
    const a = from.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    let best = null;
    let bestScore = Infinity;
    for (const el of list) {
      if (el === from) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2;
      const by = b.top + b.height / 2;
      const along = (bx - ax) * dx + (by - ay) * dy;
      if (along <= 1) continue;
      // (sideways: the gap between the two along the other axis — none when they overlap)
      const side = dx !== 0
        ? Math.max(0, b.top - a.bottom, a.top - b.bottom)
        : Math.max(0, b.left - a.right, a.left - b.right);
      const score = along + side * SIDE_WEIGHT;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    return best;
  };

  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  // Left / right on a slider or a drop-down changes it; true when it did
  const adjust = (el, dir) => {
    if (dir !== 'left' && dir !== 'right') return false;
    const k = dir === 'right' ? 1 : -1;
    if (el.tagName === 'INPUT' && el.type === 'range') {
      const min = Number(el.min || 0);
      const max = Number(el.max || 100);
      let step = Number(el.step);
      if (!Number.isFinite(step) || step <= 0) step = 1;
      // (a very fine slider still moves in twentieths)
      step = Math.max(step, (max - min) / 20);
      const v = Math.min(max, Math.max(min, Number(el.value) + k * step));
      el.value = String(v);
      fire(el, 'input');
      fire(el, 'change');
      return true;
    }
    if (el.tagName === 'SELECT' && el.options.length) {
      const i = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + k));
      if (i !== el.selectedIndex) { el.selectedIndex = i; fire(el, 'input'); fire(el, 'change'); }
      return true;
    }
    return false;
  };

  const press = (what) => {
    const menu = current();
    if (!menu) { clearFocus(); return; }
    if (what === 'exit') {
      clearFocus();
      if (menu.close) menu.close();
      else menu.rootEl.querySelector(CLOSE_SEL)?.click();
      return;
    }
    const list = items(menu.rootEl);
    if (!list.length) return;
    // (a new menu, or the highlighted thing's gone: the first press only shows where it starts)
    if (!hasFocusIn(menu, list)) {
      const start = startOf(list, menu);
      if (start) setFocus(start, menu.id);
      return;
    }
    if (what === 'select') {
      if (performance.now() - seenAt < SELECT_GRACE_MS) return;
      const el = focused;
      if (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range'].includes(el.type)) el.focus();
      else if (el.tagName === 'TEXTAREA') el.focus();
      else el.click();
      // (what's clicked may re-render the menu: keep a highlight on something)
      requestAnimationFrame(() => {
        const now = current();
        if (!now) { clearFocus(); return; }
        if (!focused?.isConnected || !isShown(focused)) {
          const start = startOf(items(now.rootEl), now);
          if (start) setFocus(start, now.id); else clearFocus();
        }
      });
      return;
    }
    if (!DIRS[what]) return;
    if (adjust(focused, what)) return;
    const next = neighbour(focused, list, what);
    if (next) setFocus(next, menu.id);
  };

  return {
    current: () => {
      const m = current();
      if (!m && focused) clearFocus();
      if (m && autoFocus()) ensureFocus(m);
      return m;
    },
    press,
    clear: clearFocus,
  };
}
