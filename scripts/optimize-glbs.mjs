#!/usr/bin/env node
// Shrinks the textures inside the game's loose GLBs (characters, props) for download size:
//   - every embedded texture is re-encoded as WebP (EXT_texture_webp — three's GLTFLoader
//     reads it natively). Not KTX2: the load-time art-style pass (src/environment/artStyle.js)
//     redraws each texture on a 2D canvas, which a GPU-compressed texture can't be, so KTX2
//     models would silently lose their art style.
//   - character textures (public/models/glb_characters/) are also resized to at most
//     --character-size (default 512): artStyle.js shrinks them to artStyleConfig.character.maxSize
//     (384) at load anyway, so the extra pixels are only download. The giant is left full size
//     (it is in glbCharacterConfig.keepTextureUrls, which skips that shrink).
//   - props keep their texture size (they are shown at full resolution).
//   - geometry, skins, animations and materials are not touched.
// A GLB is only rewritten when it gets at least --min-gain (5%) smaller, so running this again is harmless.
// Bump the `?v=` on the URL of every GLB it changes (they are cached for a year).
//
// Usage:
//   npm run optimize:glbs                       # public/models/glb_characters + public/assets/props
//   node scripts/optimize-glbs.mjs some.glb some/folder --dry-run
//   node scripts/optimize-glbs.mjs --character-size 512 --quality 88

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { NodeIO, Logger } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { textureCompress } from '@gltf-transform/functions';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  if (i < 0) return def;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const characterSize = Number(opt('--character-size', 512));
const quality = Number(opt('--quality', 88));
const minGain = Number(opt('--min-gain', 0.05)); // skip a GLB that shrinks by less (not worth a ?v= bump)
const dryRun = flag('--dry-run');
const inputs = args.length ? args : ['public/models/glb_characters', 'public/assets/props'];

const CHARACTER_DIR = path.normalize('public/models/glb_characters');
const KEEP_SIZE = new Set(['giant.glb']); // = glbCharacterConfig.keepTextureUrls

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .setLogger(new Logger(Logger.Verbosity.WARN))
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

function listGlbs(p) {
  if (fs.statSync(p).isDirectory()) {
    return fs.readdirSync(p).flatMap((f) => listGlbs(path.join(p, f)));
  }
  return p.toLowerCase().endsWith('.glb') ? [p] : [];
}

let before = 0, after = 0;
const changed = [];
for (const file of inputs.flatMap(listGlbs)) {
  const bytes = fs.readFileSync(file);
  before += bytes.length;
  const doc = await io.readBinary(new Uint8Array(bytes));
  const textures = doc.getRoot().listTextures().filter((t) => t.getMimeType() !== 'image/webp');
  if (!textures.length) { after += bytes.length; continue; }

  const isCharacter = path.normalize(path.dirname(file)) === CHARACTER_DIR
    && !KEEP_SIZE.has(path.basename(file));
  await doc.transform(textureCompress({
    encoder: sharp,
    targetFormat: 'webp',
    quality,
    ...(isCharacter ? { resize: [characterSize, characterSize] } : {}),
  }));
  const out = Buffer.from(await io.writeBinary(doc));
  if (out.length > bytes.length * (1 - minGain)) {
    after += bytes.length;
    console.log(`  ${file}: kept (no gain)`);
    continue;
  }
  after += out.length;
  changed.push(file);
  console.log(`  ${file}: ${kb(bytes.length)} → ${kb(out.length)}${isCharacter ? ` (≤${characterSize}px)` : ''}`);
  if (!dryRun) fs.writeFileSync(file, out);
}
console.log(`GLBs: ${kb(before)} → ${kb(after)}${dryRun ? ' (dry run, nothing written)' : ''}`);
if (changed.length && !dryRun) console.log(`Bump ?v= on the URLs of: ${changed.map((f) => path.basename(f)).join(', ')}`);
