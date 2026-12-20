import { z } from 'zod';

const clampNum = (min: number, max: number) =>
  z.number().finite().transform((v) => Math.min(max, Math.max(min, v)));

export const HexColorSchema = z
  .string()
  .regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/, 'Cor hexadecimal inválida');

export const ElementTypeSchema = z.enum([
  'physical',
  'fire',
  'water',
  'ice',
  'lightning',
  'solar',
  'shadow',
  'arcane',
]);
export type ElementType = z.infer<typeof ElementTypeSchema>;

export const FactionSchema = z.enum(['allies', 'enemies', 'neutral', 'wildlife', 'pirates', 'orbital']);
export type Faction = z.infer<typeof FactionSchema>;

export const SocketNameSchema = z.enum([
  'hand_right_socket',
  'hand_left_socket',
  'back_socket',
  'head_socket',
  'chest_socket',
  'saddle_socket',
  'pilot_socket',
  'thruster_left',
  'thruster_right',
  'turret_top',
]);
export type SocketName = z.infer<typeof SocketNameSchema>;

export const RigPresetSchema = z.enum([
  'humanoid_v1',
  'quadruped_v1',
  'winged_v1',
  'mech_v1',
  'vehicle_wheel_v1',
  'ship_v1',
  'spaceship_v1',
  'prop_static',
]);
export type RigPreset = z.infer<typeof RigPresetSchema>;

export const AnimationStateSchema = z.enum([
  'idle',
  'walk',
  'run',
  'jump',
  'primary_attack',
  'heavy_attack',
  'ranged_shoot',
  'cast_spell',
  'dodge_dash',
  'mounted_ride',
  'vehicle_pilot',
  'hit_react',
  'death',
  'fly',
  'gallop',
  'tpose',
]);
export type AnimationState = z.infer<typeof AnimationStateSchema>;

export const AimShapeSchema = z.enum([
  'instant',
  'cone',
  'circle_self',
  'circle_ground',
  'line_beam',
  'dash_arrow',
]);
export type AimShape = z.infer<typeof AimShapeSchema>;

export const MaterialGraphNodeTypeSchema = z.enum([
  'color',
  'fresnel',
  'pulse',
  'triplanar_noise',
  'rim_glow',
  'emissive_mask',
]);
export type MaterialGraphNodeType = z.infer<typeof MaterialGraphNodeTypeSchema>;

export const MaterialGraphNodeSchema = z.object({
  id: z.string().min(1).max(64),
  type: MaterialGraphNodeTypeSchema,
  params: z.record(z.string(), z.union([z.number().finite(), z.string().max(32), z.boolean()])).default({}),
});
export type MaterialGraphNode = z.infer<typeof MaterialGraphNodeSchema>;

export const PbrMaterialSpecSchema = z.object({
  albedo: HexColorSchema.default('#94a3b8'),
  secondaryColor: HexColorSchema.default('#1e293b'),
  accentColor: HexColorSchema.default('#38bdf8'),
  metalness: clampNum(0, 1).default(0.3),
  roughness: clampNum(0.04, 1).default(0.55),
  clearcoat: clampNum(0, 1).default(0),
  emissive: HexColorSchema.default('#000000'),
  emissiveIntensity: clampNum(0, 4.0).default(0),
  fresnelRim: clampNum(0, 2.0).default(0.2),
  wearEdge: clampNum(0, 1).default(0.15),
  texturePreset: z
    .enum(['none', 'brushed_metal', 'stone', 'wood', 'cloth', 'runes', 'scales', 'carbon'])
    .default('none'),
  materialGraph: z.array(MaterialGraphNodeSchema).max(6).default([]),
});
export type PbrMaterialSpec = z.infer<typeof PbrMaterialSpecSchema>;

