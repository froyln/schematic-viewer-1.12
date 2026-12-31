import { applyActualStates112 } from './actualState112';
import { parseSchematicBytes } from './formats';
import {
  computeMaterialList,
  extractInventories,
  extractSigns,
  type MaterialEntry,
  type SignInfo,
} from './inventories';
import type { ContainerInventory, Schematic, SliceBounds } from './types';

export * from './types';
export * from './nbt';
export * from './legacy112';
export * from './formats';
export * from './actualState112';
export * from './inventories';
export * from './demoBuilder';
export * from './blockReplacer';

export interface LoadedSchematic {
  schematic: Schematic;
  inventories: ContainerInventory[];
  signs: SignInfo[];
  materials: MaterialEntry[];
  nonAirBlocks: number;
  parseMs: number;
}

export function loadSchematicFromBytes(bytes: Uint8Array, fileName = 'schematic'): LoadedSchematic {
  const t0 = performance.now();
  const schematic = parseSchematicBytes(bytes, fileName);
  applyActualStates112(schematic);
  const inventories = extractInventories(schematic);
  const signs = extractSigns(schematic);
  const materials = computeMaterialList(schematic);

  let nonAirBlocks = 0;
  for (let i = 0; i < schematic.blocks.length; i++) {
    if (schematic.blocks[i] !== 0) nonAirBlocks++;
  }

  return {
    schematic,
    inventories,
    signs,
    materials,
    nonAirBlocks,
    parseMs: Math.round((performance.now() - t0) * 100) / 100,
  };
}

export function defaultSliceBounds(schem: Schematic): SliceBounds {
  return {
    minX: 0,
    maxX: Math.max(0, schem.width - 1),
    minY: 0,
    maxY: Math.max(0, schem.height - 1),
    minZ: 0,
    maxZ: Math.max(0, schem.length - 1),
  };
}
