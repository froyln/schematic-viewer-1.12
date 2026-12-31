import type { BlockState } from './types';

export const COLORS_112 = [
  'white',
  'orange',
  'magenta',
  'light_blue',
  'yellow',
  'lime',
  'pink',
  'gray',
  'silver',
  'cyan',
  'purple',
  'blue',
  'brown',
  'green',
  'red',
  'black',
] as const;

const WOOD_TYPES = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'] as const;
const STONE_VARIANTS = [
  'stone',
  'granite',
  'smooth_granite',
  'diorite',
  'smooth_diorite',
  'andesite',
  'smooth_andesite',
] as const;
const DIRT_VARIANTS = ['dirt', 'coarse_dirt', 'podzol'] as const;
const STONE_SLAB_VARIANTS = [
  'stone',
  'sandstone',
  'wood_old',
  'cobblestone',
  'brick',
  'stone_brick',
  'nether_brick',
  'quartz',
] as const;
const RED_FLOWERS = [
  'poppy',
  'blue_orchid',
  'allium',
  'houstonia',
  'red_tulip',
  'orange_tulip',
  'white_tulip',
  'pink_tulip',
  'oxeye_daisy',
] as const;
const DOUBLE_PLANTS = ['sunflower', 'syringa', 'double_grass', 'double_fern', 'double_rose', 'paeonia'] as const;
const STONEBRICK_VARIANTS = ['stonebrick', 'mossy_stonebrick', 'cracked_stonebrick', 'chiseled_stonebrick'] as const;
const MONSTER_EGG_VARIANTS = [
  'stone',
  'cobblestone',
  'stone_brick',
  'mossy_brick',
  'cracked_brick',
  'chiseled_brick',
] as const;
const PRISMARINE_VARIANTS = ['prismarine', 'prismarine_bricks', 'dark_prismarine'] as const;
const SANDSTONE_VARIANTS = ['sandstone', 'chiseled_sandstone', 'smooth_sandstone'] as const;
const RED_SANDSTONE_VARIANTS = ['red_sandstone', 'chiseled_red_sandstone', 'smooth_red_sandstone'] as const;

const FACING_DUNSWE = ['down', 'up', 'north', 'south', 'west', 'east'] as const;
const FACING_SWNE = ['south', 'west', 'north', 'east'] as const;
const FACING_STAIRS = ['east', 'west', 'south', 'north'] as const;
const FACING_TRAPDOOR = ['north', 'south', 'west', 'east'] as const;
const FACING_DOOR = ['east', 'south', 'west', 'north'] as const;
const FACING_TORCH = ['up', 'east', 'west', 'south', 'north', 'up'] as const;
const FACING_LEVER = ['down_x', 'east', 'west', 'south', 'north', 'up_z', 'up_x', 'down_z'] as const;
const FACING_BUTTON = ['down', 'east', 'west', 'south', 'north', 'up'] as const;
const FACING_CHEST = ['north', 'north', 'north', 'south', 'west', 'east'] as const;
const RAIL_SHAPES = [
  'north_south',
  'east_west',
  'ascending_east',
  'ascending_west',
  'ascending_north',
  'ascending_south',
  'south_east',
  'south_west',
  'north_west',
  'north_east',
] as const;
const LOG_AXES = ['y', 'x', 'z', 'none'] as const;
const QUARTZ_VARIANTS = ['default', 'chiseled', 'lines_y', 'lines_x', 'lines_z'] as const;
const ANVIL_FACING = ['south', 'west', 'north', 'east'] as const;

function mk(name: string, properties: Record<string, string> = {}, legacyId?: number, legacyData?: number): BlockState {
  return { name: `minecraft:${name}`, properties, legacyId, legacyData };
}

function stairsState(name: string, data: number, id: number): BlockState {
  return mk(
    name,
    {
      facing: FACING_STAIRS[data & 3],
      half: data & 4 ? 'top' : 'bottom',
      shape: 'straight',
    },
    id,
    data
  );
}

function doorState(name: string, data: number, id: number): BlockState {
  if (data & 8) {
    return mk(
      name,
      {
        half: 'upper',
        hinge: data & 1 ? 'right' : 'left',
        powered: data & 2 ? 'true' : 'false',
        facing: 'north',
        open: 'false',
      },
      id,
      data
    );
  }
  return mk(
    name,
    {
      half: 'lower',
      facing: FACING_DOOR[data & 3],
      open: data & 4 ? 'true' : 'false',
      hinge: 'left',
      powered: 'false',
    },
    id,
    data
  );
}

function fenceGateState(name: string, data: number, id: number): BlockState {
  return mk(
    name,
    {
      facing: FACING_SWNE[data & 3],
      open: data & 4 ? 'true' : 'false',
      powered: data & 8 ? 'true' : 'false',
      in_wall: 'false',
    },
    id,
    data
  );
}

/**
 * Decodes a Minecraft 1.12.2 legacy numeric Block ID (0..255+) and Metadata (0..15)
 * into its exact Minecraft 1.12.2 BlockState.
 */