export const ProceduralPartSpecSchema = z.object({
  name: z.string().min(1).max(64),
  shape: z.enum([
    'box',
    'sphere',
    'cylinder',
    'cone',
    'capsule',
    'torus',
    'lathe',
    'extrude_blade',
    'tube',
    'wing',
    'sail',
  ]),
  position: z.tuple([clampNum(-10, 10), clampNum(-10, 10), clampNum(-10, 10)]).default([0, 0, 0]),
  rotation: z.tuple([clampNum(-Math.PI * 2, Math.PI * 2), clampNum(-Math.PI * 2, Math.PI * 2), clampNum(-Math.PI * 2, Math.PI * 2)]).default([0, 0, 0]),
  scale: z.tuple([clampNum(0.05, 8), clampNum(0.05, 8), clampNum(0.05, 8)]).default([1, 1, 1]),
  socket: SocketNameSchema.optional(),
  colorSlot: z.enum(['albedo', 'secondaryColor', 'accentColor', 'emissive']).default('albedo'),
  mirrorX: z.boolean().default(false),
});
export type ProceduralPartSpec = z.infer<typeof ProceduralPartSpecSchema>;

export const ActionTypeSchema = z.enum([
  'deal_damage',
  'apply_element',
  'heal',
  'spawn_projectile',
  'aoe_blast',
  'dash_impulse',
  'craft_item',
  'drop_item',
  'equip_item',
  'spawn_entity',
  'buff_stat',
  'set_atmosphere',
  'start_event',
]);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const ActionSpecSchema = z.object({
  type: ActionTypeSchema,
  element: ElementTypeSchema.optional(),
  amount: clampNum(0, 2000).optional(),
  radius: clampNum(0.5, 45).optional(),
  speed: clampNum(1, 120).optional(),
  durationSec: clampNum(0.5, 600).optional(),
  stat: z.enum(['attack', 'defense', 'speed', 'maxHp', 'energyRegen']).optional(),
  blueprintId: z.string().max(120).optional(),
  socket: SocketNameSchema.optional(),
  preset: z.string().max(64).optional(),
  count: clampNum(1, 10).optional(),
});
export type ActionSpec = z.infer<typeof ActionSpecSchema>;

export const DecisionModelSpecSchema = z.object({
  archetype: z
    .enum([
      'melee_aggressive',
      'tactical_ranged',
      'boss_adaptive',
      'guardian_ally',
      'mount_companion',
      'racer_ai',
      'starfighter_ace',
      'naval_captain',
      'gatherer_neutral',
    ])
    .default('melee_aggressive'),
  aggression: clampNum(0, 1).default(0.65),
  caution: clampNum(0, 1).default(0.3),
  loyalty: clampNum(0, 1).default(0.5),
  curiosity: clampNum(0, 1).default(0.4),
  preferredRange: clampNum(1.5, 80).default(3.2),
  elementalFocus: ElementTypeSchema.default('physical'),
  retreatHpRatio: clampNum(0.05, 0.6).default(0.2),
});
export type DecisionModelSpec = z.infer<typeof DecisionModelSpecSchema>;

export const AtmospherePresetSchema = z.enum([
  'alpine_day',
  'golden_sunset',
  'starry_night',
  'electric_storm',
  'volcanic_dusk',
  'deep_space',
  'frost_dawn',
]);
export type AtmospherePreset = z.infer<typeof AtmospherePresetSchema>;

export const AtmosphereStateSchema = z.object({
  preset: AtmospherePresetSchema.default('golden_sunset'),
  skyZenith: HexColorSchema.default('#0b1e48'),
  skyHorizon: HexColorSchema.default('#e5955a'),
  fogColor: HexColorSchema.default('#2d4365'),
  fogDensity: clampNum(0.0002, 0.015).default(0.0028),
  sunElevation: clampNum(-0.4, 1.4).default(0.32),
  sunAzimuth: clampNum(-Math.PI, Math.PI).default(0.85),
  sunColor: HexColorSchema.default('#ffd3a1'),
  sunIntensity: clampNum(0.2, 4.0).default(2.4),
  ambientColor: HexColorSchema.default('#5279b8'),
  ambientIntensity: clampNum(0.15, 2.0).default(0.75),
  stormIntensity: clampNum(0, 1).default(0),
  seaRoughness: clampNum(0.05, 1.0).default(0.35),
  spaceBlend: clampNum(0, 1).default(0),
});
export type AtmosphereState = z.infer<typeof AtmosphereStateSchema>;

export const WorldPhysicsRulesSchema = z.object({
  gravity: clampNum(0, 30).default(18),
  waterLevel: clampNum(-10, 10).default(0),
  spaceAltitude: clampNum(30, 140).default(58),
  friendlyFire: z.boolean().default(false),
  elementalReactionsEnabled: z.boolean().default(true),
  maxShadowLights: clampNum(1, 4).default(4),
});
export type WorldPhysicsRules = z.infer<typeof WorldPhysicsRulesSchema>;

