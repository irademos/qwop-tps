// House colours: map models' `tint_*` materials (house.glb: tint_first_floor, tint_second_floor,
// tint_roof) painted per placed house from HOUSE_SCHEMES — each house its own scheme, in the
// order the map places them (one scheme each for up to HOUSE_SCHEMES.length houses). Done when the
// map loads, before the art-style pass (so the colours get the same grade as everything else);
// every placed house gets its own copies of those materials.

const COLOURS = {
  cobalt: '#165DA8',
  sky: '#50B2E8',
  marigold: '#F2AE30',
  terracotta: '#EA7937',
  lime: '#9CD643',
  turquoise: '#2AB7A9',
  blush: '#F4B6C2',
  periwinkle: '#9B9CE0',
  sandstone: '#C6A488',
  chalk: '#EDEFF2',
};
// Ground floor / upper storey / roof; any other tint_* material gets `trim`
export const HOUSE_SCHEMES = [
  { first: 'cobalt', second: 'chalk', roof: 'terracotta' },
  { first: 'marigold', second: 'chalk', roof: 'cobalt' },
  { first: 'turquoise', second: 'chalk', roof: 'terracotta' },
  { first: 'blush', second: 'chalk', roof: 'sandstone' },
  { first: 'sky', second: 'chalk', roof: 'terracotta' },
  { first: 'terracotta', second: 'sandstone', roof: 'cobalt' },
  { first: 'periwinkle', second: 'chalk', roof: 'sandstone' },
  { first: 'lime', second: 'chalk', roof: 'terracotta' },
].map((s) => ({ ...s, trim: 'chalk' }));

const partOf = (name) => {
  const n = name.toLowerCase();
  if (n.includes('roof')) return 'roof';
  if (n.includes('first') || n.includes('ground') || n.includes('lower')) return 'first';
  if (n.includes('second') || n.includes('upper')) return 'second';
  return 'trim';
};

/** Paints the tint_* materials of every placed object in a loaded map group. */
export function tintMapHouses(mapGroup) {
  const placed = [];
  const visit = (o) => {
    if (o.userData?.mapObject) { placed.push(o); return; }
    o.children.forEach(visit);
  };
  visit(mapGroup);
  let n = 0;
  for (const obj of placed) {
    const copies = new Map();   // (the object's own material per shared one)
    obj.traverse((m) => {
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (!mats.some((mat) => mat?.name?.startsWith('tint_'))) return;
      const scheme = HOUSE_SCHEMES[n % HOUSE_SCHEMES.length];
      const swap = (mat) => {
        if (!mat?.name?.startsWith('tint_')) return mat;
        if (!copies.has(mat)) {
          const copy = mat.clone();
          copy.color.set(COLOURS[scheme[partOf(mat.name.slice(5))]]);
          copies.set(mat, copy);
        }
        return copies.get(mat);
      };
      m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
    });
    if (copies.size) n += 1;
  }
  return n;
}
