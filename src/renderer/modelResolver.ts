import { resolve112BlockstateAsset, shortName, stateKey, type BlockState } from '../core';
import type {
  AtlasManifest,
  BlockstateVariantRef,
  ModelsManifest,
  RawModelElement,
} from './assets';

export type FaceDir = 'down' | 'up' | 'north' | 'south' | 'west' | 'east';
export type RenderLayer = 'opaque' | 'cutout' | 'translucent';

export interface BakedQuad {
  /** 4 vertices [x, y, z] in local block space (0..1, may exceed for double chests/piston heads) */
  verts: [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];
  /** 4 normalized atlas UVs [u, v] in [0..1] */
  uvs: [[number, number], [number, number], [number, number], [number, number]];
  /** Raw atlas pixel rect [x, y, w, h] for crisp Canvas 2D software drawImage */
  atlasRect: [number, number, number, number];
  /** Normalized [0..1] UVs within atlasRect for each of the 4 vertices (preserves UV rotation & flips in Software 2D!) */
  uvLocal: [number, number, number, number, number, number, number, number];
  /** Face outward normal */
  normal: [number, number, number];
  /** Cardinal cullface direction after blockstate rotation, or null if non-cullable */
  cullface: FaceDir | null;
  /** RGB tint multiplier [r, g, b] in 0..1 */
  tint: [number, number, number];
  /** Whether to apply Minecraft AO & directional shading */
  shade: boolean;
  /** Which render pass this quad belongs to */
  layer: RenderLayer;
  /** Optional texture key */
  texKey: string;
}

export interface BakedBlockModel {
  quads: BakedQuad[];
  ao: boolean;
}

const DEG2RAD = Math.PI / 180;

