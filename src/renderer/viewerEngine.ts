import {
  blockKey,
  defaultSliceBounds,
  getBlockAt,
  type BlockState,
  type ContainerInventory,
  type LoadedSchematic,
  type SliceBounds,
} from '../core';
import type { LoadedAssets112 } from './assets';
import { UnifiedCameraController, type CameraConfig, type CameraPreset } from './camera';
import { buildSchematicGeometry, type BuiltSceneGeometry } from './chunkMesher';
import { ModelResolver112 } from './modelResolver';
import { raycastSchematic } from './raycast';
import { Software2DRendererBackend } from './software2dBackend';
import {
  isWebGLAvailable,
  WebGLRendererBackend,
  type RendererBackend,
  type RenderOverlays,
} from './webglBackend';

export type BackendMode = 'webgl' | 'software2d';

export interface HoverInfo {
  x: number;
  y: number;
  z: number;
  state: BlockState;
  inventory: ContainerInventory | null;
  signText?: string;
}

export interface EngineCallbacks {
  onHover?: (info: HoverInfo | null) => void;
  onSelect?: (info: HoverInfo | null) => void;
  onBackendChange?: (mode: BackendMode, fallbackReason?: string) => void;
  onStatsChange?: (stats: { quads: number; visibleBlocks: number; buildMs: number; backend: BackendMode }) => void;
  onCameraChange?: (yawRad: number) => void;
  /** Returns true when a modal or overlay should block WASD flight input */
  isInputBlocked?: () => boolean;
}

export class SchematicViewerEngine {
  readonly camera: UnifiedCameraController;
  readonly resolver: ModelResolver112;

