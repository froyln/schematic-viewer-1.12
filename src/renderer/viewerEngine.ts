import * as THREE from 'three';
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
  BACKDROP_THEMES,
  DEFAULT_STUDIO_SETTINGS,
  type StudioSettings,
} from './studioPresets';
import {
  DEFAULT_HOTKEYS,
  type HotkeyMap,
  type NavigationMode,
} from '../ui/preferences';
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

export interface CapturePngOptions {
  width?: number;
  height?: number;
  preset?: CameraPreset;
  transparent?: boolean;
  /** Strip interactive hover & selection wireframes (default: true) */
  cleanOverlays?: boolean;
  /** Also hide grid and coordinate axes for showcase renders */
  hideGridAxes?: boolean;
  /** Also hide container (Chests) and material highlight wireframes for pristine renders */
  hideWireframes?: boolean;
  /** Add a sleek studio caption bar with name, dimensions, block count & MC 1.12.2 badge */
  includeCaption?: boolean;
}

export interface EngineCallbacks {
  onHover?: (info: HoverInfo | null) => void;
  onSelect?: (info: HoverInfo | null) => void;
  onDoubleClick?: (info: HoverInfo | null) => void;
  onBackendChange?: (mode: BackendMode, fallbackReason?: string) => void;
  onStatsChange?: (stats: { quads: number; visibleBlocks: number; buildMs: number; backend: BackendMode }) => void;
  onCameraChange?: (yawRad: number) => void;
  onPresetChange?: (preset: CameraPreset | null) => void;
  onTurntableChange?: (active: boolean) => void;
  /** Returns true when a modal or overlay should block WASD flight input */
  isInputBlocked?: () => boolean;
}

export class SchematicViewerEngine {
  readonly camera: UnifiedCameraController;
  resolver: ModelResolver112;
  assets: LoadedAssets112;

  private backend: RendererBackend;
  private loaded: LoadedSchematic | null = null;
  private slice: SliceBounds = { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 };
  private hiddenBlocks = new Set<string>();
  private geom: BuiltSceneGeometry | null = null;
  private ghostBelow = false;
  private turntable = false;
  private activePreset: CameraPreset | null = 'iso-ne';
  private studio: StudioSettings = { ...DEFAULT_STUDIO_SETTINGS };
  private navigationMode: NavigationMode = 'minecraft';
  private flySpeed = 1.0;
  private hotkeys: HotkeyMap = { ...DEFAULT_HOTKEYS };

