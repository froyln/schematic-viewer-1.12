import { COLORS_112, LEGACY_ITEM_IDS_112 } from './legacy112';
import { shortName } from './actualState112';
import {
  blockKey,
  getBlockAt,
  inSchematicBounds,
  voxelIndex,
  type ContainerInventory,
  type ItemStack,
  type Schematic,
  type SliceBounds,
  type TileEntityData,
} from './types';

const ENCHANTMENT_NAMES_112: Record<number, string> = {
  0: 'Protection',
  1: 'Fire Protection',
  2: 'Feather Falling',
  3: 'Blast Protection',
  4: 'Projectile Protection',
  5: 'Respiration',
  6: 'Aqua Affinity',
  7: 'Thorns',
  8: 'Depth Strider',
  9: 'Frost Walker',
  10: 'Curse of Binding',
  16: 'Sharpness',
  17: 'Smite',
  18: 'Bane of Arthropods',
  19: 'Knockback',
  20: 'Fire Aspect',
  21: 'Looting',
  22: 'Sweeping Edge',
  32: 'Efficiency',
  33: 'Silk Touch',
  34: 'Unbreaking',
  35: 'Fortune',
  48: 'Power',
  49: 'Punch',
  50: 'Flame',
  51: 'Infinity',
  61: 'Luck of the Sea',
  62: 'Lure',
  70: 'Mending',
  71: 'Curse of Vanishing',
};

const STACK_16_ITEMS = new Set([
  'ender_pearl',
  'snowball',
  'egg',
  'bucket',
  'sign',
  'banner',
  'armor_stand',
  'written_book',
]);

const STACK_1_SUFFIXES = [
  '_sword',
  '_pickaxe',
  '_axe',
  '_shovel',
  '_hoe',
  '_helmet',
  '_chestplate',
  '_leggings',
  '_boots',
  '_shulker_box',
  '_minecart',
  '_boat',
  '_bucket',
  '_horse_armor',
];

const STACK_1_EXACT = new Set([
  'bow',
  'flint_and_steel',
  'fishing_rod',
  'shears',
  'carrot_on_a_stick',
  'shield',
  'elytra',
  'totem_of_undying',
  'saddle',
  'minecart',
  'boat',
  'potion',
  'splash_potion',
  'lingering_potion',
  'enchanted_book',
  'writable_book',
  'cake',
  'bed',
  'mushroom_stew',
  'rabbit_stew',
  'beetroot_soup',
  'record_13',
  'record_cat',
  'record_blocks',
  'record_chirp',
  'record_far',
  'record_mall',
  'record_mellohi',
  'record_stal',
  'record_strad',
  'record_ward',
  'record_11',
  'record_wait',
]);

export function getMaxStackSize112(itemId: string): number {
  const s = shortName(itemId);
  if (STACK_1_EXACT.has(s)) return 1;
  for (const suf of STACK_1_SUFFIXES) {
    if (s.endsWith(suf)) return 1;
  }
  if (STACK_16_ITEMS.has(s)) return 16;
  return 64;
}

/**
 * Exact Minecraft 1.12.2 Container.calcRedstoneFromInventory() formula.
 */
export function calcComparatorSignal112(items: ItemStack[], slotCount: number): { signal: number; fillRatio: number } {
  if (slotCount <= 0 || items.length === 0) return { signal: 0, fillRatio: 0 };
  let sumFraction = 0;
  let nonEmpty = 0;
  for (const item of items) {
    if (item.count <= 0) continue;
    const maxStack = getMaxStackSize112(item.id);
    sumFraction += Math.min(item.count, maxStack) / maxStack;
    nonEmpty++;
  }
  if (nonEmpty === 0) return { signal: 0, fillRatio: 0 };
  const fillRatio = Math.min(1, sumFraction / slotCount);
  const signal = Math.min(15, Math.floor(fillRatio * 14) + 1);
  return { signal, fillRatio };
}

function normalizeItemId(rawId: unknown): string {
  if (typeof rawId === 'number') {
    return LEGACY_ITEM_IDS_112[rawId] ?? `minecraft:item_${rawId}`;
  }
  const s = String(rawId || 'minecraft:air');
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return LEGACY_ITEM_IDS_112[n] ?? `minecraft:item_${n}`;
  }
  return s.includes(':') ? s.toLowerCase() : `minecraft:${s.toLowerCase()}`;
}

