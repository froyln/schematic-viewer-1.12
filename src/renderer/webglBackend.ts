import * as THREE from 'three';
import type { LoadedAssets112 } from './assets';
import type { BuiltSceneGeometry, LayerBuffers } from './chunkMesher';

export interface RenderOverlays {
  showGrid: boolean;
  showAxes: boolean;
  gridWidth: number;
  gridLength: number;
  highlightContainers: boolean;
  containerPositions: Array<[number, number, number]>;
  customHighlights: Array<[number, number, number]>;
  hoverPos: [number, number, number] | null;
  backgroundColor: string | null; // null = transparent
}

export interface RendererBackend {
  readonly kind: 'webgl' | 'software2d';
  readonly canvas: HTMLCanvasElement;
  resize(width: number, height: number, dpr?: number): void;
  setGeometry(geom: BuiltSceneGeometry): void;
  render(camera: THREE.Camera, overlays: RenderOverlays): void;
  captureDataUrl(camera: THREE.Camera, overlays: RenderOverlays, width?: number, height?: number): string;
  dispose(): void;
}

export function isWebGLAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

function makeBufferGeometry(buf: LayerBuffers): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(buf.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(buf.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(buf.uvs, 2));
  g.setAttribute('color', new THREE.BufferAttribute(buf.colors, 3));
  g.setIndex(new THREE.BufferAttribute(buf.indices, 1));
  g.computeBoundingSphere();
  return g;
}

