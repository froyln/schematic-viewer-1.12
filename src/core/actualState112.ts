import { COLORS_112 } from './legacy112';
import {
  blockKey,
  getBlockAt,
  inSchematicBounds,
  stateKey,
  voxelIndex,
  type BlockState,
  type Schematic,
} from './types';

const NON_FULL_CUBE_PREFIXES = [
  'air',
  'water',
  'flowing_water',
  'lava',
  'flowing_lava',
  'glass',
  'stained_glass',
  'glass_pane',
  'stained_glass_pane',
  'iron_bars',
  'ice',
  'frosted_ice',
  'leaves',
  'leaves2',
  'slime',
  'piston',
  'sticky_piston',
  'piston_head',
  'piston_extension',
  'chest',
  'trapped_chest',
  'ender_chest',
  'hopper',
  'bed',
  'torch',
  'redstone_torch',
  'unlit_redstone_torch',
  'redstone_wire',
  'unpowered_repeater',
  'powered_repeater',
  'unpowered_comparator',
  'powered_comparator',
  'lever',
  'stone_button',
  'wooden_button',
  'stone_pressure_plate',
  'wooden_pressure_plate',
  'light_weighted_pressure_plate',
  'heavy_weighted_pressure_plate',
  'rail',
  'golden_rail',
  'detector_rail',
  'activator_rail',
  'ladder',
  'vine',
  'web',
  'tallgrass',
  'deadbush',
  'yellow_flower',
  'red_flower',
  'double_plant',
  'brown_mushroom',
  'red_mushroom',
  'sapling',
  'wheat',
  'carrots',
  'potatoes',
  'beetroots',
  'nether_wart',
  'reeds',
  'cactus',
  'waterlily',
  'carpet',
  'snow_layer',
  'trapdoor',
  'iron_trapdoor',
  'fence',
  'spruce_fence',
  'birch_fence',
  'jungle_fence',
  'dark_oak_fence',
  'acacia_fence',
  'nether_brick_fence',
  'fence_gate',
  'spruce_fence_gate',
  'birch_fence_gate',
  'jungle_fence_gate',
  'dark_oak_fence_gate',
  'acacia_fence_gate',
  'cobblestone_wall',
  'standing_sign',
  'wall_sign',
  'standing_banner',
  'wall_banner',
  'skull',
  'flower_pot',
  'brewing_stand',
  'cauldron',
  'enchanting_table',
  'anvil',
  'cake',
  'cocoa',
  'tripwire',
  'tripwire_hook',
  'fire',
  'portal',
  'end_portal',
  'end_portal_frame',
  'end_rod',
  'dragon_egg',
  'daylight_detector',
  'daylight_detector_inverted',
  'beacon',
  'mob_spawner',
  'chorus_plant',
  'chorus_flower',
  'barrier',
  'structure_void',
  'grass_path',
  'farmland',
  'stone_slab',
  'stone_slab2',
  'wooden_slab',
  'purpur_slab',
];

const NON_FULL_CUBE_SET = new Set(NON_FULL_CUBE_PREFIXES);

export function shortName(name: string): string {
  return name.startsWith('minecraft:') ? name.slice(10) : name;
}

export function isFullOpaqueCube112(state: BlockState): boolean {
  const s = shortName(state.name);
  if (NON_FULL_CUBE_SET.has(s)) return false;
  if (s.endsWith('_stairs') || s.endsWith('_door') || s.endsWith('_shulker_box') || s.endsWith('_stem')) {
    return false;
  }
  return true;
}

function isNormalRedstoneConductive(state: BlockState): boolean {
  const s = shortName(state.name);
  if (s === 'glowstone' || s === 'sea_lantern' || s === 'tnt') return false;
  return isFullOpaqueCube112(state);
}

function isFence(s: string): boolean {
  return (
    s === 'fence' ||
    s === 'spruce_fence' ||
    s === 'birch_fence' ||
    s === 'jungle_fence' ||
    s === 'dark_oak_fence' ||
    s === 'acacia_fence'
  );
}

function isFenceGate(s: string): boolean {
  return s === 'fence_gate' || s.endsWith('_fence_gate');
}

function isPaneOrBars(s: string): boolean {
  return s === 'glass_pane' || s === 'stained_glass_pane' || s === 'iron_bars';
}

function isDoor(s: string): boolean {
  return s === 'wooden_door' || s === 'iron_door' || s.endsWith('_door');
}

function isStairs(s: string): boolean {
  return s.endsWith('_stairs');
}

