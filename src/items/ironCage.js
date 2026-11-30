// A cage of iron bars (like the jail cell's — townRooms.js): three barred sides, a barred roof
// and a door of bars on the fourth (+Z) side, hinged at its −X end (turn `door.rotation.y`
// toward −1.9 to swing it open). Town's prisoners are kept in one — the fisher on the pirates'
// deck (townPirates.js), and anyone locked up while the jail's a ruin (townRebuild.js).
//
// buildIronCage({ size, height }) → { group, door } — size: the square's side (m); the group's
// origin is the middle of its floor

import * as THREE from 'three';

let iron = null;
export function buildIronCage({ size = 1.25, height = 2 } = {}) {
  if (!iron) iron = new THREE.MeshStandardMaterial({ color: 0x2f2f35, roughness: 0.6, metalness: 0.3 });
  const g = new THREE.Group();
  const barGeo = new THREE.CylinderGeometry(0.025, 0.025, height, 6).translate(0, height / 2, 0);
  const railGeo = new THREE.BoxGeometry(1, 0.06, 0.06);
  const h = size / 2;
  const bars = (parent, x0, z0, x1, z1, n) => {
    for (let k = 0; k <= n; k++) {
      const bar = new THREE.Mesh(barGeo, iron);
      bar.position.set(x0 + (x1 - x0) * (k / n), 0, z0 + (z1 - z0) * (k / n));
      bar.castShadow = true;
      parent.add(bar);
    }
    for (const y of [0.06, height - 0.05]) {
      const rail = new THREE.Mesh(railGeo, iron);
      rail.scale.x = Math.hypot(x1 - x0, z1 - z0);
      rail.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
      rail.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
      parent.add(rail);
    }
  };
  const n = Math.max(4, Math.round(size / 0.16));
  bars(g, -h, -h, h, -h, n);
  bars(g, -h, -h, -h, h, n);
  bars(g, h, -h, h, h, n);
  const top = new THREE.Mesh(new THREE.BoxGeometry(size, 0.05, size), iron);
  top.position.y = height;
  g.add(top);
  const door = new THREE.Group();
  door.position.set(-h, 0, h);
  bars(door, 0, 0, size, 0, n);
  g.add(door);
  return { group: g, door };
}
