// Game controllers: a Switch controller's gyro as the sword (WebHID — Chrome / Edge on a
// computer) and any gamepad's sticks / buttons (the Gamepad API — every browser).
//
// The controller plays the part of the phone controller (public/phone-sword.html): its motion
// is turned into the same deviceorientation-style angles the phone sends (alpha / beta / gamma,
// degrees — ctx.setGyro), its left stick is the phone's joystick, its right stick the camera
// stick, and its buttons send the phone's actions (ctx.action). The Block button (ZR / R2) does
// what the phone's bar does for what's in hand (block / shield… — from ctx.status(), the same
// status the phone gets) but never interacts: A is interact (talk, Okay…), and over a menu the
// d-pad / stick + A / B are the phone's nav pad. With the fishing reel up, either stick cranked
// round winds it in (ctx.reel).
//
// Switch controllers (Nintendo's vendor id 057e — Joy-Con L / R, the Pro Controller and the
// third-party ones that copy it) are opened with WebHID: put into full report mode (0x30) with
// the IMU on, three samples per report fused here (Mahony filter: gyro integrated, gravity from
// the accelerometer pulling roll / pitch back; gyro bias learned whenever it's held still). No
// magnetometer, so the heading drifts slowly — the game's yaw auto-recentre covers that.
// A controller that answers none of that (no 0x30 reports, or the IMU all zeros) still works
// through the Gamepad API for its sticks and buttons.

// ── Switch HID protocol ──────────────────────────────────────────────────────
const NINTENDO_VID = 0x057e;
const PID_JOYCON_L = 0x2006;
const PID_JOYCON_R = 0x2007;
const HID_FILTERS = [
  { vendorId: NINTENDO_VID },
  // (third-party pads that don't use Nintendo's id: offered too; if they don't speak the Switch
  // protocol they fall back to the Gamepad API)
  { usagePage: 0x01, usage: 0x05 },
];
const NEUTRAL_RUMBLE = [0x00, 0x01, 0x40, 0x40];
// Nominal sensitivities (±2000 dps, ±8 G) — replaced per axis by the controller's own factory
// calibration (SPI flash 0x6020, user calibration at 0x8026 — readImuCal) when it answers: each
// unit's gyro scale is a little off and its zero-rate offset large enough that, uncorrected,
// the heading drifts until the bias learner below catches up
const GYRO_RAD_PER_LSB = (0.070 * Math.PI) / 180;
const ACCEL_G_PER_LSB = 0.000244;
const SPI_IMU_FACTORY = 0x6020;   // 24 bytes: accel origin / sensitivity, gyro origin / sensitivity (int16 LE ×3 each)
const SPI_IMU_USER = 0x8026;      // 26 bytes: magic 0xA1B2, then the same (only the origins are used — as SDL does)
const SPI_REPLY_MS = 350;
const NO_IMU_AFTER_MS = 2500;   // no motion data this long after opening: no gyro (sticks / buttons only)

// ── Sensor fusion ────────────────────────────────────────────────────────────
const FUSION_KP = 1.2;            // how hard gravity pulls roll / pitch back (1/s)
const FUSION_ACCEL_GATE = 0.12;   // |a| this far from 1 G (a swing): gravity ignored
const STILL_GYRO_RAD = 0.035;     // ~2°/s — "still" for the bias learner
const STILL_FOR_S = 0.5;
const BIAS_RATE = 1.5;            // 1/s toward the still mean
const SAMPLE_DT_DEFAULT = 0.005;  // three samples per report, ~5 ms apart

// ── Sticks / buttons ─────────────────────────────────────────────────────────
const STICK_DEADZONE = 0.16;
const NAV_REPEAT_DELAY_MS = 380;
const NAV_REPEAT_MS = 130;
const STATUS_POLL_MS = 200;

// HD rumble: one frequency pair + amplitude → the 4 bytes for one side (dekuNukem's encoding)
const encodeRumble = (hiHz, loHz, amp) => {
  if (!(amp > 0)) return NEUTRAL_RUMBLE.slice();
  const encF = (f) => Math.round(Math.log2(f / 10) * 32);
  const hf = (encF(hiHz) - 0x60) * 4;
  const lf = encF(loHz) - 0x40;
  const a = Math.min(1, Math.max(0.13, amp));
  const encA = a > 0.23 ? Math.round(Math.log2(a * 8.7) * 32) : Math.round(Math.log2(a * 17) * 16);
  const hfAmp = encA * 2;
  const lfAmp = Math.floor(encA / 2) + 0x40;
  return [hf & 0xff, (hfAmp + ((hf >>> 8) & 0xff)) & 0xff, (lf + ((lfAmp >>> 8) & 0xff)) & 0xff, lfAmp & 0xff];
};
// Rumble strength per buzz level (1 hit / block, 2 kill, 3 a bomb nearby) — a Joy-Con's motor
// is far stronger in the hand than a phone's buzz, so these stay low; × Settings → Controller
// Vibration (ctx.rumbleScale, 0…1)
const RUMBLE_AMP = [0, 0.16, 0.24, 0.38];
const RUMBLE_HI_HZ = 220, RUMBLE_LO_HZ = 140;

const unpackStick = (d, o) => ({ x: d[o] | ((d[o + 1] & 0x0f) << 8), y: (d[o + 1] >> 4) | (d[o + 2] << 4) });

