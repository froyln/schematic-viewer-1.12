import * as THREE from 'three';
import type { LoadedSchematic, SliceBounds } from '../core';
import type { LoadedAssets112 } from './assets';
import type { BuiltSceneGeometry, LayerBuffers } from './chunkMesher';
import { collectVisibleSignPlacements, renderSignTextCanvas } from './signOverlayHelper';
import {
  BACKDROP_THEMES,
  DEFAULT_STUDIO_SETTINGS,
  paintStudioBackdrop,
  type BackdropPresetId,
  type StudioSettings,
} from './studioPresets';

export interface RenderOverlays {
  showGrid: boolean;
  showAxes: boolean;
  gridWidth: number;
  gridLength: number;
  /** Y height of the floor grid (tracks active slice minY) */
  gridY: number;
  highlightContainers: boolean;
  containerPositions: Array<[number, number, number]>;
  customHighlights: Array<[number, number, number]>;
  selectedPos: [number, number, number] | null;
  hoverPos: [number, number, number] | null;
  /** Legacy override; when undefined, uses studio backdrop preset */
  backgroundColor: string | null;
  studio?: StudioSettings;
}

export interface RendererBackend {
  readonly kind: 'webgl' | 'software2d';
  readonly canvas: HTMLCanvasElement;
  resize(width: number, height: number, dpr?: number): void;
  setAssets(assets: LoadedAssets112): void;
  setGeometry(geom: BuiltSceneGeometry): void;
  setSigns?(loaded: LoadedSchematic | null, slice: SliceBounds, hiddenBlocks?: Set<string>): void;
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

function makeBufferGeometry(buf: LayerBuffers, useAoColors: boolean): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(buf.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(buf.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(buf.uvs, 2));
  g.setAttribute('color', new THREE.BufferAttribute(useAoColors ? buf.aoColors : buf.colors, 3));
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

  // Real-time studio lighting & soft shadows
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private groundShadowMesh: THREE.Mesh;
  private groundShadowMat: THREE.ShadowMaterial;

  private opaqueMat: THREE.MeshLambertMaterial;
  private cutoutMat: THREE.MeshLambertMaterial;
  private translucentMat: THREE.MeshLambertMaterial;
  private emissiveMat: THREE.MeshBasicMaterial;
  private emissiveLitMat: THREE.MeshLambertMaterial;
  private ghostMat: THREE.MeshBasicMaterial;

  private opaqueMesh: THREE.Mesh | null = null;
  private cutoutMesh: THREE.Mesh | null = null;
  private translucentMesh: THREE.Mesh | null = null;
  private emissiveMesh: THREE.Mesh | null = null;
  private ghostMesh: THREE.Mesh | null = null;

  private sceneBounds = { minX: 0, maxX: 8, minY: 0, maxY: 8, minZ: 0, maxZ: 8 };

  // Dynamic translucent quad back-to-front sorting state
  private translucentCentroids: Float32Array | null = null;
  private translucentBaseIndices: Uint32Array | null = null;
  private translucentSortedIndices: Uint32Array | null = null;
  private translucentOrder: Int32Array | null = null;
  private translucentKeys: Float32Array | null = null;
  private lastSortCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastSortCamDir = new THREE.Vector3(0, 0, 0);
  private lastSortOrtho = false;

  // Studio backdrop texture cache
  private bgCanvas: HTMLCanvasElement;
  private bgTexture: THREE.CanvasTexture;
  private lastBgKey = '';

  private gridGroup: THREE.Group;
  private axesGroup: THREE.Group;
  private signsGroup: THREE.Group;
  private containerLines: THREE.LineSegments | null = null;
  private customLines: THREE.LineSegments | null = null;
  private selectedLines: THREE.LineSegments;
  private hoverLines: THREE.LineSegments;
  private lastGridKey = '';
  private lastContainerKey = '';
  private lastCustomKey = '';
  private lastLightKey = '';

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
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();

    // Backdrop canvas texture for seamless studio gradients in both live viewport & PNG exports
    this.bgCanvas = document.createElement('canvas');
    this.bgCanvas.width = 512;
    this.bgCanvas.height = 512;
    this.bgTexture = new THREE.CanvasTexture(this.bgCanvas);
    this.bgTexture.colorSpace = THREE.SRGBColorSpace;

    // 3-point Minecraft studio lighting rig
    this.hemiLight = new THREE.HemisphereLight(0xc2d4f2, 0x5c5349, 1.08);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e4, 1.38);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.028;
    this.sunLight.shadow.radius = 3.6;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight(0x89a8d8, 0.34);
    this.rimLight.position.set(-18, 12, -22);
    this.scene.add(this.rimLight);

