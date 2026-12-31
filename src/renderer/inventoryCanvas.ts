import type { ContainerInventory, ItemStack } from '../core';
import { resolveItemIconCoords, type LoadedAssets112 } from './assets';

export interface InventorySheetOptions {
  /** Include empty containers too (default: false when filled containers exist) */
  includeEmpty?: boolean;
  /** Optional cap on rendered containers (default: all matching up to 48) */
  maxContainers?: number;
  /** Optional title prefix */
  schematicName?: string;
}

/**
 * Renders an authentic Minecraft-style visual PNG sheet of container inventories
 * (slot grids, real 1.12.2 item icons, enchant glint, stack counts, custom names,
 * coordinates, and comparator SS!).
 */
export function renderInventoriesSheetToDataUrl(
  inventories: ContainerInventory[],
  assets: LoadedAssets112,
  maxOrOpts: number | InventorySheetOptions = {}
): string {
  const opts: InventorySheetOptions =
    typeof maxOrOpts === 'number' ? { maxContainers: maxOrOpts } : maxOrOpts;
  const filled = inventories.filter((i) => i.totalItems > 0);
  const baseList =
    opts.includeEmpty || filled.length === 0
      ? [...inventories].sort((a, b) => Number(b.totalItems > 0) - Number(a.totalItems > 0) || b.totalItems - a.totalItems)
      : [...filled].sort((a, b) => b.totalItems - a.totalItems);

  const cap = opts.maxContainers ?? 48;
  const list = baseList.slice(0, cap);

  const SLOT = 42;
  const PAD = 18;
  const CARD_W = 9 * SLOT + PAD * 2;
  const HEADER_H = 56;

  const cardHeights = list.map((inv) => {
    const rows = inv.slotCount <= 5 ? 1 : inv.slotCount <= 9 ? 3 : Math.ceil(inv.slotCount / 9);
    return 56 + rows * SLOT + PAD;
  });

  const cols = list.length <= 1 ? 1 : list.length >= 9 ? 3 : 2;
  const colHeights = new Array<number>(cols).fill(HEADER_H);
  const placements: Array<{ inv: ContainerInventory; x: number; y: number; h: number }> = [];

  for (let i = 0; i < list.length; i++) {
    let bestCol = 0;
    for (let c = 1; c < cols; c++) {
      if (colHeights[c] < colHeights[bestCol]) bestCol = c;
    }
    const h = cardHeights[i];
    placements.push({
      inv: list[i],
      x: PAD + bestCol * (CARD_W + PAD),
      y: colHeights[bestCol],
      h,
    });
    colHeights[bestCol] += h + PAD;
  }

  const canvasW = Math.max(460, cols * (CARD_W + PAD) + PAD);
  const canvasH = Math.max(140, Math.max(...colHeights) + PAD);

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  // Obsidian studio backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, canvasH);
  bg.addColorStop(0, '#161920');
  bg.addColorStop(1, '#111317');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Header
  ctx.fillStyle = '#ecebe6';
  ctx.font = 'bold 16px "IBM Plex Sans", -apple-system, sans-serif';
  const titlePrefix = opts.schematicName ? `${opts.schematicName} — ` : '';
  const summaryLabel =
    !opts.includeEmpty && filled.length > 0
      ? `${list.length} Filled Containers (${inventories.length} total)`
      : `Container Inventories (${list.length} of ${inventories.length})`;
  ctx.fillText(`${titlePrefix}${summaryLabel}`, PAD, 34);

  ctx.fillStyle = '#8b929e';
  ctx.font = '12px "IBM Plex Mono", ui-monospace, monospace';
  const badge = 'MC 1.12.2 · schem112';
  const bw = ctx.measureText(badge).width;
  ctx.fillText(badge, canvasW - PAD - bw, 34);

  for (const p of placements) {
    drawInventoryCard(ctx, p.inv, p.x, p.y, CARD_W, p.h, SLOT, PAD, assets);
  }

  return canvas.toDataURL('image/png');
}

