import { shortName } from '../core';
import { resolveItemIconCoords, type LoadedAssets112 } from './assets';

const customIconCache = new Map<string, string>();

/**
 * Generates crisp 16×16 pixel-art icons for 1.12.2 blocks whose flat item atlas
 * otherwise falls back to plain planks/stone (Chests, Trapped Chests, Ender Chests,
 * Stairs, Fences, Beds), while using the real 1.12.2 items atlas for everything else.
 */
export function createMaterialIconElement(
  itemId: string,
  damage: number,
  assets: LoadedAssets112 | null,
  sizeClass: 'sprite-16' | 'sprite-32' = 'sprite-16'
): HTMLElement {
  const span = document.createElement('span');
  span.className = sizeClass;
  if (!assets) return span;

  const customUrl = getCustomPixelIcon(itemId, damage, assets);
  if (customUrl) {
    span.style.backgroundImage = `url(${customUrl})`;
    span.style.backgroundSize = '100% 100%';
    span.style.backgroundPosition = '0 0';
    return span;
  }

  const [ix, iy] = resolveItemIconCoords(itemId, damage, assets.itemsAtlas);
  const scale = sizeClass === 'sprite-32' ? 2 : 1;
  span.style.backgroundImage = `url(${assets.itemsImage.src})`;
  span.style.backgroundSize = `${assets.itemsAtlas.width * scale}px ${assets.itemsAtlas.height * scale}px`;
  span.style.backgroundPosition = `-${ix * scale}px -${iy * scale}px`;
  return span;
}

function getCustomPixelIcon(itemId: string, damage: number, assets: LoadedAssets112): string | null {
  const s = shortName(itemId);
  const needsCustom =
    s === 'chest' ||
    s === 'trapped_chest' ||
    s === 'ender_chest' ||
    s === 'bed' ||
    s.endsWith('_stairs') ||
    s === 'fence' ||
    s.endsWith('_fence') ||
    s === 'fence_gate' ||
    s.endsWith('_fence_gate');

  if (!needsCustom) return null;

  const key = `${s}:${damage}`;
  const cached = customIconCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = false;

  const [ix, iy] = resolveItemIconCoords(itemId, damage, assets.itemsAtlas);

  if (s === 'chest' || s === 'trapped_chest' || s === 'ender_chest') {
    const isEnder = s === 'ender_chest';
    const isTrapped = s === 'trapped_chest';
    // Outer silhouette
    ctx.fillStyle = isEnder ? '#111820' : '#4a2e12';
    ctx.fillRect(1, 2, 14, 13);
    // Warm chest wood / obsidian body
    ctx.fillStyle = isEnder ? '#1d2b36' : '#a87433';
    ctx.fillRect(2, 3, 12, 11);
    // Lid highlight
    ctx.fillStyle = isEnder ? '#2b3e4c' : '#c68f45';
    ctx.fillRect(2, 3, 12, 3);
    // Plank shading lines
    ctx.fillStyle = isEnder ? '#16222c' : '#8d5f26';
    ctx.fillRect(2, 8, 12, 1);
    ctx.fillRect(2, 11, 12, 1);
    // Lid seam
    ctx.fillStyle = isEnder ? '#0c1218' : '#3a220c';
    ctx.fillRect(2, 6, 12, 1);
    // Iron / crimson / teal clasp latch
    ctx.fillStyle = isTrapped ? '#b91c1c' : isEnder ? '#2dd4bf' : '#c8c8c8';
    ctx.fillRect(7, 5, 2, 4);
    ctx.fillStyle = isTrapped ? '#fca5a5' : isEnder ? '#99f6e4' : '#f3f4f6';
    ctx.fillRect(7, 5, 2, 1);
  } else if (s === 'bed') {
    // Classic red/colored Minecraft bed icon
    ctx.fillStyle = '#3b2410';
    ctx.fillRect(1, 10, 2, 4);
    ctx.fillRect(13, 10, 2, 4);
    ctx.fillStyle = '#9c6e3b';
    ctx.fillRect(1, 9, 14, 3);
    // Blanket (textured from wool icon)
    ctx.drawImage(assets.itemsImage, ix, iy, 16, 16, 5, 5, 10, 5);
    // White pillow
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(1, 5, 4, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(2, 5, 3, 2);
  } else if (s.endsWith('_stairs')) {
    // Crisp stepped stair profile textured from the underlying material
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(1, 15);
    ctx.lineTo(15, 15);
    ctx.lineTo(15, 1);
    ctx.lineTo(8, 1);
    ctx.lineTo(8, 8);
    ctx.lineTo(1, 8);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(assets.itemsImage, ix, iy, 16, 16, 0, 0, 16, 16);
    ctx.restore();
    // Subtle dark step outline & top highlight for crisp readability at 16px
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(1, 14, 14, 1);
    ctx.fillRect(14, 1, 1, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(8, 1, 7, 1);
    ctx.fillRect(1, 8, 7, 1);
  } else if (s === 'fence' || s.endsWith('_fence') || s === 'fence_gate' || s.endsWith('_fence_gate')) {
    // Two vertical fence posts + two horizontal rails textured from wood/brick
    ctx.save();
    ctx.beginPath();
    ctx.rect(2, 2, 3, 13);
    ctx.rect(11, 2, 3, 13);
    ctx.rect(1, 5, 14, 2);
    ctx.rect(1, 10, 14, 2);
    ctx.clip();
    ctx.drawImage(assets.itemsImage, ix, iy, 16, 16, 0, 0, 16, 16);
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.fillRect(4, 2, 1, 13);
    ctx.fillRect(13, 2, 1, 13);
  }

  const url = canvas.toDataURL('image/png');
  customIconCache.set(key, url);
  return url;
}
