// How the sword is played (the phone connection popup, #phone-sword-qr-modal in index.html) —
// asked while a picked mode loads. The loading circle comes up the moment a mode is picked, often
// before the game's own popup code is in (that's set up in bootstrapGameApp once Rapier and the
// weapons have loaded), so this small part runs from the very start:
//   - showSwordPickWhileLoading() (from showModeLoading): the popup over the loading circle when
//     no sword is connected and nothing's been chosen yet this page load — the circle's spinner
//     goes behind it and a small "Loading…" shows in the card (CSS: body:has(#mode-loading…)).
//     On a touch screen the loading circle's shown alone (no QR code to scan there): the popup
//     waits for it to go (swordPick.waiting → swordPickLoadingDone, from hideModeLoading).
//   - A button pressed before the game's handlers are in: the gesture-bound part is done at once
//     (the gyro permission and full screen for Use This Device, the browser's device picker for
//     Connect Controller — none of those can wait for the load), the button gets a ✓ and the rest
//     greys out (.is-pending), and the game finishes it once it's ready (takePendingSwordPick).
//   - Play without phone just closes it, whenever.
// bootstrapGameApp sets swordPick.connected / swordPick.show and swordPick.ready.
import { gameControllerHidSupported, requestHidDevices } from './controllerHid.js';

// Under browser automation (navigator.webdriver) or with ?noPhonePopup the popup never comes up
// by itself (it would cover the screenshots); ?phonePopup brings it back for a test of the popup
const _params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export const SWORD_PICK_AUTO_POPUP = _params.has('phonePopup')
  || (typeof navigator !== 'undefined' && !navigator.webdriver && !_params.has('noPhonePopup'));

export const isTouchScreen = () => !!window.matchMedia?.('(pointer: coarse)').matches;

export const swordPick = {
  decided: false,          // one of the popup's choices taken this page load
  shown: false,            // put up by itself (while loading, or the game's own automatic popup)
  waiting: false,          // (a touch screen) to be put up once the loading circle's gone
  ready: false,            // the game's own handlers are in
  pending: null,           // a pick made before then: { kind, permission?, hid? }
  connected: () => false,  // (the game: a real sword / controller connected)
  show: null,              // (the game: put the popup up properly — its QR code, its texts)
};

const BTN_KIND = {
  'phone-sword-connect-phone': 'phone',
  'phone-sword-use-this-device': 'use',
  'phone-sword-connect-controller': 'controller',
  'phone-sword-qr-dismiss': 'dismiss',
};
export const SWORD_PICK_CHOICE_DESC = () => (isTouchScreen()
  ? 'Swing this phone as your sword, or connect another device.'
  : 'Connect your phone and swing it as your sword.');

// A controller the browser already allows (WebHID remembers it: opened by itself once the game
// is in) or a gamepad already seen: no need to ask
let _hidRemembered = false;
const _padSeen = () => Array.from(navigator.getGamepads?.() || []).some(Boolean);

// Use This Device on a touch screen: full screen and the orientation locked to how it's held now
// (the screen's held tilted to aim, which would set off auto-rotate). Needs the tap's gesture.
export const lockLocalDeviceScreen = () => {
  const lockOrientation = () => {
    const o = screen.orientation;
    if (!o?.lock || !o.type) return;
    o.lock(o.type).catch(() => {});
  };
  try {
    const el = document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) {
      el.requestFullscreen({ navigationUI: 'hide' }).then(lockOrientation, () => {});
    } else {
      lockOrientation();
    }
  } catch (_) { /* not offered */ }
};

const modalEl = () => document.getElementById('phone-sword-qr-modal');

export function installSwordPick() {
  const modal = modalEl();
  if (!modal || modal.dataset.swordPick) return;
  modal.dataset.swordPick = '1';
  navigator.hid?.getDevices?.().then((list) => { _hidRemembered = list.length > 0; }).catch(() => {});
  // The choices by device. A phone / tablet: Use This Device (green) first, then Connect Different
  // Device; a desktop: Connect Phone (green), Use This Device. Play without phone (dimmed) last.
  const connectBtn = document.getElementById('phone-sword-connect-phone');
  const useBtn = document.getElementById('phone-sword-use-this-device');
  if (isTouchScreen() && connectBtn && useBtn) {
    connectBtn.textContent = 'Connect Different Device';
    connectBtn.classList.remove('phone-sword-qr-primary');
    useBtn.classList.add('phone-sword-qr-primary');
    connectBtn.parentElement.insertBefore(useBtn, connectBtn);
  }
  // (capture: before the buttons' own handlers — which aren't there yet while the game loads)
  modal.addEventListener('click', (e) => {
    const btn = e.target.closest?.('button');
    const kind = btn && BTN_KIND[btn.id];
    if (!kind) return;
    if (swordPick.ready) { swordPick.decided = true; return; } // (the game's handlers take it)
    e.stopImmediatePropagation();
    e.preventDefault();
    if (swordPick.pending) return;
    swordPick.decided = true;
    if (kind === 'dismiss') { modal.classList.add('hidden'); return; }
    const p = { kind };
    if (kind === 'use') {
      // (now, while the tap still counts — iOS asks for the gyro, full screen needs it too)
      if (isTouchScreen()) lockLocalDeviceScreen();
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        p.permission = DeviceOrientationEvent.requestPermission().catch(() => 'error');
      }
    }
    if (kind === 'controller' && gameControllerHidSupported()) p.hid = requestHidDevices().catch(() => []);
    swordPick.pending = p;
    btn.classList.add('is-picked');
    modal.classList.add('is-pending');
  }, true);
}

// The loading circle just came up (a mode picked): ask how the sword's played, if nothing's
// connected and nothing's been chosen
export function showSwordPickWhileLoading() {
  const modal = modalEl();
  if (!modal || !SWORD_PICK_AUTO_POPUP || swordPick.decided || swordPick.shown) return;
  if (isTouchScreen()) { swordPick.waiting = true; return; }
  if (swordPick.connected() || _hidRemembered || _padSeen()) return;
  swordPick.shown = true;
  if (swordPick.ready && swordPick.show) { swordPick.show(); return; }
  modal.classList.remove('qr-open');
  const desc = modal.querySelector('.phone-sword-qr-desc');
  if (desc) desc.textContent = SWORD_PICK_CHOICE_DESC();
  modal.classList.remove('hidden');
}

// The loading circle's gone: on a touch screen, ask now (not if the mode's load failed — the
// start screen's back up; the next pick asks)
export function swordPickLoadingDone(failed = false) {
  if (!swordPick.waiting) return;
  swordPick.waiting = false;
  if (failed || swordPick.decided || swordPick.shown) return;
  if (swordPick.connected() || _hidRemembered || _padSeen()) return;
  swordPick.shown = true;
  swordPick.show?.();
}

// The game's handlers are in: the pick made before them (null if none), for the game to finish
export function takePendingSwordPick() {
  const p = swordPick.pending;
  swordPick.pending = null;
  const modal = modalEl();
  modal?.classList.remove('is-pending');
  modal?.querySelectorAll('.is-picked').forEach((b) => b.classList.remove('is-picked'));
  return p;
}
