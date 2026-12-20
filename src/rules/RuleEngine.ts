import type { BlueprintRegistry } from '../core/BlueprintRegistry';
import type { EcsWorld, EntityRecord } from '../core/ecs/EcsWorld';
import { ATMOSPHERE_PRESETS } from '../core/atmospherePresets';
import type {
  AbilityBlueprint,
  ActionSpec,
  AtmospherePreset,
  ElementType,
  Faction,
  ItemBlueprint,
  ScenarioBlueprint,
} from '../core/schemas';
import type { SignalBus } from '../core/SignalBus';
import type { PhysicsWorld, ProjectileHit } from '../physics/PhysicsWorld';
import { ActionRegistry } from './ActionRegistry';
import { evaluateExpression } from './ExpressionEvaluator';
import type { EventEngine } from './EventEngine';

export interface AggregatedModifiers {
  attackBonus: number;
  defenseBonus: number;
  speedBonus: number;
  maxHpBonus: number;
  elementOverride: ElementType | null;
  isHeavyImpact: boolean;
}

export interface ElementalReactionOutcome {
  reaction: 'vapor_explosivo' | 'eletrocucao' | 'estilhacar' | 'choque_termico';
  label: string;
  bonusDamage: number;
  aoeRadius: number;
}

export interface RuleEngineCallbacks {
  onAtmospherePreset?: (preset: AtmospherePreset) => void;
  onSpawnBlueprint?: (blueprintId: string, x: number, y: number, z: number) => string | null;
  onVfxBurst?: (kind: 'slash' | 'blast' | 'reaction' | 'heal' | 'pickup' | 'craft', element: ElementType, x: number, y: number, z: number, radius?: number) => void;
  onSound?: (kind: 'attack' | 'hit' | 'reaction' | 'heal' | 'craft' | 'pickup' | 'dash' | 'projectile' | 'kill') => void;
  onMeteorStrike?: (x: number, y: number, z: number, radius: number, element: ElementType, count: number) => void;
  onLaserBeam?: (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, length: number, width: number, element: ElementType) => void;
  onDashAfterimage?: (x: number, y: number, z: number, element: ElementType) => void;
}

export interface AbilityAimOptions {
  aimPoint?: { x: number; y: number; z: number };
  aimDir?: { x: number; y?: number; z: number };
}

export function isHostileFaction(a: Faction, b: Faction): boolean {
  if (a === b) return false;
  if ((a === 'allies' || a === 'neutral') && (b === 'allies' || b === 'neutral')) return false;
  if (a === 'wildlife' && b === 'neutral') return false;
  if (a === 'neutral' && b === 'wildlife') return false;
  return true;
}

/** Pure reaction lookup matching Fanya's 4 emergent elemental combos. */
export function resolveElementalReaction(
  incoming: ElementType,
  targetElement: ElementType | null,
  inConductiveWater: boolean,
  isHeavyImpact: boolean,
): ElementalReactionOutcome | null {
  const effectiveTarget: ElementType | null =
    targetElement ?? (inConductiveWater ? 'water' : null);

  if (
    (incoming === 'fire' && effectiveTarget === 'water') ||
    (incoming === 'water' && effectiveTarget === 'fire')
  ) {
    return {
      reaction: 'vapor_explosivo',
      label: 'Vapor Explosivo!',
      bonusDamage: 36,
      aoeRadius: 6.5,
    };
  }

  if (
    (incoming === 'lightning' && (effectiveTarget === 'water' || inConductiveWater)) ||
    (incoming === 'water' && effectiveTarget === 'lightning')
  ) {
    return {
      reaction: 'eletrocucao',
      label: 'Eletrocução!',
      bonusDamage: 34,
      aoeRadius: 7.5,
    };
  }

  if (
    incoming === 'physical' &&
    effectiveTarget === 'ice' &&
    isHeavyImpact
  ) {
    return {
      reaction: 'estilhacar',
      label: 'Estilhaçar!',
      bonusDamage: 45,
      aoeRadius: 3.5,
    };
  }

  if (
    (incoming === 'fire' && effectiveTarget === 'ice') ||
    (incoming === 'ice' && effectiveTarget === 'fire')
  ) {
    return {
      reaction: 'choque_termico',
      label: 'Choque Térmico!',
      bonusDamage: 30,
      aoeRadius: 5.0,
    };
  }

  return null;
}

export class RuleEngine {
  readonly actionRegistry = new ActionRegistry();
  private readonly ecs: EcsWorld;
  private readonly registry: BlueprintRegistry;
  private readonly bus: SignalBus;
  private readonly physics: PhysicsWorld;
  private eventEngine: EventEngine | null = null;
  private callbacks: RuleEngineCallbacks;
  private reactionDepth = 0;
  private timedBuffs = new Map<
    string,
    Array<{ stat: 'attack' | 'defense' | 'speed' | 'maxHp'; appliedDelta: number; remainingSec: number }>
  >();
  private invulnTimers = new Map<string, number>();
  private activeAimPoint: { x: number; y: number; z: number } | null = null;
  private activeMeteorFired = false;
  private activeBeamFired = false;

  constructor(
    ecs: EcsWorld,
    registry: BlueprintRegistry,
    bus: SignalBus,
    physics: PhysicsWorld,
    callbacks: RuleEngineCallbacks = {},
  ) {
    this.ecs = ecs;
    this.registry = registry;
    this.bus = bus;
    this.physics = physics;
    this.callbacks = callbacks;
    this.registerCoreActions();
  }

  setEventEngine(eventEngine: EventEngine): void {
    this.eventEngine = eventEngine;
  }

  setCallbacks(callbacks: RuleEngineCallbacks): void {
    this.callbacks = callbacks;
  }

  /** Aggregates attack/defense/speed/maxHp bonuses & overrides from equipped items and mounted vehicle. */
  getEquippedModifiers(entity: EntityRecord): AggregatedModifiers {
    const agg: AggregatedModifiers = {
      attackBonus: 0,
      defenseBonus: 0,
      speedBonus: 0,
      maxHpBonus: 0,
      elementOverride: null,
      isHeavyImpact: false,
    };

    const addItemMods = (item: ItemBlueprint | undefined) => {
      if (!item) return;
      agg.attackBonus += item.modifiers.attackBonus;
      agg.defenseBonus += item.modifiers.defenseBonus;
      agg.speedBonus += item.modifiers.speedBonus;
      agg.maxHpBonus += item.modifiers.maxHpBonus;
      if (item.modifiers.elementOverride) {
        agg.elementOverride = item.modifiers.elementOverride;
      }
      if (item.modifiers.isHeavyImpact) {
        agg.isHeavyImpact = true;
      }
    };

    if (entity.inventory) {
      for (const itemId of Object.values(entity.inventory.equipped)) {
        if (!itemId) continue;
        addItemMods(this.registry.getItem(itemId));
      }
    }
    if (entity.mount?.ridingId) {
      const mount = this.ecs.getEntity(entity.mount.ridingId);
      if (mount?.vehicleItem) {
        addItemMods(mount.vehicleItem);
      }
    }

    return agg;
  }