export function parseItemList(rawItems: unknown): ItemStack[] {
  if (!Array.isArray(rawItems)) return [];
  const stacks: ItemStack[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const count = Number(rec.Count ?? rec.count ?? 0);
    if (count <= 0) continue;
    const slot = Number(rec.Slot ?? rec.slot ?? stacks.length);
    const id = normalizeItemId(rec.id);
    const damage = Number(rec.Damage ?? rec.damage ?? 0);
    const tag = (rec.tag as Record<string, unknown> | undefined) ?? undefined;

    let customName: string | undefined;
    let lore: string[] | undefined;
    let enchantments: ItemStack['enchantments'];
    let potion: string | undefined;
    let shulkerItems: ItemStack[] | undefined;

    if (tag) {
      const display = tag.display as Record<string, unknown> | undefined;
      if (display) {
        if (typeof display.Name === 'string') customName = stripFormatting(display.Name);
        if (Array.isArray(display.Lore)) {
          lore = display.Lore.map((l) => stripFormatting(String(l)));
        }
      }
      const rawEnch = (tag.ench ?? tag.StoredEnchantments ?? tag.Enchantments) as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(rawEnch) && rawEnch.length > 0) {
        enchantments = rawEnch.map((e) => {
          const eid = typeof e.id === 'number' ? e.id : String(e.id ?? '');
          const name = typeof eid === 'number' ? ENCHANTMENT_NAMES_112[eid] ?? `Ench #${eid}` : shortName(eid);
          return { id: eid, name, level: Number(e.lvl ?? 1) };
        });
      }
      if (typeof tag.Potion === 'string') potion = shortName(tag.Potion);
      const beTag = tag.BlockEntityTag as Record<string, unknown> | undefined;
      if (beTag && Array.isArray(beTag.Items)) {
        shulkerItems = parseItemList(beTag.Items);
      }
    }

    stacks.push({
      slot,
      id,
      count,
      damage,
      customName,
      lore,
      enchantments,
      potion,
      shulkerItems,
      rawTag: tag,
    });
  }
  stacks.sort((a, b) => a.slot - b.slot);
  return stacks;
}

function extractJsonText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) return node.map(extractJsonText).join('');
  if (typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    let out = typeof rec.text === 'string' ? rec.text : '';
    if (Array.isArray(rec.extra)) {
      out += rec.extra.map(extractJsonText).join('');
    }
    return out;
  }
  return '';
}

function stripFormatting(s: string): string {
  const trimmed = s.trim();
  if (!trimmed || trimmed === 'null') return '';
  // Handle Minecraft JSON text components (objects, arrays, and JSON-quoted strings like "Hello" or "")
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const extracted = extractJsonText(parsed);
      s = extracted;
    } catch {
      // keep raw
    }
  }
  return s.replace(/§[0-9a-fk-or]/gi, '');
}

function containerSpecForBlock(blockShort: string, teId: string): { kind: ContainerInventory['kind']; slots: number; title: string } | null {
  if (blockShort === 'chest' || teId === 'minecraft:chest') {
    return { kind: 'chest', slots: 27, title: 'Chest' };
  }
  if (blockShort === 'trapped_chest' || teId === 'minecraft:trapped_chest') {
    return { kind: 'trapped_chest', slots: 27, title: 'Trapped Chest' };
  }
  if (blockShort.endsWith('_shulker_box') || teId === 'minecraft:shulker_box') {
    const colorLabel = blockShort.endsWith('_shulker_box')
      ? formatNiceName(blockShort)
      : 'Shulker Box';
    return { kind: 'shulker_box', slots: 27, title: colorLabel };
  }
  if (blockShort === 'hopper' || teId === 'minecraft:hopper') {
    return { kind: 'hopper', slots: 5, title: 'Hopper' };
  }
  if (blockShort === 'dispenser' || teId === 'minecraft:dispenser') {
    return { kind: 'dispenser', slots: 9, title: 'Dispenser' };
  }
  if (blockShort === 'dropper' || teId === 'minecraft:dropper') {
    return { kind: 'dropper', slots: 9, title: 'Dropper' };
  }
  if (blockShort === 'furnace' || blockShort === 'lit_furnace' || teId === 'minecraft:furnace') {
    return { kind: 'furnace', slots: 3, title: 'Furnace' };
  }
  if (blockShort === 'brewing_stand' || teId === 'minecraft:brewing_stand') {
    return { kind: 'brewing_stand', slots: 5, title: 'Brewing Stand' };
  }
  return null;
}

