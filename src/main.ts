import {
  blockKey,
  buildDemo112LitematicBytes,
  buildDemo112SchematicBytes,
  computeMaterialList,
  formatNiceName,
  getBlockAt,
  loadSchematicFromBytes,
  stateKey,
  type ContainerInventory,
  type LoadedSchematic,
  type SliceBounds,
} from './core';
import { loadAssets112, resolveItemIconCoords, type LoadedAssets112 } from './renderer/assets';
import type { CameraConfig, CameraPreset } from './renderer/camera';
import { renderInventoriesSheetToDataUrl } from './renderer/inventoryCanvas';
import { SchematicViewerEngine, type BackendMode, type HoverInfo } from './renderer/viewerEngine';
import { InventoryModalController } from './ui/inventoryModal';

declare global {
  interface Window {
    __SCHEM_VIEWER__?: SchemViewerGlobalApi;
  }
}

export interface SchemViewerGlobalApi {
  readonly ready: Promise<void>;
  loadBytes(data: Uint8Array | string, fileName?: string): Promise<Record<string, unknown>>;
  loadDemo(kind?: 'schematic' | 'litematic'): Record<string, unknown>;
  setBackend(mode: BackendMode): BackendMode;
  getBackend(): BackendMode;
  setPreset(preset: CameraPreset): void;
  setCamera(cfg: Partial<CameraConfig>): void;
  setSlice(partial: Partial<SliceBounds>): void;
  setHiddenBlocks(blocks: string[]): void;
  setOverlays(opts: {
    showGrid?: boolean;
    showAxes?: boolean;
    highlightContainers?: boolean;
    customHighlights?: Array<[number, number, number]>;
    backgroundColor?: string | null;
  }): void;
  getSummary(): Record<string, unknown> | null;
  getInventories(): ContainerInventory[];
  getMaterials(): ReturnType<typeof computeMaterialList>;
  inspectBlock(x: number, y: number, z: number): Record<string, unknown> | null;
  capturePNG(opts?: { width?: number; height?: number; preset?: CameraPreset; transparent?: boolean }): string;
  captureContactSheet(opts?: {
    views?: CameraPreset[];
    cellWidth?: number;
    cellHeight?: number;
    title?: string;
  }): Promise<string>;
  captureInventoriesPNG(maxContainers?: number): string;
}

const params = new URLSearchParams(window.location.search);
const isHeadless = params.get('headless') === '1';
if (isHeadless) {
  document.getElementById('app')?.classList.add('headless');
}

const modal = new InventoryModalController();
let engine: SchematicViewerEngine | null = null;
let assetsRef: LoadedAssets112 | null = null;
let currentLoaded: LoadedSchematic | null = null;
let singleLayerMode = false;
let selectedInfo: HoverInfo | null = null;

// DOM refs
const viewportEl = document.getElementById('viewport')!;
const schemTitleEl = document.getElementById('schem-title')!;
const schemMetaEl = document.getElementById('schem-meta')!;
const backendBadgeEl = document.getElementById('backend-badge')!;
const fallbackBannerEl = document.getElementById('fallback-banner')!;
const hoverHudEl = document.getElementById('hover-hud')!;
const dropOverlayEl = document.getElementById('drop-overlay')!;
const invCountBadgeEl = document.getElementById('inv-count-badge')!;
const invListEl = document.getElementById('inv-list')!;
const invSearchEl = document.getElementById('inv-search') as HTMLInputElement;
const matListEl = document.getElementById('mat-list')!;
const matSearchEl = document.getElementById('mat-search') as HTMLInputElement;
const matSummaryEl = document.getElementById('mat-summary')!;
const inspectorContentEl = document.getElementById('inspector-content')!;

const btnRenderer = document.getElementById('btn-renderer')!;
const btnOrtho = document.getElementById('btn-ortho')!;
const btnGrid = document.getElementById('btn-grid')!;
const btnAxes = document.getElementById('btn-axes')!;
const btnContainers = document.getElementById('btn-containers')!;

