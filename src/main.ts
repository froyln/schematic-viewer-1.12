import {
  blockKey,
  buildDemo112LitematicBytes,
  buildDemo112SchematicBytes,
  computeMaterialList,
  defaultSliceBounds,
  formatNiceName,
  getBlockAt,
  loadSchematicFromBytes,
  shortName,
  voxelIndex,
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
    selectedPos?: [number, number, number] | null;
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

const DEFAULT_HINT =
  'Drag to orbit, right-drag to pan, scroll to zoom, WASD to fly. Click any container to view inventory.';
const INV_PAGE_SIZE = 80;

const params = new URLSearchParams(window.location.search);
const isHeadless = params.get('headless') === '1';
if (isHeadless) {
  document.getElementById('app')?.classList.add('headless');
}

const modal = new InventoryModalController();
let engine: SchematicViewerEngine | null = null;
let assetsRef: LoadedAssets112 | null = null;
let currentLoaded: LoadedSchematic | null = null;
let layerMode: 'range' | 'below' | 'single' = 'range';
let invFilledOnly = false;
let invVisibleLimit = INV_PAGE_SIZE;
let highlightedMaterialKey: string | null = null;

// DOM refs
const viewportEl = document.getElementById('viewport')!;
const demoSelectEl = document.getElementById('demo-select') as HTMLSelectElement;
const schemTitleEl = document.getElementById('schem-title')!;
const schemDimsEl = document.getElementById('schem-dims')!;
const renderStatsEl = document.getElementById('render-stats')!;
const fallbackBannerEl = document.getElementById('fallback-banner')!;
const fallbackTextEl = document.getElementById('fallback-text')!;
const hoverReadoutEl = document.getElementById('hover-readout')!;
const dropOverlayEl = document.getElementById('drop-overlay')!;
const compassRingEl = document.getElementById('compass-ring')!;
const compassLabelEl = document.getElementById('compass-label')!;
const blockSelDotEl = document.getElementById('block-sel-dot')!;
const invCountBadgeEl = document.getElementById('inv-count-badge')!;
const invSummaryEl = document.getElementById('inv-summary')!;
const invListEl = document.getElementById('inv-list')!;
const invSearchEl = document.getElementById('inv-search') as HTMLInputElement;
const btnInvNonEmpty = document.getElementById('btn-inv-nonempty')!;
const matListEl = document.getElementById('mat-list')!;
const matSearchEl = document.getElementById('mat-search') as HTMLInputElement;
const matSummaryEl = document.getElementById('mat-summary')!;
const inspectorContentEl = document.getElementById('inspector-content')!;
const shortcutsPopoverEl = document.getElementById('shortcuts-popover')!;
const btnShortcuts = document.getElementById('btn-shortcuts')!;

const btnModeWebgl = document.getElementById('btn-mode-webgl')!;
const btnMode2d = document.getElementById('btn-mode-2d')!;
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

function showNotice(msg: string): void {
  fallbackTextEl.textContent = msg;
  fallbackBannerEl.classList.remove('hidden');
}

function updateBackendUI(mode: BackendMode, fallbackReason?: string): void {
  btnModeWebgl.classList.toggle('active', mode === 'webgl');
  btnMode2d.classList.toggle('active', mode === 'software2d');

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
  // At yaw=0 camera is South looking North (-Z up, +X right); at yaw=+90deg camera is East looking West (-X up, -Z right) -> rotate(+deg)
  const deg = (yawRad * 180) / Math.PI;
  compassRingEl.style.transform = `rotate(${deg.toFixed(1)}deg)`;
  const norm = (((deg % 360) + 360) % 360);
  const dirs = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
  compassLabelEl.textContent = dirs[Math.round(norm / 45) % 8];
}

function activateTab(tabName: 'inventories' | 'layers' | 'materials' | 'inspector'): void {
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

function syncSlidersToSlice(slice: SliceBounds): void {
  sliderMinY.value = String(slice.minY);
  sliderMaxY.value = String(slice.maxY);
  sliderSingleY.value = String(slice.maxY);
  sliderMinX.value = String(slice.minX);
  sliderMaxX.value = String(slice.maxX);
  sliderMinZ.value = String(slice.minZ);
  sliderMaxZ.value = String(slice.maxZ);
  updateSliceLabels();
}

function applyLoadedSchematic(loaded: LoadedSchematic, preset: CameraPreset = 'iso-ne', demoValue?: '' | 'schematic' | 'litematic'): void {
  currentLoaded = loaded;
  highlightedMaterialKey = null;
  invVisibleLimit = INV_PAGE_SIZE;
  // Reset search & filter state so switching schematics never shows an unexpectedly empty list
  invSearchEl.value = '';
  matSearchEl.value = '';
  invFilledOnly = false;
  btnInvNonEmpty.classList.remove('active');
  btnInvNonEmpty.setAttribute('aria-pressed', 'false');
  if (demoValue !== undefined) {
    demoSelectEl.value = demoValue;
  }
  engine?.setLoadedSchematic(loaded, preset);

  const s = loaded.schematic;
  schemTitleEl.textContent = s.name;
  schemDimsEl.textContent = `${s.width}×${s.height}×${s.length}`;
  hoverReadoutEl.textContent = DEFAULT_HINT;
  blockSelDotEl.classList.add('hidden');

  const maxX = Math.max(0, s.width - 1);
  const maxY = Math.max(0, s.height - 1);
  const maxZ = Math.max(0, s.length - 1);

  for (const el of [sliderMinY, sliderMaxY, sliderSingleY]) {
    el.min = '0';
    el.max = String(maxY);
  }
  sliderMinX.max = String(maxX);
  sliderMaxX.max = String(maxX);
  sliderMinZ.max = String(maxZ);
  sliderMaxZ.max = String(maxZ);

  hideBlocksInput.value = '';
  document.querySelectorAll('.chip-btn').forEach((b) => b.classList.remove('active'));
  setLayerMode('range', false);
  syncSlidersToSlice(defaultSliceBounds(s));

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
}

function setLayerMode(mode: 'range' | 'below' | 'single', applySlice = true): void {
  layerMode = mode;
  document.getElementById('layer-mode-range')!.classList.toggle('active', mode === 'range');
  document.getElementById('layer-mode-below')!.classList.toggle('active', mode === 'below');
  document.getElementById('layer-mode-single')!.classList.toggle('active', mode === 'single');
  document.getElementById('range-layer-controls')!.classList.toggle('hidden', mode !== 'range');
  document.getElementById('single-layer-controls')!.classList.toggle('hidden', mode === 'range');

  if (!applySlice || !engine || !currentLoaded) return;
  const y = Number(sliderSingleY.value);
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
      engine?.focusPosition(inv.position[0], inv.position[1], inv.position[2], 7);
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

function highlightMaterialIn3D(matKey: string | null): void {
  highlightedMaterialKey = matKey;
  if (!currentLoaded || !engine || !matKey) {
    engine?.setOverlayOptions({ customHighlights: [] });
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
  const [targetBlock, targetSub] = matKey.split(':').length === 3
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
  }
  engine.setOverlayOptions({ customHighlights: positions });
  renderMaterialsList();
}

function renderMaterialsList(): void {
  if (!currentLoaded || !engine) return;
  const q = matSearchEl.value.trim().toLowerCase();
  const mats = computeMaterialList(currentLoaded.schematic, engine.getSlice());
  const filtered = q
    ? mats.filter((m) => m.variantLabel.toLowerCase().includes(q) || m.blockId.toLowerCase().includes(q))
    : mats;

  const total = filtered.reduce((acc, m) => acc + m.count, 0);
  matSummaryEl.innerHTML = '';
  const sumSpan = document.createElement('span');
  sumSpan.textContent = `${filtered.length} types, ${total.toLocaleString()} blocks in slice`;
  matSummaryEl.appendChild(sumSpan);

  if (highlightedMaterialKey) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'link-btn';
    clearBtn.textContent = 'Clear 3D highlight';
    clearBtn.addEventListener('click', () => highlightMaterialIn3D(null));
    matSummaryEl.appendChild(clearBtn);
  }

  matListEl.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const m of filtered) {
    const row = document.createElement('div');
    row.className = `mat-row${highlightedMaterialKey === m.key ? ' highlighted' : ''}`;
    row.title = 'Click to highlight in 3D';
    row.addEventListener('click', () => {
      highlightMaterialIn3D(highlightedMaterialKey === m.key ? null : m.key);
    });

    const left = document.createElement('div');
    left.className = 'mat-left';
    left.appendChild(makeItemSprite(m.iconItemId, m.iconDamage));
    const name = document.createElement('span');
    name.className = 'mat-name';
    name.textContent = m.variantLabel;
    left.appendChild(name);

    const cnt = document.createElement('span');
    cnt.className = 'mat-count';
    cnt.textContent = m.stacks ? `${m.count.toLocaleString()} (${m.stacks})` : m.count.toLocaleString();

    row.append(left, cnt);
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
      '<div class="empty-note">Select any block in the viewport to inspect its 1.12.2 state and TileEntity NBT.</div>'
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
      if (sg) engine?.focusPosition(sg.position[0], sg.position[1], sg.position[2], 7);
    });
  });
  inspectorContentEl.querySelectorAll<HTMLButtonElement>('[data-focus-entity]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ent = currentLoaded?.schematic.entities[Number(btn.dataset.focusEntity)];
      if (ent) engine?.focusPosition(ent.x, ent.y, ent.z, 7);
    });
  });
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