function drawInventoryCard(
  ctx: CanvasRenderingContext2D,
  inv: ContainerInventory,
  x: number,
  y: number,
  w: number,
  h: number,
  slotSize: number,
  pad: number,
  assets: LoadedAssets112
): void {
  // Authentic Minecraft 1.12 container panel
  ctx.fillStyle = '#c6c6c6';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#141414';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x + 2, y + 2, w - 4, 2);
  ctx.fillRect(x + 2, y + 2, 2, h - 4);
  ctx.fillStyle = '#555555';
  ctx.fillRect(x + 2, y + h - 4, w - 4, 2);
  ctx.fillRect(x + w - 4, y + 2, 2, h - 4);

  // Title & coords & comparator signal
  ctx.fillStyle = '#1e1e1e';
  ctx.font = 'bold 14px "IBM Plex Sans", -apple-system, sans-serif';
  ctx.fillText(inv.title, x + pad, y + 24);

  ctx.fillStyle = '#4a4a4a';
  ctx.font = '11px "IBM Plex Mono", ui-monospace, monospace';
  const posStr = `(${inv.position.join(', ')})  ·  ${inv.totalItems} items  ·  ${inv.occupiedSlots}/${inv.slotCount} slots`;
  ctx.fillText(posStr, x + pad, y + 41);

  // Comparator badge
  const badgeW = 50;
  ctx.fillStyle = inv.comparatorSignal > 0 ? '#b91c1c' : '#575d66';
  ctx.fillRect(x + w - pad - badgeW, y + 13, badgeW, 20);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 11px "IBM Plex Mono", ui-monospace, monospace';
  ctx.fillText(`SS ${inv.comparatorSignal}`, x + w - pad - badgeW + 8, y + 27);

  const bySlot = new Map<number, ItemStack>();
  for (const item of inv.items) bySlot.set(item.slot, item);

  const gridCols = inv.slotCount === 9 ? 3 : inv.slotCount <= 5 ? inv.slotCount : 9;
  const startX =
    x +
    pad +
    (inv.slotCount === 9
      ? slotSize * 3
      : inv.slotCount <= 5
        ? Math.floor(((9 - gridCols) * slotSize) / 2)
        : 0);
  const startY = y + 52;

  for (let s = 0; s < inv.slotCount; s++) {
    const col = s % gridCols;
    const row = Math.floor(s / gridCols);
    const sx = startX + col * slotSize;
    const sy = startY + row * slotSize;

    // Inset Minecraft slot box
    ctx.fillStyle = '#8b8b8b';
    ctx.fillRect(sx, sy, slotSize - 2, slotSize - 2);
    ctx.fillStyle = '#373737';
    ctx.fillRect(sx, sy, slotSize - 2, 2);
    ctx.fillRect(sx, sy, 2, slotSize - 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(sx, sy + slotSize - 4, slotSize - 2, 2);
    ctx.fillRect(sx + slotSize - 4, sy, 2, slotSize - 2);

    const stack = bySlot.get(s);
    if (!stack) continue;

    // Enchantment glint aura behind item
    if (stack.enchantments && stack.enchantments.length > 0) {
      const grad = ctx.createRadialGradient(
        sx + slotSize * 0.5,
        sy + slotSize * 0.5,
        2,
        sx + slotSize * 0.5,
        sy + slotSize * 0.5,
        slotSize * 0.45
      );
      grad.addColorStop(0, 'rgba(168, 85, 247, 0.52)');
      grad.addColorStop(1, 'rgba(168, 85, 247, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(sx + 2, sy + 2, slotSize - 6, slotSize - 6);
    }

    const [ix, iy] = resolveItemIconCoords(stack.id, stack.damage, assets.itemsAtlas);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(assets.itemsImage, ix, iy, 16, 16, sx + 4, sy + 4, slotSize - 10, slotSize - 10);

    // Subtle enchant highlight wash over icon
    if (stack.enchantments && stack.enchantments.length > 0) {
      ctx.fillStyle = 'rgba(192, 132, 252, 0.18)';
      ctx.fillRect(sx + 4, sy + 4, slotSize - 10, slotSize - 10);
    }

    // Nested shulker indicator dot
    if (stack.shulkerItems && stack.shulkerItems.length > 0) {
      ctx.fillStyle = '#7e22ce';
      ctx.fillRect(sx + 4, sy + 4, 7, 7);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 4.5, sy + 4.5, 6, 6);
    }

    // Stack count
    if (stack.count > 1) {
      const txt = String(stack.count);
      ctx.font = 'bold 12px "IBM Plex Mono", ui-monospace, monospace';
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = '#181818';
      ctx.fillText(txt, sx + slotSize - tw - 4, sy + slotSize - 5);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(txt, sx + slotSize - tw - 5, sy + slotSize - 6);
    }
  }
}
