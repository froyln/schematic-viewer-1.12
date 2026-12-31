import { shortName } from './actualState112';
import { formatNiceName } from './inventories';
import { COLORS_112 } from './legacy112';
import type { BlockState } from './types';

export interface ReplacementTargetOption {
  id: string; // unique catalog key
  blockId: string; // e.g. 'minecraft:wool'
  properties: Record<string, string>;
  label: string;
  category: string;
  iconItemId: string;
  iconDamage: number;
}

export interface BlockReplacementRule {
  /** Material group key (same format as MaterialEntry.key, e.g. 'minecraft:wool:red', 'minecraft:stone:smooth_andesite', 'minecraft:oak_stairs') */
  sourceKey: string;
  sourceLabel: string;
  sourceIconId: string;
  sourceIconDamage: number;
  targetId: string;
  targetBlockId: string;
  targetProps: Record<string, string>;
  targetLabel: string;
  targetIconId: string;
  targetIconDamage: number;
}

const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'] as const;
const STONES: Array<[string, string, number]> = [
  ['stone', 'Stone', 0],
  ['granite', 'Granite', 1],
  ['smooth_granite', 'Polished Granite', 2],
  ['diorite', 'Diorite', 3],
  ['smooth_diorite', 'Polished Diorite', 4],
  ['andesite', 'Andesite', 5],
  ['smooth_andesite', 'Polished Andesite', 6],
];

let cachedCatalog: ReplacementTargetOption[] | null = null;

/**
 * Complete catalog of Minecraft 1.12.2 replacement blocks (with valid 1.12.2 blockstates & icon metadata).
 */