// Layer 1: World
export const WorldSpawnEntrySchema = z.object({
  blueprintId: z.string().min(1).max(120),
  kind: z.enum(['player', 'item', 'prop']),
  position: z.tuple([clampNum(-300, 300), clampNum(-50, 220), clampNum(-300, 300)]),
  rotationY: clampNum(-Math.PI * 2, Math.PI * 2).default(0),
  factionOverride: FactionSchema.optional(),
  possessOnLoad: z.boolean().default(false),
  patrolRadius: clampNum(0, 120).default(12),
});
export type WorldSpawnEntry = z.infer<typeof WorldSpawnEntrySchema>;

export const WorldBlueprintSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(80),
  subtitle: z.string().max(120).default(''),
  lore: z.string().max(1200).default(''),
  tags: z.array(z.string().max(32)).max(12).default([]),
  accentColor: HexColorSchema.default('#0284c7'),
  physics: WorldPhysicsRulesSchema.default({
    gravity: 18,
    waterLevel: 0,
    spaceAltitude: 58,
    friendlyFire: false,
    elementalReactionsEnabled: true,
    maxShadowLights: 4,
  }),
  scenarioId: z.string().min(1).max(120),
  atmosphere: AtmosphereStateSchema,
  factionsReputation: z.record(z.string(), clampNum(-1, 1)).default({
    allies: 1,
    enemies: -0.9,
    pirates: -0.8,
    orbital: -0.7,
    neutral: 0.2,
    wildlife: -0.1,
  }),
  spawns: z.array(WorldSpawnEntrySchema).max(60).default([]),
  eventIds: z.array(z.string().max(120)).max(16).default([]),
});
export type WorldBlueprint = z.infer<typeof WorldBlueprintSchema>;

// Layer 2: Scenario
export const ScenarioBlueprintSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(80),
  worldId: z.string().max(120).optional(),
  biome: z.enum(['valley_coast', 'neon_alpine', 'orbital_space', 'storm_archipelago', 'volcanic_peak', 'frost_citadel']),
  size: clampNum(80, 480).default(240),
  gravityMultiplier: clampNum(0, 2.5).default(1),
  waterEnabled: z.boolean().default(true),
  waterConductive: z.boolean().default(true),
  atmospherePreset: AtmospherePresetSchema.default('golden_sunset'),
  terrainSeed: z.number().int().min(1).max(99999).default(1337),
  landmarks: z
    .array(
      z.object({
        label: z.string().max(48),
        kind: z.enum(['camp', 'port', 'launchpad', 'summit', 'checkpoint', 'station']),
        x: clampNum(-260, 260),
        y: clampNum(-20, 200),
        z: clampNum(-260, 260),
      }),
    )
    .max(12)
    .default([]),
});
export type ScenarioBlueprint = z.infer<typeof ScenarioBlueprintSchema>;

export const ModularAccessorySchema = z.enum([
  'hat',
  'ears',
  'horns',
  'wings',
  'jetpack',
  'halo',
  'visor',
  'crown',
]);
export type ModularAccessory = z.infer<typeof ModularAccessorySchema>;

export const PartScalesSchema = z.object({
  head: clampNum(0.4, 2.5).default(1),
  ears: clampNum(0.4, 3.0).default(1),
  torso: clampNum(0.5, 2.2).default(1),
  arms: clampNum(0.5, 2.2).default(1),
  legs: clampNum(0.5, 2.2).default(1),
});
export type PartScales = z.infer<typeof PartScalesSchema>;

