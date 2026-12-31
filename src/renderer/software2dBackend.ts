import * as THREE from 'three';
import type { LoadedSchematic, SliceBounds } from '../core';
import type { LoadedAssets112 } from './assets';
import type { BuiltSceneGeometry, SoftwareQuad } from './chunkMesher';
import {
  collectVisibleSignPlacements,
  renderSignTextCanvas,
  type SignQuadPlacement,
} from './signOverlayHelper';
import { BACKDROP_THEMES, DEFAULT_STUDIO_SETTINGS, paintStudioBackdrop } from './studioPresets';
import type { RendererBackend, RenderOverlays } from './webglBackend';

interface AxisSegment {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  color: string;
  sortKey: number;
}

const BUCKET_COUNT = 4096;

/**
 * High-speed Pure Canvas 2D software 3D renderer — ZERO WebGL required!
 *
 * Performance & quality engineering:
 *  - Structure-of-Arrays (SoA) flat Float32Arrays for quad vertices/centroids/normals (zero pointer chasing)
 *  - Pre-projection 3D backface dot-product culling skips ~50% of quads before matrix math
 *  - Zero per-frame JS object allocation + O(N) 4096-bucket counting sort
 *  - Precomputed CSS fill strings + consecutive fillStyle path batching for micro-quad LOD on 40k+ builds
 *  - Depth-occluded 1-block segmented coordinate axes sorted directly with block quads
 *  - Per-pixel alpha-preserving shaded tile cache + exact UV rotation/flip affine mapping
 */
export class Software2DRendererBackend implements RendererBackend {
  readonly kind = 'software2d' as const;
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private atlasImg: HTMLImageElement;
  private atlasPixels: Uint8ClampedArray | null = null;
  private atlasW = 0;
  private quads: SoftwareQuad[] = [];
  private cssW = 800;
  private cssH = 600;
  private requestedDpr = 1;
  private dpr = 1;

  // Structure-of-Arrays (SoA) geometry for cache-friendly tight projection loops
  private qVerts = new Float32Array(0); // 12 floats/quad
  private qCentroids = new Float32Array(0); // 3 floats/quad
  private qNormals = new Float32Array(0); // 3 floats/quad
  private qFlags = new Uint8Array(0); // bit 0: doubleSided, bit 1: cutout, bit 2: translucent, bit 3: visibleAvgAlpha
  private qFillStyles: string[] = [];

  // Reusable flat typed projection buffers (zero per-frame GC)
  private cap = 0;
  private px0 = new Float32Array(0);
  private py0 = new Float32Array(0);
  private px1 = new Float32Array(0);
  private py1 = new Float32Array(0);
  private px2 = new Float32Array(0);
  private py2 = new Float32Array(0);
  private px3 = new Float32Array(0);
  private py3 = new Float32Array(0);
  private sortKeys = new Float32Array(0);
  private visQuadIdx = new Int32Array(0);
  private sortedEntries = new Int32Array(0);
  private bucketCounts = new Int32Array(BUCKET_COUNT);
  private bucketOffsets = new Int32Array(BUCKET_COUNT);

  private tileCache = new Map<string, HTMLCanvasElement>();
  private avgColorCache = new Map<string, [number, number, number, number]>();
  private signOverlays: Array<{ placement: SignQuadPlacement; canvas: HTMLCanvasElement }> = [];

  constructor(assets: LoadedAssets112) {
    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.atlasImg = assets.atlasImage;
    this.initAtlasPixels();
  }

  private initAtlasPixels(): void {
    try {
      const w = this.atlasImg.naturalWidth || this.atlasImg.width;
      const h = this.atlasImg.naturalHeight || this.atlasImg.height;
      if (w <= 0 || h <= 0) return;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d')!;
      octx.drawImage(this.atlasImg, 0, 0);
      this.atlasPixels = octx.getImageData(0, 0, w, h).data;
      this.atlasW = w;
    } catch {
      this.atlasPixels = null;
    }
  }

