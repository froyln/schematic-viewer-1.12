import { COLORS_112, shortName } from '../core';

export interface AtlasTexEntry {
  x: number;
  y: number;
  w: number;
  h: number;
  cutout: boolean;
  translucent: boolean;
}

export interface AtlasManifest {
  width: number;
  height: number;
  textures: Record<string, AtlasTexEntry>;
}

export interface ItemsAtlasManifest {
  width: number;
  height: number;
  tileSize: number;
  icons: Record<string, [number, number]>;
  itemModels: Record<string, string>;
}

export interface RawModelFace {
  texture: string;
  uv: [number, number, number, number];
  cullface?: string;
  rotation?: number;
  tintindex?: number;
}

export interface RawModelElement {
  from: [number, number, number];
  to: [number, number, number];
  rotation?: {
    origin: [number, number, number];
    axis: 'x' | 'y' | 'z';
    angle: number;
    rescale?: boolean;
  };
  shade?: boolean;
  faces: Record<string, RawModelFace>;
}

export interface FlattenedModel {
  ao: boolean;
  elements: RawModelElement[];
}

export interface BlockstateVariantRef {
  model: string;
  x?: number;
  y?: number;
  uvlock?: boolean;
  weight?: number;
}

export interface BlockstateMultipartRule {
  when?: Record<string, unknown> & { OR?: Array<Record<string, unknown>> };
  apply: BlockstateVariantRef | BlockstateVariantRef[];
}

export interface BlockstateDef {
  variants?: Record<string, BlockstateVariantRef | BlockstateVariantRef[]>;
  multipart?: BlockstateMultipartRule[];
}

export interface ModelsManifest {
  blockstates: Record<string, BlockstateDef>;
  models: Record<string, FlattenedModel>;
}

export interface LoadedAssets112 {
  atlas: AtlasManifest;
  atlasImage: HTMLImageElement;
  itemsAtlas: ItemsAtlasManifest;
  itemsImage: HTMLImageElement;
  models: ModelsManifest;
  lang: Record<string, string>;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(new Error(`Failed to load image ${url}: ${String(e)}`));
    img.src = url;
  });
}

let cachedAssetsPromise: Promise<LoadedAssets112> | null = null;

export function loadAssets112(baseUrl = './assets-1.12'): Promise<LoadedAssets112> {
  if (!cachedAssetsPromise) {
    cachedAssetsPromise = (async () => {
      const [atlas, itemsAtlas, models, lang, atlasImage, itemsImage] = await Promise.all([
        fetch(`${baseUrl}/atlas.json`).then((r) => r.json() as Promise<AtlasManifest>),
        fetch(`${baseUrl}/items-atlas.json`).then((r) => r.json() as Promise<ItemsAtlasManifest>),
        fetch(`${baseUrl}/models.json`).then((r) => r.json() as Promise<ModelsManifest>),
        fetch(`${baseUrl}/lang.json`).then((r) => r.json() as Promise<Record<string, string>>),
        loadImage(`${baseUrl}/atlas.png`),
        loadImage(`${baseUrl}/items-atlas.png`),
      ]);
      return { atlas, atlasImage, itemsAtlas, itemsImage, models, lang };
    })();
  }
  return cachedAssetsPromise;
}

const DYE_NAMES_112 = [
  'black', 'red', 'green', 'brown', 'blue', 'purple', 'cyan', 'silver',
  'gray', 'pink', 'lime', 'yellow', 'light_blue', 'magenta', 'orange', 'white',
];

const WOOD_112 = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'];

/**
 * Resolves a 1.12.2 item ID + damage metadata to its exact [x, y] pixel offset in items-atlas.png.
 */