const DIRS = [
  { name: 'north', opp: 'south', dx: 0, dz: -1 },
  { name: 'south', opp: 'north', dx: 0, dz: 1 },
  { name: 'west', opp: 'east', dx: -1, dz: 0 },
  { name: 'east', opp: 'west', dx: 1, dz: 0 },
] as const;

function canRedstoneConnect(neighbor: BlockState, dirToNeighbor: string, oppDir: string): boolean {
  const s = shortName(neighbor.name);
  if (s === 'redstone_wire') return true;
  if (s === 'unpowered_repeater' || s === 'powered_repeater') {
    const f = neighbor.properties.facing;
    return f === dirToNeighbor || f === oppDir;
  }
  if (s === 'unpowered_comparator' || s === 'powered_comparator') {
    return true;
  }
  if (s === 'observer') {
    // In 1.12.2, observer outputs redstone on its facing direction (Wait: observer facing is where the FACE points, output is opposite? Actually in 1.12 BlockObserver.canConnectRedstone checks state.getValue(FACING) == side!)
    return neighbor.properties.facing === dirToNeighbor;
  }
  if (
    s === 'redstone_torch' ||
    s === 'unlit_redstone_torch' ||
    s === 'redstone_block' ||
    s === 'lever' ||
    s === 'stone_button' ||
    s === 'wooden_button' ||
    s === 'stone_pressure_plate' ||
    s === 'wooden_pressure_plate' ||
    s === 'light_weighted_pressure_plate' ||
    s === 'heavy_weighted_pressure_plate' ||
    s === 'trapped_chest' ||
    s === 'daylight_detector' ||
    s === 'daylight_detector_inverted' ||
    s === 'tripwire_hook' ||
    s === 'detector_rail'
  ) {
    return true;
  }
  return false;
}

function rotateCW(dir: string): string {
  switch (dir) {
    case 'north':
      return 'east';
    case 'east':
      return 'south';
    case 'south':
      return 'west';
    case 'west':
      return 'north';
    default:
      return 'north';
  }
}

function rotateCCW(dir: string): string {
  switch (dir) {
    case 'north':
      return 'west';
    case 'west':
      return 'south';
    case 'south':
      return 'east';
    case 'east':
      return 'north';
    default:
      return 'north';
  }
}

function oppositeDir(dir: string): string {
  switch (dir) {
    case 'north':
      return 'south';
    case 'south':
      return 'north';
    case 'east':
      return 'west';
    case 'west':
      return 'east';
    default:
      return 'south';
  }
}

function dirDelta(dir: string): [number, number] {
  switch (dir) {
    case 'north':
      return [0, -1];
    case 'south':
      return [0, 1];
    case 'west':
      return [-1, 0];
    case 'east':
      return [1, 0];
    default:
      return [0, 0];
  }
}

function computeStairsShape(schem: Schematic, x: number, y: number, z: number, state: BlockState): string {
  const facing = state.properties.facing || 'north';
  const half = state.properties.half || 'bottom';

  const isDiffStairs = (nx: number, ny: number, nz: number): boolean => {
    const nb = getBlockAt(schem, nx, ny, nz);
    return !isStairs(shortName(nb.name)) || nb.properties.facing !== facing || nb.properties.half !== half;
  };

  // Front neighbor (in facing direction) -> outer corner
  const [fx, fz] = dirDelta(facing);
  const front = getBlockAt(schem, x + fx, y, z + fz);
  if (isStairs(shortName(front.name)) && front.properties.half === half) {
    const ff = front.properties.facing;
    if (ff && ff !== facing && ff !== oppositeDir(facing)) {
      const [ox, oz] = dirDelta(oppositeDir(ff));
      if (isDiffStairs(x + ox, y, z + oz)) {
        return ff === rotateCCW(facing) ? 'outer_left' : 'outer_right';
      }
    }
  }

  // Back neighbor (opposite facing) -> inner corner
  const [bx, bz] = dirDelta(oppositeDir(facing));
  const back = getBlockAt(schem, x + bx, y, z + bz);
  if (isStairs(shortName(back.name)) && back.properties.half === half) {
    const bf = back.properties.facing;
    if (bf && bf !== facing && bf !== oppositeDir(facing)) {
      const [sx, sz] = dirDelta(bf);
      if (isDiffStairs(x + sx, y, z + sz)) {
        return bf === rotateCCW(facing) ? 'inner_left' : 'inner_right';
      }
    }
  }

  return 'straight';
}

