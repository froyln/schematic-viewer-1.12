#!/usr/bin/env node
/**
 * Extracts authentic Minecraft 1.12.2 assets (textures, blockstates, resolved block models,
 * item textures/models, and en_us.lang) from a local 1.12.2 client JAR or downloads it
 * automatically from Mojang's official Piston Meta manifest.
 *
 * Outputs into public/assets-1.12/:
 *   - atlas.png          (packed block + entity TESR texture atlas with 1px extruded padding)
 *   - atlas.json         (UV rects + alpha classification for every texture)
 *   - items-atlas.png    (16x16 item + block icon sprite sheet for inventories)
 *   - items-atlas.json   (sprite coordinates + item model texture mapping)
 *   - models.json        (flattened blockstates + fully resolved block models)
 *   - lang.json          (en_us.lang tile & item display names)
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { PNG } from 'pngjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets-1.12');
const CACHE_DIR = path.join(ROOT, '.cache');

function parseArgs() {
  const args = process.argv.slice(2);
  let jarPath = process.env.MC_1122_JAR || null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--jar' && args[i + 1]) {
      jarPath = args[++i];
    }
  }
  return { jarPath };
}

async function locateOrDownloadJar(explicitJar) {
  const home = os.homedir();
  const candidates = [
    explicitJar,
    path.join(CACHE_DIR, 'minecraft-1.12.2-client.jar'),
    path.join(home, '.minecraft', 'versions', '1.12.2', '1.12.2.jar'),
    path.join(home, '.local', 'share', 'PrismLauncher', 'libraries', 'com', 'mojang', 'minecraft', '1.12.2', 'minecraft-1.12.2-client.jar'),
    path.join(home, '.local', 'share', 'multimc', 'libraries', 'com', 'mojang', 'minecraft', '1.12.2', 'minecraft-1.12.2-client.jar'),
    path.join(home, 'Library', 'Application Support', 'minecraft', 'versions', '1.12.2', '1.12.2.jar'),
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      console.log(`[assets] Using Minecraft 1.12.2 client JAR: ${p}`);
      return p;
    }
  }

  console.log('[assets] Local 1.12.2 JAR not found. Downloading from Mojang official manifest...');
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const manifestRes = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
  if (!manifestRes.ok) throw new Error(`Failed to fetch Mojang manifest: ${manifestRes.status}`);
  const manifest = await manifestRes.json();
  const v1122 = manifest.versions.find((v) => v.id === '1.12.2');
  if (!v1122) throw new Error('1.12.2 not found in Mojang version manifest');

  const verRes = await fetch(v1122.url);
  if (!verRes.ok) throw new Error(`Failed to fetch 1.12.2 metadata: ${verRes.status}`);
  const verMeta = await verRes.json();
  const clientUrl = verMeta.downloads?.client?.url;
  if (!clientUrl) throw new Error('Client JAR URL missing in 1.12.2 metadata');

  const jarRes = await fetch(clientUrl);
  if (!jarRes.ok) throw new Error(`Failed to download 1.12.2 client JAR: ${jarRes.status}`);
  const buf = Buffer.from(await jarRes.arrayBuffer());
  const cachedPath = path.join(CACHE_DIR, 'minecraft-1.12.2-client.jar');
  fs.writeFileSync(cachedPath, buf);
  console.log(`[assets] Downloaded ${(buf.length / 1024 / 1024).toFixed(1)} MB to ${cachedPath}`);
  return cachedPath;
}

/**
 * Extract first animation frame for vertical strip textures (e.g. water_still 16x512 -> 16x16),
 * unless it is an entity UV texture (which has non-square aspect ratio like 64x32 or 128x64).
 */
function cropFirstFrameIfAnimated(png, isEntityTexture) {
  if (isEntityTexture) return png;
  if (png.height > png.width && png.height % png.width === 0) {
    const size = png.width;
    const cropped = new PNG({ width: size, height: size });
    PNG.bitblt(png, cropped, 0, 0, size, size, 0, 0);
    return cropped;
  }
  return png;
}