// Layer 3: Player (Unified Actor: Hero, NPC, Mob, Boss, Mountable Creature)
export const PlayerBlueprintSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(80),
  archetype: z
    .enum([
      'knight',
      'mage',
      'ranger',
      'orc',
      'boss_orc',
      'dragon',
      'horse',
      'wolf',
      'golem',
      'pirate',
      'pilot',
      'drone',
      'robot',
      'mech',
      'ninja',
      'elf',
      'archer',
      'demon',
      'troll',
      'giant',
      'cyberpunk',
      'sport',
      'skeleton',
      'custom',
    ])
    .default('knight'),
  faction: FactionSchema.default('allies'),
  rigPreset: RigPresetSchema.default('humanoid_v1'),
  rigId: z.string().max(80).optional(),
  scale: clampNum(0.4, 6.0).default(1.0),
  mountable: z.boolean().default(false),
  canFly: z.boolean().default(false),
  glbAssetId: z.string().max(160).optional(),
  glbUrl: z.string().max(400).optional(),
  partScales: PartScalesSchema.optional(),
  modularAccessories: z.array(ModularAccessorySchema).max(8).optional(),
  material: PbrMaterialSpecSchema,
  extraParts: z.array(ProceduralPartSpecSchema).max(24).default([]),
  auraElement: ElementTypeSchema.optional(),
  stats: z.object({
    maxHp: clampNum(10, 5000).default(180),
    maxEnergy: clampNum(10, 1000).default(100),
    attack: clampNum(1, 300).default(24),
    defense: clampNum(0, 120).default(8),
    speed: clampNum(1, 40).default(9.5),
  }),
  equippedItemIds: z.array(z.string().max(120)).max(6).default([]),
  abilityIds: z.array(z.string().max(120)).max(8).default([]),
  dropItemIds: z.array(z.string().max(120)).max(5).default([]),
  decisionModel: DecisionModelSpecSchema,
});
export type PlayerBlueprint = z.infer<typeof PlayerBlueprintSchema>;

// Layer 4: Item / Asset (Equipables, Vehicles, Craftables, Resources, Consumables)
export const ItemBlueprintSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(80),
  itemType: z.enum(['weapon', 'armor', 'cape', 'consumable', 'resource', 'vehicle', 'prop']),
  vehicleClass: z.enum(['car', 'ship', 'spaceship', 'motorcycle', 'tank', 'plane', 'mech']).optional(),
  weaponCategory: z.enum(['melee', 'bow', 'gun', 'staff', 'shield', 'hat', 'armor']).optional(),
  rigPreset: RigPresetSchema.default('prop_static'),
  socket: SocketNameSchema.optional(),
  element: ElementTypeSchema.default('physical'),
  scale: clampNum(0.1, 25.0).default(1.0),
  glbAssetId: z.string().max(160).optional(),
  glbUrl: z.string().max(400).optional(),
  material: PbrMaterialSpecSchema,
  parts: z.array(ProceduralPartSpecSchema).max(24).default([]),
  modifiers: z
    .object({
      attackBonus: clampNum(-50, 250).default(0),
      defenseBonus: clampNum(-50, 150).default(0),
      speedBonus: clampNum(-20, 60).default(0),
      maxHpBonus: clampNum(-200, 1000).default(0),
      elementOverride: ElementTypeSchema.optional(),
      isHeavyImpact: z.boolean().default(false),
    })
    .default({
      attackBonus: 0,
      defenseBonus: 0,
      speedBonus: 0,
      maxHpBonus: 0,
      isHeavyImpact: false,
    }),
  grantedAbilityIds: z.array(z.string().max(120)).max(4).default([]),
  stackable: z.boolean().default(false),
  healAmount: clampNum(0, 500).default(0),
  maxSpeed: clampNum(1, 70).default(24),
});
export type ItemBlueprint = z.infer<typeof ItemBlueprintSchema>;

// Layer 5: Ability (Input -> Execution -> Output contract)
export const CraftRecipeSchema = z.object({
  ingredients: z.array(z.object({ itemId: z.string().min(1).max(120), qty: clampNum(1, 20) })).min(1).max(6),
  outputItemId: z.string().min(1).max(120),
  outputQty: clampNum(1, 5).default(1),
});
export type CraftRecipe = z.infer<typeof CraftRecipeSchema>;

