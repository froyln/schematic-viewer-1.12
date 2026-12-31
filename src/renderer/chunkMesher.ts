import {
  isFullOpaqueCube112,
  shortName,
  voxelIndex,
  type BlockState,
  type Schematic,
  type SliceBounds,
} from '../core';
import type { AtlasManifest } from './assets';
import { buildEntityQuads112, type BakedQuad, type FaceDir, type ModelResolver112, type RenderLayer } from './modelResolver';

export interface LayerBuffers {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  /** Directional-shaded * AO vertex colors (for unlit / Software 2D parity) */
  colors: Float32Array;
  /** Pure tint * AO vertex colors (without directional scalar, for real-time lit WebGL with shadows) */
  aoColors: Float32Array;
  indices: Uint32Array;
  quadCount: number;
}

export interface SoftwareQuad {
  /** 12 floats: x0,y0,z0, x1,y1,z1, x2,y2,z2, x3,y3,z3 */
  v: [number, number, number, number, number, number, number, number, number, number, number, number];
  /** Centroid [cx, cy, cz] for exact voxel painter's sorting */
  cx: number;
  cy: number;
  cz: number;
  /** Outward normal [nx, ny, nz] */
  nx: number;
  ny: number;
  nz: number;
  /** Atlas pixel rect [sx, sy, sw, sh] */
  atlasRect: [number, number, number, number];
  /** Normalized [0..1] UV corners within atlasRect: [u0,v0, u1,v1, u2,v2, u3,v3] */
  uvLocal: [number, number, number, number, number, number, number, number];
  /** Average shaded RGB [r, g, b] in 0..1 */
  r: number;
  g: number;
  b: number;
  /** Alpha layer */
  layer: RenderLayer;
  /** True only for thin cutout planes (flowers, tallgrass, rails, dust) that should not be backface-culled */
  doubleSided: boolean;
}

export interface BuiltSceneGeometry {
  opaque: LayerBuffers;
  cutout: LayerBuffers;
  translucent: LayerBuffers;
  emissive: LayerBuffers;
  ghost: LayerBuffers;
  /** 3 floats (cx, cy, cz) per translucent quad for dynamic WebGL back-to-front sorting */
  translucentCentroids: Float32Array;
  softwareQuads: SoftwareQuad[];
  totalQuads: number;
  visibleBlocks: number;
  buildMs: number;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
}

class DynamicLayerBuilder {
  private pos: number[] = [];
  private norm: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private aoCol: number[] = [];
  private idx: number[] = [];
  quadCount = 0;

  pushQuad(
    quad: BakedQuad,
    wx: number,
    wy: number,
    wz: number,
    aoShades: [number, number, number, number],
    emissiveBoost = 1.0
  ): void {
    const baseVertex = this.pos.length / 3;
    const [nx, ny, nz] = quad.normal;
    const dirShade = quad.shade ? directionalShade(nx, ny, nz) : 1.0;
    const [tr, tg, tb] = quad.tint;

    for (let i = 0; i < 4; i++) {
      const v = quad.verts[i];
      this.pos.push(wx + v[0], wy + v[1], wz + v[2]);
      this.norm.push(nx, ny, nz);
      this.uv.push(quad.uvs[i][0], quad.uvs[i][1]);
      const ao = aoShades[i];
      const shade = dirShade * ao * emissiveBoost;
      this.col.push(Math.min(1.35, tr * shade), Math.min(1.35, tg * shade), Math.min(1.35, tb * shade));
      const litAo = ao * emissiveBoost;
      this.aoCol.push(Math.min(1.35, tr * litAo), Math.min(1.35, tg * litAo), Math.min(1.35, tb * litAo));
    }

    // Flip quad diagonal to prevent AO interpolation anisotropy artifacts
    if (aoShades[0] + aoShades[2] > aoShades[1] + aoShades[3]) {
      this.idx.push(baseVertex, baseVertex + 1, baseVertex + 2, baseVertex, baseVertex + 2, baseVertex + 3);
    } else {
      this.idx.push(baseVertex + 1, baseVertex + 2, baseVertex + 3, baseVertex + 1, baseVertex + 3, baseVertex);
    }
    this.quadCount++;
  }

