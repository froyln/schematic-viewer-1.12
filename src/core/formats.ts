import { parseNbt, type NbtCompound } from './nbt';
import {
  legacyBlockTo112State,
  normalizeEntityId,
  normalizeTileEntityId,
  normalizeTo112State,
} from './legacy112';
import {
  blockKey,
  stateKey,
  voxelIndex,
  type BlockState,
  type EntityData,
  type RegionInfo,
  type Schematic,
  type TileEntityData,
} from './types';

function num(v: unknown, fallback = 0): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  return fallback;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function parseBlockStateString(raw: string): BlockState {
  const bracket = raw.indexOf('[');
  if (bracket === -1) {
    return normalizeTo112State(raw, {});
  }
  const name = raw.slice(0, bracket);
  const propStr = raw.slice(bracket + 1, raw.endsWith(']') ? raw.length - 1 : raw.length);
  const props: Record<string, string> = {};
  if (propStr) {
    for (const pair of propStr.split(',')) {
      const eq = pair.indexOf('=');
      if (eq > 0) {
        props[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
      }
    }
  }
  return normalizeTo112State(name, props);
}

class PaletteBuilder {
  readonly palette: BlockState[] = [{ name: 'minecraft:air', properties: {}, legacyId: 0, legacyData: 0 }];
  private indexMap = new Map<string, number>([['minecraft:air', 0]]);

  intern(state: BlockState): number {
    if (state.name === 'minecraft:air') return 0;
    const key = stateKey(state);
    const existing = this.indexMap.get(key);
    if (existing !== undefined) return existing;
    const idx = this.palette.length;
    this.palette.push(state);
    this.indexMap.set(key, idx);
    return idx;
  }
}

/**
 * Parses a Minecraft 1.12 (or Alpha/MCEdit/WorldEdit) .schematic file.
 */
function parseLegacySchematic(root: NbtCompound, fileName: string): Schematic {
  const width = num(root.Width);
  const height = num(root.Height);
  const length = num(root.Length);
  if (width <= 0 || height <= 0 || length <= 0) {
    throw new Error(`Invalid .schematic dimensions: ${width}x${height}x${length}`);
  }

  const rawBlocks = root.Blocks as Int8Array | Uint8Array | undefined;
  const rawData = root.Data as Int8Array | Uint8Array | undefined;
  const rawAdd = (root.AddBlocks ?? root.Add) as Int8Array | Uint8Array | undefined;
  if (!rawBlocks || !rawData) {
    throw new Error('Missing Blocks or Data byte arrays in .schematic');
  }

  const volume = width * height * length;
  const blocks = new Uint32Array(volume);
  const pb = new PaletteBuilder();
  // Fast lookup cache for (id << 4) | data -> palette index
  const legacyCache = new Map<number, number>();

  for (let i = 0; i < volume; i++) {
    let id = rawBlocks[i] & 0xff;
    if (rawAdd) {
      const addByte = rawAdd[i >> 1] & 0xff;
      // MCEdit / WorldEdit spec: even index uses high nibble, odd index uses low nibble
      const nibble = (i & 1) === 0 ? (addByte >> 4) & 0x0f : addByte & 0x0f;
      id |= nibble << 8;
    }
    const data = rawData[i] & 0x0f;
    if (id === 0) {
      blocks[i] = 0;
      continue;
    }
    const cacheKey = (id << 4) | data;
    let pIdx = legacyCache.get(cacheKey);
    if (pIdx === undefined) {
      const state = legacyBlockTo112State(id, data);
      pIdx = pb.intern(state);
      legacyCache.set(cacheKey, pIdx);
    }
    blocks[i] = pIdx;
  }

  const tileEntities = new Map<string, TileEntityData>();
  const rawTileEntities = (root.TileEntities as NbtCompound[] | undefined) ?? [];
  for (const te of rawTileEntities) {
    const x = num(te.x);
    const y = num(te.y);
    const z = num(te.z);
    if (x < 0 || x >= width || y < 0 || y >= height || z < 0 || z >= length) continue;
    tileEntities.set(blockKey(x, y, z), {
      id: normalizeTileEntityId(te.id),
      x,
      y,
      z,
      raw: te,
    });
  }

  const weOriginX = root.WEOriginX !== undefined ? num(root.WEOriginX) : 0;
  const weOriginY = root.WEOriginY !== undefined ? num(root.WEOriginY) : 0;
  const weOriginZ = root.WEOriginZ !== undefined ? num(root.WEOriginZ) : 0;
  const hasOrigin = root.WEOriginX !== undefined;

  const entities: EntityData[] = [];
  const rawEntities = (root.Entities as NbtCompound[] | undefined) ?? [];
  for (const ent of rawEntities) {
    const pos = ent.Pos as number[] | undefined;
    if (!Array.isArray(pos) || pos.length < 3) continue;
    let ex = num(pos[0]);
    let ey = num(pos[1]);
    let ez = num(pos[2]);
    // WorldEdit sometimes stores world-space entity coordinates alongside WEOrigin
    if (hasOrigin && (ex < -1 || ex > width + 1 || ez < -1 || ez > length + 1)) {
      ex -= weOriginX;
      ey -= weOriginY;
      ez -= weOriginZ;
    }
    const rot = ent.Rotation as number[] | undefined;
    entities.push({
      id: normalizeEntityId(ent.id),
      x: ex,
      y: ey,
      z: ez,
      rotation: Array.isArray(rot) && rot.length >= 2 ? [num(rot[0]), num(rot[1])] : undefined,
      raw: ent,
    });
  }

  return {
    format: 'schematic',
    name: fileName.replace(/\.(schematic|schem|litematic)$/i, ''),
    author: str(root.Author, 'Unknown'),
    description: '',
    dataVersion: 1343,
    mcVersion: '1.12.2 (Legacy .schematic)',
    width,
    height,
    length,
    palette: pb.palette,
    blocks,
    regions: [
      {
        name: 'Main',
        min: [0, 0, 0],
        size: [width, height, length],
        enabled: true,
      },
    ],
    tileEntities,
    entities,
  };
}

/**
 * Parses a Litematica .litematic file (1.12.2 v4/v5 and v6/v7 with exact negative-size
 * handling and cross-boundary 64-bit LitematicaBitArray decoding).
 */
function parseLitematic(root: NbtCompound, fileName: string): Schematic {
  const meta = (root.Metadata as NbtCompound | undefined) ?? {};
  const regionsRaw = (root.Regions as Record<string, NbtCompound> | undefined) ?? {};
  const regionNames = Object.keys(regionsRaw);
  if (regionNames.length === 0) {
    throw new Error('Litematic file contains no Regions');
  }

  interface ParsedRegionMeta {
    name: string;
    raw: NbtCompound;
    minX: number;
    minY: number;
    minZ: number;
    absX: number;
    absY: number;
    absZ: number;
  }

  const parsedRegions: ParsedRegionMeta[] = [];
  let globalMinX = Infinity;
  let globalMinY = Infinity;
  let globalMinZ = Infinity;
  let globalMaxX = -Infinity;
  let globalMaxY = -Infinity;
  let globalMaxZ = -Infinity;

  for (const rName of regionNames) {
    const r = regionsRaw[rName];
    const pos = (r.Position as NbtCompound | undefined) ?? {};
    const size = (r.Size as NbtCompound | undefined) ?? {};
    const px = num(pos.x);
    const py = num(pos.y);
    const pz = num(pos.z);
    const sx = num(size.x);
    const sy = num(size.y);
    const sz = num(size.z);
    const absX = Math.abs(sx);
    const absY = Math.abs(sy);
    const absZ = Math.abs(sz);
    if (absX === 0 || absY === 0 || absZ === 0) continue;

    // Litematica negative Size flips bounds toward negative coordinates
    const minX = sx < 0 ? px + sx + 1 : px;
    const minY = sy < 0 ? py + sy + 1 : py;
    const minZ = sz < 0 ? pz + sz + 1 : pz;

    globalMinX = Math.min(globalMinX, minX);
    globalMinY = Math.min(globalMinY, minY);
    globalMinZ = Math.min(globalMinZ, minZ);
    globalMaxX = Math.max(globalMaxX, minX + absX - 1);
    globalMaxY = Math.max(globalMaxY, minY + absY - 1);
    globalMaxZ = Math.max(globalMaxZ, minZ + absZ - 1);

    parsedRegions.push({ name: rName, raw: r, minX, minY, minZ, absX, absY, absZ });
  }

  if (parsedRegions.length === 0) {
    throw new Error('All Litematic regions have zero volume');
  }

  const width = globalMaxX - globalMinX + 1;
  const height = globalMaxY - globalMinY + 1;
  const length = globalMaxZ - globalMinZ + 1;
  const volume = width * height * length;

  const blocks = new Uint32Array(volume);
  const regionIndex = parsedRegions.length > 1 ? new Uint8Array(volume) : undefined;
  const pb = new PaletteBuilder();
  const tileEntities = new Map<string, TileEntityData>();
  const entities: EntityData[] = [];
  const regions: RegionInfo[] = [];

  for (let rIdx = 0; rIdx < parsedRegions.length; rIdx++) {
    const pr = parsedRegions[rIdx];
    const offX = pr.minX - globalMinX;
    const offY = pr.minY - globalMinY;
    const offZ = pr.minZ - globalMinZ;

    regions.push({
      name: pr.name,
      min: [offX, offY, offZ],
      size: [pr.absX, pr.absY, pr.absZ],
      enabled: true,
    });

    const rawPalette = (pr.raw.BlockStatePalette as NbtCompound[] | undefined) ?? [];
    const localToGlobal = new Uint32Array(rawPalette.length);
    for (let i = 0; i < rawPalette.length; i++) {
      const entry = rawPalette[i];
      const name = str(entry.Name, 'minecraft:air');
      const propsRaw = (entry.Properties as Record<string, unknown> | undefined) ?? {};
      const props: Record<string, string> = {};
      for (const [k, v] of Object.entries(propsRaw)) {
        props[k] = String(v);
      }
      localToGlobal[i] = pb.intern(normalizeTo112State(name, props));
    }

    const longArr = pr.raw.BlockStates as BigInt64Array | undefined;
    const bitsPerEntry = Math.max(2, Math.ceil(Math.log2(Math.max(2, rawPalette.length))));
    const bitsBig = BigInt(bitsPerEntry);
    const mask = (1n << bitsBig) - 1n;

    if (longArr && longArr.length > 0) {
      const regionVol = pr.absX * pr.absY * pr.absZ;
      for (let i = 0; i < regionVol; i++) {
        const bitOffset = BigInt(i) * bitsBig;
        const startLong = Number(bitOffset >> 6n);
        const startBit = bitOffset & 63n;
        const endLong = Number((bitOffset + bitsBig - 1n) >> 6n);

        if (startLong >= longArr.length) continue;
        const u0 = BigInt.asUintN(64, longArr[startLong]);
        let localIdx: number;
        if (startLong === endLong) {
          localIdx = Number((u0 >> startBit) & mask);
        } else {
          const u1 = endLong < longArr.length ? BigInt.asUintN(64, longArr[endLong]) : 0n;
          localIdx = Number(((u0 >> startBit) | (u1 << (64n - startBit))) & mask);
        }

        const globalPalIdx = localToGlobal[localIdx] ?? 0;
        if (globalPalIdx === 0) continue;

        const rx = i % pr.absX;
        const tmp = (i - rx) / pr.absX;
        const rz = tmp % pr.absZ;
        const ry = (tmp - rz) / pr.absZ;

        const gx = offX + rx;
        const gy = offY + ry;
        const gz = offZ + rz;
        const gIdx = voxelIndex(gx, gy, gz, width, length);
        blocks[gIdx] = globalPalIdx;
        if (regionIndex) regionIndex[gIdx] = rIdx;
      }
    }

    // TileEntities in Litematica are stored in region-local coordinates (0..absSize-1)
    const rawTEs = (pr.raw.TileEntities as NbtCompound[] | undefined) ?? [];
    for (const te of rawTEs) {
      const tx = offX + num(te.x);
      const ty = offY + num(te.y);
      const tz = offZ + num(te.z);
      if (tx < 0 || tx >= width || ty < 0 || ty >= height || tz < 0 || tz >= length) continue;
      tileEntities.set(blockKey(tx, ty, tz), {
        id: normalizeTileEntityId(te.id ?? te.Id),
        x: tx,
        y: ty,
        z: tz,
        raw: te,
      });
    }

    // Entities in Litematica are stored with Pos relative to region min corner
    const rawEnts = (pr.raw.Entities as NbtCompound[] | undefined) ?? [];
    for (const ent of rawEnts) {
      const pos = ent.Pos as number[] | undefined;
      if (!Array.isArray(pos) || pos.length < 3) continue;
      const rot = ent.Rotation as number[] | undefined;
      entities.push({
        id: normalizeEntityId(ent.id ?? ent.Id),
        x: offX + num(pos[0]),
        y: offY + num(pos[1]),
        z: offZ + num(pos[2]),
        rotation: Array.isArray(rot) && rot.length >= 2 ? [num(rot[0]), num(rot[1])] : undefined,
        raw: ent,
      });
    }
  }

  const dataVersion = num(root.MinecraftDataVersion, 1343);
  const mcVersion =
    dataVersion <= 1343
      ? `1.12.2 (Litematic v${num(root.Version, 4)})`
      : `DataVersion ${dataVersion} (Litematic v${num(root.Version, 5)})`;

  return {
    format: 'litematic',
    name: str(meta.Name, fileName.replace(/\.litematic$/i, '')),
    author: str(meta.Author, 'Unknown'),
    description: str(meta.Description, ''),
    dataVersion,
    mcVersion,
    width,
    height,
    length,
    palette: pb.palette,
    blocks,
    regionIndex,
    regions,
    tileEntities,
    entities,
  };
}

/**
 * Parses a Sponge Schematic (.schem v2 or v3) and normalizes blocks for 1.12.2 rendering.
 */
function parseSpongeSchem(root: NbtCompound, fileName: string): Schematic {
  const schem = (root.Schematic as NbtCompound | undefined) ?? root;
  const width = num(schem.Width);
  const height = num(schem.Height);
  const length = num(schem.Length);
  if (width <= 0 || height <= 0 || length <= 0) {
    throw new Error(`Invalid .schem dimensions: ${width}x${height}x${length}`);
  }

  const blocksObj = (schem.Blocks as NbtCompound | undefined) ?? schem;
  const rawPalette = (blocksObj.Palette as Record<string, unknown> | undefined) ?? {};
  const rawBlockData = (blocksObj.Data ?? schem.BlockData) as Int8Array | Uint8Array | undefined;
  if (!rawBlockData) {
    throw new Error('Missing BlockData/Blocks.Data in .schem');
  }

  const pb = new PaletteBuilder();
  const localToGlobal = new Map<number, number>();
  for (const [stateStr, rawIdx] of Object.entries(rawPalette)) {
    const idx = num(rawIdx);
    const state = parseBlockStateString(stateStr);
    localToGlobal.set(idx, pb.intern(state));
  }

  const volume = width * height * length;
  const blocks = new Uint32Array(volume);
  let bytePos = 0;
  for (let i = 0; i < volume && bytePos < rawBlockData.length; i++) {
    let val = 0;
    let shift = 0;
    while (bytePos < rawBlockData.length) {
      const b = rawBlockData[bytePos++] & 0xff;
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    blocks[i] = localToGlobal.get(val) ?? 0;
  }

  const tileEntities = new Map<string, TileEntityData>();
  const rawBEs = ((blocksObj.BlockEntities ?? schem.BlockEntities ?? schem.TileEntities) as NbtCompound[] | undefined) ?? [];
  for (const be of rawBEs) {
    const pos = be.Pos as Int32Array | number[] | undefined;
    const x = pos ? num(pos[0]) : num(be.x);
    const y = pos ? num(pos[1]) : num(be.y);
    const z = pos ? num(pos[2]) : num(be.z);
    const data = (be.Data as NbtCompound | undefined) ?? be;
    tileEntities.set(blockKey(x, y, z), {
      id: normalizeTileEntityId(be.Id ?? be.id ?? data.id),
      x,
      y,
      z,
      raw: data,
    });
  }

  const entities: EntityData[] = [];
  const rawEnts = (schem.Entities as NbtCompound[] | undefined) ?? [];
  for (const ent of rawEnts) {
    const pos = ent.Pos as number[] | undefined;
    if (!Array.isArray(pos) || pos.length < 3) continue;
    const data = (ent.Data as NbtCompound | undefined) ?? ent;
    entities.push({
      id: normalizeEntityId(ent.Id ?? ent.id ?? data.id),
      x: num(pos[0]),
      y: num(pos[1]),
      z: num(pos[2]),
      raw: data,
    });
  }

  const meta = (schem.Metadata as NbtCompound | undefined) ?? {};
  const dataVersion = num(schem.DataVersion, 1343);
  return {
    format: 'schem',
    name: str(meta.Name, fileName.replace(/\.schem$/i, '')),
    author: str(meta.Author, 'Unknown'),
    description: '',
    dataVersion,
    mcVersion: `Sponge v${num(schem.Version, 2)} (DV ${dataVersion})`,
    width,
    height,
    length,
    palette: pb.palette,
    blocks,
    regions: [{ name: 'Main', min: [0, 0, 0], size: [width, height, length], enabled: true }],
    tileEntities,
    entities,
  };
}

/**
 * Auto-detects and parses .schematic (1.12 MCEdit/WorldEdit), .litematic (1.12 v4/v5 & v6/v7),
 * or .schem (Sponge v2/v3).
 */
export function parseSchematicBytes(bytes: Uint8Array, fileName = 'schematic'): Schematic {
  const { value: root } = parseNbt(bytes);

  // 1. Litematica (.litematic)
  if (root.Regions && typeof root.Regions === 'object') {
    return parseLitematic(root, fileName);
  }
  // 2. Sponge v3 (.schem)
  if (root.Schematic && typeof root.Schematic === 'object') {
    return parseSpongeSchem(root, fileName);
  }
  // 3. Sponge v2 (.schem)
  if (root.Palette && root.BlockData) {
    return parseSpongeSchem(root, fileName);
  }
  // 4. Legacy MCEdit / WorldEdit 1.12 (.schematic)
  if (root.Blocks && root.Data) {
    return parseLegacySchematic(root, fileName);
  }

  throw new Error(
    `Unrecognized schematic NBT structure in "${fileName}". Expected .litematic (Regions), .schematic (Blocks+Data), or .schem (Palette+BlockData).`
  );
}
