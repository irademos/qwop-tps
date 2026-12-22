// How the sword is played (the phone connection popup, #phone-sword-qr-modal in index.html) —
// asked while a picked mode loads. The loading circle comes up the moment a mode is picked, often
// before the game's own popup code is in (that's set up in bootstrapGameApp once Rapier and the
// weapons have loaded), so this small part runs from the very start:
//   - showSwordPickWhileLoading() (from showModeLoading): the popup over the loading circle when
//     no sword is connected and nothing's been chosen yet this page load. While the circle's up
//     it's only the phone's QR code (no buttons), once there is one (`.no-link` until then: just
//     the circle); when loading's done the QR code goes and the usual choices show — all CSS
//     (body:has(#mode-loading…) in styles.css).
// bootstrapGameApp sets swordPick.connected / swordPick.show.
// Under browser automation (navigator.webdriver) or with ?noPhonePopup the popup never comes up
// by itself (it would cover the screenshots); ?phonePopup brings it back for a test of the popup
const _params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export const SWORD_PICK_AUTO_POPUP = _params.has('phonePopup')
  || (typeof navigator !== 'undefined' && !navigator.webdriver && !_params.has('noPhonePopup'));

export const isTouchScreen = () => !!window.matchMedia?.('(pointer: coarse)').matches;

export const swordPick = {
  decided: false,          // one of the popup's choices taken this page load
  shown: false,            // put up by itself (while loading, or the game's own automatic popup)
  connected: () => false,  // (the game: a real sword / controller connected)
  show: null,              // (the game: put the popup up properly — its QR code, its texts)
};

const CHOICE_BTNS = '#phone-sword-connect-phone, #phone-sword-use-this-device, '
  + '#phone-sword-connect-controller, #phone-sword-qr-dismiss';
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
  modal.addEventListener('click', (e) => {
    if (e.target.closest?.(CHOICE_BTNS)) swordPick.decided = true;
  }, true);
}

// The loading circle just came up (a mode picked): ask how the sword's played, if nothing's
// connected and nothing's been chosen
export function showSwordPickWhileLoading() {
  const modal = modalEl();
  if (!modal || !SWORD_PICK_AUTO_POPUP || swordPick.decided || swordPick.shown) return;
  if (swordPick.connected() || _hidRemembered || _padSeen()) return;
  swordPick.shown = true;
  if (swordPick.show) { swordPick.show(); return; }
  // (the game isn't in yet: no QR code — it stays unseen behind the circle until show())
  modal.classList.remove('hidden');
}
