import { nbt, TAG_COMPOUND, TAG_DOUBLE, TAG_FLOAT, writeNbt, type TypedNbtTag } from './nbt';

/**
 * Generates an authentic Minecraft 1.12.2 .schematic (MCEdit/WorldEdit Alpha format)
 * representing a 2-slice 1.12.2 Item Sorter + Overflow Shulker Box + Hopper Minecart Unloader,
 * showcasing 1.12 wool/concrete, redstone wire climbing blocks, comparators, repeaters, torches,
 * double chests, filter hoppers (exact SS=3), nested shulker box inside a chest, water stream,
 * stained glass panes, stairs, and a hopper minecart entity!
 */
export function buildDemo112SchematicBytes(): Uint8Array {
  const W = 9;
  const H = 7;
  const L = 8;
  const vol = W * H * L;
  const blocks = new Uint8Array(vol);
  const data = new Uint8Array(vol);

  const set = (x: number, y: number, z: number, id: number, meta = 0) => {
    if (x < 0 || x >= W || y < 0 || y >= H || z < 0 || z >= L) return;
    const idx = (y * L + z) * W + x;
    blocks[idx] = id;
    data[idx] = meta;
  };

  // Floor: polished andesite (1:6) + cyan concrete (251:9) trim
  for (let z = 0; z < L; z++) {
    for (let x = 0; x < W; x++) {
      const border = x === 0 || x === W - 1 || z === 0 || z === L - 1;
      set(x, 0, z, border ? 251 : 1, border ? 9 : 6);
    }
  }

  // Two ImpulseSV sorter slices at x=2 and x=4 (facing -Z toward front chests at z=1..2)
  const sliceColors = [14, 11]; // red wool (35:14), blue wool (35:11)
  const sliceXs = [2, 4];

  for (let s = 0; s < sliceXs.length; s++) {
    const x = sliceXs[s];
    const col = sliceColors[s];

    // Double chest stacked (y=1 and y=2), facing north (meta 2) -> spans x and x+1!
    // Wait: to keep slices separated cleanly, put double chest at z=1 spanning z=1..2 facing west (meta 4) or east (meta 5)!
    // Actually facing west (meta 4) pairs along Z (z=1 and z=2)! That's super clean for 1-wide tileable ImpulseSV sorters!
    set(x, 1, 1, 54, 4); // chest facing west (pairs with z=2!)
    set(x, 1, 2, 54, 4);
    set(x, 2, 1, 146, 4); // trapped chest facing west (pairs with z=2!)
    set(x, 2, 2, 146, 4);

    // Hoppers feeding into chests (z=3, facing north=2)
    set(x, 1, 3, 154, 2); // bottom hopper -> bottom double chest
    set(x, 2, 3, 154, 2); // middle hopper -> top double chest (locked by torch below)
    // Filter hopper at y=3, z=3 pointing sideways east (meta 5) into wool block
    set(x, 3, 3, 154, 5);

    // Redstone sorter circuit behind z=3 (at z=4, 5, 6)
    // Wool blocks holding the circuit
    set(x, 1, 4, 35, col);
    set(x, 1, 5, 35, col);
    set(x, 1, 6, 35, col);
    set(x, 2, 5, 35, col);
    set(x, 3, 4, 35, col);
    set(x, 3, 5, 35, col);
    set(x, 2, 6, 35, col);

    // Redstone torch on north face of (x, 2, 4)? Attached to z=5 facing north (meta 4) at (x, 2, 4)
    set(x, 2, 4, 76, 4); // lit redstone torch locking middle hopper!
    // Repeater at (x, 1, 5) replaced: put repeater on top of (x,1,5) -> wait (x,2,5) is wool, let's put repeater at (x,1,5) facing north (meta 2) on floor!
    set(x, 1, 5, 93, 2); // unpowered_repeater facing north (into wool at (x,1,4)? Wait torch is on (x,2,4) attached to (x,2,5)!)
    // Actually standard ImpulseSV layout:
    // y=1: z=4 wool (with torch on north face? no torch at z=4 facing north into z=3 hopper -> torch at (x,2,4) needs wool at (x,2,5) or (x,1,4))
    // Put torch standing on (x,1,4) -> at (x,2,4) meta 5 (up), powering hopper at (x,2,3)
    set(x, 2, 4, 76, 5);
    // Repeater at (x, 1, 5) facing north (meta 2) powering wool at (x, 1, 4)
    set(x, 1, 5, 93, 2);
    // Comparator at (x, 4, 4)? No, filter hopper is at (x, 3, 3), so comparator sits on wool (x, 2, 4)?
    // Let's place filter hopper at (x, 3, 3), comparator at (x, 3, 4) reading from (x, 3, 3) facing south (meta 0)!
    // Wait: (x, 3, 4) needs solid block below it -> (x, 2, 4) is torch! So raise comparator + filter hopper by 1:
    // Clear and place cleanly:
    set(x, 3, 4, 0, 0);
    set(x, 3, 5, 0, 0);
    set(x, 2, 4, 76, 4); // torch on north face of (x, 2, 5)
    set(x, 3, 4, 35, col); // wool block above torch
    set(x, 3, 5, 35, col);
    set(x, 3, 6, 35, col);
    // Filter hopper at y=4, z=3 pointing east
    set(x, 4, 3, 154, 5);
    // Comparator at (x, 4, 4) facing south (0) powered!
    set(x, 4, 4, 150, 0); // powered_comparator facing south
    // Redstone dust at (x, 4, 5) power 3, (x, 4, 6) power 2, stepping down to (x, 3, 6) wait (x,3,6) is wool -> dust at (x, 4, 5), (x, 4, 6), and (x, 2, 6) dust power 1!
    set(x, 4, 5, 55, 3);
    set(x, 4, 6, 55, 2);
    set(x, 3, 6, 0, 0);
    set(x, 2, 6, 55, 1); // connects up side of (x,3,5)!

    // Packed ice water stream along y=5, z=3
    set(x, 5, 3, 174, 0);
    set(x, 5, 2, 95, 3); // light blue stained glass
    set(x, 5, 4, 95, 3);
  }

  // Water stream on packed ice running X=1..7 at y=5, z=3
  for (let x = 1; x <= 7; x++) {
    set(x, 4, 2, 160, 3); // light blue stained glass pane
    if (x !== 2 && x !== 4) {
      set(x, 4, 3, 174, 0); // packed ice
    }
    set(x, 5, 3, 9, x - 1); // water flowing level 0..6
    set(x, 5, 2, 95, 3); // light blue stained glass wall
    set(x, 5, 4, 95, 3);
  }

  // Shulker Box Loader / Storage showcase on the right (x=6..7)
  set(6, 1, 1, 229, 1); // purple_shulker_box facing up
  set(7, 1, 1, 223, 1); // yellow_shulker_box facing up
  set(6, 1, 2, 23, 2); // dispenser facing north
  set(7, 1, 2, 158, 2); // dropper facing north
  set(6, 1, 3, 218, 2); // observer facing north
  set(7, 1, 3, 29, 1); // sticky_piston facing up
  set(7, 2, 3, 165, 0); // slime block
  set(6, 2, 1, 61, 2); // furnace facing north
  set(7, 2, 1, 117, 7); // brewing stand with 3 bottles

  // Rail + Hopper Minecart unloader track at x=1, z=4..6, y=1
  set(1, 1, 4, 154, 0); // hopper facing down
  set(1, 2, 4, 27, 8); // powered golden_rail north_south
  set(1, 2, 5, 66, 0); // rail north_south
  set(1, 2, 6, 28, 0); // detector_rail north_south
  set(1, 1, 5, 152, 0); // redstone_block powering rail
  set(1, 1, 6, 42, 0); // iron_block

  // Architectural trim: oak stairs corner + birch fence + standing sign + redstone lamp
  set(0, 1, 1, 53, 0); // oak_stairs east
  set(0, 1, 2, 53, 3); // oak_stairs north (creates corner!)
  set(0, 1, 6, 85, 0); // oak fence
  set(0, 1, 7, 85, 0);
  set(1, 1, 7, 85, 0);
  set(3, 1, 1, 63, 8); // standing_sign facing north
  set(3, 2, 1, 124, 0); // lit_redstone_lamp
  set(3, 1, 2, 26, 2); // red bed foot
  set(3, 1, 3, 26, 10); // red bed head

  const itemTag = (slot: number, id: string, count: number, damage = 0, extra: Record<string, TypedNbtTag> = {}) =>
    nbt.compound({
      Slot: nbt.byte(slot),
      id: nbt.string(id),
      Count: nbt.byte(count),
      Damage: nbt.short(damage),
      ...extra,
    });

  // Nested Shulker Box item inside the Redstone/Diamond chest!
  const nestedShulkerItem = itemTag(4, 'minecraft:cyan_shulker_box', 1, 0, {
    tag: nbt.compound({
      display: nbt.compound({
        Name: nbt.string('Redstone Kit (1.12.2)'),
      }),
      BlockEntityTag: nbt.compound({
        Items: nbt.list(TAG_COMPOUND, [
          itemTag(0, 'minecraft:redstone', 64),
          itemTag(1, 'minecraft:repeater', 64),
          itemTag(2, 'minecraft:comparator', 64),
          itemTag(3, 'minecraft:hopper', 64),
          itemTag(4, 'minecraft:observer', 64),
          itemTag(5, 'minecraft:sticky_piston', 64),
          itemTag(6, 'minecraft:slime', 64),
          itemTag(7, 'minecraft:redstone_torch', 64),
        ]),
      }),
    }),
  });

  const tileEntities: TypedNbtTag[] = [
    // Filter Hopper #1 (Diamond filter: 41 diamonds + 4x1 renamed filter sticks => Comparator SS=3!)
    nbt.compound({
      id: nbt.string('minecraft:hopper'),
      x: nbt.int(2),
      y: nbt.int(4),
      z: nbt.int(3),
      CustomName: nbt.string('Diamond Filter (SS=2 rest)'),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:diamond', 41),
        itemTag(1, 'minecraft:stick', 1, 0, { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string('Filter Block') }) }) }),
        itemTag(2, 'minecraft:stick', 1, 0, { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string('Filter Block') }) }) }),
        itemTag(3, 'minecraft:stick', 1, 0, { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string('Filter Block') }) }) }),
        itemTag(4, 'minecraft:stick', 1, 0, { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string('Filter Block') }) }) }),
      ]),
    }),
    // Filter Hopper #2 (Iron Ingot filter)
    nbt.compound({
      id: nbt.string('minecraft:hopper'),
      x: nbt.int(4),
      y: nbt.int(4),
      z: nbt.int(3),
      CustomName: nbt.string('Iron Filter (SS=2 rest)'),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:iron_ingot', 41),
        itemTag(1, 'minecraft:paper', 1, 0, { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string('Filter Paper') }) }) }),
        itemTag(2, 'minecraft:paper', 1, 0, { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string('Filter Paper') }) }) }),
        itemTag(3, 'minecraft:paper', 1, 0, { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string('Filter Paper') }) }) }),
        itemTag(4, 'minecraft:paper', 1, 0, { tag: nbt.compound({ display: nbt.compound({ Name: nbt.string('Filter Paper') }) }) }),
      ]),
    }),
    // Double Chest #1 (top half z=1, bottom half z=2)
    nbt.compound({
      id: nbt.string('minecraft:chest'),
      x: nbt.int(2),
      y: nbt.int(1),
      z: nbt.int(1),
      CustomName: nbt.string('Diamond Bulk Storage'),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:diamond', 64),
        itemTag(1, 'minecraft:diamond', 64),
        itemTag(2, 'minecraft:diamond_block', 32),
        itemTag(3, 'minecraft:diamond_pickaxe', 1, 0, {
          tag: nbt.compound({
            display: nbt.compound({ Name: nbt.string('Perimeter Pick') }),
            ench: nbt.list(TAG_COMPOUND, [
              nbt.compound({ id: nbt.short(32), lvl: nbt.short(5) }),
              nbt.compound({ id: nbt.short(34), lvl: nbt.short(3) }),
              nbt.compound({ id: nbt.short(70), lvl: nbt.short(1) }),
            ]),
          }),
        }),
        nestedShulkerItem,
      ]),
    }),
    nbt.compound({
      id: nbt.string('minecraft:chest'),
      x: nbt.int(2),
      y: nbt.int(1),
      z: nbt.int(2),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:emerald', 64),
        itemTag(1, 'minecraft:gold_ingot', 64),
        itemTag(2, 'minecraft:ender_pearl', 16),
      ]),
    }),
    // Double Chest #2 (Iron storage)
    nbt.compound({
      id: nbt.string('minecraft:chest'),
      x: nbt.int(4),
      y: nbt.int(1),
      z: nbt.int(1),
      CustomName: nbt.string('Iron Ingot Storage'),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:iron_ingot', 64),
        itemTag(1, 'minecraft:iron_ingot', 64),
        itemTag(2, 'minecraft:iron_block', 64),
        itemTag(3, 'minecraft:hopper', 18),
      ]),
    }),
    // Purple Shulker Box at (6, 1, 1)
    nbt.compound({
      id: nbt.string('minecraft:shulker_box'),
      x: nbt.int(6),
      y: nbt.int(1),
      z: nbt.int(1),
      CustomName: nbt.string('Tech Components'),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:observer', 64),
        itemTag(1, 'minecraft:piston', 64),
        itemTag(2, 'minecraft:sticky_piston', 64),
        itemTag(3, 'minecraft:slime', 64),
        itemTag(4, 'minecraft:redstone_block', 64),
        itemTag(9, 'minecraft:hopper', 64),
        itemTag(10, 'minecraft:dropper', 64),
        itemTag(11, 'minecraft:dispenser', 64),
      ]),
    }),
    // Dispenser at (6, 1, 2)
    nbt.compound({
      id: nbt.string('minecraft:dispenser'),
      x: nbt.int(6),
      y: nbt.int(1),
      z: nbt.int(2),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:purple_shulker_box', 1),
        itemTag(4, 'minecraft:water_bucket', 1),
        itemTag(8, 'minecraft:tnt', 64),
      ]),
    }),
    // Furnace at (6, 2, 1)
    nbt.compound({
      id: nbt.string('minecraft:furnace'),
      x: nbt.int(6),
      y: nbt.int(2),
      z: nbt.int(1),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:iron_ore', 64),
        itemTag(1, 'minecraft:coal', 32),
        itemTag(2, 'minecraft:iron_ingot', 17),
      ]),
    }),
    // Sign at (3, 1, 1)
    nbt.compound({
      id: nbt.string('minecraft:sign'),
      x: nbt.int(3),
      y: nbt.int(1),
      z: nbt.int(1),
      Text1: nbt.string('1.12.2 Sorter'),
      Text2: nbt.string('Click any chest'),
      Text3: nbt.string('or hopper to'),
      Text4: nbt.string('see inventory!'),
    }),
    // Red bed TileEntities
    nbt.compound({ id: nbt.string('minecraft:bed'), x: nbt.int(3), y: nbt.int(1), z: nbt.int(2), color: nbt.int(14) }),
    nbt.compound({ id: nbt.string('minecraft:bed'), x: nbt.int(3), y: nbt.int(1), z: nbt.int(3), color: nbt.int(14) }),
  ];

  const entities: TypedNbtTag[] = [
    nbt.compound({
      id: nbt.string('minecraft:hopper_minecart'),
      CustomName: nbt.string('Unloader Cart'),
      Pos: nbt.list(TAG_DOUBLE, [nbt.double(1.5), nbt.double(2.1), nbt.double(5.5)]),
      Rotation: nbt.list(TAG_FLOAT, [nbt.float(90), nbt.float(0)]),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:redstone', 64),
        itemTag(1, 'minecraft:glowstone_dust', 48),
        itemTag(2, 'minecraft:quartz', 64),
      ]),
    }),
  ];

  return writeNbt(
    'Schematic',
    {
      Width: nbt.short(W),
      Height: nbt.short(H),
      Length: nbt.short(L),
      Materials: nbt.string('Alpha'),
      Author: nbt.string('schematic-viewer-1.12'),
      Blocks: nbt.byteArray(blocks),
      Data: nbt.byteArray(data),
      TileEntities: nbt.list(TAG_COMPOUND, tileEntities),
      Entities: nbt.list(TAG_COMPOUND, entities),
    },
    true
  );
}

