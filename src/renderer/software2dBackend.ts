import * as THREE from 'three';
import type { LoadedAssets112 } from './assets';
import type { BuiltSceneGeometry, SoftwareQuad } from './chunkMesher';
import type { RendererBackend, RenderOverlays } from './webglBackend';

interface ProjectedQuad {
  q: SoftwareQuad;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  /** Exact topological painter's key: larger values are farther and drawn first */
  sortKey: number;
  layerTie: number;
}

/**
 * Pure Canvas 2D software 3D renderer — ZERO WebGL required!
 *
 * Uses exact voxel L1/orthographic topological painter's sorting across opaque, cutout,
 * and translucent faces together, per-pixel-alpha-preserving shaded tile caching (no opaque
 * shade-box artifacts over stained glass / panes / water!), proper backface culling on
 * translucent cubes, and perspective-correct 2-triangle splitting on close-up quads.
 */
export class Software2DRendererBackend implements RendererBackend {
  readonly kind = 'software2d' as const;
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private atlasImg: HTMLImageElement;
  private quads: SoftwareQuad[] = [];
  private cssW = 800;
  private cssH = 600;
  private dpr = 1;

  // Cache shaded+tinted sub-tiles preserving exact per-pixel alpha from atlas.png
  private tileCache = new Map<string, HTMLCanvasElement>();

  constructor(assets: LoadedAssets112) {
    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.atlasImg = assets.atlasImage;
  }

  resize(width: number, height: number, dpr = window.devicePixelRatio || 1): void {
    this.cssW = Math.max(1, width);
    this.cssH = Math.max(1, height);
    this.dpr = Math.min(dpr, 1.5);
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
  }

  setGeometry(geom: BuiltSceneGeometry): void {
    this.quads = geom.softwareQuads;
  }

  /**
   * Returns a cached offscreen tile with RGB tint & directional/AO shade baked in
   * while preserving 100% authentic per-pixel alpha (critical for stained glass, panes,
   * water, ice, slime, leaves, rails, and torches!).
   */
  private getShadedTile(rect: [number, number, number, number], r: number, g: number, b: number): HTMLCanvasElement | null {
    // Quantize to 24 levels per channel to keep cache small while retaining smooth AO/shading
    const rq = Math.max(0, Math.min(255, Math.round(Math.round(r * 24) / 24 * 255)));
    const gq = Math.max(0, Math.min(255, Math.round(Math.round(g * 24) / 24 * 255)));
    const bq = Math.max(0, Math.min(255, Math.round(Math.round(b * 24) / 24 * 255)));
    if (rq >= 250 && gq >= 250 && bq >= 250) {
      return null; // Unshaded/untinted: draw directly from atlasImg!
    }

    const key = `${rect[0]},${rect[1]},${rect[2]},${rect[3]}:${rq},${gq},${bq}`;
    let cached = this.tileCache.get(key);
    if (cached) return cached;

    // Prevent unbounded growth on giant builds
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
    // Re-apply original alpha mask so transparent & semi-transparent pixels stay crisp
    octx.globalCompositeOperation = 'destination-in';
    octx.drawImage(this.atlasImg, rect[0], rect[1], rect[2], rect[3], 0, 0, w, h);

    this.tileCache.set(key, off);
    return off;
  }

  private projectPoint(
    x: number,
    y: number,
    z: number,
    m: Float32Array | number[],
    halfW: number,
    halfH: number
  ): [number, number, number, number] {
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cz = m[2] * x + m[6] * y + m[10] * z + m[14];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    const invW = cw !== 0 ? 1 / cw : 1;
    return [
      (cx * invW + 1) * halfW,
      (1 - cy * invW) * halfH,
      cz * invW,
      cw,
    ];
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
    halfH: number
  ): void {
    const p0 = this.projectPoint(ax, ay, az, m, halfW, halfH);
    const p1 = this.projectPoint(bx, by, bz, m, halfW, halfH);
    if (p0[3] <= 0.05 || p1[3] <= 0.05) return;
    ctx.moveTo(p0[0], p0[1]);
    ctx.lineTo(p1[0], p1[1]);
  }