  private overlays: RenderOverlays = {
    showGrid: true,
    showAxes: false,
    gridWidth: 8,
    gridLength: 8,
    gridY: 0,
    highlightContainers: false,
    containerPositions: [],
    customHighlights: [],
    selectedPos: null,
    hoverPos: null,
    backgroundColor: 'studio',
    studio: this.studio,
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
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;
  private lastClickTime = 0;
  private lastClickKey = '';
  private resizeObserver: ResizeObserver;
  private fallbackReason?: string;

  constructor(
    private readonly container: HTMLElement,
    assets: LoadedAssets112,
    private readonly callbacks: EngineCallbacks = {},
    preferredBackend?: BackendMode
  ) {
    this.assets = assets;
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
        const prevAspect = this.camera.aspect;
        const nextAspect = r.width / r.height;
        this.camera.setAspect(nextAspect);
        this.backend.resize(r.width, r.height);
        // Re-fit smoothly if aspect crossed drastically (e.g. desktop <-> mobile portrait) and user is on a preset
        if (this.loaded && this.activePreset && Math.abs(nextAspect - prevAspect) > 0.25) {
          this.camera.fitBounds(
            this.loaded.schematic.width,
            this.loaded.schematic.height,
            this.loaded.schematic.length,
            this.activePreset,
            false
          );
        }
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

  getStudioSettings(): StudioSettings {
    return { ...this.studio };
  }

  setStudioSettings(partial: Partial<StudioSettings>): StudioSettings {
    const prevAo = this.studio.aoStrength;
    this.studio = { ...this.studio, ...partial };
    this.overlays.studio = this.studio;
    if (partial.aoStrength !== undefined && Math.abs(partial.aoStrength - prevAo) > 0.005) {
      this.rebuildGeometry();
    } else {
      this.dirty = true;
    }
    return { ...this.studio };
  }

  getGhostBelow(): boolean {
    return this.ghostBelow;
  }

  setGhostBelow(enabled: boolean): void {
    if (this.ghostBelow === enabled) return;
    this.ghostBelow = enabled;
    this.rebuildGeometry();
  }

  isTurntableActive(): boolean {
    return this.turntable;
  }

  setTurntable(active: boolean): void {
    if (this.turntable === active) return;
    this.turntable = active;
    if (active) {
      this.camera.cancelTransition();
      this.setActivePreset(null);
    }
    this.callbacks.onTurntableChange?.(active);
    this.dirty = true;
  }

  getNavigationMode(): NavigationMode {
    return this.navigationMode;
  }

  setNavigationMode(mode: NavigationMode): void {
    this.navigationMode = mode;
    if (mode === 'blender' && this.camera.flyMode) {
      // Lock camera smoothly back into static orbital pivot around current look target
      const pos = this.camera.perspCamera.position;
      this.camera.setExact(
        [pos.x, pos.y, pos.z],
        [this.camera.target.x, this.camera.target.y, this.camera.target.z]
      );
      this.dirty = true;
    }
  }

  getFlySpeed(): number {
    return this.flySpeed;
  }

  setFlySpeed(multiplier: number): void {
    this.flySpeed = Math.max(0.2, Math.min(5.0, multiplier));
  }

  setHotkeys(map: HotkeyMap): void {
    this.hotkeys = { ...map };
  }

  /** Hot-swaps the active 1.12.2 texture & blockstate pack (e.g. Vanilla <-> Xekr Redstone Tweaks). */
  setAssets(nextAssets: LoadedAssets112): void {
    this.assets = nextAssets;
    this.resolver = new ModelResolver112(nextAssets.models, nextAssets.atlas);
    this.backend.setAssets(nextAssets);
    if (this.loaded) {
      this.rebuildGeometry();
    } else {
      this.dirty = true;
    }
  }

  private setActivePreset(preset: CameraPreset | null): void {
    if (this.activePreset !== preset) {
      this.activePreset = preset;
      this.callbacks.onPresetChange?.(preset);
    }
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
    this.ghostBelow = false;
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

    this.setTurntable(false);
    this.setActivePreset(preset);
    this.camera.fitBounds(loaded.schematic.width, loaded.schematic.height, loaded.schematic.length, preset, false);
    this.rebuildGeometry();
  }

  clearLoadedSchematic(): void {
    this.loaded = null;
    this.geom = null;
    this.ghostBelow = false;
    this.setTurntable(false);
    this.overlays.hoverPos = null;
    this.overlays.selectedPos = null;
    this.overlays.customHighlights = [];
    this.overlays.containerPositions = [];
    this.overlays.gridWidth = 8;
    this.overlays.gridLength = 8;
    this.overlays.gridY = 0;
    const emptyLayer = {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      colors: new Float32Array(0),
      aoColors: new Float32Array(0),
      indices: new Uint32Array(0),
      quadCount: 0,
    };
    this.backend.setGeometry({
      opaque: emptyLayer,
      cutout: emptyLayer,
      translucent: emptyLayer,
      emissive: emptyLayer,
      ghost: emptyLayer,
      translucentCentroids: new Float32Array(0),
      softwareQuads: [],
      totalQuads: 0,
      visibleBlocks: 0,
      buildMs: 0,
      bounds: { minX: 0, maxX: 8, minY: 0, maxY: 8, minZ: 0, maxZ: 8 },
    });
    this.backend.setSigns?.(null, { minX: 0, maxX: 0, minY: 0, maxY: 0, minZ: 0, maxZ: 0 });
    this.dirty = true;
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

  setOverlayOptions(
    opts: Partial<
      Pick<
        RenderOverlays,
        'showGrid' | 'showAxes' | 'highlightContainers' | 'customHighlights' | 'selectedPos' | 'backgroundColor'
      >
    >
  ): void {
    Object.assign(this.overlays, opts);
    this.dirty = true;
  }

  getOverlayOptions(): RenderOverlays {
    return { ...this.overlays };
  }

  setPreset(preset: CameraPreset, animate = false): void {
    this.setTurntable(false);
    this.setActivePreset(preset);
    if (this.loaded) {
      this.camera.fitBounds(
        this.loaded.schematic.width,
        this.loaded.schematic.height,
        this.loaded.schematic.length,
        preset,
        animate
      );
    } else {
      this.camera.applyPresetAngles(preset);
    }
    this.dirty = true;
  }

  fitView(animate = true): void {
    if (!this.loaded) return;
    const preset = this.activePreset ?? 'iso-ne';
    this.setPreset(preset, animate);
  }

  setCamera(cfg: Partial<CameraConfig>): void {
    if (cfg.position && cfg.target) {
      this.setActivePreset(null);
      this.camera.setExact(cfg.position, cfg.target, cfg.fov, cfg.ortho);
    } else {
      if (cfg.fov !== undefined) this.camera.setFov(cfg.fov);
      if (cfg.ortho !== undefined) this.camera.setOrtho(cfg.ortho);
    }
    this.dirty = true;
  }

  focusPosition(x: number, y: number, z: number, distance = 8, animate = true): void {
    this.setTurntable(false);
    this.setActivePreset(null);
    const target = new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5);
    if (animate) {
      this.camera.animateTo(target, distance, this.camera.yaw, Math.max(0.32, this.camera.pitch), 280);
    } else {
      this.camera.flyMode = false;
      this.camera.target.copy(target);
      this.camera.distance = distance;
      this.camera.syncCameras();
    }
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
      ghostBelow: this.ghostBelow,
      aoStrength: this.studio.aoStrength,
    });
    this.backend.setGeometry(this.geom);
    this.backend.setSigns?.(this.loaded, this.slice, this.hiddenBlocks);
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

  capturePNG(opts: CapturePngOptions = {}): string {
    const cleanOverlays = opts.cleanOverlays ?? true;
    const hideWireframes = opts.hideWireframes ?? Boolean(opts.hideGridAxes);
    const prevBg = this.overlays.backgroundColor;
    const prevSelected = this.overlays.selectedPos;
    const prevHover = this.overlays.hoverPos;
    const prevGrid = this.overlays.showGrid;
    const prevAxes = this.overlays.showAxes;
    const prevHighlightContainers = this.overlays.highlightContainers;
    const prevCustomHighlights = this.overlays.customHighlights;
    const prevAspect = this.camera.aspect;
    const prevCam = this.camera.getConfig();
    const prevPreset = this.activePreset;

    this.camera.cancelTransition();

    if (opts.width && opts.height) {
      this.camera.setAspect(opts.width / opts.height);
    }
    if (opts.preset && this.loaded) {
      this.camera.fitBounds(
        this.loaded.schematic.width,
        this.loaded.schematic.height,
        this.loaded.schematic.length,
        opts.preset,
        false
      );
    }
    if (opts.transparent) {
      this.overlays.backgroundColor = null;
    }
    if (cleanOverlays) {
      this.overlays.selectedPos = null;
      this.overlays.hoverPos = null;
    }
    if (opts.hideGridAxes) {
      this.overlays.showGrid = false;
      this.overlays.showAxes = false;
    }
    if (hideWireframes) {
      this.overlays.highlightContainers = false;
      this.overlays.customHighlights = [];
    }

    const rawUrl = this.backend.captureDataUrl(this.camera.activeCamera, this.overlays, opts.width, opts.height);

    // Restore state
    this.overlays.backgroundColor = prevBg;
    this.overlays.selectedPos = prevSelected;
    this.overlays.hoverPos = prevHover;
    this.overlays.showGrid = prevGrid;
    this.overlays.showAxes = prevAxes;
    this.overlays.highlightContainers = prevHighlightContainers;
    this.overlays.customHighlights = prevCustomHighlights;
    this.camera.setAspect(prevAspect);
    this.activePreset = prevPreset;
    if (opts.preset) {
      this.camera.setExact(prevCam.position, prevCam.target, prevCam.fov, prevCam.ortho);
    }
    this.dirty = true;

    if (!opts.includeCaption) {
      return rawUrl;
    }

    // Composite crisp studio caption bar synchronously onto a fresh canvas when requested
    return rawUrl;
  }

  /**
   * Async PNG export supporting optional high-craft Studio Caption Bar
   * while preserving exact advertised output resolutions (e.g. exact 1920×1080, 2560×1440, 3840×2160, 2048×2048).
   */
  async captureStudioPNG(opts: CapturePngOptions = {}): Promise<string> {
    if (!opts.includeCaption || !this.loaded) {
      return this.capturePNG({ ...opts, includeCaption: false });
    }

    const hasExplicitDims = Boolean(opts.width && opts.height);
    const targetW = opts.width ?? this.backend.canvas.width;
    const targetH = opts.height ?? this.backend.canvas.height;
    const barH = Math.max(46, Math.round(targetH * 0.052));
    const sceneH = hasExplicitDims ? Math.max(120, targetH - barH) : targetH;

    const rawUrl = this.capturePNG({
      ...opts,
      width: hasExplicitDims ? targetW : opts.width,
      height: hasExplicitDims ? sceneH : opts.height,
      includeCaption: false,
    });

    const img = await loadImg(rawUrl);
    const out = document.createElement('canvas');
    out.width = img.width;
    out.height = hasExplicitDims ? targetH : img.height + barH;
    const ctx = out.getContext('2d')!;
    ctx.drawImage(img, 0, 0, img.width, img.height);

    const barTop = img.height;
    const actualBarH = out.height - barTop;
    const theme = BACKDROP_THEMES[this.studio.backdrop] ?? BACKDROP_THEMES.obsidian;
    const light = !opts.transparent && theme.isLight;
    ctx.fillStyle = light ? '#f0f0ec' : '#14161b';
    ctx.fillRect(0, barTop, out.width, actualBarH);
    ctx.fillStyle = light ? '#d5d5ce' : '#2a2e37';
    ctx.fillRect(0, barTop, out.width, 1);

    const s = this.loaded.schematic;
    const padX = Math.max(18, Math.round(out.width * 0.02));
    const fontSize = Math.max(13, Math.round(actualBarH * 0.36));
    const midY = barTop + Math.round(actualBarH * 0.63);

    ctx.fillStyle = light ? '#181a1f' : '#ecebe6';
    ctx.font = `600 ${fontSize}px "IBM Plex Sans", -apple-system, sans-serif`;
    ctx.fillText(s.name, padX, midY);

    const meta = `${s.width}×${s.height}×${s.length}   ·   ${this.loaded.nonAirBlocks.toLocaleString()} blocks   ·   ${this.loaded.inventories.length} containers   ·   MC 1.12.2`;
    ctx.fillStyle = light ? '#565a62' : '#9ca3af';
    ctx.font = `500 ${Math.max(11, Math.round(fontSize * 0.82))}px "IBM Plex Mono", ui-monospace, monospace`;
    const mw = ctx.measureText(meta).width;
    ctx.fillText(meta, out.width - padX - mw, midY);

    return out.toDataURL('image/png');
  }

  /**
   * Renders a crisp high-resolution 2×2 multi-angle showcase contact sheet (default 2560×1920)
   * with clean framing, studio lighting/backdrop, stats header, and zero leaked selection wireframes.
   */
  async captureContactSheet(
    opts: {
      views?: CameraPreset[];
      cellWidth?: number;
      cellHeight?: number;
      title?: string;
      hideGridAxes?: boolean;
      hideWireframes?: boolean;
      transparent?: boolean;
    } = {}
  ): Promise<string> {
    const views = opts.views ?? ['iso-ne', 'iso-sw', 'top', 'front'];
    const cellW = opts.cellWidth ?? 1200;
    const cellH = opts.cellHeight ?? 860;
    const cols = views.length <= 2 ? views.length : 2;
    const rows = Math.ceil(views.length / cols);
    const headerH = 64;

    const out = document.createElement('canvas');
    out.width = cols * cellW;
    out.height = headerH + rows * cellH;
    const ctx = out.getContext('2d')!;

    const theme = BACKDROP_THEMES[this.studio.backdrop] ?? BACKDROP_THEMES.obsidian;
    const light = !opts.transparent && theme.isLight;

    if (!opts.transparent) {
      ctx.fillStyle = light ? '#ebebe6' : '#111317';
      ctx.fillRect(0, 0, out.width, out.height);
    }

    // Studio Header Bar
    ctx.fillStyle = light ? '#f4f4f0' : '#171a20';
    ctx.fillRect(0, 0, out.width, headerH);
    ctx.fillStyle = light ? '#d4d4cc' : '#292e38';
    ctx.fillRect(0, headerH - 1, out.width, 1);

    const schem = this.loaded?.schematic;
    const title =
      opts.title ||
      (schem
        ? `${schem.name}   [${schem.width}×${schem.height}×${schem.length}]`
        : 'Schematic Showcase Sheet');

    ctx.fillStyle = light ? '#181a1f' : '#f1f0ec';
    ctx.font = '600 22px "IBM Plex Sans", -apple-system, sans-serif';
    ctx.fillText(title, 28, 40);

    const statsText = this.loaded
      ? `${this.loaded.nonAirBlocks.toLocaleString()} blocks  ·  ${this.loaded.inventories.length} containers  ·  ${schem?.mcVersion ?? '1.12.2'}  ·  ${BACKDROP_THEMES[this.studio.backdrop].label}`
      : 'MC 1.12.2 · schem112';
    ctx.fillStyle = light ? '#565a62' : '#9aa1ad';
    ctx.font = '500 15px "IBM Plex Mono", ui-monospace, monospace';
    const lw = ctx.measureText(statsText).width;
    ctx.fillText(statsText, Math.max(28, out.width - lw - 28), 39);

    const viewLabels: Record<string, string> = {
      'iso-ne': 'NORTH-EAST ISOMETRIC',
      'iso-sw': 'SOUTH-WEST ISOMETRIC',
      'iso-se': 'SOUTH-EAST ISOMETRIC',
      'iso-nw': 'NORTH-WEST ISOMETRIC',
      top: 'TOP PLAN (+Y)',
      front: 'FRONT ELEVATION (-Z)',
      back: 'BACK ELEVATION (+Z)',
      left: 'WEST ELEVATION (-X)',
      right: 'EAST ELEVATION (+X)',
    };

    for (let i = 0; i < views.length; i++) {
      const preset = views[i];
      const dataUrl = this.capturePNG({
        width: cellW,
        height: cellH,
        preset,
        transparent: opts.transparent,
        cleanOverlays: true,
        hideGridAxes: opts.hideGridAxes ?? false,
        hideWireframes: opts.hideWireframes ?? Boolean(opts.hideGridAxes),
      });
      const img = await loadImg(dataUrl);
      const cx = (i % cols) * cellW;
      const cy = headerH + Math.floor(i / cols) * cellH;
      ctx.drawImage(img, cx, cy, cellW, cellH);

      // Subtle hairline divider between quadrants
      ctx.strokeStyle = light ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx + 1, cy + 1, cellW - 2, cellH - 2);

      // Refined corner angle pill
      const lbl = viewLabels[preset] ?? preset.toUpperCase();
      ctx.font = '600 13px "IBM Plex Mono", ui-monospace, monospace';
      const tw = ctx.measureText(lbl).width;
      ctx.fillStyle = light ? 'rgba(255, 255, 255, 0.85)' : 'rgba(18, 20, 26, 0.78)';
      ctx.fillRect(cx + 18, cy + 18, tw + 22, 30);
      ctx.strokeStyle = light ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 18.5, cy + 18.5, tw + 21, 29);
      ctx.fillStyle = light ? '#1d2026' : '#ecebe6';
      ctx.fillText(lbl, cx + 29, cy + 38);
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
    canvas.style.touchAction = 'none';
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.dragging = null;
        this.dragMoved = true;
        return;
      }