/**
 * Generates an authentic Minecraft 1.12.2 .litematic (Version 4, DataVersion 1343)
 * with NEGATIVE region sizes (testing Litematica's classic negative-size quirk!),
 * pre-flattening 1.12.2 BlockStatePalette entries (minecraft:wool[color=red],
 * minecraft:planks[variant=spruce], minecraft:stone_slab[variant=cobblestone], etc.),
 * and populated container TileEntities!
 */
export function buildDemo112LitematicBytes(): Uint8Array {
  const absX = 5;
  const absY = 4;
  const absZ = 5;

  const paletteEntries: Array<{ Name: string; Properties?: Record<string, string> }> = [
    { Name: 'minecraft:air' },
    { Name: 'minecraft:planks', Properties: { variant: 'spruce' } },
    { Name: 'minecraft:wool', Properties: { color: 'silver' } },
    { Name: 'minecraft:wool', Properties: { color: 'orange' } },
    { Name: 'minecraft:stone_slab', Properties: { variant: 'stone_brick', half: 'bottom' } },
    { Name: 'minecraft:chest', Properties: { facing: 'north' } },
    { Name: 'minecraft:hopper', Properties: { facing: 'down', enabled: 'true' } },
    { Name: 'minecraft:redstone_wire', Properties: { power: '12', north: 'none', east: 'none', south: 'none', west: 'none' } },
    { Name: 'minecraft:unpowered_repeater', Properties: { facing: 'east', delay: '2', locked: 'false' } },
    { Name: 'minecraft:lime_shulker_box', Properties: { facing: 'up' } },
  ];

  const vol = absX * absY * absZ;
  const indices = new Array<number>(vol).fill(0);
  const set = (x: number, y: number, z: number, p: number) => {
    indices[(y * absZ + z) * absX + x] = p;
  };

  for (let z = 0; z < absZ; z++) {
    for (let x = 0; x < absX; x++) {
      set(x, 0, z, (x + z) % 2 === 0 ? 1 : 2);
    }
  }
  set(1, 1, 1, 5); // double chest left
  set(2, 1, 1, 5); // double chest right
  set(1, 2, 1, 6); // hopper above chest
  set(3, 1, 1, 9); // lime shulker box
  set(1, 1, 3, 3); // orange wool
  set(1, 2, 3, 7); // redstone dust
  set(2, 2, 3, 7); // redstone dust
  set(2, 1, 3, 3); // orange wool
  set(3, 1, 3, 8); // repeater
  set(4, 1, 2, 4); // stone brick slab

  // Pack LitematicaBitArray (bitsPerEntry = 4 for 10 palette entries)
  const bitsPerEntry = Math.max(2, Math.ceil(Math.log2(paletteEntries.length)));
  const bitsBig = BigInt(bitsPerEntry);
  const longCount = Math.ceil((vol * bitsPerEntry) / 64);
  const longs = new BigInt64Array(longCount);

  for (let i = 0; i < vol; i++) {
    const val = BigInt(indices[i]);
    const bitOffset = BigInt(i) * bitsBig;
    const startLong = Number(bitOffset >> 6n);
    const startBit = bitOffset & 63n;
    const endLong = Number((bitOffset + bitsBig - 1n) >> 6n);
    longs[startLong] = BigInt.asIntN(64, BigInt.asUintN(64, longs[startLong]) | (val << startBit));
    if (endLong !== startLong) {
      longs[endLong] = BigInt.asIntN(64, BigInt.asUintN(64, longs[endLong]) | (val >> (64n - startBit)));
    }
  }

  const paletteNbt = paletteEntries.map((entry) => {
    const fields: Record<string, TypedNbtTag> = { Name: nbt.string(entry.Name) };
    if (entry.Properties) {
      const pFields: Record<string, TypedNbtTag> = {};
      for (const [k, v] of Object.entries(entry.Properties)) pFields[k] = nbt.string(v);
      fields.Properties = nbt.compound(pFields);
    }
    return nbt.compound(fields);
  });

  const item = (slot: number, id: string, count: number) =>
    nbt.compound({ Slot: nbt.byte(slot), id: nbt.string(id), Count: nbt.byte(count), Damage: nbt.short(0) });

  return writeNbt(
    '',
    {
      Version: nbt.int(4),
      MinecraftDataVersion: nbt.int(1343),
      Metadata: nbt.compound({
        Name: nbt.string('1.12.2 Litematic Demo'),
        Author: nbt.string('schematic-viewer-1.12'),
        Description: nbt.string('1.12.2 Litematic with negative region size & inventories'),
        RegionCount: nbt.int(1),
        TotalBlocks: nbt.int(34),
        TotalVolume: nbt.int(vol),
        EnclosingSize: nbt.compound({ x: nbt.int(absX), y: nbt.int(absY), z: nbt.int(absZ) }),
      }),
      Regions: nbt.compound({
        MainRegion: nbt.compound({
          Position: nbt.compound({ x: nbt.int(4), y: nbt.int(0), z: nbt.int(4) }),
          // Intentionally negative X and Z size to verify Litematica negative bounds handling!
          Size: nbt.compound({ x: nbt.int(-absX), y: nbt.int(absY), z: nbt.int(-absZ) }),
          BlockStatePalette: nbt.list(TAG_COMPOUND, paletteNbt),
          BlockStates: nbt.longArray(longs),
          TileEntities: nbt.list(TAG_COMPOUND, [
            nbt.compound({
              id: nbt.string('minecraft:chest'),
              x: nbt.int(1),
              y: nbt.int(1),
              z: nbt.int(1),
              CustomName: nbt.string('Litematic Double Chest'),
              Items: nbt.list(TAG_COMPOUND, [
                item(0, 'minecraft:redstone', 64),
                item(1, 'minecraft:diamond', 16),
              ]),
            }),
            nbt.compound({
              id: nbt.string('minecraft:hopper'),
              x: nbt.int(1),
              y: nbt.int(2),
              z: nbt.int(1),
              Items: nbt.list(TAG_COMPOUND, [item(0, 'minecraft:gold_ingot', 23)]),
            }),
            nbt.compound({
              id: nbt.string('minecraft:shulker_box'),
              x: nbt.int(3),
              y: nbt.int(1),
              z: nbt.int(1),
              CustomName: nbt.string('Lime Box'),
              Items: nbt.list(TAG_COMPOUND, [item(0, 'minecraft:emerald', 64), item(1, 'minecraft:slime_ball', 32)]),
            }),
          ]),
          Entities: nbt.list(TAG_COMPOUND, []),
        }),
      }),
    },
    true
  );
}