export function legacyBlockTo112State(id: number, rawData: number): BlockState {
  const data = rawData & 0x0f;
  const b = (name: string, props: Record<string, string> = {}) => mk(name, props, id, data);

  switch (id) {
    case 0:
      return b('air');
    case 1:
      return b('stone', { variant: STONE_VARIANTS[data] ?? 'stone' });
    case 2:
      return b('grass', { snowy: 'false' });
    case 3:
      return b('dirt', { variant: DIRT_VARIANTS[data] ?? 'dirt', snowy: 'false' });
    case 4:
      return b('cobblestone');
    case 5:
      return b('planks', { variant: WOOD_TYPES[data] ?? 'oak' });
    case 6:
      return b('sapling', { type: WOOD_TYPES[data & 7] ?? 'oak', stage: data & 8 ? '1' : '0' });
    case 7:
      return b('bedrock');
    case 8:
      return b('flowing_water', { level: String(data) });
    case 9:
      return b('water', { level: String(data) });
    case 10:
      return b('flowing_lava', { level: String(data) });
    case 11:
      return b('lava', { level: String(data) });
    case 12:
      return b('sand', { variant: data === 1 ? 'red_sand' : 'sand' });
    case 13:
      return b('gravel');
    case 14:
      return b('gold_ore');
    case 15:
      return b('iron_ore');
    case 16:
      return b('coal_ore');
    case 17:
      return b('log', { variant: WOOD_TYPES[data & 3] ?? 'oak', axis: LOG_AXES[(data >> 2) & 3] });
    case 18:
      return b('leaves', {
        variant: WOOD_TYPES[data & 3] ?? 'oak',
        decayable: data & 4 ? 'false' : 'true',
        check_decay: data & 8 ? 'true' : 'false',
      });
    case 19:
      return b('sponge', { wet: data & 1 ? 'true' : 'false' });
    case 20:
      return b('glass');
    case 21:
      return b('lapis_ore');
    case 22:
      return b('lapis_block');
    case 23:
      return b('dispenser', { facing: FACING_DUNSWE[data & 7] ?? 'north', triggered: data & 8 ? 'true' : 'false' });
    case 24:
      return b('sandstone', { type: SANDSTONE_VARIANTS[data] ?? 'sandstone' });
    case 25:
      return b('noteblock');
    case 26:
      return b('bed', {
        facing: FACING_SWNE[data & 3],
        occupied: data & 4 ? 'true' : 'false',
        part: data & 8 ? 'head' : 'foot',
      });
    case 27:
      return b('golden_rail', { shape: RAIL_SHAPES[Math.min(5, data & 7)], powered: data & 8 ? 'true' : 'false' });
    case 28:
      return b('detector_rail', { shape: RAIL_SHAPES[Math.min(5, data & 7)], powered: data & 8 ? 'true' : 'false' });
    case 29:
      return b('sticky_piston', { facing: FACING_DUNSWE[data & 7] ?? 'north', extended: data & 8 ? 'true' : 'false' });
    case 30:
      return b('web');
    case 31:
      return b('tallgrass', { type: data === 0 ? 'dead_bush' : data === 2 ? 'fern' : 'tall_grass' });
    case 32:
      return b('deadbush');
    case 33:
      return b('piston', { facing: FACING_DUNSWE[data & 7] ?? 'north', extended: data & 8 ? 'true' : 'false' });
    case 34:
      return b('piston_head', {
        facing: FACING_DUNSWE[data & 7] ?? 'north',
        type: data & 8 ? 'sticky' : 'normal',
        short: 'false',
      });
    case 35:
      return b('wool', { color: COLORS_112[data] ?? 'white' });
    case 36:
      return b('piston_extension', { facing: FACING_DUNSWE[data & 7] ?? 'north', type: data & 8 ? 'sticky' : 'normal' });
    case 37:
      return b('yellow_flower', { type: 'dandelion' });
    case 38:
      return b('red_flower', { type: RED_FLOWERS[data] ?? 'poppy' });
    case 39:
      return b('brown_mushroom');
    case 40:
      return b('red_mushroom');
    case 41:
      return b('gold_block');
    case 42:
      return b('iron_block');
    case 43:
      return b('double_stone_slab', {
        variant: STONE_SLAB_VARIANTS[data & 7] ?? 'stone',
        seamless: data & 8 ? 'true' : 'false',
      });
    case 44:
      return b('stone_slab', {
        variant: STONE_SLAB_VARIANTS[data & 7] ?? 'stone',
        half: data & 8 ? 'top' : 'bottom',
      });
    case 45:
      return b('brick_block');
    case 46:
      return b('tnt', { explode: data & 1 ? 'true' : 'false' });
    case 47:
      return b('bookshelf');
    case 48:
      return b('mossy_cobblestone');
    case 49:
      return b('obsidian');
    case 50:
      return b('torch', { facing: FACING_TORCH[data] ?? 'up' });
    case 51:
      return b('fire', { age: String(data), north: 'false', east: 'false', south: 'false', west: 'false', up: 'false' });
    case 52:
      return b('mob_spawner');
    case 53:
      return stairsState('oak_stairs', data, id);
    case 54:
      return b('chest', { facing: FACING_CHEST[data & 7] ?? 'north' });
    case 55:
      return b('redstone_wire', {
        power: String(data),
        north: 'none',
        east: 'none',
        south: 'none',
        west: 'none',
      });
    case 56:
      return b('diamond_ore');
    case 57:
      return b('diamond_block');
    case 58:
      return b('crafting_table');
    case 59:
      return b('wheat', { age: String(Math.min(7, data)) });
    case 60:
      return b('farmland', { moisture: String(Math.min(7, data)) });
    case 61:
      return b('furnace', { facing: FACING_CHEST[data & 7] ?? 'north' });
    case 62:
      return b('lit_furnace', { facing: FACING_CHEST[data & 7] ?? 'north' });
    case 63:
      return b('standing_sign', { rotation: String(data) });
    case 64:
      return doorState('wooden_door', data, id);
    case 65:
      return b('ladder', { facing: FACING_CHEST[data & 7] ?? 'north' });
    case 66:
      return b('rail', { shape: RAIL_SHAPES[Math.min(9, data)] ?? 'north_south' });
    case 67:
      return stairsState('stone_stairs', data, id);
    case 68:
      return b('wall_sign', { facing: FACING_CHEST[data & 7] ?? 'north' });
    case 69:
      return b('lever', { facing: FACING_LEVER[data & 7] ?? 'up_z', powered: data & 8 ? 'true' : 'false' });
    case 70:
      return b('stone_pressure_plate', { powered: data & 1 ? 'true' : 'false' });
    case 71:
      return doorState('iron_door', data, id);
    case 72:
      return b('wooden_pressure_plate', { powered: data & 1 ? 'true' : 'false' });
    case 73:
      return b('redstone_ore');
    case 74:
      return b('lit_redstone_ore');
    case 75:
      return b('unlit_redstone_torch', { facing: FACING_TORCH[data] ?? 'up' });
    case 76:
      return b('redstone_torch', { facing: FACING_TORCH[data] ?? 'up' });
    case 77:
      return b('stone_button', { facing: FACING_BUTTON[data & 7] ?? 'up', powered: data & 8 ? 'true' : 'false' });
    case 78:
      return b('snow_layer', { layers: String((data & 7) + 1) });
    case 79:
      return b('ice');
    case 80:
      return b('snow');
    case 81:
      return b('cactus', { age: String(data) });
    case 82:
      return b('clay');
    case 83:
      return b('reeds', { age: String(data) });
    case 84:
      return b('jukebox', { has_record: data & 1 ? 'true' : 'false' });
    case 85:
      return b('fence', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 86:
      return b('pumpkin', { facing: FACING_SWNE[data & 3] });
    case 87:
      return b('netherrack');
    case 88:
      return b('soul_sand');
    case 89:
      return b('glowstone');
    case 90:
      return b('portal', { axis: data === 2 ? 'z' : 'x' });
    case 91:
      return b('lit_pumpkin', { facing: FACING_SWNE[data & 3] });
    case 92:
      return b('cake', { bites: String(Math.min(6, data)) });
    case 93:
      return b('unpowered_repeater', {
        facing: FACING_SWNE[data & 3],
        delay: String(((data >> 2) & 3) + 1),
        locked: 'false',
      });
    case 94:
      return b('powered_repeater', {
        facing: FACING_SWNE[data & 3],
        delay: String(((data >> 2) & 3) + 1),
        locked: 'false',
      });
    case 95:
      return b('stained_glass', { color: COLORS_112[data] ?? 'white' });
    case 96:
      return b('trapdoor', {
        facing: FACING_TRAPDOOR[data & 3],
        open: data & 4 ? 'true' : 'false',
        half: data & 8 ? 'top' : 'bottom',
      });
    case 97:
      return b('monster_egg', { variant: MONSTER_EGG_VARIANTS[data] ?? 'stone' });
    case 98:
      return b('stonebrick', { variant: STONEBRICK_VARIANTS[data] ?? 'stonebrick' });
    case 99:
      return b('brown_mushroom_block', { variant: mushroomVariant(data) });
    case 100:
      return b('red_mushroom_block', { variant: mushroomVariant(data) });
    case 101:
      return b('iron_bars', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 102:
      return b('glass_pane', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 103:
      return b('melon_block');
    case 104:
      return b('pumpkin_stem', { age: String(Math.min(7, data)), facing: 'up' });
    case 105:
      return b('melon_stem', { age: String(Math.min(7, data)), facing: 'up' });
    case 106:
      return b('vine', {
        south: data & 1 ? 'true' : 'false',
        west: data & 2 ? 'true' : 'false',
        north: data & 4 ? 'true' : 'false',
        east: data & 8 ? 'true' : 'false',
        up: 'false',
      });
    case 107:
      return fenceGateState('fence_gate', data, id);
    case 108:
      return stairsState('brick_stairs', data, id);
    case 109:
      return stairsState('stone_brick_stairs', data, id);
    case 110:
      return b('mycelium', { snowy: 'false' });
    case 111:
      return b('waterlily');
    case 112:
      return b('nether_brick');
    case 113:
      return b('nether_brick_fence', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 114:
      return stairsState('nether_brick_stairs', data, id);
    case 115:
      return b('nether_wart', { age: String(Math.min(3, data)) });
    case 116:
      return b('enchanting_table');
    case 117:
      return b('brewing_stand', {
        has_bottle_0: data & 1 ? 'true' : 'false',
        has_bottle_1: data & 2 ? 'true' : 'false',
        has_bottle_2: data & 4 ? 'true' : 'false',
      });
    case 118:
      return b('cauldron', { level: String(Math.min(3, data)) });
    case 119:
      return b('end_portal');
    case 120:
      return b('end_portal_frame', { facing: FACING_SWNE[data & 3], eye: data & 4 ? 'true' : 'false' });
    case 121:
      return b('end_stone');
    case 122:
      return b('dragon_egg');
    case 123:
      return b('redstone_lamp');
    case 124:
      return b('lit_redstone_lamp');
    case 125:
      return b('double_wooden_slab', { variant: WOOD_TYPES[data & 7] ?? 'oak' });
    case 126:
      return b('wooden_slab', { variant: WOOD_TYPES[data & 7] ?? 'oak', half: data & 8 ? 'top' : 'bottom' });
    case 127:
      return b('cocoa', { facing: FACING_SWNE[data & 3], age: String(Math.min(2, (data >> 2) & 3)) });
    case 128:
      return stairsState('sandstone_stairs', data, id);
    case 129:
      return b('emerald_ore');
    case 130:
      return b('ender_chest', { facing: FACING_CHEST[data & 7] ?? 'north' });
    case 131:
      return b('tripwire_hook', {
        facing: FACING_SWNE[data & 3],
        attached: data & 4 ? 'true' : 'false',
        powered: data & 8 ? 'true' : 'false',
        suspended: 'false',
      });
    case 132:
      return b('tripwire', {
        powered: data & 1 ? 'true' : 'false',
        suspended: data & 2 ? 'true' : 'false',
        attached: data & 4 ? 'true' : 'false',
        disarmed: data & 8 ? 'true' : 'false',
        north: 'false',
        east: 'false',
        south: 'false',
        west: 'false',
      });
    case 133:
      return b('emerald_block');
    case 134:
      return stairsState('spruce_stairs', data, id);
    case 135:
      return stairsState('birch_stairs', data, id);
    case 136:
      return stairsState('jungle_stairs', data, id);
    case 137:
      return b('command_block', { facing: FACING_DUNSWE[data & 7] ?? 'north', conditional: data & 8 ? 'true' : 'false' });
    case 138:
      return b('beacon');
    case 139:
      return b('cobblestone_wall', {
        variant: data === 1 ? 'mossy_cobblestone' : 'cobblestone',
        up: 'true',
        north: 'false',
        east: 'false',
        south: 'false',
        west: 'false',
      });
    case 140:
      return b('flower_pot', { contents: 'empty', legacy_data: String(data) });
    case 141:
      return b('carrots', { age: String(Math.min(7, data)) });
    case 142:
      return b('potatoes', { age: String(Math.min(7, data)) });
    case 143:
      return b('wooden_button', { facing: FACING_BUTTON[data & 7] ?? 'up', powered: data & 8 ? 'true' : 'false' });
    case 144:
      return b('skull', { facing: FACING_DUNSWE[data & 7] ?? 'up', nodrop: data & 8 ? 'true' : 'false' });
    case 145:
      return b('anvil', { facing: ANVIL_FACING[data & 3], damage: String(Math.min(2, (data >> 2) & 3)) });
    case 146:
      return b('trapped_chest', { facing: FACING_CHEST[data & 7] ?? 'north' });
    case 147:
      return b('light_weighted_pressure_plate', { power: String(data) });
    case 148:
      return b('heavy_weighted_pressure_plate', { power: String(data) });
    case 149:
      return b('unpowered_comparator', {
        facing: FACING_SWNE[data & 3],
        mode: data & 4 ? 'subtract' : 'compare',
        powered: data & 8 ? 'true' : 'false',
      });
    case 150:
      return b('powered_comparator', {
        facing: FACING_SWNE[data & 3],
        mode: data & 4 ? 'subtract' : 'compare',
        powered: 'true',
      });
    case 151:
      return b('daylight_detector', { power: String(data) });
    case 152:
      return b('redstone_block');
    case 153:
      return b('quartz_ore');
    case 154:
      return b('hopper', {
        facing: (data & 7) === 1 ? 'down' : FACING_DUNSWE[data & 7] ?? 'down',
        enabled: data & 8 ? 'false' : 'true',
      });
    case 155:
      return b('quartz_block', { variant: QUARTZ_VARIANTS[data] ?? 'default' });
    case 156:
      return stairsState('quartz_stairs', data, id);
    case 157:
      return b('activator_rail', { shape: RAIL_SHAPES[Math.min(5, data & 7)], powered: data & 8 ? 'true' : 'false' });
    case 158:
      return b('dropper', { facing: FACING_DUNSWE[data & 7] ?? 'north', triggered: data & 8 ? 'true' : 'false' });
    case 159:
      return b('stained_hardened_clay', { color: COLORS_112[data] ?? 'white' });
    case 160:
      return b('stained_glass_pane', {
        color: COLORS_112[data] ?? 'white',
        north: 'false',
        east: 'false',
        south: 'false',
        west: 'false',
      });
    case 161:
      return b('leaves2', {
        variant: data & 1 ? 'dark_oak' : 'acacia',
        decayable: data & 4 ? 'false' : 'true',
        check_decay: data & 8 ? 'true' : 'false',
      });
    case 162:
      return b('log2', { variant: data & 1 ? 'dark_oak' : 'acacia', axis: LOG_AXES[(data >> 2) & 3] });
    case 163:
      return stairsState('acacia_stairs', data, id);
    case 164:
      return stairsState('dark_oak_stairs', data, id);
    case 165:
      return b('slime');
    case 166:
      return b('barrier');
    case 167:
      return b('iron_trapdoor', {
        facing: FACING_TRAPDOOR[data & 3],
        open: data & 4 ? 'true' : 'false',
        half: data & 8 ? 'top' : 'bottom',
      });
    case 168:
      return b('prismarine', { variant: PRISMARINE_VARIANTS[data] ?? 'prismarine' });
    case 169:
      return b('sea_lantern');
    case 170:
      return b('hay_block', { axis: data & 4 ? 'x' : data & 8 ? 'z' : 'y' });
    case 171:
      return b('carpet', { color: COLORS_112[data] ?? 'white' });
    case 172:
      return b('hardened_clay');
    case 173:
      return b('coal_block');
    case 174:
      return b('packed_ice');
    case 175:
      return data & 8
        ? b('double_plant', { half: 'upper', variant: 'sunflower' })
        : b('double_plant', { half: 'lower', variant: DOUBLE_PLANTS[data & 7] ?? 'sunflower' });
    case 176:
      return b('standing_banner', { rotation: String(data) });
    case 177:
      return b('wall_banner', { facing: FACING_CHEST[data & 7] ?? 'north' });
    case 178:
      return b('daylight_detector_inverted', { power: String(data) });
    case 179:
      return b('red_sandstone', { type: RED_SANDSTONE_VARIANTS[data] ?? 'red_sandstone' });
    case 180:
      return stairsState('red_sandstone_stairs', data, id);
    case 181:
      return b('double_stone_slab2', { variant: 'red_sandstone', seamless: data & 8 ? 'true' : 'false' });
    case 182:
      return b('stone_slab2', { variant: 'red_sandstone', half: data & 8 ? 'top' : 'bottom' });
    case 183:
      return fenceGateState('spruce_fence_gate', data, id);
    case 184:
      return fenceGateState('birch_fence_gate', data, id);
    case 185:
      return fenceGateState('jungle_fence_gate', data, id);
    case 186:
      return fenceGateState('dark_oak_fence_gate', data, id);
    case 187:
      return fenceGateState('acacia_fence_gate', data, id);
    case 188:
      return b('spruce_fence', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 189:
      return b('birch_fence', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 190:
      return b('jungle_fence', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 191:
      return b('dark_oak_fence', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 192:
      return b('acacia_fence', { north: 'false', east: 'false', south: 'false', west: 'false' });
    case 193:
      return doorState('spruce_door', data, id);
    case 194:
      return doorState('birch_door', data, id);
    case 195:
      return doorState('jungle_door', data, id);
    case 196:
      return doorState('acacia_door', data, id);
    case 197:
      return doorState('dark_oak_door', data, id);
    case 198:
      return b('end_rod', { facing: FACING_DUNSWE[data & 7] ?? 'up' });
    case 199:
      return b('chorus_plant', { north: 'false', east: 'false', south: 'false', west: 'false', up: 'false', down: 'false' });
    case 200:
      return b('chorus_flower', { age: String(Math.min(5, data)) });
    case 201:
      return b('purpur_block');
    case 202:
      return b('purpur_pillar', { axis: data & 4 ? 'x' : data & 8 ? 'z' : 'y' });
    case 203:
      return stairsState('purpur_stairs', data, id);
    case 204:
      return b('purpur_double_slab', { variant: 'default' });
    case 205:
      return b('purpur_slab', { variant: 'default', half: data & 8 ? 'top' : 'bottom' });
    case 206:
      return b('end_bricks');
    case 207:
      return b('beetroots', { age: String(Math.min(3, data)) });
    case 208:
      return b('grass_path');
    case 209:
      return b('end_gateway');
    case 210:
      return b('repeating_command_block', { facing: FACING_DUNSWE[data & 7] ?? 'north', conditional: data & 8 ? 'true' : 'false' });
    case 211:
      return b('chain_command_block', { facing: FACING_DUNSWE[data & 7] ?? 'north', conditional: data & 8 ? 'true' : 'false' });
    case 212:
      return b('frosted_ice', { age: String(Math.min(3, data)) });
    case 213:
      return b('magma');
    case 214:
      return b('nether_wart_block');
    case 215:
      return b('red_nether_brick');
    case 216:
      return b('bone_block', { axis: data & 4 ? 'x' : data & 8 ? 'z' : 'y' });
    case 217:
      return b('structure_void');
    case 218:
      return b('observer', { facing: FACING_DUNSWE[data & 7] ?? 'south', powered: data & 8 ? 'true' : 'false' });
    // 219..234: Shulker Boxes
    case 219:
    case 220:
    case 221:
    case 222:
    case 223:
    case 224:
    case 225:
    case 226:
    case 227:
    case 228:
    case 229:
    case 230:
    case 231:
    case 232:
    case 233:
    case 234: {
      const color = COLORS_112[id - 219] ?? 'purple';
      return b(`${color}_shulker_box`, { facing: FACING_DUNSWE[data & 7] ?? 'up' });
    }
    // 235..250: Glazed Terracotta
    case 235:
    case 236:
    case 237:
    case 238:
    case 239:
    case 240:
    case 241:
    case 242:
    case 243:
    case 244:
    case 245:
    case 246:
    case 247:
    case 248:
    case 249:
    case 250: {
      const color = COLORS_112[id - 235] ?? 'white';
      return b(`${color}_glazed_terracotta`, { facing: FACING_SWNE[data & 3] });
    }
    case 251:
      return b('concrete', { color: COLORS_112[data] ?? 'white' });
    case 252:
      return b('concrete_powder', { color: COLORS_112[data] ?? 'white' });
    case 255:
      return b('structure_block', {
        mode: (['save', 'load', 'corner', 'data'] as const)[data & 3] ?? 'save',
      });
    default:
      return b('stone');
  }
}

function mushroomVariant(data: number): string {
  const map: Record<number, string> = {
    0: 'all_inside',
    1: 'north_west',
    2: 'north',
    3: 'north_east',
    4: 'west',
    5: 'center',
    6: 'east',
    7: 'south_west',
    8: 'south',
    9: 'south_east',
    10: 'stem',
    14: 'all_outside',
    15: 'all_stem',
  };
  return map[data] ?? 'all_outside';
}

/**
 * Normalizes a 1.13+ flattened block name/state down to 1.12.2 when possible,
 * while leaving native 1.12.2 block states completely untouched.
 */
export function normalizeTo112State(rawName: string, rawProps: Record<string, string> = {}): BlockState {
  const full = rawName.includes(':') ? rawName : `minecraft:${rawName}`;
  const short = full.replace(/^minecraft:/, '');
  const props: Record<string, string> = { ...rawProps };

  // Normalize light_gray -> silver in color property
  if (props.color === 'light_gray') props.color = 'silver';

  // Direct 1.13+ -> 1.12.2 common renames
  const directRenames: Record<string, [string, Record<string, string>?]> = {
    cave_air: ['air'],
    void_air: ['air'],
    grass_block: ['grass'],
    oak_planks: ['planks', { variant: 'oak' }],
    spruce_planks: ['planks', { variant: 'spruce' }],
    birch_planks: ['planks', { variant: 'birch' }],
    jungle_planks: ['planks', { variant: 'jungle' }],
    acacia_planks: ['planks', { variant: 'acacia' }],
    dark_oak_planks: ['planks', { variant: 'dark_oak' }],
    oak_log: ['log', { variant: 'oak' }],
    spruce_log: ['log', { variant: 'spruce' }],
    birch_log: ['log', { variant: 'birch' }],
    jungle_log: ['log', { variant: 'jungle' }],
    acacia_log: ['log2', { variant: 'acacia' }],
    dark_oak_log: ['log2', { variant: 'dark_oak' }],
    oak_leaves: ['leaves', { variant: 'oak' }],
    spruce_leaves: ['leaves', { variant: 'spruce' }],
    birch_leaves: ['leaves', { variant: 'birch' }],
    jungle_leaves: ['leaves', { variant: 'jungle' }],
    acacia_leaves: ['leaves2', { variant: 'acacia' }],
    dark_oak_leaves: ['leaves2', { variant: 'dark_oak' }],
    oak_door: ['wooden_door'],
    oak_trapdoor: ['trapdoor'],
    oak_fence: ['fence'],
    oak_fence_gate: ['fence_gate'],
    oak_button: ['wooden_button'],
    oak_pressure_plate: ['wooden_pressure_plate'],
    oak_sign: ['standing_sign'],
    oak_wall_sign: ['wall_sign'],
    note_block: ['noteblock'],
    repeater: [props.powered === 'true' ? 'powered_repeater' : 'unpowered_repeater'],
    comparator: [props.powered === 'true' ? 'powered_comparator' : 'unpowered_comparator'],
    terracotta: ['hardened_clay'],
    bricks: ['brick_block'],
    stone_bricks: ['stonebrick'],
    mossy_stone_bricks: ['stonebrick', { variant: 'mossy_stonebrick' }],
    cracked_stone_bricks: ['stonebrick', { variant: 'cracked_stonebrick' }],
    chiseled_stone_bricks: ['stonebrick', { variant: 'chiseled_stonebrick' }],
    nether_bricks: ['nether_brick'],
    cobblestone_stairs: ['stone_stairs'],
    slime_block: ['slime'],
    powered_rail: ['golden_rail'],
    sugar_cane: ['reeds'],
    lily_pad: ['waterlily'],
    cobweb: ['web'],
    end_stone_bricks: ['end_bricks'],
    magma_block: ['magma'],
    spawner: ['mob_spawner'],
    nether_quartz_ore: ['quartz_ore'],
    granite: ['stone', { variant: 'granite' }],
    polished_granite: ['stone', { variant: 'smooth_granite' }],
    diorite: ['stone', { variant: 'diorite' }],
    polished_diorite: ['stone', { variant: 'smooth_diorite' }],
    andesite: ['stone', { variant: 'andesite' }],
    polished_andesite: ['stone', { variant: 'smooth_andesite' }],
    coarse_dirt: ['dirt', { variant: 'coarse_dirt' }],
    podzol: ['dirt', { variant: 'podzol' }],
    red_sand: ['sand', { variant: 'red_sand' }],
    smooth_stone_slab: ['stone_slab', { variant: 'stone' }],
    cobblestone_slab: ['stone_slab', { variant: 'cobblestone' }],
    stone_brick_slab: ['stone_slab', { variant: 'stone_brick' }],
    brick_slab: ['stone_slab', { variant: 'brick' }],
    sandstone_slab: ['stone_slab', { variant: 'sandstone' }],
    nether_brick_slab: ['stone_slab', { variant: 'nether_brick' }],
    quartz_slab: ['stone_slab', { variant: 'quartz' }],
    oak_slab: ['wooden_slab', { variant: 'oak' }],
    spruce_slab: ['wooden_slab', { variant: 'spruce' }],
    birch_slab: ['wooden_slab', { variant: 'birch' }],
    jungle_slab: ['wooden_slab', { variant: 'jungle' }],
    acacia_slab: ['wooden_slab', { variant: 'acacia' }],
    dark_oak_slab: ['wooden_slab', { variant: 'dark_oak' }],
    redstone_wall_torch: [props.lit === 'false' ? 'unlit_redstone_torch' : 'redstone_torch'],
    wall_torch: ['torch'],
    light_gray_shulker_box: ['silver_shulker_box'],
    light_gray_glazed_terracotta: ['silver_glazed_terracotta'],
    shulker_box: ['purple_shulker_box'],
  };

  if (directRenames[short]) {
    const [targetName, extraProps] = directRenames[short];
    const merged = { ...props, ...(extraProps || {}) };
    if (merged.type === 'top' || merged.type === 'bottom') {
      merged.half = merged.type;
      delete merged.type;
    } else if (merged.type === 'double' && (targetName === 'stone_slab' || targetName === 'wooden_slab')) {
      return { name: `minecraft:double_${targetName}`, properties: merged };
    }
    if (short === 'redstone_torch' && merged.lit === 'false') {
      return { name: 'minecraft:unlit_redstone_torch', properties: { facing: merged.facing ?? 'up' } };
    }
    return { name: `minecraft:${targetName}`, properties: merged };
  }

  // Colored 1.13+ blocks -> 1.12.2 grouped blocks
  const colorMatch = short.match(
    /^(white|orange|magenta|light_blue|yellow|lime|pink|gray|light_gray|silver|cyan|purple|blue|brown|green|red|black)_(wool|carpet|concrete|concrete_powder|stained_glass|stained_glass_pane|terracotta|bed)$/
  );
  if (colorMatch) {
    const c = colorMatch[1] === 'light_gray' ? 'silver' : colorMatch[1];
    const kind = colorMatch[2];
    if (kind === 'terracotta') {
      return { name: 'minecraft:stained_hardened_clay', properties: { ...props, color: c } };
    }
    if (kind === 'bed') {
      return { name: 'minecraft:bed', properties: { ...props, color: c } };
    }
    return { name: `minecraft:${kind}`, properties: { ...props, color: c } };
  }

  // 1.13+ redstone_torch[lit=false] -> 1.12 unlit_redstone_torch
  if (short === 'redstone_torch' && props.lit === 'false') {
    return { name: 'minecraft:unlit_redstone_torch', properties: { facing: props.facing ?? 'up' } };
  }
  if (short === 'redstone_lamp' && props.lit === 'true') {
    return { name: 'minecraft:lit_redstone_lamp', properties: {} };
  }
  if (short === 'furnace' && props.lit === 'true') {
    return { name: 'minecraft:lit_furnace', properties: { facing: props.facing ?? 'north' } };
  }

  return { name: full, properties: props };
}

/**
 * Maps a Minecraft 1.12.2 BlockState (e.g. minecraft:wool[color=silver], minecraft:planks[variant=spruce])
 * to the EXACT blockstate JSON filename and variant properties inside Minecraft 1.12.2's assets!
 */
export function resolve112BlockstateAsset(state: BlockState): {
  file: string;
  props: Record<string, string>;
} {
  const short = state.name.replace(/^minecraft:/, '');
  const p = state.properties;
  const normColor = (c?: string) => (c === 'light_gray' ? 'silver' : c || 'white');

  switch (short) {
    case 'wool':
      return { file: `${normColor(p.color)}_wool`, props: {} };
    case 'carpet':
      return { file: `${normColor(p.color)}_carpet`, props: {} };
    case 'concrete':
      return { file: `${normColor(p.color)}_concrete`, props: {} };
    case 'concrete_powder':
      return { file: `${normColor(p.color)}_concrete_powder`, props: {} };
    case 'stained_glass':
      return { file: `${normColor(p.color)}_stained_glass`, props: {} };
    case 'stained_glass_pane':
      return {
        file: `${normColor(p.color)}_stained_glass_pane`,
        props: {
          north: p.north ?? 'false',
          east: p.east ?? 'false',
          south: p.south ?? 'false',
          west: p.west ?? 'false',
        },
      };
    case 'stained_hardened_clay':
      return { file: `${normColor(p.color)}_stained_hardened_clay`, props: {} };
    case 'stone':
      return { file: p.variant && p.variant !== 'stone' ? p.variant : 'stone', props: {} };
    case 'dirt': {
      const v = p.variant || 'dirt';
      if (v === 'podzol') return { file: 'podzol', props: { snowy: p.snowy ?? 'false' } };
      return { file: v, props: {} };
    }
    case 'sand':
      return { file: p.variant === 'red_sand' ? 'red_sand' : 'sand', props: {} };
    case 'planks':
      return { file: `${p.variant || 'oak'}_planks`, props: {} };
    case 'sapling':
      return { file: `${p.type || 'oak'}_sapling`, props: { stage: p.stage ?? '0' } };
    case 'log':
    case 'log2':
      return { file: `${p.variant || 'oak'}_log`, props: { axis: p.axis ?? 'y' } };
    case 'leaves':
    case 'leaves2':
      return { file: `${p.variant || 'oak'}_leaves`, props: {} };
    case 'sandstone':
      return { file: p.type || 'sandstone', props: {} };
    case 'red_sandstone':
      return { file: p.type || 'red_sandstone', props: {} };
    case 'tallgrass':
      return { file: p.type || 'tall_grass', props: {} };
    case 'deadbush':
      return { file: 'dead_bush', props: {} };
    case 'yellow_flower':
      return { file: 'dandelion', props: {} };
    case 'red_flower':
      return { file: p.type || 'poppy', props: {} };
    case 'double_plant':
      return { file: p.variant || 'sunflower', props: { half: p.half ?? 'lower' } };
    case 'stone_slab':
      return { file: `${p.variant || 'stone'}_slab`, props: { half: p.half ?? 'bottom' } };
    case 'double_stone_slab':
      return {
        file: `${p.variant || 'stone'}_double_slab`,
        props: p.seamless === 'true' && (p.variant === 'stone' || p.variant === 'sandstone' || p.variant === 'quartz')
          ? { __variantKey: 'all' }
          : { __variantKey: 'normal' },
      };
    case 'stone_slab2':
      return { file: 'red_sandstone_slab', props: { half: p.half ?? 'bottom' } };
    case 'double_stone_slab2':
      return {
        file: 'red_sandstone_double_slab',
        props: p.seamless === 'true' ? { __variantKey: 'all' } : { __variantKey: 'normal' },
      };
    case 'wooden_slab':
      return { file: `${p.variant || 'oak'}_slab`, props: { half: p.half ?? 'bottom' } };
    case 'double_wooden_slab':
      return { file: `${p.variant || 'oak'}_double_slab`, props: {} };
    case 'stonebrick':
      return { file: p.variant || 'stonebrick', props: {} };
    case 'monster_egg':
      return { file: `${p.variant || 'stone'}_monster_egg`, props: {} };
    case 'prismarine':
      return { file: p.variant || 'prismarine', props: {} };
    case 'cobblestone_wall':
      return {
        file: p.variant === 'mossy_cobblestone' ? 'mossy_cobblestone_wall' : 'cobblestone_wall',
        props: {
          up: p.up ?? 'true',
          north: p.north ?? 'false',
          east: p.east ?? 'false',
          south: p.south ?? 'false',
          west: p.west ?? 'false',
        },
      };
    case 'quartz_block': {
      const v = p.variant || 'default';
      if (v === 'chiseled') return { file: 'chiseled_quartz_block', props: {} };
      if (v === 'lines_y') return { file: 'quartz_column', props: { axis: 'y' } };
      if (v === 'lines_x') return { file: 'quartz_column', props: { axis: 'x' } };
      if (v === 'lines_z') return { file: 'quartz_column', props: { axis: 'z' } };
      return { file: 'quartz_block', props: {} };
    }
    case 'hopper':
      return { file: 'hopper', props: { facing: p.facing ?? 'down', enabled: p.enabled ?? 'true' } };
    case 'dispenser':
    case 'dropper':
      return { file: short, props: { facing: p.facing ?? 'north', triggered: p.triggered ?? 'false' } };
    case 'light_weighted_pressure_plate':
    case 'heavy_weighted_pressure_plate':
      return { file: short, props: { power: String(Math.max(0, Math.min(15, Number(p.power ?? 0)))) } };
    case 'purpur_slab':
      return { file: 'purpur_slab', props: { half: p.half ?? 'bottom', variant: 'default' } };
    case 'purpur_double_slab':
      return { file: 'purpur_double_slab', props: { variant: 'default' } };
    case 'redstone_wire':
      return {
        file: 'redstone_wire',
        props: {
          north: p.north ?? 'none',
          east: p.east ?? 'none',
          south: p.south ?? 'none',
          west: p.west ?? 'none',
          power: String(Math.max(0, Math.min(15, Number(p.power ?? 0)))),
        },
      };
    default:
      return { file: short, props: p };
  }
}

/**
 * Legacy 1.12.2 numeric item ID -> namespaced 1.12.2 item ID (for old .schematic TileEntity Items).
 */
export const LEGACY_ITEM_IDS_112: Record<number, string> = {
  1: 'minecraft:stone', 2: 'minecraft:grass', 3: 'minecraft:dirt', 4: 'minecraft:cobblestone',
  5: 'minecraft:planks', 6: 'minecraft:sapling', 7: 'minecraft:bedrock', 12: 'minecraft:sand',
  13: 'minecraft:gravel', 14: 'minecraft:gold_ore', 15: 'minecraft:iron_ore', 16: 'minecraft:coal_ore',
  17: 'minecraft:log', 18: 'minecraft:leaves', 19: 'minecraft:sponge', 20: 'minecraft:glass',
  21: 'minecraft:lapis_ore', 22: 'minecraft:lapis_block', 23: 'minecraft:dispenser', 24: 'minecraft:sandstone',
  25: 'minecraft:noteblock', 27: 'minecraft:golden_rail', 28: 'minecraft:detector_rail',
  29: 'minecraft:sticky_piston', 30: 'minecraft:web', 33: 'minecraft:piston', 35: 'minecraft:wool',
  41: 'minecraft:gold_block', 42: 'minecraft:iron_block', 44: 'minecraft:stone_slab', 45: 'minecraft:brick_block',
  46: 'minecraft:tnt', 47: 'minecraft:bookshelf', 48: 'minecraft:mossy_cobblestone', 49: 'minecraft:obsidian',
  50: 'minecraft:torch', 53: 'minecraft:oak_stairs', 54: 'minecraft:chest', 56: 'minecraft:diamond_ore',
  57: 'minecraft:diamond_block', 58: 'minecraft:crafting_table', 61: 'minecraft:furnace', 65: 'minecraft:ladder',
  66: 'minecraft:rail', 67: 'minecraft:stone_stairs', 69: 'minecraft:lever', 70: 'minecraft:stone_pressure_plate',
  72: 'minecraft:wooden_pressure_plate', 76: 'minecraft:redstone_torch', 77: 'minecraft:stone_button',
  79: 'minecraft:ice', 80: 'minecraft:snow', 81: 'minecraft:cactus', 82: 'minecraft:clay',
  84: 'minecraft:jukebox', 85: 'minecraft:fence', 86: 'minecraft:pumpkin', 87: 'minecraft:netherrack',
  88: 'minecraft:soul_sand', 89: 'minecraft:glowstone', 95: 'minecraft:stained_glass', 96: 'minecraft:trapdoor',
  98: 'minecraft:stonebrick', 101: 'minecraft:iron_bars', 102: 'minecraft:glass_pane', 103: 'minecraft:melon_block',
  112: 'minecraft:nether_brick', 116: 'minecraft:enchanting_table', 121: 'minecraft:end_stone',
  123: 'minecraft:redstone_lamp', 126: 'minecraft:wooden_slab', 130: 'minecraft:ender_chest',
  131: 'minecraft:tripwire_hook', 133: 'minecraft:emerald_block', 138: 'minecraft:beacon',
  143: 'minecraft:wooden_button', 145: 'minecraft:anvil', 146: 'minecraft:trapped_chest',
  147: 'minecraft:light_weighted_pressure_plate', 148: 'minecraft:heavy_weighted_pressure_plate',
  151: 'minecraft:daylight_detector', 152: 'minecraft:redstone_block', 154: 'minecraft:hopper',
  155: 'minecraft:quartz_block', 157: 'minecraft:activator_rail', 158: 'minecraft:dropper',
  159: 'minecraft:stained_hardened_clay', 165: 'minecraft:slime', 167: 'minecraft:iron_trapdoor',
  168: 'minecraft:prismarine', 169: 'minecraft:sea_lantern', 170: 'minecraft:hay_block',
  171: 'minecraft:carpet', 172: 'minecraft:hardened_clay', 173: 'minecraft:coal_block',
  174: 'minecraft:packed_ice', 213: 'minecraft:magma', 218: 'minecraft:observer',
  219: 'minecraft:white_shulker_box', 220: 'minecraft:orange_shulker_box', 221: 'minecraft:magenta_shulker_box',
  222: 'minecraft:light_blue_shulker_box', 223: 'minecraft:yellow_shulker_box', 224: 'minecraft:lime_shulker_box',
  225: 'minecraft:pink_shulker_box', 226: 'minecraft:gray_shulker_box', 227: 'minecraft:silver_shulker_box',
  228: 'minecraft:cyan_shulker_box', 229: 'minecraft:purple_shulker_box', 230: 'minecraft:blue_shulker_box',
  231: 'minecraft:brown_shulker_box', 232: 'minecraft:green_shulker_box', 233: 'minecraft:red_shulker_box',
  234: 'minecraft:black_shulker_box', 251: 'minecraft:concrete', 252: 'minecraft:concrete_powder',
  256: 'minecraft:iron_shovel', 257: 'minecraft:iron_pickaxe', 258: 'minecraft:iron_axe',
  259: 'minecraft:flint_and_steel', 260: 'minecraft:apple', 261: 'minecraft:bow', 262: 'minecraft:arrow',
  263: 'minecraft:coal', 264: 'minecraft:diamond', 265: 'minecraft:iron_ingot', 266: 'minecraft:gold_ingot',
  267: 'minecraft:iron_sword', 268: 'minecraft:wooden_sword', 269: 'minecraft:wooden_shovel',
  270: 'minecraft:wooden_pickaxe', 271: 'minecraft:wooden_axe', 272: 'minecraft:stone_sword',
  273: 'minecraft:stone_shovel', 274: 'minecraft:stone_pickaxe', 275: 'minecraft:stone_axe',
  276: 'minecraft:diamond_sword', 277: 'minecraft:diamond_shovel', 278: 'minecraft:diamond_pickaxe',
  279: 'minecraft:diamond_axe', 280: 'minecraft:stick', 281: 'minecraft:bowl', 282: 'minecraft:mushroom_stew',
  287: 'minecraft:string', 288: 'minecraft:feather', 289: 'minecraft:gunpowder', 295: 'minecraft:wheat_seeds',
  296: 'minecraft:wheat', 297: 'minecraft:bread', 318: 'minecraft:flint', 321: 'minecraft:painting',
  322: 'minecraft:golden_apple', 323: 'minecraft:sign', 324: 'minecraft:wooden_door', 325: 'minecraft:bucket',
  326: 'minecraft:water_bucket', 327: 'minecraft:lava_bucket', 328: 'minecraft:minecart', 329: 'minecraft:saddle',
  330: 'minecraft:iron_door', 331: 'minecraft:redstone', 332: 'minecraft:snowball', 333: 'minecraft:boat',
  334: 'minecraft:leather', 335: 'minecraft:milk_bucket', 336: 'minecraft:brick', 337: 'minecraft:clay_ball',
  338: 'minecraft:reeds', 339: 'minecraft:paper', 340: 'minecraft:book', 341: 'minecraft:slime_ball',
  342: 'minecraft:chest_minecart', 343: 'minecraft:furnace_minecart', 344: 'minecraft:egg',
  345: 'minecraft:compass', 346: 'minecraft:fishing_rod', 347: 'minecraft:clock', 348: 'minecraft:glowstone_dust',
  351: 'minecraft:dye', 352: 'minecraft:bone', 353: 'minecraft:sugar', 354: 'minecraft:cake', 355: 'minecraft:bed',
  356: 'minecraft:repeater', 357: 'minecraft:cookie', 358: 'minecraft:filled_map', 359: 'minecraft:shears',
  360: 'minecraft:melon', 364: 'minecraft:cooked_beef', 366: 'minecraft:cooked_chicken',
  368: 'minecraft:ender_pearl', 369: 'minecraft:blaze_rod', 370: 'minecraft:ghast_tear',
  371: 'minecraft:gold_nugget', 372: 'minecraft:nether_wart', 373: 'minecraft:potion',
  374: 'minecraft:glass_bottle', 375: 'minecraft:spider_eye', 377: 'minecraft:blaze_powder',
  378: 'minecraft:magma_cream', 379: 'minecraft:brewing_stand', 380: 'minecraft:cauldron',
  381: 'minecraft:ender_eye', 384: 'minecraft:experience_bottle', 385: 'minecraft:fire_charge',
  386: 'minecraft:writable_book', 387: 'minecraft:written_book', 388: 'minecraft:emerald',
  389: 'minecraft:item_frame', 390: 'minecraft:flower_pot', 391: 'minecraft:carrot', 392: 'minecraft:potato',
  393: 'minecraft:baked_potato', 396: 'minecraft:golden_carrot', 397: 'minecraft:skull',
  399: 'minecraft:nether_star', 401: 'minecraft:fireworks', 403: 'minecraft:enchanted_book',
  404: 'minecraft:comparator', 405: 'minecraft:netherbrick', 406: 'minecraft:quartz',
  407: 'minecraft:tnt_minecart', 408: 'minecraft:hopper_minecart', 409: 'minecraft:prismarine_shard',
  410: 'minecraft:prismarine_crystals', 416: 'minecraft:armor_stand', 421: 'minecraft:name_tag',
  432: 'minecraft:chorus_fruit', 443: 'minecraft:elytra', 449: 'minecraft:totem_of_undying',
  450: 'minecraft:shulker_shell', 452: 'minecraft:iron_nugget',
};

export function normalizeTileEntityId(rawId: unknown): string {
  const s = String(rawId || '');
  if (!s) return 'minecraft:unknown';
  if (s.includes(':')) return s.toLowerCase();
  const legacyMap: Record<string, string> = {
    Chest: 'minecraft:chest',
    TrappedChest: 'minecraft:trapped_chest',
    EnderChest: 'minecraft:ender_chest',
    Hopper: 'minecraft:hopper',
    Trap: 'minecraft:dispenser',
    Dropper: 'minecraft:dropper',
    Furnace: 'minecraft:furnace',
    Cauldron: 'minecraft:brewing_stand',
    Sign: 'minecraft:sign',
    ShulkerBox: 'minecraft:shulker_box',
    Banner: 'minecraft:banner',
    Bed: 'minecraft:bed',
    Skull: 'minecraft:skull',
    FlowerPot: 'minecraft:flower_pot',
    Comparator: 'minecraft:comparator',
    DLDetector: 'minecraft:daylight_detector',
    Control: 'minecraft:command_block',
    Beacon: 'minecraft:beacon',
    Music: 'minecraft:noteblock',
    RecordPlayer: 'minecraft:jukebox',
    MobSpawner: 'minecraft:mob_spawner',
    EnchantTable: 'minecraft:enchanting_table',
    Airportal: 'minecraft:end_portal',
    Piston: 'minecraft:piston',
  };
  return legacyMap[s] ?? `minecraft:${s.toLowerCase()}`;
}

export function normalizeEntityId(rawId: unknown): string {
  const s = String(rawId || '');
  if (!s) return 'minecraft:unknown';
  if (s.includes(':')) return s.toLowerCase();
  const legacyMap: Record<string, string> = {
    MinecartRideable: 'minecraft:minecart',
    MinecartChest: 'minecraft:chest_minecart',
    MinecartHopper: 'minecraft:hopper_minecart',
    MinecartFurnace: 'minecraft:furnace_minecart',
    MinecartTNT: 'minecraft:tnt_minecart',
    ArmorStand: 'minecraft:armor_stand',
    ItemFrame: 'minecraft:item_frame',
    Painting: 'minecraft:painting',
    Boat: 'minecraft:boat',
    Item: 'minecraft:item',
  };
  return legacyMap[s] ?? `minecraft:${s.toLowerCase()}`;
}