  /** Computes effective abilities available to an entity (own + equipped items + active mount/vehicle). */
  getEffectiveAbilityIds(entity: EntityRecord): string[] {
    const ids: string[] = [];
    const pushUnique = (id: string) => {
      if (!ids.includes(id) && this.registry.getAbility(id)) {
        ids.push(id);
      }
    };
    if (entity.mount?.ridingId) {
      const mount = this.ecs.getEntity(entity.mount.ridingId);
      if (mount?.vehicleItem) {
        for (const id of mount.vehicleItem.grantedAbilityIds) pushUnique(id);
      } else if (mount?.inventory) {
        for (const id of mount.inventory.abilityIds) pushUnique(id);
      }
    }
    if (entity.inventory) {
      for (const id of Object.values(entity.inventory.equipped)) {
        if (!id) continue;
        const item = this.registry.getItem(id);
        if (item) {
          for (const abId of item.grantedAbilityIds) pushUnique(abId);
        }
      }
      for (const id of entity.inventory.abilityIds) pushUnique(id);
    }
    return ids;
  }

  /** Ticks cooldowns, energy regeneration, elemental durations, hit flashes, and respawns. */
  tick(dt: number, scenario: ScenarioBlueprint): void {
    const clampedDt = Math.max(0, Math.min(0.1, dt));
    for (const e of this.ecs.getAllEntities()) {
      if (e.elemental.hitFlash > 0) {
        e.elemental.hitFlash = Math.max(0, e.elemental.hitFlash - clampedDt * 4.5);
      }
      if (e.elemental.remainingSec > 0) {
        e.elemental.remainingSec = Math.max(0, e.elemental.remainingSec - clampedDt);
        if (e.elemental.remainingSec === 0) {
          e.elemental.element = null;
        }
      }
      if (e.inventory) {
        for (const [k, cd] of Object.entries(e.inventory.cooldowns)) {
          if (cd > 0) {
            e.inventory.cooldowns[k] = Math.max(0, cd - clampedDt);
          }
        }
      }
      if (e.controller && e.controller.attackCooldown > 0) {
        e.controller.attackCooldown = Math.max(0, e.controller.attackCooldown - clampedDt);
      }
      const invuln = this.invulnTimers.get(e.id);
      if (invuln !== undefined) {
        const nextInv = invuln - clampedDt;
        if (nextInv <= 0) this.invulnTimers.delete(e.id);
        else this.invulnTimers.set(e.id, nextInv);
      }
      const buffs = this.timedBuffs.get(e.id);
      if (buffs && buffs.length > 0 && e.stats) {
        for (let i = buffs.length - 1; i >= 0; i--) {
          buffs[i].remainingSec -= clampedDt;
          if (buffs[i].remainingSec <= 0) {
            const b = buffs[i];
            switch (b.stat) {
              case 'attack':
                e.stats.attack = Math.max(1, e.stats.attack - b.appliedDelta);
                break;
              case 'defense':
                e.stats.defense = Math.max(0, e.stats.defense - b.appliedDelta);
                break;
              case 'speed':
                e.stats.speed = Math.max(1, e.stats.speed - b.appliedDelta);
                break;
              case 'maxHp':
                e.stats.maxHp = Math.max(10, e.stats.maxHp - b.appliedDelta);
                e.stats.hp = Math.min(e.stats.hp, e.stats.maxHp);
                break;
            }
            buffs.splice(i, 1);
          }
        }
        if (buffs.length === 0) this.timedBuffs.delete(e.id);
      }
      if (e.stats && e.stats.alive) {
        const regen = scenario.id === 'sc_orbital_sector' ? 14 : 10;
        e.stats.energy = Math.min(e.stats.maxEnergy, e.stats.energy + regen * clampedDt);
      }
      if (e.stats && !e.stats.alive && e.id === this.ecs.possessedEntityId) {
        e.stats.respawnTimer -= clampedDt;
        if (e.stats.respawnTimer <= 0) {
          e.stats.alive = true;
          e.stats.hp = e.stats.maxHp;
          e.stats.energy = e.stats.maxEnergy;
          e.animState = 'idle';
          this.bus.emit('toast', {
            id: `respawn_${Date.now()}`,
            level: 'info',
            title: `${e.name} restaurado!`,
            detail: 'Energia vital recomposta.',
          });
        }
      }
    }
  }

  clearBuffs(): void {
    this.timedBuffs.clear();
    this.invulnTimers.clear();
  }

  isInvulnerable(entityId: string): boolean {
    return (this.invulnTimers.get(entityId) ?? 0) > 0;
  }

  grantInvulnerability(entityId: string, durationSec: number): void {
    if (durationSec <= 0) return;
    const prev = this.invulnTimers.get(entityId) ?? 0;
    this.invulnTimers.set(entityId, Math.max(prev, durationSec));
  }

  applyBuffStat(
    target: EntityRecord,
    stat: NonNullable<ActionSpec['stat']>,
    rawAmount: number,
    durationSec?: number,
  ): boolean {
    if (!target.stats) return false;
    const delta = Math.max(0, Math.min(2000, rawAmount));
    let appliedDelta = 0;

    switch (stat) {
      case 'attack': {
        const next = Math.min(350, target.stats.attack + delta);
        appliedDelta = next - target.stats.attack;
        target.stats.attack = next;
        break;
      }
      case 'defense': {
        const next = Math.min(180, target.stats.defense + delta);
        appliedDelta = next - target.stats.defense;
        target.stats.defense = next;
        break;
      }
      case 'speed': {
        const next = Math.min(45, target.stats.speed + delta);
        appliedDelta = next - target.stats.speed;
        target.stats.speed = next;
        break;
      }
      case 'maxHp': {
        const next = Math.min(5000, target.stats.maxHp + delta);
        appliedDelta = next - target.stats.maxHp;
        target.stats.maxHp = next;
        target.stats.hp = Math.min(target.stats.maxHp, target.stats.hp + appliedDelta);
        break;
      }
      case 'energyRegen': {
        target.stats.energy = Math.min(target.stats.maxEnergy, target.stats.energy + delta);
        this.callbacks.onVfxBurst?.('heal', 'solar', target.transform.x, target.transform.y + 1.2, target.transform.z, 2.5);
        return true;
      }
    }

    if (durationSec !== undefined && durationSec > 0 && appliedDelta !== 0) {
      let list = this.timedBuffs.get(target.id);
      if (!list) {
        list = [];
        this.timedBuffs.set(target.id, list);
      }
      list.push({ stat, appliedDelta, remainingSec: durationSec });
    }

    this.callbacks.onVfxBurst?.('heal', 'solar', target.transform.x, target.transform.y + 1.2, target.transform.z, 2.5);
    return true;
  }