export function formatNiceName(id: string): string {
  return shortName(id)
    .split('_')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

/**
 * Extracts all block & entity container inventories from a schematic,
 * pairing adjacent double chests into unified 54-slot views and computing
 * exact 1.12.2 redstone comparator signal strengths!
 */
export function extractInventories(schem: Schematic): ContainerInventory[] {
  const result: ContainerInventory[] = [];
  const consumedPositions = new Set<string>();

  // Collect all candidate container positions (from TileEntities AND container blocks in the grid)
  const containerTEs = new Map<string, TileEntityData>();
  for (const [k, te] of schem.tileEntities.entries()) {
    containerTEs.set(k, te);
  }

  // Also scan grid for container blocks that might have empty inventories without a TileEntity entry
  const { width, height, length, blocks, palette } = schem;
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const pIdx = blocks[voxelIndex(x, y, z, width, length)];
        if (pIdx === 0) continue;
        const st = palette[pIdx];
        const s = shortName(st.name);
        const key = blockKey(x, y, z);
        if (consumedPositions.has(key)) continue;

        const te = containerTEs.get(key);
        const spec = containerSpecForBlock(s, te?.id ?? '');
        if (!spec) continue;

        // Handle double chest pairing (origin at smaller X/Z)
        if ((s === 'chest' || s === 'trapped_chest') && st.properties.__chest_part === 'double_origin') {
          const facing = st.properties.facing || 'north';
          const [px, pz] = facing === 'north' || facing === 'south' ? [x + 1, z] : [x, z + 1];
          const partnerKey = blockKey(px, y, pz);
          const partnerTe = containerTEs.get(partnerKey);
          consumedPositions.add(key);
          consumedPositions.add(partnerKey);

          const topItems = parseItemList(te?.raw.Items);
          const botItems = parseItemList(partnerTe?.raw.Items).map((it) => ({
            ...it,
            slot: it.slot + 27,
          }));
          const combined = [...topItems, ...botItems].sort((a, b) => a.slot - b.slot);
          const totalItems = combined.reduce((acc, it) => acc + it.count, 0);
          const { signal, fillRatio } = calcComparatorSignal112(combined, 54);
          const customName =
            typeof te?.raw.CustomName === 'string'
              ? stripFormatting(te.raw.CustomName)
              : typeof partnerTe?.raw.CustomName === 'string'
                ? stripFormatting(partnerTe.raw.CustomName)
                : undefined;

          result.push({
            id: `tile:${key}`,
            kind: s === 'trapped_chest' ? 'double_trapped_chest' : 'double_chest',
            blockId: st.name,
            title: customName || (s === 'trapped_chest' ? 'Large Trapped Chest' : 'Large Chest'),
            customName,
            position: [x, y, z],
            positions: [
              [x, y, z],
              [px, y, pz],
            ],
            slotCount: 54,
            items: combined,
            occupiedSlots: combined.length,
            totalItems,
            comparatorSignal: signal,
            fillRatio,
            isEntity: false,
          });
          continue;
        }

        if ((s === 'chest' || s === 'trapped_chest') && st.properties.__chest_part === 'double_ext') {
          // Will be or was paired with its origin
          const facing = st.properties.facing || 'north';
          const [ox, oz] = facing === 'north' || facing === 'south' ? [x - 1, z] : [x, z - 1];
          if (inSchematicBounds(schem, ox, y, oz)) {
            const orig = getBlockAt(schem, ox, y, oz);
            if (orig.properties.__chest_part === 'double_origin') continue;
          }
        }

        consumedPositions.add(key);
        const items = parseItemList(te?.raw.Items);
        const totalItems = items.reduce((acc, it) => acc + it.count, 0);
        const { signal, fillRatio } = calcComparatorSignal112(items, spec.slots);
        const customName = typeof te?.raw.CustomName === 'string' ? stripFormatting(te.raw.CustomName) : undefined;

        result.push({
          id: `tile:${key}`,
          kind: spec.kind,
          blockId: st.name,
          title: customName || spec.title,
          customName,
          position: [x, y, z],
          positions: [[x, y, z]],
          slotCount: spec.slots,
          items,
          occupiedSlots: items.length,
          totalItems,
          comparatorSignal: signal,
          fillRatio,
          isEntity: false,
        });
      }
    }
  }

  // Extract entity inventories (hopper minecarts, chest minecarts, etc.)
  for (let i = 0; i < schem.entities.length; i++) {
    const ent = schem.entities[i];
    const s = shortName(ent.id);
    if (s !== 'chest_minecart' && s !== 'hopper_minecart' && !Array.isArray(ent.raw.Items)) {
      continue;
    }
    const items = parseItemList(ent.raw.Items);
    const slotCount = s === 'hopper_minecart' ? 5 : 27;
    const totalItems = items.reduce((acc, it) => acc + it.count, 0);
    const { signal, fillRatio } = calcComparatorSignal112(items, slotCount);
    const customName = typeof ent.raw.CustomName === 'string' ? stripFormatting(ent.raw.CustomName) : undefined;
    const pos: [number, number, number] = [
      Math.round(ent.x * 100) / 100,
      Math.round(ent.y * 100) / 100,
      Math.round(ent.z * 100) / 100,
    ];

    result.push({
      id: `entity:${i}`,
      kind: s === 'hopper_minecart' ? 'hopper_minecart' : s === 'chest_minecart' ? 'chest_minecart' : 'other',
      blockId: ent.id,
      title: customName || formatNiceName(ent.id),
      customName,
      position: pos,
      positions: [[Math.floor(ent.x), Math.floor(ent.y), Math.floor(ent.z)]],
      slotCount,
      items,
      occupiedSlots: items.length,
      totalItems,
      comparatorSignal: signal,
      fillRatio,
      isEntity: true,
    });
  }

  return result;
}

