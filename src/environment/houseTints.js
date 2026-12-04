// House colours: map models' `tint_*` materials (house.glb: tint_first_floor, tint_second_floor,
// tint_roof; its props' tint_mattress / tint_awning) painted per placed house from HOUSE_SCHEMES —
// each house its own scheme, in the order the map places them. The colours are the game's own:
// taken from the town's other houses' texture (fantasy_house.glb — teal and terracotta tile roofs,
// parchment plaster, grey stone, dark wood) and the medieval buildings' slate. Done when the map
// loads, before the art-style pass (so they get the same grade as everything else); every placed
// house gets its own copies of those materials, and its scheme is kept on it
// (`userData.houseScheme`) for the props put in later (paintTints — walkInHouses.js).

const COLOURS = {
  teal: '#0E968D',        // the fantasy houses' teal tile roof
  terracotta: '#A4461A',  // their orange tile roof
  slate: '#5A6466',       // the medieval buildings' grey roofs
  plaster: '#BCA581',     // their parchment plaster
  cream: '#D6C7A8',       // lighter plaster
  stone: '#6C706C',       // their stone base
  timber: '#7A5233',      // their wood
  linen: '#E2D6BC',       // bedding
};
// Ground floor / upper storey / roof; an awning in the roof's colour, the bedding `cloth`; any
// other tint_* material `trim`
export const HOUSE_SCHEMES = [
  { first: 'plaster', second: 'cream', roof: 'teal' },
  { first: 'stone', second: 'plaster', roof: 'terracotta' },
  { first: 'plaster', second: 'plaster', roof: 'terracotta' },
  { first: 'timber', second: 'cream', roof: 'teal' },
  { first: 'stone', second: 'cream', roof: 'slate' },
  { first: 'cream', second: 'timber', roof: 'terracotta' },
  { first: 'plaster', second: 'cream', roof: 'slate' },
  { first: 'stone', second: 'plaster', roof: 'teal' },
].map((s) => ({ ...s, cloth: 'linen', trim: 'cream' }));

const partOf = (name) => {
  const n = name.toLowerCase();
  if (n.includes('roof') || n.includes('awning')) return 'roof';
  if (n.includes('mattress') || n.includes('blanket') || n.includes('cloth')) return 'cloth';
  if (n.includes('first') || n.includes('ground') || n.includes('lower')) return 'first';
  if (n.includes('second') || n.includes('upper')) return 'second';
  return 'trim';
};

/** Paints an object's tint_* materials in a scheme (its own copies of them); → how many. */
export function paintTints(object, scheme) {
  if (!scheme) return 0;
  const copies = new Map();   // (the object's own material per shared one)
  object.traverse((m) => {
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (!mats.some((mat) => mat?.name?.startsWith('tint_'))) return;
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
  return copies.size;
}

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
    const scheme = HOUSE_SCHEMES[n % HOUSE_SCHEMES.length];
    if (!paintTints(obj, scheme)) continue;
    obj.userData.houseScheme = scheme;
    n += 1;
  }
  return n;
}
