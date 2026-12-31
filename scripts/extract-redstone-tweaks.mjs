#!/usr/bin/env node
/**
 * Extracts a self-contained Redstone Tweaks (Xekr BlockStateSync 1.12) overlay pack
 * into public/assets-1.12-redstone/:
 *   - atlas.png   (vanilla 1.12.2 + Xekr Redstone Tweaks textures with 1px extruded padding)
 *   - atlas.json  (UV rects + alpha classification)
 *   - models.json (blockstates + flattened models with Xekr overrides)
 *
 * Usage:
 *   node scripts/extract-redstone-tweaks.mjs --pack /path/to/xekr__blockStateSync_1.12.zip
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import { PNG } from 'pngjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets-1.12-redstone');
const CACHE_DIR = path.join(ROOT, '.cache');

function parseArgs() {
  const args = process.argv.slice(2);
  let jarPath = process.env.MC_1122_JAR || null;
  let packPath = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--jar' && args[i + 1]) jarPath = args[++i];
    else if (args[i] === '--pack' && args[i + 1]) packPath = args[++i];
  }
  return { jarPath, packPath };
}

async function locateOrDownloadJar(explicitJar) {
  const home = os.homedir();
  const candidates = [
    explicitJar,
    path.join(CACHE_DIR, 'minecraft-1.12.2-client.jar'),
    path.join(home, '.minecraft', 'versions', '1.12.2', '1.12.2.jar'),
    path.join(home, '.local', 'share', 'PrismLauncher', 'libraries', 'com', 'mojang', 'minecraft', '1.12.2', 'minecraft-1.12.2-client.jar'),
    path.join(home, '.local', 'share', 'multimc', 'libraries', 'com', 'mojang', 'minecraft', '1.12.2', 'minecraft-1.12.2-client.jar'),
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }

  console.log('[redstone-tweaks] Downloading 1.12.2 client JAR from Mojang...');
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const manifest = await (await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')).json();
  const v1122 = manifest.versions.find((v) => v.id === '1.12.2');
  const verMeta = await (await fetch(v1122.url)).json();
  const buf = Buffer.from(await (await fetch(verMeta.downloads.client.url)).arrayBuffer());
  const cachedPath = path.join(CACHE_DIR, 'minecraft-1.12.2-client.jar');
  fs.writeFileSync(cachedPath, buf);
  return cachedPath;
}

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

function packAtlas(entries, maxWidth = 1024) {
  const PAD = 1;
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
    PNG.bitblt(p.png, out, 0, 0, p.w, p.h, p.px, p.py);
    for (let ix = 0; ix < p.w; ix++) {
      copyPixel(p.png, ix, 0, out, p.px + ix, p.py - 1);
      copyPixel(p.png, ix, p.h - 1, out, p.px + ix, p.py + p.h);
    }
    for (let iy = 0; iy < p.h; iy++) {
      copyPixel(p.png, 0, iy, out, p.px - 1, p.py + iy);
      copyPixel(p.png, p.w - 1, iy, out, p.px + p.w, p.py + iy);
    }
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

// Map 1.13+ style texture names used inside Xekr's pack to 1.12.2 vanilla names (and vice-versa)
const PACK_TO_VANILLA_112 = {
  anvil: 'anvil_base',
  anvil_top: 'anvil_top_damaged_0',
  chipped_anvil_top: 'anvil_top_damaged_1',
  damaged_anvil_top: 'anvil_top_damaged_2',
  oak_planks: 'planks_oak',
  oak_door_top: 'door_wood_upper',
  oak_door_bottom: 'door_wood_lower',
  spruce_door_top: 'door_spruce_upper',
  spruce_door_bottom: 'door_spruce_lower',
  birch_door_top: 'door_birch_upper',
  birch_door_bottom: 'door_birch_lower',
  jungle_door_top: 'door_jungle_upper',
  jungle_door_bottom: 'door_jungle_lower',
  acacia_door_top: 'door_acacia_upper',
  acacia_door_bottom: 'door_acacia_lower',
  dark_oak_door_top: 'door_dark_oak_upper',
  dark_oak_door_bottom: 'door_dark_oak_lower',
  iron_door_top: 'door_iron_upper',
  iron_door_bottom: 'door_iron_lower',
  piston_top: 'piston_top_normal',
  redstone_torch: 'redstone_torch_on',
  observer_back_on: 'observer_back_lit',
  dispenser_front: 'dispenser_front_horizontal',
  dropper_front: 'dropper_front_horizontal',
  fire_1: 'fire_layer_1',
  carved_pumpkin_front: 'pumpkin_face_off',
  jack_o_lantern_front: 'pumpkin_face_on',
  pumpkin_bottom: 'pumpkin_top',
  tripwire: 'trip_wire',
  tripwire_hook: 'trip_wire_source',
};

const VANILLA_TO_PACK = {};
for (const [k, v] of Object.entries(PACK_TO_VANILLA_112)) {
  VANILLA_TO_PACK[v] = k;
}

function resolveTextureRef(texRef, texMap) {
  let cur = texRef;
  let guard = 0;
  while (typeof cur === 'string' && cur.startsWith('#') && guard < 16) {
    cur = texMap[cur.slice(1)];
    guard++;
  }
  if (!cur || typeof cur !== 'string') return null;
  return cur.replace(/^minecraft:/, '');
}

function lookupAtlasTex(texKey, atlasTextures) {
  if (atlasTextures[texKey]) return texKey;
  if (texKey.startsWith('block/')) {
    const base = texKey.slice('block/'.length);
    if (atlasTextures[`blocks/${base}`]) return `blocks/${base}`;
    const mapped = PACK_TO_VANILLA_112[base];
    if (mapped && atlasTextures[`blocks/${mapped}`]) return `blocks/${mapped}`;
  }
  if (texKey.startsWith('blocks/')) {
    const base = texKey.slice('blocks/'.length);
    if (atlasTextures[`block/${base}`]) return `block/${base}`;
    const mapped = VANILLA_TO_PACK[base];
    if (mapped && atlasTextures[`block/${mapped}`]) return `block/${mapped}`;
  }
  if (atlasTextures[`blocks/${texKey}`]) return `blocks/${texKey}`;
  if (atlasTextures[`block/${texKey}`]) return `block/${texKey}`;
  return null;
}

const PARENT_ALIASES = {
  'block/template_piston': 'block/piston',
  'block/template_piston_head': 'block/piston_head',
  'block/template_piston_head_short': 'block/piston_head_short',
  'block/button': 'block/wooden_button',
  'block/button_pressed': 'block/wooden_button_pressed',
};

function resolveModel(name, rawModels, cache) {
  let normName = name.replace(/^minecraft:/, '');
  if (!normName.startsWith('block/') && !normName.startsWith('item/')) {
    normName = `block/${normName}`;
  }
  if (cache.has(normName)) return cache.get(normName);

  const raw = rawModels[normName] ?? (PARENT_ALIASES[normName] ? rawModels[PARENT_ALIASES[normName]] : null);
  if (!raw) return null;

  let parentResolved = null;
  if (raw.parent) {
    const pName = raw.parent.replace(/^minecraft:/, '');
    if (pName !== 'builtin/generated' && pName !== 'builtin/entity') {
      const parentKey = pName.startsWith('block/') || pName.startsWith('item/') ? pName : `block/${pName}`;
      if (parentKey !== normName) {
        parentResolved = resolveModel(parentKey, rawModels, cache);
      }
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
      const finalTex = lookupAtlasTex(texKey, atlasTextures) ?? texKey;
      const f = {
        texture: finalTex,
        uv: face.uv || defaultUV(dir, el.from, el.to),
      };
      if (face.cullface) f.cullface = face.cullface;
      if (face.rotation) f.rotation = face.rotation;
      if (face.tintindex !== undefined && face.tintindex >= 0) f.tintindex = face.tintindex;
      faces[dir] = f;
    }
    const outEl = { from: el.from, to: el.to, faces };
    if (el.rotation) outEl.rotation = el.rotation;
    if (el.shade === false) outEl.shade = false;
    elements.push(outEl);
  }
  return { ao: resolved.ambientocclusion !== false, elements };
}

/**
 * Cleanly converts Xekr's dispenser/dropper multipart (which has overlapping unconditional + triggered=true entries)
 * into clean non-overlapping variants so powered dispensers/droppers never z-fight!
 */