// A 12-bit stick → −1…1 (y up), centre taken from its first reading near the middle, range
// growing to what it's been pushed to
const makeStickCal = () => ({ cx: null, cy: null, rx: 1250, ry: 1250 });
const normStick = (cal, raw) => {
  if (cal.cx === null) {
    const near = Math.abs(raw.x - 2048) < 500 && Math.abs(raw.y - 2048) < 500;
    cal.cx = near ? raw.x : 2048;
    cal.cy = near ? raw.y : 2048;
  }
  const dx = raw.x - cal.cx, dy = raw.y - cal.cy;
  cal.rx = Math.max(cal.rx, Math.abs(dx));
  cal.ry = Math.max(cal.ry, Math.abs(dy));
  return { x: Math.max(-1, Math.min(1, dx / cal.rx)), y: Math.max(-1, Math.min(1, dy / cal.ry)) };
};

// Quaternion helpers (w, x, y, z arrays) — allocation-free in the per-sample path
const qNormalize = (q) => {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  q[0] /= n; q[1] /= n; q[2] /= n; q[3] /= n;
};
// Rotation taking unit vector a onto unit vector b
const qFromUnitVectors = (a, b, out) => {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) { out[0] = 0; out[1] = 1; out[2] = 0; out[3] = 0; return out; }
  out[0] = 1 + d;
  out[1] = a[1] * b[2] - a[2] * b[1];
  out[2] = a[2] * b[0] - a[0] * b[2];
  out[3] = a[0] * b[1] - a[1] * b[0];
  qNormalize(out);
  return out;
};
// Device → earth quaternion (earth: x east, y north, z up; device: the phone's axes) →
// deviceorientation angles: R = Rz(alpha)·Rx(beta)·Ry(gamma) (THREE's 'ZXY' Euler), degrees
const DEG = 180 / Math.PI;
const qToDeviceOrientation = (q, out) => {
  const [w, x, y, z] = q;
  const m21 = 2 * (y * z + w * x);
  const beta = Math.asin(Math.max(-1, Math.min(1, m21)));
  let alpha, gamma;
  if (Math.abs(m21) < 0.9999999) {
    const m20 = 2 * (x * z - w * y), m22 = 1 - 2 * (x * x + y * y);
    const m01 = 2 * (x * y - w * z), m11 = 1 - 2 * (x * x + z * z);
    gamma = Math.atan2(-m20, m22);
    alpha = Math.atan2(-m01, m11);
  } else {
    const m10 = 2 * (x * y + w * z), m00 = 1 - 2 * (y * y + z * z);
    gamma = 0;
    alpha = Math.atan2(m10, m00);
  }
  out.alpha = ((alpha * DEG) + 360) % 360;
  out.beta = beta * DEG;
  out.gamma = gamma * DEG;
  return out;
};

// The controller's IMU axes → the phone frame. Nintendo's unified frame (Pro / Joy-Con L laid
// face up, shoulders away): +X toward the shoulder end, +Y left, +Z out of the face; the Joy-Con
// (R)'s chip is turned round X (Y and Z read reversed). The phone frame (x right of the screen,
// y its top, z out of the screen) with "screen" = the button face and "top" = the shoulder end:
// held straight up, buttons toward you, is the phone held straight up, screen toward you.
const toPhoneFrame = (kind, v, out) => {
  const X = v[0];
  let Y = v[1], Z = v[2];
  if (kind === 'joyconR') { Y = -Y; Z = -Z; }
  out[0] = -Y; out[1] = X; out[2] = Z;
  return out;
};

const KIND_LABEL = { joyconL: 'Joy-Con (L)', joyconR: 'Joy-Con (R)', pro: 'Pro Controller' };

