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
  colors: Float32Array;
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
  /** 3 floats (cx, cy, cz) per translucent quad for dynamic WebGL back-to-front sorting */
  translucentCentroids: Float32Array;
  softwareQuads: SoftwareQuad[];
  totalQuads: number;
  visibleBlocks: number;
  buildMs: number;
}

class DynamicLayerBuilder {
  private pos: number[] = [];
  private norm: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];
  quadCount = 0;

  pushQuad(
    quad: BakedQuad,
    wx: number,
    wy: number,
    wz: number,
    aoShades: [number, number, number, number]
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
      const shade = dirShade * aoShades[i];
      this.col.push(tr * shade, tg * shade, tb * shade);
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
      indices: new Uint32Array(this.idx),
      quadCount: this.quadCount,
    };
  }
}

function directionalShade(nx: number, ny: number, nz: number): number {
  if (ny > 0.5) return 1.0;
  if (ny < -0.5) return 0.52;
  if (Math.abs(nz) > Math.abs(nx)) return 0.82;
  return 0.68;
}

const DIR_OFFSETS: Record<FaceDir, [number, number, number]> = {
  down: [0, -1, 0],
  up: [0, 1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

function rgbToHex(r: number, g: number, b: number): string {
  const ri = Math.max(0, Math.min(255, Math.round(r * 255)));
  const gi = Math.max(0, Math.min(255, Math.round(g * 255)));
  const bi = Math.max(0, Math.min(255, Math.round(b * 255)));
  if (ri >= 253 && gi >= 253 && bi >= 253) return '';
  return `#${((ri << 16) | (gi << 8) | bi).toString(16).padStart(6, '0')}`;
}

export interface MeshBuildOptions {
  slice: SliceBounds;
  hiddenBlocks?: Set<string>;
  includeSoftwareQuads?: boolean;
}

/**
 * Builds fast culled + AO-shaded merged scene geometry (opaque, cutout, translucent)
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
  const { slice, hiddenBlocks, includeSoftwareQuads = false } = options;

  const minX = Math.max(0, slice.minX);
  const maxX = Math.min(width - 1, slice.maxX);
  const minY = Math.max(0, slice.minY);
  const maxY = Math.min(height - 1, slice.maxY);
  const minZ = Math.max(0, slice.minZ);
  const maxZ = Math.min(length - 1, slice.maxZ);

  // Precompute palette opacity, hidden flags, and baked block models ONCE per palette entry (8x faster meshing!)
  const palLen = palette.length;
  const palOpaque = new Uint8Array(palLen);
  const palHidden = new Uint8Array(palLen);
  const palFluidKind = new Uint8Array(palLen); // 1=water, 2=lava
  const palGlassKey = new Array<string>(palLen);
  const palModels = new Array<ReturnType<ModelResolver112['resolve']>>(palLen);

  for (let i = 1; i < palLen; i++) {
    const st = palette[i];
    const s = shortName(st.name);
    if (hiddenBlocks && (hiddenBlocks.has(st.name) || hiddenBlocks.has(s))) {
      palHidden[i] = 1;
      continue;
    }
    if (isFullOpaqueCube112(st)) {
      palOpaque[i] = 1;
    }
    if (s === 'water' || s === 'flowing_water') palFluidKind[i] = 1;
    else if (s === 'lava' || s === 'flowing_lava') palFluidKind[i] = 2;
    else if (s === 'glass' || s === 'stained_glass' || s === 'ice' || s === 'slime') {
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

  const isOccluder = (x: number, y: number, z: number): boolean => {
    const pIdx = getVisiblePalIdx(x, y, z);
    return pIdx !== 0 && palOpaque[pIdx] === 1;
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
    // Only compute AO on full-block cardinal faces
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
      s1 = isOccluder(fx + ox, fy, fz) ? 1 : 0;
      s2 = isOccluder(fx, fy, fz + oz) ? 1 : 0;
      c = isOccluder(fx + ox, fy, fz + oz) ? 1 : 0;
    } else if (dir === 'north' || dir === 'south') {
      const ox = vx < 0.5 ? -1 : 1;
      const oy = vy < 0.5 ? -1 : 1;
      s1 = isOccluder(fx + ox, fy, fz) ? 1 : 0;
      s2 = isOccluder(fx, fy + oy, fz) ? 1 : 0;
      c = isOccluder(fx + ox, fy + oy, fz) ? 1 : 0;
    } else {
      const oy = vy < 0.5 ? -1 : 1;
      const oz = vz < 0.5 ? -1 : 1;
      s1 = isOccluder(fx, fy + oy, fz) ? 1 : 0;
      s2 = isOccluder(fx, fy, fz + oz) ? 1 : 0;
      c = isOccluder(fx, fy + oy, fz + oz) ? 1 : 0;
    }

    const occ = s1 && s2 ? 3 : s1 + s2 + c;
    return 1.0 - occ * 0.17;
  };

  const builders: Record<RenderLayer, DynamicLayerBuilder> = {
    opaque: new DynamicLayerBuilder(),
    cutout: new DynamicLayerBuilder(),
    translucent: new DynamicLayerBuilder(),
  };
  const translucentCentroidsList: number[] = [];
  const softwareQuads: SoftwareQuad[] = [];
  let visibleBlocks = 0;

  const emitQuad = (
    quad: BakedQuad,
    wx: number,
    wy: number,
    wz: number,
    aoShades: [number, number, number, number]
  ) => {
    builders[quad.layer].pushQuad(quad, wx, wy, wz, aoShades);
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
      const dirShade = quad.shade ? directionalShade(quad.normal[0], quad.normal[1], quad.normal[2]) : 1.0;
      const avgAo = (aoShades[0] + aoShades[1] + aoShades[2] + aoShades[3]) * 0.25;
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

  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = voxelIndex(x, y, z, width, length);
        const pIdx = blocks[idx];
        if (pIdx === 0 || palHidden[pIdx]) continue;
        if (regionIndex && !regions[regionIndex[idx]]?.enabled) continue;
        visibleBlocks++;

        const baked = palModels[pIdx];
        if (!baked || baked.quads.length === 0) continue;

        const myFluid = palFluidKind[pIdx];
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
          if (baked.ao && q.shade && q.cullface) {
            aoShades = [
              computeVertexAO(x, y, z, q.cullface, q.verts[0][0], q.verts[0][1], q.verts[0][2]),
              computeVertexAO(x, y, z, q.cullface, q.verts[1][0], q.verts[1][1], q.verts[1][2]),
              computeVertexAO(x, y, z, q.cullface, q.verts[2][0], q.verts[2][1], q.verts[2][2]),
              computeVertexAO(x, y, z, q.cullface, q.verts[3][0], q.verts[3][1], q.verts[3][2]),
            ];
          }

          emitQuad(q, x, y, z, aoShades);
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
      emitQuad(q, ent.x, ent.y, ent.z, [1, 1, 1, 1]);
    }
  }

  const opaque = builders.opaque.finish();
  const cutout = builders.cutout.finish();
  const translucent = builders.translucent.finish();

  return {
    opaque,
    cutout,
    translucent,
    translucentCentroids: new Float32Array(translucentCentroidsList),
    softwareQuads,
    totalQuads: opaque.quadCount + cutout.quadCount + translucent.quadCount,
    visibleBlocks,
    buildMs: Math.round((performance.now() - t0) * 100) / 100,
  };
}