function cleanTriggeredVariants(baseName) {
  const dirs = [
    ['up', `${baseName}_vertical`, `${baseName}_vertical_powered`, undefined, undefined],
    ['down', `${baseName}_vertical`, `${baseName}_vertical_powered`, 180, undefined],
    ['north', baseName, `${baseName}_powered`, undefined, undefined],
    ['south', baseName, `${baseName}_powered`, undefined, 180],
    ['east', baseName, `${baseName}_powered`, undefined, 90],
    ['west', baseName, `${baseName}_powered`, undefined, 270],
  ];
  const variants = {};
  for (const [facing, offModel, onModel, x, y] of dirs) {
    const offDef = { model: offModel };
    const onDef = { model: onModel };
    if (x !== undefined) {
      offDef.x = x;
      onDef.x = x;
    }
    if (y !== undefined) {
      offDef.y = y;
      onDef.y = y;
    }
    variants[`facing=${facing},triggered=false`] = offDef;
    variants[`facing=${facing},triggered=true`] = onDef;
  }
  return { variants };
}

async function main() {
  const { jarPath, packPath } = parseArgs();
  if (!packPath || !fs.existsSync(packPath)) {
    throw new Error('Provide --pack /path/to/xekr__blockStateSync_1.12.zip');
  }

  const resolvedJar = await locateOrDownloadJar(jarPath);
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const jarZip = new AdmZip(resolvedJar);
  const packZip = new AdmZip(packPath);

  const texMap = new Map(); // key -> { key, png, alpha }
  const rawBlockModels = {};
  const blockstates = {};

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

  // 1. Load Vanilla 1.12.2 base assets
  for (const e of jarZip.getEntries()) {
    if (e.isDirectory) continue;
    const name = e.entryName;
    if (name.startsWith('assets/minecraft/textures/') && name.endsWith('.png')) {
      const rel = name.slice('assets/minecraft/textures/'.length, -4);
      if (rel.startsWith('blocks/')) {
        const png = cropFirstFrameIfAnimated(PNG.sync.read(e.getData()), false);
        texMap.set(rel, { key: rel, png, alpha: analyzeAlpha(png) });
      } else if (isIncludedEntityTex(rel)) {
        const png = PNG.sync.read(e.getData());
        texMap.set(rel, { key: rel, png, alpha: analyzeAlpha(png) });
      }
    } else if (name.startsWith('assets/minecraft/models/block/') && name.endsWith('.json')) {
      const rel = name.slice('assets/minecraft/models/'.length, -5);
      rawBlockModels[rel] = JSON.parse(e.getData().toString('utf8'));
    } else if (name.startsWith('assets/minecraft/blockstates/') && name.endsWith('.json')) {
      const blockName = name.slice('assets/minecraft/blockstates/'.length, -5);
      blockstates[blockName] = JSON.parse(e.getData().toString('utf8'));
    }
  }

  // 2. Overlay Xekr BlockStateSync 1.12 Redstone Tweaks pack!
  let packTexCount = 0;
  let packModelCount = 0;
  let packBsCount = 0;

  for (const e of packZip.getEntries()) {
    if (e.isDirectory) continue;
    const name = e.entryName;
    if (name.startsWith('assets/minecraft/textures/block/') && name.endsWith('.png')) {
      const base = name.slice('assets/minecraft/textures/block/'.length, -4);
      // Keep vanilla 1.12 water_still / water_flow so our sloped water looks clean & azure
      if (base === 'water_still' || base === 'water_flow') continue;
      const png = cropFirstFrameIfAnimated(PNG.sync.read(e.getData()), false);
      const alpha = analyzeAlpha(png);
      // Register under BOTH Xekr's `block/<base>` AND vanilla override `blocks/<mapped>`!
      texMap.set(`block/${base}`, { key: `block/${base}`, png, alpha });
      if (texMap.has(`blocks/${base}`)) {
        texMap.set(`blocks/${base}`, { key: `blocks/${base}`, png, alpha });
      }
      const mapped = PACK_TO_VANILLA_112[base];
      if (mapped && texMap.has(`blocks/${mapped}`)) {
        texMap.set(`blocks/${mapped}`, { key: `blocks/${mapped}`, png, alpha });
      }
      packTexCount++;
    } else if (name.startsWith('assets/minecraft/models/block/') && name.endsWith('.json')) {
      const rel = name.slice('assets/minecraft/models/'.length, -5);
      try {
        const parsed = JSON.parse(e.getData().toString('utf8'));
        rawBlockModels[rel] = parsed;
        packModelCount++;
      } catch (err) {
        console.warn(`[redstone-tweaks] Skipping invalid model JSON ${rel}:`, err.message);
      }
    } else if (name.startsWith('assets/minecraft/blockstates/') && name.endsWith('.json')) {
      const blockName = name.slice('assets/minecraft/blockstates/'.length, -5);
      if (blockName === 'dispenser' || blockName === 'dropper') {
        blockstates[blockName] = cleanTriggeredVariants(blockName);
      } else {
        blockstates[blockName] = JSON.parse(e.getData().toString('utf8'));
      }
      packBsCount++;
    }
  }

  // Missing checkerboard fallback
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
  texMap.set('missing', { key: 'missing', png: missingPng, alpha: { cutout: false, translucent: false } });

  // Deduplicate identical PNG buffers in the atlas (when block/foo and blocks/foo share the same PNG)
  const uniqueEntries = [];
  const aliasKeys = []; // { alias, canonical }
  const pngToKey = new Map();
  for (const item of texMap.values()) {
    const existing = pngToKey.get(item.png);
    if (existing) {
      aliasKeys.push({ alias: item.key, canonical: existing });
    } else {
      pngToKey.set(item.png, item.key);
      uniqueEntries.push(item);
    }
  }

  console.log(
    `[redstone-tweaks] Overlaid ${packTexCount} textures, ${packModelCount} models, ${packBsCount} blockstates. Packing ${uniqueEntries.length} unique textures...`
  );
  const atlas = packAtlas(uniqueEntries, 1024);
  for (const { alias, canonical } of aliasKeys) {
    atlas.textures[alias] = atlas.textures[canonical];
  }

  fs.writeFileSync(path.join(OUT_DIR, 'atlas.png'), PNG.sync.write(atlas.png));
  fs.writeFileSync(
    path.join(OUT_DIR, 'atlas.json'),
    JSON.stringify({ width: atlas.width, height: atlas.height, textures: atlas.textures })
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
    if (bs.variants) for (const v of Object.values(bs.variants)) collectRef(v);
    if (bs.multipart) for (const part of bs.multipart) collectRef(part.apply);
  }

  const blockModelCache = new Map();
  const flatModels = {};
  let missingTexWarnings = 0;
  for (const modelKey of referencedModels) {
    const resolved = resolveModel(modelKey, rawBlockModels, blockModelCache);
    const flat = flattenModelElements(resolved, atlas.textures);
    if (flat) {
      for (const el of flat.elements) {
        for (const f of Object.values(el.faces)) {
          if (!atlas.textures[f.texture]) {
            console.warn(`[redstone-tweaks] Missing texture '${f.texture}' in model '${modelKey}'`);
            missingTexWarnings++;
          }
        }
      }
      flatModels[modelKey.replace(/^block\//, '')] = flat;
    } else {
      console.warn(`[redstone-tweaks] Could not resolve model '${modelKey}'`);
    }
  }

  fs.writeFileSync(path.join(OUT_DIR, 'models.json'), JSON.stringify({ blockstates, models: flatModels }));
  console.log(
    `[redstone-tweaks] Done! atlas=${atlas.width}x${atlas.height}, models=${Object.keys(flatModels).length}, missingTex=${missingTexWarnings}`
  );
}

main().catch((err) => {
  console.error('[redstone-tweaks] ERROR:', err);
  process.exit(1);
});
