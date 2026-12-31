import { calcComparatorSignal112, formatNiceName, type ContainerInventory, type ItemStack } from '../core';
import { resolveItemIconCoords, type LoadedAssets112 } from '../renderer/assets';

interface ModalViewFrame {
  title: string;
  subtitle: string;
  kind: ContainerInventory['kind'];
  slotCount: number;
  items: ItemStack[];
  comparatorSignal: number;
}

const SLOT_ROLE_LABELS: Partial<Record<ContainerInventory['kind'], string[]>> = {
  furnace: ['Input', 'Fuel', 'Output'],
  brewing_stand: ['Bot 1', 'Bot 2', 'Bot 3', 'Ingred', 'Blaze'],
};

/**
 * Interactive Minecraft 1.12.2 Inventory Modal with real 1.12 item icons,
 * hover tooltips, comparator signal strength, keyboard navigation,
 * Escape-to-step-back nested Shulker Box peeking, and furnace/brewing slot labels.
 */
export class InventoryModalController {
  private backdrop = document.getElementById('inv-modal-backdrop')!;
  private titleEl = document.getElementById('mc-inv-title')!;
  private metaEl = document.getElementById('mc-inv-meta')!;
  private ssEl = document.getElementById('mc-inv-ss')!;
  private labelsEl = document.getElementById('mc-inv-slot-labels')!;
  private gridEl = document.getElementById('mc-inv-grid')!;
  private footerEl = document.getElementById('mc-inv-footer')!;
  private backBtn = document.getElementById('mc-inv-back')!;
  private closeBtn = document.getElementById('mc-inv-close')!;
  private tooltipEl = document.getElementById('mc-tooltip')!;

  private stack: ModalViewFrame[] = [];
  private assets: LoadedAssets112 | null = null;
  private lastFocusedEl: HTMLElement | null = null;

  constructor() {
    this.closeBtn.addEventListener('click', () => this.close());
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });
    this.backBtn.addEventListener('click', () => this.popFrame());
    window.addEventListener('keydown', (e) => {
      if (this.backdrop.classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (this.stack.length > 1) {
          this.popFrame();
        } else {
          this.close();
        }
      } else if (e.key === 'Backspace' && this.stack.length > 1) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
          this.popFrame();
        }
      }
    });
  }

  setAssets(assets: LoadedAssets112): void {
    this.assets = assets;
  }

  isOpen(): boolean {
    return !this.backdrop.classList.contains('hidden');
  }

  open(inv: ContainerInventory): void {
    this.lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.stack = [
      {
        title: inv.title,
        subtitle: `${inv.blockId} at ${inv.position.join(', ')}  (${inv.totalItems} items, ${inv.occupiedSlots}/${inv.slotCount} slots)`,
        kind: inv.kind,
        slotCount: inv.slotCount,
        items: inv.items,
        comparatorSignal: inv.comparatorSignal,
      },
    ];
    this.backdrop.classList.remove('hidden');
    this.renderCurrent();
    // Focus modal dialog container itself (tabindex=-1) so Esc/keyboard works without flashing a focus ring on the × button
    document.getElementById('inv-modal-window')?.focus({ preventScroll: true });
  }

  private popFrame(): void {
    if (this.stack.length > 1) {
      this.stack.pop();
      this.tooltipEl.classList.add('hidden');
      this.renderCurrent();
    }
  }

  close(): void {
    this.backdrop.classList.add('hidden');
    this.tooltipEl.classList.add('hidden');
    this.stack = [];
    if (this.lastFocusedEl && this.lastFocusedEl.isConnected) {
      this.lastFocusedEl.focus();
    }
    this.lastFocusedEl = null;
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
    this.gridEl.style.gridTemplateColumns = `repeat(${cols}, var(--mc-slot, 42px))`;
    this.gridEl.innerHTML = '';

    // Optional slot role labels (Furnace / Brewing Stand)
    const roleLabels = SLOT_ROLE_LABELS[frame.kind];
    if (roleLabels && roleLabels.length === frame.slotCount) {
      this.labelsEl.style.gridTemplateColumns = `repeat(${cols}, var(--mc-slot, 42px))`;
      this.labelsEl.innerHTML = roleLabels.map((l) => `<span>${l}</span>`).join('');
      this.labelsEl.classList.remove('hidden');
    } else {
      this.labelsEl.classList.add('hidden');
      this.labelsEl.innerHTML = '';
    }

    const bySlot = new Map<number, ItemStack>();
    for (const it of frame.items) bySlot.set(it.slot, it);

    const { itemsAtlas, itemsImage } = this.assets;
    const atlasSrc = itemsImage.src;
    const scale = 2;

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
          slotDiv.tabIndex = 0;
          slotDiv.setAttribute('role', 'button');
          slotDiv.setAttribute(
            'aria-label',
            `Open nested ${item.customName || formatNiceName(item.id)} (${item.shulkerItems.length} stacks)`
          );
          const openShulker = () => {
            const subItems = item.shulkerItems ?? [];
            const total = subItems.reduce((a, b) => a + b.count, 0);
            const { signal } = calcComparatorSignal112(subItems, 27);
            this.stack.push({
              title: item.customName || formatNiceName(item.id),
              subtitle: `Nested Shulker Box (${item.id})  (${total} items, ${subItems.length}/27 slots)`,
              kind: 'shulker_box',
              slotCount: 27,
              items: subItems,
              comparatorSignal: signal,
            });
            this.tooltipEl.classList.add('hidden');
            this.renderCurrent();
          };
          slotDiv.addEventListener('click', openShulker);
          slotDiv.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openShulker();
            }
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
    if (this.stack.length > 1) {
      this.footerEl.textContent = 'Press Esc or Back to return to parent container.';
    } else if (nestedCount > 0) {
      this.footerEl.textContent = `Click a Shulker Box with a purple marker (${nestedCount}) to inspect its contents.`;
    } else {
      this.footerEl.textContent = 'Hover any slot to inspect item ID, metadata, enchantments, and lore.';
    }
  }

  private showTooltip(item: ItemStack, cx: number, cy: number): void {
    const baseName = formatNiceName(item.id);
    const lines: string[] = [];
    if (item.customName) {
      lines.push(`<div class="mc-tt-name mc-tt-custom">${escapeHtml(item.customName)}</div>`);
      lines.push(`<div class="mc-tt-id"><span class="mc-tt-token">${escapeHtml(baseName)}</span></div>`);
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
        `<div class="mc-tt-hint">Contains ${item.shulkerItems.length} stack(s) — click to open</div>`
      );
    }
    lines.push(
      `<div class="mc-tt-id"><span class="mc-tt-token">${escapeHtml(item.id)}${item.damage ? `:${item.damage}` : ''}</span><span class="mc-tt-token">Count ${item.count}</span><span class="mc-tt-token">Slot ${item.slot}</span></div>`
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
