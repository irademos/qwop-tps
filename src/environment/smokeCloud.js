// A cloud of smoke / dust: soft grey puffs that billow up and out from a spot, swell and fade.
// Town's buildings coming down (the bandits wrecking one) and going back up (its owner rebuilding
// it — townRebuild.js) happen inside one, so the swap of the building and its rubble is hidden.
//
// createSmokeCloud(parent, { x, y, z, radius, count, life, rise, color }) →
//   { update(dt) → still going?, dispose() }
//   radius: how wide the cloud spreads (m); life: [min, max] s a puff lasts; rise: m/s up

import * as THREE from 'three';

let texture = null;
const puffTexture = () => {
  if (texture) return texture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.45, 'rgba(255,255,255,0.6)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
};

const rand = (a, b) => a + Math.random() * (b - a);

export function createSmokeCloud(parent, {
  x = 0, y = 0, z = 0, radius = 3, count = 24, life = [2.4, 3.6], rise = 1.1, color = 0x8f8a84, opacity = 0.85,
} = {}) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  parent.add(group);
  const map = puffTexture();
  const puffs = [];
  for (let i = 0; i < count; i++) {
    const material = new THREE.SpriteMaterial({ map, color, transparent: true, depthWrite: false, opacity: 0 });
    const sprite = new THREE.Sprite(material);
    const a = Math.random() * Math.PI * 2;
    const d = Math.sqrt(Math.random()) * radius * 0.7;
    sprite.position.set(Math.cos(a) * d, rand(0.1, 1.2), Math.sin(a) * d);
    group.add(sprite);
    const out = rand(0.3, 1) * radius * 0.45;
    puffs.push({
      sprite,
      vx: Math.cos(a) * out, vz: Math.sin(a) * out, vy: rise * rand(0.6, 1.4),
      size0: rand(0.8, 1.4) * Math.max(1, radius * 0.45), grow: rand(1.6, 2.6),
      life: rand(life[0], life[1]), delay: rand(0, 0.35), t: 0,
      shade: rand(0.82, 1.08),
    });
    material.color.multiplyScalar(puffs[i].shade);
  }
  let done = false;
  const update = (dt) => {
    if (done) return false;
    let alive = 0;
    for (const p of puffs) {
      p.t += dt;
      const k = (p.t - p.delay) / p.life;
      if (k < 0) { alive += 1; continue; }
      if (k >= 1) { p.sprite.visible = false; continue; }
      alive += 1;
      const drag = Math.exp(-1.4 * dt);
      p.vx *= drag;
      p.vz *= drag;
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.y += p.vy * dt;
      p.sprite.position.z += p.vz * dt;
      const s = p.size0 * (1 + p.grow * Math.sqrt(k));
      p.sprite.scale.set(s, s, 1);
      // (in fast, out slowly)
      p.sprite.material.opacity = opacity * Math.min(1, k * 6) * (1 - k) * (1 - k * 0.3);
    }
    if (!alive) dispose();
    return alive > 0;
  };
  const dispose = () => {
    if (done) return;
    done = true;
    for (const p of puffs) p.sprite.material.dispose();
    group.removeFromParent();
  };
  return { update, dispose };
}