  /**
   * Executes an AbilityBlueprint contract:
   * Input -> Validation -> ExpressionEvaluator -> ActionRegistry -> Output + Signals
   */
  executeAbility(
    caster: EntityRecord,
    abilityId: string,
    scenario: ScenarioBlueprint,
    explicitTarget?: EntityRecord | null,
    aimDir?: { x: number; y: number; z: number },
    aimOptions?: AbilityAimOptions,
  ): boolean {
    if (!caster.stats || !caster.stats.alive) return false;
    const ability = this.registry.getAbility(abilityId);
    if (!ability) return false;

    const inv = caster.inventory;
    if (inv) {
      const cd = inv.cooldowns[ability.id] ?? 0;
      if (cd > 0) return false;
    }

    if (caster.stats.energy < ability.energyCost) {
      return false;
    }

    // Craft validation upfront so we don't burn cooldown/energy on missing materials
    if (ability.craftRecipe) {
      if (!this.canCraftRecipe(caster, ability)) {
        if (caster.id === this.ecs.possessedEntityId) {
          const missing = ability.craftRecipe.ingredients
            .map((ing) => this.registry.getItem(ing.itemId)?.name ?? ing.itemId)
            .join(' + ');
          this.bus.emit('toast', {
            id: `craft_miss_${Date.now()}`,
            level: 'warning',
            title: 'Materiais insuficientes',
            detail: `Necessário: ${missing}`,
          });
        }
        return false;
      }
    }

    // Spend energy & start cooldown
    caster.stats.energy = Math.max(0, caster.stats.energy - ability.energyCost);
    if (inv) {
      inv.cooldowns[ability.id] = ability.cooldown;
    }

    const mods = this.getEquippedModifiers(caster);
    const effectiveElement: ElementType =
      ability.element === 'physical' && mods.elementOverride ? mods.elementOverride : ability.element;

    const isHeavyImpact =
      mods.isHeavyImpact ||
      ability.id === 'ab_hero_dash' ||
      ability.id === 'ab_orc_smash' ||
      ability.aimShape === 'dash_arrow';

    // Select expressive V2 animation state
    const hasProj = ability.actions.some((a) => a.type === 'spawn_projectile');
    if (ability.aimShape === 'dash_arrow' || ability.isGapCloser) {
      caster.animState = 'dodge_dash';
      caster.animTimer = 0.36;
    } else if (ability.aimShape === 'circle_ground' || ability.aimShape === 'line_beam') {
      caster.animState = 'cast_spell';
      caster.animTimer = 0.48;
    } else if (hasProj) {
      caster.animState = 'ranged_shoot';
      caster.animTimer = 0.38;
    } else if (isHeavyImpact) {
      caster.animState = 'heavy_attack';
      caster.animTimer = 0.5;
    } else {
      caster.animState = 'primary_attack';
      caster.animTimer = 0.42;
    }

    // Direction vector (prefer aimOptions.aimDir, then aimDir param, then facing yaw)
    const rawDir = aimOptions?.aimDir ?? aimDir;
    let dirX = rawDir?.x ?? Math.sin(caster.transform.rotY);
    let dirY = rawDir?.y ?? 0;
    let dirZ = rawDir?.z ?? Math.cos(caster.transform.rotY);
    const dirLen = Math.hypot(dirX, dirY, dirZ) || 1;
    dirX /= dirLen;
    dirY /= dirLen;
    dirZ /= dirLen;

    // Resolve nearest hostile target within range if none explicitly provided
    let target: EntityRecord | null = explicitTarget ?? null;
    if (!target) {
      target = this.findNearestHostile(caster, ability.range);
    }

    if (target && !rawDir && ability.aimShape === 'instant') {
      const dx = target.transform.x - caster.transform.x;
      const dy = target.transform.y + target.height * 0.5 - (caster.transform.y + caster.height * 0.5);
      const dz = target.transform.z - caster.transform.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      dirX = dx / len;
      dirY = dy / len;
      dirZ = dz / len;
    }

    // Clamp aimPoint within ability.range for circle_ground targeting
    let resolvedAimPoint: { x: number; y: number; z: number } | null = null;
    if (ability.aimShape === 'circle_ground') {
      if (aimOptions?.aimPoint) {
        const dx = aimOptions.aimPoint.x - caster.transform.x;
        const dz = aimOptions.aimPoint.z - caster.transform.z;
        const d = Math.hypot(dx, dz);
        if (d > ability.range && d > 0.001) {
          resolvedAimPoint = {
            x: caster.transform.x + (dx / d) * ability.range,
            y: aimOptions.aimPoint.y,
            z: caster.transform.z + (dz / d) * ability.range,
          };
        } else {
          resolvedAimPoint = { ...aimOptions.aimPoint };
        }
      } else if (target) {
        resolvedAimPoint = { x: target.transform.x, y: target.transform.y, z: target.transform.z };
      } else {
        const dist = Math.min(ability.range * 0.75, 16);
        resolvedAimPoint = {
          x: caster.transform.x + dirX * dist,
          y: caster.transform.y,
          z: caster.transform.z + dirZ * dist,
        };
      }
    }

    const formulaVars: Record<string, number> = {
      attack: caster.stats.attack,
      defense: caster.stats.defense,
      speed: caster.stats.speed,
      hp: caster.stats.hp,
      maxHp: caster.stats.maxHp,
      energy: caster.stats.energy,
      weaponBonus: mods.attackBonus,
      defenseBonus: mods.defenseBonus,
      targetDefense: target?.stats?.defense ?? 0,
      targetHp: target?.stats?.hp ?? 100,
    };

    const computedAmount = Math.max(
      0,
      Math.min(2000, evaluateExpression(ability.formula, formulaVars, caster.stats.attack)),
    );

    const ctx = {
      caster,
      target,
      ability: { ...ability, element: effectiveElement },
      computedAmount,
      dirX,
      dirY,
      dirZ,
      isHeavyImpact,
    };

    const prevAimPoint = this.activeAimPoint;
    this.activeAimPoint = resolvedAimPoint;
    this.activeMeteorFired = false;
    this.activeBeamFired = false;

    let executedAny = false;
    try {
      for (const action of ability.actions) {
        const ok = this.actionRegistry.execute(
          {
            ...action,
            element: action.element ?? effectiveElement,
          },
          ctx,
        );
        if (ok) executedAny = true;
      }

      // If dash_arrow / isGapCloser had no explicit dash_impulse action, apply gap closer cleanly
      if (
        (ability.aimShape === 'dash_arrow' || ability.isGapCloser) &&
        !ability.actions.some((a) => a.type === 'dash_impulse')
      ) {
        const actor = caster.mount?.ridingId ? this.ecs.getEntity(caster.mount.ridingId) ?? caster : caster;
        const dashSpeed = Math.max(24, Math.min(48, ability.range * 3.1));
        this.callbacks.onDashAfterimage?.(actor.transform.x, actor.transform.y + 0.6, actor.transform.z, effectiveElement);
        actor.velocity.vx = dirX * dashSpeed;
        actor.velocity.vz = dirZ * dashSpeed;
        this.grantInvulnerability(caster.id, 0.35);
        this.callbacks.onSound?.('dash');
        executedAny = true;
      }
    } finally {
      this.activeAimPoint = prevAimPoint;
    }

    if (executedAny) {
      this.bus.emit('abilityExecuted', {
        casterId: caster.id,
        abilityId: ability.id,
        abilityName: ability.name,
        element: effectiveElement,
        targetId: target?.id,
      });
    }

    void scenario;
    return executedAny;
  }

