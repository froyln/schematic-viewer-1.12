import {
  applyPaletteReplacements,
  blockKey,
  computeMaterialList,
  defaultSliceBounds,
  formatNiceName,
  getBlockAt,
  getReplacementCatalog112,
  loadSchematicFromBytes,
  shortName,
  voxelIndex,
  type BlockReplacementRule,
  type BlockState,
  type ContainerInventory,
  type LoadedSchematic,
  type MaterialEntry,
  type ReplacementTargetOption,
  type SliceBounds,
} from './core';
import { loadAssets112, loadRedstoneTweaksAssets112, type LoadedAssets112 } from './renderer/assets';
import type { CameraConfig, CameraPreset } from './renderer/camera';
import { renderInventoriesSheetToDataUrl } from './renderer/inventoryCanvas';
import { createMaterialIconElement } from './renderer/itemIconHelper';
import { BACKDROP_THEMES, type BackdropPresetId, type StudioSettings } from './renderer/studioPresets';
import { SchematicViewerEngine, type BackendMode, type CapturePngOptions, type HoverInfo } from './renderer/viewerEngine';
import { InventoryModalController } from './ui/inventoryModal';
import {
  DEFAULT_HOTKEYS,
  formatKeyCode,
  HOTKEY_META,
  loadUserPreferences,
  saveHotkeysCookie,
  saveNavCookie,
  type HotkeyAction,
  type NavigationMode,
  type UserPreferences,
} from './ui/preferences';
import {
  clearLastSchematic,
  loadLastSchematic,
  saveLastSchematic,
  updateSavedReplacements,
} from './ui/schematicStorage';

declare global {
  interface Window {
    __SCHEM_VIEWER__?: SchemViewerGlobalApi;
  }
}

export interface SchemViewerGlobalApi {
  readonly ready: Promise<void>;
  loadBytes(data: Uint8Array | string, fileName?: string): Promise<Record<string, unknown>>;
  setBackend(mode: BackendMode): BackendMode;
  getBackend(): BackendMode;
  setStudio(partial: Partial<StudioSettings>): StudioSettings;
  getStudio(): StudioSettings;
  setRedstoneTweaks(enabled: boolean): Promise<boolean>;
  setPreset(preset: CameraPreset): void;
  setCamera(cfg: Partial<CameraConfig>): void;
  setSlice(partial: Partial<SliceBounds>): void;
  setHiddenBlocks(blocks: string[]): void;
  setOverlays(opts: {
    showGrid?: boolean;
    showAxes?: boolean;
    highlightContainers?: boolean;
    customHighlights?: Array<[number, number, number]>;
    selectedPos?: [number, number, number] | null;
    backgroundColor?: string | null;
  }): void;
  getSummary(): Record<string, unknown> | null;
  getInventories(): ContainerInventory[];
  getMaterials(): ReturnType<typeof computeMaterialList>;
  inspectBlock(x: number, y: number, z: number): Record<string, unknown> | null;
  capturePNG(opts?: CapturePngOptions): string;
  captureContactSheet(opts?: {
    views?: CameraPreset[];
    cellWidth?: number;
    cellHeight?: number;
    title?: string;
    hideGridAxes?: boolean;
    transparent?: boolean;
  }): Promise<string>;
  captureInventoriesPNG(maxContainers?: number): string;
}

const isTouchDevice = () =>
  window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 680;
const defaultHint = () => {
  if (!currentLoaded) {
    return window.innerWidth <= 520
      ? 'Open or drop a schematic file'
      : 'Drop a .schematic, .litematic, or .schem file anywhere to begin';
  }
  return window.innerWidth <= 520
    ? 'Drag · Pinch zoom · Tap chests'
    : isTouchDevice()
      ? 'Drag to orbit · Pinch to zoom · Tap container'
      : 'Drag to orbit · Right-drag to pan · Scroll to zoom · Drop .schematic or .litematic anywhere';
};

const INV_PAGE_SIZE = 80;

const params = new URLSearchParams(window.location.search);
const isHeadless = params.get('headless') === '1';
if (isHeadless) {
  document.getElementById('app')?.classList.add('headless');
}

const modal = new InventoryModalController();
let engine: SchematicViewerEngine | null = null;
let assetsRef: LoadedAssets112 | null = null;
let vanillaAssetsRef: LoadedAssets112 | null = null;
let currentLoaded: LoadedSchematic | null = null;
let originalPalette: BlockState[] = [];
let activeReplacements: BlockReplacementRule[] = [];
let userPrefs: UserPreferences = loadUserPreferences();
let listeningHotkeyAction: HotkeyAction | null = null;
let selectedReplaceSource: MaterialEntry | null = null;
let selectedReplaceTarget: ReplacementTargetOption | null = null;
let activeTabName: 'inventories' | 'layers' | 'materials' | 'inspector' = 'inventories';
let layerMode: 'range' | 'below' | 'single' = 'range';
let invFilledOnly = false;
let invVisibleLimit = INV_PAGE_SIZE;
let highlightedMaterialKey: string | null = null;
let highlightedMaterialLabel = '';
let highlightedMaterialCount = 0;
let isHoveringBlock = false;
let hasSteppedY = false;
let lastStats: { quads: number; visibleBlocks: number; buildMs: number; backend: BackendMode } | null = null;
let gatheredMaterials = new Set<string>();
let exportMode: 'single' | 'sheet' | 'inventories' = 'single';
let toastTimer = 0;

// DOM refs
const stageWrapEl = document.getElementById('stage-wrap')!;
const viewportEl = document.getElementById('viewport')!;
const emptyStateEl = document.getElementById('empty-state')!;
const compassWidgetEl = document.getElementById('compass-widget')!;
const viewportDockEl = document.getElementById('viewport-dock')!;
const sidebarEl = document.getElementById('sidebar')!;
const sidebarBackdropEl = document.getElementById('sidebar-backdrop')!;
const toggleSidebarBtn = document.getElementById('btn-toggle-sidebar')!;
const btnReplace = document.getElementById('btn-replace') as HTMLButtonElement;
const replaceCountBadgeEl = document.getElementById('replace-count-badge')!;
const btnControls = document.getElementById('btn-controls')!;
const btnExportStudio = document.getElementById('btn-export-studio') as HTMLButtonElement;
const btnNavMode = document.getElementById('btn-nav-mode')!;
const docMetaEl = document.getElementById('doc-meta')!;
const docMetaRuleEl = document.getElementById('doc-meta-rule')!;
const schemTitleEl = document.getElementById('schem-title')!;
const schemDimsEl = document.getElementById('schem-dims')!;
const renderStatsEl = document.getElementById('render-stats')!;
const fallbackBannerEl = document.getElementById('fallback-banner')!;
const fallbackTextEl = document.getElementById('fallback-text')!;
const toastBarEl = document.getElementById('toast-bar')!;
const hoverReadoutEl = document.getElementById('hover-readout')!;
const dropOverlayEl = document.getElementById('drop-overlay')!;
const compassRingEl = document.getElementById('compass-ring')!;
const compassLabelEl = document.getElementById('compass-label')!;
const compassLetters = Array.from(document.querySelectorAll<HTMLElement>('.compass-letter'));
const slicePillEl = document.getElementById('slice-pill')!;
const slicePillTextEl = document.getElementById('slice-pill-text')!;
const slicePillGhostBtn = document.getElementById('slice-pill-ghost')!;
const matPillEl = document.getElementById('mat-pill')!;
const matPillTextEl = document.getElementById('mat-pill-text')!;
const matHighlightBarEl = document.getElementById('mat-highlight-bar')!;
const matHighlightLabelEl = document.getElementById('mat-highlight-label')!;
const blockSelDotEl = document.getElementById('block-sel-dot')!;
const invCountBadgeEl = document.getElementById('inv-count-badge')!;
const invSummaryEl = document.getElementById('inv-summary')!;
const invListEl = document.getElementById('inv-list')!;
const invSearchEl = document.getElementById('inv-search') as HTMLInputElement;
const btnInvNonEmpty = document.getElementById('btn-inv-nonempty')!;
const matListEl = document.getElementById('mat-list')!;
const matSearchEl = document.getElementById('mat-search') as HTMLInputElement;
const matSummaryEl = document.getElementById('mat-summary')!;
const matProgressWrapEl = document.getElementById('mat-progress-wrap')!;
const matProgressLabelEl = document.getElementById('mat-progress-label')!;
const matProgressFillEl = document.getElementById('mat-progress-fill')!;
const inspectorContentEl = document.getElementById('inspector-content')!;
const shortcutsPopoverEl = document.getElementById('shortcuts-popover')!;
const shortcutsGridEl = document.getElementById('shortcuts-grid')!;
const btnShortcuts = document.getElementById('btn-shortcuts')!;
const studioPopoverEl = document.getElementById('studio-popover')!;
const btnStudio = document.getElementById('btn-studio')!;

// Controls & Hotkeys Modal DOM refs
const controlsModalBackdropEl = document.getElementById('controls-modal-backdrop')!;
const btnNavModeMc = document.getElementById('nav-mode-minecraft')!;
const btnNavModeBlender = document.getElementById('nav-mode-blender')!;
const navModeDescEl = document.getElementById('nav-mode-desc')!;
const sliderFlySpeed = document.getElementById('slider-fly-speed') as HTMLInputElement;
const valFlySpeedEl = document.getElementById('val-fly-speed')!;
const hotkeysEditorListEl = document.getElementById('hotkeys-editor-list')!;

// Block Replacer Modal DOM refs
const replaceModalBackdropEl = document.getElementById('replace-modal-backdrop')!;
const replaceSourceSearchEl = document.getElementById('replace-source-search') as HTMLInputElement;
const replaceTargetSearchEl = document.getElementById('replace-target-search') as HTMLInputElement;
const replaceSourceListEl = document.getElementById('replace-source-list')!;
const replaceTargetListEl = document.getElementById('replace-target-list')!;
const replacePreviewLabelEl = document.getElementById('replace-preview-label')!;
const btnApplyReplace = document.getElementById('btn-apply-replace') as HTMLButtonElement;
const activeReplacementsWrapEl = document.getElementById('active-replacements-wrap')!;
const activeReplacementsListEl = document.getElementById('active-replacements-list')!;

// Export Studio Modal DOM refs
const exportModalBackdropEl = document.getElementById('export-modal-backdrop')!;
const exportResSelectEl = document.getElementById('export-resolution') as HTMLSelectElement;
const exportResFieldEl = document.getElementById('export-res-field')!;
const export3dOptionsEl = document.getElementById('export-3d-options')!;
const exportInvOptionsEl = document.getElementById('export-inv-options')!;
const rowExportCaptionEl = document.getElementById('row-export-caption')!;
const chkExportClean = document.getElementById('chk-export-clean') as HTMLInputElement;
const chkExportTransparent = document.getElementById('chk-export-transparent') as HTMLInputElement;
const chkExportCaption = document.getElementById('chk-export-caption') as HTMLInputElement;
const chkExportEmptyInv = document.getElementById('chk-export-empty-inv') as HTMLInputElement;

const btnModeWebgl = document.getElementById('btn-mode-webgl')!;
const btnMode2d = document.getElementById('btn-mode-2d')!;
const btnModeWebglSm = document.getElementById('btn-mode-webgl-sm')!;
const btnMode2dSm = document.getElementById('btn-mode-2d-sm')!;
const btnSpin = document.getElementById('btn-spin')!;
const btnOrtho = document.getElementById('btn-ortho')!;
const btnGrid = document.getElementById('btn-grid')!;
const btnAxes = document.getElementById('btn-axes')!;
const btnContainers = document.getElementById('btn-containers')!;
const btnRedstoneTweaks = document.getElementById('btn-redstone-tweaks')!;