// One Switch controller opened over WebHID
const createSwitchDevice = (device, onUpdate) => {
  const kind = device.productId === PID_JOYCON_L ? 'joyconL'
    : device.productId === PID_JOYCON_R ? 'joyconR' : 'pro';
  const st = {
    device, kind,
    name: device.productName || KIND_LABEL[kind],
    open: false,
    imu: false,            // motion data seen
    noImu: false,          // gave up waiting for it
    reports: 0,
    counter: 0,
    // fusion
    q: [1, 0, 0, 0],
    qInit: false,
    bias: [0, 0, 0],
    biasSet: false,
    gyroEma: [0, 0, 0],
    stillFor: 0,
    accelUnit: 1,
    sampleDt: SAMPLE_DT_DEFAULT,
    lastReportAt: 0,
    orient: { alpha: 0, beta: 90, gamma: 0 },
    // input
    buttons: { r: 0, s: 0, l: 0 },
    stickL: makeStickCal(),
    stickR: makeStickCal(),
    sticks: { lx: 0, ly: 0, rx: 0, ry: 0 },
    rumbleTimer: null,
    // IMU calibration (per axis, the controller's own axes): rad/s per LSB, zero-rate offset, G per LSB
    cal: { gScale: [GYRO_RAD_PER_LSB, GYRO_RAD_PER_LSB, GYRO_RAD_PER_LSB], gOff: [0, 0, 0], aScale: [ACCEL_G_PER_LSB, ACCEL_G_PER_LSB, ACCEL_G_PER_LSB], factory: false },
  };
  const replyWaiters = new Set(); // subcommand replies (report 0x21) waited on
  const scratch = { a: [0, 0, 0], g: [0, 0, 0], pa: [0, 0, 0], pg: [0, 0, 0], up: [0, 0, 1], qi: [1, 0, 0, 0] };

  const send = async (reportId, bytes) => {
    try { await device.sendReport(reportId, new Uint8Array(bytes)); return true; } catch (_) { return false; }
  };
  const subcommand = (id, args = [], rumble = NEUTRAL_RUMBLE) => {
    st.counter = (st.counter + 1) & 0x0f;
    return send(0x01, [st.counter, ...rumble, ...rumble, id, ...args]);
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  // Mahony update for one sample (phone-frame accel in G, gyro in rad/s)
  const fuse = (a, g, dt) => {
    const q = st.q;
    const an = Math.hypot(a[0], a[1], a[2]);
    if (!st.qInit) {
      if (an < 0.2) return;
      const u = scratch.pa; u[0] = a[0] / an; u[1] = a[1] / an; u[2] = a[2] / an;
      qFromUnitVectors(u, scratch.up, q);
      st.accelUnit = an;
      st.qInit = true;
      return;
    }
    // Bias: learned while held still (gyro steady near its running mean, gravity alone)
    const k = Math.min(1, dt / 0.2);
    let steady = Math.abs(an / st.accelUnit - 1) < 0.05;
    for (let i = 0; i < 3; i++) {
      st.gyroEma[i] += (g[i] - st.gyroEma[i]) * k;
      if (Math.abs(g[i] - st.gyroEma[i]) > STILL_GYRO_RAD) steady = false;
    }
    st.stillFor = steady ? st.stillFor + dt : 0;
    if (st.stillFor > STILL_FOR_S) {
      const b = st.biasSet ? Math.min(1, dt * BIAS_RATE) : 1;
      for (let i = 0; i < 3; i++) st.bias[i] += (st.gyroEma[i] - st.bias[i]) * b;
      st.biasSet = true;
      st.accelUnit += (an - st.accelUnit) * Math.min(1, dt);
    }
    let gx = g[0] - st.bias[0], gy = g[1] - st.bias[1], gz = g[2] - st.bias[2];
    // Gravity correction: estimated "up" in the device frame vs the accelerometer's
    if (an > 0 && Math.abs(an / st.accelUnit - 1) < FUSION_ACCEL_GATE) {
      const ax = a[0] / an, ay = a[1] / an, az = a[2] / an;
      const [w, x, y, z] = q;
      const vx = 2 * (x * z - w * y), vy = 2 * (w * x + y * z), vz = w * w - x * x - y * y + z * z;
      gx += FUSION_KP * (ay * vz - az * vy);
      gy += FUSION_KP * (az * vx - ax * vz);
      gz += FUSION_KP * (ax * vy - ay * vx);
    }
    // q += ½ q ⊗ (0, ω) dt
    const hx = gx * dt * 0.5, hy = gy * dt * 0.5, hz = gz * dt * 0.5;
    const [w, x, y, z] = q;
    q[0] = w - x * hx - y * hy - z * hz;
    q[1] = x + w * hx + y * hz - z * hy;
    q[2] = y + w * hy - x * hz + z * hx;
    q[3] = z + w * hz + x * hy - y * hx;
    qNormalize(q);
  };

  // SPI flash read (subcommand 0x10) → the bytes, or null if no answer (a clone)
  const readSpi = (addr, len) => new Promise((resolve) => {
    const w = (d) => {
      // (reply without the report id: [12] ack, [13] subcommand, [14..17] address, [18] length, [19..] data)
      if (d.length < 19 + len || d[13] !== 0x10) return;
      if ((d[14] | (d[15] << 8) | (d[16] << 16) | (d[17] << 24)) !== addr) return;
      clearTimeout(timer);
      replyWaiters.delete(w);
      resolve(d.slice(19, 19 + len));
    };
    const timer = setTimeout(() => { replyWaiters.delete(w); resolve(null); }, SPI_REPLY_MS);
    replyWaiters.add(w);
    void subcommand(0x10, [addr & 0xff, (addr >> 8) & 0xff, (addr >> 16) & 0xff, (addr >>> 24) & 0xff, len]);
  });
  // Factory (+ user) IMU calibration → st.cal (SDL's formulas: scale = 936 dps / (sens − origin),
  // 4 G / (sens − origin); the gyro origin is its zero-rate offset)
  const readImuCal = async () => {
    const fac = (await readSpi(SPI_IMU_FACTORY, 24)) || (await readSpi(SPI_IMU_FACTORY, 24));
    if (!fac) return;
    const i16 = (b, o) => { const v = b[o] | (b[o + 1] << 8); return v > 0x7fff ? v - 0x10000 : v; };
    const aOrig = [i16(fac, 0), i16(fac, 2), i16(fac, 4)];
    const aSens = [i16(fac, 6), i16(fac, 8), i16(fac, 10)];
    const gOrig = [i16(fac, 12), i16(fac, 14), i16(fac, 16)];
    const gSens = [i16(fac, 18), i16(fac, 20), i16(fac, 22)];
    const usr = await readSpi(SPI_IMU_USER, 26);
    if (usr && (usr[0] | (usr[1] << 8)) === 0xa1b2) {
      for (let i = 0; i < 3; i++) { aOrig[i] = i16(usr, 2 + i * 2); gOrig[i] = i16(usr, 14 + i * 2); }
    }
    const cal = st.cal;
    for (let i = 0; i < 3; i++) {
      const gd = gSens[i] - gOrig[i], ad = aSens[i] - aOrig[i];
      // (blank or nonsense flash: keep the nominal values for that axis)
      if (gd > 9000 && gd < 18000 && Math.abs(gOrig[i]) < 1500) {
        cal.gScale[i] = ((936 / gd) * Math.PI) / 180;
        cal.gOff[i] = gOrig[i];
        cal.factory = true;
      }
      if (ad > 10000 && ad < 24000) cal.aScale[i] = 4 / ad;
    }
  };

  const onReport = (e) => {
    if (e.reportId === 0x21) {
      if (replyWaiters.size) {
        const r = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
        for (const w of Array.from(replyWaiters)) w(r);
      }
      return;
    }
    if (e.reportId !== 0x30) return;
    const d = new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength);
    if (d.length < 48) return;
    st.reports++;
    // Buttons: [2] right side, [3] shared, [4] left side; sticks [5..7] left, [8..10] right
    st.buttons.r = d[2]; st.buttons.s = d[3]; st.buttons.l = d[4];
    const L = normStick(st.stickL, unpackStick(d, 5));
    const R = normStick(st.stickR, unpackStick(d, 8));
    st.sticks.lx = L.x; st.sticks.ly = L.y; st.sticks.rx = R.x; st.sticks.ry = R.y;
    // IMU: 3 samples × (accel xyz, gyro xyz) int16 LE from [12]
    const now = performance.now();
    if (st.lastReportAt) {
      const per = (now - st.lastReportAt) / 3000;
      if (per > 0.001 && per < 0.02) st.sampleDt += (per - st.sampleDt) * 0.05;
    }
    st.lastReportAt = now;
    const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const { gScale, gOff, aScale } = st.cal;
    let any = false;
    for (let s = 0; s < 3; s++) {
      const o = 12 + s * 12;
      for (let i = 0; i < 3; i++) {
        const ar = view.getInt16(o + i * 2, true), gr = view.getInt16(o + 6 + i * 2, true);
        if (ar || gr) any = true;
        scratch.a[i] = ar * aScale[i];
        scratch.g[i] = (gr - gOff[i]) * gScale[i];
      }
      if (!any) continue;
      toPhoneFrame(kind, scratch.a, scratch.pa);
      toPhoneFrame(kind, scratch.g, scratch.pg);
      fuse(scratch.pa, scratch.pg, st.sampleDt);
    }
    if (any && !st.imu) { st.imu = true; st.noImu = false; }
    if (st.imu && st.qInit) qToDeviceOrientation(st.q, st.orient);
    onUpdate(st);
  };

  const open = async () => {
    if (!device.opened) await device.open();
    device.addEventListener('inputreport', onReport);
    st.open = true;
    // (a Pro Controller on USB: handshake + "HID only" so it doesn't time out — Bluetooth refuses these, harmlessly)
    await send(0x80, [0x02]);
    await send(0x80, [0x04]);
    await subcommand(0x03, [0x30]); await wait(40);   // full report mode
    await readImuCal();                               // (before the IMU is on: no fusion on nominal values)
    await subcommand(0x40, [0x01]); await wait(40);   // IMU on
    await subcommand(0x48, [0x01]); await wait(40);   // vibration on
    await subcommand(0x30, [kind === 'joyconR' ? 0x02 : 0x01]); // player light
    setTimeout(async () => {
      if (!st.open || st.imu) return;
      // One more try (some clones miss the first), then sticks / buttons only
      await subcommand(0x03, [0x30]); await wait(40);
      await subcommand(0x40, [0x01]);
      setTimeout(() => { if (st.open && !st.imu) { st.noImu = true; onUpdate(st); } }, NO_IMU_AFTER_MS);
    }, NO_IMU_AFTER_MS);
  };
  const close = async () => {
    st.open = false;
    clearTimeout(st.rumbleTimer);
    replyWaiters.clear();
    device.removeEventListener('inputreport', onReport);
    try { await device.close(); } catch (_) { /* gone already */ }
  };
  // pattern: ms on / off / on… (like navigator.vibrate); amp 0…1 (0: none)
  const rumble = (pattern, amp) => {
    if (!st.open || !(amp > 0)) return;
    clearTimeout(st.rumbleTimer);
    const on = encodeRumble(RUMBLE_HI_HZ, RUMBLE_LO_HZ, amp);
    let i = 0;
    const step = () => {
      if (!st.open) return;
      if (i >= pattern.length) { void sendRumble(NEUTRAL_RUMBLE); return; }
      void sendRumble(i % 2 === 0 ? on : NEUTRAL_RUMBLE);
      st.rumbleTimer = setTimeout(step, Math.max(10, pattern[i++]));
    };
    step();
  };
  const sendRumble = (side) => {
    st.counter = (st.counter + 1) & 0x0f;
    return send(0x10, [st.counter, ...side, ...side]);
  };
  return { st, open, close, rumble };
};

