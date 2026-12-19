import type { DecisionModelSpec } from '../../core/schemas';

export type UtilityAction =
  | 'attack_melee'
  | 'use_ability'
  | 'pursue'
  | 'retreat'
  | 'strafe'
  | 'patrol'
  | 'follow_ally'
  | 'flee';

export const UTILITY_ACTIONS: readonly UtilityAction[] = [
  'attack_melee',
  'use_ability',
  'pursue',
  'retreat',
  'strafe',
  'patrol',
  'follow_ally',
  'flee',
];

export interface ObservationVector {
  entityId: string;
  spec: DecisionModelSpec;
  /** Normalized self HP ratio [0, 1]. */
  selfHpRatio: number;
  /** Normalized self energy ratio [0, 1]. */
  selfEnergyRatio: number;
  /** Whether an enemy target is detected. */
  hasEnemy: boolean;
  /** Distance to nearest enemy (meters). */
  enemyDistance: number;
  /** Normalized enemy HP ratio [0, 1]. */
  enemyHpRatio: number;
  /** Whether an allied human/leader exists nearby. */
  hasAlly: boolean;
  /** Distance to nearest ally (meters). */
  allyDistance: number;
  /** Distance from patrol origin (meters). */
  patrolDistance: number;
  /** Whether at least one combat ability is off cooldown and affordable. */
  hasReadyAbility: boolean;
  /** Whether target has an active elemental status (for combo bonus!). */
  enemyHasElement: boolean;
  /** Whether actor is standing in water. */
  inWater: boolean;
  /** Whether actor is airborne or in space. */
  inAirOrSpace: boolean;
  /** Optional target entity ID for telemetry tracing. */
  targetId: string | null;
}

export interface ActionScore {
  action: UtilityAction;
  score: number;
}

