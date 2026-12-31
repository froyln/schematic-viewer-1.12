import { calcComparatorSignal112, formatNiceName, type ContainerInventory, type ItemStack } from '../core';
import { resolveItemIconCoords, type LoadedAssets112 } from '../renderer/assets';

interface ModalViewFrame {
  title: string;
  subtitle: string;
  slotCount: number;
  items: ItemStack[];
  comparatorSignal: number;
}

/**
 * Interactive Minecraft 1.12.2 Inventory Modal with real 1.12 item icons,
 * hover tooltips (custom names, enchantments, lore, item ID + damage),
 * comparator signal strength display, and click-to-peek nested Shulker Boxes!
 */
export class InventoryModalController {
  private backdrop = document.getElementById('inv-modal-backdrop')!;
  private titleEl = document.getElementById('mc-inv-title')!;
  private metaEl = document.getElementById('mc-inv-meta')!;
  private ssEl = document.getElementById('mc-inv-ss')!;
  private gridEl = document.getElementById('mc-inv-grid')!;
  private footerEl = document.getElementById('mc-inv-footer')!;
  private backBtn = document.getElementById('mc-inv-back')!;
  private closeBtn = document.getElementById('mc-inv-close')!;
  private tooltipEl = document.getElementById('mc-tooltip')!;

  private stack: ModalViewFrame[] = [];
  private assets: LoadedAssets112 | null = null;