      this.lastPointer = { x: e.clientX, y: e.clientY };
      this.dragMoved = false;
      if (this.navigationMode === 'blender') {
        // Blender static viewport controls: MMB or LMB = Orbit, Shift+MMB / Shift+LMB / RMB = Pan
        if (e.button === 2 || e.shiftKey) {
          this.dragging = 'pan';
        } else if (e.button === 1 || e.button === 0) {
          this.dragging = 'orbit';
        }
      } else {
        if (e.button === 2 || e.button === 1 || e.shiftKey) {
          this.dragging = 'pan';
        } else if (e.button === 0) {
          this.dragging = 'orbit';
        }
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (this.activePointers.has(e.pointerId)) {
        this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this.lastPinchDist > 4 && dist > 4) {
          this.setTurntable(false);
          this.setActivePreset(null);
          this.camera.zoom(this.lastPinchDist / dist);
          this.dirty = true;
        }
        this.lastPinchDist = dist;
        return;
      }

      const dx = e.clientX - this.lastPointer.x;
      const dy = e.clientY - this.lastPointer.y;
      if (this.dragging) {
        if (Math.abs(dx) + Math.abs(dy) > 2) {
          this.dragMoved = true;
          this.setTurntable(false);
          this.setActivePreset(null);
        }
        if (this.dragging === 'orbit') this.camera.orbit(dx, dy);
        else this.camera.pan(dx, dy);
        this.lastPointer = { x: e.clientX, y: e.clientY };
        this.dirty = true;
        return;
      }