// Studio sliders & toggles
const chkShadows = document.getElementById('chk-shadows') as HTMLInputElement;
const chkEmissive = document.getElementById('chk-emissive') as HTMLInputElement;
const chkRedstoneTweaks = document.getElementById('chk-redstone-tweaks') as HTMLInputElement;
const sliderSunAz = document.getElementById('slider-sun-az') as HTMLInputElement;
const sliderSunEl = document.getElementById('slider-sun-el') as HTMLInputElement;
const sliderAo = document.getElementById('slider-ao') as HTMLInputElement;

// Layer sliders
const sliderMinY = document.getElementById('slider-min-y') as HTMLInputElement;
const sliderMaxY = document.getElementById('slider-max-y') as HTMLInputElement;
const sliderSingleY = document.getElementById('slider-single-y') as HTMLInputElement;
const chkGhostBelow = document.getElementById('chk-ghost-below') as HTMLInputElement;
const ghostLayerRow = document.getElementById('ghost-layer-row')!;
const sliderMinX = document.getElementById('slider-min-x') as HTMLInputElement;
const sliderMaxX = document.getElementById('slider-max-x') as HTMLInputElement;
const sliderMinZ = document.getElementById('slider-min-z') as HTMLInputElement;
const sliderMaxZ = document.getElementById('slider-max-z') as HTMLInputElement;
const fillXRange = document.getElementById('fill-x-range')!;
const fillZRange = document.getElementById('fill-z-range')!;
const hideBlocksInput = document.getElementById('hide-blocks-input') as HTMLInputElement;

function showToast(msg: string): void {
  toastBarEl.textContent = msg;
  toastBarEl.classList.remove('hidden');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastBarEl.classList.add('hidden');
  }, 2400);
}

function showNotice(msg: string): void {
  fallbackTextEl.textContent = msg;
  fallbackBannerEl.classList.remove('hidden');
}

function renderFooterStats(): void {
  if (!currentLoaded || !lastStats) return;
  const { quads, visibleBlocks, buildMs, backend } = lastStats;
  const total = currentLoaded.nonAirBlocks;
  const blockStr =
    visibleBlocks < total
      ? `${visibleBlocks.toLocaleString()} / ${total.toLocaleString()} blocks`
      : `${total.toLocaleString()} blocks`;
  const backendLabel = backend === 'webgl' ? 'WebGL' : '2D';
  if (window.innerWidth <= 520) {
    renderStatsEl.textContent = `${blockStr} · ${backendLabel}`;
  } else {
    renderStatsEl.textContent = `${blockStr} · ${quads.toLocaleString()} quads · ${buildMs} ms · ${backendLabel}`;
  }
}

function setSidebarOpen(open: boolean): void {
  sidebarEl.classList.toggle('hidden', !open);
  toggleSidebarBtn.setAttribute('aria-pressed', String(open));
  const isOverlay = window.innerWidth <= 820;
  sidebarBackdropEl.classList.toggle('hidden', !(open && isOverlay));
  // Keep mobile overlays mutually exclusive so Studio popover never collides with Inspector drawer
  if (open && isOverlay) {
    studioPopoverEl.classList.add('hidden');
    btnStudio.classList.remove('active');
    btnStudio.setAttribute('aria-expanded', 'false');
    shortcutsPopoverEl.classList.add('hidden');
    btnShortcuts.classList.remove('active');
    btnShortcuts.setAttribute('aria-expanded', 'false');
  }
}

function updateBackendUI(mode: BackendMode, fallbackReason?: string): void {
  for (const el of [btnModeWebgl, btnModeWebglSm]) el.classList.toggle('active', mode === 'webgl');
  for (const el of [btnMode2d, btnMode2dSm]) el.classList.toggle('active', mode === 'software2d');

  if (fallbackReason) {
    showNotice(fallbackReason);
  } else {
    fallbackBannerEl.classList.add('hidden');
  }
}

function formatDisplayState(state: { name: string; properties: Record<string, string> }): string {
  const keys = Object.keys(state.properties).filter((k) => !k.startsWith('__'));
  if (keys.length === 0) return state.name;
  keys.sort();
  return `${state.name}[${keys.map((k) => `${k}=${state.properties[k]}`).join(',')}]`;
}

function updateCompass(yawRad: number): void {
  const deg = (yawRad * 180) / Math.PI;
  compassRingEl.style.transform = `rotate(${deg.toFixed(1)}deg)`;
  // Counter-rotate each cardinal letter so N/E/S/W stay crisp & upright at all angles!
  const inv = `rotate(${(-deg).toFixed(1)}deg)`;
  for (const el of compassLetters) {
    el.style.transform = inv;
  }
  const norm = ((deg % 360) + 360) % 360;
  const dirs = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
  compassLabelEl.textContent = dirs[Math.round(norm / 45) % 8];
}

function updateActivePresetUI(preset: CameraPreset | null): void {
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === preset);
  });
}

function syncStudioUI(settings: StudioSettings): void {
  document.querySelectorAll<HTMLButtonElement>('[data-backdrop]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.backdrop === settings.backdrop);
  });
  stageWrapEl.classList.toggle('alpha-preview', settings.backdrop === 'transparent');
  chkShadows.checked = settings.shadows;
  chkEmissive.checked = settings.emissiveGlow;
  sliderSunAz.value = String(Math.round(settings.sunAzimuth));
  sliderSunEl.value = String(Math.round(settings.sunElevation));
  sliderAo.value = String(Math.round(settings.aoStrength * 100));
  document.getElementById('val-sun-az')!.textContent = `${Math.round(settings.sunAzimuth)}°`;
  document.getElementById('val-sun-el')!.textContent = `${Math.round(settings.sunElevation)}°`;
  document.getElementById('val-ao')!.textContent = `${Math.round(settings.aoStrength * 100)}%`;
}

function activateTab(tabName: 'inventories' | 'layers' | 'materials' | 'inspector'): void {
  activeTabName = tabName;
  document.querySelectorAll('.tab-btn').forEach((t) => t.classList.toggle('active', (t as HTMLElement).dataset.tab === tabName));
  document.querySelectorAll('.tab-pane').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
}

function makeSummary(loaded: LoadedSchematic): Record<string, unknown> {
  const s = loaded.schematic;
  return {
    name: s.name,
    format: s.format,
    mcVersion: s.mcVersion,
    dataVersion: s.dataVersion,
    author: s.author,
    dimensions: { width: s.width, height: s.height, length: s.length },
    nonAirBlocks: loaded.nonAirBlocks,
    paletteSize: s.palette.length,
    regions: s.regions,
    containerCount: loaded.inventories.length,
    entityCount: s.entities.length,
    signCount: loaded.signs.length,
    parseMs: loaded.parseMs,
    backend: engine?.backendMode ?? 'unknown',
  };
}

function updateDualRangeFill(minEl: HTMLInputElement, maxEl: HTMLInputElement, fillEl: HTMLElement): void {
  const maxBound = Math.max(1, Number(minEl.max) || 1);
  const lo = Math.min(Number(minEl.value), Number(maxEl.value));
  const hi = Math.max(Number(minEl.value), Number(maxEl.value));
  const leftPct = (lo / maxBound) * 100;
  const rightPct = 100 - (hi / maxBound) * 100;
  fillEl.style.left = `${leftPct}%`;
  fillEl.style.right = `${rightPct}%`;
}

function updateSlicePill(): void {
  if (!currentLoaded || !engine) {
    slicePillEl.classList.add('hidden');
    return;
  }
  const s = currentLoaded.schematic;
  const sl = engine.getSlice();
  const isSliced =
    sl.minY > 0 ||
    sl.maxY < s.height - 1 ||
    sl.minX > 0 ||
    sl.maxX < s.width - 1 ||
    sl.minZ > 0 ||
    sl.maxZ < s.length - 1;

  if (!isSliced) {
    slicePillEl.classList.add('hidden');
    return;
  }

  slicePillEl.classList.remove('hidden');
  if (layerMode === 'single') {
    slicePillTextEl.textContent = `Layer Y = ${sl.minY} / ${s.height - 1}`;
  } else if (layerMode === 'below') {
    slicePillTextEl.textContent = `Layers Y = 0–${sl.maxY} / ${s.height - 1}`;
  } else {
    slicePillTextEl.textContent = `Slice Y ${sl.minY}–${sl.maxY}`;
  }
  const canGhost = layerMode === 'single' && sl.minY > 0;
  slicePillGhostBtn.classList.toggle('hidden', !canGhost);
  slicePillGhostBtn.classList.toggle('active', engine.getGhostBelow());
}

function getNonEmptyYBounds(loaded: LoadedSchematic): { minY: number; maxY: number } {
  const s = loaded.schematic;
  let minY = s.height - 1;
  let maxY = 0;
  let found = false;
  for (let y = 0; y < s.height; y++) {
    let rowHasBlock = false;
    outer: for (let z = 0; z < s.length; z++) {
      for (let x = 0; x < s.width; x++) {
        if (s.blocks[voxelIndex(x, y, z, s.width, s.length)] !== 0) {
          rowHasBlock = true;
          break outer;
        }
      }
    }
    if (rowHasBlock) {
      if (!found) {
        minY = y;
        found = true;
      }
      maxY = y;
    }
  }
  return found ? { minY, maxY } : { minY: 0, maxY: Math.max(0, s.height - 1) };
}

function updateMaterialHighlightPills(): void {
  const active = Boolean(highlightedMaterialKey && highlightedMaterialCount > 0);
  matHighlightBarEl.classList.toggle('hidden', !active);
  matPillEl.classList.toggle('hidden', !active);
  if (active) {
    const label = `${highlightedMaterialLabel} (${highlightedMaterialCount})`;
    matHighlightLabelEl.textContent = label;
    matPillTextEl.textContent = `Highlight: ${label}`;
  }
}

function syncSlidersToSlice(slice: SliceBounds): void {
  sliderMinY.value = String(slice.minY);
  sliderMaxY.value = String(slice.maxY);
  if (layerMode !== 'range') {
    sliderSingleY.value = String(layerMode === 'single' ? slice.minY : slice.maxY);
  }
  sliderMinX.value = String(slice.minX);
  sliderMaxX.value = String(slice.maxX);
  sliderMinZ.value = String(slice.minZ);
  sliderMaxZ.value = String(slice.maxZ);
  updateDualRangeFill(sliderMinX, sliderMaxX, fillXRange);
  updateDualRangeFill(sliderMinZ, sliderMaxZ, fillZRange);
  updateSliceLabels();
}

function setLoadedChromeVisible(hasSchematic: boolean): void {
  emptyStateEl.classList.toggle('hidden', hasSchematic);
  compassWidgetEl.classList.toggle('hidden', !hasSchematic);
  viewportDockEl.classList.toggle('hidden', !hasSchematic);
  docMetaEl.classList.toggle('hidden', !hasSchematic);
  docMetaRuleEl.classList.toggle('hidden', !hasSchematic);
  btnExportStudio.disabled = !hasSchematic;
  btnReplace.disabled = !hasSchematic;
  updateReplaceBadge();
  if (!hasSchematic) {
    slicePillEl.classList.add('hidden');
    matPillEl.classList.add('hidden');
    matHighlightBarEl.classList.add('hidden');
    matProgressWrapEl.classList.add('hidden');
    invCountBadgeEl.textContent = '0';
    renderStatsEl.textContent = '';
    invSummaryEl.textContent = 'No schematic loaded';
    invListEl.innerHTML = '<div class="empty-note">Open a schematic file to inspect its containers and inventories.</div>';
    matSummaryEl.textContent = 'No schematic loaded';
    matListEl.innerHTML = '<div class="empty-note">Open a schematic file to view its material breakdown.</div>';
    inspectorContentEl.innerHTML = '<div class="empty-note">Open a schematic file to inspect blocks, states, signs, and entities.</div>';
    hoverReadoutEl.textContent = defaultHint();
  }
}