function buildBoxWireframeGeometry(positions: Array<[number, number, number]>, pad = 0.015): THREE.BufferGeometry {
  const verts: number[] = [];
  const edges: Array<[number, number, number, number, number, number]> = [
    [0, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, 1], [1, 0, 1, 0, 0, 1], [0, 0, 1, 0, 0, 0],
    [0, 1, 0, 1, 1, 0], [1, 1, 0, 1, 1, 1], [1, 1, 1, 0, 1, 1], [0, 1, 1, 0, 1, 0],
    [0, 0, 0, 0, 1, 0], [1, 0, 0, 1, 1, 0], [1, 0, 1, 1, 1, 1], [0, 0, 1, 0, 1, 1],
  ];
  for (const [bx, by, bz] of positions) {
    for (const [x0, y0, z0, x1, y1, z1] of edges) {
      verts.push(
        bx + (x0 ? 1 + pad : -pad),
        by + (y0 ? 1 + pad : -pad),
        bz + (z0 ? 1 + pad : -pad),
        bx + (x1 ? 1 + pad : -pad),
        by + (y1 ? 1 + pad : -pad),
        bz + (z1 ? 1 + pad : -pad)
      );
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return g;
}

export class WebGLRendererBackend implements RendererBackend {
  readonly kind = 'webgl' as const;
  readonly canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private atlasTex: THREE.Texture;

  private opaqueMat: THREE.MeshBasicMaterial;
  private cutoutMat: THREE.MeshBasicMaterial;
  private translucentMat: THREE.MeshBasicMaterial;

  private opaqueMesh: THREE.Mesh | null = null;
  private cutoutMesh: THREE.Mesh | null = null;
  private translucentMesh: THREE.Mesh | null = null;

  private gridGroup: THREE.Group;
  private axesGroup: THREE.Group;
  private containerLines: THREE.LineSegments | null = null;
  private customLines: THREE.LineSegments | null = null;
  private hoverLines: THREE.LineSegments;
  private lastGridKey = '';
  private lastContainerKey = '';
  private lastCustomKey = '';

  constructor(assets: LoadedAssets112) {
    this.canvas = document.createElement('canvas');
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.display = 'block';

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();

    this.atlasTex = new THREE.Texture(assets.atlasImage);
    this.atlasTex.flipY = false;
    this.atlasTex.magFilter = THREE.NearestFilter;
    this.atlasTex.minFilter = THREE.NearestFilter;
    this.atlasTex.generateMipmaps = false;
    this.atlasTex.colorSpace = THREE.SRGBColorSpace;
    this.atlasTex.needsUpdate = true;

    this.opaqueMat = new THREE.MeshBasicMaterial({
      map: this.atlasTex,
      vertexColors: true,
      side: THREE.FrontSide,
    });
    this.cutoutMat = new THREE.MeshBasicMaterial({
      map: this.atlasTex,
      vertexColors: true,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    this.translucentMat = new THREE.MeshBasicMaterial({
      map: this.atlasTex,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    this.gridGroup = new THREE.Group();
    this.axesGroup = new THREE.Group();
    this.scene.add(this.gridGroup);
    this.scene.add(this.axesGroup);

    const hoverGeom = buildBoxWireframeGeometry([[0, 0, 0]], 0.012);
    this.hoverLines = new THREE.LineSegments(
      hoverGeom,
      new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: true })
    );
    this.hoverLines.visible = false;
    this.scene.add(this.hoverLines);
  }

  resize(width: number, height: number, dpr = window.devicePixelRatio || 1): void {
    this.renderer.setPixelRatio(Math.min(dpr, 2));
    this.renderer.setSize(Math.max(1, width), Math.max(1, height), false);
  }

  setGeometry(geom: BuiltSceneGeometry): void {
    const replaceMesh = (
      old: THREE.Mesh | null,
      buf: LayerBuffers,
      mat: THREE.Material,
      renderOrder: number
    ): THREE.Mesh | null => {
      if (old) {
        this.scene.remove(old);
        old.geometry.dispose();
      }
      if (buf.quadCount === 0) return null;
      const mesh = new THREE.Mesh(makeBufferGeometry(buf), mat);
      mesh.renderOrder = renderOrder;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      return mesh;
    };

    this.opaqueMesh = replaceMesh(this.opaqueMesh, geom.opaque, this.opaqueMat, 0);
    this.cutoutMesh = replaceMesh(this.cutoutMesh, geom.cutout, this.cutoutMat, 1);
    this.translucentMesh = replaceMesh(this.translucentMesh, geom.translucent, this.translucentMat, 2);
  }

  private syncOverlays(overlays: RenderOverlays): void {
    // Grid & axes
    const gridKey = `${overlays.gridWidth}x${overlays.gridLength}`;
    if (gridKey !== this.lastGridKey) {
      this.lastGridKey = gridKey;
      const disposeGroupChildren = (grp: THREE.Group) => {
        for (const child of grp.children) {
          const obj = child as THREE.Line;
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material?.dispose();
        }
        grp.clear();
      };
      disposeGroupChildren(this.gridGroup);
      disposeGroupChildren(this.axesGroup);

      const w = Math.max(1, overlays.gridWidth);
      const l = Math.max(1, overlays.gridLength);
      const verts: number[] = [];
      for (let x = 0; x <= w; x++) {
        verts.push(x, -0.005, 0, x, -0.005, l);
      }
      for (let z = 0; z <= l; z++) {
        verts.push(0, -0.005, z, w, -0.005, z);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      this.gridGroup.add(
        new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x3b4252, transparent: true, opacity: 0.65 }))
      );

      // Axes (+X Red = East, +Y Green = Up, +Z Blue = South)
      const axisLen = Math.max(3, Math.min(12, Math.max(w, l) * 0.45));
      const addAxis = (to: [number, number, number], color: number) => {
        const ag = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, 0.01, 0),
          new THREE.Vector3(to[0], to[1] + 0.01, to[2]),
        ]);
        this.axesGroup.add(new THREE.Line(ag, new THREE.LineBasicMaterial({ color })));
      };
      addAxis([axisLen, 0, 0], 0xf87171); // +X East
      addAxis([0, axisLen, 0], 0x4ade80); // +Y Up
      addAxis([0, 0, axisLen], 0x60a5fa); // +Z South
    }

    this.gridGroup.visible = overlays.showGrid;
    this.axesGroup.visible = overlays.showAxes;

    // Container highlights
    const cKey = overlays.highlightContainers ? JSON.stringify(overlays.containerPositions) : '';
    if (cKey !== this.lastContainerKey) {
      this.lastContainerKey = cKey;
      if (this.containerLines) {
        this.scene.remove(this.containerLines);
        this.containerLines.geometry.dispose();
        this.containerLines = null;
      }
      if (overlays.highlightContainers && overlays.containerPositions.length > 0) {
        const cg = buildBoxWireframeGeometry(overlays.containerPositions, 0.035);
        this.containerLines = new THREE.LineSegments(
          cg,
          new THREE.LineBasicMaterial({ color: 0xfbbf24, depthTest: false })
        );
        this.containerLines.renderOrder = 10;
        this.scene.add(this.containerLines);
      }
    }

    // Custom AI/user highlights
    const hKey = JSON.stringify(overlays.customHighlights);
    if (hKey !== this.lastCustomKey) {
      this.lastCustomKey = hKey;
      if (this.customLines) {
        this.scene.remove(this.customLines);
        this.customLines.geometry.dispose();
        this.customLines = null;
      }
      if (overlays.customHighlights.length > 0) {
        const hg = buildBoxWireframeGeometry(overlays.customHighlights, 0.05);
        this.customLines = new THREE.LineSegments(
          hg,
          new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false })
        );
        this.customLines.renderOrder = 11;
        this.scene.add(this.customLines);
      }
    }

    if (overlays.hoverPos) {
      this.hoverLines.position.set(overlays.hoverPos[0], overlays.hoverPos[1], overlays.hoverPos[2]);
      this.hoverLines.visible = true;
    } else {
      this.hoverLines.visible = false;
    }
  }

  render(camera: THREE.Camera, overlays: RenderOverlays): void {
    this.syncOverlays(overlays);
    if (overlays.backgroundColor) {
      this.renderer.setClearColor(new THREE.Color(overlays.backgroundColor), 1);
    } else {
      this.renderer.setClearColor(0x000000, 0);
    }
    this.renderer.render(this.scene, camera);
  }

  captureDataUrl(camera: THREE.Camera, overlays: RenderOverlays, width?: number, height?: number): string {
    const prevW = this.canvas.width;
    const prevH = this.canvas.height;
    const prevPR = this.renderer.getPixelRatio();
    if (width && height) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
    }
    this.render(camera, overlays);
    const dataUrl = this.canvas.toDataURL('image/png');
    if (width && height) {
      this.renderer.setPixelRatio(prevPR);
      this.renderer.setSize(prevW / prevPR, prevH / prevPR, false);
      this.render(camera, overlays);
    }
    return dataUrl;
  }

  dispose(): void {
    this.opaqueMesh?.geometry.dispose();
    this.cutoutMesh?.geometry.dispose();
    this.translucentMesh?.geometry.dispose();
    this.containerLines?.geometry.dispose();
    this.customLines?.geometry.dispose();
    this.hoverLines.geometry.dispose();
    this.opaqueMat.dispose();
    this.cutoutMat.dispose();
    this.translucentMat.dispose();
    this.atlasTex.dispose();
    this.renderer.dispose();
  }
}