/**
 * Applies Minecraft 1.12.2's Block.getActualState() rules across the entire schematic
 * so redstone dust, stairs, fences, panes, iron bars, cobblestone walls, doors, double plants,
 * double chests, snowy grass, beds, and repeaters render identically to Minecraft 1.12.2!
 */
export function applyActualStates112(schem: Schematic): void {
  const { width, height, length, blocks } = schem;
  const paletteIndexMap = new Map<string, number>();
  for (let i = 0; i < schem.palette.length; i++) {
    paletteIndexMap.set(stateKey(schem.palette[i]), i);
  }

  const intern = (state: BlockState): number => {
    const key = stateKey(state);
    const existing = paletteIndexMap.get(key);
    if (existing !== undefined) return existing;
    const idx = schem.palette.length;
    schem.palette.push(state);
    paletteIndexMap.set(key, idx);
    return idx;
  };

  // Snapshot original blocks array so neighbor queries see consistent base states
  const origBlocks = blocks.slice();
  const getOrig = (x: number, y: number, z: number): BlockState => {
    if (!inSchematicBounds(schem, x, y, z)) return schem.palette[0];
    return schem.palette[origBlocks[voxelIndex(x, y, z, width, length)]];
  };

  // Track already paired chests so 3 chests in a row don't triple-pair
  const pairedChests = new Set<string>();

  for (let y = 0; y < height; y++) {
    for (let z = 0; z < length; z++) {
      for (let x = 0; x < width; x++) {
        const idx = voxelIndex(x, y, z, width, length);
        const pIdx = origBlocks[idx];
        if (pIdx === 0) continue;

        const state = schem.palette[pIdx];
        const s = shortName(state.name);
        let nextProps: Record<string, string> | null = null;

        // 1. Doors: merge upper/lower halves
        if (isDoor(s)) {
          const half = state.properties.half || 'lower';
          if (half === 'lower') {
            const up = getOrig(x, y + 1, z);
            if (shortName(up.name) === s && up.properties.half === 'upper') {
              nextProps = {
                ...state.properties,
                hinge: up.properties.hinge || 'left',
                powered: up.properties.powered || 'false',
              };
            }
          } else {
            const down = getOrig(x, y - 1, z);
            if (shortName(down.name) === s && down.properties.half === 'lower') {
              nextProps = {
                ...state.properties,
                facing: down.properties.facing || 'north',
                open: down.properties.open || 'false',
              };
            }
          }
        }
        // 2. Double plants: upper copies variant from lower
        else if (s === 'double_plant' && state.properties.half === 'upper') {
          const down = getOrig(x, y - 1, z);
          if (shortName(down.name) === 'double_plant') {
            nextProps = { ...state.properties, variant: down.properties.variant || 'sunflower' };
          }
        }
        // 3. Redstone Wire: compute exact 1.12.2 north/south/east/west (none|side|up)
        else if (s === 'redstone_wire') {
          const above = getOrig(x, y + 1, z);
          const aboveOpaque = isNormalRedstoneConductive(above);
          nextProps = { ...state.properties };
          for (const d of DIRS) {
            const nb = getOrig(x + d.dx, y, z + d.dz);
            const nbConductive = isNormalRedstoneConductive(nb);
            if (!aboveOpaque && nbConductive && shortName(getOrig(x + d.dx, y + 1, z + d.dz).name) === 'redstone_wire') {
              nextProps[d.name] = 'up';
            } else if (canRedstoneConnect(nb, d.name, d.opp)) {
              nextProps[d.name] = 'side';
            } else if (!nbConductive && shortName(getOrig(x + d.dx, y - 1, z + d.dz).name) === 'redstone_wire') {
              nextProps[d.name] = 'side';
            } else {
              nextProps[d.name] = 'none';
            }
          }
        }
        // 4. Stairs shape
        else if (isStairs(s)) {
          const shape = computeStairsShape(schem, x, y, z, state);
          if (shape !== state.properties.shape) {
            nextProps = { ...state.properties, shape };
          }
        }
        // 5. Fences & Nether Brick Fence
        else if (isFence(s) || s === 'nether_brick_fence') {
          nextProps = { ...state.properties };
          for (const d of DIRS) {
            const nb = getOrig(x + d.dx, y, z + d.dz);
            const ns = shortName(nb.name);
            const connects =
              (s === 'nether_brick_fence' ? ns === 'nether_brick_fence' : isFence(ns)) ||
              (isFenceGate(ns) &&
                ((d.name === 'north' || d.name === 'south')
                  ? nb.properties.facing === 'east' || nb.properties.facing === 'west'
                  : nb.properties.facing === 'north' || nb.properties.facing === 'south')) ||
              (isFullOpaqueCube112(nb) && ns !== 'melon_block' && ns !== 'pumpkin' && ns !== 'lit_pumpkin');
            nextProps[d.name] = connects ? 'true' : 'false';
          }
        }
        // 6. Glass Panes, Stained Glass Panes, Iron Bars
        else if (isPaneOrBars(s)) {
          nextProps = { ...state.properties };
          for (const d of DIRS) {
            const nb = getOrig(x + d.dx, y, z + d.dz);
            const ns = shortName(nb.name);
            const connects =
              isPaneOrBars(ns) ||
              ns === 'glass' ||
              ns === 'stained_glass' ||
              ns === 'cobblestone_wall' ||
              isFullOpaqueCube112(nb);
            nextProps[d.name] = connects ? 'true' : 'false';
          }
        }
        // 7. Cobblestone Wall
        else if (s === 'cobblestone_wall') {
          nextProps = { ...state.properties };
          let n = false,
            so = false,
            e = false,
            w = false;
          for (const d of DIRS) {
            const nb = getOrig(x + d.dx, y, z + d.dz);
            const ns = shortName(nb.name);
            const connects = ns === 'cobblestone_wall' || isFenceGate(ns) || isFullOpaqueCube112(nb);
            nextProps[d.name] = connects ? 'true' : 'false';
            if (d.name === 'north') n = connects;
            if (d.name === 'south') so = connects;
            if (d.name === 'east') e = connects;
            if (d.name === 'west') w = connects;
          }
          const aboveNonAir = shortName(getOrig(x, y + 1, z).name) !== 'air';
          const straightNS = n && so && !e && !w;
          const straightEW = e && w && !n && !so;
          nextProps.up = aboveNonAir || (!straightNS && !straightEW) ? 'true' : 'false';
        }
        // 8. Fence Gate in_wall
        else if (isFenceGate(s)) {
          const f = state.properties.facing || 'north';
          const sideA = f === 'north' || f === 'south' ? getOrig(x - 1, y, z) : getOrig(x, y, z - 1);
          const sideB = f === 'north' || f === 'south' ? getOrig(x + 1, y, z) : getOrig(x, y, z + 1);
          const inWall = shortName(sideA.name) === 'cobblestone_wall' || shortName(sideB.name) === 'cobblestone_wall';
          if (inWall) nextProps = { ...state.properties, in_wall: 'true' };
        }
        // 9. Tripwire
        else if (s === 'tripwire') {
          nextProps = { ...state.properties };
          for (const d of DIRS) {
            const nb = getOrig(x + d.dx, y, z + d.dz);
            const ns = shortName(nb.name);
            const connects = ns === 'tripwire' || (ns === 'tripwire_hook' && nb.properties.facing === d.opp);
            nextProps[d.name] = connects ? 'true' : 'false';
          }
        }
        // 10. Snowy grass / mycelium / podzol
        else if (s === 'grass' || s === 'mycelium' || (s === 'dirt' && state.properties.variant === 'podzol')) {
          const above = shortName(getOrig(x, y + 1, z).name);
          if (above === 'snow' || above === 'snow_layer') {
            nextProps = { ...state.properties, snowy: 'true' };
          }
        }
        // 11. Vine top face
        else if (s === 'vine') {
          const above = getOrig(x, y + 1, z);
          if (isFullOpaqueCube112(above)) {
            nextProps = { ...state.properties, up: 'true' };
          }
        }
        // 12. Chest & Trapped Chest double-chest pairing
        else if (s === 'chest' || s === 'trapped_chest') {
          const key = blockKey(x, y, z);
          if (!pairedChests.has(key)) {
            const facing = state.properties.facing || 'north';
            let part = 'single';
            // Check +X for north/south chests, +Z for east/west chests
            const [nx, nz] = facing === 'north' || facing === 'south' ? [x + 1, z] : [x, z + 1];
            const nbKey = blockKey(nx, y, nz);
            if (!pairedChests.has(nbKey) && inSchematicBounds(schem, nx, y, nz)) {
              const nb = getOrig(nx, y, nz);
              if (shortName(nb.name) === s && (nb.properties.facing || 'north') === facing) {
                part = 'double_origin';
                pairedChests.add(key);
                pairedChests.add(nbKey);
                // Mark partner as double_ext directly in blocks array
                const partnerIdx = voxelIndex(nx, y, nz, width, length);
                blocks[partnerIdx] = intern({
                  ...nb,
                  properties: { ...nb.properties, __chest_part: 'double_ext' },
                });
              }
            }
            if (part !== 'single') {
              nextProps = { ...state.properties, __chest_part: part };
            }
          } else {
            // Already updated as double_ext when its origin was visited
            continue;
          }
        }
        // 13. Bed color from TileEntity
        else if (s === 'bed') {
          const te = schem.tileEntities.get(blockKey(x, y, z));
          if (te && typeof te.raw.color === 'number') {
            const color = COLORS_112[te.raw.color & 15] ?? 'red';
            nextProps = { ...state.properties, color };
          } else if (!state.properties.color) {
            nextProps = { ...state.properties, color: 'red' };
          }
        }
        // 14. Submerged water & lava directly under same fluid -> full 16/16 block height
        else if (s === 'water' || s === 'flowing_water' || s === 'lava' || s === 'flowing_lava') {
          const isWater = s.includes('water');
          const above = shortName(getOrig(x, y + 1, z).name);
          const sameAbove = isWater
            ? above === 'water' || above === 'flowing_water'
            : above === 'lava' || above === 'flowing_lava';
          if (sameAbove && state.properties.level !== '8') {
            nextProps = { ...state.properties, level: '8' };
          }
        }
        // 15. Flower pot contents from TileEntity (Item + Data) or legacy_data
        else if (s === 'flower_pot') {
          const te = schem.tileEntities.get(blockKey(x, y, z));
          const contents = resolveFlowerPotContents112(te?.raw, Number(state.properties.legacy_data ?? 0));
          if (contents !== state.properties.contents) {
            nextProps = { ...state.properties, contents };
          }
        }
        // 16. Repeater locked state
        else if (s === 'unpowered_repeater' || s === 'powered_repeater') {
          const f = state.properties.facing || 'north';
          const leftDir = rotateCCW(f);
          const rightDir = rotateCW(f);
          const isPoweringSide = (dir: string): boolean => {
            const [dx, dz] = dirDelta(dir);
            const nb = getOrig(x + dx, y, z + dz);
            const ns = shortName(nb.name);
            if (ns === 'powered_repeater' || ns === 'powered_comparator') {
              return nb.properties.facing === dir;
            }
            return false;
          };
          if (isPoweringSide(leftDir) || isPoweringSide(rightDir)) {
            nextProps = { ...state.properties, locked: 'true' };
          }
        }

        if (nextProps) {
          blocks[idx] = intern({
            ...state,
            properties: nextProps,
          });
        }
      }
    }
  }
}