      // Hover raycast (mouse/pen only)
      if (e.pointerType !== 'touch') {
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
      }
    });

    const releasePointer = (e: PointerEvent) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size < 2) {
        this.lastPinchDist = 0;
      }
    };

    canvas.addEventListener('pointerup', (e) => {
      releasePointer(e);
      if (this.dragging && !this.dragMoved && e.button === 0) {
        const info = this.pickAtClient(e.clientX, e.clientY);
        this.overlays.selectedPos = info ? [info.x, info.y, info.z] : null;
        this.dirty = true;
        const now = performance.now();
        const key = info ? `${info.x},${info.y},${info.z}` : '';
        if (info && key === this.lastClickKey && now - this.lastClickTime < 380) {
          this.lastClickTime = 0;
          this.callbacks.onDoubleClick?.(info);
        } else {
          this.lastClickKey = key;
          this.lastClickTime = now;
          this.callbacks.onSelect?.(info);
        }
      }
      this.dragging = null;
    });

    canvas.addEventListener('pointercancel', (e) => {
      releasePointer(e);
      this.dragging = null;
    });

    canvas.addEventListener('pointerleave', () => {
      if (this.overlays.hoverPos) {
        this.overlays.hoverPos = null;
        this.callbacks.onHover?.(null);
        this.dirty = true;
      }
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

      if (this.camera.stepTransition(now)) {
        this.dirty = true;
      }

      if (this.turntable && !this.dragging && !this.callbacks.isInputBlocked?.()) {
        this.camera.yaw += dt * 0.42;
        this.camera.syncCameras();
        this.dirty = true;
      }

      if (this.callbacks.isInputBlocked?.()) {
        this.keysDown.clear();
      } else {
        const hk = this.hotkeys;
        let fwd = 0,
          strafe = 0,
          vert = 0;
        if (this.keysDown.has(hk.flyForward)) fwd += 1;
        if (this.keysDown.has(hk.flyBackward)) fwd -= 1;
        if (this.keysDown.has(hk.flyRight)) strafe += 1;
        if (this.keysDown.has(hk.flyLeft)) strafe -= 1;
        if (this.keysDown.has(hk.flyUp)) vert += 1;
        if (this.keysDown.has(hk.flyDown)) vert -= 1;

        if (fwd || strafe || vert) {
          this.setTurntable(false);
          this.setActivePreset(null);
          if (this.navigationMode === 'blender') {
            // Static Blender-style pivot movement: never enters free-fly!
            // Left/Right orbit smoothly around static pivot, Forward/Backward zoom, Up/Down raise/lower pivot height
            if (strafe) {
              this.camera.yaw += strafe * 1.45 * this.flySpeed * dt;
            }
            if (fwd) {
              const zoomFactor = Math.pow(0.45, fwd * this.flySpeed * dt);
              this.camera.distance = Math.max(1.5, Math.min(800, this.camera.distance * zoomFactor));
            }
            if (vert) {
              this.camera.target.y += vert * Math.max(3.5, this.camera.distance * 0.4) * this.flySpeed * dt;
            }
            this.camera.flyMode = false;
            this.camera.syncCameras();
          } else {
            const speed = Math.max(6, this.camera.distance * 0.65) * this.flySpeed * dt;
            this.camera.moveFly(fwd, strafe, vert, speed);
          }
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