function updateReplaceBadge(): void {
  const n = activeReplacements.length;
  replaceCountBadgeEl.textContent = String(n);
  replaceCountBadgeEl.classList.toggle('hidden', n === 0);
  btnReplace.classList.toggle('active', n > 0);
}

function recountNonAirBlocks(loaded: LoadedSchematic): number {
  const { blocks, palette } = loaded.schematic;
  let count = 0;
  for (let i = 0; i < blocks.length; i++) {
    const pIdx = blocks[i];
    if (pIdx !== 0 && shortName(palette[pIdx].name) !== 'air') count++;
  }
  return count;
}

function applyActiveReplacements(persist = true): void {
  if (!currentLoaded || !engine) return;
  currentLoaded.schematic.palette = applyPaletteReplacements(originalPalette, activeReplacements);
  currentLoaded.nonAirBlocks = recountNonAirBlocks(currentLoaded);
  currentLoaded.materials = computeMaterialList(currentLoaded.schematic);
  updateReplaceBadge();
  engine.rebuildGeometry();
  refreshMaterialHighlightAndList();
  renderActiveReplacementsList();
  if (persist) {
    void updateSavedReplacements(activeReplacements);
  }
}

function applyLoadedSchematic(
  loaded: LoadedSchematic,
  preset: CameraPreset = 'iso-ne',
  initialReplacements: BlockReplacementRule[] = []
): void {
  currentLoaded = loaded;
  originalPalette = loaded.schematic.palette.map((st) => ({ ...st, properties: { ...st.properties } }));
  activeReplacements = [...initialReplacements];
  if (activeReplacements.length > 0) {
    loaded.schematic.palette = applyPaletteReplacements(originalPalette, activeReplacements);
    loaded.nonAirBlocks = recountNonAirBlocks(loaded);
    loaded.materials = computeMaterialList(loaded.schematic);
  }
  highlightedMaterialKey = null;
  highlightedMaterialLabel = '';
  highlightedMaterialCount = 0;
  hasSteppedY = false;
  gatheredMaterials.clear();
  invVisibleLimit = INV_PAGE_SIZE;
  invSearchEl.value = '';
  matSearchEl.value = '';
  invFilledOnly = false;
  btnInvNonEmpty.classList.remove('active');
  btnInvNonEmpty.setAttribute('aria-pressed', 'false');
  setLoadedChromeVisible(true);
  engine?.setLoadedSchematic(loaded, preset);

  const s = loaded.schematic;
  schemTitleEl.textContent = s.name;
  schemDimsEl.textContent = `${s.width}×${s.height}×${s.length}`;
  isHoveringBlock = false;
  hoverReadoutEl.textContent = defaultHint();
  blockSelDotEl.classList.add('hidden');

  const maxX = Math.max(0, s.width - 1);
  const maxY = Math.max(0, s.height - 1);
  const maxZ = Math.max(0, s.length - 1);

  for (const el of [sliderMinY, sliderMaxY, sliderSingleY]) {
    el.min = '0';
    el.max = String(maxY);
  }
  const nonEmpty = getNonEmptyYBounds(loaded);
  sliderSingleY.value = String(nonEmpty.minY);
  sliderMinX.max = String(maxX);
  sliderMaxX.max = String(maxX);
  sliderMinZ.max = String(maxZ);
  sliderMaxZ.max = String(maxZ);

  hideBlocksInput.value = '';
  document.querySelectorAll('.chip-btn').forEach((b) => b.classList.remove('active'));
  chkGhostBelow.checked = true;
  setLayerMode('range', false);
  syncSlidersToSlice(defaultSliceBounds(s));
  updateMaterialHighlightPills();

  const regSection = document.getElementById('regions-section')!;
  const regList = document.getElementById('regions-list')!;
  if (s.regions.length > 1) {
    regSection.classList.remove('hidden');
    regList.innerHTML = '';
    s.regions.forEach((r, idx) => {
      const row = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = r.enabled;
      cb.addEventListener('change', () => {
        engine?.setRegionEnabled(idx, cb.checked);
        refreshMaterialHighlightAndList();
      });
      row.appendChild(cb);
      row.appendChild(document.createTextNode(`${r.name} (${r.size.join('×')})`));
      regList.appendChild(row);
    });
  } else {
    regSection.classList.add('hidden');
  }

  renderInventoriesList();
  renderMaterialsList();
  renderInspector(null);
  updateSlicePill();
}

function setLayerMode(mode: 'range' | 'below' | 'single', applySlice = true): void {
  const prevMode = layerMode;
  layerMode = mode;
  document.getElementById('layer-mode-range')!.classList.toggle('active', mode === 'range');
  document.getElementById('layer-mode-below')!.classList.toggle('active', mode === 'below');
  document.getElementById('layer-mode-single')!.classList.toggle('active', mode === 'single');
  document.getElementById('range-layer-controls')!.classList.toggle('hidden', mode !== 'range');
  document.getElementById('single-layer-controls')!.classList.toggle('hidden', mode === 'range');
  ghostLayerRow.classList.toggle('hidden', mode !== 'single');

  if (!applySlice || !engine || !currentLoaded) return;

  const nonEmpty = getNonEmptyYBounds(currentLoaded);
  let y = Number(sliderSingleY.value);
  if (mode === 'single') {
    // Never open Single layer mode on an empty top sky slice; default to the lowest non-empty layer (bottom-up building)
    if (!hasSteppedY || prevMode === 'range' || y < nonEmpty.minY || y > nonEmpty.maxY) {
      y = Math.min(nonEmpty.maxY, nonEmpty.minY + (nonEmpty.maxY > nonEmpty.minY ? 1 : 0));
      sliderSingleY.value = String(y);
    }
  } else if (mode === 'below') {
    if (!hasSteppedY || prevMode === 'range' || y < nonEmpty.minY || y > nonEmpty.maxY) {
      y = Math.max(nonEmpty.minY, Math.ceil((nonEmpty.minY + nonEmpty.maxY) * 0.5));
      sliderSingleY.value = String(y);
    }
  }

  engine.setGhostBelow(mode === 'single' && chkGhostBelow.checked);
  if (mode === 'range') {
    engine.setSlice({ minY: Number(sliderMinY.value), maxY: Number(sliderMaxY.value) });
  } else if (mode === 'below') {
    engine.setSlice({ minY: 0, maxY: y });
  } else {
    engine.setSlice({ minY: y, maxY: y });
  }
  updateSliceLabels();
  refreshMaterialHighlightAndList();
}

function refreshMaterialHighlightAndList(): void {
  if (highlightedMaterialKey) {
    highlightMaterialIn3D(highlightedMaterialKey);
  } else {
    renderMaterialsList();
  }
}

function updateSliceLabels(): void {
  if (!engine) return;
  const sl = engine.getSlice();
  document.getElementById('val-min-y')!.textContent = String(sl.minY);
  document.getElementById('val-max-y')!.textContent = String(sl.maxY);
  document.getElementById('layer-single-label')!.textContent =
    layerMode === 'below' ? `Y = 0–${sl.maxY}` : `Y = ${sl.minY}`;
  document.getElementById('val-x-range')!.textContent = `${sl.minX}–${sl.maxX}`;
  document.getElementById('val-z-range')!.textContent = `${sl.minZ}–${sl.maxZ}`;
  updateSlicePill();
}

function makeItemSprite(itemId: string, damage = 0): HTMLElement {
  return createMaterialIconElement(itemId, damage, assetsRef, 'sprite-16');
}

function renderInventoriesList(): void {
  if (!currentLoaded) return;
  const q = invSearchEl.value.trim().toLowerCase();
  const allInvs = currentLoaded.inventories;
  const filledCount = allInvs.filter((i) => i.totalItems > 0).length;
  invCountBadgeEl.textContent = String(allInvs.length);

  let filtered = allInvs;
  if (invFilledOnly) {
    filtered = filtered.filter((i) => i.totalItems > 0);
  }
  if (q) {
    filtered = filtered.filter(
      (inv) =>
        inv.title.toLowerCase().includes(q) ||
        inv.blockId.toLowerCase().includes(q) ||
        inv.items.some(
          (it) =>
            it.id.toLowerCase().includes(q) ||
            (it.customName && it.customName.toLowerCase().includes(q))
        )
    );
  }

  const sorted = [...filtered].sort(
    (a, b) => Number(b.totalItems > 0) - Number(a.totalItems > 0) || b.totalItems - a.totalItems
  );

  invSummaryEl.textContent = `${filledCount} filled of ${allInvs.length} containers${
    sorted.length !== allInvs.length ? ` (showing ${sorted.length})` : ''
  }`;

  invListEl.innerHTML = '';
  if (sorted.length === 0) {
    invListEl.innerHTML = '<div class="empty-note">No containers match this filter.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  const sliceEnd = Math.min(sorted.length, invVisibleLimit);

  for (let idx = 0; idx < sliceEnd; idx++) {
    const inv = sorted[idx];
    const row = document.createElement('div');
    row.className = 'inv-row';
    row.tabIndex = 0;
    row.addEventListener('click', () => modal.open(inv));
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        modal.open(inv);
      }
    });

    const top = document.createElement('div');
    top.className = 'inv-row-main';

    const name = document.createElement('span');
    name.className = 'inv-row-name';
    name.textContent = inv.title;

    const right = document.createElement('div');
    right.className = 'inv-row-right';

    const ss = document.createElement('span');
    ss.className = `ss-tag ${inv.comparatorSignal > 0 ? 'lit' : ''}`;
    ss.textContent = `SS ${inv.comparatorSignal}`;
    ss.title = `Comparator signal strength: ${inv.comparatorSignal}`;

    const locateBtn = document.createElement('button');
    locateBtn.type = 'button';
    locateBtn.className = 'locate-btn';
    locateBtn.textContent = 'Focus';
    locateBtn.title = `Move camera to (${inv.position.join(', ')})`;
    locateBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      engine?.focusPosition(inv.position[0], inv.position[1], inv.position[2], 7, true);
      if (window.innerWidth <= 820) setSidebarOpen(false);
    });

    right.append(ss, locateBtn);
    top.append(name, right);

    const meta = document.createElement('div');
    meta.className = 'inv-row-meta';
    const posSpan = document.createElement('span');
    posSpan.textContent = inv.position.join(', ');
    const countSpan = document.createElement('span');
    countSpan.textContent =
      inv.totalItems > 0
        ? `${inv.totalItems} items (${inv.occupiedSlots}/${inv.slotCount})`
        : `Empty (0/${inv.slotCount})`;
    meta.append(posSpan, countSpan);

    row.append(top, meta);

    if (inv.items.length > 0) {
      const strip = document.createElement('div');
      strip.className = 'inv-strip';
      for (const item of inv.items.slice(0, 5)) {
        const chip = document.createElement('span');
        chip.className = 'item-chip';
        chip.title = `${item.customName || formatNiceName(item.id)} ×${item.count}`;
        chip.appendChild(makeItemSprite(item.id, item.damage));
        chip.appendChild(document.createTextNode(String(item.count)));
        strip.appendChild(chip);
      }
      if (inv.items.length > 5) {
        const more = document.createElement('span');
        more.className = 'inv-row-meta';
        more.textContent = `+${inv.items.length - 5}`;
        strip.appendChild(more);
      }
      row.appendChild(strip);
    }

    frag.appendChild(row);
  }

  if (sliceEnd < sorted.length) {
    const moreWrap = document.createElement('div');
    moreWrap.className = 'load-more-row';
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'ctrl-btn';
    moreBtn.textContent = `Show more (${sorted.length - sliceEnd} remaining)`;
    moreBtn.addEventListener('click', () => {
      invVisibleLimit += INV_PAGE_SIZE;
      renderInventoriesList();
    });
    moreWrap.appendChild(moreBtn);
    frag.appendChild(moreWrap);
  }

  invListEl.appendChild(frag);
}