  constructor() {
    this.closeBtn.addEventListener('click', () => this.close());
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });
    this.backBtn.addEventListener('click', () => {
      if (this.stack.length > 1) {
        this.stack.pop();
        this.renderCurrent();
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.backdrop.classList.contains('hidden')) {
        this.close();
      }
    });
  }

  setAssets(assets: LoadedAssets112): void {
    this.assets = assets;
  }

  open(inv: ContainerInventory): void {
    this.stack = [
      {
        title: inv.title,
        subtitle: `${inv.blockId} at (${inv.position.join(', ')}) • ${inv.totalItems} items • ${inv.occupiedSlots}/${inv.slotCount} slots`,
        slotCount: inv.slotCount,
        items: inv.items,
        comparatorSignal: inv.comparatorSignal,
      },
    ];
    this.backdrop.classList.remove('hidden');
    this.renderCurrent();
  }

  close(): void {
    this.backdrop.classList.add('hidden');
    this.tooltipEl.classList.add('hidden');
    this.stack = [];
  }

  private renderCurrent(): void {
    const frame = this.stack[this.stack.length - 1];
    if (!frame || !this.assets) return;

    const breadcrumb = this.stack.map((f) => f.title).join(' › ');
    this.titleEl.textContent = breadcrumb;
    this.metaEl.textContent = frame.subtitle;
    this.ssEl.textContent = `SS ${frame.comparatorSignal}`;
    this.ssEl.classList.toggle('active', frame.comparatorSignal > 0);
    this.backBtn.classList.toggle('hidden', this.stack.length <= 1);

    const cols = frame.slotCount === 9 ? 3 : frame.slotCount <= 5 ? frame.slotCount : 9;
    this.gridEl.style.gridTemplateColumns = `repeat(${cols}, 42px)`;
    this.gridEl.innerHTML = '';

    const bySlot = new Map<number, ItemStack>();
    for (const it of frame.items) bySlot.set(it.slot, it);

    const { itemsAtlas, itemsImage } = this.assets;
    const atlasSrc = itemsImage.src;
    const scale = 2; // 16px -> 32px crisp nearest-neighbor

    for (let s = 0; s < frame.slotCount; s++) {
      const slotDiv = document.createElement('div');
      slotDiv.className = 'mc-slot';
      const item = bySlot.get(s);

      if (item) {
        const [ix, iy] = resolveItemIconCoords(item.id, item.damage, itemsAtlas);
        const icon = document.createElement('span');
        icon.className = 'sprite-32';
        icon.style.backgroundImage = `url(${atlasSrc})`;
        icon.style.backgroundSize = `${itemsAtlas.width * scale}px ${itemsAtlas.height * scale}px`;
        icon.style.backgroundPosition = `-${ix * scale}px -${iy * scale}px`;
        slotDiv.appendChild(icon);

        if (item.enchantments && item.enchantments.length > 0) {
          const glint = document.createElement('span');
          glint.className = 'mc-slot-ench-glint';
          slotDiv.appendChild(glint);
        }

        if (item.shulkerItems && item.shulkerItems.length > 0) {
          const dot = document.createElement('span');
          dot.className = 'mc-slot-shulker-dot';
          slotDiv.appendChild(dot);
          slotDiv.classList.add('clickable');
          slotDiv.addEventListener('click', () => {
            const subItems = item.shulkerItems ?? [];
            const total = subItems.reduce((a, b) => a + b.count, 0);
            const { signal } = calcComparatorSignal112(subItems, 27);
            this.stack.push({
              title: item.customName || formatNiceName(item.id),
              subtitle: `Nested Shulker Box (${item.id}) • ${total} items • ${subItems.length}/27 slots`,
              slotCount: 27,
              items: subItems,
              comparatorSignal: signal,
            });
            this.renderCurrent();
          });
        }

        if (item.count > 1) {
          const countEl = document.createElement('span');
          countEl.className = 'mc-slot-count';
          countEl.textContent = String(item.count);
          slotDiv.appendChild(countEl);
        }

        slotDiv.addEventListener('pointerenter', (e) => this.showTooltip(item, e.clientX, e.clientY));
        slotDiv.addEventListener('pointermove', (e) => this.moveTooltip(e.clientX, e.clientY));
        slotDiv.addEventListener('pointerleave', () => this.tooltipEl.classList.add('hidden'));
      }

      this.gridEl.appendChild(slotDiv);
    }

    const nestedCount = frame.items.filter((i) => i.shulkerItems && i.shulkerItems.length > 0).length;
    this.footerEl.textContent =
      nestedCount > 0
        ? `Tip: Click any Shulker Box with a purple marker (${nestedCount}) to inspect its nested contents.`
        : 'Hover any slot to inspect item ID, metadata, enchantments, and lore.';
  }

  private showTooltip(item: ItemStack, cx: number, cy: number): void {
    const baseName = formatNiceName(item.id);
    const lines: string[] = [];
    if (item.customName) {
      lines.push(`<div class="mc-tt-name mc-tt-custom">${escapeHtml(item.customName)}</div>`);
      lines.push(`<div class="mc-tt-id">${escapeHtml(baseName)}</div>`);
    } else {
      lines.push(`<div class="mc-tt-name">${escapeHtml(baseName)}</div>`);
    }
    if (item.potion) {
      lines.push(`<div class="mc-tt-ench">Potion: ${escapeHtml(item.potion)}</div>`);
    }
    if (item.enchantments) {
      for (const e of item.enchantments) {
        lines.push(`<div class="mc-tt-ench">${escapeHtml(e.name)} ${toRoman(e.level)}</div>`);
      }
    }
    if (item.lore) {
      for (const l of item.lore) {
        lines.push(`<div class="mc-tt-lore">${escapeHtml(l)}</div>`);
      }
    }
    if (item.shulkerItems && item.shulkerItems.length > 0) {
      lines.push(
        `<div class="mc-tt-hint">Contains ${item.shulkerItems.length} stack(s) — Click to open!</div>`
      );
    }
    lines.push(
      `<div class="mc-tt-id">${escapeHtml(item.id)}${item.damage ? `:${item.damage}` : ''} • Count: ${item.count} • Slot ${item.slot}</div>`
    );

    this.tooltipEl.innerHTML = lines.join('');
    this.tooltipEl.classList.remove('hidden');
    this.moveTooltip(cx, cy);
  }

  private moveTooltip(cx: number, cy: number): void {
    const pad = 14;
    const w = this.tooltipEl.offsetWidth || 220;
    const h = this.tooltipEl.offsetHeight || 80;
    const x = Math.min(window.innerWidth - w - 10, cx + pad);
    const y = Math.min(window.innerHeight - h - 10, cy + pad);
    this.tooltipEl.style.left = `${Math.max(8, x)}px`;
    this.tooltipEl.style.top = `${Math.max(8, y)}px`;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}

function toRoman(n: number): string {
  const map: Array<[number, string]> = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let rem = Math.max(1, n);
  let out = '';
  for (const [v, sym] of map) {
    while (rem >= v) {
      out += sym;
      rem -= v;
    }
  }
  return out;
}