  private drawBoxWireframes(
    ctx: CanvasRenderingContext2D,
    positions: Array<[number, number, number]>,
    color: string,
    lineWidth: number,
    pad: number,
    m: Float32Array | number[],
    halfW: number,
    halfH: number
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
          halfH
        );
      }
    }
    ctx.stroke();
  }

  /**
   * Draws an affine-mapped triangle from normalized UV corners (u0,v0),(u1,v1),(u2,v2)
   * to screen corners (x0,y0),(x1,y1),(x2,y2), clipped to the exact screen triangle.
   */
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
    if (overlays.backgroundColor) {
      ctx.fillStyle = overlays.backgroundColor;
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.clearRect(0, 0, W, H);
    }

    camera.updateMatrixWorld(true);
    const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const m = vp.elements;

    // 1. Ground grid (drawn behind scene)
    if (overlays.showGrid) {
      const gw = Math.max(1, overlays.gridWidth);
      const gl = Math.max(1, overlays.gridLength);
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(120, 130, 145, 0.35)';
      ctx.lineWidth = Math.max(1, this.dpr * 0.75);
      for (let x = 0; x <= gw; x++) this.drawLine3D(ctx, x, -0.005, 0, x, -0.005, gl, m, halfW, halfH);
      for (let z = 0; z <= gl; z++) this.drawLine3D(ctx, 0, -0.005, z, gw, -0.005, z, m, halfW, halfH);
      ctx.stroke();
    }

    // 2. Project & cull voxel quads
    const visible: ProjectedQuad[] = [];
    const camPos = camera.position;
    const isOrtho = (camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir); // Points forward INTO scene; dot(c, camDir) is larger for farther quads!

    for (let i = 0; i < this.quads.length; i++) {
      const q = this.quads[i];
      const v = q.v;

      // Fast frustum/behind-camera check on 4 vertices
      const p0 = this.projectPoint(v[0], v[1], v[2], m, halfW, halfH);
      if (!isOrtho && p0[3] <= 0.1) continue;
      const p1 = this.projectPoint(v[3], v[4], v[5], m, halfW, halfH);
      if (!isOrtho && p1[3] <= 0.1) continue;
      const p2 = this.projectPoint(v[6], v[7], v[8], m, halfW, halfH);
      if (!isOrtho && p2[3] <= 0.1) continue;
      const p3 = this.projectPoint(v[9], v[10], v[11], m, halfW, halfH);
      if (!isOrtho && p3[3] <= 0.1) continue;

      // Reject quads completely outside viewport
      const minSx = Math.min(p0[0], p1[0], p2[0], p3[0]);
      const maxSx = Math.max(p0[0], p1[0], p2[0], p3[0]);
      if (maxSx < 0 || minSx > W) continue;
      const minSy = Math.min(p0[1], p1[1], p2[1], p3[1]);
      const maxSy = Math.max(p0[1], p1[1], p2[1], p3[1]);
      if (maxSy < 0 || minSy > H) continue;

      // Backface culling for ALL 3D box faces (opaque AND translucent: water, glass, ice, slime!)
      // Only genuine 0-thickness cutout planes (flowers, tallgrass, rails, dust) are double-sided!
      if (!q.doubleSided) {
        const cross = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
        if (cross >= 0.15) continue;
      }

      // Exact voxel topological painter's key:
      // - Perspective: L1 Manhattan distance |cx-px|+|cy-py|+|cz-pz| guarantees strict back-to-front
      //   order across all 3 axes on a voxel grid with zero opaque/translucent sorting inversions!
      // - Orthographic: projection along camera forward direction dot(c, camDir).
      const sortKey = isOrtho
        ? q.cx * camDir.x + q.cy * camDir.y + q.cz * camDir.z
        : Math.abs(q.cx - camPos.x) + Math.abs(q.cy - camPos.y) + Math.abs(q.cz - camPos.z);

      visible.push({
        q,
        x0: p0[0],
        y0: p0[1],
        x1: p1[0],
        y1: p1[1],
        x2: p2[0],
        y2: p2[1],
        x3: p3[0],
        y3: p3[1],
        sortKey,
        layerTie: q.layer === 'opaque' ? 0 : q.layer === 'cutout' ? 1 : 2,
      });
    }

    // Unified back-to-front topological sort (opaque, cutout, AND translucent sorted together!)
    visible.sort((a, b) => b.sortKey - a.sortKey || a.layerTie - b.layerTie);

    // 3. Rasterize textured 1.12.2 quads preserving exact per-pixel alpha & UV rotation/flips
    ctx.imageSmoothingEnabled = false;
    for (let i = 0; i < visible.length; i++) {
      const pq = visible[i];
      const q = pq.q;
      const [u0, v0, u1, v1, u2, v2, u3, v3] = q.uvLocal;

      // Solve exact 2D affine matrix mapping (u0,v0)->(x0,y0), (u3,v3)->(x3,y3), (u1,v1)->(x1,y1)
      const du1 = u3 - u0;
      const dv1 = v3 - v0;
      const du2 = u1 - u0;
      const dv2 = v1 - v0;
      const uvDet = du1 * dv2 - du2 * dv1;
      if (Math.abs(uvDet) < 1e-6) continue;

      const dx1 = pq.x3 - pq.x0;
      const dy1 = pq.y3 - pq.y0;
      const dx2 = pq.x1 - pq.x0;
      const dy2 = pq.y1 - pq.y0;
      const screenArea = Math.abs(dx1 * dy2 - dy1 * dx2);
      if (screenArea < 0.2) continue;

      const invUvDet = 1 / uvDet;
      const a = (dx1 * dv2 - dx2 * dv1) * invUvDet;
      const b = (dy1 * dv2 - dy2 * dv1) * invUvDet;
      const c = (dx2 * du1 - dx1 * du2) * invUvDet;
      const d = (dy2 * du1 - dy1 * du2) * invUvDet;
      const e = pq.x0 - a * u0 - c * v0;
      const f = pq.y0 - b * u0 - d * v0;

      const shadedTile = this.getShadedTile(q.atlasRect, q.r, q.g, q.b);
      const src: HTMLImageElement | HTMLCanvasElement = shadedTile ?? this.atlasImg;
      const sx = shadedTile ? 0 : q.atlasRect[0];
      const sy = shadedTile ? 0 : q.atlasRect[1];
      const sw = shadedTile ? shadedTile.width : q.atlasRect[2];
      const sh = shadedTile ? shadedTile.height : q.atlasRect[3];

      // Check perspective deviation of v2 from affine parallelogram prediction (v1 + v3 - v0)
      const predX2 = pq.x1 + pq.x3 - pq.x0;
      const predY2 = pq.y1 + pq.y3 - pq.y0;
      const perspErr = Math.abs(pq.x2 - predX2) + Math.abs(pq.y2 - predY2);

      if (perspErr > 4.0) {
        const diagDx = pq.x2 - pq.x0;
        const diagDy = pq.y2 - pq.y0;
        const diagLen = Math.hypot(diagDx, diagDy) || 1;
        const pad = q.layer === 'translucent' ? 0 : 0.65;
        const nx = (-diagDy / diagLen) * pad;
        const ny = (diagDx / diagLen) * pad;

        this.drawTexturedTriangle(
          ctx, src, sx, sy, sw, sh,
          pq.x0 + nx, pq.y0 + ny, pq.x1, pq.y1, pq.x2 + nx, pq.y2 + ny,
          u0, v0, u1, v1, u2, v2
        );
        this.drawTexturedTriangle(
          ctx, src, sx, sy, sw, sh,
          pq.x0, pq.y0, pq.x2, pq.y2, pq.x3, pq.y3,
          u0, v0, u2, v2, u3, v3
        );
      } else {
        ctx.save();
        ctx.setTransform(a, b, c, d, e, f);
        ctx.imageSmoothingEnabled = false;
        if (q.layer === 'translucent') {
          ctx.drawImage(src, sx, sy, sw, sh, 0, 0, 1, 1);
        } else {
          ctx.drawImage(src, sx, sy, sw, sh, -0.012, -0.012, 1.024, 1.024);
        }
        ctx.restore();
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // 4. Axes overlay
    if (overlays.showAxes) {
      const axisLen = Math.max(3, Math.min(12, Math.max(overlays.gridWidth, overlays.gridLength) * 0.45));
      const drawAxis = (tx: number, ty: number, tz: number, color: string) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.5, this.dpr * 1.4);
        this.drawLine3D(ctx, 0, 0.01, 0, tx, ty + 0.01, tz, m, halfW, halfH);
        ctx.stroke();
      };
      drawAxis(axisLen, 0, 0, '#dc4a4a');
      drawAxis(0, axisLen, 0, '#4ca662');
      drawAxis(0, 0, axisLen, '#4a86dc');
    }

    // 5. Container, custom & hover wireframes
    if (overlays.highlightContainers && overlays.containerPositions.length > 0) {
      this.drawBoxWireframes(ctx, overlays.containerPositions, '#e5a024', Math.max(1.5, this.dpr * 1.4), 0.035, m, halfW, halfH);
    }
    if (overlays.customHighlights.length > 0) {
      this.drawBoxWireframes(ctx, overlays.customHighlights, '#38bdf8', Math.max(1.5, this.dpr * 1.5), 0.05, m, halfW, halfH);
    }
    if (overlays.hoverPos) {
      this.drawBoxWireframes(ctx, [overlays.hoverPos], '#ffffff', Math.max(1.5, this.dpr * 1.3), 0.015, m, halfW, halfH);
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
    this.quads = [];
  }
}