function highlightMaterialIn3D(matKey: string | null, labelOverride?: string): void {
  highlightedMaterialKey = matKey;
  if (!currentLoaded || !engine || !matKey) {
    highlightedMaterialLabel = '';
    highlightedMaterialCount = 0;
    engine?.setOverlayOptions({ customHighlights: [] });
    updateMaterialHighlightPills();
    renderMaterialsList();
    return;
  }

  const s = currentLoaded.schematic;
  const sl = engine.getSlice();
  const hiddenSet = new Set(
    hideBlocksInput.value
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean)
  );
  const [targetBlock, targetSub] =
    matKey.split(':').length === 3
      ? [`${matKey.split(':')[0]}:${matKey.split(':')[1]}`, matKey.split(':')[2]]
      : [matKey, undefined];
  const targetShort = shortName(targetBlock);

  const positions: Array<[number, number, number]> = [];
  const MAX_HIGHLIGHTS = 400;

  outer: for (let y = sl.minY; y <= sl.maxY; y++) {
    for (let z = sl.minZ; z <= sl.maxZ; z++) {
      for (let x = sl.minX; x <= sl.maxX; x++) {
        const idx = voxelIndex(x, y, z, s.width, s.length);
        const pIdx = s.blocks[idx];
        if (pIdx === 0) continue;
        if (s.regionIndex && !s.regions[s.regionIndex[idx]]?.enabled) continue;
        const st = s.palette[pIdx];
        const sn = shortName(st.name);
        if (hiddenSet.size > 0 && (hiddenSet.has(st.name) || hiddenSet.has(sn))) continue;

        let matched = sn === targetShort;
        if (!matched) {
          if (targetShort === 'repeater') matched = sn === 'unpowered_repeater' || sn === 'powered_repeater';
          else if (targetShort === 'comparator') matched = sn === 'unpowered_comparator' || sn === 'powered_comparator';
          else if (targetShort === 'redstone') matched = sn === 'redstone_wire';
          else if (targetShort === 'redstone_torch') matched = sn === 'redstone_torch' || sn === 'unlit_redstone_torch';
          else if (targetShort === 'redstone_lamp') matched = sn === 'redstone_lamp' || sn === 'lit_redstone_lamp';
          else if (targetShort === 'furnace') matched = sn === 'furnace' || sn === 'lit_furnace';
          else if (targetShort === 'sign') matched = sn === 'standing_sign' || sn === 'wall_sign';
          else if (targetShort === 'water') matched = sn === 'water' || sn === 'flowing_water';
          else if (targetShort === 'lava') matched = sn === 'lava' || sn === 'flowing_lava';
          else if (targetShort === 'stone_slab') matched = sn === 'stone_slab' || sn === 'double_stone_slab';
          else if (targetShort === 'wooden_slab') matched = sn === 'wooden_slab' || sn === 'double_wooden_slab';
        }
        if (matched && targetSub) {
          const val = st.properties.color ?? st.properties.variant ?? st.properties.type;
          if (val !== targetSub) matched = false;
        }
        if (matched) {
          positions.push([x, y, z]);
          if (positions.length >= MAX_HIGHLIGHTS) break outer;
        }
      }
    }
  }

  if (positions.length === 0) {
    highlightedMaterialKey = null;
    highlightedMaterialLabel = '';
    highlightedMaterialCount = 0;
  } else {
    highlightedMaterialCount = positions.length;
    if (labelOverride) {
      highlightedMaterialLabel = labelOverride;
    } else if (!highlightedMaterialLabel) {
      highlightedMaterialLabel = formatNiceName(targetBlock);
    }
  }
  engine.setOverlayOptions({ customHighlights: positions });
  updateMaterialHighlightPills();
  renderMaterialsList();
}

function updateMaterialProgress(totalTypes: number): void {
  const doneCount = gatheredMaterials.size;
  if (doneCount === 0) {
    matProgressWrapEl.classList.add('hidden');
    return;
  }
  matProgressWrapEl.classList.remove('hidden');
  const pct = totalTypes > 0 ? Math.min(100, Math.round((doneCount / totalTypes) * 100)) : 0;
  matProgressLabelEl.textContent = `${doneCount} / ${totalTypes} types gathered (${pct}%)`;
  matProgressFillEl.style.width = `${pct}%`;
}

function renderMaterialsList(): void {
  if (!currentLoaded || !engine) return;
  const q = matSearchEl.value.trim().toLowerCase();
  const mats = computeMaterialList(currentLoaded.schematic, engine.getSlice());
  const filtered = q
    ? mats.filter((m) => m.variantLabel.toLowerCase().includes(q) || m.blockId.toLowerCase().includes(q))
    : mats;

  updateMaterialProgress(mats.length);

  const totalItems = filtered.reduce((acc, m) => acc + m.count, 0);
  matSummaryEl.innerHTML = '';
  const sumSpan = document.createElement('span');
  const voxelNote =
    !q && totalItems !== currentLoaded.nonAirBlocks && engine.getSlice().minY === 0 && engine.getSlice().maxY === currentLoaded.schematic.height - 1
      ? ` (${currentLoaded.nonAirBlocks.toLocaleString()} blocks)`
      : '';
  sumSpan.textContent = `${filtered.length} types · ${totalItems.toLocaleString()} items${voxelNote}`;
  matSummaryEl.appendChild(sumSpan);

  matListEl.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const m of filtered) {
    const isGathered = gatheredMaterials.has(m.key);
    const row = document.createElement('div');
    row.className = `mat-row${highlightedMaterialKey === m.key ? ' highlighted' : ''}${isGathered ? ' gathered' : ''}`;
    row.title = 'Click row to highlight in 3D · Check box when gathered';
    row.addEventListener('click', () => {
      highlightMaterialIn3D(highlightedMaterialKey === m.key ? null : m.key, m.variantLabel);
    });

    const left = document.createElement('div');
    left.className = 'mat-left';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'mat-check';
    cb.checked = isGathered;
    cb.title = `Mark ${m.variantLabel} as gathered`;
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => {
      if (cb.checked) gatheredMaterials.add(m.key);
      else gatheredMaterials.delete(m.key);
      renderMaterialsList();
    });

    left.appendChild(cb);
    left.appendChild(makeItemSprite(m.iconItemId, m.iconDamage));
    const name = document.createElement('span');
    name.className = 'mat-name';
    name.textContent = m.variantLabel;
    left.appendChild(name);

    const right = document.createElement('div');
    right.className = 'mat-right';

    const swapBtn = document.createElement('button');
    swapBtn.type = 'button';
    swapBtn.className = 'mat-swap-btn';
    swapBtn.textContent = 'Swap';
    swapBtn.title = `Replace ${m.variantLabel} with another 1.12.2 block`;
    swapBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openReplaceModal(m);
    });

    const cnt = document.createElement('span');
    cnt.className = 'mat-count';
    cnt.textContent = m.stacks ? `${m.count.toLocaleString()} (${m.stacks})` : m.count.toLocaleString();

    right.append(swapBtn, cnt);
    row.append(left, right);
    frag.appendChild(row);
  }
  matListEl.appendChild(frag);
}

function renderInspector(info: HoverInfo | null): void {
  if (!currentLoaded) return;
  const s = currentLoaded.schematic;
  blockSelDotEl.classList.toggle('hidden', !info);

  const parts: string[] = [];
  if (info) {
    const propsRows = Object.entries(info.state.properties)
      .filter(([k]) => !k.startsWith('__'))
      .map(([k, v]) => `<div class="prop-k">${escapeHtml(k)}</div><div>${escapeHtml(v)}</div>`)
      .join('');

    const te = s.tileEntities.get(blockKey(info.x, info.y, info.z));
    parts.push(`
      <div class="insp-section">
        <div class="insp-head">
          <strong>${escapeHtml(formatNiceName(info.state.name))}</strong>
          <span class="mono-val">${info.x}, ${info.y}, ${info.z}</span>
        </div>
        <div class="insp-id">${escapeHtml(info.state.name)}${
          info.state.legacyId !== undefined ? `  (${info.state.legacyId}:${info.state.legacyData ?? 0})` : ''
        }</div>
        ${propsRows ? `<div class="prop-table">${propsRows}</div>` : ''}
        ${
          info.inventory
            ? `<div class="mt-8"><button id="insp-open-inv" class="ctrl-btn ctrl-primary" type="button">Open ${escapeHtml(
                info.inventory.title
              )} (SS ${info.inventory.comparatorSignal})</button></div>`
            : ''
        }
        ${
          te
            ? `<div class="mt-8"><span class="group-title">TileEntity NBT</span><pre class="nbt-box">${escapeHtml(
                JSON.stringify(te.raw, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)
              )}</pre></div>`
            : ''
        }
      </div>
    `);
  } else {
    parts.push(
      '<div class="empty-note">Click any block in the viewport to inspect its 1.12.2 state, coordinates, and TileEntity NBT. Double-click containers to open their inventory.</div>'
    );
  }

  if (currentLoaded.signs.length > 0) {
    const signRows = currentLoaded.signs
      .map(
        (sg, i) => `
          <div class="entity-row">
            <div class="entity-row-body">
              <span class="entity-row-text">${escapeHtml(sg.lines.filter(Boolean).join(' / '))}</span>
              <span class="entity-row-pos">${sg.position.join(', ')}</span>
            </div>
            <button class="locate-btn" type="button" data-focus-sign="${i}">Focus</button>
          </div>`
      )
      .join('');
    parts.push(`<div class="insp-section"><span class="group-title">Signs (${currentLoaded.signs.length})</span>${signRows}</div>`);
  }

  if (s.entities.length > 0) {
    const entRows = s.entities
      .map(
        (e, i) => `
          <div class="entity-row">
            <div class="entity-row-body">
              <span class="entity-row-text">${escapeHtml(formatNiceName(e.id))}</span>
              <span class="entity-row-pos">${e.x.toFixed(1)}, ${e.y.toFixed(1)}, ${e.z.toFixed(1)}</span>
            </div>
            <button class="locate-btn" type="button" data-focus-entity="${i}">Focus</button>
          </div>`
      )
      .join('');
    parts.push(`<div class="insp-section"><span class="group-title">Entities (${s.entities.length})</span>${entRows}</div>`);
  }

  inspectorContentEl.innerHTML = parts.join('');
  const openBtn = document.getElementById('insp-open-inv');
  if (openBtn && info?.inventory) {
    openBtn.addEventListener('click', () => modal.open(info.inventory!));
  }
  inspectorContentEl.querySelectorAll<HTMLButtonElement>('[data-focus-sign]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sg = currentLoaded?.signs[Number(btn.dataset.focusSign)];
      if (sg) engine?.focusPosition(sg.position[0], sg.position[1], sg.position[2], 7, true);
    });
  });
  inspectorContentEl.querySelectorAll<HTMLButtonElement>('[data-focus-entity]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ent = currentLoaded?.schematic.entities[Number(btn.dataset.focusEntity)];
      if (ent) engine?.focusPosition(ent.x, ent.y, ent.z, 7, true);
    });
  });
}

function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  a.click();
}

