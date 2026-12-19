// A "virtual gyro": the sword (and every gyro item — wand, rod, shield, the bow's aim, the
// broom…) moved by a stick or by dragging the mouse, for players with no motion sensor.
//
// It writes the same deviceorientation-style angles (alpha / beta / gamma, degrees) a phone
// sends into window.phoneSwordGyro, so the game's gyro code needs nothing new. The neutral pose
// is the phone held straight up, screen toward the player (alpha 0, beta 90, gamma 0) — the
// calibration pose — and the input swings it from there:
//   - sword (default): the 2D input tips the blade's top that way — right = right, "forward"
//     = toward the enemy (a stick pushed up, the mouse dragged down), back = over the shoulder;
//   - aim (a bow / shield / bomb being aimed — ctx.aimMode()): right / left turns the aim, up /
//     down tilts it (both inputs: up = up), as the phone turned / tipped would.
//
// Sources: 'pad' (a controller with no gyro: hold L2 / ZL, right stick — gameController.js) and
// 'mouse' (desktop, no device: press on the game and drag — installMouseDrag below). A real gyro
// (a phone link, Use This Device, a Switch controller's motion) always wins: ctx.realGyro().
//
// window.phoneSwordGyro.virtual = the source while it drives the sword (false otherwise).

const NEUTRAL_BETA = 90;
const SWORD_MAX_DEG = 95;        // full input: the blade this far from its rest
const AIM_YAW_MAX_DEG = 40;      // full input sideways: turned this far (the game amplifies it)
const AIM_PITCH_MAX_DEG = 25;
const FOLLOW_RATE = { pad: 22, mouse: 30 };  // 1/s — how fast the pose follows the input
const RETURN_RATE = 9;           // 1/s — back to rest once let go
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const SQRT_HALF = Math.SQRT1_2;

// Device quaternion (w, x, y, z; earth x east, y north, z up) → deviceorientation angles
// (R = Rz(alpha)·Rx(beta)·Ry(gamma)), degrees
const qToDeviceOrientation = (w, x, y, z, out) => {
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
  out.alpha = ((alpha * RAD) + 360) % 360;
  out.beta = beta * RAD;
  out.gamma = gamma * RAD;
  return out;
};

// Quaternion product a·b into out ([w, x, y, z] arrays)
const qMul = (a, b, out) => {
  const [aw, ax, ay, az] = a, [bw, bx, by, bz] = b;
  out[0] = aw * bw - ax * bx - ay * by - az * bz;
  out[1] = aw * bx + ax * bw + ay * bz - az * by;
  out[2] = aw * by - ax * bz + ay * bw + az * bx;
  out[3] = aw * bz + ax * by - ay * bx + az * bw;
  return out;
};
// Rotation about a game-frame axis (x left, y up, z forward) → the same rotation in the earth
// frame of the neutral pose (game +X = west, +Y = up, +Z = north)
const qGameAxis = (gx, gy, gz, angle, out) => {
  const len = Math.hypot(gx, gy, gz);
  if (len < 1e-9 || !angle) { out[0] = 1; out[1] = out[2] = out[3] = 0; return out; }
  const s = Math.sin(angle / 2) / len;
  out[0] = Math.cos(angle / 2);
  out[1] = -gx * s; out[2] = gz * s; out[3] = gy * s;
  return out;
};
const Q_NEUTRAL = [SQRT_HALF, SQRT_HALF, 0, 0]; // Rx(90°): straight up, screen toward the player

