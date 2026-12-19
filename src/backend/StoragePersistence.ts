import type { BlueprintEnvelope, SkillRecord } from '../core/schemas';

const DB_NAME = 'fanya-engine-db';
const DB_VERSION = 1;

type StoreName = 'blueprints' | 'glbBuffers' | 'skills' | 'settings';

interface StoredGlbRecord {
  id: string;
  buffer: ArrayBuffer;
  updatedAt: string;
}

interface StoredSettingRecord {
  key: string;
  value: unknown;
}

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export class StoragePersistence {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private mode: 'indexeddb' | 'memory' = hasIndexedDb() ? 'indexeddb' : 'memory';

  private memBlueprints = new Map<string, BlueprintEnvelope>();
  private memGlb = new Map<string, ArrayBuffer>();
  private memSkills = new Map<string, SkillRecord>();
  private memSettings = new Map<string, unknown>();

  getStorageMode(): 'indexeddb' | 'memory' {
    return this.mode;
  }

  private async openDb(): Promise<IDBDatabase | null> {
    if (!hasIndexedDb()) {
      this.mode = 'memory';
      return null;
    }

    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
        try {
          const request = indexedDB.open(DB_NAME, DB_VERSION);

          request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains('blueprints')) {
              db.createObjectStore('blueprints', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('glbBuffers')) {
              db.createObjectStore('glbBuffers', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('skills')) {
              db.createObjectStore('skills', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('settings')) {
              db.createObjectStore('settings', { keyPath: 'key' });
            }
          };

          request.onsuccess = () => {
            this.mode = 'indexeddb';
            resolve(request.result);
          };

          request.onerror = () => {
            this.mode = 'memory';
            resolve(null);
          };

          request.onblocked = () => {
            this.mode = 'memory';
            resolve(null);
          };
        } catch {
          this.mode = 'memory';
          resolve(null);
        }
      });
    }

    return this.dbPromise;
  }

  private async runTx<T>(
    storeName: StoreName,
    txMode: IDBTransactionMode,
    executor: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<{ ok: true; value: T } | { ok: false }> {
    const db = await this.openDb();
    if (!db) return { ok: false };

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, txMode);
        const store = tx.objectStore(storeName);
        const req = executor(store);

        req.onsuccess = () => resolve({ ok: true, value: req.result });
        req.onerror = () => resolve({ ok: false });
        tx.onerror = () => resolve({ ok: false });
        tx.onabort = () => resolve({ ok: false });
      } catch {
        resolve({ ok: false });
      }
    });
  }

  async saveBlueprint(bp: BlueprintEnvelope): Promise<void> {
    this.memBlueprints.set(bp.id, bp);
    await this.runTx('blueprints', 'readwrite', (store) => store.put(bp));
  }

  async saveBlueprints(bps: BlueprintEnvelope[]): Promise<void> {
    for (const bp of bps) {
      this.memBlueprints.set(bp.id, bp);
    }
    const db = await this.openDb();
    if (!db || bps.length === 0) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction('blueprints', 'readwrite');
        const store = tx.objectStore('blueprints');
        for (const bp of bps) {
          store.put(bp);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async loadBlueprints(): Promise<BlueprintEnvelope[]> {
    const res = await this.runTx<BlueprintEnvelope[]>('blueprints', 'readonly', (store) =>
      store.getAll(),
    );
    if (res.ok && Array.isArray(res.value)) {
      for (const bp of res.value) {
        this.memBlueprints.set(bp.id, bp);
      }
      return res.value;
    }
    return Array.from(this.memBlueprints.values());
  }

  async deleteBlueprint(id: string): Promise<void> {
    this.memBlueprints.delete(id);
    await this.runTx('blueprints', 'readwrite', (store) => store.delete(id));
  }

  async saveGlbBuffer(assetId: string, buffer: ArrayBuffer): Promise<void> {
    const copy = buffer.slice(0);
    this.memGlb.set(assetId, copy);
    const record: StoredGlbRecord = {
      id: assetId,
      buffer: copy,
      updatedAt: new Date().toISOString(),
    };
    await this.runTx('glbBuffers', 'readwrite', (store) => store.put(record));
  }

  async loadGlbBuffer(assetId: string): Promise<ArrayBuffer | null> {
    const res = await this.runTx<StoredGlbRecord | undefined>('glbBuffers', 'readonly', (store) =>
      store.get(assetId),
    );
    if (res.ok && res.value?.buffer) {
      return res.value.buffer;
    }
    return this.memGlb.get(assetId) ?? null;
  }

  async loadAllGlbBuffers(): Promise<Array<{ id: string; buffer: ArrayBuffer }>> {
    const res = await this.runTx<StoredGlbRecord[]>('glbBuffers', 'readonly', (store) =>
      store.getAll(),
    );
    if (res.ok && Array.isArray(res.value)) {
      return res.value.map((rec) => {
        this.memGlb.set(rec.id, rec.buffer);
        return { id: rec.id, buffer: rec.buffer };
      });
    }
    return Array.from(this.memGlb.entries()).map(([id, buffer]) => ({ id, buffer }));
  }

  async saveSkill(skill: SkillRecord): Promise<void> {
    this.memSkills.set(skill.id, skill);
    await this.runTx('skills', 'readwrite', (store) => store.put(skill));
  }

  async loadSkills(): Promise<SkillRecord[]> {
    const res = await this.runTx<SkillRecord[]>('skills', 'readonly', (store) => store.getAll());
    if (res.ok && Array.isArray(res.value)) {
      for (const skill of res.value) {
        this.memSkills.set(skill.id, skill);
      }
      return res.value;
    }
    return Array.from(this.memSkills.values());
  }

  async saveSetting<T>(key: string, value: T): Promise<void> {
    this.memSettings.set(key, value);
    const record: StoredSettingRecord = { key, value };
    await this.runTx('settings', 'readwrite', (store) => store.put(record));
  }

  async loadSetting<T>(key: string): Promise<T | null> {
    const res = await this.runTx<StoredSettingRecord | undefined>('settings', 'readonly', (store) =>
      store.get(key),
    );
    if (res.ok && res.value !== undefined) {
      return res.value.value as T;
    }
    return this.memSettings.has(key) ? (this.memSettings.get(key) as T) : null;
  }

  async clearAll(): Promise<void> {
    this.memBlueprints.clear();
    this.memGlb.clear();
    this.memSkills.clear();
    this.memSettings.clear();
    const db = await this.openDb();
    if (!db) return;

    const stores: StoreName[] = ['blueprints', 'glbBuffers', 'skills', 'settings'];
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(stores, 'readwrite');
        for (const name of stores) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
}
