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
let cachedRedstoneTweaksPromise: Promise<LoadedAssets112> | null = null;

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

/**
 * Lazily loads the Xekr BlockStateSync 1.12.2 Redstone Tweaks pack (atlas + blockstate/model overrides),
 * reusing item icons and lang strings from the base 1.12.2 assets.
 */
export function loadRedstoneTweaksAssets112(
  baseAssets: LoadedAssets112,
  packUrl = './assets-1.12-redstone'
): Promise<LoadedAssets112> {
  if (!cachedRedstoneTweaksPromise) {
    cachedRedstoneTweaksPromise = (async () => {
      const [atlas, models, atlasImage] = await Promise.all([
        fetch(`${packUrl}/atlas.json`).then((r) => r.json() as Promise<AtlasManifest>),
        fetch(`${packUrl}/models.json`).then((r) => r.json() as Promise<ModelsManifest>),
        loadImage(`${packUrl}/atlas.png`),
      ]);
      return {
        ...baseAssets,
        atlas,
        atlasImage,
        models,
      };
    })();
  }
  return cachedRedstoneTweaksPromise;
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
  if (s === 'planks' || s === 'wooden_slab' || s === 'double_wooden_slab') {
    const rawW = WOOD_112[damage % 6] ?? 'oak';
    const w = rawW === 'dark_oak' ? 'big_oak' : rawW;
    return tryKey(`blocks/planks_${w}`) ?? icons.missing;
  }
  if (s === 'stone') {
    const st = ['stone', 'stone_granite', 'stone_granite_smooth', 'stone_diorite', 'stone_diorite_smooth', 'stone_andesite', 'stone_andesite_smooth'];
    return tryKey(`blocks/${st[damage] ?? 'stone'}`) ?? icons.missing;
  }
  if (s === 'dirt') {
    const dt = ['dirt', 'coarse_dirt', 'dirt_podzol_top'];
    return tryKey(`blocks/${dt[damage] ?? 'dirt'}`) ?? icons.missing;
  }
  if (s === 'sand') {
    return tryKey(damage === 1 ? 'blocks/red_sand' : 'blocks/sand') ?? icons.missing;
  }
  if (s === 'sandstone') {
    const ss = ['sandstone_normal', 'sandstone_carved', 'sandstone_smooth'];
    return tryKey(`blocks/${ss[damage] ?? 'sandstone_normal'}`) ?? icons.missing;
  }
  if (s === 'stonebrick') {
    const sb = ['stonebrick', 'stonebrick_mossy', 'stonebrick_cracked', 'stonebrick_carved'];
    return tryKey(`blocks/${sb[damage] ?? 'stonebrick'}`) ?? icons.missing;
  }
  if (s === 'prismarine') {
    const pr = ['prismarine_rough', 'prismarine_bricks', 'prismarine_dark'];
    return tryKey(`blocks/${pr[damage] ?? 'prismarine_rough'}`) ?? icons.missing;
  }
  if (s === 'quartz_block') {
    const qz = ['quartz_block_side', 'quartz_block_chiseled', 'quartz_block_lines'];
    return tryKey(`blocks/${qz[Math.min(2, damage)] ?? 'quartz_block_side'}`) ?? icons.missing;
  }
  if (s === 'stone_slab' || s === 'double_stone_slab') {
    const sl = ['stone_slab_side', 'sandstone_normal', 'planks_oak', 'cobblestone', 'brick', 'stonebrick', 'nether_brick', 'quartz_block_side'];
    return tryKey(`blocks/${sl[damage & 7] ?? 'stone_slab_side'}`) ?? icons.missing;
  }
  if (s === 'sapling') {
    const sp = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'roofed_oak'];
    return tryKey(`blocks/sapling_${sp[damage % 6] ?? 'oak'}`) ?? icons.missing;
  }
  if (s === 'leaves') {
    const lv = ['oak', 'spruce', 'birch', 'jungle'];
    return tryKey(`blocks/leaves_${lv[damage & 3] ?? 'oak'}`) ?? icons.missing;
  }
  if (s === 'leaves2') {
    return tryKey(damage & 1 ? 'blocks/leaves_big_oak' : 'blocks/leaves_acacia') ?? icons.missing;
  }
  if (s === 'log') {
    const w = WOOD_112[damage & 3] ?? 'oak';
    return tryKey(`blocks/log_${w}`) ?? icons.missing;
  }
  if (s === 'log2') {
    return tryKey(damage & 1 ? 'blocks/log_big_oak' : 'blocks/log_acacia') ?? icons.missing;
  }
  if (s === 'fence' || s === 'fence_gate') return tryKey('blocks/planks_oak') ?? icons.missing;
  if (s === 'spruce_fence' || s === 'spruce_fence_gate') return tryKey('blocks/planks_spruce') ?? icons.missing;
  if (s === 'birch_fence' || s === 'birch_fence_gate') return tryKey('blocks/planks_birch') ?? icons.missing;
  if (s === 'jungle_fence' || s === 'jungle_fence_gate') return tryKey('blocks/planks_jungle') ?? icons.missing;
  if (s === 'acacia_fence' || s === 'acacia_fence_gate') return tryKey('blocks/planks_acacia') ?? icons.missing;
  if (s === 'dark_oak_fence' || s === 'dark_oak_fence_gate') return tryKey('blocks/planks_big_oak') ?? icons.missing;
  if (s === 'nether_brick_fence') return tryKey('blocks/nether_brick') ?? icons.missing;
  if (s === 'anvil') {
    const dmg = Math.max(0, Math.min(2, damage));
    return tryKey(`blocks/anvil_top_damaged_${dmg}`) ?? tryKey('blocks/anvil_base') ?? icons.missing;
  }
  if (s === 'wooden_door') return tryKey('items/door_wood') ?? icons.missing;
  if (s === 'iron_door') return tryKey('items/door_iron') ?? icons.missing;
  if (s === 'spruce_door') return tryKey('items/door_spruce') ?? icons.missing;
  if (s === 'birch_door') return tryKey('items/door_birch') ?? icons.missing;
  if (s === 'jungle_door') return tryKey('items/door_jungle') ?? icons.missing;
  if (s === 'acacia_door') return tryKey('items/door_acacia') ?? icons.missing;
  if (s === 'dark_oak_door') return tryKey('items/door_dark_oak') ?? icons.missing;
  if (s === 'boat') return tryKey('items/oak_boat') ?? icons.missing;
  if (s === 'bed') {
    const c = COLORS_112[damage & 15] ?? 'red';
    return tryKey(`blocks/wool_colored_${c}`) ?? icons.missing;
  }
  if (s === 'skull') {
    const sk = ['items/bone', 'blocks/coal_block', 'items/rotten_flesh', 'blocks/clay', 'items/gunpowder', 'blocks/obsidian'];
    return tryKey(sk[damage] ?? 'items/bone') ?? icons.missing;
  }
  if (s === 'totem_of_undying') return tryKey('items/totem') ?? icons.missing;
  if (s === 'golden_apple') return tryKey('items/apple_golden') ?? icons.missing;
  if (s === 'fish') {
    const f = ['fish_cod_raw', 'fish_salmon_raw', 'fish_clownfish_raw', 'fish_pufferfish_raw'];
    return tryKey(`items/${f[damage] ?? 'fish_cod_raw'}`) ?? icons.missing;
  }
  if (s === 'cooked_fish') {
    return tryKey(damage === 1 ? 'items/fish_salmon_cooked' : 'items/fish_cod_cooked') ?? icons.missing;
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
  if (s === 'redstone' || s === 'redstone_wire') return tryKey('items/redstone_dust') ?? icons.missing;
  if (s === 'slime') return tryKey('blocks/slime') ?? icons.missing;
  if (s === 'slime_ball') return tryKey('items/slimeball') ?? icons.missing;
  if (s === 'repeater' || s === 'unpowered_repeater' || s === 'powered_repeater') return tryKey('items/repeater') ?? icons.missing;
  if (s === 'comparator' || s === 'unpowered_comparator' || s === 'powered_comparator') return tryKey('items/comparator') ?? icons.missing;
  if (s === 'hopper') return tryKey('items/hopper') ?? icons.missing;
  if (s === 'observer') return tryKey('blocks/observer_front') ?? icons.missing;
  if (s === 'piston') return tryKey('blocks/piston_side') ?? icons.missing;
  if (s === 'sticky_piston') return tryKey('blocks/piston_top_sticky') ?? icons.missing;
  if (s === 'dispenser') return tryKey('blocks/dispenser_front_horizontal') ?? icons.missing;
  if (s === 'dropper') return tryKey('blocks/dropper_front_horizontal') ?? icons.missing;
  if (s === 'furnace' || s === 'lit_furnace') return tryKey('blocks/furnace_front_off') ?? icons.missing;
  if (s === 'redstone_torch' || s === 'unlit_redstone_torch') return tryKey('blocks/redstone_torch_on') ?? icons.missing;
  if (s === 'redstone_block') return tryKey('blocks/redstone_block') ?? icons.missing;
  if (s === 'redstone_lamp' || s === 'lit_redstone_lamp') return tryKey('blocks/redstone_lamp_off') ?? icons.missing;
  if (s === 'standing_sign' || s === 'wall_sign' || s === 'sign') return tryKey('items/sign') ?? icons.missing;
  if (s === 'standing_banner' || s === 'wall_banner' || s === 'banner') return tryKey('blocks/wool_colored_white') ?? icons.missing;
  if (s === 'water' || s === 'flowing_water' || s === 'water_bucket') return tryKey('items/bucket_water') ?? icons.missing;
  if (s === 'lava' || s === 'flowing_lava' || s === 'lava_bucket') return tryKey('items/bucket_lava') ?? icons.missing;
  if (s === 'milk_bucket') return tryKey('items/bucket_milk') ?? icons.missing;
  if (s === 'bucket') return tryKey('items/bucket_empty') ?? icons.missing;
  if (s === 'stone_slab2' || s === 'double_stone_slab2') return tryKey('blocks/red_sandstone_normal') ?? icons.missing;
  if (s === 'purpur_slab' || s === 'purpur_double_slab' || s === 'purpur_stairs') return tryKey('blocks/purpur_block') ?? icons.missing;
  if (s === 'oak_stairs') return tryKey('blocks/planks_oak') ?? icons.missing;
  if (s === 'spruce_stairs') return tryKey('blocks/planks_spruce') ?? icons.missing;
  if (s === 'birch_stairs') return tryKey('blocks/planks_birch') ?? icons.missing;
  if (s === 'jungle_stairs') return tryKey('blocks/planks_jungle') ?? icons.missing;
  if (s === 'acacia_stairs') return tryKey('blocks/planks_acacia') ?? icons.missing;
  if (s === 'dark_oak_stairs') return tryKey('blocks/planks_big_oak') ?? icons.missing;
  if (s === 'stone_stairs') return tryKey('blocks/cobblestone') ?? icons.missing;
  if (s === 'brick_stairs') return tryKey('blocks/brick') ?? icons.missing;
  if (s === 'stone_brick_stairs') return tryKey('blocks/stonebrick') ?? icons.missing;
  if (s === 'nether_brick_stairs') return tryKey('blocks/nether_brick') ?? icons.missing;
  if (s === 'sandstone_stairs') return tryKey('blocks/sandstone_normal') ?? icons.missing;
  if (s === 'red_sandstone_stairs') return tryKey('blocks/red_sandstone_normal') ?? icons.missing;
  if (s === 'quartz_stairs') return tryKey('blocks/quartz_block_side') ?? icons.missing;
  if (s === 'daylight_detector_inverted') return tryKey('blocks/daylight_detector_inverted_top') ?? icons.missing;
  if (s === 'wooden_pressure_plate') return tryKey('blocks/planks_oak') ?? icons.missing;
  if (s === 'stone_pressure_plate') return tryKey('blocks/stone') ?? icons.missing;
  if (s === 'light_weighted_pressure_plate') return tryKey('blocks/gold_block') ?? icons.missing;
  if (s === 'heavy_weighted_pressure_plate') return tryKey('blocks/iron_block') ?? icons.missing;
  if (s === 'wooden_button') return tryKey('blocks/planks_oak') ?? icons.missing;
  if (s === 'stone_button') return tryKey('blocks/stone') ?? icons.missing;
  if (s === 'cobblestone_wall') return tryKey('blocks/cobblestone') ?? icons.missing;
  if (s === 'hopper_minecart') return tryKey('items/minecart_hopper') ?? icons.missing;
  if (s === 'chest_minecart') return tryKey('items/minecart_chest') ?? icons.missing;
  if (s === 'tnt_minecart') return tryKey('items/minecart_tnt') ?? icons.missing;
  if (s === 'furnace_minecart') return tryKey('items/minecart_furnace') ?? icons.missing;
  if (s === 'minecart') return tryKey('items/minecart_normal') ?? icons.missing;
  if (s === 'potion') return tryKey('items/potion_bottle_drinkable') ?? icons.missing;
  if (s === 'splash_potion') return tryKey('items/potion_bottle_splash') ?? icons.missing;
  if (s === 'lingering_potion') return tryKey('items/potion_bottle_lingering') ?? icons.missing;
  if (s === 'spawn_egg') return tryKey('items/spawn_egg') ?? icons.missing;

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
