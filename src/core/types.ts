export interface BlockState {
  /** Namespaced 1.12.2 block ID, e.g. "minecraft:wool", "minecraft:hopper" */
  name: string;
  /** Block state properties, e.g. { facing: "north", color: "red" } */
  properties: Record<string, string>;
  /** Optional original legacy numeric ID if loaded from .schematic */
  legacyId?: number;
  /** Optional original legacy metadata (0-15) if loaded from .schematic */
  legacyData?: number;
}

export interface RegionInfo {
  name: string;
  /** Min corner in schematic space [x, y, z] */
  min: [number, number, number];
  /** Size [dx, dy, dz] (always positive) */
  size: [number, number, number];
  enabled: boolean;
}

export interface TileEntityData {
  /** Normalized 1.12.2 block entity ID, e.g. "minecraft:chest", "minecraft:hopper" */
  id: string;
  x: number;
  y: number;
  z: number;
  raw: Record<string, unknown>;
}

export interface EntityData {
  /** Normalized 1.12.2 entity ID, e.g. "minecraft:hopper_minecart" */
  id: string;
  x: number;
  y: number;
  z: number;
  rotation?: [number, number];
  raw: Record<string, unknown>;
}

export interface Schematic {
  format: 'schematic' | 'litematic' | 'schem';
  name: string;
  author: string;
  description: string;
  dataVersion: number;
  mcVersion: string;
  width: number;
  height: number;
  length: number;
  /** Palette of BlockStates. Index 0 is always minecraft:air. */
  palette: BlockState[];
  /** Palette index per voxel, ordered as (y * length + z) * width + x */
  blocks: Uint32Array;
  /** Optional per-voxel region index (0..regions.length-1) for multi-region litematics */
  regionIndex?: Uint8Array;
  regions: RegionInfo[];
  /** Keyed by `${x},${y},${z}` */
  tileEntities: Map<string, TileEntityData>;
  entities: EntityData[];
}

export interface SliceBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface ItemStack {
  slot: number;
  id: string;
  count: number;
  damage: number;
  displayName?: string;
  customName?: string;
  lore?: string[];
  enchantments?: Array<{ id: number | string; name: string; level: number }>;
  potion?: string;
  /** If this item is a Shulker Box containing items */
  shulkerItems?: ItemStack[];
  rawTag?: Record<string, unknown>;
}

export interface ContainerInventory {
  /** Unique stable ID, e.g. "tile:3,1,4" or "entity:0" */
  id: string;
  kind:
    | 'chest'
    | 'double_chest'
    | 'trapped_chest'
    | 'double_trapped_chest'
    | 'shulker_box'
    | 'hopper'
    | 'dispenser'
    | 'dropper'
    | 'furnace'
    | 'brewing_stand'
    | 'chest_minecart'
    | 'hopper_minecart'
    | 'other';
  blockId: string;
  title: string;
  customName?: string;
  position: [number, number, number];
  /** For double chests, both block positions */
  positions: Array<[number, number, number]>;
  slotCount: number;
  items: ItemStack[];
  occupiedSlots: number;
  totalItems: number;
  /** Exact 1.12.2 redstone comparator signal strength (0..15) */
  comparatorSignal: number;
  /** Fill fraction 0..1 accounting for max stack sizes */
  fillRatio: number;
  isEntity: boolean;
}

export function blockKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

export function voxelIndex(x: number, y: number, z: number, width: number, length: number): number {
  return (y * length + z) * width + x;
}

export function inSchematicBounds(s: Schematic, x: number, y: number, z: number): boolean {
  return x >= 0 && x < s.width && y >= 0 && y < s.height && z >= 0 && z < s.length;
}

export function getBlockAt(s: Schematic, x: number, y: number, z: number): BlockState {
  if (!inSchematicBounds(s, x, y, z)) {
    return s.palette[0];
  }
  return s.palette[s.blocks[voxelIndex(x, y, z, s.width, s.length)]];
}

export function stateKey(state: BlockState): string {
  const keys = Object.keys(state.properties);
  if (keys.length === 0) return state.name;
  keys.sort();
  return `${state.name}[${keys.map((k) => `${k}=${state.properties[k]}`).join(',')}]`;
}
