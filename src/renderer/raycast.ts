import * as THREE from 'three';
import { shortName, voxelIndex, type Schematic, type SliceBounds } from '../core';

export interface VoxelHit {
  x: number;
  y: number;
  z: number;
  distance: number;
  faceNormal: [number, number, number];
  /** If the ray hit a container entity (e.g. hopper_minecart) closer than any voxel */
  entityIndex?: number;
}

/**
 * Fast Amanatides & Woo 3D DDA voxel raycaster against a Schematic.
 * Works identically for BOTH WebGL and Canvas 2D software backends in <0.1ms!
 */
export function raycastSchematic(
  schem: Schematic,
  slice: SliceBounds,
  camera: THREE.Camera,
  ndcX: number,
  ndcY: number,
  hiddenBlocks?: Set<string>
): VoxelHit | null {
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
  const { origin, direction } = raycaster.ray;

  const minX = Math.max(0, slice.minX);
  const maxX = Math.min(schem.width - 1, slice.maxX);
  const minY = Math.max(0, slice.minY);
  const maxY = Math.min(schem.height - 1, slice.maxY);
  const minZ = Math.max(0, slice.minZ);
  const maxZ = Math.min(schem.length - 1, slice.maxZ);

  const box = new THREE.Box3(
    new THREE.Vector3(minX, minY, minZ),
    new THREE.Vector3(maxX + 1, maxY + 1, maxZ + 1)
  );

  // Determine ray entry point into bounding box
  let tStart = 0;
  if (!box.containsPoint(origin)) {
    const hitPt = new THREE.Vector3();
    if (!raycaster.ray.intersectBox(box, hitPt)) return null;
    tStart = Math.max(0, origin.distanceTo(hitPt) - 0.001);
  }

  const start = origin.clone().addScaledVector(direction, tStart);
  let x = Math.max(minX, Math.min(maxX, Math.floor(start.x)));
  let y = Math.max(minY, Math.min(maxY, Math.floor(start.y)));
  let z = Math.max(minZ, Math.min(maxZ, Math.floor(start.z)));

  const stepX = direction.x >= 0 ? 1 : -1;
  const stepY = direction.y >= 0 ? 1 : -1;
  const stepZ = direction.z >= 0 ? 1 : -1;

  const invX = direction.x !== 0 ? Math.abs(1 / direction.x) : 1e9;
  const invY = direction.y !== 0 ? Math.abs(1 / direction.y) : 1e9;
  const invZ = direction.z !== 0 ? Math.abs(1 / direction.z) : 1e9;

  let tMaxX = direction.x !== 0 ? ((stepX > 0 ? x + 1 - start.x : start.x - x) * invX) : 1e9;
  let tMaxY = direction.y !== 0 ? ((stepY > 0 ? y + 1 - start.y : start.y - y) * invY) : 1e9;
  let tMaxZ = direction.z !== 0 ? ((stepZ > 0 ? z + 1 - start.z : start.z - z) * invZ) : 1e9;

  let lastNormal: [number, number, number] = [0, 1, 0];
  let tCur = 0;
  const maxSteps = (maxX - minX + maxY - minY + maxZ - minZ + 6) * 2;

  let bestHit: VoxelHit | null = null;

  for (let step = 0; step < maxSteps; step++) {
    if (x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ) {
      const idx = voxelIndex(x, y, z, schem.width, schem.length);
      const pIdx = schem.blocks[idx];
      if (pIdx !== 0) {
        const regOk = !schem.regionIndex || schem.regions[schem.regionIndex[idx]]?.enabled;
        if (regOk) {
          const st = schem.palette[pIdx];
          const s = shortName(st.name);
          const isHidden = hiddenBlocks && (hiddenBlocks.has(st.name) || hiddenBlocks.has(s));
          if (!isHidden && s !== 'air' && s !== 'barrier' && s !== 'structure_void') {
            bestHit = { x, y, z, distance: tStart + tCur, faceNormal: lastNormal };
            break;
          }
        }
      }
    } else if (step > 2) {
      break;
    }

    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      tCur = tMaxX;
      x += stepX;
      tMaxX += invX;
      lastNormal = [-stepX, 0, 0];
    } else if (tMaxY < tMaxZ) {
      tCur = tMaxY;
      y += stepY;
      tMaxY += invY;
      lastNormal = [0, -stepY, 0];
    } else {
      tCur = tMaxZ;
      z += stepZ;
      tMaxZ += invZ;
      lastNormal = [0, 0, -stepZ];
    }
  }

  // Also test interactive entities strictly within active voxel slice bounds
  const hitPt = new THREE.Vector3();
  for (let i = 0; i < schem.entities.length; i++) {
    const ent = schem.entities[i];
    const ex = Math.floor(ent.x);
    const ey = Math.floor(ent.y);
    const ez = Math.floor(ent.z);
    if (ex < minX || ex > maxX || ey < minY || ey > maxY || ez < minZ || ez > maxZ) {
      continue;
    }
    const eBox = new THREE.Box3(
      new THREE.Vector3(ent.x - 0.5, ent.y, ent.z - 0.5),
      new THREE.Vector3(ent.x + 0.5, ent.y + 0.9, ent.z + 0.5)
    );
    if (raycaster.ray.intersectBox(eBox, hitPt)) {
      const dist = origin.distanceTo(hitPt);
      if (!bestHit || dist < bestHit.distance + 0.15) {
        bestHit = {
          x: Math.floor(ent.x),
          y: Math.floor(ent.y),
          z: Math.floor(ent.z),
          distance: dist,
          faceNormal: [0, 1, 0],
          entityIndex: i,
        };
      }
    }
  }

  return bestHit;
}
