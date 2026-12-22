// Switch controller ids + the browser's WebHID device picker — tiny, so the main chunk can open
// the picker straight from a click (it needs the click's user gesture) before the controller code
// itself (gameController.js, loaded on first use) is in. Used by gameController.js and bootstrapGameApp.js.

export const NINTENDO_VID = 0x057e;
export const PID_JOYCON_L = 0x2006;
export const PID_JOYCON_R = 0x2007;
export const HID_FILTERS = [
  { vendorId: NINTENDO_VID },
  // (third-party pads that don't use Nintendo's id: offered too; if they don't speak the Switch
  // protocol they fall back to the Gamepad API)
  { usagePage: 0x01, usage: 0x05 },
];

export const gameControllerHidSupported = () => typeof navigator !== 'undefined' && !!navigator.hid;

// The browser's picker → the devices picked (rejects when cancelled). partner: 'joyconL' /
// 'joyconR' — only that Joy-Con offered (one's connected without it); else every controller.
// Call it from the click itself: the picker needs the gesture.
export const requestHidDevices = (partner = null) => navigator.hid.requestDevice({
  filters: partner
    ? [{ vendorId: NINTENDO_VID, productId: partner === 'joyconR' ? PID_JOYCON_R : PID_JOYCON_L }]
    : HID_FILTERS,
});