async function copyDataUrlToClipboard(dataUrl: string): Promise<boolean> {
  try {
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') return false;
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function syncHiddenFromInput(): void {
  const items = hideBlocksInput.value
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  engine?.setHiddenBlocks(items);
  if (highlightedMaterialKey) {
    highlightMaterialIn3D(highlightedMaterialKey);
  }
}

function isExportModalOpen(): boolean {
  return !exportModalBackdropEl.classList.contains('hidden');
}

function isControlsModalOpen(): boolean {
  return !controlsModalBackdropEl.classList.contains('hidden');
}

function isReplaceModalOpen(): boolean {
  return !replaceModalBackdropEl.classList.contains('hidden');
}

function syncPreferencesUI(): void {
  const mode = userPrefs.navigationMode;
  const speed = userPrefs.flySpeed;
  const hk = userPrefs.hotkeys;

  engine?.setNavigationMode(mode);
  engine?.setFlySpeed(speed);
  engine?.setHotkeys(hk);

  btnNavModeMc.classList.toggle('active', mode === 'minecraft');
  btnNavModeBlender.classList.toggle('active', mode === 'blender');
  btnNavMode.textContent = mode === 'blender' ? 'Blender' : 'MC Fly';
  btnNavMode.classList.toggle('active', mode === 'blender');
  chkRedstoneTweaks.checked = userPrefs.redstoneTweaks;
  btnRedstoneTweaks.classList.toggle('active', userPrefs.redstoneTweaks);
  navModeDescEl.textContent =
    mode === 'blender'
      ? `Blender Static Mode: Left/Middle drag orbits around the build pivot, Right or Shift+drag pans, Scroll zooms. ${formatKeyCode(hk.flyLeft)}/${formatKeyCode(hk.flyRight)} orbit, ${formatKeyCode(hk.flyForward)}/${formatKeyCode(hk.flyBackward)} zoom, ${formatKeyCode(hk.flyUp)}/${formatKeyCode(hk.flyDown)} raise/lower pivot. Numpad 1/3/7/5 snap views.`
      : `Minecraft Free-Fly Mode: ${formatKeyCode(hk.flyForward)}${formatKeyCode(hk.flyLeft)}${formatKeyCode(hk.flyBackward)}${formatKeyCode(hk.flyRight)} + ${formatKeyCode(hk.flyUp)}/${formatKeyCode(hk.flyDown)} fly freely in 3D space at ${speed.toFixed(1)}× speed. Left drag orbits, Right or Shift+drag pans, Scroll dollies.`;

  sliderFlySpeed.value = String(Math.round(speed * 100));
  valFlySpeedEl.textContent = `${speed.toFixed(1)}×`;

  // Refresh dynamic shortcuts popover & tooltips from live cookie hotkeys
  const moveKeys = `${formatKeyCode(hk.flyForward)}${formatKeyCode(hk.flyLeft)}${formatKeyCode(hk.flyBackward)}${formatKeyCode(hk.flyRight)} + ${formatKeyCode(hk.flyUp)}/${formatKeyCode(hk.flyDown)}`;
  const moveDesc = mode === 'blender' ? 'Static orbit / zoom / pivot' : `Free-fly (${speed.toFixed(1)}× speed)`;
  shortcutsGridEl.innerHTML = `
    <kbd>${mode === 'blender' ? 'LMB / MMB drag' : 'LMB drag'}</kbd><span>Orbit camera</span>
    <kbd>RMB / Shift drag</kbd><span>Pan camera</span>
    <kbd>Scroll</kbd><span>Zoom / dolly</span>
    <kbd>${escapeHtml(moveKeys)}</kbd><span>${escapeHtml(moveDesc)}</span>
    <kbd>${escapeHtml(formatKeyCode(hk.presetNE))} ${escapeHtml(formatKeyCode(hk.presetSW))} ${escapeHtml(formatKeyCode(hk.presetFront))} ${escapeHtml(formatKeyCode(hk.presetTop))}</kbd><span>NE, SW, Front, Top view</span>
    <kbd>${escapeHtml(formatKeyCode(hk.fitView))}</kbd><span>Fit build to view</span>
    <kbd>${escapeHtml(formatKeyCode(hk.toggleSpin))}</kbd><span>Toggle turntable spin</span>
    <kbd>${escapeHtml(formatKeyCode(hk.layerDown))} / ${escapeHtml(formatKeyCode(hk.layerUp))}</kbd><span>Step Y layer down / up</span>
    <kbd>${escapeHtml(formatKeyCode(hk.toggleOrtho))} / ${escapeHtml(formatKeyCode(hk.toggleGrid))} / ${escapeHtml(formatKeyCode(hk.toggleChests))}</kbd><span>Ortho, Grid, Containers</span>
    <kbd>${escapeHtml(formatKeyCode(hk.openStudio))} / ${escapeHtml(formatKeyCode(hk.openReplace))} / ${escapeHtml(formatKeyCode(hk.openExport))}</kbd><span>Studio, Replace, Export</span>
    <kbd>Esc</kbd><span>Close dialog / step back</span>
  `;

  btnStudio.title = `Lighting, shadows & studio backdrop [${formatKeyCode(hk.openStudio)}]`;
  btnReplace.title = `Replace blocks with other 1.12.2 blocks [${formatKeyCode(hk.openReplace)}]`;
  btnExportStudio.title = `Render & export PNG, 4-View sheet, or inventories [${formatKeyCode(hk.openExport)}]`;
  toggleSidebarBtn.title = `Toggle inspector panel [${formatKeyCode(hk.toggleInspector)}]`;
  if (!isHoveringBlock) {
    hoverReadoutEl.textContent = defaultHint();
  }
}

function renderHotkeysEditor(): void {
  hotkeysEditorListEl.innerHTML = '';
  const groups: Array<'Movement' | 'Camera' | 'Tools & Layers'> = ['Movement', 'Camera', 'Tools & Layers'];
  for (const grp of groups) {
    const hdr = document.createElement('div');
    hdr.className = 'hotkey-group-label';
    hdr.textContent = grp;
    hotkeysEditorListEl.appendChild(hdr);

    for (const meta of HOTKEY_META.filter((m) => m.group === grp)) {
      const row = document.createElement('div');
      row.className = 'hotkey-row';
      const lbl = document.createElement('span');
      lbl.textContent = meta.label;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hotkey-bind-btn${listeningHotkeyAction === meta.action ? ' listening' : ''}`;
      btn.textContent =
        listeningHotkeyAction === meta.action ? 'Press key…' : formatKeyCode(userPrefs.hotkeys[meta.action]);
      btn.addEventListener('click', () => {
        listeningHotkeyAction = listeningHotkeyAction === meta.action ? null : meta.action;
        renderHotkeysEditor();
      });
      row.append(lbl, btn);
      hotkeysEditorListEl.appendChild(row);
    }
  }
}

function openControlsModal(): void {
  listeningHotkeyAction = null;
  syncPreferencesUI();
  renderHotkeysEditor();
  controlsModalBackdropEl.classList.remove('hidden');
  studioPopoverEl.classList.add('hidden');
  shortcutsPopoverEl.classList.add('hidden');
  btnStudio.classList.remove('active');
  btnShortcuts.classList.remove('active');
}

function closeControlsModal(): void {
  listeningHotkeyAction = null;
  controlsModalBackdropEl.classList.add('hidden');
}

function updateReplacePreviewBar(): void {
  if (!selectedReplaceSource || !selectedReplaceTarget) {
    replacePreviewLabelEl.textContent = selectedReplaceSource
      ? `Replacing ${selectedReplaceSource.variantLabel} → choose a 1.12.2 target block`
      : 'Select a source block from your schematic and a replacement block';
    btnApplyReplace.disabled = true;
    return;
  }
  replacePreviewLabelEl.innerHTML = '';
  replacePreviewLabelEl.appendChild(makeItemSprite(selectedReplaceSource.iconItemId, selectedReplaceSource.iconDamage));
  const sName = document.createElement('strong');
  sName.textContent = selectedReplaceSource.variantLabel;
  replacePreviewLabelEl.appendChild(sName);
  replacePreviewLabelEl.appendChild(document.createTextNode(' → '));
  replacePreviewLabelEl.appendChild(makeItemSprite(selectedReplaceTarget.iconItemId, selectedReplaceTarget.iconDamage));
  const tName = document.createElement('strong');
  tName.textContent = selectedReplaceTarget.label;
  replacePreviewLabelEl.appendChild(tName);
  btnApplyReplace.disabled = false;
}

function renderReplaceSourceList(): void {
  replaceSourceListEl.innerHTML = '';
  if (!currentLoaded) return;
  const q = replaceSourceSearchEl.value.trim().toLowerCase();
  // List all materials from the ORIGINAL schematic so users can also re-map already swapped sources cleanly
  const origSchem = { ...currentLoaded.schematic, palette: originalPalette };
  const mats = computeMaterialList(origSchem);
  const filtered = q
    ? mats.filter((m) => m.variantLabel.toLowerCase().includes(q) || m.blockId.toLowerCase().includes(q))
    : mats;

  if (filtered.length === 0) {
    replaceSourceListEl.innerHTML = '<div class="empty-note">No matching schematic blocks.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const m of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `picker-item${selectedReplaceSource?.key === m.key ? ' selected' : ''}`;
    btn.addEventListener('click', () => {
      selectedReplaceSource = m;
      renderReplaceSourceList();
      updateReplacePreviewBar();
    });
    const left = document.createElement('div');
    left.className = 'picker-item-left';
    left.appendChild(makeItemSprite(m.iconItemId, m.iconDamage));
    const nm = document.createElement('span');
    nm.className = 'picker-item-name';
    nm.textContent = m.variantLabel;
    left.appendChild(nm);

    const meta = document.createElement('span');
    meta.className = 'picker-item-meta';
    const existingRule = activeReplacements.find((r) => r.sourceKey === m.key);
    meta.textContent = existingRule ? `→ ${existingRule.targetLabel}` : `${m.count.toLocaleString()}`;
    btn.append(left, meta);
    frag.appendChild(btn);
  }
  replaceSourceListEl.appendChild(frag);
}

function renderReplaceTargetList(): void {
  replaceTargetListEl.innerHTML = '';
  const q = replaceTargetSearchEl.value.trim().toLowerCase();
  const catalog = getReplacementCatalog112();
  const filtered = q
    ? catalog.filter(
        (t) =>
          t.label.toLowerCase().includes(q) ||
          t.blockId.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
      )
    : catalog;

  if (filtered.length === 0) {
    replaceTargetListEl.innerHTML = '<div class="empty-note">No matching 1.12.2 blocks.</div>';
    return;
  }

  const frag = document.createDocumentFragment();
  for (const t of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `picker-item${selectedReplaceTarget?.id === t.id ? ' selected' : ''}`;
    btn.addEventListener('click', () => {
      selectedReplaceTarget = t;
      renderReplaceTargetList();
      updateReplacePreviewBar();
    });
    const left = document.createElement('div');
    left.className = 'picker-item-left';
    left.appendChild(makeItemSprite(t.iconItemId, t.iconDamage));
    const nm = document.createElement('span');
    nm.className = 'picker-item-name';
    nm.textContent = t.label;
    left.appendChild(nm);

    const cat = document.createElement('span');
    cat.className = 'picker-item-meta';
    cat.textContent = t.category;
    btn.append(left, cat);
    frag.appendChild(btn);
  }
  replaceTargetListEl.appendChild(frag);
}

function renderActiveReplacementsList(): void {
  activeReplacementsWrapEl.classList.toggle('hidden', activeReplacements.length === 0);
  activeReplacementsListEl.innerHTML = '';
  for (let i = 0; i < activeReplacements.length; i++) {
    const rule = activeReplacements[i];
    const chip = document.createElement('span');
    chip.className = 'replace-chip';
    chip.appendChild(makeItemSprite(rule.sourceIconId, rule.sourceIconDamage));
    chip.appendChild(document.createTextNode(`${rule.sourceLabel} → `));
    chip.appendChild(makeItemSprite(rule.targetIconId, rule.targetIconDamage));
    chip.appendChild(document.createTextNode(rule.targetLabel));
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'replace-chip-remove';
    rm.title = `Remove replacement for ${rule.sourceLabel}`;
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      activeReplacements.splice(i, 1);
      applyActiveReplacements(true);
      renderReplaceSourceList();
    });
    chip.appendChild(rm);
    activeReplacementsListEl.appendChild(chip);
  }
}

function openReplaceModal(preselectSource?: MaterialEntry): void {
  if (!currentLoaded) return;
  selectedReplaceSource = preselectSource ?? selectedReplaceSource;
  replaceSourceSearchEl.value = '';
  replaceTargetSearchEl.value = '';
  renderReplaceSourceList();
  renderReplaceTargetList();
  renderActiveReplacementsList();
  updateReplacePreviewBar();
  replaceModalBackdropEl.classList.remove('hidden');
  studioPopoverEl.classList.add('hidden');
  btnStudio.classList.remove('active');
}

function closeReplaceModal(): void {
  replaceModalBackdropEl.classList.add('hidden');
}

function openExportModal(mode: 'single' | 'sheet' | 'inventories' = 'single'): void {
  setExportMode(mode);
  chkExportTransparent.checked = engine?.getStudioSettings().backdrop === 'transparent';
  chkExportEmptyInv.checked = false;
  exportModalBackdropEl.classList.remove('hidden');
  studioPopoverEl.classList.add('hidden');
  btnStudio.classList.remove('active');
  btnStudio.setAttribute('aria-expanded', 'false');
}

function closeExportModal(): void {
  exportModalBackdropEl.classList.add('hidden');
}

function setExportMode(mode: 'single' | 'sheet' | 'inventories'): void {
  exportMode = mode;
  document.querySelectorAll<HTMLButtonElement>('[data-export-mode]').forEach((b) => {
    b.classList.toggle('active', b.dataset.exportMode === mode);
  });
  exportResFieldEl.classList.toggle('hidden', mode !== 'single');
  export3dOptionsEl.classList.toggle('hidden', mode === 'inventories');
  rowExportCaptionEl.classList.toggle('hidden', mode !== 'single');
  exportInvOptionsEl.classList.toggle('hidden', mode !== 'inventories');
}

async function generateExportDataUrl(): Promise<{ dataUrl: string; filename: string }> {
  if (!engine || !currentLoaded || !assetsRef) {
    throw new Error('Viewer not ready');
  }
  const baseName = currentLoaded.schematic.name.replace(/\s+/g, '-');
  if (exportMode === 'inventories') {
    const dataUrl = renderInventoriesSheetToDataUrl(currentLoaded.inventories, assetsRef, {
      includeEmpty: chkExportEmptyInv.checked,
      schematicName: currentLoaded.schematic.name,
    });
    return { dataUrl, filename: `${baseName}-inventories.png` };
  }
  if (exportMode === 'sheet') {
    const dataUrl = await engine.captureContactSheet({
      hideGridAxes: chkExportClean.checked,
      hideWireframes: chkExportClean.checked,
      transparent: chkExportTransparent.checked,
    });
    return { dataUrl, filename: `${baseName}-4view.png` };
  }

  let width: number | undefined;
  let height: number | undefined;
  if (exportResSelectEl.value !== 'viewport') {
    const [w, h] = exportResSelectEl.value.split('x').map(Number);
    width = w;
    height = h;
  }
  const dataUrl = await engine.captureStudioPNG({
    width,
    height,
    transparent: chkExportTransparent.checked,
    cleanOverlays: true,
    hideGridAxes: chkExportClean.checked,
    hideWireframes: chkExportClean.checked,
    includeCaption: chkExportCaption.checked,
  });
  return { dataUrl, filename: `${baseName}-render.png` };
}

async function applyRedstoneTweaksPack(enabled: boolean, persist = true): Promise<boolean> {
  if (!vanillaAssetsRef || !engine) return false;
  try {
    if (enabled) {
      const rtAssets = await loadRedstoneTweaksAssets112(vanillaAssetsRef, './assets-1.12-redstone');
      assetsRef = rtAssets;
      engine.setAssets(rtAssets);
    } else {
      assetsRef = vanillaAssetsRef;
      engine.setAssets(vanillaAssetsRef);
    }
    userPrefs.redstoneTweaks = enabled;
    chkRedstoneTweaks.checked = enabled;
    btnRedstoneTweaks.classList.toggle('active', enabled);
    if (persist) {
      saveNavCookie(userPrefs.navigationMode, userPrefs.flySpeed, userPrefs.redstoneTweaks);
    }
    return enabled;
  } catch (err) {
    showNotice(`Could not load Redstone Tweaks pack: ${err instanceof Error ? err.message : String(err)}`);
    chkRedstoneTweaks.checked = false;
    btnRedstoneTweaks.classList.remove('active');
    return false;
  }
}

function wireUI(): void {
  const fileInput = document.getElementById('file-input') as HTMLInputElement;
  document.getElementById('btn-open-file')!.addEventListener('click', () => fileInput.click());
  document.getElementById('btn-empty-open')!.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      applyLoadedSchematic(loadSchematicFromBytes(bytes, f.name), 'iso-ne');
      void saveLastSchematic({ fileName: f.name, bytes, savedAt: Date.now(), replacements: [] });
      showToast(`Loaded ${f.name}`);
    } catch (err) {
      showNotice(`Could not open ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      fileInput.value = '';
    }
  });

  document.getElementById('btn-close-schem')!.addEventListener('click', () => {
    currentLoaded = null;
    originalPalette = [];
    activeReplacements = [];
    highlightedMaterialKey = null;
    engine?.clearLoadedSchematic();
    setLoadedChromeVisible(false);
    void clearLastSchematic();
    showToast('Closed schematic');
  });

  // Controls, Movement Mode, Fly Speed & Cookie Hotkeys Modal
  btnControls.addEventListener('click', () => openControlsModal());
  document.getElementById('btn-shortcuts-edit')!.addEventListener('click', () => openControlsModal());
  document.getElementById('controls-modal-close')!.addEventListener('click', () => closeControlsModal());
  document.getElementById('controls-modal-done')!.addEventListener('click', () => closeControlsModal());
  controlsModalBackdropEl.addEventListener('click', (e) => {
    if (e.target === controlsModalBackdropEl) closeControlsModal();
  });

  const setNavigationMode = (mode: NavigationMode) => {
    userPrefs.navigationMode = mode;
    saveNavCookie(userPrefs.navigationMode, userPrefs.flySpeed, userPrefs.redstoneTweaks);
    syncPreferencesUI();
  };
  btnNavModeMc.addEventListener('click', () => setNavigationMode('minecraft'));
  btnNavModeBlender.addEventListener('click', () => setNavigationMode('blender'));
  btnNavMode.addEventListener('click', () => {
    const next: NavigationMode = userPrefs.navigationMode === 'blender' ? 'minecraft' : 'blender';
    setNavigationMode(next);
    showToast(next === 'blender' ? 'Blender static movement enabled' : 'Minecraft free-fly movement enabled');
  });

  sliderFlySpeed.addEventListener('input', () => {
    userPrefs.flySpeed = Math.max(0.2, Math.min(5.0, Number(sliderFlySpeed.value) / 100));
    saveNavCookie(userPrefs.navigationMode, userPrefs.flySpeed, userPrefs.redstoneTweaks);
    syncPreferencesUI();
  });

  document.getElementById('btn-reset-hotkeys')!.addEventListener('click', () => {
    userPrefs.hotkeys = { ...DEFAULT_HOTKEYS };
    listeningHotkeyAction = null;
    saveHotkeysCookie(userPrefs.hotkeys);
    syncPreferencesUI();
    renderHotkeysEditor();
    showToast('Hotkeys reset to defaults');
  });

  // Block Replacer Modal
  btnReplace.addEventListener('click', () => openReplaceModal());
  document.getElementById('btn-mat-replace')!.addEventListener('click', () => openReplaceModal());
  document.getElementById('replace-modal-close')!.addEventListener('click', () => closeReplaceModal());
  document.getElementById('replace-modal-done')!.addEventListener('click', () => closeReplaceModal());
  replaceModalBackdropEl.addEventListener('click', (e) => {
    if (e.target === replaceModalBackdropEl) closeReplaceModal();
  });
  replaceSourceSearchEl.addEventListener('input', () => renderReplaceSourceList());
  replaceTargetSearchEl.addEventListener('input', () => renderReplaceTargetList());
  btnApplyReplace.addEventListener('click', () => {
    if (!selectedReplaceSource || !selectedReplaceTarget) return;
    const rule: BlockReplacementRule = {
      sourceKey: selectedReplaceSource.key,
      sourceLabel: selectedReplaceSource.variantLabel,
      sourceIconId: selectedReplaceSource.iconItemId,
      sourceIconDamage: selectedReplaceSource.iconDamage,
      targetId: selectedReplaceTarget.id,
      targetBlockId: selectedReplaceTarget.blockId,
      targetProps: { ...selectedReplaceTarget.properties },
      targetLabel: selectedReplaceTarget.label,
      targetIconId: selectedReplaceTarget.iconItemId,
      targetIconDamage: selectedReplaceTarget.iconDamage,
    };
    const existingIdx = activeReplacements.findIndex((r) => r.sourceKey === rule.sourceKey);
    if (existingIdx >= 0) activeReplacements[existingIdx] = rule;
    else activeReplacements.push(rule);
    applyActiveReplacements(true);
    renderReplaceSourceList();
    showToast(`Replaced ${rule.sourceLabel} → ${rule.targetLabel}`);
  });
  document.getElementById('btn-reset-replacements')!.addEventListener('click', () => {
    activeReplacements = [];
    applyActiveReplacements(true);
    renderReplaceSourceList();
    showToast('Reset all block replacements');
  });

  document.getElementById('fallback-dismiss')!.addEventListener('click', () => {
    fallbackBannerEl.classList.add('hidden');
  });

  document.getElementById('compass-widget')!.addEventListener('click', () => {
    engine?.setPreset('iso-ne', true);
  });

  // Studio Popover
  const toggleStudio = (force?: boolean) => {
    const show = force ?? studioPopoverEl.classList.contains('hidden');
    studioPopoverEl.classList.toggle('hidden', !show);
    btnStudio.classList.toggle('active', show);
    btnStudio.setAttribute('aria-expanded', String(show));
    if (show) {
      toggleShortcuts(false);
      // Close mobile Inspector slide-over drawer so Studio popover is never trapped behind it
      if (window.innerWidth <= 820) {
        setSidebarOpen(false);
      }
    }
  };
  btnStudio.addEventListener('click', () => toggleStudio());
  document.getElementById('studio-close')!.addEventListener('click', () => toggleStudio(false));

  document.querySelectorAll<HTMLButtonElement>('[data-backdrop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!engine) return;
      const backdrop = btn.dataset.backdrop as BackdropPresetId;
      const theme = BACKDROP_THEMES[backdrop];
      const patch: Partial<StudioSettings> = { backdrop };
      if (theme.defaultSunAzimuth !== undefined) patch.sunAzimuth = theme.defaultSunAzimuth;
      if (theme.defaultSunElevation !== undefined) patch.sunElevation = theme.defaultSunElevation;
      const updated = engine.setStudioSettings(patch);
      syncStudioUI(updated);
    });
  });

  chkShadows.addEventListener('change', () => {
    if (!engine) return;
    syncStudioUI(engine.setStudioSettings({ shadows: chkShadows.checked }));
  });
  chkEmissive.addEventListener('change', () => {
    if (!engine) return;
    syncStudioUI(engine.setStudioSettings({ emissiveGlow: chkEmissive.checked }));
  });
  chkRedstoneTweaks.addEventListener('change', async () => {
    const ok = await applyRedstoneTweaksPack(chkRedstoneTweaks.checked, true);
    showToast(ok ? 'Redstone Tweaks (Xekr 1.12) enabled' : 'Vanilla 1.12.2 textures restored');
  });
  btnRedstoneTweaks.addEventListener('click', async () => {
    const next = !userPrefs.redstoneTweaks;
    const ok = await applyRedstoneTweaksPack(next, true);
    showToast(ok ? 'Redstone Tweaks (Xekr 1.12) enabled' : 'Vanilla 1.12.2 textures restored');
  });
  sliderSunAz.addEventListener('input', () => {
    if (!engine) return;
    syncStudioUI(engine.setStudioSettings({ sunAzimuth: Number(sliderSunAz.value) }));
  });
  sliderSunEl.addEventListener('input', () => {
    if (!engine) return;
    syncStudioUI(engine.setStudioSettings({ sunElevation: Number(sliderSunEl.value) }));
  });
  sliderAo.addEventListener('input', () => {
    if (!engine) return;
    syncStudioUI(engine.setStudioSettings({ aoStrength: Number(sliderAo.value) / 100 }));
  });

  // Export Studio Modal
  btnExportStudio.addEventListener('click', () => {
    if (currentLoaded) openExportModal('single');
  });
  document.getElementById('export-modal-close')!.addEventListener('click', () => closeExportModal());
  exportModalBackdropEl.addEventListener('click', (e) => {
    if (e.target === exportModalBackdropEl) closeExportModal();
  });
  document.querySelectorAll<HTMLButtonElement>('[data-export-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setExportMode(btn.dataset.exportMode as 'single' | 'sheet' | 'inventories'));
  });
  document.getElementById('btn-export-download')!.addEventListener('click', async () => {
    try {
      const { dataUrl, filename } = await generateExportDataUrl();
      downloadDataUrl(dataUrl, filename);
      closeExportModal();
      showToast(`Saved ${filename}`);
    } catch (err) {
      showNotice(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  document.getElementById('btn-export-copy')!.addEventListener('click', async () => {
    try {
      const { dataUrl } = await generateExportDataUrl();
      const ok = await copyDataUrlToClipboard(dataUrl);
      closeExportModal();
      showToast(ok ? 'PNG copied to clipboard' : 'Clipboard unavailable — use Download PNG');
    } catch (err) {
      showNotice(`Copy failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  const toggleShortcuts = (force?: boolean) => {
    const show = force ?? shortcutsPopoverEl.classList.contains('hidden');
    shortcutsPopoverEl.classList.toggle('hidden', !show);
    btnShortcuts.classList.toggle('active', show);
    btnShortcuts.setAttribute('aria-expanded', String(show));
    if (show) {
      studioPopoverEl.classList.add('hidden');
      btnStudio.classList.remove('active');
      btnStudio.setAttribute('aria-expanded', 'false');
    }
  };
  btnShortcuts.addEventListener('click', () => toggleShortcuts());

  // Close popovers when clicking viewport
  viewportEl.addEventListener('pointerdown', () => {
    if (!studioPopoverEl.classList.contains('hidden')) toggleStudio(false);
    if (!shortcutsPopoverEl.classList.contains('hidden')) toggleShortcuts(false);
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    dropOverlayEl.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlayEl.classList.add('hidden');
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropOverlayEl.classList.add('hidden');
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      applyLoadedSchematic(loadSchematicFromBytes(bytes, f.name), 'iso-ne');
      void saveLastSchematic({ fileName: f.name, bytes, savedAt: Date.now(), replacements: [] });
      showToast(`Loaded ${f.name}`);
    } catch (err) {
      showNotice(`Could not read ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  // Camera dock buttons
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine?.setPreset(btn.dataset.preset as CameraPreset, true);
    });
  });

  document.getElementById('btn-fit')!.addEventListener('click', () => {
    engine?.fitView(true);
  });

  btnSpin.addEventListener('click', () => {
    if (!engine) return;
    engine.setTurntable(!engine.isTurntableActive());
  });

  btnOrtho.addEventListener('click', () => {
    if (!engine) return;
    const next = !engine.camera.ortho;
    engine.setCamera({ ortho: next });
    btnOrtho.classList.toggle('active', next);
  });

  btnGrid.addEventListener('click', () => {
    if (!engine) return;
    const next = !engine.getOverlayOptions().showGrid;
    engine.setOverlayOptions({ showGrid: next });
    btnGrid.classList.toggle('active', next);
  });

  btnAxes.addEventListener('click', () => {
    if (!engine) return;
    const next = !engine.getOverlayOptions().showAxes;
    engine.setOverlayOptions({ showAxes: next });
    btnAxes.classList.toggle('active', next);
  });

  btnContainers.addEventListener('click', () => {
    if (!engine) return;
    const next = !engine.getOverlayOptions().highlightContainers;
    engine.setOverlayOptions({ highlightContainers: next });
    btnContainers.classList.toggle('active', next);
  });

  const switchBackend = (mode: BackendMode) => {
    if (!engine) return;
    const actual = engine.setBackendMode(mode);
    updateBackendUI(actual, mode === 'webgl' ? engine.webglFallbackReason : undefined);
  };
  btnModeWebgl.addEventListener('click', () => switchBackend('webgl'));
  btnMode2d.addEventListener('click', () => switchBackend('software2d'));
  btnModeWebglSm.addEventListener('click', () => switchBackend('webgl'));
  btnMode2dSm.addEventListener('click', () => switchBackend('software2d'));

  document.getElementById('btn-export-inv-png')!.addEventListener('click', () => {
    if (!currentLoaded || !assetsRef) return;
    const url = renderInventoriesSheetToDataUrl(currentLoaded.inventories, assetsRef, {
      includeEmpty: !invFilledOnly && currentLoaded.inventories.every((i) => i.totalItems === 0),
      schematicName: currentLoaded.schematic.name,
    });
    downloadDataUrl(url, `${currentLoaded.schematic.name}-inventories.png`);
    showToast('Saved inventories sheet PNG');
  });

  toggleSidebarBtn.addEventListener('click', () => {
    const isHidden = sidebarEl.classList.contains('hidden');
    setSidebarOpen(isHidden);
  });
  sidebarBackdropEl.addEventListener('click', () => setSidebarOpen(false));

  document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activateTab(btn.dataset.tab as 'inventories' | 'layers' | 'materials' | 'inspector');
    });
  });

  // Debounced inventory search + Filled toggle
  let invSearchTimer = 0;
  invSearchEl.addEventListener('input', () => {
    window.clearTimeout(invSearchTimer);
    invSearchTimer = window.setTimeout(() => {
      invVisibleLimit = INV_PAGE_SIZE;
      renderInventoriesList();
    }, 90);
  });

  btnInvNonEmpty.addEventListener('click', () => {
    invFilledOnly = !invFilledOnly;
    btnInvNonEmpty.classList.toggle('active', invFilledOnly);
    btnInvNonEmpty.setAttribute('aria-pressed', String(invFilledOnly));
    invVisibleLimit = INV_PAGE_SIZE;
    renderInventoriesList();
  });

  matSearchEl.addEventListener('input', () => renderMaterialsList());
  document.getElementById('btn-clear-gathered')!.addEventListener('click', () => {
    gatheredMaterials.clear();
    renderMaterialsList();
  });
  document.getElementById('btn-clear-mat-highlight')!.addEventListener('click', () => highlightMaterialIn3D(null));
  document.getElementById('mat-pill-clear')!.addEventListener('click', () => highlightMaterialIn3D(null));

  document.getElementById('btn-export-csv')!.addEventListener('click', () => {
    if (!currentLoaded || !engine) return;
    const mats = computeMaterialList(currentLoaded.schematic, engine.getSlice());
    const csv = [
      'Block,ID,Count,Stacks,Gathered',
      ...mats.map((m) => `"${m.variantLabel}","${m.blockId}",${m.count},"${m.stacks}",${gatheredMaterials.has(m.key) ? 'Yes' : 'No'}`),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    downloadDataUrl(url, `${currentLoaded.schematic.name}-materials.csv`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Saved materials CSV');
  });

  // 3-way vertical layer mode: Range | Below | Single
  const setSteppedY = (y: number) => {
    if (!currentLoaded || !engine) return;
    hasSteppedY = true;
    const maxY = Math.max(0, currentLoaded.schematic.height - 1);
    const clamped = Math.max(0, Math.min(maxY, y));
    sliderSingleY.value = String(clamped);
    if (layerMode === 'below') {
      engine.setSlice({ minY: 0, maxY: clamped });
    } else {
      engine.setSlice({ minY: clamped, maxY: clamped });
    }
    updateSliceLabels();
    refreshMaterialHighlightAndList();
  };

  document.getElementById('layer-mode-range')!.addEventListener('click', () => setLayerMode('range', true));
  document.getElementById('layer-mode-below')!.addEventListener('click', () => setLayerMode('below', true));
  document.getElementById('layer-mode-single')!.addEventListener('click', () => setLayerMode('single', true));

  sliderSingleY.addEventListener('input', () => setSteppedY(Number(sliderSingleY.value)));
  document.getElementById('layer-prev')!.addEventListener('click', () => setSteppedY(Number(sliderSingleY.value) - 1));
  document.getElementById('layer-next')!.addEventListener('click', () => setSteppedY(Number(sliderSingleY.value) + 1));

  chkGhostBelow.addEventListener('change', () => {
    engine?.setGhostBelow(layerMode === 'single' && chkGhostBelow.checked);
    updateSlicePill();
  });

  // Floating Active Slice Pill quick controls
  document.getElementById('slice-pill-down')!.addEventListener('click', () => {
    if (layerMode === 'range') setLayerMode('single', false);
    setSteppedY(Number(sliderSingleY.value) - 1);
  });
  document.getElementById('slice-pill-up')!.addEventListener('click', () => {
    if (layerMode === 'range') setLayerMode('single', false);
    setSteppedY(Number(sliderSingleY.value) + 1);
  });
  slicePillGhostBtn.addEventListener('click', () => {
    chkGhostBelow.checked = !chkGhostBelow.checked;
    engine?.setGhostBelow(layerMode === 'single' && chkGhostBelow.checked);
    updateSlicePill();
  });

  const resetSliceBounds = () => {
    if (!currentLoaded || !engine) return;
    const full = defaultSliceBounds(currentLoaded.schematic);
    setLayerMode('range', false);
    engine.setGhostBelow(false);
    engine.setSlice(full);
    syncSlidersToSlice(full);
    refreshMaterialHighlightAndList();
  };
  document.getElementById('slice-pill-exit')!.addEventListener('click', resetSliceBounds);
  document.getElementById('btn-reset-slice')!.addEventListener('click', resetSliceBounds);

  // Customizable builder keyboard shortcuts (stored in cookies) + Blender Numpad views
  window.addEventListener('keydown', (e) => {
    // Capture key when user is rebinding a hotkey inside Controls modal
    if (listeningHotkeyAction && isControlsModalOpen()) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        listeningHotkeyAction = null;
        renderHotkeysEditor();
        return;
      }
      const newCode = e.code;
      if (newCode) {
        // Swap cleanly if another action already used this key
        const prevCode = userPrefs.hotkeys[listeningHotkeyAction];
        for (const act of Object.keys(userPrefs.hotkeys) as HotkeyAction[]) {
          if (act !== listeningHotkeyAction && userPrefs.hotkeys[act] === newCode) {
            userPrefs.hotkeys[act] = prevCode;
          }
        }
        userPrefs.hotkeys[listeningHotkeyAction] = newCode;
        saveHotkeysCookie(userPrefs.hotkeys);
        listeningHotkeyAction = null;
        syncPreferencesUI();
        renderHotkeysEditor();
        showToast(`Bound key: ${formatKeyCode(newCode)}`);
      }
      return;
    }

    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (modal.isOpen()) return;
    if (isExportModalOpen()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeExportModal();
      }
      return;
    }
    if (isControlsModalOpen()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeControlsModal();
      }
      return;
    }
    if (isReplaceModalOpen()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeReplaceModal();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (!studioPopoverEl.classList.contains('hidden')) toggleStudio(false);
      else if (!shortcutsPopoverEl.classList.contains('hidden')) toggleShortcuts(false);
      return;
    }
    if (e.key === '?') {
      toggleShortcuts();
      return;
    }

    // Blender Numpad quick-view snaps when in Blender Static mode
    if (userPrefs.navigationMode === 'blender' && currentLoaded) {
      if (e.code === 'Numpad1') {
        engine?.setPreset('front', true);
        return;
      } else if (e.code === 'Numpad3') {
        engine?.setPreset('right', true);
        return;
      } else if (e.code === 'Numpad7') {
        engine?.setPreset('top', true);
        return;
      } else if (e.code === 'Numpad5') {
        btnOrtho.click();
        return;
      } else if (e.code === 'NumpadDecimal') {
        engine?.fitView(true);
        return;
      }
    }

    const hk = userPrefs.hotkeys;
    const code = e.code;
    if (code === hk.openStudio) {
      toggleStudio();
    } else if (code === hk.openReplace) {
      if (currentLoaded) openReplaceModal();
    } else if (code === hk.openExport) {
      if (currentLoaded) openExportModal('single');
    } else if (code === hk.toggleInspector) {
      setSidebarOpen(sidebarEl.classList.contains('hidden'));
    } else if (!currentLoaded) {
      return;
    } else if (code === hk.layerDown || code === hk.layerUp) {
      if (layerMode === 'range') {
        setLayerMode('single', false);
        engine?.setGhostBelow(chkGhostBelow.checked);
      }
      setSteppedY(Number(sliderSingleY.value) + (code === hk.layerUp ? 1 : -1));
    } else if (code === hk.presetNE) {
      engine?.setPreset('iso-ne', true);
    } else if (code === hk.presetSW) {
      engine?.setPreset('iso-sw', true);
    } else if (code === hk.presetFront) {
      engine?.setPreset('front', true);
    } else if (code === hk.presetTop) {
      engine?.setPreset('top', true);
    } else if (code === hk.fitView) {
      engine?.fitView(true);
    } else if (code === hk.toggleSpin) {
      btnSpin.click();
    } else if (code === hk.toggleOrtho) {
      btnOrtho.click();
    } else if (code === hk.toggleGrid) {
      btnGrid.click();
    } else if (code === hk.toggleAxes) {
      btnAxes.click();
    } else if (code === hk.toggleChests) {
      btnContainers.click();
    }
  });

  const syncRanges = () => {
    if (!engine) return;
    const minY = Math.min(Number(sliderMinY.value), Number(sliderMaxY.value));
    const maxY = Math.max(Number(sliderMinY.value), Number(sliderMaxY.value));
    const minX = Math.min(Number(sliderMinX.value), Number(sliderMaxX.value));
    const maxX = Math.max(Number(sliderMinX.value), Number(sliderMaxX.value));
    const minZ = Math.min(Number(sliderMinZ.value), Number(sliderMaxZ.value));
    const maxZ = Math.max(Number(sliderMinZ.value), Number(sliderMaxZ.value));
    updateDualRangeFill(sliderMinX, sliderMaxX, fillXRange);
    updateDualRangeFill(sliderMinZ, sliderMaxZ, fillZRange);
    engine.setSlice(layerMode === 'range' ? { minX, maxX, minY, maxY, minZ, maxZ } : { minX, maxX, minZ, maxZ });
    updateSliceLabels();
    refreshMaterialHighlightAndList();
  };

  for (const s of [sliderMinY, sliderMaxY, sliderMinX, sliderMaxX, sliderMinZ, sliderMaxZ]) {
    s.addEventListener('input', syncRanges);
  }

  hideBlocksInput.addEventListener('input', syncHiddenFromInput);

  document.querySelectorAll<HTMLButtonElement>('[data-hide-toggle]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const targets = (chip.dataset.hideToggle || '').split(',').map((s) => s.trim()).filter(Boolean);
      const current = new Set(
        hideBlocksInput.value
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      );
      const allPresent = targets.every((t) => current.has(t));
      if (allPresent) {
        for (const t of targets) current.delete(t);
        chip.classList.remove('active');
      } else {
        for (const t of targets) current.add(t);
        chip.classList.add('active');
      }
      hideBlocksInput.value = Array.from(current).join(', ');
      syncHiddenFromInput();
    });
  });

  // Auto-collapse inspector & update touch/desktop status hint immediately on viewport resize
  let lastWasNarrow = window.innerWidth <= 820;
  window.addEventListener('resize', () => {
    const isNarrow = window.innerWidth <= 820;
    if (isNarrow && !lastWasNarrow) {
      setSidebarOpen(false);
    } else if (!isNarrow && lastWasNarrow) {
      sidebarBackdropEl.classList.add('hidden');
    } else if (isNarrow && !sidebarEl.classList.contains('hidden')) {
      sidebarBackdropEl.classList.remove('hidden');
    }
    lastWasNarrow = isNarrow;
    if (!isHoveringBlock) {
      hoverReadoutEl.textContent = defaultHint();
    }
    renderFooterStats();
  });
}