    // Ground contact shadow catcher plane
    this.groundShadowMat = new THREE.ShadowMaterial({ opacity: 0.42, depthWrite: false });
    this.groundShadowMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.groundShadowMat);
    this.groundShadowMesh.rotation.x = -Math.PI / 2;
    this.groundShadowMesh.receiveShadow = true;
    this.groundShadowMesh.renderOrder = -1;
    this.scene.add(this.groundShadowMesh);

    this.atlasTex = new THREE.Texture(assets.atlasImage);
    this.atlasTex.flipY = false;
    this.atlasTex.magFilter = THREE.NearestFilter;
    this.atlasTex.minFilter = THREE.NearestFilter;
    this.atlasTex.generateMipmaps = false;
    this.atlasTex.colorSpace = THREE.SRGBColorSpace;
    this.atlasTex.needsUpdate = true;

    this.opaqueMat = new THREE.MeshLambertMaterial({
      map: this.atlasTex,
      vertexColors: true,
      side: THREE.FrontSide,
    });
    this.cutoutMat = new THREE.MeshLambertMaterial({
      map: this.atlasTex,
      vertexColors: true,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    this.translucentMat = new THREE.MeshLambertMaterial({
      map: this.atlasTex,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    this.emissiveMat = new THREE.MeshBasicMaterial({
      map: this.atlasTex,
      vertexColors: true,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    this.emissiveLitMat = new THREE.MeshLambertMaterial({
      map: this.atlasTex,
      vertexColors: true,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    this.ghostMat = new THREE.MeshBasicMaterial({
      map: this.atlasTex,
      color: new THREE.Color(0x9ec5e8),
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    this.gridGroup = new THREE.Group();
    this.axesGroup = new THREE.Group();
    this.signsGroup = new THREE.Group();
    this.scene.add(this.gridGroup);
    this.scene.add(this.axesGroup);
    this.scene.add(this.signsGroup);

    this.selectedLines = new THREE.LineSegments(
      buildBoxWireframeGeometry([[0, 0, 0]], 0.028),
      new THREE.LineBasicMaterial({ color: 0xf05a48, depthTest: false })
    );
    this.selectedLines.renderOrder = 12;
    this.selectedLines.visible = false;
    this.scene.add(this.selectedLines);

    this.hoverLines = new THREE.LineSegments(
      buildBoxWireframeGeometry([[0, 0, 0]], 0.014),
      new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: true })
    );
    this.hoverLines.visible = false;
    this.scene.add(this.hoverLines);
  }

  resize(width: number, height: number, dpr = window.devicePixelRatio || 1): void {
    this.renderer.setPixelRatio(Math.min(dpr, 2));
    this.renderer.setSize(Math.max(1, width), Math.max(1, height), false);
  }

  setAssets(assets: LoadedAssets112): void {
    this.atlasTex.image = assets.atlasImage;
    this.atlasTex.needsUpdate = true;
  }

  setGeometry(geom: BuiltSceneGeometry): void {
    this.sceneBounds = geom.bounds;
    this.lastLightKey = '';

    const replaceMesh = (
      old: THREE.Mesh | null,
      buf: LayerBuffers,
      mat: THREE.Material,
      renderOrder: number,
      useAoColors: boolean,
      castShadow: boolean,
      receiveShadow: boolean
    ): THREE.Mesh | null => {
      if (old) {
        this.scene.remove(old);
        old.geometry.dispose();
      }
      if (buf.quadCount === 0) return null;
      const mesh = new THREE.Mesh(makeBufferGeometry(buf, useAoColors), mat);
      mesh.renderOrder = renderOrder;
      mesh.frustumCulled = false;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      this.scene.add(mesh);
      return mesh;
    };

    this.opaqueMesh = replaceMesh(this.opaqueMesh, geom.opaque, this.opaqueMat, 0, true, true, true);
    this.cutoutMesh = replaceMesh(this.cutoutMesh, geom.cutout, this.cutoutMat, 1, true, true, true);
    this.emissiveMesh = replaceMesh(this.emissiveMesh, geom.emissive, this.emissiveMat, 1, true, true, false);
    this.ghostMesh = replaceMesh(this.ghostMesh, geom.ghost, this.ghostMat, 2, false, false, false);
    this.translucentMesh = replaceMesh(this.translucentMesh, geom.translucent, this.translucentMat, 3, true, false, true);

    if (geom.translucent.quadCount > 0) {
      const qCount = geom.translucent.quadCount;
      this.translucentCentroids = geom.translucentCentroids;
      this.translucentBaseIndices = new Uint32Array(geom.translucent.indices);
      this.translucentSortedIndices = new Uint32Array(geom.translucent.indices.length);
      this.translucentOrder = new Int32Array(qCount);
      this.translucentKeys = new Float32Array(qCount);
      for (let i = 0; i < qCount; i++) this.translucentOrder[i] = i;
      this.lastSortCamPos.set(Infinity, Infinity, Infinity);
    } else {
      this.translucentCentroids = null;
      this.translucentBaseIndices = null;
      this.translucentSortedIndices = null;
      this.translucentOrder = null;
      this.translucentKeys = null;
    }
  }

  /** Renders crisp 1.12.2 dynamic text quads strictly in front of standing & wall signs in 3D! */
  setSigns(loaded: LoadedSchematic | null, slice: SliceBounds, hiddenBlocks?: Set<string>): void {
    for (const child of this.signsGroup.children) {
      const m = child as THREE.Mesh;
      m.geometry?.dispose();
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    this.signsGroup.clear();
    const placements = collectVisibleSignPlacements(loaded, slice, hiddenBlocks);
    if (placements.length === 0) return;

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    for (const p of placements) {
      const canvas = renderSignTextCanvas(p.lines);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, maxAniso);
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;

      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthTest: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });

      const geo = new THREE.PlaneGeometry(p.width, p.height);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(p.cx, p.cy, p.cz);
      mesh.rotation.y = p.rotY;
      mesh.renderOrder = 4;
      this.signsGroup.add(mesh);
    }
  }

  private sortTranslucentForCamera(camera: THREE.Camera): void {
    if (
      !this.translucentMesh ||
      !this.translucentCentroids ||
      !this.translucentBaseIndices ||
      !this.translucentSortedIndices ||
      !this.translucentOrder ||
      !this.translucentKeys
    ) {
      return;
    }

    const isOrtho = (camera as THREE.OrthographicCamera).isOrthographicCamera === true;
    const camPos = camera.position;
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);

    const moved =
      isOrtho !== this.lastSortOrtho ||
      camDir.dot(this.lastSortCamDir) < 0.996 ||
      (!isOrtho && camPos.distanceToSquared(this.lastSortCamPos) > 0.35);

    if (!moved) return;

    this.lastSortOrtho = isOrtho;
    this.lastSortCamPos.copy(camPos);
    this.lastSortCamDir.copy(camDir);

    const centroids = this.translucentCentroids;
    const qCount = this.translucentOrder.length;
    const keys = this.translucentKeys;
    const order = this.translucentOrder;

    const px = camPos.x;
    const py = camPos.y;
    const pz = camPos.z;
    const dx = camDir.x;
    const dy = camDir.y;
    const dz = camDir.z;

    for (let i = 0; i < qCount; i++) {
      const ci = i * 3;
      const cx = centroids[ci];
      const cy = centroids[ci + 1];
      const cz = centroids[ci + 2];
      keys[i] = isOrtho
        ? cx * dx + cy * dy + cz * dz
        : Math.abs(cx - px) + Math.abs(cy - py) + Math.abs(cz - pz);
      order[i] = i;
    }

    order.sort((a, b) => keys[b] - keys[a]);

    const src = this.translucentBaseIndices;
    const dst = this.translucentSortedIndices;
    for (let i = 0; i < qCount; i++) {
      const s = order[i] * 6;
      const d = i * 6;
      dst[d] = src[s];
      dst[d + 1] = src[s + 1];
      dst[d + 2] = src[s + 2];
      dst[d + 3] = src[s + 3];
      dst[d + 4] = src[s + 4];
      dst[d + 5] = src[s + 5];
    }

    const indexAttr = this.translucentMesh.geometry.getIndex();
    if (indexAttr) {
      (indexAttr.array as Uint32Array).set(dst);
      indexAttr.needsUpdate = true;
    }
  }

  private disposeGroupChildren(grp: THREE.Group): void {
    for (const child of grp.children) {
      const obj = child as THREE.Line;
      obj.geometry?.dispose();
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
      else obj.material?.dispose();
    }
    grp.clear();
  }

  private syncStudioLighting(overlays: RenderOverlays): void {
    const studio = overlays.studio ?? DEFAULT_STUDIO_SETTINGS;
    const theme = BACKDROP_THEMES[studio.backdrop] ?? BACKDROP_THEMES.obsidian;
    const b = this.sceneBounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cy = (b.minY + b.maxY) * 0.5;
    const cz = (b.minZ + b.maxZ) * 0.5;
    const extent = Math.max(4, Math.hypot(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ));

    const lightKey = `${studio.backdrop}:${studio.shadows}:${studio.sunAzimuth}:${studio.sunElevation}:${studio.emissiveGlow}:${cx.toFixed(1)},${cy.toFixed(1)},${cz.toFixed(1)},${extent.toFixed(1)}@${overlays.gridY}`;
    if (lightKey === this.lastLightKey) return;
    this.lastLightKey = lightKey;

    // Update lighting colors & intensities
    this.sunLight.color.setHex(theme.sunColor);
    this.sunLight.intensity = theme.sunIntensity;
    this.sunLight.castShadow = studio.shadows;
    this.renderer.shadowMap.enabled = studio.shadows;

    this.hemiLight.color.setHex(theme.hemiSky);
    this.hemiLight.groundColor.setHex(theme.hemiGround);
    this.hemiLight.intensity = theme.hemiIntensity;

    this.rimLight.color.setHex(theme.rimColor);
    this.rimLight.intensity = theme.rimIntensity;

    // Position sun light relative to schematic center
    const azRad = (studio.sunAzimuth * Math.PI) / 180;
    const elRad = (Math.max(12, Math.min(82, studio.sunElevation)) * Math.PI) / 180;
    const sunDist = extent * 2.2 + 12;
    const cosEl = Math.cos(elRad);
    const sx = cx + Math.sin(azRad) * cosEl * sunDist;
    const sy = cy + Math.sin(elRad) * sunDist;
    const sz = cz + Math.cos(azRad) * cosEl * sunDist;

    this.sunLight.position.set(sx, sy, sz);
    this.sunLight.target.position.set(cx, cy, cz);
    this.sunLight.target.updateMatrixWorld();

    // Tightly fit orthographic shadow camera frustum to the schematic for silky soft shadows
    const shadowHalf = extent * 0.66 + 1.8;
    const cam = this.sunLight.shadow.camera;
    cam.left = -shadowHalf;
    cam.right = shadowHalf;
    cam.top = shadowHalf;
    cam.bottom = -shadowHalf;
    cam.near = Math.max(0.5, sunDist - extent * 1.5 - 6);
    cam.far = sunDist + extent * 1.5 + 14;
    cam.updateProjectionMatrix();
    this.sunLight.shadow.needsUpdate = true;

    // Opposite rim light
    this.rimLight.position.set(
      cx - Math.sin(azRad) * sunDist * 0.7,
      cy + extent * 0.8 + 4,
      cz - Math.cos(azRad) * sunDist * 0.7
    );

    // Emissive material switch
    if (this.emissiveMesh) {
      this.emissiveMesh.material = studio.emissiveGlow ? this.emissiveMat : this.emissiveLitMat;
    }

    // Ground contact shadow catcher plane
    const planeSize = Math.max(overlays.gridWidth, overlays.gridLength, extent) * 3.4 + 14;
    this.groundShadowMesh.scale.set(planeSize, planeSize, 1);
    this.groundShadowMesh.position.set(overlays.gridWidth * 0.5, overlays.gridY - 0.008, overlays.gridLength * 0.5);
    this.groundShadowMat.opacity = theme.shadowOpacity;
    this.groundShadowMesh.visible = studio.shadows && overlays.backgroundColor !== null && studio.backdrop !== 'transparent';
  }

  private syncBackdrop(overlays: RenderOverlays): void {
    const studio = overlays.studio ?? DEFAULT_STUDIO_SETTINGS;
    // Explicit transparent override (e.g. capturePNG({ transparent: true })) or Transparent studio preset
    if (overlays.backgroundColor === null || studio.backdrop === 'transparent') {
      this.scene.background = null;
      this.renderer.setClearColor(0x000000, 0);
      this.lastBgKey = 'transparent';
      return;
    }

    // Explicit solid hex override from programmatic API (e.g., CLI custom --bg)
    if (overlays.backgroundColor && overlays.backgroundColor !== '#171716' && overlays.backgroundColor !== 'studio') {
      this.scene.background = null;
      this.renderer.setClearColor(new THREE.Color(overlays.backgroundColor), 1);
      this.lastBgKey = overlays.backgroundColor;
      return;
    }

    const preset: BackdropPresetId = studio.backdrop;
    if (this.lastBgKey !== preset) {
      this.lastBgKey = preset;
      const ctx = this.bgCanvas.getContext('2d')!;
      paintStudioBackdrop(ctx, this.bgCanvas.width, this.bgCanvas.height, preset);
      this.bgTexture.needsUpdate = true;
    }
    this.scene.background = this.bgTexture;
  }

  private syncOverlays(overlays: RenderOverlays): void {
    const studio = overlays.studio ?? DEFAULT_STUDIO_SETTINGS;
    const theme = BACKDROP_THEMES[studio.backdrop] ?? BACKDROP_THEMES.obsidian;
    const gridKey = `${overlays.gridWidth}x${overlays.gridLength}@${overlays.gridY}:${studio.backdrop}`;
    if (gridKey !== this.lastGridKey) {
      this.lastGridKey = gridKey;
      this.disposeGroupChildren(this.gridGroup);
      this.disposeGroupChildren(this.axesGroup);

      const w = Math.max(1, overlays.gridWidth);
      const l = Math.max(1, overlays.gridLength);
      const gy = overlays.gridY - 0.005;
      const pad = 1;

      const minorVerts: number[] = [];
      const chunkVerts: number[] = [];
      for (let x = -pad; x <= w + pad; x++) {
        const isChunk = x >= 0 && x <= w && x % 16 === 0;
        const target = isChunk ? chunkVerts : minorVerts;
        target.push(x, gy, -pad, x, gy, l + pad);
      }
      for (let z = -pad; z <= l + pad; z++) {
        const isChunk = z >= 0 && z <= l && z % 16 === 0;
        const target = isChunk ? chunkVerts : minorVerts;
        target.push(-pad, gy, z, w + pad, gy, z);
      }

      if (minorVerts.length > 0) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(minorVerts, 3));
        this.gridGroup.add(
          new THREE.LineSegments(
            g,
            new THREE.LineBasicMaterial({ color: theme.gridMinorColor, transparent: true, opacity: 0.45 })
          )
        );
      }
      if (chunkVerts.length > 0) {
        const cg = new THREE.BufferGeometry();
        cg.setAttribute('position', new THREE.Float32BufferAttribute(chunkVerts, 3));
        this.gridGroup.add(
          new THREE.LineSegments(
            cg,
            new THREE.LineBasicMaterial({ color: theme.gridChunkColor, transparent: true, opacity: 0.72 })
          )
        );
      }

      // Axes (+X Red = East, +Y Green = Up, +Z Blue = South)
      const axisLen = Math.max(3, Math.min(12, Math.max(w, l) * 0.45));
      const addAxis = (to: [number, number, number], color: number) => {
        const ag = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(0, gy + 0.015, 0),
          new THREE.Vector3(to[0], gy + 0.015 + to[1], to[2]),
        ]);
        this.axesGroup.add(new THREE.Line(ag, new THREE.LineBasicMaterial({ color })));
      };
      addAxis([axisLen, 0, 0], 0xdc4a4a);
      addAxis([0, axisLen, 0], 0x4ca662);
      addAxis([0, 0, axisLen], 0x4a86dc);
    }

    this.gridGroup.visible = overlays.showGrid;
    this.axesGroup.visible = overlays.showAxes;

    const cKey = overlays.highlightContainers ? JSON.stringify(overlays.containerPositions) : '';
    if (cKey !== this.lastContainerKey) {
      this.lastContainerKey = cKey;
      if (this.containerLines) {
        this.scene.remove(this.containerLines);
        this.containerLines.geometry.dispose();
        (this.containerLines.material as THREE.Material).dispose();
        this.containerLines = null;
      }
      if (overlays.highlightContainers && overlays.containerPositions.length > 0) {
        const cg = buildBoxWireframeGeometry(overlays.containerPositions, 0.032);
        this.containerLines = new THREE.LineSegments(
          cg,
          new THREE.LineBasicMaterial({ color: 0xd9a34a, depthTest: false })
        );
        this.containerLines.renderOrder = 10;
        this.scene.add(this.containerLines);
      }
    }

    const hKey = JSON.stringify(overlays.customHighlights);
    if (hKey !== this.lastCustomKey) {
      this.lastCustomKey = hKey;
      if (this.customLines) {
        this.scene.remove(this.customLines);
        this.customLines.geometry.dispose();
        (this.customLines.material as THREE.Material).dispose();
        this.customLines = null;
      }
      if (overlays.customHighlights.length > 0) {
        const hg = buildBoxWireframeGeometry(overlays.customHighlights, 0.042);
        this.customLines = new THREE.LineSegments(
          hg,
          new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false })
        );
        this.customLines.renderOrder = 11;
        this.scene.add(this.customLines);
      }
    }

    if (overlays.selectedPos) {
      this.selectedLines.position.set(overlays.selectedPos[0], overlays.selectedPos[1], overlays.selectedPos[2]);
      this.selectedLines.visible = true;
    } else {
      this.selectedLines.visible = false;
    }

    if (overlays.hoverPos) {
      this.hoverLines.position.set(overlays.hoverPos[0], overlays.hoverPos[1], overlays.hoverPos[2]);
      this.hoverLines.visible = true;
    } else {
      this.hoverLines.visible = false;
    }
  }

  render(camera: THREE.Camera, overlays: RenderOverlays): void {
    this.syncStudioLighting(overlays);
    this.syncBackdrop(overlays);
    this.syncOverlays(overlays);
    this.sortTranslucentForCamera(camera);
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
    this.emissiveMesh?.geometry.dispose();
    this.ghostMesh?.geometry.dispose();
    this.groundShadowMesh.geometry.dispose();
    this.groundShadowMat.dispose();
    this.disposeGroupChildren(this.gridGroup);
    this.disposeGroupChildren(this.axesGroup);
    this.setSigns(null, { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 });
    this.containerLines?.geometry.dispose();
    this.customLines?.geometry.dispose();
    this.selectedLines.geometry.dispose();
    this.hoverLines.geometry.dispose();
    this.opaqueMat.dispose();
    this.cutoutMat.dispose();
    this.translucentMat.dispose();
    this.emissiveMat.dispose();
    this.emissiveLitMat.dispose();
    this.ghostMat.dispose();
    this.bgTexture.dispose();
    this.atlasTex.dispose();
    this.renderer.dispose();
  }
}