function analyzeAlpha(png) {
  let hasCutout = false;
  let hasTranslucent = false;
  for (let i = 3; i < png.data.length; i += 4) {
    const a = png.data[i];
    if (a < 250) {
      hasCutout = true;
      if (a > 5) {
        hasTranslucent = true;
        break;
      }
    }
  }
  return { cutout: hasCutout, translucent: hasTranslucent };
}

function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Packs variable-sized PNG images into a single power-of-two atlas with 1px extruded edge padding.
 */
function packAtlas(entries, maxWidth = 1024) {
  const PAD = 1;
  // Sort by height descending, then width descending
  const sorted = [...entries].sort((a, b) => b.png.height - a.png.height || b.png.width - a.png.width);

  let x = 0;
  let y = 0;
  let shelfH = 0;
  let usedW = 0;
  const placements = [];

  for (const item of sorted) {
    const pw = item.png.width + PAD * 2;
    const ph = item.png.height + PAD * 2;
    if (x + pw > maxWidth) {
      x = 0;
      y += shelfH;
      shelfH = 0;
    }
    placements.push({
      key: item.key,
      png: item.png,
      alpha: item.alpha,
      px: x + PAD,
      py: y + PAD,
      w: item.png.width,
      h: item.png.height,
    });
    x += pw;
    if (x > usedW) usedW = x;
    if (ph > shelfH) shelfH = ph;
  }

  const atlasW = nextPow2(Math.max(usedW, 64));
  const atlasH = nextPow2(Math.max(y + shelfH, 64));
  const out = new PNG({ width: atlasW, height: atlasH });
  out.data.fill(0);

  const copyPixel = (src, sx, sy, dst, dx, dy) => {
    const si = (sy * src.width + sx) * 4;
    const di = (dy * dst.width + dx) * 4;
    dst.data[di] = src.data[si];
    dst.data[di + 1] = src.data[si + 1];
    dst.data[di + 2] = src.data[si + 2];
    dst.data[di + 3] = src.data[si + 3];
  };

  const map = {};
  for (const p of placements) {
    // Copy interior pixels
    PNG.bitblt(p.png, out, 0, 0, p.w, p.h, p.px, p.py);
    // Extrude 1px borders to prevent bleeding
    for (let ix = 0; ix < p.w; ix++) {
      copyPixel(p.png, ix, 0, out, p.px + ix, p.py - 1);
      copyPixel(p.png, ix, p.h - 1, out, p.px + ix, p.py + p.h);
    }
    for (let iy = 0; iy < p.h; iy++) {
      copyPixel(p.png, 0, iy, out, p.px - 1, p.py + iy);
      copyPixel(p.png, p.w - 1, iy, out, p.px + p.w, p.py + iy);
    }
    // Extrude 4 corners
    copyPixel(p.png, 0, 0, out, p.px - 1, p.py - 1);
    copyPixel(p.png, p.w - 1, 0, out, p.px + p.w, p.py - 1);
    copyPixel(p.png, 0, p.h - 1, out, p.px - 1, p.py + p.h);
    copyPixel(p.png, p.w - 1, p.h - 1, out, p.px + p.w, p.py + p.h);

    map[p.key] = {
      x: p.px,
      y: p.py,
      w: p.w,
      h: p.h,
      cutout: p.alpha.cutout,
      translucent: p.alpha.translucent,
    };
  }

  return { png: out, width: atlasW, height: atlasH, textures: map };
}

function defaultUV(faceName, from, to) {
  switch (faceName) {
    case 'down':
      return [from[0], 16 - to[2], to[0], 16 - from[2]];
    case 'up':
      return [from[0], from[2], to[0], to[2]];
    case 'north':
      return [16 - to[0], 16 - to[1], 16 - from[0], 16 - from[1]];
    case 'south':
      return [from[0], 16 - to[1], to[0], 16 - from[1]];
    case 'west':
      return [from[2], 16 - to[1], to[2], 16 - from[1]];
    case 'east':
      return [16 - to[2], 16 - to[1], 16 - from[2], 16 - from[1]];
    default:
      return [0, 0, 16, 16];
  }
}