export interface DecisionOutput {
  entityId: string;
  selectedAction: UtilityAction;
  scores: ActionScore[];
  distribution: Record<UtilityAction, number>;
  targetId: string | null;
  latencyMs: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

/** Smooth logistic response curve centered at midpoint with slope k. */
function logistic(x: number, midpoint: number, slope: number): number {
  return 1 / (1 + Math.exp(-slope * (x - midpoint)));
}

/** Bell/tent curve peaking at 1.0 when x === center. */
function band(x: number, center: number, halfWidth: number): number {
  const d = Math.abs(x - center) / Math.max(0.01, halfWidth);
  return clamp01(1 - d * d);
}

/** Softmax probability distribution over scored utility actions. */
function softmax(scores: ActionScore[], temperature = 0.35): Record<UtilityAction, number> {
  const maxS = scores.reduce((m, s) => Math.max(m, s.score), -Infinity);
  const exps = scores.map((s) => Math.exp((s.score - maxS) / Math.max(0.05, temperature)));
  const sum = exps.reduce((a, b) => a + b, 0) || 1;
  const dist: Record<UtilityAction, number> = {
    attack_melee: 0,
    use_ability: 0,
    pursue: 0,
    retreat: 0,
    strafe: 0,
    patrol: 0,
    follow_ally: 0,
    flee: 0,
  };
  for (let i = 0; i < scores.length; i++) {
    dist[scores[i].action] = Number((exps[i] / sum).toFixed(4));
  }
  return dist;
}

/**
 * Pure deterministic Tier 2 Utility AI evaluator.
 * Evaluates normalized ObservationVector through archetype-specific response curves.
 */
export function evaluateUtilityDecision(obs: ObservationVector): DecisionOutput {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { spec } = obs;
  const hp = clamp01(obs.selfHpRatio);
  const energy = clamp01(obs.selfEnergyRatio);
  const prefRange = Math.max(1.8, spec.preferredRange);
  const distNorm = obs.hasEnemy ? clamp01(obs.enemyDistance / Math.max(12, prefRange * 4)) : 1;
  const inMelee = obs.hasEnemy && obs.enemyDistance <= Math.max(4.8, prefRange * 1.15);
  const inPreferredBand = obs.hasEnemy ? band(obs.enemyDistance, prefRange, Math.max(3.5, prefRange * 0.7)) : 0;
  const tooClose = obs.hasEnemy && obs.enemyDistance < prefRange * 0.6;
  const lowHpPressure = clamp01((spec.retreatHpRatio + 0.12 - hp) / Math.max(0.08, spec.retreatHpRatio + 0.12));
  const comboOpportunity = obs.hasEnemy && obs.enemyHasElement ? 0.25 : 0;
  const leashUrgency = clamp01((obs.patrolDistance - 24) / 36);

  let sAttack = 0.05;
  let sAbility = 0.04;
  let sPursue = 0.08;
  let sRetreat = 0.03;
  let sStrafe = 0.06;
  let sPatrol = 0.28 + spec.curiosity * 0.2;
  let sFollow = 0.05;
  let sFlee = 0.02;

  if (obs.hasEnemy) {
    const enemyPressure = logistic(1 - distNorm, 0.35, 5.5);
    sAttack = inMelee
      ? 0.62 + spec.aggression * 0.42 + (1 - obs.enemyHpRatio) * 0.15
      : 0.12 * spec.aggression;
    sAbility = obs.hasReadyAbility
      ? (0.45 + energy * 0.32 + comboOpportunity + inPreferredBand * 0.28) * (0.65 + spec.aggression * 0.35)
      : 0.02;
    sPursue = !inMelee
      ? 0.35 + spec.aggression * 0.48 + enemyPressure * 0.25 - leashUrgency * 0.18
      : 0.14;
    sStrafe = inPreferredBand * (0.35 + spec.caution * 0.35) + (tooClose ? 0.25 : 0);
    sRetreat = lowHpPressure * (0.55 + spec.caution * 0.55);
    sFlee = lowHpPressure * lowHpPressure * (0.35 + spec.caution * 0.72);
    sPatrol = 0.1;
  }

  if (obs.hasAlly) {
    const allyGap = clamp01((obs.allyDistance - 6) / 22);
    sFollow = allyGap * (0.38 + spec.loyalty * 0.58) + (!obs.hasEnemy ? spec.loyalty * 0.42 : 0);
  }

  // Distinct response curve tuning for all 9 archetypes in DecisionModelSpecSchema
  switch (spec.archetype) {
    case 'melee_aggressive':
      sAttack *= 1.25;
      sPursue *= 1.2;
      sRetreat *= 0.6;
      sFlee *= 0.4;
      sStrafe *= 0.75;
      break;
    case 'tactical_ranged':
      sAbility *= 1.28;
      sStrafe *= 1.32;
      if (tooClose) {
        sRetreat += 0.42;
        sAttack *= 0.55;
      }
      break;
    case 'boss_adaptive':
      // Phase 2 frenzy below 50% HP: prefers abilities & brutal aggression
      if (hp < 0.5) {
        sAbility *= 1.45;
        sAttack *= 1.22;
        sStrafe *= 1.15;
      } else {
        sAbility *= 1.2;
        sAttack *= 1.12;
      }
      sFlee *= 0.2;
      sRetreat *= 0.35;
      break;
    case 'guardian_ally':
      sFollow = Math.max(sFollow, obs.hasAlly && obs.allyDistance > 11 ? 0.88 : 0.22);
      if (obs.hasEnemy && obs.allyDistance > 18) {
        sPursue *= 0.55;
      }
      sAttack *= obs.hasEnemy ? 1.05 : 0.2;
      break;
    case 'mount_companion':
      // Loyal mount prefers following owner closely, avoids dying recklessly
      sFollow *= 1.45;
      sPatrol *= 0.8;
      sAttack *= 0.45;
      sPursue *= 0.4;
      sFlee *= 1.15;
      if (obs.hasAlly && obs.allyDistance > 7) {
        sFollow = Math.max(sFollow, 0.92);
      }
      break;
    case 'racer_ai':
      // Prioritizes constant high-speed orbital/circuit movement (patrol / strafe) + opportunistic ability shots
      sPatrol = Math.max(sPatrol, 0.78);
      sStrafe = obs.hasEnemy ? Math.max(sStrafe, 0.62) : 0.2;
      sAbility *= obs.hasEnemy ? 1.15 : 0.1;
      sAttack *= 0.4;
      sRetreat *= 0.2;
      sFlee *= 0.1;
      break;
    case 'starfighter_ace':
      // Dogfight ace: high strafing orbits + plasma bursts + aggressive pursuit
      sStrafe *= 1.42;
      sAbility *= 1.38;
      sPursue *= 1.1;
      sAttack *= 0.35;
      sRetreat *= 0.65;
      sFlee *= 0.25;
      break;
    case 'naval_captain':
      // Broadside strafing + cannon salvos
      sStrafe *= 1.35;
      sAbility *= 1.3;
      sPursue *= 0.95;
      sAttack *= 0.3;
      sRetreat *= 0.5;
      break;
    case 'gatherer_neutral':
      // Peaceful explorer: flees easily, rarely attacks, favors patrol & following allies
      sPatrol = Math.max(sPatrol, 0.66 + spec.curiosity * 0.25);
      sAttack *= 0.2;
      sPursue *= 0.15;
      sAbility *= 0.2;
      sFlee *= obs.hasEnemy && obs.enemyDistance < 14 ? 2.1 : 0.9;
      sRetreat *= 1.35;
      break;
  }

  // Slight environmental boosts
  if (obs.inWater && spec.elementalFocus === 'lightning' && obs.hasReadyAbility && obs.hasEnemy) {
    sAbility += 0.18;
  }
  if (obs.inAirOrSpace && obs.hasEnemy && spec.archetype === 'boss_adaptive') {
    sStrafe += 0.12;
  }

  const scores: ActionScore[] = [
    { action: 'attack_melee', score: Number(Math.max(0, sAttack).toFixed(4)) },
    { action: 'use_ability', score: Number(Math.max(0, sAbility).toFixed(4)) },
    { action: 'pursue', score: Number(Math.max(0, sPursue).toFixed(4)) },
    { action: 'retreat', score: Number(Math.max(0, sRetreat).toFixed(4)) },
    { action: 'strafe', score: Number(Math.max(0, sStrafe).toFixed(4)) },
    { action: 'patrol', score: Number(Math.max(0, sPatrol).toFixed(4)) },
    { action: 'follow_ally', score: Number(Math.max(0, sFollow).toFixed(4)) },
    { action: 'flee', score: Number(Math.max(0, sFlee).toFixed(4)) },
  ];

  scores.sort((a, b) => b.score - a.score);
  const distribution = softmax(scores);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    entityId: obs.entityId,
    selectedAction: scores[0].action,
    scores,
    distribution,
    targetId: obs.targetId,
    latencyMs: Number(Math.max(0.01, t1 - t0).toFixed(3)),
  };
}