function wireUI(): void {
  const fileInput = document.getElementById('file-input') as HTMLInputElement;
  document.getElementById('btn-open-file')!.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    if (!f) return;
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      applyLoadedSchematic(loadSchematicFromBytes(bytes, f.name), 'iso-ne', '');
    } catch (err) {
      showNotice(`Could not open ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      fileInput.value = '';
    }
  });

  demoSelectEl.addEventListener('change', () => {
    if (demoSelectEl.value === 'litematic') {
      applyLoadedSchematic(loadSchematicFromBytes(buildDemo112LitematicBytes(), 'demo-1.12.2.litematic'), 'iso-ne', 'litematic');
    } else if (demoSelectEl.value === 'schematic') {
      applyLoadedSchematic(loadSchematicFromBytes(buildDemo112SchematicBytes(), 'demo-1.12.2-sorter.schematic'), 'iso-ne', 'schematic');
    }
  });

  document.getElementById('fallback-dismiss')!.addEventListener('click', () => {
    fallbackBannerEl.classList.add('hidden');
  });

  document.getElementById('compass-widget')!.addEventListener('click', () => {
    engine?.setPreset('iso-ne');
  });

  const toggleShortcuts = (force?: boolean) => {
    const show = force ?? shortcutsPopoverEl.classList.contains('hidden');
    shortcutsPopoverEl.classList.toggle('hidden', !show);
    btnShortcuts.classList.toggle('active', show);
    btnShortcuts.setAttribute('aria-expanded', String(show));
  };
  btnShortcuts.addEventListener('click', () => toggleShortcuts());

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
      applyLoadedSchematic(loadSchematicFromBytes(bytes, f.name), 'iso-ne', '');
    } catch (err) {
      showNotice(`Could not read ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      engine?.setPreset(btn.dataset.preset as CameraPreset);
    });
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

  btnModeWebgl.addEventListener('click', () => {
    if (!engine) return;
    const actual = engine.setBackendMode('webgl');
    updateBackendUI(actual, engine.webglFallbackReason);
  });

  btnMode2d.addEventListener('click', () => {
    if (!engine) return;
    const actual = engine.setBackendMode('software2d');
    updateBackendUI(actual, undefined);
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

  const toggleSidebarBtn = document.getElementById('btn-toggle-sidebar')!;
  toggleSidebarBtn.addEventListener('click', () => {
    const sb = document.getElementById('sidebar')!;
    const hidden = sb.classList.toggle('hidden');
    toggleSidebarBtn.setAttribute('aria-pressed', String(!hidden));
  });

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

  document.getElementById('btn-export-csv')!.addEventListener('click', () => {
    if (!currentLoaded || !engine) return;
    const mats = computeMaterialList(currentLoaded.schematic, engine.getSlice());
    const csv = ['Block,ID,Count,Stacks', ...mats.map((m) => `"${m.variantLabel}","${m.blockId}",${m.count},"${m.stacks}"`)].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    downloadDataUrl(url, `${currentLoaded.schematic.name}-materials.csv`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // 3-way vertical layer mode: Range | Below | Single
  const setSteppedY = (y: number) => {
    if (!currentLoaded || !engine) return;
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

  // Builder keyboard shortcuts (inactive while typing or when modal is open)
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (modal.isOpen()) return;
    if (e.key === 'Escape' && !shortcutsPopoverEl.classList.contains('hidden')) {
      toggleShortcuts(false);
      return;
    }
    if (e.key === '?') {
      toggleShortcuts();
    } else if (e.key === '[' || e.key === ']') {
      if (layerMode === 'range') {
        setLayerMode('single', false);
      }
      setSteppedY(Number(sliderSingleY.value) + (e.key === ']' ? 1 : -1));
    } else if (e.key === '1') {
      engine?.setPreset('iso-ne');
    } else if (e.key === '2') {
      engine?.setPreset('iso-sw');
    } else if (e.key === '3') {
      engine?.setPreset('front');
    } else if (e.key === '4') {
      engine?.setPreset('top');
    } else if (e.key === 'r' || e.key === 'R') {
      engine?.setPreset('iso-ne');
    } else if (e.key === 'o' || e.key === 'O') {
      btnOrtho.click();
    } else if (e.key === 'g' || e.key === 'G') {
      btnGrid.click();
    } else if (e.key === 'c' || e.key === 'C') {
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
    engine.setSlice(layerMode === 'range' ? { minX, maxX, minY, maxY, minZ, maxZ } : { minX, maxX, minZ, maxZ });
    updateSliceLabels();
    refreshMaterialHighlightAndList();
  };

  for (const s of [sliderMinY, sliderMaxY, sliderMinX, sliderMaxX, sliderMinZ, sliderMaxZ]) {
    s.addEventListener('input', syncRanges);
  }

  // Non-destructive Reset bounds: ONLY resets slice bounds without touching camera, hidden filters, or selection
  document.getElementById('btn-reset-slice')!.addEventListener('click', () => {
    if (!currentLoaded || !engine) return;
    const full = defaultSliceBounds(currentLoaded.schematic);
    setLayerMode('range', false);
    engine.setSlice(full);
    syncSlidersToSlice(full);
    refreshMaterialHighlightAndList();
  });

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
      onCameraChange: (yaw) => updateCompass(yaw),
      isInputBlocked: () => modal.isOpen(),
      onStatsChange: ({ quads, visibleBlocks, buildMs, backend }) => {
        if (!currentLoaded) return;
        const total = currentLoaded.nonAirBlocks;
        const blockStr =
          visibleBlocks < total
            ? `${visibleBlocks.toLocaleString()} / ${total.toLocaleString()} blocks`
            : `${total.toLocaleString()} blocks`;
        renderStatsEl.textContent = `${blockStr}  ${quads.toLocaleString()} quads  ${buildMs} ms  ${backend === 'webgl' ? 'WebGL' : 'Software 2D'}`;
      },
      onHover: (info) => {
        if (!info) {
          hoverReadoutEl.textContent = DEFAULT_HINT;
          return;
        }
        const invCue = info.inventory
          ? `<span class="inv-cue">${escapeHtml(info.inventory.title)} (SS ${info.inventory.comparatorSignal}, click to open)</span>`
          : info.signText
            ? `<span class="inv-cue">"${escapeHtml(info.signText)}"</span>`
            : '';
        hoverReadoutEl.innerHTML = `<span class="coord-val">${info.x}, ${info.y}, ${info.z}</span>${escapeHtml(
          formatDisplayState(info.state)
        )}${invCue}`;
      },
      onSelect: (info) => {
        renderInspector(info);
        if (info?.inventory) {
          modal.open(info.inventory);
        } else if (info) {
          activateTab('inspector');
        }
      },
    },
    preferredBackend
  );

  updateBackendUI(engine.backendMode, engine.webglFallbackReason);
  wireUI();

  // Start inspector drawer collapsed on narrow mobile viewports so the 3D stage is unobstructed
  if (!isHeadless && window.innerWidth <= 680) {
    document.getElementById('sidebar')!.classList.add('hidden');
    document.getElementById('btn-toggle-sidebar')!.setAttribute('aria-pressed', 'false');
  }

  const fileUrl = params.get('file');
  const preset = (params.get('preset') as CameraPreset | null) ?? 'iso-ne';
  if (fileUrl) {
    const res = await fetch(fileUrl);
    const bytes = new Uint8Array(await res.arrayBuffer());
    applyLoadedSchematic(loadSchematicFromBytes(bytes, fileUrl.split('/').pop() || 'schematic'), preset, '');
  } else if (params.get('demo') === 'litematic') {
    applyLoadedSchematic(loadSchematicFromBytes(buildDemo112LitematicBytes(), 'demo-1.12.2.litematic'), preset, 'litematic');
  } else {
    applyLoadedSchematic(loadSchematicFromBytes(buildDemo112SchematicBytes(), 'demo-1.12.2-sorter.schematic'), preset, 'schematic');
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
    applyLoadedSchematic(loaded, 'iso-ne', '');
    return makeSummary(loaded);
  },
  loadDemo(kind = 'schematic') {
    const bytes = kind === 'litematic' ? buildDemo112LitematicBytes() : buildDemo112SchematicBytes();
    const loaded = loadSchematicFromBytes(
      bytes,
      kind === 'litematic' ? 'demo-1.12.2.litematic' : 'demo-1.12.2-sorter.schematic'
    );
    applyLoadedSchematic(loaded, 'iso-ne', kind);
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
  captureInventoriesPNG(maxContainers = 12) {
    return renderInventoriesSheetToDataUrl(currentLoaded!.inventories, assetsRef!, maxContainers);
  },
};