/**
 * Generates an architectural Minecraft 1.12.2 .schematic showcase:
 * "Lantern Watchtower & Portal Shrine" (11x13x11) featuring stone brick masonry,
 * spruce timber framing, glowing sea lanterns & lit redstone lamps, obsidian portal arch
 * with stained glass, stair roofs, cobblestone walls, armory chest, and brewing station.
 */
export function buildDemo112WatchtowerBytes(): Uint8Array {
  const W = 11;
  const H = 13;
  const L = 11;
  const vol = W * H * L;
  const blocks = new Uint8Array(vol);
  const data = new Uint8Array(vol);

  const set = (x: number, y: number, z: number, id: number, meta = 0) => {
    if (x < 0 || x >= W || y < 0 || y >= H || z < 0 || z >= L) return;
    const idx = (y * L + z) * W + x;
    blocks[idx] = id;
    data[idx] = meta;
  };

  // Courtyard stone plinth + grass lawn + stone brick path
  for (let z = 0; z < L; z++) {
    for (let x = 0; x < W; x++) {
      const border = x === 0 || x === W - 1 || z === 0 || z === L - 1;
      const centerPath = (x >= 4 && x <= 6) || (z >= 4 && z <= 6);
      if (border) {
        set(x, 0, z, 98, (x + z) % 3 === 0 ? 1 : 0); // stone brick / mossy
      } else if (centerPath) {
        set(x, 0, z, 98, (x + z) % 4 === 0 ? 2 : 0); // stone brick / cracked
      } else {
        set(x, 0, z, 2, 0); // grass
      }
    }
  }

  // Corner garden lanterns & bushes
  for (const [cx, cz] of [[1, 1], [9, 1], [1, 9], [9, 9]]) {
    set(cx, 1, cz, 139, 0); // cobblestone wall post
    set(cx, 2, cz, 169, 0); // sea lantern
    set(cx, 3, cz, 44, 5);  // stone brick slab cap
  }
  // Foliage accents
  set(2, 1, 1, 18, 1); set(1, 1, 2, 18, 1); // spruce leaves
  set(8, 1, 1, 18, 1); set(9, 1, 2, 18, 1);
  set(2, 1, 9, 18, 1); set(1, 1, 8, 18, 1);
  set(8, 1, 9, 18, 1); set(9, 1, 8, 18, 1);

  // Main Tower base (x=3..7, z=3..7, y=1..8)
  for (let y = 1; y <= 8; y++) {
    for (let z = 3; z <= 7; z++) {
      for (let x = 3; x <= 7; x++) {
        const onX = x === 3 || x === 7;
        const onZ = z === 3 || z === 7;
        if (!onX && !onZ) continue;
        if (onX && onZ) {
          // Spruce log corner pillars
          set(x, y, z, 17, 1);
        } else if (y === 1) {
          // Chiseled / regular stone brick base, open front doorway on north (z=3, x=5)
          if (z === 3 && x === 5) continue;
          set(x, y, z, 98, (x + z) % 2 === 0 ? 0 : 1);
        } else if (y === 2 && z === 3 && x === 5) {
          // Front archway opening
          continue;
        } else if (y === 4 || y === 8) {
          // Horizontal spruce beam belt
          set(x, y, z, 5, 1); // spruce planks
        } else if ((y === 5 || y === 6) && (x === 5 || z === 5)) {
          // Stained glass lancet windows (magenta/purple)
          set(x, y, z, 95, y === 5 ? 10 : 2);
        } else {
          set(x, y, z, 98, (x + y + z) % 5 === 0 ? 2 : 0);
        }
      }
    }
  }

  // Interior floor at y=4 + glowing core lanterns
  for (let z = 4; z <= 6; z++) {
    for (let x = 4; x <= 6; x++) {
      set(x, 4, z, 5, 1); // spruce planks upper floor
    }
  }
  set(5, 1, 5, 169, 0); // ground floor floor-inlay sea lantern? Put at y=0 center!
  set(5, 0, 5, 169, 0);
  set(5, 1, 5, 0, 0);

  // Obsidian Portal Archway on the rear exterior face (z=7, y=1..5)
  for (let y = 1; y <= 5; y++) {
    set(4, y, 7, 49, 0); // obsidian
    set(6, y, 7, 49, 0);
  }
  set(5, 1, 7, 49, 0);
  set(5, 5, 7, 49, 0);
  for (let y = 2; y <= 4; y++) {
    set(5, y, 7, 95, 10); // purple stained glass portal glow
  }

  // Interior Armory Chest, Brewing Stand, Anvil & Enchanting Table
  set(4, 1, 6, 54, 2);  // chest facing north
  set(6, 1, 6, 117, 7); // brewing stand
  set(4, 1, 4, 116, 0); // enchanting table
  set(6, 1, 4, 145, 0); // anvil
  set(4, 2, 2, 68, 2);  // wall sign facing north on z=3 pillar

  // Cantilevered Balcony & Battlements (y=8..9)
  for (let z = 2; z <= 8; z++) {
    for (let x = 2; x <= 8; x++) {
      const outer = x === 2 || x === 8 || z === 2 || z === 8;
      if (!outer) continue;
      set(x, 8, z, 44, 13); // upper stone brick slab overhang
      const crenel = (x + z) % 2 === 0;
      if (crenel) {
        set(x, 9, z, 98, 0);
      } else {
        set(x, 9, z, 85, 0); // oak fence railing
      }
    }
  }

  // Lantern Spire Roof (y=9..12)
  for (let z = 3; z <= 7; z++) {
    for (let x = 3; x <= 7; x++) {
      const edge = x === 3 || x === 7 || z === 3 || z === 7;
      if (edge) {
        // Stairs sloping inward
        if (z === 3) set(x, 9, z, 134, 2);      // spruce stairs facing south
        else if (z === 7) set(x, 9, z, 134, 3); // spruce stairs facing north
        else if (x === 3) set(x, 9, z, 134, 0); // spruce stairs facing east
        else set(x, 9, z, 134, 1);              // spruce stairs facing west
      } else {
        set(x, 9, z, 5, 1);
      }
    }
  }

  // Beacon Lantern Chamber (y=10..11)
  set(4, 10, 4, 139, 0); set(6, 10, 4, 139, 0);
  set(4, 10, 6, 139, 0); set(6, 10, 6, 139, 0);
  set(5, 10, 5, 124, 0); // lit redstone lamp core!
  set(5, 11, 5, 169, 0); // sea lantern crown!
  set(5, 10, 4, 95, 1); set(5, 10, 6, 95, 1); // orange stained glass lantern panes
  set(4, 10, 5, 95, 1); set(6, 10, 5, 95, 1);

  // Spire cap (y=11..12)
  for (let z = 4; z <= 6; z++) {
    for (let x = 4; x <= 6; x++) {
      if (x === 5 && z === 5) continue;
      set(x, 11, z, 44, 5); // stone brick slab
    }
  }
  set(5, 12, 5, 139, 0); // spire tip

  const itemTag = (slot: number, id: string, count: number, damage = 0, extra: Record<string, TypedNbtTag> = {}) =>
    nbt.compound({
      Slot: nbt.byte(slot),
      id: nbt.string(id),
      Count: nbt.byte(count),
      Damage: nbt.short(damage),
      ...extra,
    });

  const tileEntities: TypedNbtTag[] = [
    nbt.compound({
      id: nbt.string('minecraft:chest'),
      x: nbt.int(4),
      y: nbt.int(1),
      z: nbt.int(6),
      CustomName: nbt.string('Watchtower Armory'),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:diamond_sword', 1, 0, {
          tag: nbt.compound({
            display: nbt.compound({ Name: nbt.string('Obsidian Edge') }),
            ench: nbt.list(TAG_COMPOUND, [
              nbt.compound({ id: nbt.short(16), lvl: nbt.short(5) }),
              nbt.compound({ id: nbt.short(20), lvl: nbt.short(2) }),
              nbt.compound({ id: nbt.short(70), lvl: nbt.short(1) }),
            ]),
          }),
        }),
        itemTag(1, 'minecraft:bow', 1, 0, {
          tag: nbt.compound({
            ench: nbt.list(TAG_COMPOUND, [
              nbt.compound({ id: nbt.short(48), lvl: nbt.short(5) }),
              nbt.compound({ id: nbt.short(51), lvl: nbt.short(1) }),
            ]),
          }),
        }),
        itemTag(2, 'minecraft:arrow', 64),
        itemTag(3, 'minecraft:golden_apple', 16),
        itemTag(4, 'minecraft:ender_pearl', 16),
        itemTag(9, 'minecraft:torch', 64),
        itemTag(10, 'minecraft:sea_lantern', 32),
      ]),
    }),
    nbt.compound({
      id: nbt.string('minecraft:brewing_stand'),
      x: nbt.int(6),
      y: nbt.int(1),
      z: nbt.int(6),
      CustomName: nbt.string('Tower Alchemy'),
      Items: nbt.list(TAG_COMPOUND, [
        itemTag(0, 'minecraft:potion', 1, 0, { tag: nbt.compound({ Potion: nbt.string('minecraft:strong_healing') }) }),
        itemTag(1, 'minecraft:potion', 1, 0, { tag: nbt.compound({ Potion: nbt.string('minecraft:long_fire_resistance') }) }),
        itemTag(2, 'minecraft:potion', 1, 0, { tag: nbt.compound({ Potion: nbt.string('minecraft:strong_swiftness') }) }),
        itemTag(3, 'minecraft:nether_wart', 32),
        itemTag(4, 'minecraft:blaze_powder', 16),
      ]),
    }),
    nbt.compound({
      id: nbt.string('minecraft:sign'),
      x: nbt.int(4),
      y: nbt.int(2),
      z: nbt.int(2),
      Text1: nbt.string('Lantern Spire'),
      Text2: nbt.string('1.12.2 Showcase'),
      Text3: nbt.string('Armory & Portal'),
      Text4: nbt.string('Try Golden Hour!'),
    }),
  ];

  return writeNbt(
    'Schematic',
    {
      Width: nbt.short(W),
      Height: nbt.short(H),
      Length: nbt.short(L),
      Materials: nbt.string('Alpha'),
      Author: nbt.string('schematic-viewer-1.12'),
      Blocks: nbt.byteArray(blocks),
      Data: nbt.byteArray(data),
      TileEntities: nbt.list(TAG_COMPOUND, tileEntities),
      Entities: nbt.list(TAG_COMPOUND, []),
    },
    true
  );
}