// Raw Switch bits → logical buttons (Nintendo names; a = right face, b = bottom, x = top, y = left)
const switchButtons = (st, out) => {
  const { r, s, l } = st.buttons;
  out.y ||= !!(r & 0x01); out.x ||= !!(r & 0x02); out.b ||= !!(r & 0x04); out.a ||= !!(r & 0x08);
  out.r ||= !!(r & 0x40); out.zr ||= !!(r & 0x80);
  out.minus ||= !!(s & 0x01); out.plus ||= !!(s & 0x02); out.rs ||= !!(s & 0x04); out.ls ||= !!(s & 0x08);
  out.home ||= !!(s & 0x10); out.capture ||= !!(s & 0x20);
  out.down ||= !!(l & 0x01); out.up ||= !!(l & 0x02); out.right ||= !!(l & 0x04); out.left ||= !!(l & 0x08);
  out.l ||= !!(l & 0x40); out.zl ||= !!(l & 0x80);
  out.sl ||= !!((r | l) & 0x20); out.sr ||= !!((r | l) & 0x10);
};
// A Joy-Con (L) on its own: its buttons stand in for the right-hand ones (ZL = the Block
// button, the arrows = the face buttons, − = +)
const loneLeftButtons = (b) => {
  b.zr ||= b.zl; b.r ||= b.l; b.zl = false; b.l = false;
  b.a ||= b.right; b.b ||= b.down; b.x ||= b.up; b.y ||= b.left;
  b.right = b.down = b.up = b.left = false;
  b.plus ||= b.minus; b.minus = false;
};
// Gamepad API standard mapping (positional: 0 = bottom face) → logical buttons. A Nintendo pad
// (Pro Controller / Joy-Con through the Gamepad API) by position — its A is the right face; any
// other pad (Xbox, PlayStation, generic) by the labels on it: A / ✕ is the bottom face, so the
// button that says A is the one that interacts / picks (B / ◯ jumps, X / ▢ shield, Y / △ bubble)
const STD_MAP = ['b', 'a', 'y', 'x', 'l', 'r', 'zl', 'zr', 'minus', 'plus', 'ls', 'rs', 'up', 'down', 'left', 'right', 'home', 'capture'];
const LABEL_MAP = ['a', 'b', 'x', 'y', ...STD_MAP.slice(4)];
const isNintendoPad = (p) => /057e|nintendo|joy-con|pro controller/i.test(p.id || '');
// The fishing reel (the line out, time to reel in): either stick cranked round winds it — the
// radians it turns (either way), while pushed past this
const REEL_STICK_MIN = 0.5;
const REEL_MAX_STEP = Math.PI / 2; // (a bigger jump in a frame: the stick flicked across — not a turn)