const FACE_NORMALS: Record<FaceDir, [number, number, number]> = {
  down: [0, -1, 0],
  up: [0, 1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

function hexToRgb(hex: number): [number, number, number] {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

/** Exact Minecraft 1.12.2 redstone wire power color curve (power 0..15). */
function redstonePowerTint(power: number): [number, number, number] {
  const p = Math.max(0, Math.min(15, power));
  const f = p / 15;
  const r = f * 0.6 + (p === 0 ? 0.3 : 0.4);
  const g = Math.max(0, f * f * 0.7 - 0.5);
  const b = Math.max(0, f * f * 0.6 - 0.7);
  return [r, g, b];
}

function getBlockTint(state: BlockState, tintindex?: number): [number, number, number] {
  if (tintindex === undefined || tintindex < 0) return [1, 1, 1];
  const s = shortName(state.name);
  if (s === 'redstone_wire') {
    return redstonePowerTint(Number(state.properties.power ?? 0));
  }
  if (s === 'grass' || s === 'tallgrass' || s === 'double_plant' || s === 'flower_pot') {
    return hexToRgb(0x79c05a); // Plains grass / potted fern
  }
  if (s === 'leaves' || s === 'leaves2') {
    const v = state.properties.variant;
    if (v === 'spruce') return hexToRgb(0x619961);
    if (v === 'birch') return hexToRgb(0x80a755);
    return hexToRgb(0x59ae30);
  }
  if (s === 'vine' || s === 'reeds') {
    return hexToRgb(0x66b847);
  }
  if (s === 'waterlily') {
    return hexToRgb(0x208030);
  }
  if (s === 'pumpkin_stem' || s === 'melon_stem') {
    const age = Number(state.properties.age ?? 7);
    return [(age * 32) / 255, (255 - age * 8) / 255, (age * 4) / 255];
  }
  return [1, 1, 1];
}

function rotatePointAround(
  p: [number, number, number],
  origin: [number, number, number],
  axis: 'x' | 'y' | 'z',
  angleDeg: number,
  rescale = false
): [number, number, number] {
  const rad = angleDeg * DEG2RAD;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  let x = p[0] - origin[0];
  let y = p[1] - origin[1];
  let z = p[2] - origin[2];

  let nx = x,
    ny = y,
    nz = z;
  if (axis === 'x') {
    ny = y * c - z * s;
    nz = y * s + z * c;
    if (rescale) {
      const k = 1 / Math.max(0.5, Math.abs(c));
      ny *= k;
      nz *= k;
    }
  } else if (axis === 'y') {
    nx = x * c + z * s;
    nz = -x * s + z * c;
    if (rescale) {
      const k = 1 / Math.max(0.5, Math.abs(c));
      nx *= k;
      nz *= k;
    }
  } else {
    nx = x * c - y * s;
    ny = x * s + y * c;
    if (rescale) {
      const k = 1 / Math.max(0.5, Math.abs(c));
      nx *= k;
      ny *= k;
    }
  }
  return [nx + origin[0], ny + origin[1], nz + origin[2]];
}

function rotateBlockstateVec(v: [number, number, number], rxDeg: number, ryDeg: number, aroundCenter: boolean): [number, number, number] {
  let x = aroundCenter ? v[0] - 0.5 : v[0];
  let y = aroundCenter ? v[1] - 0.5 : v[1];
  let z = aroundCenter ? v[2] - 0.5 : v[2];

  if (rxDeg) {
    const r = rxDeg * DEG2RAD;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const ny = y * c + z * s;
    const nz = -y * s + z * c;
    y = ny;
    z = nz;
  }
  if (ryDeg) {
    const r = ryDeg * DEG2RAD;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const nx = x * c - z * s;
    const nz = x * s + z * c;
    x = nx;
    z = nz;
  }
  return aroundCenter ? [x + 0.5, y + 0.5, z + 0.5] : [x, y, z];
}

function rotateCullface(dir: FaceDir | null, rxDeg: number, ryDeg: number): FaceDir | null {
  if (!dir) return null;
  const n = rotateBlockstateVec(FACE_NORMALS[dir], rxDeg, ryDeg, false);
  if (n[1] > 0.5) return 'up';
  if (n[1] < -0.5) return 'down';
  if (n[2] < -0.5) return 'north';
  if (n[2] > 0.5) return 'south';
  if (n[0] < -0.5) return 'west';
  if (n[0] > 0.5) return 'east';
  return null;
}

function buildFaceVerts(dir: FaceDir, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): [[number, number, number], [number, number, number], [number, number, number], [number, number, number]] {
  switch (dir) {
    case 'up':
      return [
        [x0, y1, z0],
        [x0, y1, z1],
        [x1, y1, z1],
        [x1, y1, z0],
      ];
    case 'down':
      return [
        [x0, y0, z1],
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
      ];
    case 'south':
      return [
        [x0, y1, z1],
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
      ];
    case 'north':
      return [
        [x1, y1, z0],
        [x1, y0, z0],
        [x0, y0, z0],
        [x0, y1, z0],
      ];
    case 'east':
      return [
        [x1, y1, z1],
        [x1, y0, z1],
        [x1, y0, z0],
        [x1, y1, z0],
      ];
    case 'west':
      return [
        [x0, y1, z0],
        [x0, y0, z0],
        [x0, y0, z1],
        [x0, y1, z1],
      ];
  }
}

function classifyLayer(state: BlockState, texCutout: boolean, texTranslucent: boolean): RenderLayer {
  const s = shortName(state.name);
  if (
    s === 'water' ||
    s === 'flowing_water' ||
    s === 'stained_glass' ||
    s === 'stained_glass_pane' ||
    s === 'ice' ||
    s === 'frosted_ice' ||
    s === 'slime' ||
    s === 'portal'
  ) {
    return 'translucent';
  }
  if (texTranslucent) return 'translucent';
  if (texCutout || s === 'glass' || s === 'glass_pane' || s === 'iron_bars' || s === 'leaves' || s === 'leaves2') {
    return 'cutout';
  }
  return 'opaque';
}

function makeEntityBoxQuads(
  fromPx: [number, number, number],
  toPx: [number, number, number],
  texKey: string,
  texW: number,
  texH: number,
  faceUvsPx: Partial<Record<FaceDir, [number, number, number, number]>>,
  atlas: AtlasManifest,
  rxDeg = 0,
  ryDeg = 0,
  tint: [number, number, number] = [1, 1, 1],
  layer: RenderLayer = 'opaque',
  pivot: [number, number, number] = [0.5, 0.5, 0.5]
): BakedQuad[] {
  const entry = atlas.textures[texKey] ?? atlas.textures.missing;
  const x0 = fromPx[0] / 16;
  const y0 = fromPx[1] / 16;
  const z0 = fromPx[2] / 16;
  const x1 = toPx[0] / 16;
  const y1 = toPx[1] / 16;
  const z1 = toPx[2] / 16;

  const quads: BakedQuad[] = [];
  for (const [dirStr, uvPx] of Object.entries(faceUvsPx)) {
    const dir = dirStr as FaceDir;
    if (!uvPx) continue;
    const rawVerts = buildFaceVerts(dir, x0, y0, z0, x1, y1, z1);
    const rotVerts = rawVerts.map((v) => {
      if (!rxDeg && !ryDeg) return v;
      const shifted: [number, number, number] = [v[0] - pivot[0], v[1] - pivot[1], v[2] - pivot[2]];
      const r = rotateBlockstateVec(shifted, rxDeg, ryDeg, false);
      return [r[0] + pivot[0], r[1] + pivot[1], r[2] + pivot[2]] as [number, number, number];
    }) as BakedQuad['verts'];

    const normal = rotateBlockstateVec(FACE_NORMALS[dir], rxDeg, ryDeg, false);
    const u0 = (entry.x + (uvPx[0] / texW) * entry.w) / atlas.width;
    const v0 = (entry.y + (uvPx[1] / texH) * entry.h) / atlas.height;
    const u1 = (entry.x + (uvPx[2] / texW) * entry.w) / atlas.width;
    const v1 = (entry.y + (uvPx[3] / texH) * entry.h) / atlas.height;

    const rx = entry.x + (Math.min(uvPx[0], uvPx[2]) / texW) * entry.w;
    const ry = entry.y + (Math.min(uvPx[1], uvPx[3]) / texH) * entry.h;
    const rw = Math.max(1, (Math.abs(uvPx[2] - uvPx[0]) / texW) * entry.w);
    const rh = Math.max(1, (Math.abs(uvPx[3] - uvPx[1]) / texH) * entry.h);

    const flipU = uvPx[0] > uvPx[2];
    const flipV = uvPx[1] > uvPx[3];
    const lu0 = flipU ? 1 : 0;
    const lu1 = flipU ? 0 : 1;
    const lv0 = flipV ? 1 : 0;
    const lv1 = flipV ? 0 : 1;

    quads.push({
      verts: rotVerts,
      uvs: [
        [u0, v0],
        [u0, v1],
        [u1, v1],
        [u1, v0],
      ],
      atlasRect: [rx, ry, rw, rh],
      uvLocal: [lu0, lv0, lu0, lv1, lu1, lv1, lu1, lv0],
      normal,
      cullface: null,
      tint,
      shade: true,
      layer,
      texKey,
    });
  }
  return quads;
}

function facingToRotY(facing: string): number {
  switch (facing) {
    case 'north':
      return 0;
    case 'east':
      return 90;
    case 'south':
      return 180;
    case 'west':
      return 270;
    default:
      return 0;
  }
}

function facingToShulkerRot(facing: string): [number, number] {
  switch (facing) {
    case 'up':
      return [0, 0];
    case 'down':
      return [180, 0];
    case 'north':
      return [270, 0];
    case 'south':
      return [90, 0];
    case 'east':
      return [90, 90];
    case 'west':
      return [90, 270];
    default:
      return [0, 0];
  }
}

export class ModelResolver112 {
  private cache = new Map<string, BakedBlockModel>();

  constructor(
    private readonly models: ModelsManifest,
    private readonly atlas: AtlasManifest
  ) {}

  resolve(state: BlockState): BakedBlockModel {
    const key = stateKey(state);
    const cached = this.cache.get(key);
    if (cached) return cached;

    const built = this.buildModel(state);
    this.cache.set(key, built);
    return built;
  }

  private buildModel(state: BlockState): BakedBlockModel {
    const s = shortName(state.name);
    if (s === 'air' || s === 'barrier' || s === 'structure_void') {
      return { quads: [], ao: false };
    }

    // 1. Custom 1.12.2 TESR & fluid models (blocks without static JSON models in 1.12.2)
    const special = this.buildSpecial112(state, s);
    if (special) return special;

    // 2. Standard 1.12.2 JSON blockstates (variants + multipart)
    const { file, props } = resolve112BlockstateAsset(state);
    const bs = this.models.blockstates[file];
    if (!bs) {
      return this.buildFallbackCube(state, 'missing');
    }

    const refs: BlockstateVariantRef[] = [];

    if (bs.variants) {
      const picked = this.matchVariant(bs.variants, props);
      if (picked) refs.push(picked);
    }

    if (bs.multipart) {
      for (const rule of bs.multipart) {
        if (this.matchMultipartWhen(rule.when, props)) {
          const apply = Array.isArray(rule.apply) ? rule.apply[0] : rule.apply;
          if (apply) refs.push(apply);
        }
      }
    }

    const quads: BakedQuad[] = [];
    let ao = true;
    for (const ref of refs) {
      const modelName = ref.model.replace(/^minecraft:/, '').replace(/^block\//, '');
      const flat = this.models.models[modelName];
      if (!flat) continue;
      if (!flat.ao) ao = false;
      this.bakeElements(flat.elements, state, ref.x ?? 0, ref.y ?? 0, Boolean(ref.uvlock), quads);
    }

    return { quads, ao };
  }

  private matchVariant(
    variants: Record<string, BlockstateVariantRef | BlockstateVariantRef[]>,
    props: Record<string, string>
  ): BlockstateVariantRef | null {
    const pickFirst = (v: BlockstateVariantRef | BlockstateVariantRef[] | undefined): BlockstateVariantRef | null => {
      if (!v) return null;
      return Array.isArray(v) ? v[0] ?? null : v;
    };

    if (props.__variantKey && variants[props.__variantKey]) {
      return pickFirst(variants[props.__variantKey]);
    }
    if (variants.normal) return pickFirst(variants.normal);
    if (variants['']) return pickFirst(variants['']);

    // Score each variant key by how many properties match
    let best: BlockstateVariantRef | null = null;
    let bestScore = -1;

    for (const [vKey, vVal] of Object.entries(variants)) {
      const pairs = vKey.split(',');
      let matched = true;
      let score = 0;
      for (const pair of pairs) {
        const eq = pair.indexOf('=');
        if (eq < 0) continue;
        const pk = pair.slice(0, eq);
        const pv = pair.slice(eq + 1);
        if (props[pk] === pv) {
          score += 2;
        } else if (props[pk] === undefined) {
          // Property omitted in state; minor penalty
          score += 0;
        } else {
          matched = false;
          break;
        }
      }
      if (matched && score > bestScore) {
        bestScore = score;
        best = pickFirst(vVal);
      }
    }

    if (best) return best;
    // Fallback to first variant
    const firstKey = Object.keys(variants)[0];
    return firstKey ? pickFirst(variants[firstKey]) : null;
  }

  private matchMultipartWhen(
    when: (Record<string, unknown> & { OR?: Array<Record<string, unknown>> }) | undefined,
    props: Record<string, string>
  ): boolean {
    if (!when) return true;
    if (Array.isArray(when.OR)) {
      return when.OR.some((clause) => this.matchMultipartClause(clause, props));
    }
    return this.matchMultipartClause(when, props);
  }

  private matchMultipartClause(clause: Record<string, unknown>, props: Record<string, string>): boolean {
    for (const [k, rawExpected] of Object.entries(clause)) {
      if (k === 'OR') continue;
      const actual = props[k] ?? 'false';
      const expectedStr = String(rawExpected);
      const allowed = expectedStr.split('|');
      if (!allowed.includes(actual)) return false;
    }
    return true;
  }

  private bakeElements(
    elements: RawModelElement[],
    state: BlockState,
    rxDeg: number,
    ryDeg: number,
    uvlock: boolean,
    out: BakedQuad[]
  ): void {
    for (const el of elements) {
      const x0 = el.from[0] / 16;
      const y0 = el.from[1] / 16;
      const z0 = el.from[2] / 16;
      const x1 = el.to[0] / 16;
      const y1 = el.to[1] / 16;
      const z1 = el.to[2] / 16;

      for (const [dirStr, face] of Object.entries(el.faces)) {
        const dir = dirStr as FaceDir;
        const entry = this.atlas.textures[face.texture] ?? this.atlas.textures.missing;
        let verts = buildFaceVerts(dir, x0, y0, z0, x1, y1, z1);
        let normal = FACE_NORMALS[dir];

        // 1. Element-local rotation (torches, flowers, levers, rails, etc.)
        if (el.rotation && el.rotation.angle !== 0) {
          const orig: [number, number, number] = [
            el.rotation.origin[0] / 16,
            el.rotation.origin[1] / 16,
            el.rotation.origin[2] / 16,
          ];
          verts = verts.map((v) =>
            rotatePointAround(v, orig, el.rotation!.axis, el.rotation!.angle, Boolean(el.rotation!.rescale))
          ) as BakedQuad['verts'];
          normal = rotatePointAround(normal, [0, 0, 0], el.rotation.axis, el.rotation.angle, false);
        }

        // 2. Blockstate x & y rotation
        if (rxDeg || ryDeg) {
          verts = verts.map((v) => rotateBlockstateVec(v, rxDeg, ryDeg, true)) as BakedQuad['verts'];
          normal = rotateBlockstateVec(normal, rxDeg, ryDeg, false);
        }

        const nLen = Math.hypot(normal[0], normal[1], normal[2]) || 1;
        normal = [normal[0] / nLen, normal[1] / nLen, normal[2] / nLen];

        // 3. UV mapping into atlas
        const [fu0, fv0, fu1, fv1] = face.uv;
        const u0 = (entry.x + (fu0 / 16) * entry.w) / this.atlas.width;
        const v0 = (entry.y + (fv0 / 16) * entry.h) / this.atlas.height;
        const u1 = (entry.x + (fu1 / 16) * entry.w) / this.atlas.width;
        const v1 = (entry.y + (fv1 / 16) * entry.h) / this.atlas.height;

        let uvCorners: [[number, number], [number, number], [number, number], [number, number]] = [
          [u0, v0],
          [u0, v1],
          [u1, v1],
          [u1, v0],
        ];

        // Face texture rotation + uvlock compensation (both Y and X=180 upside-down stairs!)
        let uvRotDeg = face.rotation ?? 0;
        if (uvlock && (rxDeg || ryDeg)) {
          if (dir === 'up') uvRotDeg -= ryDeg;
          else if (dir === 'down') uvRotDeg += ryDeg;
          else if (rxDeg === 180) uvRotDeg += 180;
        }
        const steps = (((Math.round(uvRotDeg / 90) % 4) + 4) % 4);
        const flipU = fu0 > fu1;
        const flipV = fv0 > fv1;
        const lu0 = flipU ? 1 : 0;
        const lu1 = flipU ? 0 : 1;
        const lv0 = flipV ? 1 : 0;
        const lv1 = flipV ? 0 : 1;
        let localCorners: [[number, number], [number, number], [number, number], [number, number]] = [
          [lu0, lv0],
          [lu0, lv1],
          [lu1, lv1],
          [lu1, lv0],
        ];
        if (steps > 0) {
          uvCorners = [
            uvCorners[steps % 4],
            uvCorners[(1 + steps) % 4],
            uvCorners[(2 + steps) % 4],
            uvCorners[(3 + steps) % 4],
          ];
          localCorners = [
            localCorners[steps % 4],
            localCorners[(1 + steps) % 4],
            localCorners[(2 + steps) % 4],
            localCorners[(3 + steps) % 4],
          ];
        }

        const ax = entry.x + (Math.min(fu0, fu1) / 16) * entry.w;
        const ay = entry.y + (Math.min(fv0, fv1) / 16) * entry.h;
        const aw = Math.max(1, (Math.abs(fu1 - fu0) / 16) * entry.w);
        const ah = Math.max(1, (Math.abs(fv1 - fv0) / 16) * entry.h);

        out.push({
          verts,
          uvs: uvCorners,
          atlasRect: [ax, ay, aw, ah],
          uvLocal: [
            localCorners[0][0], localCorners[0][1],
            localCorners[1][0], localCorners[1][1],
            localCorners[2][0], localCorners[2][1],
            localCorners[3][0], localCorners[3][1],
          ],
          normal,
          cullface: rotateCullface((face.cullface as FaceDir | undefined) ?? null, rxDeg, ryDeg),
          tint: getBlockTint(state, face.tintindex),
          shade: el.shade !== false,
          layer: classifyLayer(state, entry.cutout, entry.translucent),
          texKey: face.texture,
        });
      }
    }
  }

  private buildSpecial112(state: BlockState, s: string): BakedBlockModel | null {
    // 1. Single & Double Chests / Trapped Chests / Ender Chest
    if (s === 'chest' || s === 'trapped_chest' || s === 'ender_chest') {
      const part = state.properties.__chest_part;
      if (part === 'double_ext') {
        return { quads: [], ao: false };
      }
      const facing = state.properties.facing || 'north';
      const ry = facingToRotY(facing);

      if (part === 'double_origin' && s !== 'ender_chest') {
        const tex = s === 'trapped_chest' ? 'entity/chest/trapped_double' : 'entity/chest/normal_double';
        // Double chest spans 2 blocks along its width!
        // In local north-facing coordinates, chest extends X: [1/16 .. 31/16], Z: [1/16 .. 15/16], Y: [0 .. 14/16]
        // Wait: for north/south facing, partner is at +X; for east/west facing, partner is at +Z!
        // Let's build in canonical north orientation (latch on -Z, spans X: 1..31) and rotate around (0.5, 0.5, 0.5),
        // then adjust offset for south/west so it ALWAYS spans [0..2] in X (N/S) or [0..2] in Z (E/W)!
        const baseX0 = 1;
        const baseX1 = 31;
        const quads: BakedQuad[] = [];
        // Base box (y: 0..10) + Lid box (y: 10..14) + Latch (front -Z)
        const baseQuads = makeEntityBoxQuads(
          [baseX0, 0, 1],
          [baseX1, 10, 15],
          tex,
          128,
          64,
          {
            up: [14, 19, 44, 33],
            down: [44, 19, 74, 33],
            north: [14, 33, 44, 43],
            east: [0, 33, 14, 43],
            south: [58, 33, 88, 43],
            west: [44, 33, 58, 43],
          },
          this.atlas,
          0,
          0
        );
        const lidQuads = makeEntityBoxQuads(
          [baseX0, 10, 1],
          [baseX1, 14, 15],
          tex,
          128,
          64,
          {
            up: [14, 0, 44, 14],
            down: [44, 0, 74, 14],
            north: [14, 14, 44, 19],
            east: [0, 14, 14, 19],
            south: [58, 14, 88, 19],
            west: [44, 14, 58, 19],
          },
          this.atlas,
          0,
          0
        );
        const latchQuads = makeEntityBoxQuads(
          [15, 7, 0],
          [17, 11, 1],
          tex,
          128,
          64,
          {
            up: [1, 0, 3, 1],
            down: [3, 0, 5, 1],
            north: [1, 1, 3, 5],
            south: [4, 1, 6, 5],
            east: [0, 1, 1, 5],
            west: [3, 1, 4, 5],
          },
          this.atlas,
          0,
          0
        );
        const all = [...baseQuads, ...lidQuads, ...latchQuads];
        // Transform from north-spanning-X [0..2, 0..1, 0..1] to target facing spanning [0..2] in X (N/S) or Z (E/W)
        for (const q of all) {
          const verts = q.verts.map(([vx, vy, vz]): [number, number, number] => {
            if (facing === 'north') return [vx, vy, vz];
            if (facing === 'south') return [2 - vx, vy, 1 - vz];
            if (facing === 'east') return [1 - vz, vy, vx];
            // west: latch at -X, spans Z [0..2]
            return [vz, vy, 2 - vx];
          }) as BakedQuad['verts'];
          const n = rotateBlockstateVec(q.normal, 0, ry, false);
          quads.push({ ...q, verts, normal: n });
        }
        return { quads, ao: false };
      }

      // Single chest
      const tex =
        s === 'ender_chest'
          ? 'entity/chest/ender'
          : s === 'trapped_chest'
            ? 'entity/chest/trapped'
            : 'entity/chest/normal';
      const base = makeEntityBoxQuads(
        [1, 0, 1],
        [15, 10, 15],
        tex,
        64,
        64,
        {
          up: [14, 19, 28, 33],
          down: [28, 19, 42, 33],
          north: [14, 33, 28, 43],
          east: [0, 33, 14, 43],
          south: [42, 33, 56, 43],
          west: [28, 33, 42, 43],
        },
        this.atlas,
        0,
        ry
      );
      const lid = makeEntityBoxQuads(
        [1, 10, 1],
        [15, 14, 15],
        tex,
        64,
        64,
        {
          up: [14, 0, 28, 14],
          down: [28, 0, 42, 14],
          north: [14, 14, 28, 19],
          east: [0, 14, 14, 19],
          south: [42, 14, 56, 19],
          west: [28, 14, 42, 19],
        },
        this.atlas,
        0,
        ry
      );
      const latch = makeEntityBoxQuads(
        [7, 7, 0],
        [9, 11, 1],
        tex,
        64,
        64,
        {
          up: [1, 0, 3, 1],
          down: [3, 0, 5, 1],
          north: [1, 1, 3, 5],
          south: [4, 1, 6, 5],
          east: [0, 1, 1, 5],
          west: [3, 1, 4, 5],
        },
        this.atlas,
        0,
        ry
      );
      return { quads: [...base, ...lid, ...latch], ao: false };
    }

    // 2. All 16 Shulker Boxes
    if (s.endsWith('_shulker_box') || s === 'shulker_box') {
      const color = s === 'shulker_box' ? 'purple' : s.replace(/_shulker_box$/, '');
      const tex = this.atlas.textures[`entity/shulker/shulker_${color}`]
        ? `entity/shulker/shulker_${color}`
        : 'entity/shulker/shulker_purple';
      const [rx, ry] = facingToShulkerRot(state.properties.facing || 'up');
      const base = makeEntityBoxQuads(
        [0.04, 0, 0.04],
        [15.96, 8, 15.96],
        tex,
        64,
        64,
        {
          up: [16, 28, 32, 44],
          down: [32, 28, 48, 44],
          north: [16, 44, 32, 52],
          east: [0, 44, 16, 52],
          south: [48, 44, 64, 52],
          west: [32, 44, 48, 52],
        },
        this.atlas,
        rx,
        ry,
        [1, 1, 1],
        'cutout'
      );
      const lid = makeEntityBoxQuads(
        [0, 4, 0],
        [16, 16, 16],
        tex,
        64,
        64,
        {
          up: [16, 0, 32, 16],
          down: [32, 0, 48, 16],
          north: [16, 16, 32, 28],
          east: [0, 16, 16, 28],
          south: [48, 16, 64, 28],
          west: [32, 16, 48, 28],
        },
        this.atlas,
        rx,
        ry,
        [1, 1, 1],
        'cutout'
      );
      return { quads: [...base, ...lid], ao: true };
    }

    // 3. Water & Lava fluids (base fallback model; chunkMesher builds smooth 4-corner sloped fluid surfaces)
    if (s === 'water' || s === 'flowing_water' || s === 'lava' || s === 'flowing_lava') {
      const isWater = s.includes('water');
      const level = Number(state.properties.level ?? 0);
      const hPx = level >= 8 ? 16 : Math.max(2, Math.round(((8 - level) / 8) * 14.2));
      const texKey = isWater
        ? s === 'flowing_water'
          ? 'blocks/water_flow'
          : 'blocks/water_still'
        : s === 'flowing_lava'
          ? 'blocks/lava_flow'
          : 'blocks/lava_still';
      const entry = this.atlas.textures[texKey] ?? this.atlas.textures.missing;
      // 1.12.2 water_still / water_flow textures are already pre-colored blue — never double-tint!
      const tint: [number, number, number] = [1, 1, 1];
      const layer: RenderLayer = isWater ? 'translucent' : 'opaque';
      const y1 = hPx / 16;
      // water_flow is 32x32 (2x2 tiles); sample 16x16 sub-tile for authentic 1.12.2 texel density
      const tileW = Math.min(16, entry.w);
      const tileH = Math.min(16, entry.h);

      const quads: BakedQuad[] = [];
      const dirs: FaceDir[] = ['up', 'down', 'north', 'south', 'east', 'west'];
      for (const dir of dirs) {
        const verts = buildFaceVerts(dir, 0, 0, 0, 1, y1, 1);
        const u0 = entry.x / this.atlas.width;
        const v0 = entry.y / this.atlas.height;
        const u1 = (entry.x + tileW) / this.atlas.width;
        const v1 = (entry.y + tileH) / this.atlas.height;
        quads.push({
          verts,
          uvs: [
            [u0, v0],
            [u0, v1],
            [u1, v1],
            [u1, v0],
          ],
          atlasRect: [entry.x, entry.y, tileW, tileH],
          uvLocal: [0, 0, 0, 1, 1, 1, 1, 0],
          normal: FACE_NORMALS[dir],
          cullface: dir === 'up' && hPx < 16 ? null : dir,
          tint,
          shade: isWater,
          layer,
          texKey,
        });
      }
      return { quads, ao: false };
    }

    // 4. Beds (16 colors in 1.12.2)
    if (s === 'bed') {
      const color = state.properties.color || 'red';
      const tex = this.atlas.textures[`entity/bed/${color}`] ? `entity/bed/${color}` : 'entity/bed/red';
      const part = state.properties.part || 'foot';
      const facing = state.properties.facing || 'north';
      const ry = facingToRotY(facing);
      const isHead = part === 'head';
      const mattress = makeEntityBoxQuads(
        [0, 3, 0],
        [16, 9, 16],
        tex,
        64,
        64,
        isHead
          ? {
              up: [6, 6, 22, 22],
              down: [28, 6, 44, 22],
              north: [6, 0, 22, 6],
              east: [22, 6, 28, 22],
              west: [0, 6, 6, 22],
            }
          : {
              up: [6, 28, 22, 44],
              down: [28, 28, 44, 44],
              south: [22, 22, 38, 28],
              east: [22, 28, 28, 44],
              west: [0, 28, 6, 44],
            },
        this.atlas,
        0,
        ry
      );
      const legUvs = {
        north: [50, 3, 53, 6] as [number, number, number, number],
        south: [50, 3, 53, 6] as [number, number, number, number],
        east: [50, 3, 53, 6] as [number, number, number, number],
        west: [50, 3, 53, 6] as [number, number, number, number],
        down: [50, 0, 53, 3] as [number, number, number, number],
      };
      const legZ0 = isHead ? 0 : 13;
      const legZ1 = isHead ? 3 : 16;
      const legL = makeEntityBoxQuads([0, 0, legZ0], [3, 3, legZ1], tex, 64, 64, legUvs, this.atlas, 0, ry);
      const legR = makeEntityBoxQuads([13, 0, legZ0], [16, 3, legZ1], tex, 64, 64, legUvs, this.atlas, 0, ry);
      return { quads: [...mattress, ...legL, ...legR], ao: false };
    }

    // 5. Standing & Wall Signs
    if (s === 'standing_sign' || s === 'wall_sign') {
      const tex = 'entity/sign';
      if (s === 'wall_sign') {
        const ry = facingToRotY(state.properties.facing || 'north');
        const board = makeEntityBoxQuads(
          [0, 4.5, 14.5],
          [16, 12.5, 16],
          tex,
          64,
          32,
          {
            north: [2, 2, 26, 14],
            south: [28, 2, 52, 14],
            up: [2, 0, 26, 2],
            down: [26, 0, 50, 2],
            east: [0, 2, 2, 14],
            west: [26, 2, 28, 14],
          },
          this.atlas,
          0,
          ry
        );
        return { quads: board, ao: false };
      }
      const rot = ((Number(state.properties.rotation ?? 0) & 15) * 22.5);
      const post = makeEntityBoxQuads(
        [7, 0, 7],
        [9, 9, 9],
        tex,
        64,
        32,
        {
          north: [2, 16, 4, 30],
          south: [6, 16, 8, 30],
          east: [0, 16, 2, 30],
          west: [4, 16, 6, 30],
        },
        this.atlas,
        0,
        rot
      );
      const board = makeEntityBoxQuads(
        [0, 9, 7],
        [16, 17, 9],
        tex,
        64,
        32,
        {
          north: [2, 2, 26, 14],
          south: [28, 2, 52, 14],
          up: [2, 0, 26, 2],
          down: [26, 0, 50, 2],
          east: [0, 2, 2, 14],
          west: [26, 2, 28, 14],
        },
        this.atlas,
        0,
        rot
      );
      return { quads: [...post, ...board], ao: false };
    }

    // 6. Standing & Wall Banners
    if (s === 'standing_banner' || s === 'wall_banner') {
      const tex = 'entity/banner_base';
      const ry =
        s === 'wall_banner'
          ? facingToRotY(state.properties.facing || 'north')
          : (Number(state.properties.rotation ?? 0) & 15) * 22.5;
      const cloth = makeEntityBoxQuads(
        [1, 1, 7],
        [15, 22, 8.5],
        tex,
        64,
        64,
        {
          north: [1, 1, 21, 41],
          south: [22, 1, 42, 41],
          up: [1, 0, 21, 1],
          down: [21, 0, 41, 1],
          east: [0, 1, 1, 41],
          west: [21, 1, 22, 41],
        },
        this.atlas,
        0,
        ry
      );
      return { quads: cloth, ao: false };
    }

    // 7. Skulls / End Portal / Piston Extension
    if (s === 'skull') {
      const ry = facingToRotY(state.properties.facing || 'north');
      return {
        quads: makeEntityBoxQuads(
          [4, 0, 4],
          [12, 8, 12],
          'blocks/soul_sand',
          16,
          16,
          { up: [0, 0, 16, 16], down: [0, 0, 16, 16], north: [0, 0, 16, 16], south: [0, 0, 16, 16], east: [0, 0, 16, 16], west: [0, 0, 16, 16] },
          this.atlas,
          0,
          ry
        ),
        ao: false,
      };
    }

    if (s === 'end_portal' || s === 'end_gateway') {
      return {
        quads: makeEntityBoxQuads(
          [0, 0, 0],
          [16, 12, 16],
          'blocks/obsidian',
          16,
          16,
          { up: [0, 0, 16, 16], down: [0, 0, 16, 16] },
          this.atlas,
          0,
          0,
          [0.08, 0.05, 0.14]
        ),
        ao: false,
      };
    }

    if (s === 'piston_extension') {
      return this.buildFallbackCube(state, 'blocks/piston_side');
    }

    return null;
  }

  private buildFallbackCube(state: BlockState, texKey: string): BakedBlockModel {
    const entry = this.atlas.textures[texKey] ?? this.atlas.textures.missing;
    const quads: BakedQuad[] = [];
    const dirs: FaceDir[] = ['up', 'down', 'north', 'south', 'east', 'west'];
    const u0 = entry.x / this.atlas.width;
    const v0 = entry.y / this.atlas.height;
    const u1 = (entry.x + entry.w) / this.atlas.width;
    const v1 = (entry.y + entry.h) / this.atlas.height;
    for (const dir of dirs) {
      quads.push({
        verts: buildFaceVerts(dir, 0, 0, 0, 1, 1, 1),
        uvs: [
          [u0, v0],
          [u0, v1],
          [u1, v1],
          [u1, v0],
        ],
        atlasRect: [entry.x, entry.y, entry.w, entry.h],
        uvLocal: [0, 0, 0, 1, 1, 1, 1, 0],
        normal: FACE_NORMALS[dir],
        cullface: dir,
        tint: getBlockTint(state, -1),
        shade: true,
        layer: 'opaque',
        texKey,
      });
    }
    return { quads, ao: true };
  }
}

/**
 * Builds crisp 3D geometry for 1.12.2 entities (minecarts, hopper/chest/tnt/furnace minecarts,
 * item frames, armor stands) so technical redstone & storage builds render completely!
 */
export function buildEntityQuads112(
  entityId: string,
  atlas: AtlasManifest,
  raw?: Record<string, unknown>
): BakedQuad[] {
  const s = shortName(entityId);

  // 1. Item Frames (ubiquitous on 1.12.2 storage halls!)
  if (s === 'item_frame') {
    // In 1.12.2 NBT, Facing byte: 0=south(+Z), 1=west(-X), 2=north(-Z), 3=east(+X)
    const fByte = Number(raw?.Facing ?? 0);
    const ry = fByte === 0 ? 180 : fByte === 1 ? 270 : fByte === 2 ? 0 : 90;
    const frame = makeEntityBoxQuads(
      [2, 2, 15],
      [14, 14, 16],
      'blocks/planks_birch',
      16,
      16,
      {
        north: [0, 0, 16, 16],
        south: [0, 0, 16, 16],
        up: [0, 0, 16, 2],
        down: [0, 0, 16, 2],
        east: [0, 0, 2, 16],
        west: [0, 0, 2, 16],
      },
      atlas,
      0,
      ry
    );
    const inner = makeEntityBoxQuads(
      [3, 3, 14.8],
      [13, 13, 15.2],
      'blocks/itemframe_background',
      16,
      16,
      { north: [2, 2, 14, 14] },
      atlas,
      0,
      ry
    );
    return [...frame, ...inner].map((q) => ({
      ...q,
      verts: q.verts.map(([x, y, z]) => [x - 0.5, y - 0.5, z - 0.5]) as BakedQuad['verts'],
    }));
  }

  // 2. Armor Stands
  if (s === 'armor_stand') {
    const base = makeEntityBoxQuads(
      [2, 0, 2],
      [14, 1.5, 14],
      'blocks/stone_slab_top',
      16,
      16,
      { up: [0, 0, 16, 16], down: [0, 0, 16, 16], north: [0, 0, 16, 2], south: [0, 0, 16, 2], east: [0, 0, 16, 2], west: [0, 0, 16, 2] },
      atlas
    );
    const post = makeEntityBoxQuads(
      [6.5, 1.5, 6.5],
      [9.5, 26, 9.5],
      'blocks/planks_oak',
      16,
      16,
      { up: [0, 0, 4, 4], north: [0, 0, 4, 16], south: [0, 0, 4, 16], east: [0, 0, 4, 16], west: [0, 0, 4, 16] },
      atlas
    );
    const shoulders = makeEntityBoxQuads(
      [2, 20, 6.5],
      [14, 23, 9.5],
      'blocks/planks_oak',
      16,
      16,
      { up: [0, 0, 16, 4], down: [0, 0, 16, 4], north: [0, 0, 16, 4], south: [0, 0, 16, 4], east: [0, 0, 4, 4], west: [0, 0, 4, 4] },
      atlas
    );
    return [...base, ...post, ...shoulders].map((q) => ({
      ...q,
      verts: q.verts.map(([x, y, z]) => [x - 0.5, y, z - 0.5]) as BakedQuad['verts'],
    }));
  }

  // 3. Authentic Minecraft 1.12.2 Hollow Open-Top Minecarts + Miniature 3D Cargo Blocks!
  if (!s.includes('minecart')) return [];
  const tex = 'entity/minecart';
  const rawQuads: BakedQuad[] = [];

  // Read entity yaw from NBT Rotation[0] so minecarts align cleanly along N/S or E/W tracks
  let yawDeg = 0;
  if (Array.isArray(raw?.Rotation) && typeof raw.Rotation[0] === 'number') {
    yawDeg = raw.Rotation[0];
  }

  // Exact Minecraft 1.12.2 ModelMinecart geometry (centered around [8, 0, 8] in 0..16 px space):
  // Length = 20px (X: -2..18), Width = 16px (Z: 0..16), Height = 10px (Y: 1..11, sitting cleanly on rail)
  // Exact 64x32 entity/minecart UV regions:
  //   Outer side wall: [2, 2, 18, 10]
  //   Inner dotted wall: [20, 2, 36, 10]
  //   Wall top rim: [2, 0, 18, 2]
  //   Bottom plate underside: [2, 12, 22, 28]
  //   Inner brown floor: [46, 12, 62, 24]
  const wallRim: [number, number, number, number] = [2, 0, 18, 2];
  const endWallRim: [number, number, number, number] = [2, 0, 4, 2];
  const outerWall: [number, number, number, number] = [2, 2, 18, 10];
  const innerWall: [number, number, number, number] = [20, 2, 36, 10];

  // Bottom floor slab (20x2x16 px)
  rawQuads.push(
    ...makeEntityBoxQuads(
      [-2, 1, 0],
      [18, 3, 16],
      tex,
      64,
      32,
      {
        down: [2, 12, 22, 28],
        up: [46, 12, 62, 24],
        north: wallRim,
        south: wallRim,
        east: wallRim,
        west: wallRim,
      },
      atlas
    )
  );
  // West end wall (-X: -2..0, Y: 3..11, Z: 0..16)
  rawQuads.push(
    ...makeEntityBoxQuads(
      [-2, 3, 0],
      [0, 11, 16],
      tex,
      64,
      32,
      { up: endWallRim, west: outerWall, east: innerWall, north: [2, 2, 4, 10], south: [16, 2, 18, 10] },
      atlas
    )
  );
  // East end wall (+X: 16..18, Y: 3..11, Z: 0..16)
  rawQuads.push(
    ...makeEntityBoxQuads(
      [16, 3, 0],
      [18, 11, 16],
      tex,
      64,
      32,
      { up: endWallRim, east: outerWall, west: innerWall, north: [16, 2, 18, 10], south: [2, 2, 4, 10] },
      atlas
    )
  );
  // North side wall (-Z: 0..2, X: 0..16, Y: 3..11)
  rawQuads.push(
    ...makeEntityBoxQuads(
      [0, 3, 0],
      [16, 11, 2],
      tex,
      64,
      32,
      { up: wallRim, north: outerWall, south: innerWall },
      atlas
    )
  );
  // South side wall (+Z: 14..16, X: 0..16, Y: 3..11)
  rawQuads.push(
    ...makeEntityBoxQuads(
      [0, 3, 14],
      [16, 11, 16],
      tex,
      64,
      32,
      { up: wallRim, south: outerWall, north: innerWall },
      atlas
    )
  );

  // Authentic miniature 0.75x 3D cargo block seated cleanly inside the open minecart tub (X: 2..14, Z: 2..14, Y: 3..15)
  const addScaledBlock = (
    fromPx: [number, number, number],
    toPx: [number, number, number],
    texKey: string,
    texW: number,
    texH: number,
    uvs: Partial<Record<FaceDir, [number, number, number, number]>>,
    layer: RenderLayer = 'opaque'
  ) => {
    // Map standard 0..16 block coordinates into 0.75x miniature centered in [2..14, 3..15, 2..14]
    const sc = 0.75;
    const f: [number, number, number] = [2 + fromPx[0] * sc, 3 + fromPx[1] * sc, 2 + fromPx[2] * sc];
    const t: [number, number, number] = [2 + toPx[0] * sc, 3 + toPx[1] * sc, 2 + toPx[2] * sc];
    rawQuads.push(...makeEntityBoxQuads(f, t, texKey, texW, texH, uvs, atlas, 0, 0, [1, 1, 1], layer));
  };

  if (s === 'hopper_minecart') {
    // Authentic multi-part 3D Hopper (recessed dark basin + 4 top walls + middle funnel + spout)
    const full16: [number, number, number, number] = [0, 0, 16, 16];
    // Lower spout
    addScaledBlock([6, 0, 6], [10, 4, 10], 'blocks/hopper_outside', 16, 16, {
      north: [6, 12, 10, 16],
      south: [6, 12, 10, 16],
      east: [6, 12, 10, 16],
      west: [6, 12, 10, 16],
      down: [6, 6, 10, 10],
    });
    // Middle funnel body
    addScaledBlock([4, 4, 4], [12, 10, 12], 'blocks/hopper_outside', 16, 16, {
      north: [4, 6, 12, 12],
      south: [4, 6, 12, 12],
      east: [4, 6, 12, 12],
      west: [4, 6, 12, 12],
      down: [4, 4, 12, 12],
    });
    // Basin inner floor (dark hopper_inside!)
    addScaledBlock([2, 10, 2], [14, 11, 14], 'blocks/hopper_inside', 16, 16, { up: [2, 2, 14, 14] });
    // 4 upper hopper rim walls
    addScaledBlock([0, 10, 0], [16, 16, 2], 'blocks/hopper_outside', 16, 16, {
      north: [0, 0, 16, 6],
      south: [0, 0, 16, 6],
      east: [0, 0, 2, 6],
      west: [0, 0, 2, 6],
      down: [0, 0, 16, 2],
    });
    addScaledBlock([0, 10, 14], [16, 16, 16], 'blocks/hopper_outside', 16, 16, {
      north: [0, 0, 16, 6],
      south: [0, 0, 16, 6],
      east: [0, 0, 2, 6],
      west: [0, 0, 2, 6],
      down: [0, 14, 16, 16],
    });
    addScaledBlock([0, 10, 2], [2, 16, 14], 'blocks/hopper_outside', 16, 16, {
      west: [2, 0, 14, 6],
      east: [2, 0, 14, 6],
      down: [0, 2, 2, 14],
    });
    addScaledBlock([14, 10, 2], [16, 16, 14], 'blocks/hopper_outside', 16, 16, {
      east: [2, 0, 14, 6],
      west: [2, 0, 14, 6],
      down: [14, 2, 16, 14],
    });
    // Top rim border with hopper_top cutout texture
    addScaledBlock([0, 15.9, 0], [16, 16, 16], 'blocks/hopper_top', 16, 16, { up: full16 }, 'cutout');
  } else if (s === 'chest_minecart') {
    // Authentic miniature 3D Chest with lid seam and iron clasp latch
    const cTex = 'entity/chest/normal';
    addScaledBlock([1, 0, 1], [15, 10, 15], cTex, 64, 64, {
      up: [14, 19, 28, 33],
      down: [28, 19, 42, 33],
      north: [14, 33, 28, 43],
      east: [0, 33, 14, 43],
      south: [42, 33, 56, 43],
      west: [28, 33, 42, 43],
    });
    addScaledBlock([1, 10, 1], [15, 14, 15], cTex, 64, 64, {
      up: [14, 0, 28, 14],
      down: [28, 0, 42, 14],
      north: [14, 14, 28, 19],
      east: [0, 14, 14, 19],
      south: [42, 14, 56, 19],
      west: [28, 14, 42, 19],
    });
    addScaledBlock([7, 7, 0], [9, 11, 1], cTex, 64, 64, {
      up: [1, 0, 3, 1],
      down: [3, 0, 5, 1],
      north: [1, 1, 3, 5],
      south: [4, 1, 6, 5],
      east: [0, 1, 1, 5],
      west: [3, 1, 4, 5],
    });
  } else if (s === 'furnace_minecart') {
    const f16: [number, number, number, number] = [0, 0, 16, 16];
    addScaledBlock([0, 0, 0], [16, 16, 16], 'blocks/furnace_top', 16, 16, { up: f16, down: f16 });
    addScaledBlock([0, 0, 0], [16, 16, 16], 'blocks/furnace_front_off', 16, 16, { north: f16 });
    addScaledBlock([0, 0, 0], [16, 16, 16], 'blocks/furnace_side', 16, 16, { south: f16, east: f16, west: f16 });
  } else if (s === 'tnt_minecart') {
    const f16: [number, number, number, number] = [0, 0, 16, 16];
    addScaledBlock([0, 0, 0], [16, 16, 16], 'blocks/tnt_top', 16, 16, { up: f16 });
    addScaledBlock([0, 0, 0], [16, 16, 16], 'blocks/tnt_bottom', 16, 16, { down: f16 });
    addScaledBlock([0, 0, 0], [16, 16, 16], 'blocks/tnt_side', 16, 16, { north: f16, south: f16, east: f16, west: f16 });
  } else if (s === 'spawner_minecart') {
    const f16: [number, number, number, number] = [0, 0, 16, 16];
    addScaledBlock([0, 0, 0], [16, 16, 16], 'blocks/mob_spawner', 16, 16, {
      up: f16,
      down: f16,
      north: f16,
      south: f16,
      east: f16,
      west: f16,
    }, 'cutout');
  } else if (s === 'commandblock_minecart') {
    const f16: [number, number, number, number] = [0, 0, 16, 16];
    addScaledBlock([0, 0, 0], [16, 16, 16], 'blocks/command_block_side', 16, 16, {
      up: f16,
      down: f16,
      north: f16,
      south: f16,
      east: f16,
      west: f16,
    });
  }

  // Center around (0, 0, 0) and apply NBT yaw rotation cleanly
  const rad = (-yawDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const sn = Math.sin(rad);
  const rotPt = ([vx, vy, vz]: [number, number, number]): [number, number, number] => {
    const cx = vx - 0.5;
    const cz = vz - 0.5;
    return [cx * c - cz * sn, vy, cx * sn + cz * c];
  };
  const rotNorm = ([nx, ny, nz]: [number, number, number]): [number, number, number] => [
    nx * c - nz * sn,
    ny,
    nx * sn + nz * c,
  ];

  return rawQuads.map((q) => ({
    ...q,
    verts: [rotPt(q.verts[0]), rotPt(q.verts[1]), rotPt(q.verts[2]), rotPt(q.verts[3])],
    normal: rotNorm(q.normal),
  }));
}