async function init(): Promise<void> {
  const assets = await loadAssets112('./assets-1.12');
  vanillaAssetsRef = assets;
  assetsRef = assets;
  modal.setAssets(assets);

  const preferredBackend =
    params.get('renderer') === '2d' || params.get('renderer') === 'software2d'
      ? 'software2d'
      : params.get('renderer') === 'webgl'
        ? 'webgl'
        : undefined;

  engine = new SchematicViewerEngine(
    viewportEl,
    assets,
    {
      onBackendChange: (mode, reason) => updateBackendUI(mode, reason),
      onCameraChange: (yaw) => updateCompass(yaw),
      onPresetChange: (preset) => updateActivePresetUI(preset),
      onTurntableChange: (active) => btnSpin.classList.toggle('active', active),
      isInputBlocked: () => modal.isOpen() || isExportModalOpen() || isControlsModalOpen() || isReplaceModalOpen(),
      onStatsChange: (stats) => {
        lastStats = stats;
        renderFooterStats();
      },
      onHover: (info) => {
        isHoveringBlock = Boolean(info);
        if (!info) {
          hoverReadoutEl.textContent = defaultHint();
          return;
        }
        const invCue = info.inventory
          ? `<span class="inv-cue">${escapeHtml(info.inventory.title)} (SS ${info.inventory.comparatorSignal}${
              activeTabName === 'inspector' ? ', dbl-click to open' : ', click to open'
            })</span>`
          : info.signText
            ? `<span class="inv-cue">"${escapeHtml(info.signText)}"</span>`
            : '';
        hoverReadoutEl.innerHTML = `<span class="coord-val">${info.x}, ${info.y}, ${info.z}</span>${escapeHtml(
          formatDisplayState(info.state)
        )}${invCue}`;
      },
      onSelect: (info) => {
        renderInspector(info);
        // When user is actively inspecting blocks in the Block tab, don't hijack screen with inventory modal on single-click!
        if (info?.inventory && activeTabName !== 'inspector') {
          modal.open(info.inventory);
        } else if (info && activeTabName !== 'inspector') {
          activateTab('inspector');
        }
      },
      onDoubleClick: (info) => {
        if (info?.inventory) {
          modal.open(info.inventory);
        }
      },
    },
    preferredBackend
  );

  updateBackendUI(engine.backendMode, engine.webglFallbackReason);
  syncStudioUI(engine.getStudioSettings());
  syncPreferencesUI();
  wireUI();

  if (params.get('redstoneTweaks') === '1' || (!isHeadless && userPrefs.redstoneTweaks)) {
    await applyRedstoneTweaksPack(true, false);
  }

  // Start inspector drawer collapsed on narrow mobile/tablet viewports so the 3D stage is unobstructed
  if (!isHeadless && window.innerWidth <= 820) {
    setSidebarOpen(false);
  }

  const fileUrl = params.get('file');
  const preset = (params.get('preset') as CameraPreset | null) ?? 'iso-ne';
  if (fileUrl) {
    const res = await fetch(fileUrl);
    const bytes = new Uint8Array(await res.arrayBuffer());
    applyLoadedSchematic(loadSchematicFromBytes(bytes, fileUrl.split('/').pop() || 'schematic'), preset);
  } else {
    // Remember and auto-restore the last uploaded schematic across browser restarts!
    const remembered = !isHeadless ? await loadLastSchematic() : null;
    if (remembered) {
      try {
        applyLoadedSchematic(
          loadSchematicFromBytes(remembered.bytes, remembered.fileName),
          preset,
          remembered.replacements ?? []
        );
        showToast(`Restored ${remembered.fileName}`);
      } catch {
        void clearLastSchematic();
        setLoadedChromeVisible(false);
        engine.renderNow();
      }
    } else {
      setLoadedChromeVisible(false);
      engine.renderNow();
    }
  }

  if (params.get('ortho') === '1') {
    engine.setCamera({ ortho: true });
    btnOrtho.classList.add('active');
  }
  if (params.get('highlightContainers') === '1') {
    engine.setOverlayOptions({ highlightContainers: true });
    btnContainers.classList.add('active');
  }
  if (params.get('layer') !== null) {
    const y = Number(params.get('layer'));
    if (!Number.isNaN(y)) engine.setSlice({ minY: y, maxY: y });
  }
}