function resolveTextureRef(texRef, texMap) {
  let cur = texRef;
  let guard = 0;
  while (typeof cur === 'string' && cur.startsWith('#') && guard < 16) {
    const key = cur.slice(1);
    cur = texMap[key];
    guard++;
  }
  if (!cur || typeof cur !== 'string') return null;
  return cur.replace(/^minecraft:/, '');
}

function resolveModel(name, rawModels, cache) {
  const normName = name.replace(/^minecraft:/, '');
  if (cache.has(normName)) return cache.get(normName);

  const raw = rawModels[normName];
  if (!raw) return null;

  let parentResolved = null;
  if (raw.parent) {
    const pName = raw.parent.replace(/^minecraft:/, '');
    if (pName !== 'builtin/generated' && pName !== 'builtin/entity') {
      const parentKey = pName.startsWith('block/') || pName.startsWith('item/') ? pName : `block/${pName}`;
      parentResolved = resolveModel(parentKey, rawModels, cache);
    }
  }

  const textures = {
    ...(parentResolved?.textures || {}),
    ...(raw.textures || {}),
  };

  const rawElements = raw.elements ?? parentResolved?.rawElements ?? null;
  const ambientocclusion = raw.ambientocclusion ?? parentResolved?.ambientocclusion ?? true;

  const entry = { textures, rawElements, ambientocclusion };
  cache.set(normName, entry);
  return entry;
}

function flattenModelElements(resolved, atlasTextures) {
  if (!resolved || !resolved.rawElements) return null;
  const elements = [];
  for (const el of resolved.rawElements) {
    const faces = {};
    for (const [dir, face] of Object.entries(el.faces || {})) {
      const texKey = resolveTextureRef(face.texture, resolved.textures);
      if (!texKey) continue;
      // Verify texture exists in atlas (fallback to blocks/ prefix if needed)
      const finalTex = atlasTextures[texKey] ? texKey : atlasTextures[`blocks/${texKey}`] ? `blocks/${texKey}` : texKey;
      const f = {
        texture: finalTex,
        uv: face.uv || defaultUV(dir, el.from, el.to),
      };
      if (face.cullface) f.cullface = face.cullface;
      if (face.rotation) f.rotation = face.rotation;
      if (face.tintindex !== undefined && face.tintindex >= 0) f.tintindex = face.tintindex;
      faces[dir] = f;
    }
    const outEl = {
      from: el.from,
      to: el.to,
      faces,
    };
    if (el.rotation) outEl.rotation = el.rotation;
    if (el.shade === false) outEl.shade = false;
    elements.push(outEl);
  }
  return {
    ao: resolved.ambientocclusion !== false,
    elements,
  };
}

function resizeTo16(png) {
  if (png.width === 16 && png.height === 16) return png;
  const out = new PNG({ width: 16, height: 16 });
  for (let y = 0; y < 16; y++) {
    const sy = Math.min(png.height - 1, Math.floor((y * png.height) / 16));
    for (let x = 0; x < 16; x++) {
      const sx = Math.min(png.width - 1, Math.floor((x * png.width) / 16));
      const si = (sy * png.width + sx) * 4;
      const di = (y * 16 + x) * 4;
      out.data[di] = png.data[si];
      out.data[di + 1] = png.data[si + 1];
      out.data[di + 2] = png.data[si + 2];
      out.data[di + 3] = png.data[si + 3];
    }
  }
  return out;
}