  /** Applies projectile impacts resolved by PhysicsWorld CCD sub-stepping. */
  handleProjectileHit(hit: ProjectileHit, scenario: ScenarioBlueprint): void {
    const proj = hit.projectile;
    const source = this.ecs.getEntity(proj.ownerId);

    if (hit.targetId) {
      const target = this.ecs.getEntity(hit.targetId);
      if (target) {
        this.applyDamageAndElement(
          source ?? null,
          target,
          proj.damage,
          proj.element,
          scenario,
          proj.isHeavyImpact,
          proj.ownerId,
        );
      }
    } else if (hit.surface === 'water' && scenario.waterConductive && proj.element === 'lightning') {
      // Lightning hitting conductive ocean shocks all nearby actors in water!
      this.triggerReactionBlast(
        source ?? null,
        hit.x,
        hit.y,
        hit.z,
        {
          reaction: 'eletrocucao',
          label: 'Eletrocução!',
          bonusDamage: 34,
          aoeRadius: 8.5,
        },
        scenario,
        proj.ownerId,
      );
    } else if (hit.surface === 'water' && proj.element === 'fire') {
      this.triggerReactionBlast(
        source ?? null,
        hit.x,
        hit.y,
        hit.z,
        {
          reaction: 'vapor_explosivo',
          label: 'Vapor Explosivo!',
          bonusDamage: 28,
          aoeRadius: 6.0,
        },
        scenario,
        proj.ownerId,
      );
    }

    this.callbacks.onVfxBurst?.('blast', proj.element, hit.x, hit.y, hit.z, Math.max(2.0, proj.radius * 1.8));
    this.callbacks.onSound?.('hit');
  }

  /** Inflicts damage, evaluates emergent elemental reactions, handles death & loot drops. */
  applyDamageAndElement(
    source: EntityRecord | null,
    target: EntityRecord,
    rawAmount: number,
    element: ElementType,
    scenario: ScenarioBlueprint,
    isHeavyImpact = false,
    sourceIdOverride?: string,
  ): number {
    if (!target.stats || !target.stats.alive) return 0;
    if (this.isInvulnerable(target.id)) return 0;

    const targetMods = this.getEquippedModifiers(target);
    const totalDefense = target.stats.defense + targetMods.defenseBonus;
    const isCrit = Math.abs(Math.sin((target.transform.x + rawAmount) * 12.9898)) > 0.88;
    const scaled = isCrit ? rawAmount * 1.45 : rawAmount;
    const finalDamage = Math.max(4, Math.round(scaled - totalDefense * 0.25));

    target.stats.hp = Math.max(0, target.stats.hp - finalDamage);
    target.elemental.hitFlash = 1.0;

    const sourceId = source?.id ?? sourceIdOverride ?? 'world';

    this.bus.emit('damageDealt', {
      sourceId,
      targetId: target.id,
      amount: finalDamage,
      element,
      isCrit,
      remainingHp: target.stats.hp,
    });

    this.callbacks.onSound?.('hit');

    // Check emergent elemental reactions (prevent infinite recursion)
    if (this.ecs.worldLore.physics.elementalReactionsEnabled && this.reactionDepth < 2) {
      const inConductiveWater = scenario.waterConductive && target.velocity.inWater;
      const reaction = resolveElementalReaction(
        element,
        target.elemental.element,
        inConductiveWater,
        isHeavyImpact,
      );
      if (reaction) {
        // Clear consumed element status
        target.elemental.element = null;
        target.elemental.remainingSec = 0;
        this.triggerReactionBlast(
          source,
          target.transform.x,
          target.transform.y + target.height * 0.5,
          target.transform.z,
          reaction,
          scenario,
          sourceId,
        );
      } else if (element !== 'physical') {
        target.elemental.element = element;
        target.elemental.remainingSec = 6.0;
      }
    }

    if (target.stats.hp <= 0) {
      this.handleEntityDeath(target);
    } else if (target.animState !== 'primary_attack') {
      target.animState = 'hit_react';
      target.animTimer = 0.28;
    }

    return finalDamage;
  }

  private triggerReactionBlast(
    source: EntityRecord | null,
    x: number,
    y: number,
    z: number,
    reaction: { reaction: 'vapor_explosivo' | 'eletrocucao' | 'estilhacar' | 'choque_termico'; label: string; bonusDamage: number; aoeRadius: number },
    scenario: ScenarioBlueprint,
    sourceId: string,
  ): void {
    this.reactionDepth++;
    try {
      this.bus.emit('elementalReaction', {
        reaction: reaction.reaction,
        label: reaction.label,
        x,
        y,
        z,
        bonusDamage: reaction.bonusDamage,
      });

      const burstElement: ElementType =
        reaction.reaction === 'eletrocucao'
          ? 'lightning'
          : reaction.reaction === 'estilhacar'
            ? 'ice'
            : reaction.reaction === 'vapor_explosivo'
              ? 'water'
              : 'fire';

      this.callbacks.onVfxBurst?.('reaction', burstElement, x, y, z, reaction.aoeRadius);
      this.callbacks.onSound?.('reaction');

      const candidates = this.physics.queryNearby(x, z, reaction.aoeRadius + 1.5);
      for (const cid of candidates) {
        const victim = this.ecs.getEntity(cid);
        if (!victim || !victim.stats || !victim.stats.alive) continue;
        if (source && victim.id === source.id) continue;
        if (source && !this.ecs.worldLore.physics.friendlyFire && !isHostileFaction(source.faction, victim.faction)) {
          continue;
        }
        const dist = Math.hypot(victim.transform.x - x, victim.transform.z - z);
        if (dist > reaction.aoeRadius + victim.radius) continue;

        victim.stats.hp = Math.max(0, victim.stats.hp - reaction.bonusDamage);
        victim.elemental.hitFlash = 1.0;
        this.bus.emit('damageDealt', {
          sourceId,
          targetId: victim.id,
          amount: reaction.bonusDamage,
          element: burstElement,
          isCrit: true,
          remainingHp: victim.stats.hp,
        });
        if (victim.stats.hp <= 0) {
          this.handleEntityDeath(victim);
        }
      }
      void scenario;
    } finally {
      this.reactionDepth--;
    }
  }

  private handleEntityDeath(entity: EntityRecord): void {
    if (!entity.stats) return;
    entity.stats.alive = false;
    entity.stats.hp = 0;
    entity.stats.respawnTimer = 4.5;
    entity.animState = 'death';
    entity.animTimer = 2.0;

    // Clear expired/active timed buffs and i-frames on death
    this.timedBuffs.delete(entity.id);
    this.invulnTimers.delete(entity.id);

    // Dismount any rider cleanly if a mount dies
    if (entity.mount?.riderId) {
      const rider = this.ecs.getEntity(entity.mount.riderId);
      if (rider?.mount) rider.mount.ridingId = null;
      entity.mount.riderId = null;
    }

    // Release any mount/vehicle if the rider dies
    if (entity.mount?.ridingId) {
      const mount = this.ecs.getEntity(entity.mount.ridingId);
      if (mount?.mount) {
        mount.mount.riderId = null;
        if (mount.controller) {
          mount.controller.mode = mount.kind === 'player' ? 'ai' : 'parked';
        }
      }
      entity.mount.ridingId = null;
    }

    this.ecs.worldLore.totalKills += 1;
    this.ecs.worldLore.killsByBlueprint[entity.blueprintId] =
      (this.ecs.worldLore.killsByBlueprint[entity.blueprintId] ?? 0) + 1;
    this.ecs.worldLore.history.push(`${entity.name} derrotado.`);
    if (this.ecs.worldLore.history.length > 24) this.ecs.worldLore.history.shift();

    this.callbacks.onSound?.('kill');
    this.eventEngine?.notifyKill(entity.blueprintId);

    // Spawn loot drops
    for (let i = 0; i < entity.dropItemIds.length; i++) {
      const itemId = entity.dropItemIds[i];
      const angle = (i / Math.max(1, entity.dropItemIds.length)) * Math.PI * 2;
      this.spawnLootDrop(
        itemId,
        entity.transform.x + Math.cos(angle) * 1.6,
        entity.transform.y + 0.6,
        entity.transform.z + Math.sin(angle) * 1.6,
      );
    }
  }