export function createVirtualGyro(ctx) {
  const st = {
    source: null,          // 'pad' | 'mouse' while it has (or last had) the sword
    held: false,           // input being given now
    tx: 0, ty: 0,          // target input: x right, y up (−1…1)
    fwdUp: true,           // the source's "forward" is up (a stick) or down (the mouse)
    cx: 0, cy: 0,          // the pose's input now (eased)
    lastAt: 0,
  };
  const qa = [1, 0, 0, 0], qb = [1, 0, 0, 0], qc = [1, 0, 0, 0];
  const angles = { alpha: 0, beta: NEUTRAL_BETA, gamma: 0 };
  const gyro = () => window.phoneSwordGyro;

  const writePose = () => {
    const g = gyro();
    if (!g) return;
    const x = st.cx, y = st.cy;
    if (ctx.aimMode?.()) {
      // Turn about up (right = −game Y), then tip about the right axis (up = −game X turn)
      qGameAxis(0, 1, 0, -x * AIM_YAW_MAX_DEG * DEG, qa);
      qGameAxis(1, 0, 0, -y * AIM_PITCH_MAX_DEG * DEG, qb);
      qMul(qa, qb, qc);
    } else {
      // Swing the blade's top toward (right, forward): axis = up × that direction
      const fwd = st.fwdUp ? y : -y;
      const m = Math.min(1, Math.hypot(x, fwd));
      qGameAxis(fwd, 0, x, m * SWORD_MAX_DEG * DEG, qc);
    }
    qMul(qc, Q_NEUTRAL, qa);
    qToDeviceOrientation(qa[0], qa[1], qa[2], qa[3], angles);
    g.alpha = angles.alpha; g.beta = angles.beta; g.gamma = angles.gamma;
  };

  // Whether the virtual gyro may drive the sword now (no real one)
  const free = () => !ctx.realGyro?.();
  const owns = () => !!gyro()?.virtual;

  // Take the sword: rest pose, calibrated to it (no popup — the rest is known)
  const takeOver = (source) => {
    const g = gyro();
    if (!g) return false;
    g.virtual = source;
    g.connected = true;
    st.cx = st.cy = 0;
    writePose();
    ctx.recalibrate?.();
    ctx.onTakeOver?.(source);
    return true;
  };
  const drop = () => {
    const g = gyro();
    st.source = null; st.held = false; st.tx = st.ty = st.cx = st.cy = 0;
    if (g?.virtual) {
      g.virtual = false;
      // (still connected only if a real gyro took over)
      if (!ctx.realGyro?.()) { g.connected = false; g.blocking = false; }
    }
  };

  // Input from a source: x right, y up (−1…1); forwardIsUp: a stick (up = forward), the mouse not
  const set = (source, x, y, forwardIsUp) => {
    if (!free()) return false;
    if (!owns() || !gyro()?.connected) { if (!takeOver(source)) return false; }
    st.source = source;
    gyro().virtual = source;
    st.held = true;
    st.tx = Math.max(-1, Math.min(1, x));
    st.ty = Math.max(-1, Math.min(1, y));
    st.fwdUp = !!forwardIsUp;
    return true;
  };
  // Let go: the pose eases back to rest (it keeps the sword till a real gyro comes)
  const release = (source) => {
    if (st.source !== source) return;
    st.held = false;
    st.tx = st.ty = 0;
  };

  // Per frame (from the game loop): ease toward the input, write the angles
  const update = () => {
    const now = performance.now();
    const dt = st.lastAt ? Math.min(0.1, (now - st.lastAt) / 1000) : 0;
    st.lastAt = now;
    const g = gyro();
    if (!g?.virtual) return;
    // A real gyro took over, or it was disconnected (the phone left) — let go of it
    if (!free() || !g.connected) {
      if (!free()) { g.virtual = false; st.source = null; st.held = false; st.cx = st.cy = st.tx = st.ty = 0; }
      else drop();
      return;
    }
    const rate = st.held ? (FOLLOW_RATE[st.source] ?? 22) : RETURN_RATE;
    const k = dt > 0 ? 1 - Math.exp(-rate * dt) : 0;
    st.cx += (st.tx - st.cx) * k;
    st.cy += (st.ty - st.cy) * k;
    if (!st.held && Math.abs(st.cx) < 1e-4 && Math.abs(st.cy) < 1e-4) st.cx = st.cy = 0;
    writePose();
  };

  // Recalibrate (the Okay button, Home…): back to rest at once, so rest = neutral again
  const resetPose = () => {
    if (!owns()) return;
    st.cx = st.cy = st.tx = st.ty = 0;
    writePose();
  };

  return {
    set,
    release,
    update,
    resetPose,
    drop,
    owns,
    active: () => owns() && st.held,
    source: () => (owns() ? st.source : null),
    debug: () => ({ ...st, angles: { ...angles } }),
  };
}

// ── Desktop: press on the game and drag to move the sword (no device connected) ──
// The press point is the stick's centre: dragging away from it tips the blade that way
// (DRAG_RADIUS_FRAC of the screen's short side = full input); letting go eases it back.
// A press that doesn't move past DRAG_START_PX is left as a click (the village's picks, the
// stalls…). Settings → Sword Gyro → Mouse Drag Sword turns it off (`sq:mouseSword`).
const DRAG_RADIUS_FRAC = 0.22;
const DRAG_START_PX = 6;
const MOUSE_SWORD_KEY = 'sq:mouseSword';

export const isMouseSwordEnabled = () => {
  try { return localStorage.getItem(MOUSE_SWORD_KEY) !== '0'; } catch (_) { return true; }
};
export const setMouseSwordEnabled = (on) => {
  try { localStorage.setItem(MOUSE_SWORD_KEY, on ? '1' : '0'); } catch (_) { /* ignore */ }
};

export function installMouseDrag(vg, { target, allowed }) {
  let drag = null; // { id, x0, y0, live }
  const onDown = (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || drag) return;
    if (e.target !== target || !isMouseSwordEnabled() || !allowed()) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, live: false };
  };
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.live) {
      if (Math.hypot(dx, dy) < DRAG_START_PX) return;
      if (!allowed()) { drag = null; return; }
      drag.live = true;
      document.body.classList.add('mouse-sword-drag');
    }
    const r = Math.max(80, Math.min(window.innerWidth, window.innerHeight) * DRAG_RADIUS_FRAC);
    let x = dx / r, y = -dy / r;
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    // (the mouse: dragging down swings forward — the tip goes where the pointer goes)
    if (!vg.set('mouse', x, y, false)) end();
  };
  const end = (e) => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    if (drag.live) vg.release('mouse');
    drag = null;
    document.body.classList.remove('mouse-sword-drag');
  };
  target.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('blur', () => end());
  return { dragging: () => !!drag?.live };
}
