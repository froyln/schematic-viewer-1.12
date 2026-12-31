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
  depth: number;
  layerOrder: number;
}

/**
 * Pure Canvas 2D software 3D renderer — ZERO WebGL required!
 *
 * Uses the exact same camera view-projection matrix and authentic Minecraft 1.12.2
 * atlas.png textures, projecting culled voxel quads with affine 2D transforms,
 * tint caching, directional+AO shading, painter's depth sorting, grid/axes, and
 * container highlight overlays!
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

  // Cache tinted sub-tiles (e.g. grass, leaves, redstone dust, water) for fast drawImage
  private tintTileCache = new Map<string, HTMLCanvasElement>();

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
    this.dpr = Math.min(dpr, 1.5); // Cap DPR slightly in software mode for crisp 30-60fps
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
  }

  setGeometry(geom: BuiltSceneGeometry): void {
    this.quads = geom.softwareQuads;
  }

  private getTintedTile(rect: [number, number, number, number], tintHex: string): HTMLCanvasElement {
    const key = `${rect[0]},${rect[1]},${rect[2]},${rect[3]}:${tintHex}`;
    let cached = this.tintTileCache.get(key);
    if (cached) return cached;

    const w = Math.max(1, Math.round(rect[2]));
    const h = Math.max(1, Math.round(rect[3]));
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d')!;
    octx.imageSmoothingEnabled = false;
    octx.drawImage(this.atlasImg, rect[0], rect[1], rect[2], rect[3], 0, 0, w, h);
    octx.globalCompositeOperation = 'multiply';
    octx.fillStyle = tintHex;
    octx.fillRect(0, 0, w, h);
    octx.globalCompositeOperation = 'destination-in';
    octx.drawImage(this.atlasImg, rect[0], rect[1], rect[2], rect[3], 0, 0, w, h);
    this.tintTileCache.set(key, off);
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
      ctx.strokeStyle = 'rgba(71, 85, 105, 0.5)';
      ctx.lineWidth = Math.max(1, this.dpr * 0.8);
      for (let x = 0; x <= gw; x++) this.drawLine3D(ctx, x, -0.005, 0, x, -0.005, gl, m, halfW, halfH);
      for (let z = 0; z <= gl; z++) this.drawLine3D(ctx, 0, -0.005, z, gw, -0.005, z, m, halfW, halfH);
      ctx.stroke();
    }

    // 2. Project & cull voxel quads
    const visible: ProjectedQuad[] = [];
    const camPos = camera.position;
    const isOrtho = (camera as THREE.OrthographicCamera).isOrthographicCamera === true;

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

      // Screen-space backface culling for opaque quads (front-facing CCW in Y-down screen space has cross < 0)
      if (q.layer === 'opaque') {
        const cross = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
        if (cross >= 0.5) continue;
      }

      // Compute painter's sort depth (distance from camera or projected centroid Z)
      const dx = q.cx - camPos.x;
      const dy = q.cy - camPos.y;
      const dz = q.cz - camPos.z;
      const depth = isOrtho
        ? -(p0[2] + p1[2] + p2[2] + p3[2]) * 0.25
        : dx * dx + dy * dy + dz * dz;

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
        depth,
        layerOrder: q.layer === 'translucent' ? 1 : 0,
      });
    }

    // Back-to-front painter's sort (opaque/cutout back-to-front, then translucent back-to-front)
    visible.sort((a, b) => a.layerOrder - b.layerOrder || b.depth - a.depth);

    // 3. Rasterize textured 1.12.2 quads with affine Canvas 2D transforms
    ctx.imageSmoothingEnabled = false;
    for (let i = 0; i < visible.length; i++) {
      const pq = visible[i];
      const q = pq.q;
      // Vertices order: v0=(TL: 0,0), v1=(BL: 0,1), v2=(BR: 1,1), v3=(TR: 1,0)
      // Affine basis: u-axis = (v3 - v0), v-axis = (v1 - v0), origin = v0
      const a = pq.x3 - pq.x0;
      const b = pq.y3 - pq.y0;
      const c = pq.x1 - pq.x0;
      const d = pq.y1 - pq.y0;
      const det = Math.abs(a * d - b * c);
      if (det < 0.25) continue; // Degenerate/subpixel quad

      ctx.save();
      if (q.layer === 'translucent') {
        ctx.globalAlpha = 0.78;
      }

      // Slight expansion (-0.015..1.03) eliminates subpixel seam lines between adjacent blocks
      ctx.setTransform(a, b, c, d, pq.x0, pq.y0);
      const [sx, sy, sw, sh] = q.atlasRect;

      if (q.tintHex) {
        const tinted = this.getTintedTile(q.atlasRect, q.tintHex);
        ctx.drawImage(tinted, 0, 0, tinted.width, tinted.height, -0.015, -0.015, 1.03, 1.03);
      } else {
        ctx.drawImage(this.atlasImg, sx, sy, sw, sh, -0.015, -0.015, 1.03, 1.03);
      }

      // Apply directional + AO shading darkness overlay
      const maxC = Math.max(q.r, q.g, q.b);
      if (maxC < 0.97 && q.layer !== 'cutout') {
        const dark = Math.max(0, Math.min(0.65, 1 - maxC));
        ctx.fillStyle = `rgba(0,0,0,${dark.toFixed(3)})`;
        ctx.fillRect(-0.01, -0.01, 1.02, 1.02);
      }
      ctx.restore();
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // 4. Axes overlay
    if (overlays.showAxes) {
      const axisLen = Math.max(3, Math.min(12, Math.max(overlays.gridWidth, overlays.gridLength) * 0.45));
      const drawAxis = (tx: number, ty: number, tz: number, color: string) => {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.5, this.dpr * 1.5);
        this.drawLine3D(ctx, 0, 0.01, 0, tx, ty + 0.01, tz, m, halfW, halfH);
        ctx.stroke();
      };
      drawAxis(axisLen, 0, 0, '#f87171');
      drawAxis(0, axisLen, 0, '#4ade80');
      drawAxis(0, 0, axisLen, '#60a5fa');
    }

    // 5. Container, custom & hover wireframes
    if (overlays.highlightContainers && overlays.containerPositions.length > 0) {
      this.drawBoxWireframes(ctx, overlays.containerPositions, '#fbbf24', Math.max(1.5, this.dpr * 1.4), 0.035, m, halfW, halfH);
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
    this.tintTileCache.clear();
    this.quads = [];
  }
}