  finish(): LayerBuffers {
    return {
      positions: new Float32Array(this.pos),
      normals: new Float32Array(this.norm),
      uvs: new Float32Array(this.uv),
      colors: new Float32Array(this.col),
      aoColors: new Float32Array(this.aoCol),
      indices: new Uint32Array(this.idx),
      quadCount: this.quadCount,
    };
  }
}

function directionalShade(nx: number, ny: number, nz: number): number {
  if (ny > 0.5) return 1.0;
  if (ny < -0.5) return 0.52;
  if (Math.abs(nz) > Math.abs(nx)) return 0.84;
  return 0.70;
}

const DIR_OFFSETS: Record<FaceDir, [number, number, number]> = {
  down: [0, -1, 0],
  up: [0, 1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

const EMISSIVE_BLOCKS = new Set([
  'lit_redstone_lamp',
  'glowstone',
  'sea_lantern',
  'lava',
  'flowing_lava',
  'redstone_torch',
  'torch',
  'fire',
  'end_rod',
  'magma',
  'beacon',
  'lit_furnace',
  'portal',
  'lit_pumpkin',
  'powered_repeater',
  'powered_comparator',
]);

function isEmissiveState(st: BlockState): boolean {
  const s = shortName(st.name);
  if (EMISSIVE_BLOCKS.has(s)) return true;
  if (s === 'redstone_wire' && Number(st.properties.power ?? 0) > 0) return true;
  return false;
}

const AO_CURVE = [1.0, 0.76, 0.56, 0.38];

export interface MeshBuildOptions {
  slice: SliceBounds;
  hiddenBlocks?: Set<string>;
  includeSoftwareQuads?: boolean;
  /** Render Y = slice.minY - 1 as a translucent ghost guide layer (ideal for Single-layer building!) */
  ghostBelow?: boolean;
  /** Voxel Ambient Occlusion strength (0 = off, 1 = rich Minecraft smooth lighting) */
  aoStrength?: number;
}

/**
 * Builds fast culled + AO-shaded merged scene geometry (opaque, cutout, translucent, emissive, ghost)
 * plus optional software-2D quads from a 1.12.2 Schematic!
 */
export function buildSchematicGeometry(
  schem: Schematic,
  resolver: ModelResolver112,
  atlas: AtlasManifest,
  options: MeshBuildOptions
): BuiltSceneGeometry {
  const t0 = performance.now();
  const { width, height, length, blocks, palette, regionIndex, regions } = schem;
  const { slice, hiddenBlocks, includeSoftwareQuads = false, ghostBelow = false, aoStrength = 1.0 } = options;

  const minX = Math.max(0, slice.minX);
  const maxX = Math.min(width - 1, slice.maxX);
  const minY = Math.max(0, slice.minY);
  const maxY = Math.min(height - 1, slice.maxY);
  const minZ = Math.max(0, slice.minZ);
  const maxZ = Math.min(length - 1, slice.maxZ);

  // Precompute palette opacity, hidden flags, emissive flags, and baked block models ONCE per palette entry
  const palLen = palette.length;
  const palOpaque = new Uint8Array(palLen);
  const palSolidAO = new Uint8Array(palLen);
  const palHidden = new Uint8Array(palLen);
  const palEmissive = new Uint8Array(palLen);
  const palFluidKind = new Uint8Array(palLen); // 1=water, 2=lava
  const palFluidLevel = new Uint8Array(palLen);
  const palGlassKey = new Array<string>(palLen);
  const palModels = new Array<ReturnType<ModelResolver112['resolve']>>(palLen);

  for (let i = 1; i < palLen; i++) {
    const st = palette[i];
    const s = shortName(st.name);
    if (s === 'air' || (hiddenBlocks && (hiddenBlocks.has(st.name) || hiddenBlocks.has(s)))) {
      palHidden[i] = 1;
      continue;
    }
    if (isFullOpaqueCube112(st)) {
      palOpaque[i] = 1;
      palSolidAO[i] = 1;
    } else if (
      s === 'chest' ||
      s === 'trapped_chest' ||
      s === 'ender_chest' ||
      s.endsWith('_shulker_box') ||
      s === 'hopper' ||
      s.endsWith('_stairs') ||
      s.endsWith('_slab') ||
      s === 'slime' ||
      s === 'ice'
    ) {
      // Substantial non-full blocks still cast soft ambient occlusion onto adjacent surfaces!
      palSolidAO[i] = 1;
    }
    if (isEmissiveState(st)) {
      palEmissive[i] = 1;
    }
    if (s === 'water' || s === 'flowing_water') {
      palFluidKind[i] = 1;
      palFluidLevel[i] = Number(st.properties.level ?? 0) & 15;
    } else if (s === 'lava' || s === 'flowing_lava') {
      palFluidKind[i] = 2;
      palFluidLevel[i] = Number(st.properties.level ?? 0) & 15;
    } else if (s === 'glass' || s === 'stained_glass' || s === 'ice' || s === 'slime') {
      palGlassKey[i] = `${s}:${st.properties.color ?? ''}`;
    }
    palModels[i] = resolver.resolve(st);
  }

  const getVisiblePalIdx = (x: number, y: number, z: number): number => {
    if (x < minX || x > maxX || y < minY || y > maxY || z < minZ || z > maxZ) return 0;
    const idx = voxelIndex(x, y, z, width, length);
    const pIdx = blocks[idx];
    if (pIdx === 0 || palHidden[pIdx]) return 0;
    if (regionIndex && !regions[regionIndex[idx]]?.enabled) return 0;
    return pIdx;
  };

  const isAoOccluder = (x: number, y: number, z: number): boolean => {
    const pIdx = getVisiblePalIdx(x, y, z);
    return pIdx !== 0 && palSolidAO[pIdx] === 1;
  };

  const aoVal = (occ: number): number => {
    const base = AO_CURVE[Math.min(3, Math.max(0, occ))];
    return 1.0 - (1.0 - base) * aoStrength;
  };

  const computeVertexAO = (
    bx: number,
    by: number,
    bz: number,
    dir: FaceDir,
    vx: number,
    vy: number,
    vz: number
  ): number => {
    if (aoStrength <= 0.001) return 1.0;
    const [dx, dy, dz] = DIR_OFFSETS[dir];
    const fx = bx + dx;
    const fy = by + dy;
    const fz = bz + dz;

    let s1 = 0,
      s2 = 0,
      c = 0;
    if (dir === 'up' || dir === 'down') {
      const ox = vx < 0.5 ? -1 : 1;
      const oz = vz < 0.5 ? -1 : 1;
      s1 = isAoOccluder(fx + ox, fy, fz) ? 1 : 0;
      s2 = isAoOccluder(fx, fy, fz + oz) ? 1 : 0;
      c = isAoOccluder(fx + ox, fy, fz + oz) ? 1 : 0;
    } else if (dir === 'north' || dir === 'south') {
      const ox = vx < 0.5 ? -1 : 1;
      const oy = vy < 0.5 ? -1 : 1;
      s1 = isAoOccluder(fx + ox, fy, fz) ? 1 : 0;
      s2 = isAoOccluder(fx, fy + oy, fz) ? 1 : 0;
      c = isAoOccluder(fx + ox, fy + oy, fz) ? 1 : 0;
    } else {
      const oy = vy < 0.5 ? -1 : 1;
      const oz = vz < 0.5 ? -1 : 1;
      s1 = isAoOccluder(fx, fy + oy, fz) ? 1 : 0;
      s2 = isAoOccluder(fx, fy, fz + oz) ? 1 : 0;
      c = isAoOccluder(fx, fy + oy, fz + oz) ? 1 : 0;
    }

    const occ = s1 && s2 ? 3 : s1 + s2 + c;
    return aoVal(occ);
  };

  /** Soft contact AO for non-full-block faces (chests, hoppers, stairs, shulker boxes resting on floor/walls). */
  const computeContactAO = (
    bx: number,
    by: number,
    bz: number,
    nx: number,
    ny: number,
    nz: number,
    vx: number,
    vy: number,
    vz: number
  ): number => {
    if (aoStrength <= 0.001) return 1.0;
    let occ = 0;
    // Grounding shadow along bottom edges of non-full blocks sitting on a solid block
    if (vy <= 0.12 && ny > -0.5 && isAoOccluder(bx, by - 1, bz)) {
      occ += 1;
    }
    if (vx <= 0.12 && nx > -0.5 && isAoOccluder(bx - 1, by, bz)) occ += 1;
    if (vx >= 0.88 && nx < 0.5 && isAoOccluder(bx + 1, by, bz)) occ += 1;
    if (vz <= 0.12 && nz > -0.5 && isAoOccluder(bx, by, bz - 1)) occ += 1;
    if (vz >= 0.88 && nz < 0.5 && isAoOccluder(bx, by, bz + 1)) occ += 1;
    return occ > 0 ? aoVal(Math.min(2, occ)) : 1.0;
  };

  const builders: Record<RenderLayer, DynamicLayerBuilder> = {
    opaque: new DynamicLayerBuilder(),
    cutout: new DynamicLayerBuilder(),
    translucent: new DynamicLayerBuilder(),
  };
  const emissiveBuilder = new DynamicLayerBuilder();
  const ghostBuilder = new DynamicLayerBuilder();
  const translucentCentroidsList: number[] = [];
  const softwareQuads: SoftwareQuad[] = [];
  let visibleBlocks = 0;

  let bMinX = width, bMaxX = 0, bMinY = height, bMaxY = 0, bMinZ = length, bMaxZ = 0;

  const emitQuad = (
    quad: BakedQuad,
    wx: number,
    wy: number,
    wz: number,
    aoShades: [number, number, number, number],
    isEmissive = false
  ) => {
    if (isEmissive && quad.layer !== 'translucent') {
      emissiveBuilder.pushQuad(quad, wx, wy, wz, [1, 1, 1, 1], 1.12);
    } else {
      builders[quad.layer].pushQuad(quad, wx, wy, wz, aoShades, isEmissive ? 1.08 : 1.0);
    }
    if (quad.layer === 'translucent') {
      const v0 = quad.verts[0];
      const v1 = quad.verts[1];
      const v2 = quad.verts[2];
      const v3 = quad.verts[3];
      translucentCentroidsList.push(
        wx + (v0[0] + v1[0] + v2[0] + v3[0]) * 0.25,
        wy + (v0[1] + v1[1] + v2[1] + v3[1]) * 0.25,
        wz + (v0[2] + v1[2] + v2[2] + v3[2]) * 0.25
      );
    }
    if (includeSoftwareQuads) {
      const v0 = quad.verts[0];
      const v1 = quad.verts[1];
      const v2 = quad.verts[2];
      const v3 = quad.verts[3];
      const x0 = wx + v0[0], y0 = wy + v0[1], z0 = wz + v0[2];
      const x1 = wx + v1[0], y1 = wy + v1[1], z1 = wz + v1[2];
      const x2 = wx + v2[0], y2 = wy + v2[1], z2 = wz + v2[2];
      const x3 = wx + v3[0], y3 = wy + v3[1], z3 = wz + v3[2];
      const dirShade = !isEmissive && quad.shade ? directionalShade(quad.normal[0], quad.normal[1], quad.normal[2]) : 1.0;
      const avgAo = isEmissive ? 1.0 : (aoShades[0] + aoShades[1] + aoShades[2] + aoShades[3]) * 0.25;
      const shade = dirShade * avgAo;
      softwareQuads.push({
        v: [x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3],
        cx: (x0 + x1 + x2 + x3) * 0.25,
        cy: (y0 + y1 + y2 + y3) * 0.25,
        cz: (z0 + z1 + z2 + z3) * 0.25,
        nx: quad.normal[0],
        ny: quad.normal[1],
        nz: quad.normal[2],
        atlasRect: quad.atlasRect,
        uvLocal: quad.uvLocal,
        r: quad.tint[0] * shade,
        g: quad.tint[1] * shade,
        b: quad.tint[2] * shade,
        layer: quad.layer,
        doubleSided: quad.layer === 'cutout' && !quad.cullface,
      });
    }
  };

  /**
   * Authentic Minecraft 1.12.2 BlockFluidRenderer 4-corner fluid height averaging + smooth sloped meshing.
   * Eliminates stair-step gaps between water levels and double-blue tint artifacts!
   */
  const computeFluidCornerHeight = (cx: number, by: number, cz: number, fluidKind: number): number => {
    let total = 0;
    let count = 0;
    for (let dx = -1; dx <= 0; dx++) {
      for (let dz = -1; dz <= 0; dz++) {
        const nx = cx + dx;
        const nz = cz + dz;
        const abovePal = getVisiblePalIdx(nx, by + 1, nz);
        if (abovePal !== 0 && palFluidKind[abovePal] === fluidKind) {
          return 1.0;
        }
        const nbPal = getVisiblePalIdx(nx, by, nz);
        if (nbPal !== 0 && palFluidKind[nbPal] === fluidKind) {
          const lvl = palFluidLevel[nbPal];
          if (lvl >= 8) {
            return 1.0;
          }
          if (lvl === 0) {
            total += (8 / 9) * 10;
            count += 10;
          } else {
            total += Math.max(0.11, (8 - lvl) / 9);
            count += 1;
          }
        } else if (nbPal === 0 || palOpaque[nbPal] === 0) {
          // Air / non-solid block pulls fluid edge down smoothly (ignore solid walls & glass walls)
          if (nbPal === 0) {
            count += 1;
          }
        }
      }
    }
    return count > 0 ? Math.max(0.125, Math.min(1.0, total / count)) : 8 / 9;
  };

  const emitFluidBlock = (x: number, y: number, z: number, fluidKind: number, isEmissive: boolean): void => {
    const isWater = fluidKind === 1;
    const layer: RenderLayer = isWater ? 'translucent' : 'opaque';
    const abovePal = getVisiblePalIdx(x, y + 1, z);
    const sameAbove = abovePal !== 0 && palFluidKind[abovePal] === fluidKind;

    let h00: number, h10: number, h11: number, h01: number;
    if (sameAbove) {
      h00 = h10 = h11 = h01 = 1.0;
    } else {
      h00 = computeFluidCornerHeight(x, y, z, fluidKind); // NW (0, 0)
      h10 = computeFluidCornerHeight(x + 1, y, z, fluidKind); // NE (1, 0)
      h11 = computeFluidCornerHeight(x + 1, y, z + 1, fluidKind); // SE (1, 1)
      h01 = computeFluidCornerHeight(x, y, z + 1, fluidKind); // SW (0, 1)
    }

    const isSloped = Math.abs(h00 - h10) > 0.01 || Math.abs(h00 - h01) > 0.01 || Math.abs(h00 - h11) > 0.01;
    const topKey = isWater
      ? isSloped
        ? 'blocks/water_flow'
        : 'blocks/water_still'
      : isSloped
        ? 'blocks/lava_flow'
        : 'blocks/lava_still';
    const sideKey = isWater ? 'blocks/water_flow' : 'blocks/lava_flow';

    const makeFluidUV = (texKey: string, vScale = 1.0) => {
      const entry = atlas.textures[texKey] ?? atlas.textures.missing;
      const tileW = Math.min(16, entry.w);
      const tileH = Math.min(16, entry.h);
      const u0 = entry.x / atlas.width;
      const v0 = entry.y / atlas.height;
      const u1 = (entry.x + tileW) / atlas.width;
      const v1 = (entry.y + tileH * vScale) / atlas.height;
      return {
        entry,
        tileW,
        tileH: Math.max(1, Math.round(tileH * vScale)),
        uvs: [
          [u0, v0],
          [u0, v1],
          [u1, v1],
          [u1, v0],
        ] as BakedQuad['uvs'],
      };
    };

    const topUv = makeFluidUV(topKey, 1.0);
    // 1. Top sloped surface (culled only if same fluid is above)
    if (!sameAbove) {
      // Compute smooth surface normal from slope
      const sx = ((h00 + h01) - (h10 + h11)) * 0.5;
      const sz = ((h00 + h10) - (h01 + h11)) * 0.5;
      const nLen = Math.hypot(sx, 1, sz) || 1;
      const topQuad: BakedQuad = {
        verts: [
          [0, h00, 0],
          [0, h01, 1],
          [1, h11, 1],
          [1, h10, 0],
        ],
        uvs: topUv.uvs,
        atlasRect: [topUv.entry.x, topUv.entry.y, topUv.tileW, topUv.tileH],
        uvLocal: [0, 0, 0, 1, 1, 1, 1, 0],
        normal: [sx / nLen, 1 / nLen, sz / nLen],
        cullface: null,
        tint: [1, 1, 1],
        shade: isWater,
        layer,
        texKey: topKey,
      };
      emitQuad(topQuad, x, y, z, [1, 1, 1, 1], isEmissive);
    }

    // 2. Bottom face (culled against opaque or same fluid below)
    const belowPal = getVisiblePalIdx(x, y - 1, z);
    if (belowPal === 0 || (palOpaque[belowPal] === 0 && palFluidKind[belowPal] !== fluidKind)) {
      const botQuad: BakedQuad = {
        verts: [
          [0, 0.002, 1],
          [0, 0.002, 0],
          [1, 0.002, 0],
          [1, 0.002, 1],
        ],
        uvs: topUv.uvs,
        atlasRect: [topUv.entry.x, topUv.entry.y, topUv.tileW, topUv.tileH],
        uvLocal: [0, 0, 0, 1, 1, 1, 1, 0],
        normal: [0, -1, 0],
        cullface: 'down',
        tint: [1, 1, 1],
        shade: isWater,
        layer,
        texKey: topKey,
      };
      emitQuad(botQuad, x, y, z, [1, 1, 1, 1], isEmissive);
    }

    // 3. Four sloped side faces (tiny 0.002 inset prevents z-fighting with adjacent stained glass walls!)
    const inset = 0.002;
    const sides: Array<{
      dir: FaceDir;
      dx: number;
      dz: number;
      normal: [number, number, number];
      verts: BakedQuad['verts'];
      hAvg: number;
    }> = [
      {
        dir: 'north',
        dx: 0,
        dz: -1,
        normal: [0, 0, -1],
        verts: [
          [1, h10, inset],
          [1, 0, inset],
          [0, 0, inset],
          [0, h00, inset],
        ],
        hAvg: (h10 + h00) * 0.5,
      },
      {
        dir: 'south',
        dx: 0,
        dz: 1,
        normal: [0, 0, 1],
        verts: [
          [0, h01, 1 - inset],
          [0, 0, 1 - inset],
          [1, 0, 1 - inset],
          [1, h11, 1 - inset],
        ],
        hAvg: (h01 + h11) * 0.5,
      },
      {
        dir: 'east',
        dx: 1,
        dz: 0,
        normal: [1, 0, 0],
        verts: [
          [1 - inset, h11, 1],
          [1 - inset, 0, 1],
          [1 - inset, 0, 0],
          [1 - inset, h10, 0],
        ],
        hAvg: (h11 + h10) * 0.5,
      },
      {
        dir: 'west',
        dx: -1,
        dz: 0,
        normal: [-1, 0, 0],
        verts: [
          [inset, h00, 0],
          [inset, 0, 0],
          [inset, 0, 1],
          [inset, h01, 1],
        ],
        hAvg: (h00 + h01) * 0.5,
      },
    ];

    for (const sd of sides) {
      const nbPal = getVisiblePalIdx(x + sd.dx, y, z + sd.dz);
      if (nbPal !== 0 && (palOpaque[nbPal] === 1 || palFluidKind[nbPal] === fluidKind)) continue;
      const sideUv = makeFluidUV(sideKey, Math.max(0.15, Math.min(1.0, sd.hAvg)));
      const sideQuad: BakedQuad = {
        verts: sd.verts,
        uvs: sideUv.uvs,
        atlasRect: [sideUv.entry.x, sideUv.entry.y, sideUv.tileW, sideUv.tileH],
        uvLocal: [0, 0, 0, 1, 1, 1, 1, 0],
        normal: sd.normal,
        cullface: sd.dir,
        tint: [1, 1, 1],
        shade: isWater,
        layer,
        texKey: sideKey,
      };
      emitQuad(sideQuad, x, y, z, [1, 1, 1, 1], isEmissive);
    }
  };

  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = voxelIndex(x, y, z, width, length);
        const pIdx = blocks[idx];
        if (pIdx === 0 || palHidden[pIdx]) continue;
        if (regionIndex && !regions[regionIndex[idx]]?.enabled) continue;
        visibleBlocks++;
        if (x < bMinX) bMinX = x;
        if (x + 1 > bMaxX) bMaxX = x + 1;
        if (y < bMinY) bMinY = y;
        if (y + 1 > bMaxY) bMaxY = y + 1;
        if (z < bMinZ) bMinZ = z;
        if (z + 1 > bMaxZ) bMaxZ = z + 1;

        const myFluid = palFluidKind[pIdx];
        const isEmissive = palEmissive[pIdx] === 1;
        if (myFluid) {
          emitFluidBlock(x, y, z, myFluid, isEmissive);
          continue;
        }

        const baked = palModels[pIdx];
        if (!baked || baked.quads.length === 0) continue;

        const myGlass = palGlassKey[pIdx];

        for (let qi = 0; qi < baked.quads.length; qi++) {
          const q = baked.quads[qi];

          // Face culling against opaque neighbors (and same-fluid / same-glass neighbors!)
          if (q.cullface) {
            const [dx, dy, dz] = DIR_OFFSETS[q.cullface];
            const nbPal = getVisiblePalIdx(x + dx, y + dy, z + dz);
            if (nbPal !== 0) {
              if (palOpaque[nbPal] === 1) continue;
              if (myFluid && palFluidKind[nbPal] === myFluid) continue;
              if (myGlass && palGlassKey[nbPal] === myGlass) continue;
            }
          }

          let aoShades: [number, number, number, number] = [1, 1, 1, 1];
          if (!isEmissive && baked.ao && q.shade) {
            if (q.cullface) {
              aoShades = [
                computeVertexAO(x, y, z, q.cullface, q.verts[0][0], q.verts[0][1], q.verts[0][2]),
                computeVertexAO(x, y, z, q.cullface, q.verts[1][0], q.verts[1][1], q.verts[1][2]),
                computeVertexAO(x, y, z, q.cullface, q.verts[2][0], q.verts[2][1], q.verts[2][2]),
                computeVertexAO(x, y, z, q.cullface, q.verts[3][0], q.verts[3][1], q.verts[3][2]),
              ];
            } else {
              const [nx, ny, nz] = q.normal;
              aoShades = [
                computeContactAO(x, y, z, nx, ny, nz, q.verts[0][0], q.verts[0][1], q.verts[0][2]),
                computeContactAO(x, y, z, nx, ny, nz, q.verts[1][0], q.verts[1][1], q.verts[1][2]),
                computeContactAO(x, y, z, nx, ny, nz, q.verts[2][0], q.verts[2][1], q.verts[2][2]),
                computeContactAO(x, y, z, nx, ny, nz, q.verts[3][0], q.verts[3][1], q.verts[3][2]),
              ];
            }
          }

          emitQuad(q, x, y, z, aoShades, isEmissive);
        }
      }
    }
  }

  // Optional Ghost Lower Layer (Y = minY - 1) for Litematica-style layer-by-layer building alignment!
  if (ghostBelow && minY > 0) {
    const gy = minY - 1;
    const isGhostOpaque = (x: number, z: number): boolean => {
      if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
      const idx = voxelIndex(x, gy, z, width, length);
      const pIdx = blocks[idx];
      if (pIdx === 0 || palHidden[pIdx]) return false;
      if (regionIndex && !regions[regionIndex[idx]]?.enabled) return false;
      return palOpaque[pIdx] === 1;
    };

    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = voxelIndex(x, gy, z, width, length);
        const pIdx = blocks[idx];
        if (pIdx === 0 || palHidden[pIdx]) continue;
        if (regionIndex && !regions[regionIndex[idx]]?.enabled) continue;
        const baked = palModels[pIdx];
        if (!baked || baked.quads.length === 0) continue;

        for (let qi = 0; qi < baked.quads.length; qi++) {
          const q = baked.quads[qi];
          if (q.cullface === 'north' && isGhostOpaque(x, z - 1)) continue;
          if (q.cullface === 'south' && isGhostOpaque(x, z + 1)) continue;
          if (q.cullface === 'west' && isGhostOpaque(x - 1, z)) continue;
          if (q.cullface === 'east' && isGhostOpaque(x + 1, z)) continue;
          ghostBuilder.pushQuad(q, x, gy, z, [0.9, 0.9, 0.9, 0.9], 1.0);
        }
      }
    }
  }

  // Emit 3D entity geometry strictly within active voxel slice bounds
  for (const ent of schem.entities) {
    const ex = Math.floor(ent.x);
    const ey = Math.floor(ent.y);
    const ez = Math.floor(ent.z);
    if (ex < minX || ex > maxX || ey < minY || ey > maxY || ez < minZ || ez > maxZ) {
      continue;
    }
    const entQuads = buildEntityQuads112(ent.id, atlas, ent.raw);
    for (const q of entQuads) {
      emitQuad(q, ent.x, ent.y, ent.z, [1, 1, 1, 1], false);
    }
  }

  const opaque = builders.opaque.finish();
  const cutout = builders.cutout.finish();
  const translucent = builders.translucent.finish();
  const emissive = emissiveBuilder.finish();
  const ghost = ghostBuilder.finish();

  return {
    opaque,
    cutout,
    translucent,
    emissive,
    ghost,
    translucentCentroids: new Float32Array(translucentCentroidsList),
    softwareQuads,
    totalQuads: opaque.quadCount + cutout.quadCount + translucent.quadCount + emissive.quadCount,
    visibleBlocks,
    buildMs: Math.round((performance.now() - t0) * 100) / 100,
    bounds:
      visibleBlocks > 0
        ? { minX: bMinX, maxX: bMaxX, minY: bMinY, maxY: bMaxY, minZ: bMinZ, maxZ: bMaxZ }
        : { minX: 0, maxX: width, minY: 0, maxY: height, minZ: 0, maxZ: length },
  };
}