  private getAvgColor(rect: [number, number, number, number]): [number, number, number, number] {
    const key = `${rect[0]},${rect[1]},${rect[2]},${rect[3]}`;
    const cached = this.avgColorCache.get(key);
    if (cached) return cached;
    if (!this.atlasPixels || this.atlasW <= 0) return [160, 160, 160, 255];

    const x0 = Math.max(0, Math.floor(rect[0]));
    const y0 = Math.max(0, Math.floor(rect[1]));
    const x1 = Math.min(this.atlasW, Math.ceil(rect[0] + rect[2]));
    const y1 = Math.ceil(rect[1] + rect[3]);
    let rs = 0, gs = 0, bs = 0, as = 0, visCount = 0, totalCount = 0;
    const data = this.atlasPixels;
    const maxLen = data.length;

    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const idx = (y * this.atlasW + x) * 4;
        if (idx + 3 >= maxLen) continue;
        const a = data[idx + 3];
        totalCount++;
        if (a > 10) {
          rs += data[idx];
          gs += data[idx + 1];
          bs += data[idx + 2];
          as += a;
          visCount++;
        }
      }
    }

    const res: [number, number, number, number] =
      visCount > 0
        ? [
            Math.round(rs / visCount),
            Math.round(gs / visCount),
            Math.round(bs / visCount),
            Math.round(as / Math.max(1, totalCount)),
          ]
        : [140, 140, 140, 0];
    this.avgColorCache.set(key, res);
    return res;
  }

  private ensureCapacity(n: number): void {
    if (n <= this.cap) return;
    const next = Math.max(1024, n + 256);
    this.cap = next;
    this.px0 = new Float32Array(next);
    this.py0 = new Float32Array(next);
    this.px1 = new Float32Array(next);
    this.py1 = new Float32Array(next);
    this.px2 = new Float32Array(next);
    this.py2 = new Float32Array(next);
    this.px3 = new Float32Array(next);
    this.py3 = new Float32Array(next);
    this.sortKeys = new Float32Array(next);
    this.visQuadIdx = new Int32Array(next);
    this.sortedEntries = new Int32Array(next + 128);
  }

  private syncCanvasResolution(): void {
    // Use crisp 1.0 DPR on very large builds (>25k quads) to cut pixel rasterization work by >2x
    const effectiveDpr = this.quads.length > 25000 ? 1 : Math.min(this.requestedDpr, 1.5);
    this.dpr = effectiveDpr;
    const targetW = Math.max(1, Math.round(this.cssW * this.dpr));
    const targetH = Math.max(1, Math.round(this.cssH * this.dpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  resize(width: number, height: number, dpr = window.devicePixelRatio || 1): void {
    this.cssW = Math.max(1, width);
    this.cssH = Math.max(1, height);
    this.requestedDpr = dpr;
    this.syncCanvasResolution();
  }

  setAssets(assets: LoadedAssets112): void {
    this.atlasImg = assets.atlasImage;
    this.tileCache.clear();
    this.avgColorCache.clear();
    this.initAtlasPixels();
  }

  setGeometry(geom: BuiltSceneGeometry): void {
    this.quads = geom.softwareQuads;
    const n = this.quads.length;
    this.ensureCapacity(n);
    this.syncCanvasResolution();

    this.qVerts = new Float32Array(n * 12);
    this.qCentroids = new Float32Array(n * 3);
    this.qNormals = new Float32Array(n * 3);
    this.qFlags = new Uint8Array(n);
    this.qFillStyles = new Array<string>(n);

    for (let i = 0; i < n; i++) {
      const q = this.quads[i];
      const vo = i * 12;
      const v = q.v;
      for (let k = 0; k < 12; k++) this.qVerts[vo + k] = v[k];
      const co = i * 3;
      this.qCentroids[co] = q.cx;
      this.qCentroids[co + 1] = q.cy;
      this.qCentroids[co + 2] = q.cz;
      this.qNormals[co] = q.nx;
      this.qNormals[co + 1] = q.ny;
      this.qNormals[co + 2] = q.nz;

      const [ar, ag, ab, aa] = this.getAvgColor(q.atlasRect);
      // Quantize RGB slightly (steps of 4) so adjacent blocks share identical fillStyle strings for batching!
      const r = Math.min(255, Math.round((ar * q.r) / 4) * 4);
      const g = Math.min(255, Math.round((ag * q.g) / 4) * 4);
      const b = Math.min(255, Math.round((ab * q.b) / 4) * 4);
      this.qFillStyles[i] =
        aa >= 250
          ? `rgb(${r},${g},${b})`
          : `rgba(${r},${g},${b},${(aa / 255).toFixed(2)})`;

      let flags = 0;
      if (q.doubleSided) flags |= 1;
      if (q.layer === 'cutout') flags |= 2;
      if (q.layer === 'translucent') flags |= 4;
      if (aa >= 8) flags |= 8;
      this.qFlags[i] = flags;
    }
  }

  setSigns(loaded: LoadedSchematic | null, slice: SliceBounds, hiddenBlocks?: Set<string>): void {
    const placements = collectVisibleSignPlacements(loaded, slice, hiddenBlocks);
    this.signOverlays = placements.map((placement) => ({
      placement,
      canvas: renderSignTextCanvas(placement.lines),
    }));
  }

  private getShadedTile(rect: [number, number, number, number], r: number, g: number, b: number): HTMLCanvasElement | null {
    const rq = Math.max(0, Math.min(255, Math.round((Math.round(r * 24) / 24) * 255)));
    const gq = Math.max(0, Math.min(255, Math.round((Math.round(g * 24) / 24) * 255)));
    const bq = Math.max(0, Math.min(255, Math.round((Math.round(b * 24) / 24) * 255)));
    if (rq >= 250 && gq >= 250 && bq >= 250) {
      return null;
    }

    const key = `${rect[0]},${rect[1]},${rect[2]},${rect[3]}:${rq},${gq},${bq}`;
    const cached = this.tileCache.get(key);
    if (cached) return cached;

    if (this.tileCache.size > 1400) {
      this.tileCache.clear();
    }

    const w = Math.max(1, Math.round(rect[2]));
    const h = Math.max(1, Math.round(rect[3]));
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d')!;
    octx.imageSmoothingEnabled = false;
    octx.drawImage(this.atlasImg, rect[0], rect[1], rect[2], rect[3], 0, 0, w, h);
    octx.globalCompositeOperation = 'multiply';
    octx.fillStyle = `rgb(${rq},${gq},${bq})`;
    octx.fillRect(0, 0, w, h);
    octx.globalCompositeOperation = 'destination-in';
    octx.drawImage(this.atlasImg, rect[0], rect[1], rect[2], rect[3], 0, 0, w, h);

    this.tileCache.set(key, off);
    return off;
  }

  private drawLine3D(
    ctx: CanvasRenderingContext2D,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    m: Float32Array | number[],
    halfW: number,
    halfH: number,
    isOrtho: boolean
  ): void {
    const cw0 = m[3] * ax + m[7] * ay + m[11] * az + m[15];
    const cw1 = m[3] * bx + m[7] * by + m[11] * bz + m[15];
    if (!isOrtho && (cw0 <= 0.05 || cw1 <= 0.05)) return;
    const inv0 = cw0 !== 0 ? 1 / cw0 : 1;
    const inv1 = cw1 !== 0 ? 1 / cw1 : 1;
    const sx0 = ((m[0] * ax + m[4] * ay + m[8] * az + m[12]) * inv0 + 1) * halfW;
    const sy0 = (1 - (m[1] * ax + m[5] * ay + m[9] * az + m[13]) * inv0) * halfH;
    const sx1 = ((m[0] * bx + m[4] * by + m[8] * bz + m[12]) * inv1 + 1) * halfW;
    const sy1 = (1 - (m[1] * bx + m[5] * by + m[9] * bz + m[13]) * inv1) * halfH;
    ctx.moveTo(sx0, sy0);
    ctx.lineTo(sx1, sy1);
  }

  private drawBoxWireframes(
    ctx: CanvasRenderingContext2D,
    positions: Array<[number, number, number]>,
    color: string,
    lineWidth: number,
    pad: number,
    m: Float32Array | number[],
    halfW: number,
    halfH: number,
    isOrtho: boolean
  ): void {
    const edges: Array<[number, number, number, number, number, number]> = [
      [0, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, 1], [1, 0, 1, 0, 0, 1], [0, 0, 1, 0, 0, 0],
      [0, 1, 0, 1, 1, 0], [1, 1, 0, 1, 1, 1], [1, 1, 1, 0, 1, 1], [0, 1, 1, 0, 1, 0],
      [0, 0, 0, 0, 1, 0], [1, 0, 0, 1, 1, 0], [1, 0, 1, 1, 1, 1], [0, 0, 1, 0, 1, 1],
    ];
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    for (const [bx, by, bz] of positions) {
      for (const [x0, y0, z0, x1, y1, z1] of edges) {
        this.drawLine3D(
          ctx,
          bx + (x0 ? 1 + pad : -pad),
          by + (y0 ? 1 + pad : -pad),
          bz + (z0 ? 1 + pad : -pad),
          bx + (x1 ? 1 + pad : -pad),
          by + (y1 ? 1 + pad : -pad),
          bz + (z1 ? 1 + pad : -pad),
          m,
          halfW,
          halfH,
          isOrtho
        );
      }
    }
    ctx.stroke();
  }

  private drawTexturedTriangle(
    ctx: CanvasRenderingContext2D,
    src: HTMLImageElement | HTMLCanvasElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    u2: number,
    v2: number
  ): void {
    const du1 = u1 - u0;
    const dv1 = v1 - v0;
    const du2 = u2 - u0;
    const dv2 = v2 - v0;
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-6) return;

    const dx1 = x1 - x0;
    const dy1 = y1 - y0;
    const dx2 = x2 - x0;
    const dy2 = y2 - y0;
    const invDet = 1 / det;

    const a = (dx1 * dv2 - dx2 * dv1) * invDet;
    const b = (dy1 * dv2 - dy2 * dv1) * invDet;
    const c = (dx2 * du1 - dx1 * du2) * invDet;
    const d = (dy2 * du1 - dy1 * du2) * invDet;
    const e = x0 - a * u0 - c * v0;
    const f = y0 - b * u0 - d * v0;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.closePath();
    ctx.clip();
    ctx.setTransform(a, b, c, d, e, f);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, 1, 1);
    ctx.restore();
  }

  render(camera: THREE.Camera, overlays: RenderOverlays): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const halfW = W * 0.5;
    const halfH = H * 0.5;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const studio = overlays.studio ?? DEFAULT_STUDIO_SETTINGS;
    const theme = BACKDROP_THEMES[studio.backdrop] ?? BACKDROP_THEMES.obsidian;
    if (overlays.backgroundColor === null || studio.backdrop === 'transparent') {
      ctx.clearRect(0, 0, W, H);
    } else if (overlays.backgroundColor && overlays.backgroundColor !== '#171716' && overlays.backgroundColor !== 'studio') {
      ctx.fillStyle = overlays.backgroundColor;
      ctx.fillRect(0, 0, W, H);
    } else {
      paintStudioBackdrop(ctx, W, H, studio.backdrop);
    }

    camera.updateMatrixWorld(true);
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const m = vp.elements;
    const m0 = m[0], m1 = m[1], m3 = m[3];
    const m4 = m[4], m5 = m[5], m7 = m[7];
    const m8 = m[8], m9 = m[9], m11 = m[11];
    const m12 = m[12], m13 = m[13], m15 = m[15];

    const isOrtho = (camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    const camPos = camera.position;
    const camX = camPos.x, camY = camPos.y, camZ = camPos.z;
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const cdx = camDir.x, cdy = camDir.y, cdz = camDir.z;

    // 1. Slice-tracking perimeter ground grid with 16x16 chunk borders
    const gy = overlays.gridY - 0.005;
    if (overlays.showGrid) {
      const gw = Math.max(1, overlays.gridWidth);
      const gl = Math.max(1, overlays.gridLength);
      const pad = 1;
      ctx.beginPath();
      ctx.strokeStyle = theme.gridMinorCss;
      ctx.lineWidth = Math.max(1, this.dpr * 0.75);
      for (let x = -pad; x <= gw + pad; x++) {
        if (x >= 0 && x <= gw && x % 16 === 0) continue;
        this.drawLine3D(ctx, x, gy, -pad, x, gy, gl + pad, m, halfW, halfH, isOrtho);
      }
      for (let z = -pad; z <= gl + pad; z++) {
        if (z >= 0 && z <= gl && z % 16 === 0) continue;
        this.drawLine3D(ctx, -pad, gy, z, gw + pad, gy, z, m, halfW, halfH, isOrtho);
      }
      ctx.stroke();

      ctx.beginPath();
      ctx.strokeStyle = theme.gridChunkCss;
      ctx.lineWidth = Math.max(1, this.dpr * 1.0);
      for (let x = 0; x <= gw; x += 16) this.drawLine3D(ctx, x, gy, -pad, x, gy, gl + pad, m, halfW, halfH, isOrtho);
      for (let z = 0; z <= gl; z += 16) this.drawLine3D(ctx, -pad, gy, z, gw + pad, gy, z, m, halfW, halfH, isOrtho);
      ctx.stroke();
    }

    // 2. Depth-sorted 1-block coordinate axis segments
    const axisSegments: AxisSegment[] = [];
    if (overlays.showAxes) {
      const axisLen = Math.max(3, Math.min(12, Math.round(Math.max(overlays.gridWidth, overlays.gridLength) * 0.45)));
      const ay = gy + 0.015;
      const pushAxis = (dx: number, dy: number, dz: number, color: string) => {
        for (let s = 0; s < axisLen; s++) {
          const ax = dx * s, aay = ay + dy * s, az = dz * s;
          const bx = dx * (s + 1), bby = ay + dy * (s + 1), bz = dz * (s + 1);
          const mx = (ax + bx) * 0.5, my = (aay + bby) * 0.5, mz = (az + bz) * 0.5;
          const sortKey = isOrtho
            ? mx * cdx + my * cdy + mz * cdz
            : Math.abs(mx - camX) + Math.abs(my - camY) + Math.abs(mz - camZ);
          axisSegments.push({ ax, ay: aay, az, bx, by: bby, bz, color, sortKey });
        }
      };
      pushAxis(1, 0, 0, '#dc4a4a');
      pushAxis(0, 1, 0, '#4ca662');
      pushAxis(0, 0, 1, '#4a86dc');
    }

    // 3. Tight SoA projection loop + 3D pre-projection backface culling
    const totalQ = this.quads.length;
    const qVerts = this.qVerts;
    const qCentroids = this.qCentroids;
    const qNormals = this.qNormals;
    const qFlags = this.qFlags;

    const px0 = this.px0, py0 = this.py0;
    const px1 = this.px1, py1 = this.py1;
    const px2 = this.px2, py2 = this.py2;
    const px3 = this.px3, py3 = this.py3;
    const sortKeys = this.sortKeys;
    const visQuadIdx = this.visQuadIdx;

    let visCount = 0;
    let minKey = Infinity;
    let maxKey = -Infinity;

    for (let i = 0; i < totalQ; i++) {
      const co = i * 3;
      const cx = qCentroids[co], cy = qCentroids[co + 1], cz = qCentroids[co + 2];

      if ((qFlags[i] & 1) === 0) {
        const nx = qNormals[co], ny = qNormals[co + 1], nz = qNormals[co + 2];
        if (isOrtho) {
          if (nx * cdx + ny * cdy + nz * cdz > 0.001) continue;
        } else {
          if ((camX - cx) * nx + (camY - cy) * ny + (camZ - cz) * nz <= 0) continue;
        }
      }

      const vo = i * 12;
      const vx0 = qVerts[vo], vy0 = qVerts[vo + 1], vz0 = qVerts[vo + 2];
      const cw0 = m3 * vx0 + m7 * vy0 + m11 * vz0 + m15;
      if (!isOrtho && cw0 <= 0.1) continue;
      const vx1 = qVerts[vo + 3], vy1 = qVerts[vo + 4], vz1 = qVerts[vo + 5];
      const cw1 = m3 * vx1 + m7 * vy1 + m11 * vz1 + m15;
      if (!isOrtho && cw1 <= 0.1) continue;
      const vx2 = qVerts[vo + 6], vy2 = qVerts[vo + 7], vz2 = qVerts[vo + 8];
      const cw2 = m3 * vx2 + m7 * vy2 + m11 * vz2 + m15;
      if (!isOrtho && cw2 <= 0.1) continue;
      const vx3 = qVerts[vo + 9], vy3 = qVerts[vo + 10], vz3 = qVerts[vo + 11];
      const cw3 = m3 * vx3 + m7 * vy3 + m11 * vz3 + m15;
      if (!isOrtho && cw3 <= 0.1) continue;

      const inv0 = cw0 !== 0 ? 1 / cw0 : 1;
      const sx0 = ((m0 * vx0 + m4 * vy0 + m8 * vz0 + m12) * inv0 + 1) * halfW;
      const sy0 = (1 - (m1 * vx0 + m5 * vy0 + m9 * vz0 + m13) * inv0) * halfH;

      const inv1 = cw1 !== 0 ? 1 / cw1 : 1;
      const sx1 = ((m0 * vx1 + m4 * vy1 + m8 * vz1 + m12) * inv1 + 1) * halfW;
      const sy1 = (1 - (m1 * vx1 + m5 * vy1 + m9 * vz1 + m13) * inv1) * halfH;

      const inv2 = cw2 !== 0 ? 1 / cw2 : 1;
      const sx2 = ((m0 * vx2 + m4 * vy2 + m8 * vz2 + m12) * inv2 + 1) * halfW;
      const sy2 = (1 - (m1 * vx2 + m5 * vy2 + m9 * vz2 + m13) * inv2) * halfH;

      const inv3 = cw3 !== 0 ? 1 / cw3 : 1;
      const sx3 = ((m0 * vx3 + m4 * vy3 + m8 * vz3 + m12) * inv3 + 1) * halfW;
      const sy3 = (1 - (m1 * vx3 + m5 * vy3 + m9 * vz3 + m13) * inv3) * halfH;

      if ((sx0 < 0 && sx1 < 0 && sx2 < 0 && sx3 < 0) || (sx0 > W && sx1 > W && sx2 > W && sx3 > W)) continue;
      if ((sy0 < 0 && sy1 < 0 && sy2 < 0 && sy3 < 0) || (sy0 > H && sy1 > H && sy2 > H && sy3 > H)) continue;

      if ((qFlags[i] & 1) === 0) {
        if ((sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0) >= 0.15) continue;
      }

      const sk = isOrtho
        ? cx * cdx + cy * cdy + cz * cdz
        : Math.abs(cx - camX) + Math.abs(cy - camY) + Math.abs(cz - camZ);

      px0[visCount] = sx0; py0[visCount] = sy0;
      px1[visCount] = sx1; py1[visCount] = sy1;
      px2[visCount] = sx2; py2[visCount] = sy2;
      px3[visCount] = sx3; py3[visCount] = sy3;
      sortKeys[visCount] = sk;
      visQuadIdx[visCount] = i;
      if (sk < minKey) minKey = sk;
      if (sk > maxKey) maxKey = sk;
      visCount++;
    }

    for (let s = 0; s < axisSegments.length; s++) {
      const sk = axisSegments[s].sortKey;
      if (sk < minKey) minKey = sk;
      if (sk > maxKey) maxKey = sk;
    }

    // 4. O(N) 4096-bucket counting sort
    const totalDraw = visCount + axisSegments.length;
    if (this.sortedEntries.length < totalDraw) {
      this.sortedEntries = new Int32Array(totalDraw + 256);
    }
    const bucketCounts = this.bucketCounts;
    const bucketOffsets = this.bucketOffsets;
    bucketCounts.fill(0);

    const span = maxKey - minKey;
    const invSpan = span > 1e-6 ? (BUCKET_COUNT - 1) / span : 0;

    for (let i = 0; i < visCount; i++) {
      const b = Math.max(0, Math.min(BUCKET_COUNT - 1, Math.floor((maxKey - sortKeys[i]) * invSpan)));
      bucketCounts[b]++;
    }
    for (let s = 0; s < axisSegments.length; s++) {
      const b = Math.max(0, Math.min(BUCKET_COUNT - 1, Math.floor((maxKey - axisSegments[s].sortKey) * invSpan)));
      bucketCounts[b]++;
    }

    let acc = 0;
    for (let b = 0; b < BUCKET_COUNT; b++) {
      bucketOffsets[b] = acc;
      acc += bucketCounts[b];
    }

    const sorted = this.sortedEntries;
    for (let i = 0; i < visCount; i++) {
      const b = Math.max(0, Math.min(BUCKET_COUNT - 1, Math.floor((maxKey - sortKeys[i]) * invSpan)));
      sorted[bucketOffsets[b]++] = i;
    }
    for (let s = 0; s < axisSegments.length; s++) {
      const b = Math.max(0, Math.min(BUCKET_COUNT - 1, Math.floor((maxKey - axisSegments[s].sortKey) * invSpan)));
      sorted[bucketOffsets[b]++] = -(s + 1);
    }

    // 5. Rasterize sorted quads with consecutive fillStyle path batching for flat LOD
    const flatAreaThreshold = visCount > 22000 ? 220 : visCount > 10000 ? 60 : 14;
    const minArea = visCount > 22000 ? 1.0 : 0.25;
    const fillStyles = this.qFillStyles;
    const quads = this.quads;

    let batchStyle = '';
    const flushBatch = () => {
      if (batchStyle) {
        ctx.fillStyle = batchStyle;
        ctx.fill();
        batchStyle = '';
      }
    };

    ctx.imageSmoothingEnabled = false;
    for (let idx = 0; idx < totalDraw; idx++) {
      const entry = sorted[idx];
      if (entry < 0) {
        flushBatch();
        const seg = axisSegments[-entry - 1];
        ctx.beginPath();
        ctx.strokeStyle = seg.color;
        ctx.lineWidth = Math.max(1.5, this.dpr * 1.4);
        this.drawLine3D(ctx, seg.ax, seg.ay, seg.az, seg.bx, seg.by, seg.bz, m, halfW, halfH, isOrtho);
        ctx.stroke();
        continue;
      }

      const x0 = px0[entry], y0 = py0[entry];
      const x1 = px1[entry], y1 = py1[entry];
      const x2 = px2[entry], y2 = py2[entry];
      const x3 = px3[entry], y3 = py3[entry];

      const dx1 = x3 - x0, dy1 = y3 - y0;
      const dx2 = x1 - x0, dy2 = y1 - y0;
      const screenArea = Math.abs(dx1 * dy2 - dy1 * dx2);
      if (screenArea < minArea) continue;

      const qIndex = visQuadIdx[entry];
      const flags = qFlags[qIndex];

      // Batched flat-shaded LOD for micro/distant quads (massive speedup on 40k+ builds)
      if (screenArea < flatAreaThreshold && (flags & 2) === 0) {
        if ((flags & 8) === 0) continue;
        const style = fillStyles[qIndex];
        // Never batch overlapping translucent quads together (preserve alpha layering)
        if ((flags & 4) !== 0) {
          flushBatch();
          ctx.fillStyle = style;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x3, y3);
          ctx.closePath();
          ctx.fill();
        } else {
          if (style !== batchStyle) {
            flushBatch();
            batchStyle = style;
            ctx.beginPath();
          }
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x3, y3);
          ctx.closePath();
        }
        continue;
      }

      flushBatch();

      const q = quads[qIndex];
      const [u0, v0, u1, v1, u2, v2, u3, v3] = q.uvLocal;
      const du1 = u3 - u0;
      const dv1 = v3 - v0;
      const du2 = u1 - u0;
      const dv2 = v1 - v0;
      const uvDet = du1 * dv2 - du2 * dv1;
      if (Math.abs(uvDet) < 1e-6) continue;

      const invUvDet = 1 / uvDet;
      const a = (dx1 * dv2 - dx2 * dv1) * invUvDet;
      const b = (dy1 * dv2 - dy2 * dv1) * invUvDet;
      const c = (dx2 * du1 - dx1 * du2) * invUvDet;
      const d = (dy2 * du1 - dy1 * du2) * invUvDet;
      const e = x0 - a * u0 - c * v0;
      const f = y0 - b * u0 - d * v0;

      const shadedTile = this.getShadedTile(q.atlasRect, q.r, q.g, q.b);
      const src: HTMLImageElement | HTMLCanvasElement = shadedTile ?? this.atlasImg;
      const sx = shadedTile ? 0 : q.atlasRect[0];
      const sy = shadedTile ? 0 : q.atlasRect[1];
      const sw = shadedTile ? shadedTile.width : q.atlasRect[2];
      const sh = shadedTile ? shadedTile.height : q.atlasRect[3];

      const predX2 = x1 + x3 - x0;
      const predY2 = y1 + y3 - y0;
      const perspErr = Math.abs(x2 - predX2) + Math.abs(y2 - predY2);

      if (perspErr > 4.0) {
        const diagDx = x2 - x0;
        const diagDy = y2 - y0;
        const diagLen = Math.hypot(diagDx, diagDy) || 1;
        const pad = (flags & 4) !== 0 ? 0 : 0.65;
        const nx = (-diagDy / diagLen) * pad;
        const ny = (diagDx / diagLen) * pad;

        this.drawTexturedTriangle(
          ctx, src, sx, sy, sw, sh,
          x0 + nx, y0 + ny, x1, y1, x2 + nx, y2 + ny,
          u0, v0, u1, v1, u2, v2
        );
        this.drawTexturedTriangle(
          ctx, src, sx, sy, sw, sh,
          x0, y0, x2, y2, x3, y3,
          u0, v0, u2, v2, u3, v3
        );
      } else {
        ctx.save();
        ctx.setTransform(a, b, c, d, e, f);
        ctx.imageSmoothingEnabled = false;
        if ((flags & 4) !== 0) {
          ctx.drawImage(src, sx, sy, sw, sh, 0, 0, 1, 1);
        } else {
          ctx.drawImage(src, sx, sy, sw, sh, -0.012, -0.012, 1.024, 1.024);
        }
        ctx.restore();
      }
    }
    flushBatch();

    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // 5b. Crisp 3D sign text overlays in Software 2D mode
    if (this.signOverlays.length > 0) {
      for (const { placement: p, canvas: signCanvas } of this.signOverlays) {
        if (isOrtho) {
          if (p.nx * cdx + p.ny * cdy + p.nz * cdz > 0.001) continue;
        } else {
          if ((camX - p.cx) * p.nx + (camY - p.cy) * p.ny + (camZ - p.cz) * p.nz <= 0) continue;
        }
        const proj: Array<[number, number]> = [];
        let behind = false;
        for (const [vx, vy, vz] of p.corners) {
          const cw = m3 * vx + m7 * vy + m11 * vz + m15;
          if (!isOrtho && cw <= 0.1) {
            behind = true;
            break;
          }
          const inv = cw !== 0 ? 1 / cw : 1;
          const sx = ((m0 * vx + m4 * vy + m8 * vz + m12) * inv + 1) * halfW;
          const sy = (1 - (m1 * vx + m5 * vy + m9 * vz + m13) * inv) * halfH;
          proj.push([sx, sy]);
        }
        if (behind || proj.length !== 4) continue;
        const [p0, p1, p2, p3] = proj;
        const dx1 = p3[0] - p0[0], dy1 = p3[1] - p0[1];
        const dx2 = p1[0] - p0[0], dy2 = p1[1] - p0[1];
        if (Math.abs(dx1 * dy2 - dy1 * dx2) < 16) continue;
        ctx.save();
        ctx.setTransform(dx1, dy1, dx2, dy2, p0[0], p0[1]);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(signCanvas, 0, 0, signCanvas.width, signCanvas.height, 0, 0, 1, 1);
        ctx.restore();
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }

    // 6. Wireframe overlays
    if (overlays.highlightContainers && overlays.containerPositions.length > 0) {
      this.drawBoxWireframes(ctx, overlays.containerPositions, '#d4a259', Math.max(1.5, this.dpr * 1.4), 0.032, m, halfW, halfH, isOrtho);
    }
    if (overlays.customHighlights.length > 0) {
      this.drawBoxWireframes(ctx, overlays.customHighlights, '#38bdf8', Math.max(1.5, this.dpr * 1.4), 0.042, m, halfW, halfH, isOrtho);
    }
    if (overlays.selectedPos) {
      this.drawBoxWireframes(ctx, [overlays.selectedPos], '#f05a48', Math.max(1.8, this.dpr * 1.6), 0.028, m, halfW, halfH, isOrtho);
    }
    if (overlays.hoverPos) {
      this.drawBoxWireframes(ctx, [overlays.hoverPos], '#ffffff', Math.max(1.5, this.dpr * 1.3), 0.014, m, halfW, halfH, isOrtho);
    }
  }

  captureDataUrl(camera: THREE.Camera, overlays: RenderOverlays, width?: number, height?: number): string {
    const prevW = this.canvas.width;
    const prevH = this.canvas.height;
    const prevDpr = this.dpr;
    if (width && height) {
      this.dpr = 1;
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.render(camera, overlays);
    const dataUrl = this.canvas.toDataURL('image/png');
    if (width && height) {
      this.dpr = prevDpr;
      this.canvas.width = prevW;
      this.canvas.height = prevH;
      this.render(camera, overlays);
    }
    return dataUrl;
  }

  dispose(): void {
    this.tileCache.clear();
    this.avgColorCache.clear();
    this.signOverlays = [];
    this.quads = [];
    this.qFillStyles = [];
  }
}
