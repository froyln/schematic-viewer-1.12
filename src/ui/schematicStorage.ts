import type { BlockReplacementRule } from '../core';

export interface StoredSchematicRecord {
  fileName: string;
  bytes: Uint8Array;
  savedAt: number;
  replacements?: BlockReplacementRule[];
}

const DB_NAME = 'schem112_storage';
const DB_VERSION = 1;
const STORE_NAME = 'schematics';
const LAST_KEY = 'last_uploaded';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function saveLastSchematic(record: StoredSchematicRecord): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(
        {
          fileName: record.fileName,
          bytes: record.bytes,
          savedAt: record.savedAt,
          replacements: record.replacements ?? [],
        },
        LAST_KEY
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal in private browsing / restricted storage
  }
}

export async function updateSavedReplacements(replacements: BlockReplacementRule[]): Promise<void> {
  try {
    const existing = await loadLastSchematic();
    if (!existing) return;
    await saveLastSchematic({ ...existing, replacements });
  } catch {
    // Non-fatal
  }
}

export async function loadLastSchematic(): Promise<StoredSchematicRecord | null> {
  try {
    const db = await openDb();
    const result = await new Promise<StoredSchematicRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(LAST_KEY);
      req.onsuccess = () => {
        const val = req.result as StoredSchematicRecord | undefined;
        if (!val || !val.bytes || !val.fileName) {
          resolve(null);
          return;
        }
        const bytes = val.bytes instanceof Uint8Array ? val.bytes : new Uint8Array(val.bytes as ArrayBuffer);
        resolve({
          fileName: val.fileName,
          bytes,
          savedAt: val.savedAt || Date.now(),
          replacements: Array.isArray(val.replacements) ? val.replacements : [],
        });
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch {
    return null;
  }
}

export async function clearLastSchematic(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(LAST_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal
  }
}
