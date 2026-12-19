import {
  AbilityBlueprintSchema,
  BlueprintEnvelopeSchema,
  EventBlueprintSchema,
  ItemBlueprintSchema,
  PlayerBlueprintSchema,
  ScenarioBlueprintSchema,
  WorldBlueprintSchema,
  type AbilityBlueprint,
  type BlueprintEnvelope,
  type BlueprintKind,
  type EventBlueprint,
  type ItemBlueprint,
  type PlayerBlueprint,
  type ScenarioBlueprint,
  type WorldBlueprint,
} from './schemas';

export class BlueprintRegistry {
  private entries = new Map<string, BlueprintEnvelope>();
  private seedIds = new Set<string>();
  private glbBlobs = new Map<string, ArrayBuffer>();
  private listeners = new Set<() => void>();

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const fn of this.listeners) fn();
  }

  markSeedIds(ids: string[]): void {
    for (const id of ids) this.seedIds.add(id);
  }

  isSeedId(id: string): boolean {
    return this.seedIds.has(id);
  }

  register(envelope: BlueprintEnvelope, options?: { fromRemote?: boolean }): BlueprintEnvelope {
    const validated = BlueprintEnvelopeSchema.parse(envelope);
    if (options?.fromRemote && this.seedIds.has(validated.id)) {
      throw new Error(`Proteção de catálogo: ID base "${validated.id}" não pode ser sobrescrito remotamente.`);
    }
    this.entries.set(validated.id, validated);
    this.emitChange();
    return validated;
  }

  registerMany(envelopes: BlueprintEnvelope[], options?: { asSeed?: boolean; fromRemote?: boolean }): void {
    for (const env of envelopes) {
      const validated = BlueprintEnvelopeSchema.parse(env);
      if (options?.fromRemote && this.seedIds.has(validated.id)) continue;
      this.entries.set(validated.id, validated);
      if (options?.asSeed) this.seedIds.add(validated.id);
    }
    this.emitChange();
  }

  storeGlbBuffer(assetId: string, buffer: ArrayBuffer): void {
    this.glbBlobs.set(assetId, buffer);
  }

  getGlbBuffer(assetId: string): ArrayBuffer | undefined {
    return this.glbBlobs.get(assetId);
  }

  get(id: string): BlueprintEnvelope | undefined {
    return this.entries.get(id);
  }

  getAll(): BlueprintEnvelope[] {
    return Array.from(this.entries.values());
  }

  getByKind(kind: BlueprintKind): BlueprintEnvelope[] {
    const out: BlueprintEnvelope[] = [];
    for (const e of this.entries.values()) {
      if (e.kind === kind) out.push(e);
    }
    return out;
  }

  getWorld(id: string): WorldBlueprint | undefined {
    const env = this.entries.get(id);
    if (!env || env.kind !== 'world') return undefined;
    const res = WorldBlueprintSchema.safeParse(env.payload);
    return res.success ? res.data : undefined;
  }

  getScenario(id: string): ScenarioBlueprint | undefined {
    const env = this.entries.get(id);
    if (!env || env.kind !== 'scenario') return undefined;
    const res = ScenarioBlueprintSchema.safeParse(env.payload);
    return res.success ? res.data : undefined;
  }

  getPlayer(id: string): PlayerBlueprint | undefined {
    const env = this.entries.get(id);
    if (!env || env.kind !== 'player') return undefined;
    const res = PlayerBlueprintSchema.safeParse(env.payload);
    return res.success ? res.data : undefined;
  }

  getItem(id: string): ItemBlueprint | undefined {
    const env = this.entries.get(id);
    if (!env || env.kind !== 'item') return undefined;
    const res = ItemBlueprintSchema.safeParse(env.payload);
    return res.success ? res.data : undefined;
  }

  getAbility(id: string): AbilityBlueprint | undefined {
    const env = this.entries.get(id);
    if (!env || env.kind !== 'ability') return undefined;
    const res = AbilityBlueprintSchema.safeParse(env.payload);
    return res.success ? res.data : undefined;
  }

  getEvent(id: string): EventBlueprint | undefined {
    const env = this.entries.get(id);
    if (!env || env.kind !== 'event') return undefined;
    const res = EventBlueprintSchema.safeParse(env.payload);
    return res.success ? res.data : undefined;
  }

  /** Weighted semantic-style keyword search across title, description, tags, and kind (local proxy for pgvector). */
  search(query: string, kind?: BlueprintKind, limit = 8): BlueprintEnvelope[] {
    const terms = query
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const pool = kind ? this.getByKind(kind) : this.getAll();
    if (terms.length === 0) return pool.slice(0, limit);

    const scored = pool.map((item) => {
      const hay = `${item.name} ${item.description} ${item.tags.join(' ')} ${item.id}`
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
      let score = 0;
      for (const term of terms) {
        if (item.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(term)) score += 5;
        if (item.tags.some((tg) => tg.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(term))) score += 4;
        if (hay.includes(term)) score += 2;
      }
      if (item.parentId) score += 0.1;
      return { item, score };
    });

    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.item);
  }

  /** Forks any blueprint preserving parentId lineage across the community catalog. */
  forkBlueprint(
    sourceId: string,
    overrides: {
      name?: string;
      description?: string;
      tags?: string[];
      payloadPatch?: Record<string, unknown>;
      ownerId?: string;
      thumbnailUrl?: string;
    },
  ): BlueprintEnvelope | null {
    const source = this.entries.get(sourceId);
    if (!source) return null;
    const now = new Date().toISOString();
    const forkId = `${source.id}_fork_${Math.random().toString(36).slice(2, 7)}`;
    const mergedPayload = deepMerge(structuredClone(source.payload), overrides.payloadPatch ?? {});
    mergedPayload.id = forkId;
    if (overrides.name) {
      mergedPayload.name = overrides.name;
    }

    const env: BlueprintEnvelope = {
      ...structuredClone(source),
      id: forkId,
      name: overrides.name ?? `${source.name} (Fork)`,
      description: overrides.description ?? source.description,
      tags: Array.from(new Set([...source.tags, ...(overrides.tags ?? []), 'fork'])),
      parentId: source.id,
      ownerId: overrides.ownerId ?? 'local-creator',
      thumbnailUrl: overrides.thumbnailUrl ?? source.thumbnailUrl,
      createdAt: now,
      updatedAt: now,
      payload: mergedPayload,
    };

    return this.register(env);
  }

  getLineage(id: string): BlueprintEnvelope[] {
    const chain: BlueprintEnvelope[] = [];
    let current = this.entries.get(id);
    let guard = 0;
    while (current && guard++ < 16) {
      chain.push(current);
      current = current.parentId ? this.entries.get(current.parentId) : undefined;
    }
    return chain;
  }

  countForks(id: string): number {
    let count = 0;
    for (const e of this.entries.values()) {
      if (e.parentId === id) count++;
    }
    return count;
  }
}

const FORBIDDEN_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function deepMerge(target: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  for (const [k, v] of Object.entries(patch)) {
    if (FORBIDDEN_MERGE_KEYS.has(k)) continue;
    if (v === null && k === 'auraElement') {
      delete target[k];
      continue;
    }
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      Object.hasOwn(target, k) &&
      target[k] &&
      typeof target[k] === 'object' &&
      !Array.isArray(target[k])
    ) {
      target[k] = deepMerge(target[k] as Record<string, unknown>, v as Record<string, unknown>);
    } else if (v !== undefined) {
      target[k] = v;
    }
  }
  return target;
}