export const AbilityBlueprintSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(80),
  description: z.string().max(240).default(''),
  element: ElementTypeSchema.default('physical'),
  icon: z.string().max(24).default('sword'),
  cooldown: clampNum(0.25, 60).default(1.0),
  energyCost: clampNum(0, 200).default(10),
  range: clampNum(1.5, 90).default(4.5),
  aimShape: AimShapeSchema.default('instant'),
  coneAngleDeg: clampNum(15, 160).default(70),
  aoeRadius: clampNum(1, 25).default(6),
  beamWidth: clampNum(0.6, 6).default(2.2),
  isGapCloser: z.boolean().default(false),
  meteorCount: clampNum(0, 8).default(0),
  inputs: z.array(z.string().max(48)).max(8).default(['target_direction', 'caster_stats']),
  outputs: z.array(z.string().max(48)).max(8).default(['damage', 'signal']),
  formula: z.string().max(120).default('attack * 1.2 + weaponBonus - targetDefense * 0.35'),
  actions: z.array(ActionSpecSchema).min(1).max(6),
  craftRecipe: CraftRecipeSchema.optional(),
});
export type AbilityBlueprint = z.infer<typeof AbilityBlueprintSchema>;

// Layer 6: Event (Transversal quests, timed bosses, weather, random encounters)
export const EventBlueprintSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(80),
  description: z.string().max(320).default(''),
  eventType: z.enum(['conditional_quest', 'timed_boss', 'timed_weather', 'random_encounter']),
  seed: z.number().int().min(1).max(999999).default(42),
  durationSec: clampNum(15, 600).optional(),
  autoStart: z.boolean().default(false),
  trigger: z.object({
    kind: z.enum(['immediate', 'kill_count', 'collect_items', 'enter_zone', 'timer']),
    targetBlueprintId: z.string().max(120).optional(),
    requiredCount: clampNum(1, 50).optional(),
    zoneCenter: z.tuple([clampNum(-260, 260), clampNum(-20, 200), clampNum(-260, 260)]).optional(),
    zoneRadius: clampNum(2, 80).optional(),
    delaySec: clampNum(0, 300).optional(),
  }),
  actions: z.array(ActionSpecSchema).max(6).default([]),
  rewards: z.object({
    dropItemId: z.string().max(120).optional(),
    grantAbilityId: z.string().max(120).optional(),
    label: z.string().max(120).default('Recompensa Lendária'),
  }),
});
export type EventBlueprint = z.infer<typeof EventBlueprintSchema>;

export const BlueprintKindSchema = z.enum([
  'world',
  'scenario',
  'player',
  'item',
  'ability',
  'event',
  'rig',
  'animation',
  'decision_model',
  'visual_theme',
]);
export type BlueprintKind = z.infer<typeof BlueprintKindSchema>;

export const BlueprintEnvelopeSchema = z.object({
  id: z.string().min(1).max(160).regex(/^[a-zA-Z0-9_-]{1,160}$/, 'ID inválido (use apenas letras, números, _ e -)'),
  kind: BlueprintKindSchema,
  name: z.string().min(1).max(100),
  description: z.string().max(400).default(''),
  tags: z.array(z.string().max(32)).max(16).default([]),
  worldId: z.string().max(120).optional(),
  parentId: z.string().max(160).nullable().default(null),
  ownerId: z.string().max(120).default('fanya-system'),
  visibility: z.enum(['public', 'private']).default('public'),
  license: z.enum(['CC0', 'CC-BY', 'PROPRIETARY', 'GENERATED']).default('GENERATED'),
  attribution: z.string().max(240).optional(),
  thumbnailUrl: z
    .string()
    .max(500000)
    .regex(/^(data:image\/(png|jpeg|webp);base64,|https:\/\/)/, 'URL de thumbnail inválida')
    .optional(),
  glbStoragePath: z.string().max(300).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  payload: z.record(z.string(), z.unknown()),
});
export type BlueprintEnvelope = z.infer<typeof BlueprintEnvelopeSchema>;

export const SkillRecordSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(80),
  version: z.string().min(1).max(24).default('1.0.0'),
  category: z.enum(['asset', 'world', 'rules', 'lighting', 'decision-model', 'general']).default('general'),
  triggers: z.array(z.string().max(64)).max(24).default([]),
  contentMd: z.string().min(10).max(16000),
  parentId: z.string().nullable().default(null),
  qualityScore: clampNum(0, 5).default(4.5),
  updatedAt: z.string(),
  source: z.enum(['builtin', 'rsi', 'supabase']).default('builtin'),
});
export type SkillRecord = z.infer<typeof SkillRecordSchema>;

