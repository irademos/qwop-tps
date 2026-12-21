// Town: the raid alarm. A post by the jail's door with a red beacon on top: for the last
// ALARM_LEAD_S (real seconds) before tonight's bandits come it flashes red (a bulb, a halo, a red
// point light over the street) and wails (ctx.playSfx('alarm') → the audio manager's 'siren'
// synth, loud near it and fainter across town), and a chip under the clock counts down
// ("Raid in 0:42"). It keeps flashing (no countdown — the clock holds) while the sheriff leads
// the player out to meet the wave; the wave / raid begun, it goes quiet.
// When the bandits come (townDefense.js / townBandits.js):
//   the sheriff will come to ask (DEFENSE_HOURS[0] on, he's there, the player has a weapon,
//   there's a gang) → the window's end (DEFENSE_HOURS[1]: the whole gang raids if he's not met);
//   otherwise → NIGHT_RAID_HOURS[0]. A shared town's client doesn't know the host's defense: the
//   raid hour.
// The point light stays in the scene (intensity 0) while Town is on, like townLights.js' slots.

import * as THREE from 'three';
import {
  ALARM_FLASH_HZ, ALARM_LEAD_S, ALARM_LIGHT, ALARM_SIREN_EVERY_S, DEFENSE_HOURS, NIGHT_RAID_HOURS, realSecsBetween,
} from './townConfig.js';

const POST_H = 3.4;        // m: the post; the beacon sits on top
const OUT_FROM_DOOR = 2.6; // m out from the jail's door…
const SIDE_OF_DOOR = 2.2;  // …and this far to its side
const CHECK_S = 0.5;       // s between looks at when the raid comes

let glowTex = null;
const glowTexture = () => {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
};