  canCraftRecipe(crafter: EntityRecord, ability: AbilityBlueprint): boolean {
    if (!ability.craftRecipe || !crafter.inventory) return false;
    for (const ing of ability.craftRecipe.ingredients) {
      const slot = crafter.inventory.items.find((it) => it.itemId === ing.itemId);
      if (!slot || slot.qty < ing.qty) return false;
    }
    return true;
  }

  /** Consumes craftRecipe ingredients, grants crafted item, auto-equips if socket matches, emits itemCrafted. */
  craftFromAbility(crafter: EntityRecord, ability: AbilityBlueprint): boolean {
    if (!ability.craftRecipe || !crafter.inventory) return false;
    if (!this.canCraftRecipe(crafter, ability)) return false;

    const consumed: string[] = [];
    for (const ing of ability.craftRecipe.ingredients) {
      const idx = crafter.inventory.items.findIndex((it) => it.itemId === ing.itemId);
      if (idx < 0) return false;
      crafter.inventory.items[idx].qty -= ing.qty;
      consumed.push(this.registry.getItem(ing.itemId)?.name ?? ing.itemId);
      if (crafter.inventory.items[idx].qty <= 0) {
        crafter.inventory.items.splice(idx, 1);
      }
    }

    const outBp = this.registry.getItem(ability.craftRecipe.outputItemId);
    const outQty = Math.max(1, Math.round(ability.craftRecipe.outputQty));
    this.grantItemToEntity(crafter, ability.craftRecipe.outputItemId, outQty, true);

    this.ecs.worldLore.craftedCount += 1;
    this.bus.emit('itemCrafted', {
      crafterId: crafter.id,
      itemId: ability.craftRecipe.outputItemId,
      itemName: outBp?.name ?? ability.craftRecipe.outputItemId,
      consumed,
    });
    this.callbacks.onVfxBurst?.('craft', outBp?.element ?? 'arcane', crafter.transform.x, crafter.transform.y + 1.2, crafter.transform.z, 3.2);
    this.callbacks.onSound?.('craft');
    this.eventEngine?.notifyItemCollected(ability.craftRecipe.outputItemId);
    return true;
  }

  grantItemToEntity(entity: EntityRecord, itemId: string, qty = 1, autoEquip = true): boolean {
    if (!entity.inventory) return false;
    const itemBp = this.registry.getItem(itemId);
    if (!itemBp) return false;

    if (itemBp.itemType === 'consumable' && itemBp.healAmount > 0 && entity.stats && entity.stats.hp < entity.stats.maxHp) {
      entity.stats.hp = Math.min(entity.stats.maxHp, entity.stats.hp + itemBp.healAmount);
      this.callbacks.onVfxBurst?.('heal', 'solar', entity.transform.x, entity.transform.y + 1.1, entity.transform.z, 2.5);
      this.callbacks.onSound?.('heal');
      return true;
    }

    const existing = entity.inventory.items.find((s) => s.itemId === itemId);
    if (existing) {
      existing.qty += qty;
    } else {
      entity.inventory.items.push({ itemId, qty });
    }

    if (autoEquip && itemBp.socket && itemBp.itemType !== 'vehicle' && itemBp.itemType !== 'resource') {
      const prevItemId = entity.inventory.equipped[itemBp.socket];
      if (prevItemId !== itemId) {
        const prevItemBp = prevItemId ? this.registry.getItem(prevItemId) : undefined;
        entity.inventory.equipped[itemBp.socket] = itemId;
        entity.dirtyVisual = true;
        entity.dirtyMaterial = true;
        if (entity.stats) {
          const prevHpBonus = prevItemBp?.modifiers.maxHpBonus ?? 0;
          const nextHpBonus = itemBp.modifiers.maxHpBonus;
          const deltaHp = nextHpBonus - prevHpBonus;
          if (deltaHp !== 0) {
            entity.stats.maxHp = Math.max(10, Math.min(5000, entity.stats.maxHp + deltaHp));
            entity.stats.hp =
              deltaHp > 0
                ? Math.min(entity.stats.maxHp, entity.stats.hp + deltaHp)
                : Math.min(entity.stats.hp, entity.stats.maxHp);
          }
        }
      }
    }

    return true;
  }

  spawnLootDrop(itemId: string, x: number, y: number, z: number, qty = 1): EntityRecord | null {
    const itemBp = this.registry.getItem(itemId);
    if (!itemBp) return null;
    const id = this.ecs.nextId('loot');
    const entity: EntityRecord = {
      id,
      name: itemBp.name,
      blueprintId: itemId,
      kind: 'loot',
      faction: 'neutral',
      archetype: 'loot',
      canFly: false,
      transform: { x, y, z, rotX: 0, rotY: 0, rotZ: 0, scale: itemBp.scale },
      velocity: { vx: 0, vy: 0, vz: 0, onGround: false, inWater: false },
      radius: 0.9,
      height: 1.0,
      animState: 'idle',
      animTimer: 0,
      elemental: { element: null, remainingSec: 0, hitFlash: 0 },
      loot: {
        itemId,
        itemName: itemBp.name,
        qty,
        ttlSec: 120,
        element: itemBp.element,
      },
      dropItemIds: [],
      parentEntityId: null,
      autoDestroyWithParent: false,
      dirtyVisual: true,
      dirtyMaterial: true,
    };
    this.ecs.addEntity(entity);
    this.bus.emit('itemDropped', {
      entityId: id,
      itemId,
      itemName: itemBp.name,
      x,
      y,
      z,
    });
    this.bus.emit('entitySpawned', {
      entityId: id,
      blueprintId: itemId,
      name: itemBp.name,
      kind: 'loot',
    });
    return entity;
  }

  /** Automatically collects nearby loot/resources within pickup radius for the possessed player. */
  pickupNearbyLoot(player: EntityRecord, pickupRadius = 3.2): string[] {
    if (!player.inventory || !player.stats?.alive) return [];
    const collected: string[] = [];
    for (const loot of this.ecs.getLoot()) {
      if (!loot.loot) continue;
      if (loot.loot.ttlSec <= 0) {
        this.ecs.removeEntity(loot.id);
        this.bus.emit('entityDestroyed', { entityId: loot.id, reason: 'expired' });
        continue;
      }
      const dist = Math.hypot(
        loot.transform.x - player.transform.x,
        loot.transform.z - player.transform.z,
      );
      if (dist <= pickupRadius + player.radius) {
        this.grantItemToEntity(player, loot.loot.itemId, loot.loot.qty, true);
        collected.push(loot.loot.itemName);
        this.bus.emit('itemPickedUp', {
          playerId: player.id,
          itemId: loot.loot.itemId,
          itemName: loot.loot.itemName,
        });
        this.callbacks.onVfxBurst?.('pickup', loot.loot.element, loot.transform.x, loot.transform.y, loot.transform.z, 2.0);
        this.callbacks.onSound?.('pickup');
        this.eventEngine?.notifyItemCollected(loot.loot.itemId);
        this.ecs.removeEntity(loot.id);
        this.bus.emit('entityDestroyed', { entityId: loot.id, reason: 'picked_up' });
      }
    }
    return collected;
  }

