// Town: a guest asked to sign up and keep their town. Once the first day is done (or after
// GUEST_PROMPT_PLAY_S of play) a card comes up — Sign Up / Log In / Not now; "Not now" asks again
// after GUEST_PROMPT_AGAIN_S more, at most GUEST_PROMPT_MAX times a page load. Signing in reloads
// the page (bootstrapGameApp.js: arcadeOverlay.signIn) with the town kept for the account
// (townMode.js stashGuest / guestCarry) and Town started again once signed in.
// Only when nothing else is going on: no talk, sequence, jail, room menu, book, fight or job.
// The book's You page has the same buttons (townBook.js). A controller / the phone moves over the
// buttons like a menu's (bootstrapGameApp.js _uiNav 'account': Exit = Not now). Installed onto T
// like the other town modules.
import { el } from './townConfig.js';

const GUEST_PROMPT_PLAY_S = 12 * 60;   // s of town play before asking (the first day not done)
const GUEST_PROMPT_AGAIN_S = 20 * 60;  // s more after "Not now"
const GUEST_PROMPT_MIN_S = 20;         // s into a visit at least (not the moment the town comes up)
const GUEST_PROMPT_MAX = 3;
const CHECK_S = 2;

// (per page load: the town's state object is made again on each visit)
let _played = 0;      // s of Town played as a guest
let _askAt = GUEST_PROMPT_PLAY_S;
let _asked = 0;

export function installTownAccount(T, ctx) {
  const card = el('div', 'town-account-prompt ui-panel hidden');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Save your progress');
  const title = el('div', 'town-account-title', '💾 Save your progress?');
  const text = el('div', 'town-account-text');
  const btns = el('div', 'town-account-btns');
  const hide = () => card.classList.add('hidden');
  for (const [label, cls, act] of [
    ['Sign Up', 'ui-btn', () => ctx.signIn?.('signup')],
    ['Log In', 'ui-btn-secondary', () => ctx.signIn?.('login')],
    ['Not now', 'ui-btn-ghost town-account-later', () => { hide(); _askAt = _played + GUEST_PROMPT_AGAIN_S; }],
  ]) {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', act);
    btns.append(b);
  }
  card.append(title, text, btns);
  T.hud.append(card);

  let visitT = 0;
  let checkT = 0;
  const calm = () => !T.jobTalk?.isOpen() && !T.sequence && !T.jail && !T.isBookOpen?.()
    && !T.stalls?.focused() && !T.questEngaged?.() && !T.defenseFighting?.()
    && !T.npcs.some((n) => n.fighter && !n.fighter.isDead) && !ctx.isPlayerDead?.();

  const updateAccount = (dt) => {
    if (!ctx.isGuest?.()) { hide(); return; }
    _played += dt;
    visitT += dt;
    if ((checkT -= dt) > 0) return;
    checkT = CHECK_S;
    if (!card.classList.contains('hidden') || _asked >= GUEST_PROMPT_MAX || visitT < GUEST_PROMPT_MIN_S) return;
    const firstDay = !!T.questDone?.('firstDay');
    if (!firstDay && _played < _askAt) return;
    if (firstDay && _asked > 0 && _played < _askAt) return;
    if (!calm()) return;
    _asked += 1;
    _askAt = _played + GUEST_PROMPT_AGAIN_S;
    text.textContent = firstDay
      ? 'You made it through your first day! You\'re playing as a guest, so your town, coins and gear are lost when you leave. Sign up to keep them.'
      : 'You\'re playing as a guest, so your town, coins and gear are lost when you leave. Sign up to keep them.';
    card.classList.remove('hidden');
    ctx.playSfx?.('book');
  };
  const resetAccount = () => { hide(); visitT = 0; checkT = 0; };
  Object.assign(T, { updateAccount, resetAccount });
}