  private backend: RendererBackend;
  private loaded: LoadedSchematic | null = null;
  private slice: SliceBounds = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };
  private hiddenBlocks = new Set<string>();
  private geom: BuiltSceneGeometry | null = null;

  private overlays: RenderOverlays = {
    showGrid: true,
    showAxes: true,
    gridWidth: 8,
    gridLength: 8,
    gridY: 0,
    highlightContainers: false,
    containerPositions: [],
    customHighlights: [],
    selectedPos: null,
    hoverPos: null,
    backgroundColor: '#171716',
  };

  private inventoryByPos = new Map<string, ContainerInventory>();
  private inventoryByEntity = new Map<number, ContainerInventory>();
  private allContainerPositions: Array<[number, number, number]> = [];
  private signByPos = new Map<string, string>();
  private dirty = true;
  private rafId = 0;
  private keysDown = new Set<string>();
  private onKeyDownHandler: ((e: KeyboardEvent) => void) | null = null;
  private onKeyUpHandler: ((e: KeyboardEvent) => void) | null = null;
  private onBlurHandler: (() => void) | null = null;
  private dragging: 'orbit' | 'pan' | null = null;
  private dragMoved = false;
  private lastPointer = { x: 0, y: 0 };
  private resizeObserver: ResizeObserver;
  private fallbackReason?: string;

  constructor(
    private readonly container: HTMLElement,
    readonly assets: LoadedAssets112,
    private readonly callbacks: EngineCallbacks = {},
    preferredBackend?: BackendMode
  ) {
    this.resolver = new ModelResolver112(assets.models, assets.atlas);
    const rect = container.getBoundingClientRect();
    this.camera = new UnifiedCameraController((rect.width || 800) / Math.max(1, rect.height || 600));

    this.backend = this.createBackend(preferredBackend);
    this.container.innerHTML = '';
    this.container.appendChild(this.backend.canvas);
    this.backend.resize(rect.width || 800, rect.height || 600);

    this.bindInputEvents(this.backend.canvas);
    this.bindKeyboardEvents();

    this.resizeObserver = new ResizeObserver(() => {
      const r = this.container.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        this.camera.setAspect(r.width / r.height);
        this.backend.resize(r.width, r.height);
        this.dirty = true;
      }
    });
    this.resizeObserver.observe(this.container);

    this.startLoop();
  }

  private createBackend(preferred?: BackendMode): RendererBackend {
    if (preferred === 'software2d') {
      return new Software2DRendererBackend(this.assets);
    }
    if (isWebGLAvailable()) {
      try {
        return new WebGLRendererBackend(this.assets);
      } catch (err) {
        this.fallbackReason = `WebGL init failed (${err instanceof Error ? err.message : String(err)}); using Software 2D renderer`;
      }
    } else {
      this.fallbackReason = 'WebGL unavailable or disabled; using Software 2D renderer';
    }
    return new Software2DRendererBackend(this.assets);
  }

  get backendMode(): BackendMode {
    return this.backend.kind;
  }

  get webglFallbackReason(): string | undefined {
    return this.fallbackReason;
  }

  setBackendMode(mode: BackendMode): BackendMode {
    if (this.backend.kind === mode) return mode;
    const prevCanvas = this.backend.canvas;
    const rect = this.container.getBoundingClientRect();

    this.backend.dispose();
    if (prevCanvas.parentNode === this.container) {
      this.container.removeChild(prevCanvas);
    }

    this.fallbackReason = undefined;
    this.backend = this.createBackend(mode);
    this.container.appendChild(this.backend.canvas);
    this.backend.resize(rect.width || 800, rect.height || 600);
    this.bindInputEvents(this.backend.canvas);

    if (this.loaded) {
      this.rebuildGeometry();
    }
    this.callbacks.onBackendChange?.(this.backend.kind, this.fallbackReason);
    this.dirty = true;
    return this.backend.kind;
  }

  setLoadedSchematic(loaded: LoadedSchematic, preset: CameraPreset = 'iso-ne'): void {
    this.loaded = loaded;
    this.slice = defaultSliceBounds(loaded.schematic);
    this.hiddenBlocks.clear();
    this.overlays.gridWidth = loaded.schematic.width;
    this.overlays.gridLength = loaded.schematic.length;
    this.overlays.gridY = 0;
    this.overlays.hoverPos = null;
    this.overlays.selectedPos = null;
    this.overlays.customHighlights = [];
    this.callbacks.onHover?.(null);

    this.inventoryByPos.clear();
    this.inventoryByEntity.clear();
    this.signByPos.clear();
    const cPos: Array<[number, number, number]> = [];
    for (const inv of loaded.inventories) {
      if (inv.isEntity && inv.id.startsWith('entity:')) {
        this.inventoryByEntity.set(Number(inv.id.slice(7)), inv);
      }
      for (const p of inv.positions) {
        this.inventoryByPos.set(blockKey(p[0], p[1], p[2]), inv);
        cPos.push(p);
      }
    }
    for (const sg of loaded.signs) {
      this.signByPos.set(blockKey(sg.position[0], sg.position[1], sg.position[2]), sg.lines.filter(Boolean).join(' / '));
    }
    this.allContainerPositions = cPos;
    this.syncSlicedOverlays();

    this.camera.fitBounds(loaded.schematic.width, loaded.schematic.height, loaded.schematic.length, preset);
    this.rebuildGeometry();
  }

  private syncSlicedOverlays(): void {
    const sl = this.slice;
    const s = this.loaded?.schematic;
    this.overlays.containerPositions = this.allContainerPositions.filter(([x, y, z]) => {
      if (x < sl.minX || x > sl.maxX || y < sl.minY || y > sl.maxY || z < sl.minZ || z > sl.maxZ) return false;
      if (s?.regionIndex) {
        const idx = (y * s.length + z) * s.width + x;
        if (!s.regions[s.regionIndex[idx]]?.enabled) return false;
      }
      return true;
    });
    if (this.overlays.selectedPos) {
      const [sx, sy, sz] = this.overlays.selectedPos;
      if (sx < sl.minX || sx > sl.maxX || sy < sl.minY || sy > sl.maxY || sz < sl.minZ || sz > sl.maxZ) {
        this.overlays.selectedPos = null;
      }
    }
  }

  getLoadedSchematic(): LoadedSchematic | null {
    return this.loaded;
  }

  getSlice(): SliceBounds {
    return { ...this.slice };
  }

  setSlice(partial: Partial<SliceBounds>): void {
    if (!this.loaded) return;
    const s = this.loaded.schematic;
    this.slice = {
      minX: clamp(partial.minX ?? this.slice.minX, 0, Math.max(0, s.width - 1)),
      maxX: clamp(partial.maxX ?? this.slice.maxX, 0, Math.max(0, s.width - 1)),
      minY: clamp(partial.minY ?? this.slice.minY, 0, Math.max(0, s.height - 1)),
      maxY: clamp(partial.maxY ?? this.slice.maxY, 0, Math.max(0, s.height - 1)),
      minZ: clamp(partial.minZ ?? this.slice.minZ, 0, Math.max(0, s.length - 1)),
      maxZ: clamp(partial.maxZ ?? this.slice.maxZ, 0, Math.max(0, s.length - 1)),
    };
    this.overlays.gridY = this.slice.minY;
    this.overlays.hoverPos = null;
    this.syncSlicedOverlays();
    this.callbacks.onHover?.(null);
    this.rebuildGeometry();
  }

  setHiddenBlocks(blocks: Iterable<string>): void {
    this.hiddenBlocks = new Set(blocks);
    this.overlays.hoverPos = null;
    this.callbacks.onHover?.(null);
    this.rebuildGeometry();
  }

  setRegionEnabled(index: number, enabled: boolean): void {
    if (!this.loaded) return;
    if (this.loaded.schematic.regions[index]) {
      this.loaded.schematic.regions[index].enabled = enabled;
      this.overlays.hoverPos = null;
      this.syncSlicedOverlays();
      this.callbacks.onHover?.(null);
      this.rebuildGeometry();
    }
  }

  setSelectedPos(pos: [number, number, number] | null): void {
    this.overlays.selectedPos = pos;
    this.dirty = true;
  }

  setOverlayOptions(opts: Partial<Pick<RenderOverlays, 'showGrid' | 'showAxes' | 'highlightContainers' | 'customHighlights' | 'selectedPos' | 'backgroundColor'>>): void {
    Object.assign(this.overlays, opts);
    this.dirty = true;
  }

  getOverlayOptions(): RenderOverlays {
    return { ...this.overlays };
  }

  setPreset(preset: CameraPreset): void {
    if (this.loaded) {
      this.camera.fitBounds(
        this.loaded.schematic.width,
        this.loaded.schematic.height,
        this.loaded.schematic.length,
        preset
      );
    } else {
      this.camera.applyPresetAngles(preset);
    }
    this.dirty = true;
  }

  setCamera(cfg: Partial<CameraConfig>): void {
    if (cfg.position && cfg.target) {
      this.camera.setExact(cfg.position, cfg.target, cfg.fov, cfg.ortho);
    } else {
      if (cfg.fov !== undefined) this.camera.setFov(cfg.fov);
      if (cfg.ortho !== undefined) this.camera.setOrtho(cfg.ortho);
    }
    this.dirty = true;
  }

  focusPosition(x: number, y: number, z: number, distance = 8): void {
    this.camera.flyMode = false;
    this.camera.target.set(x + 0.5, y + 0.5, z + 0.5);
    this.camera.distance = distance;
    this.camera.syncCameras();
    this.overlays.selectedPos = [Math.floor(x), Math.floor(y), Math.floor(z)];
    this.callbacks.onCameraChange?.(this.camera.yaw);
    this.dirty = true;
  }

  rebuildGeometry(): void {
    if (!this.loaded) return;
    this.geom = buildSchematicGeometry(this.loaded.schematic, this.resolver, this.assets.atlas, {
      slice: this.slice,
      hiddenBlocks: this.hiddenBlocks,
      includeSoftwareQuads: this.backend.kind === 'software2d',
    });
    this.backend.setGeometry(this.geom);
    this.callbacks.onStatsChange?.({
      quads: this.geom.totalQuads,
      visibleBlocks: this.geom.visibleBlocks,
      buildMs: this.geom.buildMs,
      backend: this.backend.kind,
    });
    this.dirty = true;
  }

  renderNow(): void {
    this.backend.render(this.camera.activeCamera, this.overlays);
    this.callbacks.onCameraChange?.(this.camera.yaw);
    this.dirty = false;
  }

  capturePNG(opts: {
    width?: number;
    height?: number;
    preset?: CameraPreset;
    transparent?: boolean;
  } = {}): string {
    const prevBg = this.overlays.backgroundColor;
    const prevAspect = this.camera.aspect;
    const prevCam = this.camera.getConfig();

    if (opts.width && opts.height) {
      this.camera.setAspect(opts.width / opts.height);
    }
    if (opts.preset) {
      this.setPreset(opts.preset);
    }
    if (opts.transparent) {
      this.overlays.backgroundColor = null;
    }

    const url = this.backend.captureDataUrl(this.camera.activeCamera, this.overlays, opts.width, opts.height);

    // Restore state
    this.overlays.backgroundColor = prevBg;
    this.camera.setAspect(prevAspect);
    if (opts.preset) {
      this.camera.setExact(prevCam.position, prevCam.target, prevCam.fov, prevCam.ortho);
    }
    this.dirty = true;
    return url;
  }

  /**
   * Renders a labeled multi-angle contact sheet PNG (ideal for AI vision inspection in 1 image!).
   */
  async captureContactSheet(opts: {
    views?: CameraPreset[];
    cellWidth?: number;
    cellHeight?: number;
    title?: string;
  } = {}): Promise<string> {
    const views = opts.views ?? ['iso-ne', 'iso-sw', 'top', 'front'];
    const cellW = opts.cellWidth ?? 640;
    const cellH = opts.cellHeight ?? 480;
    const cols = views.length <= 2 ? views.length : 2;
    const rows = Math.ceil(views.length / cols);
    const headerH = 44;

    const out = document.createElement('canvas');
    out.width = cols * cellW;
    out.height = headerH + rows * cellH;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#171716';
    ctx.fillRect(0, 0, out.width, out.height);

    // Header bar with metadata and coordinate legend
    ctx.fillStyle = '#1e1e1c';
    ctx.fillRect(0, 0, out.width, headerH);
    ctx.fillStyle = '#ecebe6';
    ctx.font = 'bold 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    const schem = this.loaded?.schematic;
    const title =
      opts.title ||
      (schem
        ? `${schem.name}  [${schem.width}×${schem.height}×${schem.length}]  ${schem.mcVersion}  (${this.backend.kind})`
        : 'Schematic Contact Sheet');
    ctx.fillText(title, 16, 27);

    // Axis legend on right
    const legend = 'Axes: +X East (Red)  +Y Up (Green)  +Z South (Blue)';
    ctx.fillStyle = '#a09e94';
    ctx.font = '12px ui-monospace, SFMono-Regular, Menlo, monospace';
    const lw = ctx.measureText(legend).width;
    ctx.fillText(legend, Math.max(16, out.width - lw - 16), 27);

    for (let i = 0; i < views.length; i++) {
      const preset = views[i];
      const dataUrl = this.capturePNG({ width: cellW, height: cellH, preset });
      const img = await loadImg(dataUrl);
      const cx = (i % cols) * cellW;
      const cy = headerH + Math.floor(i / cols) * cellH;
      ctx.drawImage(img, cx, cy, cellW, cellH);

      // Cell border & label badge
      ctx.strokeStyle = '#31312d';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx + 1, cy + 1, cellW - 2, cellH - 2);

      ctx.fillStyle = 'rgba(30, 30, 28, 0.88)';
      ctx.fillRect(cx + 10, cy + 10, 112, 24);
      ctx.fillStyle = '#ecebe6';
      ctx.font = 'bold 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(preset.toUpperCase(), cx + 18, cy + 26);
    }

    return out.toDataURL('image/png');
  }

  private pickAtClient(clientX: number, clientY: number): HoverInfo | null {
    if (!this.loaded) return null;
    const rect = this.backend.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1);
    const hit = raycastSchematic(
      this.loaded.schematic,
      this.slice,
      this.camera.activeCamera,
      ndcX,
      ndcY,
      this.hiddenBlocks
    );
    if (!hit) return null;
    const state =
      hit.entityIndex !== undefined
        ? { name: this.loaded.schematic.entities[hit.entityIndex].id, properties: {} }
        : getBlockAt(this.loaded.schematic, hit.x, hit.y, hit.z);
    const inventory =
      (hit.entityIndex !== undefined ? this.inventoryByEntity.get(hit.entityIndex) : undefined) ??
      this.inventoryByPos.get(blockKey(hit.x, hit.y, hit.z)) ??
      null;
    const signText = this.signByPos.get(blockKey(hit.x, hit.y, hit.z));
    return { x: hit.x, y: hit.y, z: hit.z, state, inventory, signText };
  }

  private bindInputEvents(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.dragMoved = false;
      if (e.button === 2 || e.button === 1 || e.shiftKey) {
        this.dragging = 'pan';
      } else if (e.button === 0) {
        this.dragging = 'orbit';
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      if (this.dragging) {
        if (Math.abs(dx) + Math.abs(dy) > 2) this.dragMoved = true;
        if (this.dragging === 'orbit') this.camera.orbit(dx, dy);
        else this.camera.pan(dx, dy);
        this.lastPointer = { x: e.clientX, y: e.clientY };
        this.dirty = true;
        return;
      }

      // Hover raycast
      const info = this.pickAtClient(e.clientX, e.clientY);
      const prev = this.overlays.hoverPos;
      if (info) {
        if (!prev || prev[0] !== info.x || prev[1] !== info.y || prev[2] !== info.z) {
          this.overlays.hoverPos = [info.x, info.y, info.z];
          this.callbacks.onHover?.(info);
          this.dirty = true;
        }
      } else if (prev) {
        this.overlays.hoverPos = null;
        this.callbacks.onHover?.(null);
        this.dirty = true;
      }
    });

    canvas.addEventListener('pointerup', (e) => {
      if (this.dragging && !this.dragMoved && e.button === 0) {
        const info = this.pickAtClient(e.clientX, e.clientY);
        this.overlays.selectedPos = info ? [info.x, info.y, info.z] : null;
        this.dirty = true;
        this.callbacks.onSelect?.(info);
      }
      this.dragging = null;
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.1 : 0.91;
        this.camera.zoom(factor);
        this.dirty = true;
      },
      { passive: false }
    );
  }

  private bindKeyboardEvents(): void {
    this.onKeyDownHandler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (this.callbacks.isInputBlocked?.()) {
        this.keysDown.clear();
        return;
      }
      this.keysDown.add(e.code);
    };
    this.onKeyUpHandler = (e: KeyboardEvent) => {
      this.keysDown.delete(e.code);
    };
    this.onBlurHandler = () => {
      this.keysDown.clear();
    };
    window.addEventListener('keydown', this.onKeyDownHandler);
    window.addEventListener('keyup', this.onKeyUpHandler);
    window.addEventListener('blur', this.onBlurHandler);
  }

  private startLoop(): void {
    let lastTime = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;

      if (this.callbacks.isInputBlocked?.()) {
        this.keysDown.clear();
      } else {
        // WASD + Space/Shift smooth camera flight
        let fwd = 0,
          strafe = 0,
          vert = 0;
        if (this.keysDown.has('KeyW')) fwd += 1;
        if (this.keysDown.has('KeyS')) fwd -= 1;
        if (this.keysDown.has('KeyD')) strafe += 1;
        if (this.keysDown.has('KeyA')) strafe -= 1;
        if (this.keysDown.has('Space') || this.keysDown.has('KeyE')) vert += 1;
        if (this.keysDown.has('ShiftLeft') || this.keysDown.has('KeyQ')) vert -= 1;
        if (fwd || strafe || vert) {
          const speed = Math.max(6, this.camera.distance * 0.65) * dt;
          this.camera.moveFly(fwd, strafe, vert, speed);
          this.dirty = true;
        }
      }

      if (this.dirty) {
        this.renderNow();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    if (this.onKeyDownHandler) window.removeEventListener('keydown', this.onKeyDownHandler);
    if (this.onKeyUpHandler) window.removeEventListener('keyup', this.onKeyUpHandler);
    if (this.onBlurHandler) window.removeEventListener('blur', this.onBlurHandler);
    this.resizeObserver.disconnect();
    this.backend.dispose();
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}