export interface MaterialEntry {
  key: string;
  blockId: string;
  /** Normalized 1.12.2 item ID for accurate material icon lookup */
  iconItemId: string;
  /** 1.12.2 metadata/damage value for colored/variant material icons */
  iconDamage: number;
  variantLabel: string;
  count: number;
  stacks: string;
}

const WOOD_DAMAGE_112: Record<string, number> = {
  oak: 0, spruce: 1, birch: 2, jungle: 3, acacia: 4, dark_oak: 5,
};
const STONE_DAMAGE_112: Record<string, number> = {
  stone: 0, granite: 1, smooth_granite: 2, diorite: 3, smooth_diorite: 4, andesite: 5, smooth_andesite: 6,
};
const DIRT_DAMAGE_112: Record<string, number> = { dirt: 0, coarse_dirt: 1, podzol: 2 };
const STONE_SLAB_DAMAGE_112: Record<string, number> = {
  stone: 0, sandstone: 1, wood_old: 2, cobblestone: 3, brick: 4, stone_brick: 5, nether_brick: 6, quartz: 7,
};
const STONEBRICK_DAMAGE_112: Record<string, number> = {
  stonebrick: 0, mossy_stonebrick: 1, cracked_stonebrick: 2, chiseled_stonebrick: 3,
};
const PRISMARINE_DAMAGE_112: Record<string, number> = {
  prismarine: 0, prismarine_bricks: 1, dark_prismarine: 2,
};
const SANDSTONE_DAMAGE_112: Record<string, number> = {
  sandstone: 0, chiseled_sandstone: 1, smooth_sandstone: 2,
};
const QUARTZ_DAMAGE_112: Record<string, number> = {
  default: 0, chiseled: 1, lines_y: 2, lines_x: 2, lines_z: 2,
};

function colorToDamage112(color?: string): number {
  if (!color) return 0;
  const c = color === 'light_gray' ? 'silver' : color;
  const idx = (COLORS_112 as readonly string[]).indexOf(c);
  return idx >= 0 ? idx : 0;
}

/**
 * Computes material counts (grouped by 1.12.2 variant/color where relevant, merging double slabs
 * into single slabs as +2, and resolving exact 1.12.2 iconItemId + iconDamage).
 */
