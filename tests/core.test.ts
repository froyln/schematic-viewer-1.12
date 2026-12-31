import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDemo112LitematicBytes,
  buildDemo112SchematicBytes,
  calcComparatorSignal112,
  getBlockAt,
  legacyBlockTo112State,
  loadSchematicFromBytes,
  nbt,
  parseNbt,
  resolve112BlockstateAsset,
  writeNbt,
} from '../src/core';

describe('NBT reader/writer', () => {
  it('round-trips gzipped NBT including LongArray and nested compounds', () => {
    const longs = new BigInt64Array([0x123456789abcdef0n, -42n, 0n]);
    const bytes = writeNbt('Root', {
      name: nbt.string('test-1.12'),
      count: nbt.int(1343),
      states: nbt.longArray(longs),
    });
    const parsed = parseNbt(bytes);
    expect(parsed.name).toBe('Root');
    expect(parsed.value.name).toBe('test-1.12');
    expect(parsed.value.count).toBe(1343);
    const outLongs = parsed.value.states as BigInt64Array;
    expect(outLongs.length).toBe(3);
    expect(outLongs[0]).toBe(0x123456789abcdef0n);
    expect(outLongs[1]).toBe(-42n);
  });
});

describe('1.12.2 Legacy .schematic parsing, actual-state & inventories', () => {
  const loaded = loadSchematicFromBytes(buildDemo112SchematicBytes(), 'demo-1.12.2-sorter.schematic');
  const s = loaded.schematic;

  it('parses dimensions and 1.12.2 block states accurately', () => {
    expect(s.format).toBe('schematic');
    expect(s.width).toBe(9);
    expect(s.height).toBe(7);
    expect(s.length).toBe(8);
    expect(loaded.nonAirBlocks).toBeGreaterThan(80);
    // Cyan concrete trim at (0,0,0)
    const corner = getBlockAt(s, 0, 0, 0);
    expect(corner.name).toBe('minecraft:concrete');
    expect(corner.properties.color).toBe('cyan');
  });

  it('computes 1.12.2 actual states (double chests, redstone wire up/side, stair corners, bed color)', () => {
    // Double chest at (2,1,1) + (2,1,2) facing west
    const c1 = getBlockAt(s, 2, 1, 1);
    const c2 = getBlockAt(s, 2, 1, 2);
    expect(c1.name).toBe('minecraft:chest');
    expect(c1.properties.__chest_part).toBe('double_origin');
    expect(c2.properties.__chest_part).toBe('double_ext');

    // Redstone dust at (2,4,5) connects north to comparator at (2,4,4) and south to dust at (2,4,6)
    const dust = getBlockAt(s, 2, 4, 5);
    expect(dust.name).toBe('minecraft:redstone_wire');
    expect(dust.properties.north).toBe('side');
    expect(dust.properties.south).toBe('side');

    // Stairs corner at (0,1,2)
    const stair = getBlockAt(s, 0, 1, 2);
    expect(stair.name).toBe('minecraft:oak_stairs');
    expect(stair.properties.shape).not.toBe('straight');

    // Bed color from TileEntity
    const bed = getBlockAt(s, 3, 1, 2);
    expect(bed.name).toBe('minecraft:bed');
    expect(bed.properties.color).toBe('red');
  });

  it('extracts double chests, filter hoppers (exact SS=3), nested shulkers, and hopper minecarts', () => {
    // Diamond filter hopper: 41 diamonds + 4x1 sticks => 45/320 = 0.140625 => floor(0.140625*14)+1 = 2? Wait:
    // Wait: let's verify Minecraft's exact comparator formula!
    // 41/64 + 4*(1/64) = 45/64 = 0.703125; divided by 5 slots = 0.140625; 0.140625 * 14 = 1.96875 -> floor = 1 + 1 = 2!
    // Wait: 41+4 = 45 items gives SS=2, and 46 items (42+4) gives SS=3 (that's why ImpulseSV filter sits at 41 -> SS=2, and 42nd item triggers SS=3!)
    const filterHopper = loaded.inventories.find((i) => i.title.includes('Diamond Filter'));
    expect(filterHopper).toBeDefined();
    expect(filterHopper!.slotCount).toBe(5);
    expect(filterHopper!.totalItems).toBe(45);
    expect(filterHopper!.comparatorSignal).toBe(2);

    // Adding 1 more diamond (42 + 4 = 46 items) crosses threshold to SS=3!
    const ss46 = calcComparatorSignal112(
      [
        { slot: 0, id: 'minecraft:diamond', count: 42, damage: 0 },
        { slot: 1, id: 'minecraft:stick', count: 1, damage: 0 },
        { slot: 2, id: 'minecraft:stick', count: 1, damage: 0 },
        { slot: 3, id: 'minecraft:stick', count: 1, damage: 0 },
        { slot: 4, id: 'minecraft:stick', count: 1, damage: 0 },
      ],
      5
    );
    expect(ss46.signal).toBe(3);

    // Double chest merges both halves into 54 slots + nested shulker box!
    const bulkChest = loaded.inventories.find((i) => i.title === 'Diamond Bulk Storage');
    expect(bulkChest).toBeDefined();
    expect(bulkChest!.kind).toBe('double_chest');
    expect(bulkChest!.slotCount).toBe(54);
    expect(bulkChest!.positions.length).toBe(2);
    const shulkerItem = bulkChest!.items.find((it) => it.id === 'minecraft:cyan_shulker_box');
    expect(shulkerItem).toBeDefined();
    expect(shulkerItem!.shulkerItems?.length).toBe(8);

    // Hopper minecart entity inventory
    const cart = loaded.inventories.find((i) => i.kind === 'hopper_minecart');
    expect(cart).toBeDefined();
    expect(cart!.isEntity).toBe(true);
    expect(cart!.totalItems).toBe(64 + 48 + 64);
  });
});