const readyPromise = init();

window.__SCHEM_VIEWER__ = {
  ready: readyPromise,
  async loadBytes(data, fileName = 'schematic') {
    await readyPromise;
    const bytes = typeof data === 'string' ? decodeBase64(data) : data;
    const loaded = loadSchematicFromBytes(bytes, fileName);
    applyLoadedSchematic(loaded, 'iso-ne');
    return makeSummary(loaded);
  },
  setBackend(mode) {
    const actual = engine!.setBackendMode(mode);
    updateBackendUI(actual, engine!.webglFallbackReason);
    return actual;
  },
  getBackend() {
    return engine!.backendMode;
  },
  setStudio(partial) {
    const updated = engine!.setStudioSettings(partial);
    syncStudioUI(updated);
    engine!.renderNow();
    return updated;
  },
  getStudio() {
    return engine!.getStudioSettings();
  },
  async setRedstoneTweaks(enabled) {
    const ok = await applyRedstoneTweaksPack(enabled, true);
    engine!.renderNow();
    return ok;
  },
  setPreset(preset) {
    engine!.setPreset(preset, false);
    engine!.renderNow();
  },
  setCamera(cfg) {
    engine!.setCamera(cfg);
    engine!.renderNow();
  },
  setSlice(partial) {
    engine!.setSlice(partial);
    syncSlidersToSlice(engine!.getSlice());
    refreshMaterialHighlightAndList();
    engine!.renderNow();
  },
  setHiddenBlocks(blocks) {
    engine!.setHiddenBlocks(blocks);
    engine!.renderNow();
  },
  setOverlays(opts) {
    engine!.setOverlayOptions(opts);
    engine!.renderNow();
  },
  getSummary() {
    return currentLoaded ? makeSummary(currentLoaded) : null;
  },
  getInventories() {
    return currentLoaded ? currentLoaded.inventories : [];
  },
  getMaterials() {
    return currentLoaded && engine ? computeMaterialList(currentLoaded.schematic, engine.getSlice()) : [];
  },
  inspectBlock(x, y, z) {
    if (!currentLoaded) return null;
    const state = getBlockAt(currentLoaded.schematic, x, y, z);
    const te = currentLoaded.schematic.tileEntities.get(blockKey(x, y, z)) ?? null;
    const inv =
      currentLoaded.inventories.find((i) => i.positions.some((p) => p[0] === x && p[1] === y && p[2] === z)) ?? null;
    return { x, y, z, state, tileEntity: te, inventory: inv };
  },
  capturePNG(opts) {
    return engine!.capturePNG(opts);
  },
  captureContactSheet(opts) {
    return engine!.captureContactSheet(opts);
  },
  captureInventoriesPNG(maxContainers) {
    return renderInventoriesSheetToDataUrl(currentLoaded!.inventories, assetsRef!, {
      maxContainers,
      schematicName: currentLoaded!.schematic.name,
    });
  },
};