export function computeMaterialList(schem: Schematic, slice?: SliceBounds): MaterialEntry[] {
  const { width, height, length, blocks, palette, regionIndex, regions } = schem;
  const minX = slice ? Math.max(0, slice.minX) : 0;
  const maxX = slice ? Math.min(width - 1, slice.maxX) : width - 1;
  const minY = slice ? Math.max(0, slice.minY) : 0;
  const maxY = slice ? Math.min(height - 1, slice.maxY) : height - 1;
  const minZ = slice ? Math.max(0, slice.minZ) : 0;
  const maxZ = slice ? Math.min(length - 1, slice.maxZ) : length - 1;

  const counts = new Map<
    string,
    { blockId: string; iconItemId: string; iconDamage: number; variantLabel: string; count: number }
  >();

  for (let y = minY; y <= maxY; y++) {
    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        const idx = voxelIndex(x, y, z, width, length);
        const pIdx = blocks[idx];
        if (pIdx === 0) continue;
        if (regionIndex && !regions[regionIndex[idx]]?.enabled) continue;

        const st = palette[pIdx];
        const s = shortName(st.name);
        if (s === 'air' || s === 'piston_head' || s === 'piston_extension') continue;
        if (s.endsWith('_door') && st.properties.half === 'upper') continue;
        if (s === 'double_plant' && st.properties.half === 'upper') continue;
        if (s === 'bed' && st.properties.part === 'head') continue;

        const color = st.properties.color;
        const variant = st.properties.variant || st.properties.type;

        // Merge double slabs into their corresponding single slab material (+2 count)
        let normShort = s;
        let addCount = 1;
        if (s === 'double_stone_slab') {
          normShort = 'stone_slab';
          addCount = 2;
        } else if (s === 'double_wooden_slab') {
          normShort = 'wooden_slab';
          addCount = 2;
        } else if (s === 'double_stone_slab2') {
          normShort = 'stone_slab2';
          addCount = 2;
        } else if (s === 'purpur_double_slab') {
          normShort = 'purpur_slab';
          addCount = 2;
        }

        let normBlockId = `minecraft:${normShort}`;
        let groupKey = normBlockId;
        let iconItemId = normBlockId;
        let iconDamage = 0;
        let label = formatNiceName(normBlockId);

        if (color) {
          groupKey = `${normBlockId}:${color}`;
          iconDamage = colorToDamage112(color);
          label = `${formatNiceName(color)} ${formatNiceName(normBlockId)}`;
        } else if (
          variant &&
          (normShort === 'stone' ||
            normShort === 'dirt' ||
            normShort === 'sand' ||
            normShort === 'planks' ||
            normShort === 'log' ||
            normShort === 'log2' ||
            normShort === 'leaves' ||
            normShort === 'leaves2' ||
            normShort === 'stone_slab' ||
            normShort === 'wooden_slab' ||
            normShort === 'stonebrick' ||
            normShort === 'prismarine' ||
            normShort === 'sandstone' ||
            normShort === 'red_sandstone' ||
            normShort === 'quartz_block' ||
            normShort === 'red_flower' ||
            normShort === 'tallgrass' ||
            normShort === 'double_plant')
        ) {
          groupKey = `${normBlockId}:${variant}`;
          label = `${formatNiceName(variant)} (${formatNiceName(normBlockId)})`;
          if (normShort === 'stone') iconDamage = STONE_DAMAGE_112[variant] ?? 0;
          else if (normShort === 'dirt') iconDamage = DIRT_DAMAGE_112[variant] ?? 0;
          else if (normShort === 'sand') iconDamage = variant === 'red_sand' ? 1 : 0;
          else if (normShort === 'planks' || normShort === 'wooden_slab') iconDamage = WOOD_DAMAGE_112[variant] ?? 0;
          else if (normShort === 'log' || normShort === 'leaves') iconDamage = (WOOD_DAMAGE_112[variant] ?? 0) & 3;
          else if (normShort === 'log2' || normShort === 'leaves2') iconDamage = variant === 'dark_oak' ? 1 : 0;
          else if (normShort === 'stone_slab') iconDamage = STONE_SLAB_DAMAGE_112[variant] ?? 0;
          else if (normShort === 'stonebrick') iconDamage = STONEBRICK_DAMAGE_112[variant] ?? 0;
          else if (normShort === 'prismarine') iconDamage = PRISMARINE_DAMAGE_112[variant] ?? 0;
          else if (normShort === 'sandstone' || normShort === 'red_sandstone') iconDamage = SANDSTONE_DAMAGE_112[variant] ?? 0;
          else if (normShort === 'quartz_block') iconDamage = QUARTZ_DAMAGE_112[variant] ?? 0;
        }

        // Normalize powered/unpowered/wall/standing block states into their item form
        if (normShort === 'powered_repeater' || normShort === 'unpowered_repeater') {
          groupKey = 'minecraft:repeater';
          iconItemId = 'minecraft:repeater';
          label = 'Redstone Repeater';
        } else if (normShort === 'powered_comparator' || normShort === 'unpowered_comparator') {
          groupKey = 'minecraft:comparator';
          iconItemId = 'minecraft:comparator';
          label = 'Redstone Comparator';
        } else if (normShort === 'unlit_redstone_torch' || normShort === 'redstone_torch') {
          groupKey = 'minecraft:redstone_torch';
          iconItemId = 'minecraft:redstone_torch';
          label = 'Redstone Torch';
        } else if (normShort === 'lit_redstone_lamp') {
          groupKey = 'minecraft:redstone_lamp';
          iconItemId = 'minecraft:redstone_lamp';
          label = 'Redstone Lamp';
        } else if (normShort === 'lit_furnace') {
          groupKey = 'minecraft:furnace';
          iconItemId = 'minecraft:furnace';
          label = 'Furnace';
        } else if (normShort === 'redstone_wire') {
          groupKey = 'minecraft:redstone';
          iconItemId = 'minecraft:redstone';
          label = 'Redstone Dust';
        } else if (normShort === 'standing_sign' || normShort === 'wall_sign') {
          groupKey = 'minecraft:sign';
          iconItemId = 'minecraft:sign';
          label = 'Sign';
        } else if (normShort === 'standing_banner' || normShort === 'wall_banner') {
          groupKey = 'minecraft:banner';
          iconItemId = 'minecraft:banner';
          label = 'Banner';
        } else if (normShort === 'daylight_detector_inverted') {
          groupKey = 'minecraft:daylight_detector';
          iconItemId = 'minecraft:daylight_detector';
          label = 'Daylight Sensor';
        } else if (normShort === 'flowing_water' || normShort === 'water') {
          groupKey = 'minecraft:water';
          iconItemId = 'minecraft:water_bucket';
          label = 'Water';
        } else if (normShort === 'flowing_lava' || normShort === 'lava') {
          groupKey = 'minecraft:lava';
          iconItemId = 'minecraft:lava_bucket';
          label = 'Lava';
        }

        const entry = counts.get(groupKey);
        if (entry) {
          entry.count += addCount;
        } else {
          counts.set(groupKey, { blockId: st.name, iconItemId, iconDamage, variantLabel: label, count: addCount });
        }
      }
    }
  }

  return Array.from(counts.entries())
    .map(([key, v]) => {
      const sb = Math.floor(v.count / 1728);
      const remAfterSb = v.count % 1728;
      const st = Math.floor(remAfterSb / 64);
      const rem = remAfterSb % 64;
      const parts: string[] = [];
      if (sb > 0) parts.push(`${sb} SB`);
      if (st > 0) parts.push(`${st}×64`);
      if (rem > 0) parts.push(`${rem}`);
      return {
        key,
        blockId: v.blockId,
        iconItemId: v.iconItemId,
        iconDamage: v.iconDamage,
        variantLabel: v.variantLabel,
        count: v.count,
        stacks: v.count >= 64 ? parts.join(' + ') : '',
      };
    })
    .sort((a, b) => b.count - a.count);
}

export interface SignInfo {
  position: [number, number, number];
  lines: string[];
}

export function extractSigns(schem: Schematic): SignInfo[] {
  const signs: SignInfo[] = [];
  for (const te of schem.tileEntities.values()) {
    const blk = shortName(getBlockAt(schem, te.x, te.y, te.z).name);
    const frontText = te.raw.front_text as Record<string, unknown> | undefined;
    const isSign =
      te.id === 'minecraft:sign' ||
      blk === 'standing_sign' ||
      blk === 'wall_sign' ||
      te.raw.Text1 !== undefined ||
      Array.isArray(frontText?.messages);
    if (!isSign) continue;
    const lines = Array.isArray(frontText?.messages)
      ? [0, 1, 2, 3].map((i) => stripFormatting(String((frontText!.messages as unknown[])[i] ?? '')))
      : [1, 2, 3, 4].map((n) => stripFormatting(String(te.raw[`Text${n}`] ?? '')));
    if (lines.some((l) => l.trim().length > 0)) {
      signs.push({ position: [te.x, te.y, te.z], lines });
    }
  }
  return signs;
}