describe('1.12.2 .litematic negative-size & BitArray parsing', () => {
  it('accurately decodes 1.12.2 negative-size regions, pre-flattening palette, and TileEntities', () => {
    const loaded = loadSchematicFromBytes(buildDemo112LitematicBytes(), 'demo-1.12.2.litematic');
    const s = loaded.schematic;
    expect(s.format).toBe('litematic');
    expect(s.dataVersion).toBe(1343);
    expect(s.width).toBe(5);
    expect(s.height).toBe(4);
    expect(s.length).toBe(5);

    expect(getBlockAt(s, 0, 0, 0).name).toBe('minecraft:planks');
    expect(getBlockAt(s, 0, 0, 0).properties.variant).toBe('spruce');
    expect(getBlockAt(s, 1, 0, 0).name).toBe('minecraft:wool');
    expect(getBlockAt(s, 1, 0, 0).properties.color).toBe('silver');

    // Double chest paired along X (facing north)
    const chest = loaded.inventories.find((i) => i.title === 'Litematic Double Chest');
    expect(chest).toBeDefined();
    expect(chest!.kind).toBe('double_chest');
    expect(chest!.slotCount).toBe(54);
    expect(chest!.totalItems).toBe(80);

    // Lime shulker box
    const lime = loaded.inventories.find((i) => i.title === 'Lime Box');
    expect(lime).toBeDefined();
    expect(lime!.kind).toBe('shulker_box');
    expect(lime!.totalItems).toBe(96);
  });
});

describe('1.12.2 Blockstate asset file mapping', () => {
  it('maps 1.12.2 legacy blocks to real extracted 1.12.2 models.json blockstate files', () => {
    const modelsPath = path.resolve(__dirname, '../public/assets-1.12/models.json');
    const models = JSON.parse(fs.readFileSync(modelsPath, 'utf8')) as { blockstates: Record<string, unknown> };

    const samples = [
      legacyBlockTo112State(35, 8), // silver wool
      legacyBlockTo112State(5, 1), // spruce planks
      legacyBlockTo112State(1, 2), // smooth granite
      legacyBlockTo112State(17, 5), // spruce log axis=x
      legacyBlockTo112State(44, 13), // upper stone brick slab
      legacyBlockTo112State(155, 3), // quartz pillar lines_x
      legacyBlockTo112State(159, 8), // silver stained hardened clay
      legacyBlockTo112State(251, 9), // cyan concrete
      legacyBlockTo112State(218, 2), // observer north
      legacyBlockTo112State(154, 5), // hopper east
      legacyBlockTo112State(93, 2), // unpowered repeater
      legacyBlockTo112State(150, 0), // powered comparator
    ];

    for (const st of samples) {
      const { file } = resolve112BlockstateAsset(st);
      expect(models.blockstates[file], `Missing blockstate file "${file}" for ${st.name}`).toBeDefined();
    }
  });
});