const sliderMinY = document.getElementById('slider-min-y') as HTMLInputElement;
const sliderMaxY = document.getElementById('slider-max-y') as HTMLInputElement;
const sliderSingleY = document.getElementById('slider-single-y') as HTMLInputElement;
const sliderMinX = document.getElementById('slider-min-x') as HTMLInputElement;
const sliderMaxX = document.getElementById('slider-max-x') as HTMLInputElement;
const sliderMinZ = document.getElementById('slider-min-z') as HTMLInputElement;
const sliderMaxZ = document.getElementById('slider-max-z') as HTMLInputElement;
const hideBlocksInput = document.getElementById('hide-blocks-input') as HTMLInputElement;

function updateBackendUI(mode: BackendMode, fallbackReason?: string): void {
  const label = mode === 'webgl' ? 'WebGL' : 'Software 2D';
  backendBadgeEl.textContent = label;
  backendBadgeEl.className = `pill ${mode === 'webgl' ? 'pill-muted' : 'pill-warn'}`;
  btnRenderer.textContent = `Mode: ${label}`;

  if (fallbackReason) {
    fallbackBannerEl.textContent = fallbackReason;
    fallbackBannerEl.classList.remove('hidden');
  } else {
    fallbackBannerEl.classList.add('hidden');
  }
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

function applyLoadedSchematic(loaded: LoadedSchematic, preset: CameraPreset = 'iso-ne'): void {
  currentLoaded = loaded;
  selectedInfo = null;
  engine?.setLoadedSchematic(loaded, preset);

  const s = loaded.schematic;
  schemTitleEl.textContent = `${s.name} (${s.format})`;
  schemMetaEl.textContent = `${s.width}×${s.height}×${s.length} • ${loaded.nonAirBlocks.toLocaleString()} blocks • ${loaded.inventories.length} containers • ${s.mcVersion}`;

  // Sync sliders
  const maxX = Math.max(0, s.width - 1);
  const maxY = Math.max(0, s.height - 1);
  const maxZ = Math.max(0, s.length - 1);

  for (const el of [sliderMinY, sliderMaxY, sliderSingleY]) {
    el.min = '0';
    el.max = String(maxY);
  }
  sliderMinY.value = '0';
  sliderMaxY.value = String(maxY);
  sliderSingleY.value = String(maxY);

  sliderMinX.max = String(maxX);
  sliderMaxX.max = String(maxX);
  sliderMinX.value = '0';
  sliderMaxX.value = String(maxX);

  sliderMinZ.max = String(maxZ);
  sliderMaxZ.max = String(maxZ);
  sliderMinZ.value = '0';
  sliderMaxZ.value = String(maxZ);

  hideBlocksInput.value = '';
  singleLayerMode = false;
  document.getElementById('layer-mode-range')!.classList.add('btn-active');
  document.getElementById('layer-mode-single')!.classList.remove('btn-active');
  document.getElementById('range-layer-controls')!.classList.remove('hidden');
  document.getElementById('single-layer-controls')!.classList.add('hidden');
  updateSliceLabels();

  // Regions section
  const regSection = document.getElementById('regions-section')!;
  const regList = document.getElementById('regions-list')!;
  if (s.regions.length > 1) {
    regSection.classList.remove('hidden');
    regList.innerHTML = '';
    s.regions.forEach((r, idx) => {
      const row = document.createElement('label');
      row.style.display = 'flex';
      row.style.gap = '6px';
      row.style.marginBottom = '4px';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = r.enabled;
      cb.addEventListener('change', () => {
        engine?.setRegionEnabled(idx, cb.checked);
        renderMaterialsList();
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
}

function updateSliceLabels(): void {
  if (!engine) return;
  const sl = engine.getSlice();
  document.getElementById('val-min-y')!.textContent = String(sl.minY);
  document.getElementById('val-max-y')!.textContent = String(sl.maxY);
  document.getElementById('layer-single-label')!.textContent = `Y = ${sl.minY}`;
  document.getElementById('val-x-range')!.textContent = `${sl.minX}..${sl.maxX}`;
  document.getElementById('val-z-range')!.textContent = `${sl.minZ}..${sl.maxZ}`;
}

function makeItemSprite(itemId: string, damage = 0): HTMLElement {
  const span = document.createElement('span');
  span.className = 'sprite-16';
  if (assetsRef) {
    const [ix, iy] = resolveItemIconCoords(itemId, damage, assetsRef.itemsAtlas);
    span.style.backgroundImage = `url(${assetsRef.itemsImage.src})`;
    span.style.backgroundSize = `${assetsRef.itemsAtlas.width}px ${assetsRef.itemsAtlas.height}px`;
    span.style.backgroundPosition = `-${ix}px -${iy}px`;
  }
  return span;
}

function renderInventoriesList(): void {
  if (!currentLoaded) return;
  const q = invSearchEl.value.trim().toLowerCase();
  const invs = currentLoaded.inventories;
  invCountBadgeEl.textContent = String(invs.length);

  const filtered = q
    ? invs.filter(
        (inv) =>
          inv.title.toLowerCase().includes(q) ||
          inv.blockId.toLowerCase().includes(q) ||
          inv.items.some(
            (it) =>
              it.id.toLowerCase().includes(q) ||
              (it.customName && it.customName.toLowerCase().includes(q))
          )
      )
    : invs;

  invListEl.innerHTML = '';
  if (filtered.length === 0) {
    invListEl.innerHTML = '<div class="empty-state">No matching containers found in this schematic.</div>';
    return;
  }

  for (const inv of filtered) {
    const card = document.createElement('div');
    card.className = 'inv-card';

    const top = document.createElement('div');
    top.className = 'inv-card-top';
    const title = document.createElement('div');
    title.className = 'inv-card-title';
    title.textContent = inv.title;
    const ss = document.createElement('span');
    ss.className = `ss-pill ${inv.comparatorSignal > 0 ? 'active' : ''}`;
    ss.textContent = `SS ${inv.comparatorSignal}`;
    top.append(title, ss);

    const coords = document.createElement('div');
    coords.className = 'inv-card-coords';
    coords.textContent = `(${inv.position.join(', ')}) • ${inv.occupiedSlots}/${inv.slotCount} slots • ${inv.totalItems} items${inv.isEntity ? ' • Entity' : ''}`;

    const bar = document.createElement('div');
    bar.className = 'fill-bar';
    const inner = document.createElement('div');
    inner.className = 'fill-bar-inner';
    inner.style.width = `${Math.round(inv.fillRatio * 100)}%`;
    bar.appendChild(inner);

    const preview = document.createElement('div');
    preview.className = 'inv-preview-row';
    for (const item of inv.items.slice(0, 6)) {
      const chip = document.createElement('span');
      chip.className = 'mini-item';
      chip.title = `${item.customName || formatNiceName(item.id)} ×${item.count}`;
      chip.appendChild(makeItemSprite(item.id, item.damage));
      chip.appendChild(document.createTextNode(String(item.count)));
      preview.appendChild(chip);
    }
    if (inv.items.length > 6) {
      const more = document.createElement('span');
      more.className = 'inv-card-coords';
      more.textContent = `+${inv.items.length - 6} more`;
      preview.appendChild(more);
    }

    const actions = document.createElement('div');
    actions.className = 'btn-pair';
    const openBtn = document.createElement('button');
    openBtn.className = 'btn btn-sm btn-primary';
    openBtn.textContent = 'Open Inventory';
    openBtn.addEventListener('click', () => modal.open(inv));

    const focusBtn = document.createElement('button');
    focusBtn.className = 'btn btn-sm';
    focusBtn.textContent = 'Locate 3D';
    focusBtn.addEventListener('click', () => {
      engine?.focusPosition(inv.position[0], inv.position[1], inv.position[2], 7);
    });

    actions.append(openBtn, focusBtn);
    card.append(top, coords, bar, preview, actions);
    invListEl.appendChild(card);
  }
}

function renderMaterialsList(): void {
  if (!currentLoaded || !engine) return;
  const q = matSearchEl.value.trim().toLowerCase();
  const mats = computeMaterialList(currentLoaded.schematic, engine.getSlice());
  const filtered = q
    ? mats.filter((m) => m.variantLabel.toLowerCase().includes(q) || m.blockId.toLowerCase().includes(q))
    : mats;

  const total = filtered.reduce((acc, m) => acc + m.count, 0);
  matSummaryEl.textContent = `${filtered.length} types • ${total.toLocaleString()} blocks in active slice`;

  matListEl.innerHTML = '';
  for (const m of filtered) {
    const row = document.createElement('div');
    row.className = 'mat-row';
    const left = document.createElement('div');
    left.className = 'mat-left';
    left.appendChild(makeItemSprite(m.blockId, 0));
    const name = document.createElement('span');
    name.className = 'mat-name';
    name.textContent = m.variantLabel;
    name.title = m.key;
    left.appendChild(name);

    const cnt = document.createElement('span');
    cnt.className = 'mat-count';
    cnt.textContent = `${m.count.toLocaleString()} (${m.stacks})`;

    row.append(left, cnt);
    matListEl.appendChild(row);
  }
}

function renderInspector(info: HoverInfo | null): void {
  selectedInfo = info;
  if (!currentLoaded) return;
  const s = currentLoaded.schematic;

  const parts: string[] = [];
  if (info) {
    const propsRows = Object.entries(info.state.properties)
      .filter(([k]) => !k.startsWith('__'))
      .map(([k, v]) => `<div class="prop-key">${escapeHtml(k)}</div><div>${escapeHtml(v)}</div>`)
      .join('');

    const te = s.tileEntities.get(blockKey(info.x, info.y, info.z));
    parts.push(`
      <div class="section-block">
        <div class="row-between">
          <strong>${escapeHtml(formatNiceName(info.state.name))}</strong>
          <span class="inv-card-coords">(${info.x}, ${info.y}, ${info.z})</span>
        </div>
        <div class="inv-card-coords mt-6">${escapeHtml(info.state.name)}${
          info.state.legacyId !== undefined ? ` • Legacy ${info.state.legacyId}:${info.state.legacyData ?? 0}` : ''
        }</div>
        ${propsRows ? `<div class="prop-grid mt-8">${propsRows}</div>` : ''}
        ${
          info.inventory
            ? `<div class="mt-8"><button id="insp-open-inv" class="btn btn-sm btn-primary">Open ${escapeHtml(
                info.inventory.title
              )} (${info.inventory.totalItems} items, SS=${info.inventory.comparatorSignal})</button></div>`
            : ''
        }
        ${
          te
            ? `<div class="mt-8"><div class="label">TileEntity NBT (${escapeHtml(te.id)})</div><pre class="nbt-pre">${escapeHtml(
                JSON.stringify(te.raw, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)
              )}</pre></div>`
            : ''
        }
      </div>
    `);
  } else {
    parts.push(
      '<div class="empty-state">Click any block in 3D to inspect its 1.12.2 BlockState, metadata, and TileEntity NBT.</div>'
    );
  }

  if (currentLoaded.signs.length > 0) {
    const signRows = currentLoaded.signs
      .map(
        (sg) =>
          `<div class="mt-6"><span class="inv-card-coords">(${sg.position.join(', ')})</span>: ${escapeHtml(
            sg.lines.filter(Boolean).join(' / ')
          )}</div>`
      )
      .join('');
    parts.push(`<div class="section-block"><div class="label">Signs (${currentLoaded.signs.length})</div>${signRows}</div>`);
  }

  if (s.entities.length > 0) {
    const entRows = s.entities
      .map(
        (e) =>
          `<div class="mt-6"><strong>${escapeHtml(formatNiceName(e.id))}</strong> <span class="inv-card-coords">(${e.x.toFixed(1)}, ${e.y.toFixed(1)}, ${e.z.toFixed(1)})</span></div>`
      )
      .join('');
    parts.push(`<div class="section-block"><div class="label">Entities (${s.entities.length})</div>${entRows}</div>`);
  }

  inspectorContentEl.innerHTML = parts.join('');
  const openBtn = document.getElementById('insp-open-inv');
  if (openBtn && info?.inventory) {
    openBtn.addEventListener('click', () => modal.open(info.inventory!));
  }
}

function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  a.click();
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

function wireUI(): void {
  // File input
  const fileInput = document.getElementById('file-input') as HTMLInputElement;
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    const loaded = loadSchematicFromBytes(bytes, f.name);
    applyLoadedSchematic(loaded);
  });

  // Demo selector
  const demoSelect = document.getElementById('demo-select') as HTMLSelectElement;
  demoSelect.addEventListener('change', () => {
    if (demoSelect.value === 'litematic') {
      applyLoadedSchematic(loadSchematicFromBytes(buildDemo112LitematicBytes(), 'demo-1.12.2.litematic'));
    } else {
      applyLoadedSchematic(loadSchematicFromBytes(buildDemo112SchematicBytes(), 'demo-1.12.2-sorter.schematic'));
    }
  });

  // Drag & Drop anywhere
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
      applyLoadedSchematic(loadSchematicFromBytes(bytes, f.name));
    } catch (err) {
      alert(`Failed to load ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  // Camera presets
  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine?.setPreset(btn.dataset.preset as CameraPreset);
    });
  });

  btnOrtho.addEventListener('click', () => {
    if (!engine) return;
    const next = !engine.camera.ortho;
    engine.setCamera({ ortho: next });
    btnOrtho.classList.toggle('btn-active', next);
  });

  btnGrid.addEventListener('click', () => {
    if (!engine) return;
    const next = !engine.getOverlayOptions().showGrid;
    engine.setOverlayOptions({ showGrid: next });
    btnGrid.classList.toggle('btn-active', next);
  });

  btnAxes.addEventListener('click', () => {
    if (!engine) return;
    const next = !engine.getOverlayOptions().showAxes;
    engine.setOverlayOptions({ showAxes: next });
    btnAxes.classList.toggle('btn-active', next);
  });

  btnContainers.addEventListener('click', () => {
    if (!engine) return;
    const next = !engine.getOverlayOptions().highlightContainers;
    engine.setOverlayOptions({ highlightContainers: next });
    btnContainers.classList.toggle('btn-active', next);
  });

  btnRenderer.addEventListener('click', () => {
    if (!engine) return;
    const next: BackendMode = engine.backendMode === 'webgl' ? 'software2d' : 'webgl';
    const actual = engine.setBackendMode(next);
    updateBackendUI(actual, engine.webglFallbackReason);
  });

  document.getElementById('btn-shot')!.addEventListener('click', () => {
    if (!engine || !currentLoaded) return;
    downloadDataUrl(engine.capturePNG(), `${currentLoaded.schematic.name}.png`);
  });

  document.getElementById('btn-sheet')!.addEventListener('click', async () => {
    if (!engine || !currentLoaded) return;
    const url = await engine.captureContactSheet();
    downloadDataUrl(url, `${currentLoaded.schematic.name}-sheet.png`);
  });

  document.getElementById('btn-export-inv-png')!.addEventListener('click', () => {
    if (!currentLoaded || !assetsRef) return;
    const url = renderInventoriesSheetToDataUrl(currentLoaded.inventories, assetsRef);
    downloadDataUrl(url, `${currentLoaded.schematic.name}-inventories.png`);
  });

  document.getElementById('btn-toggle-sidebar')!.addEventListener('click', () => {
    document.getElementById('sidebar')!.classList.toggle('hidden');
  });

  // Tabs
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`)!.classList.add('active');
    });
  });

  invSearchEl.addEventListener('input', () => renderInventoriesList());
  matSearchEl.addEventListener('input', () => renderMaterialsList());

  document.getElementById('btn-export-csv')!.addEventListener('click', () => {
    if (!currentLoaded || !engine) return;
    const mats = computeMaterialList(currentLoaded.schematic, engine.getSlice());
    const csv = ['Block,ID,Count,Stacks', ...mats.map((m) => `"${m.variantLabel}","${m.blockId}",${m.count},"${m.stacks}"`)].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    downloadDataUrl(url, `${currentLoaded.schematic.name}-materials.csv`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // Layers controls
  const rangeBtn = document.getElementById('layer-mode-range')!;
  const singleBtn = document.getElementById('layer-mode-single')!;
  const rangeWrap = document.getElementById('range-layer-controls')!;
  const singleWrap = document.getElementById('single-layer-controls')!;

  const setSingleLayer = (y: number) => {
    if (!currentLoaded || !engine) return;
    const maxY = Math.max(0, currentLoaded.schematic.height - 1);
    const clamped = Math.max(0, Math.min(maxY, y));
    sliderSingleY.value = String(clamped);
    engine.setSlice({ minY: clamped, maxY: clamped });
    updateSliceLabels();
    renderMaterialsList();
  };

  rangeBtn.addEventListener('click', () => {
    singleLayerMode = false;
    rangeBtn.classList.add('btn-active');
    singleBtn.classList.remove('btn-active');
    rangeWrap.classList.remove('hidden');
    singleWrap.classList.add('hidden');
    engine?.setSlice({ minY: Number(sliderMinY.value), maxY: Number(sliderMaxY.value) });
    updateSliceLabels();
    renderMaterialsList();
  });

  singleBtn.addEventListener('click', () => {
    singleLayerMode = true;
    singleBtn.classList.add('btn-active');
    rangeBtn.classList.remove('btn-active');
    singleWrap.classList.remove('hidden');
    rangeWrap.classList.add('hidden');
    setSingleLayer(Number(sliderSingleY.value));
  });

  sliderSingleY.addEventListener('input', () => setSingleLayer(Number(sliderSingleY.value)));
  document.getElementById('layer-prev')!.addEventListener('click', () => setSingleLayer(Number(sliderSingleY.value) - 1));
  document.getElementById('layer-next')!.addEventListener('click', () => setSingleLayer(Number(sliderSingleY.value) + 1));

  const syncRanges = () => {
    if (!engine) return;
    const minY = Math.min(Number(sliderMinY.value), Number(sliderMaxY.value));
    const maxY = Math.max(Number(sliderMinY.value), Number(sliderMaxY.value));
    const minX = Math.min(Number(sliderMinX.value), Number(sliderMaxX.value));
    const maxX = Math.max(Number(sliderMinX.value), Number(sliderMaxX.value));
    const minZ = Math.min(Number(sliderMinZ.value), Number(sliderMaxZ.value));
    const maxZ = Math.max(Number(sliderMinZ.value), Number(sliderMaxZ.value));
    engine.setSlice(singleLayerMode ? { minX, maxX, minZ, maxZ } : { minX, maxX, minY, maxY, minZ, maxZ });
    updateSliceLabels();
    renderMaterialsList();
  };

  for (const s of [sliderMinY, sliderMaxY, sliderMinX, sliderMaxX, sliderMinZ, sliderMaxZ]) {
    s.addEventListener('input', syncRanges);
  }

  document.getElementById('btn-reset-slice')!.addEventListener('click', () => {
    if (!currentLoaded) return;
    applyLoadedSchematic(currentLoaded, 'iso-ne');
  });

  hideBlocksInput.addEventListener('input', () => {
    const items = hideBlocksInput.value
      .split(',')
      .map((x) => x.trim().toLowerCase())
      .filter(Boolean);
    engine?.setHiddenBlocks(items);
  });
}

async function init(): Promise<void> {
  const assets = await loadAssets112('./assets-1.12');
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
      onStatsChange: ({ quads, buildMs, backend }) => {
        if (!currentLoaded) return;
        const s = currentLoaded.schematic;
        schemMetaEl.textContent = `${s.width}×${s.height}×${s.length} • ${currentLoaded.nonAirBlocks.toLocaleString()} blocks • ${quads.toLocaleString()} quads (${buildMs}ms) • ${currentLoaded.inventories.length} containers • ${backend}`;
      },
      onHover: (info) => {
        if (!info) {
          hoverHudEl.classList.add('hidden');
          return;
        }
        hoverHudEl.classList.remove('hidden');
        const invHint = info.inventory
          ? `  •  📦 ${info.inventory.title} (${info.inventory.totalItems} items, SS=${info.inventory.comparatorSignal}) — Click to open`
          : '';
        hoverHudEl.textContent = `(${info.x}, ${info.y}, ${info.z})  ${stateKey(info.state)}${invHint}`;
      },
      onSelect: (info) => {
        renderInspector(info);
        if (info?.inventory) {
          modal.open(info.inventory);
        }
      },
    },
    preferredBackend
  );

  updateBackendUI(engine.backendMode, engine.webglFallbackReason);
  wireUI();

  // Load schematic from URL ?file=... or built-in 1.12 demo
  const fileUrl = params.get('file');
  const preset = (params.get('preset') as CameraPreset | null) ?? 'iso-ne';
  if (fileUrl) {
    const res = await fetch(fileUrl);
    const bytes = new Uint8Array(await res.arrayBuffer());
    applyLoadedSchematic(loadSchematicFromBytes(bytes, fileUrl.split('/').pop() || 'schematic'), preset);
  } else if (params.get('demo') === 'litematic') {
    applyLoadedSchematic(loadSchematicFromBytes(buildDemo112LitematicBytes(), 'demo-1.12.2.litematic'), preset);
  } else {
    applyLoadedSchematic(loadSchematicFromBytes(buildDemo112SchematicBytes(), 'demo-1.12.2-sorter.schematic'), preset);
  }

  if (params.get('ortho') === '1') {
    engine.setCamera({ ortho: true });
    btnOrtho.classList.add('btn-active');
  }
  if (params.get('highlightContainers') === '1') {
    engine.setOverlayOptions({ highlightContainers: true });
    btnContainers.classList.add('btn-active');
  }
  if (params.get('layer') !== null) {
    const y = Number(params.get('layer'));
    if (!Number.isNaN(y)) engine.setSlice({ minY: y, maxY: y });
  }
}

const readyPromise = init();

// Expose clean AI & headless browser automation API
window.__SCHEM_VIEWER__ = {
  ready: readyPromise,
  async loadBytes(data, fileName = 'schematic') {
    await readyPromise;
    const bytes = typeof data === 'string' ? decodeBase64(data) : data;
    const loaded = loadSchematicFromBytes(bytes, fileName);
    applyLoadedSchematic(loaded);
    return makeSummary(loaded);
  },
  loadDemo(kind = 'schematic') {
    const bytes = kind === 'litematic' ? buildDemo112LitematicBytes() : buildDemo112SchematicBytes();
    const loaded = loadSchematicFromBytes(bytes, kind === 'litematic' ? 'demo-1.12.2.litematic' : 'demo-1.12.2-sorter.schematic');
    applyLoadedSchematic(loaded);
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
  setPreset(preset) {
    engine!.setPreset(preset);
    engine!.renderNow();
  },
  setCamera(cfg) {
    engine!.setCamera(cfg);
    engine!.renderNow();
  },
  setSlice(partial) {
    engine!.setSlice(partial);
    updateSliceLabels();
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
    const inv = currentLoaded.inventories.find((i) => i.positions.some((p) => p[0] === x && p[1] === y && p[2] === z)) ?? null;
    return { x, y, z, state, tileEntity: te, inventory: inv };
  },
  capturePNG(opts) {
    return engine!.capturePNG(opts);
  },
  captureContactSheet(opts) {
    return engine!.captureContactSheet(opts);
  },
  captureInventoriesPNG(maxContainers = 12) {
    return renderInventoriesSheetToDataUrl(currentLoaded!.inventories, assetsRef!, maxContainers);
  },
};

void selectedInfo;
