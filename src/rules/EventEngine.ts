import type { BlueprintRegistry } from '../core/BlueprintRegistry';
import type { EcsWorld, EntityRecord } from '../core/ecs/EcsWorld';
import type { ActionSpec, AtmospherePreset, EventBlueprint } from '../core/schemas';
import { ATMOSPHERE_PRESETS } from '../core/atmospherePresets';
import type { SignalBus } from '../core/SignalBus';

/** Deterministic mulberry32 seeded PRNG (returns values in [0, 1)). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ActiveEventState {
  eventId: string;
  name: string;
  description: string;
  eventType: EventBlueprint['eventType'];
  status: 'pending' | 'active' | 'completed' | 'failed';
  progress: number;
  requiredCount: number;
  currentCount: number;
  elapsedSec: number;
  remainingSec?: number;
  objectiveText: string;
  rewardLabel: string;
}

export interface EventEngineCallbacks {
  onAtmospherePreset?: (preset: AtmospherePreset) => void;
  onSpawnBlueprint?: (blueprintId: string, x: number, y: number, z: number) => string | null;
  onDropReward?: (itemId: string, x: number, y: number, z: number) => void;
  onBuffStat?: (stat: NonNullable<ActionSpec['stat']>, amount: number, durationSec?: number) => void;
}

interface InternalEventRuntime {
  blueprint: EventBlueprint;
  state: ActiveEventState;
  rng: () => number;
  delayRemaining: number;
  baselineKills: number;
  baselineItems: number;
  enteredZone: boolean;
}

const UPDATE_INTERVAL_SEC = 0.25; // ~4 Hz throttled eventUpdated emission

export class EventEngine {
  private readonly ecs: EcsWorld;
  private readonly registry: BlueprintRegistry;
  private readonly bus: SignalBus;
  private callbacks: EventEngineCallbacks;
  private runtimes = new Map<string, InternalEventRuntime>();
  private updateTimer = 0;

  constructor(
    ecs: EcsWorld,
    registry: BlueprintRegistry,
    bus: SignalBus,
    callbacks: EventEngineCallbacks = {},
  ) {
    this.ecs = ecs;
    this.registry = registry;
    this.bus = bus;
    this.callbacks = callbacks;
  }

  setCallbacks(callbacks: EventEngineCallbacks): void {
    this.callbacks = callbacks;
  }

  clear(): void {
    this.runtimes.clear();
    this.updateTimer = 0;
  }

  loadWorldEvents(eventIds: string[]): void {
    this.clear();
    for (const id of eventIds) {
      const bp = this.registry.getEvent(id);
      if (!bp) continue;
      this.registerEvent(bp, bp.autoStart || bp.trigger.kind === 'immediate');
    }
  }

  startEventById(eventId: string): boolean {
    const existing = this.runtimes.get(eventId);
    if (existing) {
      if (existing.state.status === 'pending') {
        this.activateRuntime(existing);
        return true;
      }
      return existing.state.status === 'active';
    }
    const bp = this.registry.getEvent(eventId);
    if (!bp) return false;
    this.registerEvent(bp, true);
    return true;
  }

  registerEvent(bp: EventBlueprint, startNow = true): ActiveEventState {
    const required = Math.max(1, Math.round(bp.trigger.requiredCount ?? 1));
    const runtime: InternalEventRuntime = {
      blueprint: bp,
      rng: mulberry32(bp.seed),
      delayRemaining: bp.trigger.delaySec ?? 0,
      baselineKills: this.countKillsFor(bp.trigger.targetBlueprintId),
      baselineItems: this.countItemsFor(bp.trigger.targetBlueprintId),
      enteredZone: false,
      state: {
        eventId: bp.id,
        name: bp.name,
        description: bp.description,
        eventType: bp.eventType,
        status: 'pending',
        progress: 0,
        requiredCount: required,
        currentCount: 0,
        elapsedSec: 0,
        remainingSec: bp.durationSec,
        objectiveText: this.buildObjectiveText(bp, 0, required),
        rewardLabel: bp.rewards.label,
      },
    };
    this.runtimes.set(bp.id, runtime);
    if (startNow && runtime.delayRemaining <= 0) {
      this.activateRuntime(runtime);
    }
    return { ...runtime.state };
  }

  /** Notify when a collectible/crafted item is acquired by the possessed player. */
  notifyItemCollected(itemId: string): void {
    for (const rt of this.runtimes.values()) {
      if (rt.state.status === 'pending' && rt.blueprint.trigger.kind === 'collect_items') {
        if (!rt.blueprint.trigger.targetBlueprintId || rt.blueprint.trigger.targetBlueprintId === itemId) {
          this.activateRuntime(rt);
          // Require subsequent collection progress instead of completing on the activation pickup
          continue;
        }
      }
      if (rt.state.status !== 'active') continue;
      if (rt.blueprint.trigger.kind !== 'collect_items') continue;
      if (rt.blueprint.trigger.targetBlueprintId && rt.blueprint.trigger.targetBlueprintId !== itemId) continue;

      rt.state.currentCount = Math.min(rt.state.requiredCount, rt.state.currentCount + 1);
      rt.state.progress = rt.state.currentCount / rt.state.requiredCount;
      rt.state.objectiveText = this.buildObjectiveText(rt.blueprint, rt.state.currentCount, rt.state.requiredCount);
      if (rt.state.currentCount >= rt.state.requiredCount) {
        this.completeRuntime(rt, true);
      }
    }
  }

  /** Notify when an enemy/entity dies. */
  notifyKill(blueprintId: string): void {
    for (const rt of this.runtimes.values()) {
      if (rt.state.status !== 'active') continue;
      if (rt.blueprint.trigger.kind !== 'kill_count') continue;
      const targetBp = rt.blueprint.trigger.targetBlueprintId;
      const targetIsBoss = Boolean(targetBp && (targetBp.includes('boss') || targetBp.includes('dragon')));
      const killedIsBoss = blueprintId.includes('boss') || blueprintId.includes('dragon');
      if (targetBp && blueprintId !== targetBp && !(targetIsBoss && killedIsBoss)) {
        continue;
      }
      rt.state.currentCount = Math.min(rt.state.requiredCount, rt.state.currentCount + 1);
      rt.state.progress = rt.state.currentCount / rt.state.requiredCount;
      rt.state.objectiveText = this.buildObjectiveText(rt.blueprint, rt.state.currentCount, rt.state.requiredCount);
      if (rt.state.currentCount >= rt.state.requiredCount) {
        this.completeRuntime(rt, true);
      }
    }
  }

  /** Deterministic roll helper using the event's seeded RNG (falls back to 0.5). */
  rollSeeded(eventId: string): number {
    const rt = this.runtimes.get(eventId);
    return rt ? rt.rng() : 0.5;
  }

  update(dt: number, playerEntity: EntityRecord | null): void {
    const clampedDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
    this.updateTimer += clampedDt;
    const emitTick = this.updateTimer >= UPDATE_INTERVAL_SEC;
    if (emitTick) {
      this.updateTimer = 0;
    }

    for (const rt of this.runtimes.values()) {
      if (rt.state.status === 'pending') {
        if (rt.blueprint.trigger.kind === 'timer') {
          rt.delayRemaining -= clampedDt;
          if (rt.delayRemaining <= 0) {
            this.activateRuntime(rt);
          }
        } else if (rt.blueprint.autoStart && rt.delayRemaining > 0) {
          rt.delayRemaining -= clampedDt;
          if (rt.delayRemaining <= 0) {
            this.activateRuntime(rt);
          }
        } else if (rt.blueprint.trigger.kind === 'enter_zone' && playerEntity && rt.blueprint.trigger.zoneCenter) {
          const [zx, , zz] = rt.blueprint.trigger.zoneCenter;
          const rad = rt.blueprint.trigger.zoneRadius ?? 12;
          if (Math.hypot(playerEntity.transform.x - zx, playerEntity.transform.z - zz) <= rad) {
            this.activateRuntime(rt);
            rt.enteredZone = true;
          }
        }
        continue;
      }

      if (rt.state.status !== 'active') continue;

      rt.state.elapsedSec += clampedDt;

      // Sync kill_count / collect_items progress monotonically with world state
      if (rt.blueprint.trigger.kind === 'kill_count') {
        const deltaKills = this.countKillsFor(rt.blueprint.trigger.targetBlueprintId) - rt.baselineKills;
        if (deltaKills > rt.state.currentCount) {
          rt.state.currentCount = Math.min(rt.state.requiredCount, deltaKills);
          rt.state.progress = rt.state.currentCount / rt.state.requiredCount;
          rt.state.objectiveText = this.buildObjectiveText(rt.blueprint, rt.state.currentCount, rt.state.requiredCount);
          if (rt.state.currentCount >= rt.state.requiredCount) {
            this.completeRuntime(rt, true);
            continue;
          }
        }
      } else if (rt.blueprint.trigger.kind === 'collect_items') {
        const deltaItems = this.countItemsFor(rt.blueprint.trigger.targetBlueprintId) - rt.baselineItems;
        if (deltaItems > rt.state.currentCount) {
          rt.state.currentCount = Math.min(rt.state.requiredCount, deltaItems);
          rt.state.progress = rt.state.currentCount / rt.state.requiredCount;
          rt.state.objectiveText = this.buildObjectiveText(rt.blueprint, rt.state.currentCount, rt.state.requiredCount);
          if (rt.state.currentCount >= rt.state.requiredCount) {
            this.completeRuntime(rt, true);
            continue;
          }
        }
      } else if (rt.blueprint.trigger.kind === 'enter_zone' && playerEntity && rt.blueprint.trigger.zoneCenter) {
        const [zx, , zz] = rt.blueprint.trigger.zoneCenter;
        const rad = rt.blueprint.trigger.zoneRadius ?? 12;
        if (rt.enteredZone || Math.hypot(playerEntity.transform.x - zx, playerEntity.transform.z - zz) <= rad) {
          rt.state.currentCount = 1;
          rt.state.progress = 1;
          this.completeRuntime(rt, true);
          continue;
        }
      }

      // Countdown for timed events
      if (rt.state.remainingSec !== undefined) {
        rt.state.remainingSec = Math.max(0, rt.state.remainingSec - clampedDt);
        if (rt.blueprint.eventType === 'timed_weather' && rt.blueprint.durationSec) {
          rt.state.progress = Math.max(rt.state.progress, 1 - rt.state.remainingSec / rt.blueprint.durationSec);
        }
        if (rt.state.remainingSec <= 0) {
          this.completeRuntime(rt, rt.blueprint.eventType === 'timed_weather');
          continue;
        }
      }

      if (emitTick) {
        this.bus.emit('eventUpdated', {
          eventId: rt.state.eventId,
          name: rt.state.name,
          progress: rt.state.progress,
          remainingSec: rt.state.remainingSec,
          objectiveText: rt.state.objectiveText,
        });
      }
    }
  }

  getActiveEvents(): ActiveEventState[] {
    const out: ActiveEventState[] = [];
    for (const rt of this.runtimes.values()) {
      if (rt.state.status === 'active' || rt.state.status === 'completed') {
        out.push({ ...rt.state });
      }
    }
    return out;
  }

  getAllEventStates(): ActiveEventState[] {
    return Array.from(this.runtimes.values()).map((rt) => ({ ...rt.state }));
  }

  private activateRuntime(rt: InternalEventRuntime): void {
    rt.state.status = 'active';
    rt.state.elapsedSec = 0;
    rt.state.remainingSec = rt.blueprint.durationSec;
    rt.baselineKills = this.countKillsFor(rt.blueprint.trigger.targetBlueprintId);
    rt.baselineItems = this.countItemsFor(rt.blueprint.trigger.targetBlueprintId);

    this.applyEventActions(rt.blueprint.actions, rt.rng);

    this.bus.emit('eventStarted', {
      eventId: rt.state.eventId,
      name: rt.state.name,
      kind: rt.state.eventType,
      durationSec: rt.state.remainingSec,
      description: rt.state.description,
    });
  }

  private completeRuntime(rt: InternalEventRuntime, success: boolean): void {
    rt.state.status = success ? 'completed' : 'failed';
    if (success) {
      rt.state.progress = 1;
      const hero =
        (this.ecs.possessedEntityId ? this.ecs.getEntity(this.ecs.possessedEntityId) : null) ??
        this.ecs.getPlayers()[0];
      const dropItem = rt.blueprint.rewards.dropItemId;
      if (dropItem && hero) {
        this.callbacks.onDropReward?.(
          dropItem,
          hero.transform.x + (rt.rng() - 0.5) * 3.5,
          hero.transform.y + 0.5,
          hero.transform.z + (rt.rng() - 0.5) * 3.5,
        );
      }
      const grantAb = rt.blueprint.rewards.grantAbilityId;
      if (grantAb && hero?.inventory && this.registry.getAbility(grantAb)) {
        if (!hero.inventory.abilityIds.includes(grantAb)) {
          hero.inventory.abilityIds.push(grantAb);
        }
      }
    }

    this.bus.emit('eventCompleted', {
      eventId: rt.state.eventId,
      name: rt.state.name,
      success,
      rewardText: success ? rt.blueprint.rewards.label : undefined,
    });
  }

  private applyEventActions(actions: ActionSpec[], rng: () => number): void {
    for (const action of actions) {
      if (action.type === 'set_atmosphere' && action.preset && Object.hasOwn(ATMOSPHERE_PRESETS, action.preset)) {
        const preset = action.preset as AtmospherePreset;
        this.callbacks.onAtmospherePreset?.(preset);
      } else if (action.type === 'buff_stat' && action.stat) {
        this.callbacks.onBuffStat?.(action.stat, action.amount ?? 5, action.durationSec);
      } else if (action.type === 'spawn_entity' && action.blueprintId) {
        const count = Math.max(1, Math.min(4, Math.round(action.count ?? 1)));
        const hero = this.ecs.possessedEntityId ? this.ecs.getEntity(this.ecs.possessedEntityId) : null;
        const bx = hero ? hero.transform.x : 0;
        const bz = hero ? hero.transform.z - 16 : -16;
        for (let i = 0; i < count; i++) {
          const ang = rng() * Math.PI * 2;
          const dist = 8 + rng() * 10;
          this.callbacks.onSpawnBlueprint?.(action.blueprintId, bx + Math.cos(ang) * dist, hero ? hero.transform.y : 4, bz + Math.sin(ang) * dist);
        }
      }
    }
  }

  private countKillsFor(targetBlueprintId?: string): number {
    if (!targetBlueprintId) return this.ecs.worldLore.totalKills;
    return this.ecs.worldLore.killsByBlueprint[targetBlueprintId] ?? 0;
  }

  private countItemsFor(targetBlueprintId?: string): number {
    const hero = this.ecs.possessedEntityId ? this.ecs.getEntity(this.ecs.possessedEntityId) : null;
    if (!hero?.inventory) return 0;
    let total = 0;
    for (const slot of hero.inventory.items) {
      if (!targetBlueprintId || slot.itemId === targetBlueprintId) {
        total += slot.qty;
      }
    }
    return total;
  }

  private buildObjectiveText(bp: EventBlueprint, current: number, required: number): string {
    switch (bp.trigger.kind) {
      case 'kill_count': {
        const label = bp.trigger.targetBlueprintId ? this.registry.get(bp.trigger.targetBlueprintId)?.name ?? 'inimigos' : 'inimigos';
        return `Derrote ${current}/${required} ${label}`;
      }
      case 'collect_items': {
        const label = bp.trigger.targetBlueprintId ? this.registry.get(bp.trigger.targetBlueprintId)?.name ?? 'itens' : 'itens';
        return `Colete ${current}/${required} ${label}`;
      }
      case 'enter_zone':
        return 'Alcance a zona marcada';
      case 'timer':
        return 'Sobreviva até o tempo encerrar';
      case 'immediate':
        return bp.description.slice(0, 64);
    }
  }
}