export function resolveItemIconCoords(
  itemId: string,
  damage: number,
  itemsAtlas: ItemsAtlasManifest
): [number, number] {
  const s = shortName(itemId);
  const { icons, itemModels } = itemsAtlas;

  const tryKey = (k: string): [number, number] | null => {
    if (icons[k]) return icons[k];
    if (itemModels[k] && icons[itemModels[k]]) return icons[itemModels[k]];
    return null;
  };

  // Handle 1.12.2 metadata-dependent items
  if (s === 'wool') {
    const c = COLORS_112[damage & 15] ?? 'white';
    return tryKey(`blocks/wool_colored_${c}`) ?? icons.missing;
  }
  if (s === 'concrete') {
    const c = COLORS_112[damage & 15] ?? 'white';
    return tryKey(`blocks/concrete_${c}`) ?? icons.missing;
  }
  if (s === 'concrete_powder') {
    const c = COLORS_112[damage & 15] ?? 'white';
    return tryKey(`blocks/concrete_powder_${c}`) ?? icons.missing;
  }
  if (s === 'stained_hardened_clay') {
    const c = COLORS_112[damage & 15] ?? 'white';
    return tryKey(`blocks/hardened_clay_stained_${c}`) ?? icons.missing;
  }
  if (s === 'stained_glass' || s === 'stained_glass_pane') {
    const c = COLORS_112[damage & 15] ?? 'white';
    return tryKey(`blocks/glass_${c}`) ?? icons.missing;
  }
  if (s === 'carpet') {
    const c = COLORS_112[damage & 15] ?? 'white';
    return tryKey(`blocks/wool_colored_${c}`) ?? icons.missing;
  }
  if (s === 'planks') {
    const w = WOOD_112[damage % 6] ?? 'oak';
    return tryKey(`blocks/planks_${w}`) ?? icons.missing;
  }
  if (s === 'log') {
    const w = WOOD_112[damage & 3] ?? 'oak';
    return tryKey(`blocks/log_${w}`) ?? icons.missing;
  }
  if (s === 'dye') {
    const c = DYE_NAMES_112[damage & 15] ?? 'black';
    return tryKey(`items/dye_powder_${c}`) ?? icons.missing;
  }
  if (s === 'coal') {
    return tryKey(damage === 1 ? 'items/charcoal' : 'items/coal') ?? icons.missing;
  }
  if (s === 'chest' || s === 'trapped_chest') {
    return tryKey('blocks/planks_oak') ?? icons.missing;
  }
  if (s === 'ender_chest') {
    return tryKey('blocks/obsidian') ?? icons.missing;
  }
  if (s.endsWith('_shulker_box')) {
    const color = s.replace(/_shulker_box$/, '');
    return tryKey(`blocks/shulker_top_${color}`) ?? tryKey('blocks/shulker_top_purple') ?? icons.missing;
  }
  if (s === 'redstone') return tryKey('items/redstone_dust') ?? icons.missing;
  if (s === 'slime') return tryKey('blocks/slime') ?? icons.missing;
  if (s === 'slime_ball') return tryKey('items/slimeball') ?? icons.missing;
  if (s === 'repeater') return tryKey('items/repeater') ?? icons.missing;
  if (s === 'comparator') return tryKey('items/comparator') ?? icons.missing;
  if (s === 'hopper') return tryKey('items/hopper') ?? icons.missing;
  if (s === 'observer') return tryKey('blocks/observer_front') ?? icons.missing;
  if (s === 'piston') return tryKey('blocks/piston_side') ?? icons.missing;
  if (s === 'sticky_piston') return tryKey('blocks/piston_top_sticky') ?? icons.missing;
  if (s === 'dispenser') return tryKey('blocks/dispenser_front_horizontal') ?? icons.missing;
  if (s === 'dropper') return tryKey('blocks/dropper_front_horizontal') ?? icons.missing;
  if (s === 'furnace') return tryKey('blocks/furnace_front_off') ?? icons.missing;
  if (s === 'redstone_torch') return tryKey('blocks/redstone_torch_on') ?? icons.missing;
  if (s === 'redstone_block') return tryKey('blocks/redstone_block') ?? icons.missing;
  if (s === 'water_bucket') return tryKey('items/bucket_water') ?? icons.missing;
  if (s === 'lava_bucket') return tryKey('items/bucket_lava') ?? icons.missing;
  if (s === 'milk_bucket') return tryKey('items/bucket_milk') ?? icons.missing;
  if (s === 'bucket') return tryKey('items/bucket_empty') ?? icons.missing;
  if (s === 'hopper_minecart') return tryKey('items/minecart_hopper') ?? icons.missing;
  if (s === 'chest_minecart') return tryKey('items/minecart_chest') ?? icons.missing;
  if (s === 'tnt_minecart') return tryKey('items/minecart_tnt') ?? icons.missing;
  if (s === 'furnace_minecart') return tryKey('items/minecart_furnace') ?? icons.missing;
  if (s === 'minecart') return tryKey('items/minecart_normal') ?? icons.missing;
  if (s === 'potion' || s === 'splash_potion' || s === 'lingering_potion') {
    return tryKey('items/potion_bottle_drinkable') ?? icons.missing;
  }

  return (
    tryKey(s) ??
    tryKey(`items/${s}`) ??
    tryKey(`blocks/${s}`) ??
    tryKey(`blocks/${s}_side`) ??
    tryKey(`blocks/${s}_top`) ??
    tryKey(`blocks/${s}_front`) ??
    icons.missing
  );
}