export function getReplacementCatalog112(): ReplacementTargetOption[] {
  if (cachedCatalog) return cachedCatalog;
  const list: ReplacementTargetOption[] = [];

  const add = (
    blockId: string,
    label: string,
    category: string,
    properties: Record<string, string> = {},
    iconItemId = blockId,
    iconDamage = 0
  ) => {
    const propStr = Object.entries(properties)
      .map(([k, v]) => `${k}=${v}`)
      .join(',');
    const id = propStr ? `${blockId}[${propStr}]` : blockId;
    list.push({ id, blockId, properties, label, category, iconItemId, iconDamage });
  };

  // Special: Air (remove / hide)
  add('minecraft:air', 'Air (Remove Block)', 'Special', {}, 'minecraft:barrier', 0);

  // Stone & Masonry
  for (const [v, lbl, dmg] of STONES) {
    add('minecraft:stone', lbl, 'Stone & Masonry', { variant: v }, 'minecraft:stone', dmg);
  }
  add('minecraft:cobblestone', 'Cobblestone', 'Stone & Masonry');
  add('minecraft:mossy_cobblestone', 'Mossy Cobblestone', 'Stone & Masonry');
  add('minecraft:stonebrick', 'Stone Bricks', 'Stone & Masonry', { variant: 'stonebrick' }, 'minecraft:stonebrick', 0);
  add('minecraft:stonebrick', 'Mossy Stone Bricks', 'Stone & Masonry', { variant: 'mossy_stonebrick' }, 'minecraft:stonebrick', 1);
  add('minecraft:stonebrick', 'Cracked Stone Bricks', 'Stone & Masonry', { variant: 'cracked_stonebrick' }, 'minecraft:stonebrick', 2);
  add('minecraft:stonebrick', 'Chiseled Stone Bricks', 'Stone & Masonry', { variant: 'chiseled_stonebrick' }, 'minecraft:stonebrick', 3);
  add('minecraft:brick_block', 'Bricks', 'Stone & Masonry');
  add('minecraft:nether_brick', 'Nether Bricks', 'Stone & Masonry');
  add('minecraft:red_nether_brick', 'Red Nether Bricks', 'Stone & Masonry');
  add('minecraft:obsidian', 'Obsidian', 'Stone & Masonry');
  add('minecraft:bedrock', 'Bedrock', 'Stone & Masonry');
  add('minecraft:end_stone', 'End Stone', 'Stone & Masonry');
  add('minecraft:end_bricks', 'End Stone Bricks', 'Stone & Masonry');
  add('minecraft:purpur_block', 'Purpur Block', 'Stone & Masonry');
  add('minecraft:prismarine', 'Prismarine', 'Stone & Masonry', { variant: 'prismarine' }, 'minecraft:prismarine', 0);
  add('minecraft:prismarine', 'Prismarine Bricks', 'Stone & Masonry', { variant: 'prismarine_bricks' }, 'minecraft:prismarine', 1);
  add('minecraft:prismarine', 'Dark Prismarine', 'Stone & Masonry', { variant: 'dark_prismarine' }, 'minecraft:prismarine', 2);
  add('minecraft:quartz_block', 'Block of Quartz', 'Stone & Masonry', { variant: 'default' }, 'minecraft:quartz_block', 0);
  add('minecraft:quartz_block', 'Chiseled Quartz', 'Stone & Masonry', { variant: 'chiseled' }, 'minecraft:quartz_block', 1);
  add('minecraft:sandstone', 'Sandstone', 'Stone & Masonry', { type: 'sandstone' }, 'minecraft:sandstone', 0);
  add('minecraft:sandstone', 'Smooth Sandstone', 'Stone & Masonry', { type: 'smooth_sandstone' }, 'minecraft:sandstone', 2);
  add('minecraft:red_sandstone', 'Red Sandstone', 'Stone & Masonry', { type: 'red_sandstone' }, 'minecraft:red_sandstone', 0);
  add('minecraft:hardened_clay', 'Terracotta', 'Stone & Masonry');

  // Wood & Timber
  WOODS.forEach((w, idx) => {
    add('minecraft:planks', `${formatNiceName(w)} Planks`, 'Wood & Timber', { variant: w }, 'minecraft:planks', idx);
  });
  WOODS.forEach((w, idx) => {
    const isLog2 = w === 'acacia' || w === 'dark_oak';
    const bid = isLog2 ? 'minecraft:log2' : 'minecraft:log';
    const dmg = isLog2 ? (w === 'dark_oak' ? 1 : 0) : idx;
    add(bid, `${formatNiceName(w)} Log`, 'Wood & Timber', { variant: w, axis: 'y' }, bid, dmg);
  });

  // Stairs & Slabs & Fences
  const stairDefs: Array<[string, string]> = [
    ['minecraft:oak_stairs', 'Oak Stairs'],
    ['minecraft:spruce_stairs', 'Spruce Stairs'],
    ['minecraft:birch_stairs', 'Birch Stairs'],
    ['minecraft:jungle_stairs', 'Jungle Stairs'],
    ['minecraft:acacia_stairs', 'Acacia Stairs'],
    ['minecraft:dark_oak_stairs', 'Dark Oak Stairs'],
    ['minecraft:stone_stairs', 'Cobblestone Stairs'],
    ['minecraft:stone_brick_stairs', 'Stone Brick Stairs'],
    ['minecraft:brick_stairs', 'Brick Stairs'],
    ['minecraft:nether_brick_stairs', 'Nether Brick Stairs'],
    ['minecraft:sandstone_stairs', 'Sandstone Stairs'],
    ['minecraft:quartz_stairs', 'Quartz Stairs'],
    ['minecraft:purpur_stairs', 'Purpur Stairs'],
  ];
  for (const [bid, lbl] of stairDefs) {
    add(bid, lbl, 'Stairs & Slabs', { facing: 'north', half: 'bottom', shape: 'straight' });
  }
  const stoneSlabDefs: Array<[string, string, number]> = [
    ['stone', 'Stone Slab', 0],
    ['sandstone', 'Sandstone Slab', 1],
    ['cobblestone', 'Cobblestone Slab', 3],
    ['brick', 'Brick Slab', 4],
    ['stone_brick', 'Stone Brick Slab', 5],
    ['nether_brick', 'Nether Brick Slab', 6],
    ['quartz', 'Quartz Slab', 7],
  ];
  for (const [v, lbl, dmg] of stoneSlabDefs) {
    add('minecraft:stone_slab', lbl, 'Stairs & Slabs', { variant: v, half: 'bottom' }, 'minecraft:stone_slab', dmg);
  }
  WOODS.forEach((w, idx) => {
    add('minecraft:wooden_slab', `${formatNiceName(w)} Slab`, 'Stairs & Slabs', { variant: w, half: 'bottom' }, 'minecraft:wooden_slab', idx);
  });
  const fenceDefs: Array<[string, string]> = [
    ['minecraft:fence', 'Oak Fence'],
    ['minecraft:spruce_fence', 'Spruce Fence'],
    ['minecraft:birch_fence', 'Birch Fence'],
    ['minecraft:jungle_fence', 'Jungle Fence'],
    ['minecraft:acacia_fence', 'Acacia Fence'],
    ['minecraft:dark_oak_fence', 'Dark Oak Fence'],
    ['minecraft:nether_brick_fence', 'Nether Brick Fence'],
    ['minecraft:cobblestone_wall', 'Cobblestone Wall'],
  ];
  for (const [bid, lbl] of fenceDefs) {
    add(bid, lbl, 'Stairs & Slabs');
  }

  // Lighting, Glass & Technical
  add('minecraft:glass', 'Glass', 'Glass & Lighting');
  add('minecraft:glass_pane', 'Glass Pane', 'Glass & Lighting');
  add('minecraft:ice', 'Ice', 'Glass & Lighting');
  add('minecraft:packed_ice', 'Packed Ice', 'Glass & Lighting');
  add('minecraft:glowstone', 'Glowstone', 'Glass & Lighting');
  add('minecraft:sea_lantern', 'Sea Lantern', 'Glass & Lighting');
  add('minecraft:redstone_lamp', 'Redstone Lamp (Off)', 'Glass & Lighting');
  add('minecraft:lit_redstone_lamp', 'Redstone Lamp (Lit)', 'Glass & Lighting');
  add('minecraft:slime', 'Slime Block', 'Glass & Lighting');
  add('minecraft:iron_block', 'Block of Iron', 'Metals & Nature');
  add('minecraft:gold_block', 'Block of Gold', 'Metals & Nature');
  add('minecraft:diamond_block', 'Block of Diamond', 'Metals & Nature');
  add('minecraft:emerald_block', 'Block of Emerald', 'Metals & Nature');
  add('minecraft:redstone_block', 'Block of Redstone', 'Metals & Nature');
  add('minecraft:coal_block', 'Block of Coal', 'Metals & Nature');
  add('minecraft:lapis_block', 'Lapis Lazuli Block', 'Metals & Nature');
  add('minecraft:grass', 'Grass Block', 'Metals & Nature');
  add('minecraft:dirt', 'Dirt', 'Metals & Nature', { variant: 'dirt' }, 'minecraft:dirt', 0);
  add('minecraft:sand', 'Sand', 'Metals & Nature', { variant: 'sand' }, 'minecraft:sand', 0);
  add('minecraft:gravel', 'Gravel', 'Metals & Nature');
  add('minecraft:clay', 'Clay', 'Metals & Nature');
  add('minecraft:snow', 'Snow Block', 'Metals & Nature');
  add('minecraft:soul_sand', 'Soul Sand', 'Metals & Nature');
  add('minecraft:netherrack', 'Netherrack', 'Metals & Nature');
  add('minecraft:magma', 'Magma Block', 'Metals & Nature');
  add('minecraft:bookshelf', 'Bookshelf', 'Metals & Nature');
  add('minecraft:hay_block', 'Hay Bale', 'Metals & Nature', { axis: 'y' });

  // All 16 Colors: Concrete, Wool, Terracotta, Stained Glass, Stained Glass Panes
  COLORS_112.forEach((c, idx) => {
    const labelC = formatNiceName(c === 'silver' ? 'light_gray' : c);
    add('minecraft:concrete', `${labelC} Concrete`, 'Concrete', { color: c }, 'minecraft:concrete', idx);
    add('minecraft:wool', `${labelC} Wool`, 'Wool', { color: c }, 'minecraft:wool', idx);
    add('minecraft:stained_hardened_clay', `${labelC} Terracotta`, 'Terracotta', { color: c }, 'minecraft:stained_hardened_clay', idx);
    add('minecraft:stained_glass', `${labelC} Stained Glass`, 'Stained Glass', { color: c }, 'minecraft:stained_glass', idx);
    add('minecraft:stained_glass_pane', `${labelC} Stained Glass Pane`, 'Stained Glass', { color: c }, 'minecraft:stained_glass_pane', idx);
  });

  cachedCatalog = list;
  return list;
}