async function main() {
  const { jarPath } = parseArgs();
  const resolvedJar = await locateOrDownloadJar(jarPath);
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const zip = new AdmZip(resolvedJar);
  const entries = zip.getEntries();

  const blockAtlasInputs = [];
  const itemIcons = [];
  const rawBlockModels = {};
  const rawItemModels = {};
  const blockstates = {};
  const langMap = {};

  const ENTITY_TEX_INCLUDE = new Set([
    'entity/chest/normal',
    'entity/chest/normal_double',
    'entity/chest/trapped',
    'entity/chest/trapped_double',
    'entity/chest/ender',
    'entity/sign',
    'entity/banner_base',
    'entity/minecart',
    'entity/beacon_beam',
    'entity/enchanting_table_book',
  ]);

  const isIncludedEntityTex = (key) =>
    ENTITY_TEX_INCLUDE.has(key) ||
    key.startsWith('entity/shulker/shulker_') ||
    key.startsWith('entity/bed/');

  for (const e of entries) {
    if (e.isDirectory) continue;
    const name = e.entryName;

    // 1. Block & entity textures
    if (name.startsWith('assets/minecraft/textures/') && name.endsWith('.png')) {
      const rel = name.slice('assets/minecraft/textures/'.length, -4);
      if (rel.startsWith('blocks/')) {
        const rawPng = PNG.sync.read(e.getData());
        const png = cropFirstFrameIfAnimated(rawPng, false);
        const alpha = analyzeAlpha(png);
        blockAtlasInputs.push({ key: rel, png, alpha });
        itemIcons.push({ key: rel, png: resizeTo16(png) });
      } else if (isIncludedEntityTex(rel)) {
        const png = PNG.sync.read(e.getData());
        const alpha = analyzeAlpha(png);
        blockAtlasInputs.push({ key: rel, png, alpha });
      } else if (rel.startsWith('items/')) {
        const rawPng = PNG.sync.read(e.getData());
        const png = cropFirstFrameIfAnimated(rawPng, false);
        itemIcons.push({ key: rel, png: resizeTo16(png) });
      }
    }
    // 2. Block models
    else if (name.startsWith('assets/minecraft/models/block/') && name.endsWith('.json')) {
      const rel = name.slice('assets/minecraft/models/'.length, -5);
      rawBlockModels[rel] = JSON.parse(e.getData().toString('utf8'));
    }
    // 3. Item models
    else if (name.startsWith('assets/minecraft/models/item/') && name.endsWith('.json')) {
      const rel = name.slice('assets/minecraft/models/'.length, -5);
      rawItemModels[rel] = JSON.parse(e.getData().toString('utf8'));
    }
    // 4. Blockstates
    else if (name.startsWith('assets/minecraft/blockstates/') && name.endsWith('.json')) {
      const blockName = name.slice('assets/minecraft/blockstates/'.length, -5);
      blockstates[blockName] = JSON.parse(e.getData().toString('utf8'));
    }
    // 5. en_us.lang
    else if (name === 'assets/minecraft/lang/en_us.lang') {
      const lines = e.getData().toString('utf8').split(/\r?\n/);
      for (const line of lines) {
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq > 0) {
          const k = line.slice(0, eq).trim();
          const v = line.slice(eq + 1).trim();
          if (k.startsWith('tile.') || k.startsWith('item.') || k.startsWith('enchantment.') || k.startsWith('potion.')) {
            langMap[k] = v;
          }
        }
      }
    }
  }

  // Add a synthetic missing-texture purple/black checkerboard tile
  const missingPng = new PNG({ width: 16, height: 16 });
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const i = (y * 16 + x) * 4;
      const purple = ((x >> 3) ^ (y >> 3)) & 1;
      missingPng.data[i] = purple ? 248 : 16;
      missingPng.data[i + 1] = purple ? 0 : 16;
      missingPng.data[i + 2] = purple ? 248 : 16;
      missingPng.data[i + 3] = 255;
    }
  }
  blockAtlasInputs.push({ key: 'missing', png: missingPng, alpha: { cutout: false, translucent: false } });
  itemIcons.push({ key: 'missing', png: missingPng });

  // Pack main 3D texture atlas
  console.log(`[assets] Packing ${blockAtlasInputs.length} block & entity textures into atlas.png...`);
  const atlas = packAtlas(blockAtlasInputs, 1024);
  fs.writeFileSync(path.join(OUT_DIR, 'atlas.png'), PNG.sync.write(atlas.png));
  fs.writeFileSync(
    path.join(OUT_DIR, 'atlas.json'),
    JSON.stringify({ width: atlas.width, height: atlas.height, textures: atlas.textures })
  );

  // Pack 16x16 item/block icon sprite sheet (compact grid, no padding needed for crisp CSS/canvas 2D drawImage)
  const cols = 32;
  const rows = Math.ceil(itemIcons.length / cols);
  const itemsPng = new PNG({ width: cols * 16, height: rows * 16 });
  itemsPng.data.fill(0);
  const iconCoords = {};
  for (let i = 0; i < itemIcons.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    PNG.bitblt(itemIcons[i].png, itemsPng, 0, 0, 16, 16, col * 16, row * 16);
    iconCoords[itemIcons[i].key] = [col * 16, row * 16];
  }

  // Resolve item model -> primary texture icon
  const allRawModels = { ...rawBlockModels, ...rawItemModels };
  const itemCache = new Map();
  const itemModelIcons = {};
  for (const key of Object.keys(rawItemModels)) {
    const itemName = key.slice('item/'.length);
    const resolved = resolveModel(key, allRawModels, itemCache);
    if (!resolved) continue;
    // Prefer layer0 -> front -> side -> top -> all -> particle -> first texture
    const preferredOrder = ['layer0', 'front', 'north', 'side', 'top', 'all', 'end', 'texture', 'wool', 'particle'];
    let picked = null;
    for (const tk of preferredOrder) {
      if (resolved.textures[tk]) {
        const ref = resolveTextureRef(resolved.textures[tk], resolved.textures);
        if (ref && iconCoords[ref]) {
          picked = ref;
          break;
        }
      }
    }
    if (!picked) {
      for (const val of Object.values(resolved.textures)) {
        const ref = resolveTextureRef(val, resolved.textures);
        if (ref && iconCoords[ref]) {
          picked = ref;
          break;
        }
      }
    }
    if (picked) itemModelIcons[itemName] = picked;
  }

  console.log(`[assets] Packing ${itemIcons.length} item/block icons into items-atlas.png...`);
  fs.writeFileSync(path.join(OUT_DIR, 'items-atlas.png'), PNG.sync.write(itemsPng));
  fs.writeFileSync(
    path.join(OUT_DIR, 'items-atlas.json'),
    JSON.stringify({
      width: cols * 16,
      height: rows * 16,
      tileSize: 16,
      icons: iconCoords,
      itemModels: itemModelIcons,
    })
  );

  // Resolve all block models referenced by blockstates
  const referencedModels = new Set();
  const collectRef = (m) => {
    if (!m) return;
    if (Array.isArray(m)) {
      for (const sub of m) collectRef(sub);
    } else if (m.model) {
      const k = m.model.replace(/^minecraft:/, '');
      referencedModels.add(k.startsWith('block/') ? k : `block/${k}`);
    }
  };
  for (const bs of Object.values(blockstates)) {
    if (bs.variants) {
      for (const v of Object.values(bs.variants)) collectRef(v);
    }
    if (bs.multipart) {
      for (const part of bs.multipart) collectRef(part.apply);
    }
  }

  const blockModelCache = new Map();
  const flatModels = {};
  for (const modelKey of referencedModels) {
    const resolved = resolveModel(modelKey, rawBlockModels, blockModelCache);
    const flat = flattenModelElements(resolved, atlas.textures);
    if (flat) {
      flatModels[modelKey.replace(/^block\//, '')] = flat;
    }
  }

  console.log(
    `[assets] Writing models.json (${Object.keys(blockstates).length} blockstates, ${Object.keys(flatModels).length} flattened models)...`
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'models.json'),
    JSON.stringify({ blockstates, models: flatModels })
  );

  fs.writeFileSync(path.join(OUT_DIR, 'lang.json'), JSON.stringify(langMap));
  console.log(`[assets] Done! Generated authentic Minecraft 1.12.2 assets in ${OUT_DIR}`);
}

main().catch((err) => {
  console.error('[assets] ERROR:', err);
  process.exit(1);
});
