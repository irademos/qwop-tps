// Town mode: a store of the player's — the chest in their home, the cart's bed (townCart.js) —
// move coins and goods between it and the wallet / bag (both have a limit: WALLET_MAX /
// BAG_MAX). Pure DOM, in the market panel's look; townHomes.js builds the chest's model and
// handles the clicks (T.openStorage — any store: { model(), move(id, n), near() }).
//
// open(model) / render(model) / close() / isOpen()
// model: {
//   title, wallet, walletMax, bag, bagMax, stored (coins in the store — null: it takes no coins),
//   goods: [{ id, emoji, label, have, stored }],
//   subtitle? ('Your chest'), where? ('in the chest'), count? / max? (what's in it / fits — shown
//   when there's a max, with a bar)
// }
// Each row: the good, how many are carried (🎒) and stored (📦), Store / Take (one at a time;
// greyed out when there's none to move or no room for it).
// handlers: onMove(id ('coins' | a good), n (> 0 into the chest, < 0 out of it)), onClose()

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

const COIN_STEP = 10;

export function createStoragePanel(parent, handlers) {
  let open = false;
  const panel = el('div', 'town-market ui-panel hidden');
  panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  parent.append(panel);

  const button = (label, primary, enabled, onClick) => {
    const b = el('button', `${primary ? 'ui-btn' : 'ui-btn-secondary'} town-market-btn`, label);
    b.type = 'button';
    b.disabled = !enabled;
    b.addEventListener('click', () => { if (open && !b.disabled) onClick(); });
    return b;
  };
  const pill = (emoji, n, title) => {
    const p = el('span', `town-storage-count${n > 0 ? '' : ' is-zero'}`);
    p.title = title;
    p.append(el('span', 'town-storage-count-icon', emoji), el('span', null, String(n)));
    return p;
  };
  const row = (emoji, label, have, stored, where, buttons) => {
    const r = el('div', `town-storage-row${have > 0 || stored > 0 ? '' : ' is-empty'}`);
    const left = el('div', 'town-market-left');
    const name = el('div', 'town-market-name');
    name.append(el('span', 'town-market-emoji', emoji), el('span', 'town-storage-label', label));
    const counts = el('div', 'town-storage-counts');
    counts.append(pill('🎒', have, 'Carrying'), pill('📦', stored, where));
    left.append(name, counts);
    const right = el('div', 'town-storage-btns');
    right.append(...buttons);
    r.append(left, right);
    return r;
  };

  const render = (model) => {
    if (!open || !model) return;
    const head = el('div', 'town-market-head');
    head.append(el('div', 'town-market-title', model.title));
    const close = button('✕', false, true, () => handlers.onClose());
    close.classList.add('town-market-close');
    close.setAttribute('aria-label', 'Close');
    head.append(close);
    const purse = el('div', 'town-market-purse', `👛 ${model.wallet} / ${model.walletMax} 🪙 · 🎒 ${model.bag} / ${model.bagMax}`);
    const walletRoom = model.walletMax - model.wallet;
    const bagRoom = model.bagMax - model.bag;
    const where = model.where ?? 'in the chest';
    const Where = where.charAt(0).toUpperCase() + where.slice(1);
    const room = model.max != null ? model.max - (model.count ?? 0) : Infinity;

    const list = el('div', 'town-market-list');
    if (model.stored != null) {
      list.append(row('🪙', 'Coins', model.wallet, model.stored, Where, [
        button(`Store ${COIN_STEP}`, true, model.wallet > 0, () => handlers.onMove('coins', COIN_STEP)),
        button(`Take ${COIN_STEP}`, false, model.stored > 0 && walletRoom > 0, () => handlers.onMove('coins', -COIN_STEP)),
      ]));
    }
    for (const g of model.goods) {
      list.append(row(g.emoji, g.label, g.have, g.stored, Where, [
        button('Store', true, g.have > 0 && room > 0, () => handlers.onMove(g.id, 1)),
        button('Take', false, g.stored > 0 && bagRoom > 0, () => handlers.onMove(g.id, -1)),
      ]));
    }
    const sub = el('div', 'town-market-subtitle town-storage-sub');
    sub.append(el('span', null, model.subtitle ?? 'Your chest'));
    if (model.max != null) {
      const used = model.count ?? 0;
      const cap = el('div', `town-storage-cap${used >= model.max ? ' is-full' : ''}`);
      const bar = el('div', 'town-storage-bar');
      const fill = el('div', 'town-storage-fill');
      fill.style.width = `${Math.min(100, (used / Math.max(1, model.max)) * 100)}%`;
      bar.append(fill);
      cap.append(bar, el('span', null, `${used} / ${model.max}`));
      sub.append(cap);
    }
    panel.replaceChildren(head, purse, sub, list);
  };

  return {
    open: (model) => {
      open = true;
      panel.classList.remove('hidden');
      document.body.classList.add('town-market-open');
      render(model);
    },
    render,
    close: () => {
      if (!open) return;
      open = false;
      panel.classList.add('hidden');
      document.body.classList.remove('town-market-open');
    },
    isOpen: () => open,
  };
}