/** Checks whether a BlockState matches a MaterialEntry.key (same grouping used in Materials & 3D highlight). */
export function blockStateMatchesMaterialKey(st: BlockState, matKey: string): boolean {
  const parts = matKey.split(':');
  const [targetBlock, targetSub] =
    parts.length === 3 ? [`${parts[0]}:${parts[1]}`, parts[2]] : [matKey, undefined];
  const targetShort = shortName(targetBlock);
  const sn = shortName(st.name);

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
  return matched;
}

const GEOMETRIC_PROPS = new Set([
  'facing',
  'half',
  'shape',
  'axis',
  'north',
  'south',
  'east',
  'west',
  'up',
  'open',
  'powered',
  'hinge',
]);

/**
 * Non-destructively maps an original 1.12.2 palette through user replacement rules,
 * preserving directional/geometric properties (stairs facing/half/shape, slab half, log axis, pane/fence connections)
 * whenever the target block uses the same shape family!
 */
export function applyPaletteReplacements(
  originalPalette: BlockState[],
  rules: BlockReplacementRule[]
): BlockState[] {
  if (rules.length === 0) {
    return originalPalette.map((st) => ({ ...st, properties: { ...st.properties } }));
  }

  return originalPalette.map((orig, idx) => {
    if (idx === 0) return { ...orig, properties: { ...orig.properties } };
    let matchedRule: BlockReplacementRule | null = null;
    for (const rule of rules) {
      if (blockStateMatchesMaterialKey(orig, rule.sourceKey)) {
        matchedRule = rule;
      }
    }
    if (!matchedRule) {
      return { ...orig, properties: { ...orig.properties } };
    }

    const targetShort = shortName(matchedRule.targetBlockId);
    if (targetShort === 'air') {
      return { name: 'minecraft:air', properties: {} };
    }

    const origShort = shortName(orig.name);
    const nextProps: Record<string, string> = { ...matchedRule.targetProps };

    // Preserve compatible geometric properties (e.g. stairs -> stairs, slab -> slab, log -> log, pane -> pane, fence -> fence)
    const sameStairs = origShort.endsWith('_stairs') && targetShort.endsWith('_stairs');
    const sameSlabs = origShort.includes('slab') && targetShort.includes('slab');
    const sameLogs = (origShort === 'log' || origShort === 'log2' || origShort === 'hay_block') && (targetShort === 'log' || targetShort === 'log2' || targetShort === 'hay_block');
    const samePanes = (origShort.includes('pane') || origShort === 'iron_bars') && (targetShort.includes('pane') || targetShort === 'iron_bars');
    const sameFences = (origShort.includes('fence') || origShort.includes('wall')) && (targetShort.includes('fence') || targetShort.includes('wall'));

    if (sameStairs || sameSlabs || sameLogs || samePanes || sameFences) {
      for (const [k, v] of Object.entries(orig.properties)) {
        if (GEOMETRIC_PROPS.has(k) && !(k in matchedRule.targetProps && k === 'variant')) {
          nextProps[k] = v;
        }
      }
    }

    // Handle replacing double slabs with single-slab target cleanly -> keep as double slab!
    let finalName = matchedRule.targetBlockId;
    if (origShort === 'double_stone_slab' && targetShort === 'stone_slab') {
      finalName = 'minecraft:double_stone_slab';
      delete nextProps.half;
    } else if (origShort === 'double_wooden_slab' && targetShort === 'wooden_slab') {
      finalName = 'minecraft:double_wooden_slab';
      delete nextProps.half;
    }

    return {
      name: finalName,
      properties: nextProps,
    };
  });
}
