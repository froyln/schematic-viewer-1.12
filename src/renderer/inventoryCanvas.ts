import type { ContainerInventory, ItemStack } from '../core';
import { resolveItemIconCoords, type LoadedAssets112 } from './assets';

/**
 * Renders an authentic Minecraft-style visual PNG sheet of one or more container inventories
 * (slot grids, real 1.12.2 item icons, stack counts, custom names, coordinates, and comparator SS!).
 * Used both for the Web UI "Export Inventory PNG" and the AI CLI `render-inventories` command!
 */
export function renderInventoriesSheetToDataUrl(
  inventories: ContainerInventory[],
  assets: LoadedAssets112,
  maxContainers = 12
): string {
  // Prioritize populated containers so visual inventory sheets show items first
  const ordered = [...inventories].sort((a, b) => Number(b.totalItems > 0) - Number(a.totalItems > 0));
  const list = ordered.slice(0, maxContainers);
  const SLOT = 40;
  const PAD = 16;
  const CARD_W = 9 * SLOT + PAD * 2;

  const cardHeights = list.map((inv) => {
    const rows = inv.slotCount <= 5 ? 1 : inv.slotCount <= 9 ? 3 : Math.ceil(inv.slotCount / 9);
    return 54 + rows * SLOT + PAD;
  });

  const cols = list.length <= 1 ? 1 : 2;
  const colHeights = new Array<number>(cols).fill(48);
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

  const canvasW = cols * (CARD_W + PAD) + PAD;
  const canvasH = Math.max(120, Math.max(...colHeights) + PAD);

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  // Background
  ctx.fillStyle = '#0f141e';
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Header
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 16px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`Container Inventories (${list.length}/${inventories.length})`, PAD, 30);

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
  // Minecraft-inspired container panel
  ctx.fillStyle = '#c6c6c6';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  ctx.strokeStyle = '#555555';
  ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);

  // Title & coords & comparator signal
  ctx.fillStyle = '#1e1e1e';
  ctx.font = 'bold 14px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(inv.title, x + pad, y + 22);

  ctx.fillStyle = '#404040';
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  const posStr = `(${inv.position.join(', ')})  ${inv.totalItems} items  SS=${inv.comparatorSignal}`;
  ctx.fillText(posStr, x + pad, y + 40);

  // Comparator badge
  const badgeW = 48;
  ctx.fillStyle = inv.comparatorSignal > 0 ? '#b91c1c' : '#475569';
  ctx.fillRect(x + w - pad - badgeW, y + 12, badgeW, 20);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`SS ${inv.comparatorSignal}`, x + w - pad - badgeW + 7, y + 26);

  const bySlot = new Map<number, ItemStack>();
  for (const item of inv.items) bySlot.set(item.slot, item);

  const gridCols = inv.slotCount === 9 ? 3 : inv.slotCount <= 5 ? inv.slotCount : 9;
  const startX = x + pad + (inv.slotCount === 9 ? slotSize * 3 : inv.slotCount <= 5 ? Math.floor(((9 - gridCols) * slotSize) / 2) : 0);
  const startY = y + 50;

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

    const [ix, iy] = resolveItemIconCoords(stack.id, stack.damage, assets.itemsAtlas);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(assets.itemsImage, ix, iy, 16, 16, sx + 4, sy + 4, slotSize - 10, slotSize - 10);

    // Nested shulker indicator dot
    if (stack.shulkerItems && stack.shulkerItems.length > 0) {
      ctx.fillStyle = '#a855f7';
      ctx.fillRect(sx + 4, sy + 4, 6, 6);
    }

    // Stack count
    if (stack.count > 1) {
      const txt = String(stack.count);
      ctx.font = 'bold 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = '#1f1f1f';
      ctx.fillText(txt, sx + slotSize - tw - 4, sy + slotSize - 5);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(txt, sx + slotSize - tw - 5, sy + slotSize - 6);
    }
  }
}