export const OkfNodeRecordSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(120),
  version: z.string().max(24).default('1.0.0'),
  tags: z.array(z.string().max(32)).max(16).default([]),
  contentMd: z.string().min(10).max(16000),
  source: z.enum(['builtin', 'rsi', 'supabase']).default('builtin'),
});
export type OkfNodeRecord = z.infer<typeof OkfNodeRecordSchema>;

export interface AiTraceStep {
  agent: 'Orchestrator' | 'Harness' | 'CatalogSearch' | 'AssetVisualSubagent' | 'WorldScenarioSubagent' | 'RulesAbilityEventSubagent' | 'RsiCuratorAgent' | 'IndependentValidator' | 'HotReload';
  status: 'running' | 'ok' | 'warning' | 'rejected';
  summary: string;
  durationMs: number;
  detail?: string;
}

export interface AiJobTrace {
  id: string;
  prompt: string;
  mode: 'fast-path' | 'multi-agent' | 'rsi';
  provider: 'openrouter' | 'local-synthesizer';
  status: 'queued' | 'planning' | 'generating' | 'validating' | 'applying' | 'completed' | 'rolled_back' | 'failed';
  usedSkills: string[];
  usedOkf: string[];
  forkedFromId?: string | null;
  validatorScore?: number;
  validatorVerdict?: string;
  cycles: number;
  steps: AiTraceStep[];
  resultSummary?: string;
  snapshotId?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface AiProactiveSuggestion {
  id: string;
  label: string;
  prompt: string;
  reason: string;
  catalogRefId?: string;
}

export interface Tier2DecisionTelemetry {
  entityId: string;
  entityName: string;
  archetype: string;
  selectedAction: string;
  latencyMs: number;
  scores: Array<{ action: string; score: number }>;
  targetId: string | null;
}

export interface MultiplayerPeer {
  clientId: string;
  displayName: string;
  possessedEntityId: string | null;
  possessedName: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  animState: AnimationState;
  color: string;
  lastSeen: number;
  isSelf: boolean;
}

export const MultiplayerStatePacketSchema = z.object({
  clientId: z.string().max(80),
  displayName: z.string().max(48),
  roomId: z.string().max(80),
  possessedEntityId: z.string().max(120).nullable(),
  possessedName: z.string().max(80),
  x: clampNum(-500, 500),
  y: clampNum(-100, 300),
  z: clampNum(-500, 500),
  rotY: clampNum(-Math.PI * 4, Math.PI * 4),
  animState: AnimationStateSchema,
  color: HexColorSchema,
  ts: z.number().finite(),
});
export type MultiplayerStatePacket = z.infer<typeof MultiplayerStatePacketSchema>;

export const RigProfileRecordSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(100),
  archetypeFamily: z.enum(['humanoid', 'quadruped', 'winged', 'mech', 'vehicle', 'prop']),
  boneAliases: z.record(z.string(), z.array(z.string())).default({}),
  defaultSockets: z.array(SocketNameSchema).default([]),
  description: z.string().max(400).default(''),
  license: z.enum(['CC0', 'CC-BY', 'PROPRIETARY', 'GENERATED']).default('CC0'),
  createdAt: z.string().optional(),
});
export type RigProfileRecord = z.infer<typeof RigProfileRecordSchema>;

export const AnimationLibraryRecordSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(100),
  rigId: z.string().min(1).max(80),
  glbUrl: z.string().max(400),
  clips: z.array(z.string().max(120)).default([]),
  stateMapping: z.record(z.string(), z.string()).default({}),
  rootMotionStripped: z.boolean().default(true),
  license: z.enum(['CC0', 'CC-BY', 'PROPRIETARY', 'GENERATED']).default('CC0'),
  createdAt: z.string().optional(),
});
export type AnimationLibraryRecord = z.infer<typeof AnimationLibraryRecordSchema>;

export interface GlbImportReport {
  fileName: string;
  fileSizeBytes: number;
  triangleCount: number;
  drawCallCount: number;
  originalHeight: number;
  normalizedScale: number;
  detectedBones: string[];
  rawAnimations: string[];
  detectedRigId?: string;
  hasSkeleton: boolean;
  rootMotionStripped: boolean;
  retargetedFromLibrary?: string;
  mappedSockets: SocketName[];
  mappedAnimations: Record<string, string>;
  warnings: string[];
  blueprint: BlueprintEnvelope;
}