function resolveFlowerPotContents112(teRaw: Record<string, unknown> | undefined, legacyData: number): string {
  if (teRaw && teRaw.Item !== undefined) {
    const item = String(teRaw.Item).replace(/^minecraft:/, '');
    const data = Number(teRaw.Data ?? 0);
    if (item === 'yellow_flower' || item === '37') return 'dandelion';
    if (item === 'red_flower' || item === '38') {
      const map = ['rose', 'blue_orchid', 'allium', 'houstonia', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy'];
      return map[data] ?? 'rose';
    }
    if (item === 'sapling' || item === '6') {
      const map = ['oak_sapling', 'spruce_sapling', 'birch_sapling', 'jungle_sapling', 'acacia_sapling', 'dark_oak_sapling'];
      return map[data] ?? 'oak_sapling';
    }
    if (item === 'red_mushroom' || item === '40') return 'mushroom_red';
    if (item === 'brown_mushroom' || item === '39') return 'mushroom_brown';
    if (item === 'cactus' || item === '81') return 'cactus';
    if (item === 'deadbush' || item === '32') return 'dead_bush';
    if ((item === 'tallgrass' || item === '31') && data === 2) return 'fern';
    return 'empty';
  }
  const legacyMap: Record<number, string> = {
    1: 'rose', 2: 'dandelion', 3: 'oak_sapling', 4: 'spruce_sapling', 5: 'birch_sapling',
    6: 'jungle_sapling', 7: 'mushroom_red', 8: 'mushroom_brown', 9: 'cactus',
    10: 'dead_bush', 11: 'fern', 12: 'acacia_sapling', 13: 'dark_oak_sapling',
  };
  return legacyMap[legacyData] ?? 'empty';
}