// T: the town's shared state + functions (createTownMode in townMode.js); ctx: the game
export function installTownAlarm(T, ctx) {
  let post = null;    // { group, bulb, halo, light, x, y, z }
  let checkAt = 0;
  let secsLeft = null; // real seconds to the raid (null: none coming / not counting)
  let ringing = false;
  let sirenAt = 0;
  let chip = null;

  const nightOf = () => (T.hour() >= 12 ? T.clock.day : T.clock.day - 1);

  // ── Built with the town's lights (townMode's layout step), by the jail ──
  T.addAlarm = (root) => {
    const door = T.layout?.places?.shops?.jail?.door;
    const yaw = T.layout?.places?.shops?.jail?.exitYaw ?? 0;
    if (!door) return;
    if (!post) {
      const group = new THREE.Group();
      const wood = new THREE.MeshStandardMaterial({ color: 0x5b3d22, roughness: 1, metalness: 0 });
      const metal = new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.6, metalness: 0.4 });
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, POST_H, 8), wood);
      pole.position.y = POST_H / 2;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.16, 12), metal);
      cap.position.y = POST_H + 0.08;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), new THREE.MeshBasicMaterial({ color: 0x3a0606 }));
      bulb.position.y = POST_H + 0.32;
      const lid = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.16, 12), metal);
      lid.position.y = POST_H + 0.58;
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture(), color: 0xff2020, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      halo.scale.setScalar(ALARM_LIGHT.halo);
      halo.position.y = bulb.position.y;
      halo.renderOrder = 4;
      group.add(pole, cap, bulb, lid, halo);
      const light = new THREE.PointLight(ALARM_LIGHT.color, 0, ALARM_LIGHT.distance, ALARM_LIGHT.decay);
      light.castShadow = false;
      post = { group, bulb, halo, light, x: 0, y: 0, z: 0 };
    }
    // (beside the door, out on the street: snapped to the nav grid so it's not in a wall)
    const ox = Math.sin(yaw), oz = Math.cos(yaw);
    let x = door.x + ox * OUT_FROM_DOOR + oz * SIDE_OF_DOOR;
    let z = door.z + oz * OUT_FROM_DOOR - ox * SIDE_OF_DOOR;
    const nav = T.layout.nav;
    const i = nav?.nearestWalkable?.(x, z) ?? -1;
    if (i >= 0) { x = nav.cellX(i); z = nav.cellZ(i); }
    const y = Number.isFinite(ctx.getGroundY?.(x, z)) ? ctx.getGroundY(x, z) : 0;
    post.x = x; post.y = y + POST_H + 0.32; post.z = z;
    post.group.position.set(x, y, z);
    post.light.position.set(x, post.y + 0.4, z);
    post.light.intensity = 0;
    root.add(post.group, post.light);
  };

  // ── Seconds (real time) to tonight's bandits, or null ──
  const targetMinutes = () => {
    if (T.hour() < 12) return null; // (past midnight: the raid's been and gone, or is on)
    if (T.raidNight === nightOf()) return null;
    const raidAt = NIGHT_RAID_HOURS[0] * 60;
    const windowEnd = DEFENSE_HOURS[1] * 60;
    if (!T.isHost()) return raidAt;
    const D = T.defense;
    if (D && D.night === nightOf()) {
      if (D.phase === 'seek') return windowEnd;
      if (D.phase === 'none') return raidAt;
      return null; // (lead: the clock holds; fight / won / lost / missed: on, or over)
    }
    return T.defenseWillAsk?.() ? windowEnd : raidAt;
  };
  const leading = () => T.isHost() && T.defense?.night === nightOf() && T.defense.phase === 'lead';

  T.alarmState = () => ({ ringing, secsLeft });

  T.updateAlarm = (dt, hudChip) => {
    chip = hudChip ?? chip;
    if (T.simT >= checkAt) {
      checkAt = T.simT + CHECK_S;
      const at = targetMinutes();
      const now = T.clock.minutes % 1440;
      secsLeft = at == null ? null : (at > now ? realSecsBetween(now, at) : 0);
      if (secsLeft != null && (secsLeft <= 0 || secsLeft > ALARM_LEAD_S)) secsLeft = null;
      const was = ringing;
      ringing = secsLeft != null || leading();
      if (ringing && !was) {
        sirenAt = 0;
        T.feedLine?.('🔔 The alarm! Bandits are coming tonight!');
      }
    } else if (secsLeft != null) {
      secsLeft = Math.max(0, secsLeft - dt);
    }

    // The beacon: a sharp flash ALARM_FLASH_HZ times a second, dark between
    let flash = 0;
    if (ringing) {
      const ph = (T.simT * ALARM_FLASH_HZ) % 1;
      flash = ph < 0.5 ? 1 - Math.pow(ph * 2, 3) * 0.6 : 0;
    }
    if (post) {
      post.bulb.material.color.setHex(flash > 0.3 ? 0xff2222 : 0x3a0606);
      post.halo.material.opacity = flash * ALARM_LIGHT.haloOpacity;
      post.light.intensity = T.inRoom ? 0 : flash * ALARM_LIGHT.intensity;
    }
    if (ringing && T.simT >= sirenAt) {
      sirenAt = T.simT + ALARM_SIREN_EVERY_S;
      if (post) ctx.playSfx?.('alarm', { x: post.x, y: post.y, z: post.z });
    }

    // The countdown chip under the clock
    if (chip) {
      const show = ringing;
      chip.classList.toggle('hidden', !show);
      if (show) {
        const s = Math.ceil(secsLeft ?? 0);
        const text = secsLeft != null
          ? `🔔 Raid in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
          : '🔔 Bandits coming';
        if (chip.textContent !== text) chip.textContent = text;
        chip.classList.toggle('town-alarm-flash', flash > 0.3);
      }
    }
  };

  T.resetAlarm = () => {
    ringing = false;
    secsLeft = null;
    checkAt = 0;
    if (post) { post.light.intensity = 0; post.halo.material.opacity = 0; post.bulb.material.color.setHex(0x3a0606); }
    chip?.classList.add('hidden');
  };
}
