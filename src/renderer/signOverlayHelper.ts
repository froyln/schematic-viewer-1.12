import { getBlockAt, shortName, voxelIndex, type LoadedSchematic, type SliceBounds } from '../core';

export interface SignQuadPlacement {
  position: [number, number, number];
  /** World center of the sign text plane */
  cx: number;
  cy: number;
  cz: number;
  /** Outward unit normal of the sign text face */
  nx: number;
  ny: number;
  nz: number;
  /** Three.js Y rotation (radians) aligning PlaneGeometry (+Z normal) with outward normal */
  rotY: number;
  width: number;
  height: number;
  /** 4 world corners in TL, BL, BR, TR order (matching UV [0,0], [0,1], [1,1], [1,0]) */
  corners: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  lines: string[];
}

/**
 * Computes exact world-space front-face placements for all visible standing & wall signs
 * matching `modelResolver.ts` box dimensions:
 *  - wall_sign: [0, 4.5, 14.5]..[16, 12.5, 16] rotated by facingToRotY
 *  - standing_sign: [0, 9, 7]..[16, 17, 9] rotated by rotation * 22.5°
 * Places text 0.009 blocks strictly IN FRONT of the wooden face so it never z-fights or hides inside the board.
 */
export function collectVisibleSignPlacements(
  loaded: LoadedSchematic | null,
  slice: SliceBounds,
  hiddenBlocks?: Set<string>
): SignQuadPlacement[] {
  if (!loaded || loaded.signs.length === 0) return [];
  const s = loaded.schematic;
  const out: SignQuadPlacement[] = [];

  for (const sg of loaded.signs) {
    const [sx, sy, sz] = sg.position;
    if (
      sx < slice.minX ||
      sx > slice.maxX ||
      sy < slice.minY ||
      sy > slice.maxY ||
      sz < slice.minZ ||
      sz > slice.maxZ
    ) {
      continue;
    }
    if (s.regionIndex) {
      const idx = voxelIndex(sx, sy, sz, s.width, s.length);
      if (!s.regions[s.regionIndex[idx]]?.enabled) continue;
    }

    const st = getBlockAt(s, sx, sy, sz);
    const sn = shortName(st.name);
    if (sn !== 'standing_sign' && sn !== 'wall_sign') continue;
    if (hiddenBlocks && (hiddenBlocks.has(st.name) || hiddenBlocks.has(sn) || hiddenBlocks.has('sign'))) continue;

    const width = 0.94;
    const height = 0.46;
    const eps = 0.009;

    let cx: number, cy: number, cz: number, rotY: number;

    if (sn === 'wall_sign') {
      const facing = st.properties.facing || 'north';
      const frontDist = 14.5 / 16; // 0.90625
      const backDist = 1.5 / 16; // 0.09375
      cy = sy + 8.5 / 16; // 0.53125
      if (facing === 'south') {
        cx = sx + 0.5;
        cz = sz + backDist + eps;
        rotY = 0;
      } else if (facing === 'east') {
        cx = sx + backDist + eps;
        cz = sz + 0.5;
        rotY = Math.PI / 2;
      } else if (facing === 'west') {
        cx = sx + frontDist - eps;
        cz = sz + 0.5;
        rotY = -Math.PI / 2;
      } else {
        // north (default)
        cx = sx + 0.5;
        cz = sz + frontDist - eps;
        rotY = Math.PI;
      }
    } else {
      const rotIdx = Number(st.properties.rotation ?? 0) & 15;
      // Minecraft 1.12.2 standing_sign: 0 = South (+Z), 4 = West (-X), 8 = North (-Z), 12 = East (+X)
      rotY = -(rotIdx * Math.PI) / 8;
      // Board spans z = 7/16..9/16 (half-thickness = 1/16 = 0.0625), y = 9/16..17/16 (center = 13/16 = 0.8125)
      const faceOut = 1 / 16 + eps; // 0.0715 — strictly in front of the wood board!
      cx = sx + 0.5 + Math.sin(rotY) * faceOut;
      cy = sy + 13 / 16;
      cz = sz + 0.5 + Math.cos(rotY) * faceOut;
    }

    // Outward normal (rotated +Z) & local right axis (rotated +X)
    const nx = Math.sin(rotY);
    const ny = 0;
    const nz = Math.cos(rotY);
    const rx = Math.cos(rotY);
    const rz = -Math.sin(rotY);

    const hw = width * 0.5;
    const hh = height * 0.5;

    // 4 corners in TL, BL, BR, TR order (matching texture UV (0,0), (0,1), (1,1), (1,0))
    const tl: [number, number, number] = [cx - rx * hw, cy + hh, cz - rz * hw];
    const bl: [number, number, number] = [cx - rx * hw, cy - hh, cz - rz * hw];
    const br: [number, number, number] = [cx + rx * hw, cy - hh, cz + rz * hw];
    const tr: [number, number, number] = [cx + rx * hw, cy + hh, cz + rz * hw];

    out.push({
      position: sg.position,
      cx,
      cy,
      cz,
      nx,
      ny,
      nz,
      rotY,
      width,
      height,
      corners: [tl, bl, br, tr],
      lines: sg.lines,
    });
  }

  return out;
}

/**
 * Renders crisp, high-contrast Minecraft sign text onto a 512×256 transparent canvas.
 */
export function renderSignTextCanvas(lines: string[]): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, c.width, c.height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 44px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

  for (let li = 0; li < 4; li++) {
    const raw = (lines[li] || '').trim();
    if (!raw) continue;
    const text = raw.slice(0, 26);
    const y = 42 + li * 57;

    // Subtle light-oak emboss under dark ink so text stays legible from both close-up and isometric views
    ctx.fillStyle = 'rgba(232, 200, 146, 0.42)';
    ctx.fillText(text, 257, y + 2, 480);

    ctx.fillStyle = '#0d0804';
    ctx.fillText(text, 256, y, 480);
  }

  return c;
}