export const gameControllerHidSupported = () => typeof navigator !== 'undefined' && !!navigator.hid;

export function createGameController(ctx) {
  const devices = new Map(); // HIDDevice → switch device
  let rafId = 0;
  let statusAt = 0;
  let status = {};
  let gyroSource = null;     // the switch device driving the sword
  const prev = {};           // last frame's logical buttons
  const cur = {};
  let barPress = null;       // the Block button's mode while held
  let holdBow = false, holdBomb = null, holdAux = null;
  let stickSword = false;    // no gyro: L / L1 held — the right stick moves the sword
  const nav = { dir: null, nextAt: 0 };
  let lastJoy = false, lastLook = false;
  const crank = { l: null, r: null }; // each stick's last angle while cranking the reel (null: not)

  const emit = () => ctx.onChange?.();

  // ── WebHID ───────────────────────────────────────────────────────────────
  const addHid = async (device) => {
    if (devices.has(device)) return;
    const sw = createSwitchDevice(device, onSwitchUpdate);
    devices.set(device, sw);
    try {
      await sw.open();
    } catch (err) {
      devices.delete(device);
      console.warn('[controller] could not open', device.productName, err);
      emit();
      return;
    }
    ensureLoop();
    emit();
  };
  const removeHid = async (device) => {
    const sw = devices.get(device);
    if (!sw) return;
    devices.delete(device);
    await sw.close();
    if (gyroSource === sw) { gyroSource = null; pickGyroSource(); }
    emit();
  };
  // Sword gyro from (in order) a Joy-Con (R), a Pro Controller, a Joy-Con (L)
  const GYRO_PRIORITY = { joyconR: 0, pro: 1, joyconL: 2 };
  const pickGyroSource = () => {
    let best = null;
    for (const sw of devices.values()) {
      if (!sw.st.imu || !sw.st.qInit) continue;
      if (!best || GYRO_PRIORITY[sw.st.kind] < GYRO_PRIORITY[best.st.kind]) best = sw;
    }
    if (best !== gyroSource) {
      gyroSource = best;
      // (a different controller is the sword now — the first one, or a Joy-Con (R) added to an
      // (L): its pose isn't the old one's, so it's calibrated afresh)
      ctx.gyroAttached?.(!!best, !!best);
      emit();
    }
  };
  function onSwitchUpdate(st) {
    if (!gyroSource || (st.imu && st.qInit && GYRO_PRIORITY[st.kind] < GYRO_PRIORITY[gyroSource.st.kind])) pickGyroSource();
    if (st.noImu) emit();
    if (gyroSource?.st === st) ctx.setGyro?.(st.orient.alpha, st.orient.beta, st.orient.gamma);
  }

  // One Joy-Con connected without its partner: the one to add ('joyconL' / 'joyconR'), else
  // null. (The browser's picker takes one device at a time, and each Joy-Con is its own
  // Bluetooth device — so the pair is connected in two goes.)
  const partnerNeeded = () => {
    let l = false, r = false, other = false;
    for (const sw of devices.values()) {
      if (!sw.st.open) continue;
      if (sw.st.kind === 'joyconL') l = true;
      else if (sw.st.kind === 'joyconR') r = true;
      else other = true;
    }
    if (other || l === r) return null;
    return l ? 'joyconR' : 'joyconL';
  };
  const connectHid = async () => {
    if (!gameControllerHidSupported()) return { ok: false, reason: 'unsupported' };
    const partner = partnerNeeded();
    let picked;
    try {
      picked = await navigator.hid.requestDevice({
        filters: partner ? [{ vendorId: NINTENDO_VID, productId: partner === 'joyconR' ? PID_JOYCON_R : PID_JOYCON_L }] : HID_FILTERS,
      });
    } catch (err) {
      return { ok: false, reason: 'cancelled' };
    }
    if (!picked?.length) return { ok: false, reason: 'cancelled' };
    for (const d of picked) await addHid(d);
    return { ok: true };
  };

  if (gameControllerHidSupported()) {
    // Controllers allowed before: opened again by themselves (on load and when they come back)
    navigator.hid.getDevices().then((list) => list.forEach((d) => void addHid(d))).catch(() => {});
    navigator.hid.addEventListener('connect', (e) => void addHid(e.device));
    navigator.hid.addEventListener('disconnect', (e) => void removeHid(e.device));
  }
  window.addEventListener('gamepadconnected', () => { ensureLoop(); emit(); });
  window.addEventListener('gamepaddisconnected', () => emit());

  // ── Polling: sticks + buttons from every source, merged ─────────────────
  const gamepads = () => {
    const pads = navigator.getGamepads?.() || [];
    // (a Switch controller opened over WebHID shows up here too: skip it while its HID reports come in)
    let hidOpen = false;
    for (const sw of devices.values()) if (sw.st.reports > 0) hidOpen = true;
    return Array.from(pads).filter((p) => p && p.connected && !(hidOpen && /057e/i.test(p.id)));
  };
  const read = () => {
    for (const k in cur) cur[k] = false;
    let lx = 0, ly = 0, rx = 0, ry = 0;
    let hasLeft = false;
    const sws = Array.from(devices.values()).filter((sw) => sw.st.open && sw.st.reports > 0);
    const hasL = sws.some((sw) => sw.st.kind === 'joyconL');
    const hasR = sws.some((sw) => sw.st.kind === 'joyconR');
    for (const sw of sws) {
      const s = sw.st;
      const b = {};
      switchButtons(s, b);
      if (s.kind === 'joyconL' && !hasR) loneLeftButtons(b);
      for (const k in b) cur[k] ||= b[k];
      if (s.kind === 'pro') { lx = s.sticks.lx; ly = s.sticks.ly; rx = s.sticks.rx; ry = s.sticks.ry; hasLeft = true; }
      else if (s.kind === 'joyconL') { lx = s.sticks.lx; ly = s.sticks.ly; hasLeft = true; }
      else if (s.kind === 'joyconR') {
        // (with a Joy-Con (L) too, its stick turns the camera; alone it walks)
        if (hasL) { rx = s.sticks.rx; ry = s.sticks.ry; } else if (!hasLeft) { lx = s.sticks.rx; ly = s.sticks.ry; }
      }
    }
    for (const p of gamepads()) {
      const map = isNintendoPad(p) ? STD_MAP : LABEL_MAP;
      p.buttons.forEach((btn, i) => { if (btn?.pressed && map[i]) cur[map[i]] = true; });
      const ax = p.axes;
      if (Math.hypot(ax[0] || 0, ax[1] || 0) > Math.hypot(lx, ly)) { lx = ax[0] || 0; ly = -(ax[1] || 0); }
      if (Math.hypot(ax[2] || 0, ax[3] || 0) > Math.hypot(rx, ry)) { rx = ax[2] || 0; ry = -(ax[3] || 0); }
    }
    return { lx, ly, rx, ry };
  };
  const pressed = (k) => cur[k] && !prev[k];
  const released = (k) => !cur[k] && prev[k];
  const dz = (x, y) => {
    const m = Math.hypot(x, y);
    if (m < STICK_DEADZONE) return 0;
    return Math.min(1, (m - STICK_DEADZONE) / (1 - STICK_DEADZONE));
  };

  // The Block button: what the phone's bar does for this status — but never interact (A does
  // that): with nothing in hand it does nothing, else it blocks
  const barModeFor = (s) => {
    if (s.heldBar === 'water') return 'water';
    if (s.equipped === 'none') return null;
    if (s.interactMode) return 'block';
    if (s.blockOnly) return 'block';
    if (s.equipped === 'shield') return s.wandShieldHeld ? 'shield' : 'sword';
    if (s.equipped === 'magic_wand' && s.hasShield) return 'shield';
    return 'block';
  };
  const pressBar = () => {
    if (barPress) return;
    const mode = barModeFor(status);
    if (!mode) return;
    barPress = mode;
    if (mode === 'block') ctx.setBlocking?.(true);
    else if (mode === 'sword') ctx.action('shield');
    else if (mode === 'shield') ctx.action('wandShieldDown');
    else if (mode === 'water') ctx.action('heldDown');
  };
  const releaseBar = () => {
    const mode = barPress;
    barPress = null;
    ctx.setBlocking?.(false);
    if (mode === 'shield') ctx.action('wandShieldUp');
    if (mode === 'water') ctx.action('heldUp');
  };
  const releaseAll = () => {
    if (barPress) releaseBar();
    if (holdBow) { holdBow = false; ctx.action('bowUp'); }
    if (holdBomb) { holdBomb = null; ctx.action('bombUp'); }
    if (holdAux) { ctx.action(holdAux); holdAux = null; }
    if (lastJoy) { ctx.joystick?.(0, 0); lastJoy = false; }
    if (lastLook) { ctx.look?.(0, 0); lastLook = false; }
    if (stickSword) { stickSword = false; ctx.virtualRelease?.(); }
  };

  const navDir = (s) => {
    if (cur.up || s.ly > 0.6) return 'navUp';
    if (cur.down || s.ly < -0.6) return 'navDown';
    if (cur.left || s.lx < -0.6) return 'navLeft';
    if (cur.right || s.lx > 0.6) return 'navRight';
    return null;
  };

  const tick = () => {
    rafId = 0;
    const now = performance.now();
    const anyPad = devices.size > 0 || gamepads().length > 0;
    if (!anyPad) { releaseAll(); for (const k in prev) prev[k] = false; return; }
    rafId = requestAnimationFrame(tick);
    const s = read();
    if (now - statusAt > STATUS_POLL_MS) { status = ctx.status?.() || {}; statusAt = now; }

    // Recalibrate: Home / Capture / right-stick click (any mode, menus too)
    if (pressed('home') || pressed('capture') || pressed('rs')) recalibrate();

    if (status.nav) {
      // A menu on screen: the d-pad / stick move its highlight, A picks, B / + close it
      if (barPress || holdBow || holdBomb || holdAux || lastJoy || lastLook || stickSword) releaseAll();
      const dir = navDir(s);
      if (dir && (dir !== nav.dir || now >= nav.nextAt)) {
        ctx.action(dir);
        nav.nextAt = now + (dir !== nav.dir ? NAV_REPEAT_DELAY_MS : NAV_REPEAT_MS);
      }
      nav.dir = dir;
      if (pressed('a')) { ctx.action('navSelect'); statusAt = 0; }
      if (pressed('b') || pressed('plus')) { ctx.action('navExit'); statusAt = 0; }
      Object.assign(prev, cur);
      return;
    }
    nav.dir = null;

    // The fishing reel up (Town / Story / the sea start — a worn-out fish, or a speared one under
    // water): the sticks crank it instead of moving / looking, as the phone's reel takes its joystick's place
    if (status.reelMode && status.reelShow) {
      if (lastJoy) { ctx.joystick?.(0, 0); lastJoy = false; }
      if (lastLook) { ctx.look?.(0, 0); lastLook = false; }
      if (stickSword) { stickSword = false; ctx.virtualRelease?.(); }
      const turned = crankStep('l', s.lx, s.ly) + crankStep('r', s.rx, s.ry);
      if (turned > 0) ctx.reel?.(turned);
      buttons(now);
      return;
    }
    crank.l = crank.r = null;

    // Move (left stick) / camera (right stick)
    const mf = dz(s.lx, s.ly);
    if (mf > 0) { ctx.joystick?.(Math.atan2(s.ly, s.lx), mf); lastJoy = true; }
    else if (lastJoy) { ctx.joystick?.(0, 0); lastJoy = false; }
    // No gyro (none on the controller, no phone / this device): L / L1 held turns the right
    // stick into the sword's motion (the virtual gyro); the bomb moves to R
    const noGyro = !gyroSource && !ctx.otherGyro?.();
    const wantStickSword = noGyro && cur.l;
    if (wantStickSword) {
      const sf = dz(s.rx, s.ry);
      const m = Math.hypot(s.rx, s.ry);
      const sx = sf > 0 ? (s.rx / m) * sf : 0, sy = sf > 0 ? (s.ry / m) * sf : 0;
      stickSword = ctx.virtualStick?.(sx, sy) !== false;
      if (lastLook) { ctx.look?.(0, 0); lastLook = false; }
    } else {
      if (stickSword) { stickSword = false; ctx.virtualRelease?.(); }
      const lf = dz(s.rx, s.ry);
      if (lf > 0) { const m = Math.hypot(s.rx, s.ry); ctx.look?.((s.rx / m) * lf, (s.ry / m) * lf); lastLook = true; }
      else if (lastLook) { ctx.look?.(0, 0); lastLook = false; }
    }
    buttons(now);
  };
  // A stick's turn since last frame (radians, either way) while it's pushed out
  const crankStep = (k, x, y) => {
    if (Math.hypot(x, y) < REEL_STICK_MIN) { crank[k] = null; return 0; }
    const a = Math.atan2(y, x);
    const last = crank[k];
    crank[k] = a;
    if (last === null) return 0;
    let d = a - last;
    if (d > Math.PI) d -= Math.PI * 2;
    else if (d < -Math.PI) d += Math.PI * 2;
    d = Math.abs(d);
    return d > REEL_MAX_STEP ? 0 : d;
  };
  const buttons = (now) => {
    const noGyro = !gyroSource && !ctx.otherGyro?.();
    // ZR: the Block bar (block / shield… for what's in hand — not interact: that's A)
    if (pressed('zr')) { status = ctx.status?.() || status; statusAt = now; pressBar(); }
    if (released('zr') && barPress) releaseBar();
    // A: interact (Okay / Talk / Shop…), B: jump
    if (pressed('a')) { ctx.action('interact'); statusAt = 0; }
    if (pressed('b')) ctx.action('jump');
    // ZL: the bow (held draws, let go looses); L: a bomb (held aims, let go throws) — with no
    // gyro, L moves the sword and R is the bomb
    if (pressed('zl')) { holdBow = true; ctx.action('bowDown'); }
    if (released('zl') && holdBow) { holdBow = false; ctx.action('bowUp'); }
    if (pressed('l') && !noGyro && !holdBomb) { holdBomb = 'l'; ctx.action('bombDown'); }
    if (released('l') && holdBomb === 'l') { holdBomb = null; ctx.action('bombUp'); }
    // R: held — dive (Town, swimming) / boost (on the broom)
    // (no gyro: otherwise R is the bomb)
    if (pressed('r')) {
      const aux = status.canDive ? 'dive' : status.onBroom ? 'boost' : null;
      if (aux) { ctx.action(aux + 'Down'); holdAux = aux + 'Up'; }
      else if (noGyro && !holdBomb) { holdBomb = 'r'; ctx.action('bombDown'); }
    }
    if (released('r') && holdAux) { ctx.action(holdAux); holdAux = null; }
    if (released('r') && holdBomb === 'r') { holdBomb = null; ctx.action('bombUp'); }
    // X: shield, Y: bubble
    if (pressed('x')) ctx.action('shield');
    if (pressed('y')) ctx.action('bubble');
    // D-pad = the weapon wheel's directions: ◀ sword / hands, ▲ wand, ▶ rod, ▼ broom — but with
    // two or more options on screen (Town / Story: a talk's answers, the interact buttons) ▲ ▼
    // move the arrow between them and A picks it
    const picking = (status.options?.length ?? 0) >= 2;
    if (pressed('left')) ctx.action('sword');
    if (pressed('up')) { ctx.action(picking ? 'optPrev' : 'wand'); if (picking) statusAt = 0; }
    if (pressed('right')) ctx.action('rod');
    if (pressed('down')) { ctx.action(picking ? 'optNext' : 'broom'); if (picking) statusAt = 0; }
    // +: settings, −: Town's book
    if (pressed('plus')) { ctx.action('settings'); statusAt = 0; }
    if (pressed('minus')) { ctx.action('book'); statusAt = 0; }
    Object.assign(prev, cur);
  };
  function ensureLoop() {
    if (!rafId) rafId = requestAnimationFrame(tick);
  }
  // (a pad already there when this loaded — its gamepadconnected is what loaded it: tell the UI)
  if (gamepads().length) { ensureLoop(); setTimeout(emit, 0); }

  const recalibrate = () => ctx.recalibrate?.();

  // A buzz on the controller holding the sword (or every open one); level 1…3 (PHONE_BUZZ's)
  const rumble = (pattern, level = 1) => {
    const scale = Math.max(0, Math.min(1, ctx.rumbleScale?.() ?? 1));
    const amp = (RUMBLE_AMP[Math.max(1, Math.min(3, level | 0))] ?? RUMBLE_AMP[1]) * scale;
    if (!(amp > 0.03)) return; // (Settings → Controller Vibration at / near 0: off)
    if (gyroSource) { gyroSource.rumble(pattern, amp); return; }
    for (const sw of devices.values()) sw.rumble(pattern, amp);
  };

  // What's connected, for the settings panel / popup
  const describe = () => {
    const list = [];
    for (const sw of devices.values()) {
      const s = sw.st;
      list.push({
        name: s.name,
        kind: s.kind,
        motion: s.imu ? 'yes' : s.noImu ? 'no' : 'waiting',
        sword: gyroSource === sw,
      });
    }
    for (const p of gamepads()) list.push({ name: p.id.replace(/\s*\(.*\)\s*$/, '') || 'Gamepad', kind: 'gamepad', motion: 'no', sword: false });
    return list;
  };

  return {
    connectHid,
    // (a lone Joy-Con: the label of the one to add — 'Joy-Con (R)' — else null)
    partnerNeeded: () => { const p = partnerNeeded(); return p ? KIND_LABEL[p] : null; },
    hidSupported: gameControllerHidSupported(),
    hasGyro: () => !!gyroSource,
    // (no gyro: L / L1 + the right stick is moving the sword now)
    stickSword: () => stickSword,
    describe,
    rumble,
    debug: () => ({ devices: Array.from(devices.values()).map((d) => d.st), gyroSource: gyroSource?.st ?? null, status, cur }),
  };
}