  findNearestHostile(caster: EntityRecord, maxRange: number): EntityRecord | null {
    const candidates = this.physics.queryNearby(caster.transform.x, caster.transform.z, maxRange + 2.5);
    let best: EntityRecord | null = null;
    let bestDist = maxRange + 0.01;
    for (const id of candidates) {
      if (id === caster.id) continue;
      const e = this.ecs.getEntity(id);
      if (!e || !e.stats || !e.stats.alive) continue;
      if (!isHostileFaction(caster.faction, e.faction)) continue;
      const d = Math.hypot(
        e.transform.x - caster.transform.x,
        e.transform.y - caster.transform.y,
        e.transform.z - caster.transform.z,
      );
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  private getCurrentScenarioStub(): ScenarioBlueprint {
    const bp = this.registry.getScenario(this.ecs.worldLore.scenarioId);
    if (bp) return bp;
    return {
      id: this.ecs.worldLore.scenarioId || 'sc_vale_coast',
      name: 'Default',
      biome: 'valley_coast',
      size: 260,
      gravityMultiplier: 1,
      waterEnabled: true,
      waterConductive: true,
      atmospherePreset: 'golden_sunset',
      terrainSeed: 1337,
      landmarks: [],
    };
  }

  /** Registers the exact 13 closed ActionType primitives from schemas.ts. */
  private registerCoreActions(): void {
    this.actionRegistry.register('deal_damage', (action, ctx) => {
      const scenario = this.getCurrentScenarioStub();
      const amount = Math.max(action.amount ?? 0, ctx.computedAmount);
      const element = action.element ?? ctx.ability?.element ?? 'physical';
      const aimShape = ctx.ability?.aimShape ?? 'instant';
      const range = action.radius ?? ctx.ability?.range ?? 4.8;
      let hitAny = false;

      if (aimShape === 'line_beam') {
        const beamLen = ctx.ability?.range ?? Math.max(range, 16);
        const beamWidth = ctx.ability?.beamWidth ?? 2.2;
        const halfW = beamWidth * 0.6;
        const hLen = Math.hypot(ctx.dirX, ctx.dirZ) || 1;
        const ndx = ctx.dirX / hLen;
        const ndz = ctx.dirZ / hLen;
        const ox = ctx.caster.transform.x;
        const oy = ctx.caster.transform.y + ctx.caster.height * 0.55;
        const oz = ctx.caster.transform.z;

        if (!this.activeBeamFired) {
          this.activeBeamFired = true;
          this.callbacks.onLaserBeam?.(ox, oy, oz, ndx, 0, ndz, beamLen, beamWidth, element);
        }

        const midX = ox + ndx * (beamLen * 0.5);
        const midZ = oz + ndz * (beamLen * 0.5);
        const ids = this.physics.queryNearby(midX, midZ, beamLen * 0.55 + beamWidth + 2);
        for (const id of ids) {
          if (id === ctx.caster.id) continue;
          const e = this.ecs.getEntity(id);
          if (!e || !e.stats?.alive) continue;
          if (!this.ecs.worldLore.physics.friendlyFire && !isHostileFaction(ctx.caster.faction, e.faction)) continue;
          const rx = e.transform.x - ox;
          const rz = e.transform.z - oz;
          const proj = rx * ndx + rz * ndz;
          if (proj < -e.radius || proj > beamLen + e.radius) continue;
          const perp = Math.abs(rx * -ndz + rz * ndx);
          if (perp <= halfW + e.radius) {
            this.applyDamageAndElement(ctx.caster, e, amount, element, scenario, ctx.isHeavyImpact);
            hitAny = true;
          }
        }
        this.callbacks.onSound?.('attack');
        return hitAny || true;
      }

      if (aimShape === 'cone') {
        const halfRad = ((ctx.ability?.coneAngleDeg ?? 70) * 0.5 * Math.PI) / 180;
        const minDot = Math.cos(halfRad);
        const hLen = Math.hypot(ctx.dirX, ctx.dirZ) || 1;
        const ndx = ctx.dirX / hLen;
        const ndz = ctx.dirZ / hLen;
        const ids = this.physics.queryNearby(ctx.caster.transform.x, ctx.caster.transform.z, range + 2.5);
        for (const id of ids) {
          if (id === ctx.caster.id) continue;
          const e = this.ecs.getEntity(id);
          if (!e || !e.stats?.alive) continue;
          if (!this.ecs.worldLore.physics.friendlyFire && !isHostileFaction(ctx.caster.faction, e.faction)) continue;
          const rx = e.transform.x - ctx.caster.transform.x;
          const rz = e.transform.z - ctx.caster.transform.z;
          const d = Math.hypot(rx, rz);
          if (d > range + e.radius) continue;
          const dot = d > 0.05 ? (rx * ndx + rz * ndz) / d : 1;
          if (dot >= minDot || d < e.radius + 1.2) {
            this.applyDamageAndElement(ctx.caster, e, amount, element, scenario, ctx.isHeavyImpact);
            hitAny = true;
          }
        }
        this.callbacks.onVfxBurst?.(
          'slash',
          element,
          ctx.caster.transform.x + ndx * Math.min(3.0, range * 0.5),
          ctx.caster.transform.y + ctx.caster.height * 0.55,
          ctx.caster.transform.z + ndz * Math.min(3.0, range * 0.5),
          range * 0.65,
        );
        this.callbacks.onSound?.('attack');
        return hitAny || true;
      }

      if (aimShape === 'circle_ground' || aimShape === 'circle_self') {
        const cx = aimShape === 'circle_ground' && this.activeAimPoint ? this.activeAimPoint.x : ctx.caster.transform.x;
        const cy = aimShape === 'circle_ground' && this.activeAimPoint ? this.activeAimPoint.y : ctx.caster.transform.y + 0.5;
        const cz = aimShape === 'circle_ground' && this.activeAimPoint ? this.activeAimPoint.z : ctx.caster.transform.z;
        const radius = ctx.ability?.aoeRadius ?? action.radius ?? 6.0;
        const meteorCount = aimShape === 'circle_ground' ? Math.max(0, Math.min(8, Math.round(ctx.ability?.meteorCount ?? 0))) : 0;

        if (meteorCount > 0 && !this.activeMeteorFired) {
          this.activeMeteorFired = true;
          this.callbacks.onMeteorStrike?.(cx, cy, cz, radius, element, meteorCount);
        } else {
          this.callbacks.onVfxBurst?.('blast', element, cx, cy, cz, radius);
        }

        const hits = meteorCount > 1 ? Math.min(4, meteorCount) : 1;
        const perHit = meteorCount > 1 ? Math.round(amount * (1 + (meteorCount - 1) * 0.25) / hits) : amount;
        const ids = this.physics.queryNearby(cx, cz, radius + 2.5);
        for (const id of ids) {
          if (id === ctx.caster.id) continue;
          const e = this.ecs.getEntity(id);
          if (!e || !e.stats?.alive) continue;
          if (!this.ecs.worldLore.physics.friendlyFire && !isHostileFaction(ctx.caster.faction, e.faction)) continue;
          const d = Math.hypot(e.transform.x - cx, e.transform.z - cz);
          if (d <= radius + e.radius) {
            for (let k = 0; k < hits; k++) {
              if (!e.stats.alive) break;
              this.applyDamageAndElement(ctx.caster, e, perHit, element, scenario, ctx.isHeavyImpact || meteorCount > 0);
            }
            hitAny = true;
          }
        }
        this.callbacks.onSound?.('attack');
        return hitAny || true;
      }

      if (ctx.target && Math.hypot(ctx.target.transform.x - ctx.caster.transform.x, ctx.target.transform.z - ctx.caster.transform.z) <= range + ctx.target.radius + 1.5) {
        this.applyDamageAndElement(ctx.caster, ctx.target, amount, element, scenario, ctx.isHeavyImpact);
        hitAny = true;
      } else {
        // Melee sweep in front arc
        const ids = this.physics.queryNearby(ctx.caster.transform.x + ctx.dirX * 1.8, ctx.caster.transform.z + ctx.dirZ * 1.8, range + 1.5);
        for (const id of ids) {
          const e = this.ecs.getEntity(id);
          if (!e || e.id === ctx.caster.id || !e.stats?.alive) continue;
          if (!this.ecs.worldLore.physics.friendlyFire && !isHostileFaction(ctx.caster.faction, e.faction)) continue;
          const d = Math.hypot(e.transform.x - ctx.caster.transform.x, e.transform.z - ctx.caster.transform.z);
          if (d <= range + e.radius) {
            this.applyDamageAndElement(ctx.caster, e, amount, element, scenario, ctx.isHeavyImpact);
            hitAny = true;
          }
        }
      }

      this.callbacks.onVfxBurst?.(
        'slash',
        element,
        ctx.caster.transform.x + ctx.dirX * 2.1,
        ctx.caster.transform.y + ctx.caster.height * 0.55,
        ctx.caster.transform.z + ctx.dirZ * 2.1,
        range * 0.65,
      );
      this.callbacks.onSound?.('attack');
      return hitAny || true;
    });

    this.actionRegistry.register('apply_element', (action, ctx) => {
      const element = action.element ?? ctx.ability?.element ?? 'physical';
      if (element === 'physical') return true;
      // Do not overwrite a target's primed element before a spawned projectile lands and triggers reactions
      if (ctx.ability?.actions.some((a) => a.type === 'spawn_projectile')) {
        return true;
      }
      if (ctx.target && ctx.target.stats?.alive) {
        ctx.target.elemental.element = element;
        ctx.target.elemental.remainingSec = action.durationSec ?? 5.0;
        return true;
      }
      return false;
    });

    this.actionRegistry.register('heal', (action, ctx) => {
      const amount = Math.max(action.amount ?? 0, ctx.computedAmount > 0 ? ctx.computedAmount : 40);
      const patient = ctx.caster.mount?.ridingId ? this.ecs.getEntity(ctx.caster.mount.ridingId) ?? ctx.caster : ctx.caster;
      if (patient.stats) {
        patient.stats.hp = Math.min(patient.stats.maxHp, patient.stats.hp + amount);
      }
      if (ctx.caster.stats) {
        ctx.caster.stats.hp = Math.min(ctx.caster.stats.maxHp, ctx.caster.stats.hp + amount);
      }
      this.callbacks.onVfxBurst?.('heal', 'solar', ctx.caster.transform.x, ctx.caster.transform.y + 1.1, ctx.caster.transform.z, 2.8);
      this.callbacks.onSound?.('heal');
      return true;
    });

    this.actionRegistry.register('spawn_projectile', (action, ctx) => {
      const equippedRight = ctx.caster.inventory?.equipped.hand_right_socket;
      const rightItem = equippedRight ? this.registry.getItem(equippedRight) : undefined;
      const isRangedWeapon = rightItem?.weaponCategory === 'bow' || rightItem?.weaponCategory === 'gun';
      const baseSpeed = action.speed ?? (isRangedWeapon ? 56 : 38);
      const speed = isRangedWeapon ? Math.max(baseSpeed, baseSpeed * 1.35) : baseSpeed;
      const radius = action.radius ?? (isRangedWeapon ? 0.85 : 1.2);
      const element = action.element ?? ctx.ability?.element ?? 'lightning';
      const damage = Math.max(action.amount ?? 0, ctx.computedAmount);
      const originX = ctx.caster.transform.x + ctx.dirX * (ctx.caster.radius + 1.1);
      const originY = ctx.caster.transform.y + ctx.caster.height * 0.6 + ctx.dirY * 0.5;
      const originZ = ctx.caster.transform.z + ctx.dirZ * (ctx.caster.radius + 1.1);

      this.physics.spawnProjectile({
        ownerId: ctx.caster.id,
        faction: ctx.caster.faction,
        element,
        x: originX,
        y: originY,
        z: originZ,
        vx: ctx.dirX * speed,
        vy: ctx.dirY * speed,
        vz: ctx.dirZ * speed,
        radius,
        damage,
        ttl: 3.2,
        maxTtl: 3.2,
        gravityScale: !isRangedWeapon && (element === 'fire' || action.speed === 44) ? 0.25 : 0,
        isHeavyImpact: ctx.isHeavyImpact,
      });
      this.callbacks.onSound?.('projectile');
      return true;
    });

    this.actionRegistry.register('aoe_blast', (action, ctx) => {
      const scenario = this.getCurrentScenarioStub();
      const aimShape = ctx.ability?.aimShape ?? 'circle_self';
      const useGround = aimShape === 'circle_ground' && this.activeAimPoint !== null;
      const radius = action.radius ?? ctx.ability?.aoeRadius ?? 6.5;
      const element = action.element ?? ctx.ability?.element ?? 'physical';
      const amount = Math.max(action.amount ?? 0, ctx.computedAmount);
      const cx = useGround ? this.activeAimPoint!.x : ctx.caster.transform.x;
      const cy = useGround ? this.activeAimPoint!.y + 0.35 : ctx.caster.transform.y + ctx.caster.height * 0.45;
      const cz = useGround ? this.activeAimPoint!.z : ctx.caster.transform.z;
      const meteorCount = useGround ? Math.max(0, Math.min(8, Math.round(ctx.ability?.meteorCount ?? 0))) : 0;

      if (meteorCount > 0 && !this.activeMeteorFired) {
        this.activeMeteorFired = true;
        this.callbacks.onMeteorStrike?.(cx, cy, cz, radius, element, meteorCount);
      } else {
        this.callbacks.onVfxBurst?.('blast', element, cx, cy, cz, radius);
      }
      this.callbacks.onSound?.('attack');

      // Handle line_beam if ability used aoe_blast instead of deal_damage
      if (aimShape === 'line_beam') {
        const beamLen = ctx.ability?.range ?? 18;
        const beamWidth = ctx.ability?.beamWidth ?? 2.2;
        const halfW = beamWidth * 0.6;
        const hLen = Math.hypot(ctx.dirX, ctx.dirZ) || 1;
        const ndx = ctx.dirX / hLen;
        const ndz = ctx.dirZ / hLen;
        if (!this.activeBeamFired) {
          this.activeBeamFired = true;
          this.callbacks.onLaserBeam?.(ctx.caster.transform.x, ctx.caster.transform.y + ctx.caster.height * 0.55, ctx.caster.transform.z, ndx, 0, ndz, beamLen, beamWidth, element);
        }
        const candidates = this.physics.queryNearby(ctx.caster.transform.x + ndx * beamLen * 0.5, ctx.caster.transform.z + ndz * beamLen * 0.5, beamLen * 0.55 + beamWidth + 2);
        for (const id of candidates) {
          if (id === ctx.caster.id) continue;
          const target = this.ecs.getEntity(id);
          if (!target || !target.stats?.alive) continue;
          if (!this.ecs.worldLore.physics.friendlyFire && !isHostileFaction(ctx.caster.faction, target.faction)) continue;
          const rx = target.transform.x - ctx.caster.transform.x;
          const rz = target.transform.z - ctx.caster.transform.z;
          const proj = rx * ndx + rz * ndz;
          if (proj < -target.radius || proj > beamLen + target.radius) continue;
          const perp = Math.abs(rx * -ndz + rz * ndx);
          if (perp <= halfW + target.radius) {
            this.applyDamageAndElement(ctx.caster, target, amount, element, scenario, ctx.isHeavyImpact || element === 'physical');
          }
        }
        return true;
      }

      const candidates = this.physics.queryNearby(cx, cz, radius + 2.0);
      const minDot = aimShape === 'cone' ? Math.cos(((ctx.ability?.coneAngleDeg ?? 70) * 0.5 * Math.PI) / 180) : -2;
      const hLen = Math.hypot(ctx.dirX, ctx.dirZ) || 1;
      const ndx = ctx.dirX / hLen;
      const ndz = ctx.dirZ / hLen;

      for (const id of candidates) {
        if (id === ctx.caster.id) continue;
        const target = this.ecs.getEntity(id);
        if (!target || !target.stats?.alive) continue;
        if (!this.ecs.worldLore.physics.friendlyFire && !isHostileFaction(ctx.caster.faction, target.faction)) continue;
        const rx = target.transform.x - cx;
        const rz = target.transform.z - cz;
        const dist = Math.hypot(rx, rz);
        if (dist <= radius + target.radius) {
          if (aimShape === 'cone' && dist > 0.05) {
            const dot = (rx * ndx + rz * ndz) / dist;
            if (dot < minDot && dist > target.radius + 1.2) continue;
          }
          const impacts = meteorCount > 1 ? Math.min(4, meteorCount) : 1;
          const dmgPer = meteorCount > 1 ? Math.round(amount * (1 + (meteorCount - 1) * 0.25) / impacts) : amount;
          for (let k = 0; k < impacts; k++) {
            if (!target.stats.alive) break;
            this.applyDamageAndElement(ctx.caster, target, dmgPer, element, scenario, ctx.isHeavyImpact || element === 'physical' || meteorCount > 0);
          }
          // Subtle knockback impulse
          const nx = dist > 0.05 ? rx / dist : ctx.dirX;
          const nz = dist > 0.05 ? rz / dist : ctx.dirZ;
          target.velocity.vx += nx * 10;
          target.velocity.vz += nz * 10;
        }
      }
      return true;
    });

    this.actionRegistry.register('dash_impulse', (action, ctx) => {
      const speed = action.speed ?? 28;
      const actor = ctx.caster.mount?.ridingId ? this.ecs.getEntity(ctx.caster.mount.ridingId) ?? ctx.caster : ctx.caster;
      const el = ctx.ability?.element ?? 'physical';
      this.callbacks.onDashAfterimage?.(actor.transform.x, actor.transform.y + 0.6, actor.transform.z, el);
      actor.velocity.vx = ctx.dirX * speed;
      actor.velocity.vz = ctx.dirZ * speed;
      if (actor.canFly || actor.mount?.vehicleClass === 'spaceship' || actor.vehicleItem?.vehicleClass === 'plane') {
        actor.velocity.vy += ctx.dirY * speed * 0.4;
      }
      if (ctx.ability?.isGapCloser || ctx.ability?.aimShape === 'dash_arrow') {
        this.grantInvulnerability(ctx.caster.id, 0.35);
      }
      this.callbacks.onVfxBurst?.('slash', el, actor.transform.x, actor.transform.y + 1, actor.transform.z, 2.8);
      this.callbacks.onSound?.('dash');
      return true;
    });

    this.actionRegistry.register('craft_item', (_action, ctx) => {
      if (!ctx.ability?.craftRecipe) return false;
      return this.craftFromAbility(ctx.caster, ctx.ability);
    });

    this.actionRegistry.register('drop_item', (action, ctx) => {
      if (!action.blueprintId) return false;
      const count = Math.max(1, Math.min(5, Math.round(action.count ?? 1)));
      for (let i = 0; i < count; i++) {
        this.spawnLootDrop(
          action.blueprintId,
          ctx.caster.transform.x + ctx.dirX * (1.8 + i * 0.7),
          ctx.caster.transform.y + 0.6,
          ctx.caster.transform.z + ctx.dirZ * (1.8 + i * 0.7),
        );
      }
      return true;
    });

    this.actionRegistry.register('equip_item', (action, ctx) => {
      if (!action.blueprintId) return false;
      return this.grantItemToEntity(ctx.caster, action.blueprintId, 1, true);
    });

    this.actionRegistry.register('spawn_entity', (action, ctx) => {
      if (!action.blueprintId) return false;
      const count = Math.max(1, Math.min(4, Math.round(action.count ?? 1)));
      let spawned = false;
      for (let i = 0; i < count; i++) {
        const res = this.callbacks.onSpawnBlueprint?.(
          action.blueprintId,
          ctx.caster.transform.x + ctx.dirX * 5 + (i - 0.5) * 2.5,
          ctx.caster.transform.y + 0.5,
          ctx.caster.transform.z + ctx.dirZ * 5,
        );
        if (res) spawned = true;
      }
      return spawned;
    });

    this.actionRegistry.register('buff_stat', (action, ctx) => {
      if (!action.stat) return false;
      return this.applyBuffStat(ctx.caster, action.stat, action.amount ?? 5, action.durationSec);
    });

    this.actionRegistry.register('set_atmosphere', (action) => {
      if (!action.preset || !Object.hasOwn(ATMOSPHERE_PRESETS, action.preset)) return false;
      this.callbacks.onAtmospherePreset?.(action.preset as AtmospherePreset);
      return true;
    });

    this.actionRegistry.register('start_event', (action) => {
      if (!action.blueprintId || !this.eventEngine) return false;
      return this.eventEngine.startEventById(action.blueprintId);
    });
  }
}
