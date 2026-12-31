import fs from 'node:fs';
import path from 'node:path';
import { zlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  applyPaletteReplacements,
  buildDemo112LitematicBytes,
  buildDemo112SchematicBytes,
  calcComparatorSignal112,
  getBlockAt,
  getReplacementCatalog112,
  LEGACY_ITEM_IDS_112,
  legacyBlockTo112State,
  loadSchematicFromBytes,
  nbt,
  parseNbt,
  resolve112BlockstateAsset,
  TAG_COMPOUND,
  writeNbt,
  type BlockReplacementRule,
} from '../src/core';
import { resolveItemIconCoords, type AtlasManifest, type ItemsAtlasManifest, type ModelsManifest } from '../src/renderer/assets';
import { ModelResolver112 } from '../src/renderer/modelResolver';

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

  it('resolves ALL 256x16 Minecraft 1.12.2 legacy blocks with ZERO missing textures and ZERO variant mismatches', () => {
    const models = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../public/assets-1.12/models.json'), 'utf8')
    ) as ModelsManifest;
    const atlas = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../public/assets-1.12/atlas.json'), 'utf8')
    ) as AtlasManifest;
    const resolver = new ModelResolver112(models, atlas);

    const mismatches: string[] = [];
    const missingTex: string[] = [];
    for (let id = 1; id <= 255; id++) {
      if (id === 253 || id === 254) continue;
      for (let data = 0; data < 16; data++) {
        const st = legacyBlockTo112State(id, data);
        const s = st.name.replace(/^minecraft:/, '');
        if (s === 'air' || s === 'barrier' || s === 'structure_void') continue;

        const { file, props } = resolve112BlockstateAsset(st);
        const bs = models.blockstates[file];
        if (bs?.variants && !bs.variants.normal && !bs.variants[''] && !(props.__variantKey && bs.variants[props.__variantKey])) {
          const exact = Object.keys(bs.variants).some((vKey) =>
            vKey.split(',').every((pair) => {
              const [pk, pv] = pair.split('=');
              return props[pk] === pv;
            })
          );
          if (!exact) mismatches.push(`${id}:${data} (${st.name} -> ${file})`);
        }

        const baked = resolver.resolve(st);
        if (baked.quads.length === 0) missingTex.push(`0-quads: ${id}:${data} ${st.name}`);
        for (const q of baked.quads) {
          if (q.texKey === 'missing' || !atlas.textures[q.texKey]) {
            missingTex.push(`missing-tex: ${id}:${data} ${st.name} -> ${q.texKey}`);
          }
        }
      }
    }

    expect(mismatches).toEqual([]);
    expect(missingTex).toEqual([]);
  });

  it('resolves ALL 1.12.2 legacy item IDs to non-missing item icons', () => {
    const itemsAtlas = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../public/assets-1.12/items-atlas.json'), 'utf8')
    ) as ItemsAtlasManifest;
    const miss = itemsAtlas.icons.missing;
    const missingItems: string[] = [];
    for (const [id, name] of Object.entries(LEGACY_ITEM_IDS_112)) {
      const c = resolveItemIconCoords(name, 0, itemsAtlas);
      if (c[0] === miss[0] && c[1] === miss[1]) {
        missingItems.push(`${id}:${name}`);
      }
    }
    expect(missingItems).toEqual([]);
  });

  it('resolves every MaterialEntry icon without missing checkerboards and with accurate colors', () => {
    const itemsAtlas = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../public/assets-1.12/items-atlas.json'), 'utf8')
    ) as ItemsAtlasManifest;
    const miss = itemsAtlas.icons.missing;
    const whiteWool = itemsAtlas.icons['blocks/wool_colored_white'];

    const sorter = loadSchematicFromBytes(buildDemo112SchematicBytes(), 'sorter.schematic');
    const litematic = loadSchematicFromBytes(buildDemo112LitematicBytes(), 'demo.litematic');

    for (const m of [...sorter.materials, ...litematic.materials]) {
      const c = resolveItemIconCoords(m.iconItemId, m.iconDamage, itemsAtlas);
      expect(c[0] === miss[0] && c[1] === miss[1], `Missing material icon for ${m.variantLabel} (${m.iconItemId}:${m.iconDamage})`).toBe(false);
    }

    const redWool = sorter.materials.find((m) => m.key === 'minecraft:wool:red');
    expect(redWool).toBeDefined();
    const redCoords = resolveItemIconCoords(redWool!.iconItemId, redWool!.iconDamage, itemsAtlas);
    expect(redCoords).not.toEqual(whiteWool);
  });

  it('handles zlib-compressed NBT, submerged 2-high water, flower pot TileEntities, and id-less signs', () => {
    // 1. Zlib NBT
    const rawUncompressed = writeNbt('Z', { v: nbt.int(42) }, false);
    const zlibBytes = zlibSync(rawUncompressed);
    expect(parseNbt(zlibBytes).value.v).toBe(42);

    // 2. Submerged water (2-high) + flower pot with fern + id-less sign
    const W = 3, H = 2, L = 1;
    const blocks = new Uint8Array(W * H * L);
    const data = new Uint8Array(W * H * L);
    const set = (x: number, y: number, id: number, d = 0) => {
      blocks[(y * L + 0) * W + x] = id;
      data[(y * L + 0) * W + x] = d;
    };
    set(0, 0, 9, 0); // bottom water
    set(0, 1, 9, 0); // top water -> bottom water should become level=8 (full height)
    set(1, 0, 140, 0); // flower_pot with fern TileEntity
    set(2, 0, 63, 0); // standing_sign without TileEntity id

    const schemBytes = writeNbt('Schematic', {
      Width: nbt.short(W),
      Height: nbt.short(H),
      Length: nbt.short(L),
      Blocks: nbt.byteArray(blocks),
      Data: nbt.byteArray(data),
      TileEntities: nbt.list(TAG_COMPOUND, [
        nbt.compound({ id: nbt.string('minecraft:flower_pot'), x: nbt.int(1), y: nbt.int(0), z: nbt.int(0), Item: nbt.string('minecraft:tallgrass'), Data: nbt.int(2) }),
        nbt.compound({ x: nbt.int(2), y: nbt.int(0), z: nbt.int(0), Text1: nbt.string('No-ID Sign') }),
      ]),
      Entities: nbt.list(TAG_COMPOUND, []),
    });

    const loaded = loadSchematicFromBytes(schemBytes, 'edge.schematic');
    expect(getBlockAt(loaded.schematic, 0, 0, 0).properties.level).toBe('8');
    expect(getBlockAt(loaded.schematic, 1, 0, 0).properties.contents).toBe('fern');
    expect(loaded.signs.length).toBe(1);
    expect(loaded.signs[0].lines[0]).toBe('No-ID Sign');
  });

  it('extracts 1.12.2 JSON text-component signs (extra arrays, quoted strings, null lines)', () => {
    const W = 2, H = 1, L = 1;
    const blocks = new Uint8Array([63, 68]); // standing_sign, wall_sign
    const data = new Uint8Array([8, 2]);
    const schemBytes = writeNbt('Schematic', {
      Width: nbt.short(W),
      Height: nbt.short(H),
      Length: nbt.short(L),
      Blocks: nbt.byteArray(blocks),
      Data: nbt.byteArray(data),
      TileEntities: nbt.list(TAG_COMPOUND, [
        nbt.compound({
          id: nbt.string('minecraft:sign'),
          x: nbt.int(0),
          y: nbt.int(0),
          z: nbt.int(0),
          Text1: nbt.string('{"extra":[{"text":"Iron "},{"color":"gold","text":"Farm"}],"text":""}'),
          Text2: nbt.string('"Line Two"'),
          Text3: nbt.string('null'),
          Text4: nbt.string('""'),
        }),
      ]),
      Entities: nbt.list(TAG_COMPOUND, []),
    });

    const loaded = loadSchematicFromBytes(schemBytes, 'json-signs.schematic');
    expect(loaded.signs.length).toBe(1);
    expect(loaded.signs[0].lines).toEqual(['Iron Farm', 'Line Two', '', '']);
  });

  it('replaces blocks non-destructively while preserving stair geometry and resolving all 1.12.2 catalog icons', () => {
    const itemsAtlas = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../public/assets-1.12/items-atlas.json'), 'utf8')
    ) as ItemsAtlasManifest;
    const miss = itemsAtlas.icons.missing;

    const catalog = getReplacementCatalog112();
    expect(catalog.length).toBeGreaterThan(100);
    for (const item of catalog) {
      const c = resolveItemIconCoords(item.iconItemId, item.iconDamage, itemsAtlas);
      expect(c[0] === miss[0] && c[1] === miss[1], `Missing catalog icon for ${item.label} (${item.iconItemId}:${item.iconDamage})`).toBe(false);
    }

    const loaded = loadSchematicFromBytes(buildDemo112SchematicBytes(), 'sorter.schematic');
    const origPalette = loaded.schematic.palette.map((st) => ({ ...st, properties: { ...st.properties } }));
    const rules: BlockReplacementRule[] = [
      {
        sourceKey: 'minecraft:oak_stairs',
        sourceLabel: 'Oak Stairs',
        sourceIconId: 'minecraft:oak_stairs',
        sourceIconDamage: 0,
        targetId: 'minecraft:spruce_stairs',
        targetBlockId: 'minecraft:spruce_stairs',
        targetProps: { facing: 'north', half: 'bottom', shape: 'straight' },
        targetLabel: 'Spruce Stairs',
        targetIconId: 'minecraft:spruce_stairs',
        targetIconDamage: 0,
      },
      {
        sourceKey: 'minecraft:wool:red',
        sourceLabel: 'Red Wool',
        sourceIconId: 'minecraft:wool',
        sourceIconDamage: 14,
        targetId: 'minecraft:concrete[color=lime]',
        targetBlockId: 'minecraft:concrete',
        targetProps: { color: 'lime' },
        targetLabel: 'Lime Concrete',
        targetIconId: 'minecraft:concrete',
        targetIconDamage: 5,
      },
    ];
    loaded.schematic.palette = applyPaletteReplacements(origPalette, rules);

    const stairAt012 = getBlockAt(loaded.schematic, 0, 1, 2);
    expect(stairAt012.name).toBe('minecraft:spruce_stairs');
    expect(stairAt012.properties.facing).toBe('north');
    expect(stairAt012.properties.shape).toBe('outer_right');

    const swappedWool = getBlockAt(loaded.schematic, 2, 1, 4);
    expect(swappedWool.name).toBe('minecraft:concrete');
    expect(swappedWool.properties.color).toBe('lime');
  });

  it('resolves Xekr Redstone Tweaks 1.12 pack with 0 missing textures and accurate redstone states', () => {
    const models = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../public/assets-1.12-redstone/models.json'), 'utf8')
    ) as ModelsManifest;
    const atlas = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../public/assets-1.12-redstone/atlas.json'), 'utf8')
    ) as AtlasManifest;
    const resolver = new ModelResolver112(models, atlas);

    // Every 1.12.2 legacy block must resolve cleanly with zero missing textures
    const missingTex: string[] = [];
    for (let id = 1; id <= 255; id++) {
      if (id === 253 || id === 254) continue;
      for (let data = 0; data < 16; data++) {
        const st = legacyBlockTo112State(id, data);
        const s = st.name.replace(/^minecraft:/, '');
        if (s === 'air' || s === 'barrier' || s === 'structure_void') continue;
        const baked = resolver.resolve(st);
        if (baked.quads.length === 0) missingTex.push(`0-quads: ${id}:${data} ${st.name}`);
        for (const q of baked.quads) {
          if (q.texKey === 'missing' || !atlas.textures[q.texKey]) {
            missingTex.push(`missing-tex: ${id}:${data} ${st.name} -> ${q.texKey}`);
          }
        }
      }
    }
    expect(missingTex).toEqual([]);

    // Redstone dust power level quad (0..15)
    const dust7 = resolver.resolve({
      name: 'minecraft:redstone_wire',
      properties: { power: '7', north: 'side', south: 'side', east: 'none', west: 'none' },
    });
    expect(dust7.quads.some((q) => q.texKey.includes('redstone_dust_p07'))).toBe(true);

    // Hopper enabled=true vs enabled=false (locked) must resolve distinct textures
    const hopperOpen = resolver.resolve({
      name: 'minecraft:hopper',
      properties: { facing: 'down', enabled: 'true' },
    });
    const hopperLocked = resolver.resolve({
      name: 'minecraft:hopper',
      properties: { facing: 'down', enabled: 'false' },
    });
    expect(hopperOpen.quads.some((q) => q.texKey.includes('powered'))).toBe(false);
    expect(hopperLocked.quads.some((q) => q.texKey.includes('powered'))).toBe(true);

    // Dispenser triggered=false vs triggered=true must have exactly 6 cube faces (no z-fighting overlap)
    const dispOff = resolver.resolve({
      name: 'minecraft:dispenser',
      properties: { facing: 'north', triggered: 'false' },
    });
    const dispOn = resolver.resolve({
      name: 'minecraft:dispenser',
      properties: { facing: 'north', triggered: 'true' },
    });
    expect(dispOff.quads.length).toBe(6);
    expect(dispOn.quads.length).toBe(6);
    expect(dispOff.quads.map((q) => q.texKey)).not.toEqual(dispOn.quads.map((q) => q.texKey));
  });
});
