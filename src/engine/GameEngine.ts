import * as THREE from 'three';
import { OrchestratorAgent, type HotReloadApplyResult } from '../ai/agents/OrchestratorAgent';
import type { AttachmentContext, SynthesizedArtifact } from '../ai/agents/Subagents';
import type { ValidatorTargetKind } from '../ai/agents/ValidatorAgent';
import { HarnessManager } from '../ai/harness/HarnessManager';
import { OpenRouterClient } from '../ai/providers/OpenRouterClient';
import {
  DecisionModelRuntime,
  type ObservationVector,
} from '../ai/tier2/DecisionModelRuntime';
import { AnimationSystem } from '../assets/AnimationSystem';
import { retargetClipsToSkeleton } from '../assets/AnimationRetargeter';
import { SHARED_HUMANOID_ANIM_LIBRARY } from '../assets/curatedCatalog';
import { loadExternalCatalogManifest } from '../assets/ExternalCatalogLoader';
import { clearGlbCaches, GlbImporter, instantiateFromBuffer, loadAnimationLibrary, loadGlbFromUrl } from '../assets/GlbImporter';
import {
  buildItemVisual,
  buildLootBeacon,
  buildPlayerVisual,
  type BuiltAsset,
} from '../assets/ProceduralBuilder';
import { StudioSceneManager } from '../assets/StudioSceneManager';
import { SoundSynth } from '../audio/SoundSynth';
import { StoragePersistence } from '../backend/StoragePersistence';
import { SupabaseService, type TelemetryEventType } from '../backend/SupabaseService';
import { ATMOSPHERE_PRESETS } from '../core/atmospherePresets';
import { BlueprintRegistry } from '../core/BlueprintRegistry';
import { EcsWorld, type EntityRecord } from '../core/ecs/EcsWorld';
import {
  type AiJobTrace,
  type AnimationLibraryRecord,
  type AnimationState,
  type AtmospherePreset,
  type BlueprintEnvelope,
  type ElementType,
  type GlbImportReport,
  type ItemBlueprint,
  type PbrMaterialSpec,
  type PlayerBlueprint,
  type RigProfileRecord,
  type ScenarioBlueprint,
  type SocketName,
  type Tier2DecisionTelemetry,
} from '../core/schemas';
import { buildSeedCatalog } from '../core/seedCatalog';
import {
  SignalBus,
  type EngineMode,
  type InputDeviceMode,
  type InputPreference,
} from '../core/SignalBus';
import { MultiplayerManager } from '../net/MultiplayerManager';
import { PhysicsWorld, type PhysicsEntityInput } from '../physics/PhysicsWorld';
import { sampleTerrainHeight, sampleZone, type WorldZone } from '../physics/TerrainHeightfield';
import { EventEngine, type ActiveEventState } from '../rules/EventEngine';
import { isHostileFaction, RuleEngine } from '../rules/RuleEngine';
import { AimTelegraph } from '../render/AimTelegraph';
import { RendererBootstrap, type QualityTierSetting } from '../render/RendererBootstrap';
import { SkyOceanEnvironment } from '../render/SkyOceanEnvironment';
import { VfxPool } from '../render/VfxPool';
import { SceneTree } from '../scene/SceneTree';
import { InputMap, type InputStateSnapshot } from './InputMap';

export interface EngineAbilitySlotHud {
  id: string;
  name: string;
  icon: string;
  element: ElementType;
  cooldown: number;
  maxCooldown: number;
  energyCost: number;
  isCraftable: boolean;
  canCraft: boolean;
}

export type RadarBlipKind =
  | 'ally'
  | 'enemy'
  | 'boss'
  | 'mount'
  | 'vehicle'
  | 'loot'
  | 'peer'
  | 'landmark';

export interface RadarBlip {
  id: string;
  dx: number;
  dz: number;
  kind: RadarBlipKind;
  label?: string;
}

export interface RadarState {
  playerYaw: number;
  range: number;
  blips: RadarBlip[];
  landmarks: ScenarioBlueprint['landmarks'];
}

export interface ProjectedCallout {
  id: string;
  text: string;
  color: string;
  isCrit: boolean;
  sx: number;
  sy: number;
  opacity: number;
  scale: number;
}

export interface EngineHudState {
  mode: EngineMode;
  activeWorldId: string;
  activeWorldName: string;
  scenarioId: string;
  possessedEntityId: string | null;
  possessedName: string;
  possessedArchetype: string;
  mountedEntityId: string | null;
  mountedName: string | null;
  mountedKind: 'mount' | 'vehicle' | null;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  altitude: number;
  speed: number;
  zone: WorldZone;
  activeElement: ElementType | null;
  abilities: EngineAbilitySlotHud[];
  inventory: Array<{ itemId: string; name: string; qty: number; itemType: string }>;
  equipped: Array<{ socket: SocketName; itemId: string; name: string }>;
  nearbyMountable: { id: string; name: string; kind: 'mount' | 'vehicle'; distance: number } | null;
  activeEvents: ActiveEventState[];
  atmospherePreset: AtmospherePreset;
  totalKills: number;
  craftedCount: number;
  canRollback: boolean;
  muted: boolean;
  backend: 'webgpu' | 'webgl2';
  qualityTier: 'mobile' | 'desktop';
  fps: number;
  drawCalls: number;
  triangles: number;
  entityCount: number;
  peerCount: number;
  studioBlueprintId: string | null;
  aiBusy: boolean;
  usingDecisionWorker: boolean;
  lastDecision: Tier2DecisionTelemetry | null;
  storageMode: 'indexeddb' | 'memory';
  supabaseConfigured: boolean;
  openRouterConfigured: boolean;
  activeInputDevice: InputDeviceMode;
  inputPreference: InputPreference;
  gamepadName: string | null;
  gamepadConnected: boolean;
  rumbleEnabled: boolean;
  radar: RadarState;
}

export type StudioViewMode = 'inspect' | 'arena';

export interface GlbErrorRecord {
  fileName: string;
  message: string;
  at: number;
}

export interface StudioContextPayload {
  blueprintId?: string;
  selectedPart?: string;
}

interface TelemetryBufferEntry {
  ts: number;
  eventType: TelemetryEventType;
  severity: 'info' | 'warn' | 'error';
  summary: string;
  payload?: Record<string, unknown>;
}

interface EntityVisualSlot {
  asset?: BuiltAsset;
  lootGroup?: THREE.Group;
  blueprintId: string;
  lastRotY: number;
  attachedToParentId?: string | null;
}

interface PendingHotReload {
  jobId: string;
  label: string;
  artifacts: SynthesizedArtifact[];
  resolve: (res: HotReloadApplyResult) => void;
}

const DEFAULT_WORLD_ID = 'world_vale_reinos';
const MAX_TELEMETRY_BUFFER = 120;
const CLOSED_COCKPIT_CLASSES = new Set<string>(['car', 'tank', 'spaceship', 'plane', 'mech']);

const DEFAULT_RIG_PROFILES: RigProfileRecord[] = [
  {
    id: 'humanoid_kaykit',
    name: 'Humanoide KayKit CC0 (54 clips)',
    archetypeFamily: 'humanoid',
    boneAliases: {},
    defaultSockets: ['hand_right_socket', 'hand_left_socket', 'head_socket', 'chest_socket', 'back_socket'],
    description: 'Esqueleto padrão compatível com os 9 heróis e 54 animações compartilhadas CC0.',
    license: 'CC0',
  },
  {
    id: 'humanoid_v1',
    name: 'Humanoide Procedural V1',
    archetypeFamily: 'humanoid',
    boneAliases: {},
    defaultSockets: ['hand_right_socket', 'hand_left_socket', 'head_socket', 'chest_socket', 'back_socket'],
    description: 'Rig articulado nativo com sockets de arma, escudo, capa e aura.',
    license: 'CC0',
  },
  {
    id: 'quadruped_v1',
    name: 'Quadrúpede Montável',
    archetypeFamily: 'quadruped',
    boneAliases: {},
    defaultSockets: ['saddle_socket', 'head_socket'],
    description: 'Rig para cavalos, lobos e criaturas montáveis com galope.',
    license: 'CC0',
  },
  {
    id: 'winged_v1',
    name: 'Alado / Dragão',
    archetypeFamily: 'winged',
    boneAliases: {},
    defaultSockets: ['saddle_socket', 'head_socket'],
    description: 'Rig voador com batimento de asas e cauda articulada.',
    license: 'CC0',
  },
  {
    id: 'vehicle_wheel_v1',
    name: 'Veículo Terrestre',
    archetypeFamily: 'vehicle',
    boneAliases: {},
    defaultSockets: ['pilot_socket'],
    description: 'Rig com rodas esterçáveis e suspensão (carro, moto, tanque).',
    license: 'CC0',
  },
];

const DEFAULT_ANIM_LIBRARIES: AnimationLibraryRecord[] = [
  {
    id: SHARED_HUMANOID_ANIM_LIBRARY.id,
    name: 'KayKit Humanoid Shared Library (54 clips)',
    rigId: SHARED_HUMANOID_ANIM_LIBRARY.rigId,
    glbUrl: SHARED_HUMANOID_ANIM_LIBRARY.glbUrl,
    clips: [...SHARED_HUMANOID_ANIM_LIBRARY.clips],
    stateMapping: {
      idle: 'Idle',
      walk: 'Walking_A',
      run: 'Running_A',
      jump: 'Jump_Full_Short',
      primary_attack: '1H_Melee_Attack_Slice_Horizontal',
      heavy_attack: '2H_Melee_Attack_Spin',
      ranged_shoot: '2H_Ranged_Shoot',
      cast_spell: 'Spellcast_Shoot',
      dodge_dash: 'Dodge_Forward',
      hit_react: 'Hit_A',
      death: 'Death_A',
    },
    rootMotionStripped: true,
    license: 'CC0',
  },
];

function normalizeAngle(a: number): number {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

function getBlueprintRadius(kind: 'player' | 'item', rigPreset: string, scale: number): { radius: number; height: number } {
  if (kind === 'item') {
    if (rigPreset === 'ship_v1') return { radius: 3.4 * scale, height: 5.5 * scale };
    if (rigPreset === 'spaceship_v1') return { radius: 2.3 * scale, height: 2.2 * scale };
    if (rigPreset === 'vehicle_wheel_v1') return { radius: 1.9 * scale, height: 1.6 * scale };
    return { radius: 0.7 * scale, height: 1.1 * scale };
  }
  if (rigPreset === 'winged_v1') return { radius: 2.1 * scale, height: 3.0 * scale };
  if (rigPreset === 'quadruped_v1') return { radius: 1.2 * scale, height: 1.9 * scale };
  if (rigPreset === 'ship_v1') return { radius: 3.2 * scale, height: 5.0 * scale };
  if (rigPreset === 'spaceship_v1') return { radius: 1.8 * scale, height: 2.0 * scale };
  if (rigPreset === 'vehicle_wheel_v1') return { radius: 1.7 * scale, height: 1.5 * scale };
  return { radius: 0.72 * scale, height: 1.95 * scale };
}

function disposeMaterialTextures(mat: THREE.Material): void {
  const std = mat as THREE.MeshStandardMaterial;
  const texSlots: Array<THREE.Texture | null | undefined> = [
    std.map,
    std.normalMap,
    std.roughnessMap,
    std.metalnessMap,
    std.emissiveMap,
    std.aoMap,
    std.bumpMap,
    std.alphaMap,
    std.lightMap,
  ];
  for (const tex of texSlots) {
    if (tex && tex.isTexture) {
      tex.dispose();
    }
  }
}

function disposeObjectTree(root: THREE.Object3D, disposeTextures = false): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (!obj.geometry.userData?.sharedGlb) {
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (disposeTextures) disposeMaterialTextures(m);
        m.dispose();
      }
    }
  });
}

function elementToHex(el: ElementType): string {
  switch (el) {
    case 'fire': return '#fb923c';
    case 'water': return '#38bdf8';
    case 'ice': return '#7dd3fc';
    case 'lightning': return '#22d3ee';
    case 'solar': return '#fbbf24';
    case 'shadow': return '#c084fc';
    case 'arcane': return '#a78bfa';
    case 'physical': return '#f8fafc';
  }
}

function mapAttachmentInput(
  att: { name: string; type: string; textContent?: string; dataUrl?: string },
): AttachmentContext {
  const mime = att.type.toLowerCase();
  if (mime.startsWith('image/') || att.dataUrl?.startsWith('data:image/')) {
    return { name: att.name, kind: 'image', imageDataUrl: att.dataUrl, textContent: att.textContent };
  }
  if (att.name.toLowerCase().endsWith('.glb') || att.name.toLowerCase().endsWith('.gltf')) {
    return { name: att.name, kind: 'glb', textContent: att.textContent };
  }
  if (mime === 'url' || att.textContent?.startsWith('http')) {
    return { name: att.name, kind: 'url', url: att.textContent, textContent: att.textContent };
  }
  return { name: att.name, kind: 'text', textContent: att.textContent };
}

/**
 * Central orchestrator wiring ECS, SceneTree, PhysicsWorld, RuleEngine, EventEngine,
 * Tier 2 Utility AI, InputMap, RendererBootstrap, Procedural 3D Assets, Audio,
 * Multiplayer, Persistence, and Multi-Agent Orchestration into one 60 FPS facade.
 */
export class GameEngine {
  readonly signalBus = new SignalBus();
  readonly registry = new BlueprintRegistry();
  readonly ecs = new EcsWorld();
  readonly sceneTree = new SceneTree('FanyaRoot');
  readonly physics = new PhysicsWorld();
  readonly decisionRuntime = new DecisionModelRuntime(true);
  readonly inputMap = new InputMap();
  readonly renderer = new RendererBootstrap();
  readonly vfx = new VfxPool();
  readonly aimTelegraph = new AimTelegraph();
  readonly animationSystem = new AnimationSystem();
  readonly glbImporter = new GlbImporter();
  readonly studioManager = new StudioSceneManager();
  readonly sound = new SoundSynth();
  readonly storage = new StoragePersistence();
  readonly supabase = new SupabaseService();
  readonly harness = new HarnessManager();
  readonly openRouter = new OpenRouterClient();
  readonly multiplayer: MultiplayerManager;
  readonly ruleEngine: RuleEngine;
  readonly eventEngine: EventEngine;
  readonly orchestrator: OrchestratorAgent;

  private readonly sessionId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  private worldScene = new THREE.Scene();
  private worldCamera = new THREE.PerspectiveCamera(56, 16 / 9, 0.25, 950);
  private env: SkyOceanEnvironment;
  private entityVisuals = new Map<string, EntityVisualSlot>();
  private glbRoots = new Map<string, { root: THREE.Group; animations: THREE.AnimationClip[]; hasSkeleton?: boolean }>();
  private glbUrlLoadInFlight = new Set<string>();
  private sharedHumanoidClips: THREE.AnimationClip[] = [];
  private sharedAnimPreloadStarted = false;
  private peerBeacons = new Map<string, THREE.Group>();
  private activeProjectileIds = new Set<string>();
  private pendingHotReloads: PendingHotReload[] = [];
  private remoteReloadHistory = new Map<string, number[]>();

  private rigProfiles: RigProfileRecord[] = [...DEFAULT_RIG_PROFILES];
  private animationLibraries: AnimationLibraryRecord[] = [...DEFAULT_ANIM_LIBRARIES];
  private telemetryBuffer: TelemetryBufferEntry[] = [];
  private lastGlbError: GlbErrorRecord | null = null;

  // Ability aiming state (MOBA hold/release telegraph)
  private activeAimAbilityId: string | null = null;
  private aimDirX = 0;
  private aimDirZ = -1;
  private aimTargetPoint = new THREE.Vector3();
  private aimRaycaster = new THREE.Raycaster();
  private aimNdc = new THREE.Vector2();
  private aimGroundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // Studio V2 arena state
  private studioViewMode: StudioViewMode = 'inspect';
  private studioArenaPos = new THREE.Vector3(0, 0.04, 0);
  private studioArenaRotY = 0;
  private studioArenaVy = 0;
  private studioArenaDashTimer = 0;
  private studioArenaAnimTimer = 0;
  private studioArenaAnimState: AnimationState = 'idle';
  private studioSelectedPart: string | null = null;
  private studioMountGroup: THREE.Group | null = null;
  private studioDummyGroup: THREE.Group | null = null;
  private studioDummyHitFlash = 0;

  private container: HTMLElement | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private mounted = false;
  private disposed = false;

  private mode: EngineMode = 'hub';
  private studioBlueprintId: string | null = null;
  private currentScenario: ScenarioBlueprint;
  private elapsedSec = 0;
  private lastFrameTs = 0;
  private fpsSamples = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private telemetryTimer = 0;
  private aiTickTimer = 0;
  private aiTelemetryTimer = 0;
  private lastDecisionTelemetry: Tier2DecisionTelemetry | null = null;
  private latestInput: InputStateSnapshot = {
    moveX: 0,
    moveZ: 0,
    jump: false,
    boost: false,
    descend: false,
    attackHeld: false,
    cameraDeltaYaw: 0,
    cameraDeltaPitch: 0,
    wheelDelta: 0,
    rawRightX: 0,
    rawRightY: 0,
    ltValue: 0,
    rtValue: 0,
  };

  // Camera state
  private cameraYaw = 0.0;
  private cameraPitch = 0.34;
  private cameraDistance = 12.5;
  private cameraShake = 0;
  private cameraLookAt = new THREE.Vector3(0, 4, 2);
  private observerPos = new THREE.Vector3(0, 22, 42);
  private observerYaw = 0;
  private observerPitch = -0.32;
  private tmpVecA = new THREE.Vector3();
  private tmpVecB = new THREE.Vector3();
  private tmpProjVec = new THREE.Vector3();
  private studioPointerActive = false;
  private studioLastX = 0;
  private studioLastY = 0;
  private unsubRemoteReload: (() => void) | null = null;
  private unsubRemoteCombat: (() => void) | null = null;
  private replayingRemoteCombat = false;
  private uiActionHandlers: {
    onMenuToggle?: () => void;
    onToggleAiBar?: () => void;
    onToggleTelemetry?: () => void;
  } = {};
  private callouts: Array<{
    id: string;
    text: string;
    color: string;
    isCrit: boolean;
    x: number;
    y: number;
    z: number;
    age: number;
    maxAge: number;
  }> = [];
  private calloutSeq = 0;

  private readonly handleWindowError = (ev: ErrorEvent): void => {
    this.recordTelemetry('client_error', 'error', ev.message || 'Runtime error', {
      filename: ev.filename,
      lineno: ev.lineno,
      colno: ev.colno,
    });
  };

  private readonly handleUnhandledRejection = (ev: PromiseRejectionEvent): void => {
    const msg = ev.reason instanceof Error ? ev.reason.message : String(ev.reason);
    this.recordTelemetry('client_error', 'error', `Unhandled promise rejection: ${msg}`);
  };

  constructor() {
    // 1. Seed catalog synchronously with seed protection so remote peers cannot overwrite base IDs
    this.registry.registerMany(buildSeedCatalog(), { asSeed: true });
    this.openRouter.configure({
      supabasePublishableKey: this.supabase.getConfig().publishableKey,
      getAuthToken: () => this.supabase.getAccessToken(),
    });

    const seedScenario = this.registry.getScenario('sc_vale_coast');
    this.currentScenario = seedScenario ?? {
      id: 'sc_vale_coast',
      name: 'Vale das Montanhas & Porto Real',
      biome: 'valley_coast',
      size: 260,
      gravityMultiplier: 1,
      waterEnabled: true,
      waterConductive: true,
      atmospherePreset: 'golden_sunset',
      terrainSeed: 1337,
      landmarks: [],
    };

    // 2. Wire core gameplay engines
    this.env = new SkyOceanEnvironment(false);
    this.worldScene.name = 'FanyaWorldScene';
    this.worldScene.add(this.env.group);
    this.worldScene.add(this.vfx.group);
    this.worldScene.add(this.aimTelegraph.getObject());
    this.worldScene.fog = this.env.getFog();

    this.eventEngine = new EventEngine(this.ecs, this.registry, this.signalBus, {
      onAtmospherePreset: (preset) => this.setAtmospherePreset(preset),
      onSpawnBlueprint: (bpId, x, y, z) => this.spawnBlueprintAt(bpId, x, y, z),
      onDropReward: (itemId, x, y, z) => {
        this.ruleEngine.spawnLootDrop(itemId, x, y, z, 1);
      },
      onBuffStat: (stat, amount, durationSec) => {
        const hero = this.getPossessedEntity();
        if (hero) this.ruleEngine.applyBuffStat(hero, stat, amount, durationSec);
      },
    });

    this.ruleEngine = new RuleEngine(this.ecs, this.registry, this.signalBus, this.physics, {
      onAtmospherePreset: (preset) => this.setAtmospherePreset(preset),
      onSpawnBlueprint: (bpId, x, y, z) => this.spawnBlueprintAt(bpId, x, y, z),
      onVfxBurst: (kind, element, x, y, z, radius) => {
        this.tmpVecA.set(x, y, z);
        if (kind === 'slash') {
          const hero = this.ecs.possessedEntityId ? this.ecs.getEntity(this.ecs.possessedEntityId) : null;
          this.vfx.spawnSlash(this.tmpVecA, hero?.transform.rotY ?? 0, element);
        } else {
          this.vfx.spawnBurst(this.tmpVecA, element, Math.min(36, Math.round(10 + (radius ?? 3) * 2)));
        }
      },
      onMeteorStrike: (x, y, z, radius, element, count) => {
        this.tmpVecA.set(x, y, z);
        this.vfx.spawnMeteorStrike(this.tmpVecA, radius, elementToHex(element), count);
        this.cameraShake = Math.min(1, this.cameraShake + 0.45);
        this.inputMap.rumble(0.75, 160);
      },
      onLaserBeam: (ox, oy, oz, dx, dy, dz, length, width, element) => {
        this.tmpVecA.set(ox, oy, oz);
        this.tmpVecB.set(dx, dy, dz);
        this.vfx.spawnLaserBeam(this.tmpVecA, this.tmpVecB, length, width, elementToHex(element));
        this.cameraShake = Math.min(1, this.cameraShake + 0.32);
        this.inputMap.rumble(0.55, 120);
      },
      onDashAfterimage: (x, y, z, element) => {
        this.tmpVecA.set(x, y, z);
        this.vfx.spawnDashAfterimage(this.tmpVecA, elementToHex(element));
      },
      onSound: (kind) => {
        if (kind === 'attack') this.sound.playSlash('physical');
        else if (kind === 'hit') this.sound.playHit(false);
        else if (kind === 'heal') this.sound.playPickup();
        else if (kind === 'craft') this.sound.playCraft();
        else if (kind === 'pickup') this.sound.playPickup();
        else if (kind === 'dash') this.sound.playBoost();
        else if (kind === 'projectile') this.sound.playProjectile('lightning');
        else if (kind === 'kill') this.sound.playHit(true);
      },
    });
    this.ruleEngine.setEventEngine(this.eventEngine);

    // Listen to elemental reactions & combat hits for VFX, SFX, hit-shake, rumble, and 3D callouts
    const elementColor = elementToHex;

    this.signalBus.on('damageDealt', (payload) => {
      const target = this.ecs.getEntity(payload.targetId);
      if (target) {
        this.spawnCallout(
          payload.isCrit ? `${Math.round(payload.amount)}!` : `${Math.round(payload.amount)}`,
          payload.isCrit ? '#fbbf24' : elementColor(payload.element),
          payload.isCrit,
          target.transform.x + (((this.calloutSeq % 5) - 2) * 0.25),
          target.transform.y + target.height + 0.55,
          target.transform.z,
          payload.isCrit ? 1.15 : 0.9,
        );
      }
      const heroId = this.ecs.possessedEntityId;
      if (
        target &&
        target.faction === 'enemies' &&
        payload.sourceId === heroId &&
        !this.replayingRemoteCombat &&
        this.multiplayer.getRoomId()
      ) {
        this.multiplayer.broadcastCombatEvent({
          targetBlueprintId: target.blueprintId,
          targetName: target.name,
          amount: Math.min(250, payload.amount),
          element: payload.element,
          x: target.transform.x,
          y: target.transform.y,
          z: target.transform.z,
        });
      }
      if (payload.isCrit && (payload.sourceId === heroId || payload.targetId === heroId)) {
        this.cameraShake = Math.min(1, this.cameraShake + 0.36);
        this.inputMap.rumble(0.8, 160);
      } else if (payload.targetId === heroId) {
        this.cameraShake = Math.min(1, this.cameraShake + 0.18);
        this.inputMap.rumble(0.35, 70);
      } else if (payload.sourceId === heroId) {
        this.inputMap.rumble(0.35, 70);
      }
    });

    this.signalBus.on('elementalReaction', (payload) => {
      this.tmpVecA.set(payload.x, payload.y, payload.z);
      this.vfx.spawnReaction(this.tmpVecA, payload.reaction);
      this.sound.playElementalReaction(payload.reaction);
      const color =
        payload.reaction === 'eletrocucao'
          ? '#22d3ee'
          : payload.reaction === 'estilhacar'
            ? '#7dd3fc'
            : payload.reaction === 'vapor_explosivo'
              ? '#fb923c'
              : '#f43f5e';
      this.spawnCallout(
        `${payload.label} +${Math.round(payload.bonusDamage)}`,
        color,
        true,
        payload.x,
        payload.y + 1.4,
        payload.z,
        1.45,
      );
      this.cameraShake = Math.min(1, this.cameraShake + 0.55);
      this.inputMap.rumble(0.8, 160);
    });

    this.signalBus.on('abilityExecuted', (payload) => {
      if (
        payload.abilityId === 'ab_dragon_breath' ||
        payload.abilityId === 'ab_naval_cannon' ||
        payload.abilityId === 'ab_plasma_lance'
      ) {
        const hero = this.getPossessedEntity();
        if (hero && payload.casterId === hero.id) {
          this.cameraShake = Math.min(1, this.cameraShake + 0.28);
          this.inputMap.rumble(0.5, 110);
        }
      }
    });

    // 3. Wire Multiplayer with validation, seed protection, and rate limiting
    this.multiplayer = new MultiplayerManager(this.signalBus, this.supabase);
    this.unsubRemoteReload = this.multiplayer.onRemoteHotReload((env, senderId, pos) => {
      void this.handleRemoteHotReload(env, senderId, pos);
    });
    this.unsubRemoteCombat = this.multiplayer.onRemoteCombatEvent((evt) => {
      let best: EntityRecord | null = null;
      let bestDistSq = 64; // within 8m
      for (const e of this.ecs.getAllEntities()) {
        if (e.faction !== 'enemies' || !e.stats?.alive) continue;
        const dx = e.transform.x - evt.x;
        const dz = e.transform.z - evt.z;
        const distSq = dx * dx + dz * dz;
        const matchBoost = evt.targetBlueprintId && e.blueprintId === evt.targetBlueprintId ? 0.25 : 1;
        if (distSq * matchBoost < bestDistSq) {
          bestDistSq = distSq * matchBoost;
          best = e;
        }
      }
      if (!best?.stats) return;
      const dmg = Math.max(1, Math.min(250, Math.round(evt.amount)));
      this.replayingRemoteCombat = true;
      try {
        best.stats.hp = Math.max(0, best.stats.hp - dmg);
        best.elemental.hitFlash = 0.24;
        this.tmpVecA.set(best.transform.x, best.transform.y + best.height * 0.55, best.transform.z);
        this.vfx.spawnBurst(this.tmpVecA, evt.element, 12);
        this.spawnCallout(
          `+${dmg} Co-op`,
          elementColor(evt.element),
          false,
          best.transform.x,
          best.transform.y + best.height + 0.65,
          best.transform.z,
          0.95,
        );
        if (best.stats.hp <= 0) {
          best.stats.alive = false;
          best.stats.respawnTimer = 14;
          this.ecs.worldLore.totalKills += 1;
          this.sound.playHit(true);
        }
      } finally {
        this.replayingRemoteCombat = false;
      }
    });

    // 4. Wire Multi-Agent Orchestrator with atomic frame-barrier hot-reload
    this.orchestrator = new OrchestratorAgent({
      registry: this.registry,
      signalBus: this.signalBus,
      harness: this.harness,
      openRouter: this.openRouter,
      onApplyArtifact: (artifacts, trace) => this.enqueueHotReload(trace.id, trace.prompt.slice(0, 42), artifacts),
      onSaveSkill: async (skill) => {
        await this.storage.saveSkill(skill);
        void this.supabase.saveSkill(skill);
      },
    });

    // 5. Wire InputMap callbacks
    this.inputMap.setCallbacks({
      isGameplayActive: () => this.mode === 'play' || this.mode === 'observer',
      isStudioActive: () => this.mode === 'studio',
      onAttack: () => {
        this.sound.unlock();
        if (this.mode === 'play') this.triggerPrimaryAttack();
      },
      onAbilitySlot: (idx) => {
        this.sound.unlock();
        if (this.mode === 'play') this.triggerAbilitySlot(idx);
      },
      onAbilityAimStart: (idx) => {
        this.sound.unlock();
        if (this.mode === 'play') {
          const hero = this.getPossessedEntity();
          const abId = hero ? this.ruleEngine.getEffectiveAbilityIds(hero)[idx] : undefined;
          if (abId) this.startAbilityAim(abId);
        }
      },
      onAbilityAimRelease: (idx) => {
        if (this.mode === 'play') {
          if (this.activeAimAbilityId) this.releaseAbilityAim();
          else this.triggerAbilitySlot(idx);
        } else {
          this.cancelAbilityAim();
        }
      },
      onAbilityAimCancel: () => {
        this.cancelAbilityAim();
      },
      onDashSpecial: () => {
        this.sound.unlock();
        if (this.mode === 'play') this.triggerDashSpecial();
      },
      onMountToggle: () => {
        this.sound.unlock();
        if (this.mode === 'play') this.toggleMountNearby();
      },
      onPossessNext: () => {
        this.sound.unlock();
        if (this.mode === 'play') this.possessNextPlayer();
      },
      onCraft: () => {
        this.sound.unlock();
        if (this.mode === 'play') this.triggerCraft();
      },
      onObserverToggle: () => {
        this.sound.unlock();
        if (this.mode === 'play' || this.mode === 'observer') this.toggleObserverMode();
      },
      onCameraReset: () => {
        if (this.mode === 'play') this.resetCameraBehindHero();
      },
      onMenuToggle: () => {
        this.uiActionHandlers.onMenuToggle?.();
      },
      onToggleAiBar: () => {
        this.uiActionHandlers.onToggleAiBar?.();
      },
      onToggleTelemetry: () => {
        this.uiActionHandlers.onToggleTelemetry?.();
      },
      onInputDeviceChange: (info) => {
        this.signalBus.emit('inputDeviceChanged', info);
      },
    });
  }

  async mount(container: HTMLElement): Promise<void> {
    if (this.mounted) return;
    this.disposed = false;
    this.container = container;

    await this.renderer.init(container);
    const isMobile = this.renderer.getQualityTier() === 'mobile';
    if (isMobile) {
      this.worldScene.remove(this.env.group);
      this.env.dispose();
      this.env = new SkyOceanEnvironment(true);
      this.worldScene.add(this.env.group);
      this.worldScene.fog = this.env.getFog();
    }

    const w = Math.max(1, container.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, container.clientHeight || window.innerHeight || 720);
    this.worldCamera.aspect = w / h;
    this.worldCamera.updateProjectionMatrix();
    this.studioManager.resize(w / h);

    this.inputMap.attach(container);
    this.attachStudioPointerHandlers(container);
    if (typeof window !== 'undefined') {
      window.addEventListener('error', this.handleWindowError);
      window.addEventListener('unhandledrejection', this.handleUnhandledRejection);
    }

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nw = Math.max(1, Math.floor(entry.contentRect.width));
        const nh = Math.max(1, Math.floor(entry.contentRect.height));
        this.renderer.resize(nw, nh);
        this.worldCamera.aspect = nw / nh;
        this.worldCamera.updateProjectionMatrix();
        this.studioManager.resize(nw / nh);
      }
    });
    this.resizeObserver.observe(container);

    // Load live world immediately behind the Hub overlay (cinematic orbit on frame 1!)
    this.loadWorld(DEFAULT_WORLD_ID);

    // Hydrate persisted forks, GLBs, shared animations, and RSI skills asynchronously without blocking frame 1
    void this.preloadSharedAnimations();
    void this.hydratePersistenceBackground();

    this.mounted = true;
    this.lastFrameTs = performance.now();
    this.scheduleNextFrame();
  }

  private async preloadSharedAnimations(): Promise<void> {
    if (this.sharedAnimPreloadStarted) return;
    this.sharedAnimPreloadStarted = true;
    try {
      const clips = await loadAnimationLibrary(SHARED_HUMANOID_ANIM_LIBRARY.glbUrl);
      if (this.disposed || clips.length === 0) return;
      this.sharedHumanoidClips = clips;

      // Retarget any already-loaded skeletal GLBs that had no embedded clips
      for (const [bpId, entry] of this.glbRoots.entries()) {
        if (entry.hasSkeleton && entry.animations.length === 0) {
          entry.animations = retargetClipsToSkeleton(clips, entry.root);
          for (const e of this.ecs.getAllEntities()) {
            if (e.blueprintId === bpId) e.dirtyVisual = true;
          }
        }
      }
    } catch {
      // Offline / missing file gracefully stays on procedural animation fallback
    }
  }

  private async ensureGlbUrlLoaded(url: string, blueprintId: string): Promise<void> {
    if (!url || this.glbRoots.has(blueprintId) || this.glbUrlLoadInFlight.has(blueprintId)) return;
    this.glbUrlLoadInFlight.add(blueprintId);
    try {
      const loaded = await loadGlbFromUrl(url);
      if (this.disposed) {
        disposeObjectTree(loaded.root, true);
        return;
      }
      let animations = loaded.animations;
      if (loaded.hasSkeleton && animations.length === 0 && this.sharedHumanoidClips.length > 0) {
        animations = retargetClipsToSkeleton(this.sharedHumanoidClips, loaded.root);
      }
      this.glbRoots.set(blueprintId, {
        root: loaded.root,
        animations,
        hasSkeleton: loaded.hasSkeleton,
      });
      for (const e of this.ecs.getAllEntities()) {
        if (e.blueprintId === blueprintId) e.dirtyVisual = true;
      }
    } catch (err) {
      this.recordTelemetry('client_error', 'warn', `GLB URL fallback: ${url}`, {
        blueprintId,
        error: err instanceof Error ? err.message : String(err),
      }, false);
    } finally {
      this.glbUrlLoadInFlight.delete(blueprintId);
    }
  }

  private async hydratePersistenceBackground(): Promise<void> {
    try {
      const [savedBlueprints, savedGlbs, savedSkills] = await Promise.all([
        this.storage.loadBlueprints(),
        this.storage.loadAllGlbBuffers(),
        this.storage.loadSkills(),
      ]);

      if (this.disposed) return;

      for (const { id, buffer } of savedGlbs) {
        this.registry.storeGlbBuffer(id, buffer);
        try {
          const inst = await instantiateFromBuffer(buffer);
          if (this.disposed) {
            disposeObjectTree(inst.root, true);
          } else {
            const prev = this.glbRoots.get(id);
            if (prev) disposeObjectTree(prev.root, true);
            this.glbRoots.set(id, { root: inst.root, animations: inst.animations, hasSkeleton: inst.hasSkeleton });
          }
        } catch {
          // Ignore corrupted cached GLB buffer
        }
      }

      if (savedBlueprints.length > 0) {
        for (const bp of savedBlueprints) {
          try {
            this.registry.register(bp);
          } catch {
            // Skip invalid cached blueprint
          }
        }
      }

      if (savedSkills.length > 0) {
        this.harness.loadSavedSkills(savedSkills);
      }

      // Optional external assets-catalog manifest (generated locally via pnpm sync:catalog)
      void loadExternalCatalogManifest().then((externalBlueprints) => {
        if (this.disposed || externalBlueprints.length === 0) return;
        for (const bp of externalBlueprints) {
          if (this.registry.get(bp.id)) continue;
          try {
            this.registry.register(bp);
          } catch {
            // Skip invalid external catalog blueprint
          }
        }
      });

      // Opportunistic cloud sync if Supabase env vars are configured
      if (this.supabase.isConfigured()) {
        const validKinds = new Set<string>(['player', 'item', 'ability', 'event', 'scenario', 'world']);
        void this.supabase.syncBlueprints(this.registry, {
          validateRemote: async (bp) => {
            if (!validKinds.has(bp.kind) || this.registry.isSeedId(bp.id)) return false;
            const res = await this.orchestrator.validator.audit(
              bp.kind as ValidatorTargetKind,
              bp.payload,
              { useLlmAudit: false },
            );
            return res.approved;
          },
        });
        void this.supabase.loadSkills().then((remote) => {
          if (remote.length > 0 && !this.disposed) this.harness.loadSavedSkills(remote);
        });
        void this.supabase.loadRigProfiles().then((profiles) => {
          if (profiles.length > 0 && !this.disposed) this.rigProfiles = profiles;
        });
        void this.supabase.loadAnimationLibraries().then((libs) => {
          if (libs.length > 0 && !this.disposed) this.animationLibraries = libs;
        });
      }
    } catch {
      // Offline / local fallback remains fully operational
    }
  }

  private readonly onStudioPointerDown = (e: PointerEvent): void => {
    if (this.mode !== 'studio') return;
    this.studioPointerActive = true;
    this.studioLastX = e.clientX;
    this.studioLastY = e.clientY;
  };

  private readonly onStudioPointerMove = (e: PointerEvent): void => {
    if (this.mode !== 'studio' || !this.studioPointerActive) return;
    const dx = e.clientX - this.studioLastX;
    const dy = e.clientY - this.studioLastY;
    this.studioLastX = e.clientX;
    this.studioLastY = e.clientY;
    this.studioManager.orbit(dx, dy);
  };

  private readonly onStudioPointerUp = (): void => {
    this.studioPointerActive = false;
  };

  private attachStudioPointerHandlers(el: HTMLElement): void {
    el.addEventListener('pointerdown', this.onStudioPointerDown);
    el.addEventListener('pointermove', this.onStudioPointerMove);
    el.addEventListener('pointerup', this.onStudioPointerUp);
    el.addEventListener('pointercancel', this.onStudioPointerUp);
  }

  private detachStudioPointerHandlers(): void {
    if (!this.container) return;
    this.container.removeEventListener('pointerdown', this.onStudioPointerDown);
    this.container.removeEventListener('pointermove', this.onStudioPointerMove);
    this.container.removeEventListener('pointerup', this.onStudioPointerUp);
    this.container.removeEventListener('pointercancel', this.onStudioPointerUp);
  }

  dispose(): void {
    this.disposed = true;
    this.mounted = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.detachStudioPointerHandlers();
    this.inputMap.detach();
    if (typeof window !== 'undefined') {
      window.removeEventListener('error', this.handleWindowError);
      window.removeEventListener('unhandledrejection', this.handleUnhandledRejection);
    }
    this.unsubRemoteReload?.();
    this.unsubRemoteReload = null;
    this.unsubRemoteCombat?.();
    this.unsubRemoteCombat = null;

    this.clearVisuals();
    this.clearPeerBeacons();
    this.clearStudioArenaProps();
    for (const entry of this.glbRoots.values()) {
      disposeObjectTree(entry.root, true);
    }
    this.glbRoots.clear();
    clearGlbCaches();
    this.aimTelegraph.dispose();
    this.vfx.dispose();
    this.env.dispose();
    this.studioManager.dispose();
    this.decisionRuntime.dispose();
    this.multiplayer.dispose();
    this.sound.dispose();
    this.renderer.dispose();
    this.container = null;
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame((ts) => this.tickFrame(ts));
  }

  private tickFrame(nowMs: number): void {
    if (this.disposed) return;
    const rawDt = Math.max(0, Math.min(0.05, (nowMs - this.lastFrameTs) / 1000 || 1 / 60));
    this.lastFrameTs = nowMs;
    this.elapsedSec += rawDt;

    // 1. Atomic hot-reload barrier before simulation/render
    if (this.pendingHotReloads.length > 0) {
      this.flushHotReloadBarrier();
    }

    // 2. FPS rolling calculation
    this.fpsAccum += rawDt;
    this.fpsSamples++;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = Math.round(this.fpsSamples / this.fpsAccum);
      this.fpsSamples = 0;
      this.fpsAccum = 0;
    }

    // 3. Drain user inputs (including Gamepad/Anbernic/Steam Deck polling)
    this.latestInput = this.inputMap.consumeState(rawDt);
    this.cameraShake = Math.max(0, this.cameraShake - rawDt * 3.8);

    // Update floating 3D combat callouts
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      this.callouts[i].age += rawDt;
      if (this.callouts[i].age >= this.callouts[i].maxAge) {
        this.callouts.splice(i, 1);
      }
    }

    if (this.mode === 'studio') {
      if (Math.abs(this.latestInput.wheelDelta) > 0.001) {
        this.studioManager.zoom(this.latestInput.wheelDelta * 120);
      }
      if (this.studioViewMode === 'arena') {
        this.stepStudioArena(rawDt);
      } else {
        // Gamepad stick orbit & trigger zoom inside Studio inspect mode
        const orbX = Math.abs(this.latestInput.rawRightX) > 0.04 ? this.latestInput.rawRightX : this.latestInput.moveX;
        const orbY = Math.abs(this.latestInput.rawRightY) > 0.04 ? this.latestInput.rawRightY : this.latestInput.moveZ;
        if (Math.abs(orbX) > 0.04 || Math.abs(orbY) > 0.04) {
          this.studioManager.orbit(orbX * 260 * rawDt, orbY * 195 * rawDt);
        }
      }
      const triggerZoom = this.latestInput.ltValue - this.latestInput.rtValue;
      if (Math.abs(triggerZoom) > 0.08) {
        this.studioManager.zoom(triggerZoom * 240 * rawDt);
      }
      if (this.studioDummyHitFlash > 0 && this.studioDummyGroup) {
        this.studioDummyHitFlash = Math.max(0, this.studioDummyHitFlash - rawDt * 4);
        this.studioDummyGroup.rotation.z = Math.sin(this.studioDummyHitFlash * 22) * 0.16;
      }
      this.studioManager.update(rawDt, this.elapsedSec);
      this.renderer.renderActiveScene(this.studioManager.scene, this.studioManager.camera);
      this.scheduleNextFrame();
      return;
    }

    // Update active MOBA ability aim telegraph while holding aim
    if (this.activeAimAbilityId) {
      this.updateAbilityAim();
    }

    // 4. Camera orbit & zoom updates
    this.updateCameraAngles(rawDt);

    // 5. Tier 2 Utility AI background worker scheduling (~5.5 Hz)
    this.aiTickTimer += rawDt;
    if (this.aiTickTimer >= 0.18) {
      this.aiTickTimer = 0;
      this.scheduleTier2AiBatch();
    }

    // 6. RuleEngine cooldown/regen/elemental tick
    this.ruleEngine.tick(rawDt, this.currentScenario);

    // 7. Continuous Physics step (fixed 1/60s, clamped dt <= 0.05s)
    const physRes = this.physics.step(
      this.ecs,
      rawDt,
      this.currentScenario,
      (entity) => this.buildPhysicsInputForEntity(entity),
      (hit) => this.ruleEngine.handleProjectileHit(hit, this.currentScenario),
    );
    if (physRes.boostedEntityIds.length > 0) {
      this.sound.playBoost();
    }

    // 8. Automatic loot pickup & SceneTree tick & AI combat execution
    const possessed = this.getPossessedEntity();
    if (possessed && this.mode === 'play') {
      const pickupAnchor = possessed.mount?.ridingId
        ? this.ecs.getEntity(possessed.mount.ridingId) ?? possessed
        : possessed;
      this.ruleEngine.pickupNearbyLoot(possessed, 3.0 + pickupAnchor.radius * 0.5);
    }
    this.executeAiActions(rawDt);
    this.sceneTree.stepProcess(rawDt);

    // 9. Layer 6 EventEngine tick
    this.eventEngine.update(rawDt, possessed);

    // 10. Sync 3D visuals, animations, VFX, projectiles, and multiplayer peers
    this.syncEntityVisuals(rawDt);
    this.syncProjectiles();
    this.syncPeerBeacons();
    this.vfx.update(rawDt);
    this.updateCameraTransform(rawDt, possessed);

    const activeAlt = possessed
      ? Math.max(possessed.transform.y, this.worldCamera.position.y * 0.65)
      : this.worldCamera.position.y;
    this.env.update(this.elapsedSec, rawDt, this.ecs.atmosphere, this.worldCamera.position, activeAlt);

    // 11. Render frame
    this.renderer.renderActiveScene(this.worldScene, this.worldCamera);

    // 12. Broadcast multiplayer state (throttled internally inside MultiplayerManager)
    if (possessed && this.multiplayer.getRoomId()) {
      const anchor = possessed.mount?.ridingId
        ? this.ecs.getEntity(possessed.mount.ridingId) ?? possessed
        : possessed;
      this.multiplayer.broadcastState({
        possessedEntityId: possessed.id,
        possessedName: possessed.name,
        x: anchor.transform.x,
        y: anchor.transform.y,
        z: anchor.transform.z,
        rotY: anchor.transform.rotY,
        animState: anchor.animState,
      });
    }

    // 13. Throttled telemetry & AI inspector updates
    this.telemetryTimer += rawDt;
    if (this.telemetryTimer >= 0.25) {
      this.telemetryTimer = 0;
      const stats = this.renderer.getStats();
      const zone = possessed
        ? sampleZone(
            this.currentScenario.id,
            possessed.transform.x,
            possessed.transform.y,
            possessed.transform.z,
            this.ecs.worldLore.physics.waterLevel,
            this.ecs.worldLore.physics.spaceAltitude,
          )
        : 'land';
      this.signalBus.emit('telemetryTick', {
        fps: this.currentFps,
        frameTimeMs: Number((rawDt * 1000).toFixed(2)),
        drawCalls: stats.drawCalls,
        triangles: stats.triangles,
        entityCount: this.ecs.size,
        backend: this.renderer.getBackend(),
        qualityTier: this.renderer.getQualityTier(),
        activeWorldId: this.ecs.worldLore.worldId,
        possessedEntityId: possessed?.id ?? null,
        mountedEntityId: possessed?.mount?.ridingId ?? null,
        altitude: possessed ? Number(possessed.transform.y.toFixed(1)) : 0,
        zone,
      });
    }

    this.aiTelemetryTimer += rawDt;
    if (this.aiTelemetryTimer >= 0.55) {
      this.aiTelemetryTimer = 0;
      this.emitNearestAiDecisionTelemetry(possessed);
    }

    this.scheduleNextFrame();
  }

  private clearVisuals(): void {
    for (const slot of this.entityVisuals.values()) {
      if (slot.asset) {
        this.worldScene.remove(slot.asset.root);
        slot.asset.dispose();
      }
      if (slot.lootGroup) {
        this.worldScene.remove(slot.lootGroup);
        disposeObjectTree(slot.lootGroup);
      }
    }
    this.entityVisuals.clear();
    for (const id of this.activeProjectileIds) {
      this.vfx.removeProjectileMesh(id);
    }
    this.activeProjectileIds.clear();
  }

  private clearPeerBeacons(): void {
    for (const g of this.peerBeacons.values()) {
      this.worldScene.remove(g);
      disposeObjectTree(g);
    }
    this.peerBeacons.clear();
  }

  loadWorld(worldId: string): void {
    const worldBp = this.registry.getWorld(worldId) ?? this.registry.getWorld(DEFAULT_WORLD_ID);
    if (!worldBp) return;

    const scenarioBp = this.registry.getScenario(worldBp.scenarioId) ?? this.currentScenario;
    this.currentScenario = scenarioBp;

    this.clearVisuals();
    this.vfx.clear();
    this.physics.reset();
    this.ruleEngine.clearBuffs();
    this.ecs.clear();
    this.ecs.clearSnapshots();
    this.remoteReloadHistory.clear();
    this.cancelAbilityAim();
    this.callouts = [];
    this.cameraShake = 0;
    this.decisionRuntime.clearCache();

    this.ecs.worldLore = {
      worldId: worldBp.id,
      worldName: worldBp.name,
      scenarioId: scenarioBp.id,
      lore: worldBp.lore,
      physics: structuredClone(worldBp.physics),
      factionsReputation: structuredClone(worldBp.factionsReputation),
      killsByBlueprint: {},
      totalKills: 0,
      craftedCount: 0,
      history: [`Mundo carregado: ${worldBp.name}`],
    };
    this.ecs.atmosphere = structuredClone(worldBp.atmosphere);

    // Build stylized biome + ocean + sky + orbital planet/station
    this.env.buildScenario(scenarioBp, this.ecs.atmosphere);
    this.worldScene.fog = this.env.getFog();
    this.renderer.updateProceduralIBL(
      this.ecs.atmosphere.skyZenith,
      this.ecs.atmosphere.skyHorizon,
      this.ecs.atmosphere.sunColor,
    );

    // Sync boost pads between visual track and physics engine
    const envPads = this.env.getBoostPads();
    if (envPads.length > 0) {
      this.physics.setBoostPads(
        envPads.map((p) => ({
          x: p.x,
          z: p.z,
          radius: p.radius,
          boostSpeed: 48,
          dirX: p.dirX,
          dirZ: p.dirZ,
        })),
      );
    } else {
      this.physics.configureForScenario(scenarioBp);
    }

    // Spawn all entities from World blueprint
    let possessTargetId: string | null = null;
    for (const entry of worldBp.spawns) {
      const entityId = this.spawnBlueprintAt(
        entry.blueprintId,
        entry.position[0],
        entry.position[1],
        entry.position[2],
        {
          rotationY: entry.rotationY,
          factionOverride: entry.factionOverride,
          patrolRadius: entry.patrolRadius,
        },
      );
      if (entityId && entry.possessOnLoad) {
        possessTargetId = entityId;
      }
    }

    // Possess hero (or board vehicle if possessOnLoad points to a vehicle!)
    if (possessTargetId) {
      const ent = this.ecs.getEntity(possessTargetId);
      if (ent?.kind === 'item' && ent.mount?.isVehicle) {
        const hero = this.ecs.getPlayers().find((p) => p.faction === 'allies') ?? this.ecs.getPlayers()[0];
        if (hero) {
          this.possessPlayer(hero.id);
          this.mountEntity(hero, ent);
        }
      } else if (ent?.kind === 'player') {
        this.possessPlayer(ent.id);
      }
    } else {
      const firstAlly = this.ecs.getPlayers().find((p) => p.faction === 'allies') ?? this.ecs.getPlayers()[0];
      if (firstAlly) this.possessPlayer(firstAlly.id);
    }

    // Load Layer 6 Events
    this.eventEngine.loadWorldEvents(worldBp.eventIds);

    // Sync initial visual positions & camera
    const hero = this.getPossessedEntity();
    if (hero) {
      this.cameraYaw = normalizeAngle(hero.transform.rotY + Math.PI);
      this.cameraLookAt.set(hero.transform.x, hero.transform.y + 1.8, hero.transform.z);
    }

    this.signalBus.emit('atmosphereChanged', structuredClone(this.ecs.atmosphere));
    this.signalBus.emit('worldLoaded', {
      worldId: worldBp.id,
      worldName: worldBp.name,
      scenarioId: scenarioBp.id,
      entityCount: this.ecs.size,
    });
  }

  private spawnBlueprintAt(
    blueprintId: string,
    x: number,
    y: number,
    z: number,
    opts?: { rotationY?: number; factionOverride?: PlayerBlueprint['faction']; patrolRadius?: number },
  ): string | null {
    const env = this.registry.get(blueprintId);
    if (!env) return null;

    if (env.kind === 'player') {
      const bp = this.registry.getPlayer(blueprintId);
      if (!bp) return null;
      const groundY =
        this.currentScenario.id === 'sc_orbital_sector' || bp.canFly || y > this.ecs.worldLore.physics.spaceAltitude - 6
          ? y
          : Math.max(y, sampleTerrainHeight(this.currentScenario.id, x, z));
      const { radius, height } = getBlueprintRadius('player', bp.rigPreset, bp.scale);
      const id = this.ecs.nextId('pl');
      const equipped: Partial<Record<SocketName, string>> = {};
      let equipHpBonus = 0;
      for (const itemId of bp.equippedItemIds) {
        const it = this.registry.getItem(itemId);
        if (it?.socket) {
          equipped[it.socket] = itemId;
          equipHpBonus += it.modifiers.maxHpBonus;
        }
      }
      const initialMaxHp = Math.min(5000, Math.max(10, bp.stats.maxHp + equipHpBonus));

      const entity: EntityRecord = {
        id,
        name: bp.name,
        blueprintId: bp.id,
        kind: 'player',
        faction: opts?.factionOverride ?? bp.faction,
        archetype: bp.archetype,
        canFly: bp.canFly,
        transform: { x, y: groundY, z, rotX: 0, rotY: opts?.rotationY ?? 0, rotZ: 0, scale: bp.scale },
        velocity: { vx: 0, vy: 0, vz: 0, onGround: !bp.canFly, inWater: false },
        radius,
        height,
        animState: bp.canFly ? 'fly' : 'idle',
        animTimer: 0,
        stats: {
          hp: initialMaxHp,
          maxHp: initialMaxHp,
          energy: bp.stats.maxEnergy,
          maxEnergy: bp.stats.maxEnergy,
          attack: bp.stats.attack,
          defense: bp.stats.defense,
          speed: bp.stats.speed,
          alive: true,
          respawnTimer: 0,
        },
        inventory: {
          items: bp.equippedItemIds.map((itemId) => ({ itemId, qty: 1 })),
          equipped,
          abilityIds: [...bp.abilityIds],
          cooldowns: {},
        },
        controller: {
          mode: 'ai',
          patrolOriginX: x,
          patrolOriginZ: z,
          patrolRadius: opts?.patrolRadius ?? 14,
          patrolAngle: (x * 0.13 + z * 0.07) % (Math.PI * 2),
          attackCooldown: 0.4,
        },
        mount: {
          riderId: null,
          ridingId: null,
          mountable: bp.mountable,
          isVehicle: false,
          seatSocket: 'saddle_socket',
          maxSpeed: bp.stats.speed,
        },
        elemental: { element: null, remainingSec: 0, hitFlash: 0 },
        decision: {
          spec: structuredClone(bp.decisionModel),
          currentAction: 'patrol',
          targetId: null,
          scores: [],
          lastLatencyMs: 0,
        },
        dropItemIds: [...bp.dropItemIds],
        parentEntityId: null,
        autoDestroyWithParent: false,
        dirtyVisual: true,
        dirtyMaterial: false,
      };
      this.ecs.addEntity(entity);
      this.signalBus.emit('entitySpawned', { entityId: id, blueprintId: bp.id, name: bp.name, kind: 'player' });
      return id;
    }

    if (env.kind === 'item') {
      const bp = this.registry.getItem(blueprintId);
      if (!bp) return null;

      if (bp.itemType === 'vehicle') {
        const groundY =
          this.currentScenario.id === 'sc_orbital_sector' || bp.vehicleClass === 'spaceship'
            ? Math.max(y, sampleTerrainHeight(this.currentScenario.id, x, z) + 0.5)
            : bp.vehicleClass === 'ship'
              ? this.ecs.worldLore.physics.waterLevel + 0.25
              : Math.max(y, sampleTerrainHeight(this.currentScenario.id, x, z));
        const { radius, height } = getBlueprintRadius('item', bp.rigPreset, bp.scale);
        const id = this.ecs.nextId('veh');
        const entity: EntityRecord = {
          id,
          name: bp.name,
          blueprintId: bp.id,
          kind: 'item',
          faction: 'neutral',
          archetype: bp.vehicleClass ?? 'vehicle',
          canFly: bp.vehicleClass === 'spaceship',
          transform: { x, y: groundY, z, rotX: 0, rotY: opts?.rotationY ?? 0, rotZ: 0, scale: bp.scale },
          velocity: { vx: 0, vy: 0, vz: 0, onGround: bp.vehicleClass === 'car', inWater: bp.vehicleClass === 'ship' },
          radius,
          height,
          animState: 'idle',
          animTimer: 0,
          mount: {
            riderId: null,
            ridingId: null,
            mountable: true,
            isVehicle: true,
            vehicleClass:
              bp.vehicleClass === 'ship' || bp.vehicleClass === 'spaceship' || bp.vehicleClass === 'car'
                ? bp.vehicleClass
                : bp.vehicleClass === 'plane'
                  ? 'spaceship'
                  : 'car',
            seatSocket: bp.socket ?? 'pilot_socket',
            maxSpeed: bp.maxSpeed,
          },
          elemental: { element: null, remainingSec: 0, hitFlash: 0 },
          dropItemIds: [],
          vehicleItem: structuredClone(bp),
          parentEntityId: null,
          autoDestroyWithParent: false,
          dirtyVisual: true,
          dirtyMaterial: false,
        };
        this.ecs.addEntity(entity);
        this.signalBus.emit('entitySpawned', { entityId: id, blueprintId: bp.id, name: bp.name, kind: 'item' });
        return id;
      }

      // Non-vehicle resource/weapon/consumable spawned in world as collectible glowing loot beacon
      const loot = this.ruleEngine.spawnLootDrop(bp.id, x, y, z, 1);
      return loot?.id ?? null;
    }

    return null;
  }

  spawnBlueprint(blueprintId: string, offsetForward = true): string | null {
    const hero = this.getPossessedEntity();
    let x = 0;
    let y = 3.5;
    let z = 0;
    if (hero) {
      const anchor = hero.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) ?? hero : hero;
      const dist = offsetForward ? 5.5 : 0;
      x = anchor.transform.x + Math.sin(anchor.transform.rotY) * dist;
      z = anchor.transform.z + Math.cos(anchor.transform.rotY) * dist;
      y = anchor.transform.y + 0.5;
    }
    const id = this.spawnBlueprintAt(blueprintId, x, y, z);
    if (id) {
      const ent = this.ecs.getEntity(id);
      if (ent) {
        this.tmpVecA.set(ent.transform.x, ent.transform.y, ent.transform.z);
        this.vfx.spawnHotReloadRing(this.tmpVecA, '#22d3ee');
      }
      this.sound.playHotReload();
    }
    return id;
  }

  setMode(mode: EngineMode): void {
    const previous = this.mode;
    if (previous === mode) return;
    this.mode = mode;
    if (mode === 'observer') {
      const hero = this.getPossessedEntity();
      if (hero) {
        this.observerPos.set(hero.transform.x + 12, hero.transform.y + 12, hero.transform.z + 18);
        this.observerYaw = Math.atan2(hero.transform.x - this.observerPos.x, hero.transform.z - this.observerPos.z);
        this.observerPitch = -0.35;
      }
    }
    this.signalBus.emit('modeChanged', { mode, previous });
    this.signalBus.emit('studioStateChanged', { blueprintId: this.studioBlueprintId, mode });
  }

  getMode(): EngineMode {
    return this.mode;
  }

  toggleObserverMode(): void {
    this.setMode(this.mode === 'observer' ? 'play' : 'observer');
  }

  getPossessedEntity(): EntityRecord | null {
    return this.ecs.possessedEntityId ? this.ecs.getEntity(this.ecs.possessedEntityId) ?? null : null;
  }

  possessPlayer(entityId: string): boolean {
    const next = this.ecs.getEntity(entityId);
    if (!next || next.kind !== 'player') return false;
    const prevId = this.ecs.possessedEntityId;
    if (prevId && prevId !== entityId) {
      const prev = this.ecs.getEntity(prevId);
      if (prev?.mount?.ridingId) {
        const mount = this.ecs.getEntity(prev.mount.ridingId);
        if (mount?.mount) {
          mount.mount.riderId = null;
          if (mount.controller) {
            mount.controller.mode = mount.kind === 'player' ? 'ai' : 'parked';
          }
        }
        prev.mount.ridingId = null;
      }
      if (prev?.controller) prev.controller.mode = 'ai';
    }
    this.ecs.possessedEntityId = entityId;
    if (next.controller) next.controller.mode = 'human';
    this.signalBus.emit('playerPossessed', {
      entityId: next.id,
      previousEntityId: prevId,
      name: next.name,
    });
    return true;
  }

  possessNextPlayer(): boolean {
    const players = this.ecs.getPlayers().filter((p) => !p.stats || p.stats.alive);
    if (players.length === 0) return false;
    const currIdx = players.findIndex((p) => p.id === this.ecs.possessedEntityId);
    const next = players[(currIdx + 1) % players.length];
    return this.possessPlayer(next.id);
  }

  getNearbyMountable(): { id: string; name: string; kind: 'mount' | 'vehicle'; distance: number } | null {
    const hero = this.getPossessedEntity();
    if (!hero || hero.mount?.ridingId) return null;

    let best: { id: string; name: string; kind: 'mount' | 'vehicle'; distance: number } | null = null;
    let bestDist = 7.5;

    for (const candidate of this.ecs.getMountables()) {
      if (candidate.id === hero.id) continue;
      if (candidate.stats && !candidate.stats.alive) continue;
      if (candidate.mount?.riderId) continue;
      const dist = Math.hypot(
        candidate.transform.x - hero.transform.x,
        candidate.transform.y - hero.transform.y,
        candidate.transform.z - hero.transform.z,
      );
      if (dist < bestDist) {
        bestDist = dist;
        best = {
          id: candidate.id,
          name: candidate.name,
          kind: candidate.mount?.isVehicle ? 'vehicle' : 'mount',
          distance: Number(dist.toFixed(1)),
        };
      }
    }
    return best;
  }

  private mountEntity(rider: EntityRecord, target: EntityRecord): boolean {
    if (!rider.mount || !target.mount) return false;
    rider.mount.ridingId = target.id;
    target.mount.riderId = rider.id;
    if (target.controller) target.controller.mode = 'human';
    this.sound.playMount();
    this.inputMap.rumble(0.4, 90);
    this.signalBus.emit('playerMounted', {
      riderId: rider.id,
      targetId: target.id,
      targetName: target.name,
      targetKind: target.mount.isVehicle ? 'vehicle' : 'mount',
      socket: target.mount.seatSocket,
    });
    return true;
  }

  toggleMountNearby(): boolean {
    const hero = this.getPossessedEntity();
    if (!hero || !hero.mount) return false;

    if (hero.mount.ridingId) {
      const targetId = hero.mount.ridingId;
      const target = this.ecs.getEntity(targetId);
      hero.mount.ridingId = null;
      if (target?.mount) {
        target.mount.riderId = null;
        if (target.controller) {
          target.controller.mode = target.kind === 'player' ? 'ai' : 'parked';
        }
        hero.transform.x = target.transform.x + Math.cos(target.transform.rotY) * (target.radius + 1.4);
        hero.transform.z = target.transform.z - Math.sin(target.transform.rotY) * (target.radius + 1.4);
        hero.transform.y = target.transform.y + 0.5;
      }
      const heroVis = this.entityVisuals.get(hero.id);
      if (heroVis?.asset?.root) {
        heroVis.asset.root.visible = true;
      }
      this.sound.playMount();
      this.signalBus.emit('playerDismounted', { riderId: hero.id, targetId });
      return true;
    }

    const nearby = this.getNearbyMountable();
    if (!nearby) return false;
    const target = this.ecs.getEntity(nearby.id);
    if (!target) return false;
    return this.mountEntity(hero, target);
  }

  private applySoftTargetAssist(hero: EntityRecord): EntityRecord | null {
    if (this.inputMap.getActiveDevice() === 'keyboard') return null;
    const anchor = hero.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) ?? hero : hero;
    const fwdX = Math.sin(anchor.transform.rotY);
    const fwdZ = Math.cos(anchor.transform.rotY);
    let best: EntityRecord | null = null;
    let bestScore = Infinity;

    for (const candidate of this.ecs.getPlayers()) {
      if (candidate.id === hero.id || !candidate.stats?.alive) continue;
      if (!isHostileFaction(hero.faction, candidate.faction)) continue;
      const dx = candidate.transform.x - anchor.transform.x;
      const dz = candidate.transform.z - anchor.transform.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 18 || dist < 0.01) continue;
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (dist > 9 && dot < 0.1) continue;
      const score = dist * (dot > 0.25 ? 0.75 : 1.15);
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    if (best) {
      const targetYaw = Math.atan2(best.transform.x - anchor.transform.x, best.transform.z - anchor.transform.z);
      const diff = normalizeAngle(targetYaw - anchor.transform.rotY);
      anchor.transform.rotY = normalizeAngle(anchor.transform.rotY + diff * 0.72);
    }
    return best;
  }

  triggerPrimaryAttack(): boolean {
    const hero = this.getPossessedEntity();
    if (!hero) return false;
    const assisted = this.applySoftTargetAssist(hero);
    const abIds = this.ruleEngine.getEffectiveAbilityIds(hero);
    if (abIds.length === 0) return false;
    const aimDir = this.getAimDirection(hero, assisted);
    return this.ruleEngine.executeAbility(hero, abIds[0], this.currentScenario, assisted, aimDir);
  }

  triggerAbilitySlot(index: number): boolean {
    const hero = this.getPossessedEntity();
    if (!hero) return false;
    const assisted = this.applySoftTargetAssist(hero);
    const abIds = this.ruleEngine.getEffectiveAbilityIds(hero);
    const id = abIds[index];
    if (!id) return false;
    const aimDir = this.getAimDirection(hero, assisted);
    return this.ruleEngine.executeAbility(hero, id, this.currentScenario, assisted, aimDir);
  }

  triggerDashSpecial(): boolean {
    const hero = this.getPossessedEntity();
    if (!hero) return false;
    const aimDir = this.getAimDirection(hero);
    if (this.registry.getAbility('ab_hero_dash')) {
      return this.ruleEngine.executeAbility(hero, 'ab_hero_dash', this.currentScenario, null, aimDir);
    }
    return this.triggerAbilitySlot(3);
  }

  triggerCraft(): boolean {
    const hero = this.getPossessedEntity();
    if (!hero) return false;
    const abIds = this.ruleEngine.getEffectiveAbilityIds(hero);
    const craftId = abIds.find((id) => Boolean(this.registry.getAbility(id)?.craftRecipe)) ?? 'ab_craft_runic_blade';
    return this.ruleEngine.executeAbility(hero, craftId, this.currentScenario);
  }

  private getAimDirection(hero: EntityRecord, preferredTarget?: EntityRecord | null): { x: number; y: number; z: number } {
    const anchor = hero.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) ?? hero : hero;
    const target = preferredTarget ?? this.ruleEngine.findNearestHostile(hero, 42);
    if (target) {
      const dx = target.transform.x - anchor.transform.x;
      const dy = target.transform.y + target.height * 0.5 - (anchor.transform.y + anchor.height * 0.5);
      const dz = target.transform.z - anchor.transform.z;
      const len = Math.hypot(dx, dy, dz) || 1;
      return { x: dx / len, y: dy / len, z: dz / len };
    }
    return {
      x: Math.sin(anchor.transform.rotY),
      y: 0,
      z: Math.cos(anchor.transform.rotY),
    };
  }

  setAtmospherePreset(preset: AtmospherePreset): void {
    const next = ATMOSPHERE_PRESETS[preset];
    if (!next) return;
    this.ecs.atmosphere = structuredClone(next);
    this.renderer.updateProceduralIBL(next.skyZenith, next.skyHorizon, next.sunColor);
    this.signalBus.emit('atmosphereChanged', structuredClone(this.ecs.atmosphere));
  }

  private enqueueHotReload(
    jobId: string,
    label: string,
    artifacts: SynthesizedArtifact[],
  ): Promise<HotReloadApplyResult> {
    if (!this.mounted) {
      return Promise.resolve(this.applyHotReloadArtifacts(jobId, label, artifacts));
    }
    return new Promise<HotReloadApplyResult>((resolve) => {
      this.pendingHotReloads.push({ jobId, label, artifacts, resolve });
    });
  }

  private flushHotReloadBarrier(): void {
    const batch = this.pendingHotReloads.splice(0, this.pendingHotReloads.length);
    for (const item of batch) {
      const res = this.applyHotReloadArtifacts(item.jobId, item.label, item.artifacts);
      item.resolve(res);
    }
  }

  applyHotReloadArtifacts(
    _jobId: string,
    label: string,
    artifacts: SynthesizedArtifact[],
  ): { snapshotId: string; entityIds: string[] } {
    const snap = this.ecs.createSnapshot(`Hot-Reload: ${label}`);
    const entityIds: string[] = [];

    for (const art of artifacts) {
      if (art.kind === 'atmosphere' && art.atmospherePatch) {
        const merged = { ...this.ecs.atmosphere, ...art.atmospherePatch };
        this.ecs.atmosphere = merged;
        this.renderer.updateProceduralIBL(merged.skyZenith, merged.skyHorizon, merged.sunColor);
        this.signalBus.emit('atmosphereChanged', structuredClone(merged));
        continue;
      }

      if (art.envelope) {
        this.registry.register(art.envelope);
        void this.storage.saveBlueprint(art.envelope);

        if (art.kind === 'player' || art.kind === 'item') {
          const spawnedId = art.spawnPosition
            ? this.spawnBlueprintAt(art.envelope.id, art.spawnPosition[0], art.spawnPosition[1], art.spawnPosition[2])
            : this.spawnBlueprint(art.envelope.id, true);
          if (spawnedId) {
            entityIds.push(spawnedId);
            const ent = this.ecs.getEntity(spawnedId);
            if (ent) {
              this.tmpVecA.set(ent.transform.x, ent.transform.y, ent.transform.z);
              this.vfx.spawnHotReloadRing(this.tmpVecA, '#22d3ee');
              if (this.multiplayer.getRoomId()) {
                this.multiplayer.broadcastHotReload(art.envelope, [ent.transform.x, ent.transform.y, ent.transform.z]);
              }
            }
          }
        } else if (art.kind === 'ability') {
          const hero = this.getPossessedEntity();
          if (hero?.inventory && !hero.inventory.abilityIds.includes(art.envelope.id)) {
            hero.inventory.abilityIds.push(art.envelope.id);
          }
          entityIds.push(art.envelope.id);
        } else if (art.kind === 'event') {
          this.eventEngine.startEventById(art.envelope.id);
          entityIds.push(art.envelope.id);
        } else if (art.kind === 'scenario') {
          const scBp = this.registry.getScenario(art.envelope.id);
          if (scBp) {
            this.currentScenario = scBp;
            this.env.buildScenario(scBp, this.ecs.atmosphere);
            this.worldScene.fog = this.env.getFog();
          }
          entityIds.push(art.envelope.id);
        }
      }
    }

    this.sound.playHotReload();
    return { snapshotId: snap.id, entityIds };
  }

  private async handleRemoteHotReload(
    env: BlueprintEnvelope,
    senderId: string,
    pos?: [number, number, number],
  ): Promise<void> {
    if (env.kind === 'world') return;
    if (this.registry.isSeedId(env.id)) return;
    if (this.ecs.size >= 64 && (env.kind === 'player' || env.kind === 'item')) return;

    const allowedAuditKinds = new Set<string>(['player', 'item', 'ability', 'event', 'scenario']);
    if (!allowedAuditKinds.has(env.kind)) return;

    // Rate limit: max 5 remote hot-reloads per 10 seconds per peer
    const now = Date.now();
    const recent = (this.remoteReloadHistory.get(senderId) ?? []).filter((ts) => now - ts < 10_000);
    if (recent.length >= 5) return;
    recent.push(now);
    this.remoteReloadHistory.set(senderId, recent);

    const audit = await this.orchestrator.validator.audit(
      env.kind as ValidatorTargetKind,
      env.payload,
      { useLlmAudit: false },
    );
    if (!audit.approved || this.disposed) return;

    const sanitizedEnv: BlueprintEnvelope = {
      ...env,
      payload: audit.sanitized,
    };

    try {
      this.registry.register(sanitizedEnv, { fromRemote: true });
    } catch {
      return;
    }

    if (sanitizedEnv.kind === 'player' || sanitizedEnv.kind === 'item') {
      if (this.ecs.size >= 64) return;
      if (pos) {
        this.spawnBlueprintAt(sanitizedEnv.id, pos[0], pos[1], pos[2]);
      } else {
        this.spawnBlueprint(sanitizedEnv.id, true);
      }
      this.sound.playHotReload();
    }
  }

  rollbackLastHotReload(): boolean {
    const prevScenarioId = this.currentScenario.id;
    const restored = this.ecs.restoreSnapshot();
    if (!restored) return false;

    this.physics.clearProjectiles();
    for (const id of this.activeProjectileIds) {
      this.vfx.removeProjectileMesh(id);
    }
    this.activeProjectileIds.clear();
    this.ruleEngine.clearBuffs();

    // Remove visuals for entities no longer in ECS
    for (const [id, slot] of this.entityVisuals.entries()) {
      if (!this.ecs.hasEntity(id)) {
        if (slot.asset) {
          this.worldScene.remove(slot.asset.root);
          slot.asset.dispose();
        }
        if (slot.lootGroup) {
          this.worldScene.remove(slot.lootGroup);
          disposeObjectTree(slot.lootGroup);
        }
        this.entityVisuals.delete(id);
      }
    }

    // Rebuild scenario environment & boost pads if snapshot switched scenario
    if (this.ecs.worldLore.scenarioId && this.ecs.worldLore.scenarioId !== prevScenarioId) {
      const scBp = this.registry.getScenario(this.ecs.worldLore.scenarioId);
      if (scBp) {
        this.currentScenario = scBp;
        this.env.buildScenario(scBp, this.ecs.atmosphere);
        this.worldScene.fog = this.env.getFog();
        const envPads = this.env.getBoostPads();
        if (envPads.length > 0) {
          this.physics.setBoostPads(
            envPads.map((p) => ({ x: p.x, z: p.z, radius: p.radius, boostSpeed: 48, dirX: p.dirX, dirZ: p.dirZ })),
          );
        } else {
          this.physics.configureForScenario(scBp);
        }
      }
    }

    // Cancel any AI-spawned events that weren't part of the restored world
    const worldBp = this.registry.getWorld(this.ecs.worldLore.worldId);
    if (worldBp) {
      this.eventEngine.loadWorldEvents(worldBp.eventIds);
    } else {
      this.eventEngine.clear();
    }

    this.renderer.updateProceduralIBL(
      this.ecs.atmosphere.skyZenith,
      this.ecs.atmosphere.skyHorizon,
      this.ecs.atmosphere.sunColor,
    );
    this.signalBus.emit('atmosphereChanged', structuredClone(this.ecs.atmosphere));
    this.signalBus.emit('hotReloadRolledBack', {
      snapshotId: restored.id,
      reason: `Restaurado antes de "${restored.label}"`,
    });
    return true;
  }

  openInStudio(blueprintId: string): void {
    const env = this.registry.get(blueprintId);
    if (!env) return;
    this.studioBlueprintId = blueprintId;
    this.studioSelectedPart = null;
    const url = typeof env.payload.glbUrl === 'string' ? env.payload.glbUrl : undefined;
    const glbEntry = this.resolveGlbEntryForEnvelope(env);
    if (url && !glbEntry) {
      void this.ensureGlbUrlLoaded(url, blueprintId).then(() => {
        if (this.studioBlueprintId === blueprintId && !this.disposed) {
          const updatedEnv = this.registry.get(blueprintId);
          if (updatedEnv) {
            const loaded = this.resolveGlbEntryForEnvelope(updatedEnv);
            this.studioManager.setPreviewBlueprint(updatedEnv, this.registry, loaded?.root, loaded?.animations);
          }
        }
      });
    }
    this.studioManager.setPreviewBlueprint(env, this.registry, glbEntry?.root, glbEntry?.animations);
    this.setMode('studio');
  }

  setStudioViewMode(mode: StudioViewMode): void {
    this.studioViewMode = mode;
    this.studioManager.setViewMode(mode);
    if (mode === 'arena') {
      this.studioArenaPos.set(0, 0.04, 0);
      this.studioArenaRotY = 0;
      this.studioArenaVy = 0;
      this.studioArenaAnimState = 'idle';
      this.studioManager.setPreviewTransform(this.studioArenaPos, this.studioArenaRotY, 'idle');
    } else {
      this.clearStudioArenaProps();
    }
    this.recordTelemetry('studio_action', 'info', `Studio view mode: ${mode}`, undefined, false);
  }

  setStudioTPose(enabled: boolean): void {
    this.studioManager.setTPoseOverride(enabled);
  }

  pickStudioPart(ndcX: number, ndcY: number): string | null {
    const picked = this.studioManager.pickPartAtNdc(ndcX, ndcY);
    this.studioSelectedPart = picked;
    return picked;
  }

  setStudioEquipItem(itemId: string | null, slot: 'right' | 'left' = 'right'): void {
    if (!this.studioBlueprintId) return;
    const env = this.registry.get(this.studioBlueprintId);
    if (!env || env.kind !== 'player') return;
    const targetSocket: SocketName = slot === 'left' ? 'hand_left_socket' : 'hand_right_socket';
    const current = Array.isArray(env.payload.equippedItemIds)
      ? [...(env.payload.equippedItemIds as string[])]
      : [];
    const filtered = current.filter((id) => this.registry.getItem(id)?.socket !== targetSocket);
    if (itemId) filtered.push(itemId);
    const updated: BlueprintEnvelope = {
      ...env,
      payload: { ...env.payload, equippedItemIds: filtered.slice(-6) },
    };
    this.registry.register(updated);
    const glbEntry = this.resolveGlbEntryForEnvelope(updated);
    this.studioManager.setPreviewBlueprint(updated, this.registry, glbEntry?.root, glbEntry?.animations);
  }

  private clearStudioArenaProps(): void {
    if (this.studioMountGroup) {
      this.studioMountGroup.parent?.remove(this.studioMountGroup);
      disposeObjectTree(this.studioMountGroup);
      this.studioMountGroup = null;
    }
    if (this.studioDummyGroup) {
      this.studioDummyGroup.parent?.remove(this.studioDummyGroup);
      disposeObjectTree(this.studioDummyGroup);
      this.studioDummyGroup = null;
    }
  }

  summonStudioMount(blueprintId: string | null): void {
    if (this.studioMountGroup) {
      this.studioMountGroup.parent?.remove(this.studioMountGroup);
      disposeObjectTree(this.studioMountGroup);
      this.studioMountGroup = null;
    }
    if (!blueprintId) return;
    const env = this.registry.get(blueprintId);
    if (!env) return;
    const parent = this.studioManager.getArenaGroup();
    const glbEntry = this.resolveGlbEntryForEnvelope(env);
    let built: BuiltAsset | null = null;
    if (env.kind === 'player') {
      const bp = this.registry.getPlayer(blueprintId);
      if (bp) built = buildPlayerVisual(bp, [], glbEntry?.root, glbEntry?.animations);
    } else if (env.kind === 'item') {
      const bp = this.registry.getItem(blueprintId);
      if (bp) built = buildItemVisual(bp, glbEntry?.root, glbEntry?.animations);
    }
    if (!built) return;
    built.root.position.set(-2.6, 0.04, 0.2);
    parent.add(built.root);
    this.studioMountGroup = built.root;
  }

  summonStudioDummy(blueprintId = 'pl_orc_warrior'): void {
    if (this.studioDummyGroup) {
      this.studioDummyGroup.parent?.remove(this.studioDummyGroup);
      disposeObjectTree(this.studioDummyGroup);
      this.studioDummyGroup = null;
    }
    const env = this.registry.get(blueprintId) ?? this.registry.get('pl_orc_warrior');
    if (!env || env.kind !== 'player') return;
    const bp = this.registry.getPlayer(env.id);
    if (!bp) return;
    const glbEntry = this.resolveGlbEntryForEnvelope(env);
    const built = buildPlayerVisual(bp, [], glbEntry?.root, glbEntry?.animations);
    built.root.position.set(0, 0.04, -3.4);
    built.root.rotation.y = 0;
    this.studioManager.getArenaGroup().add(built.root);
    this.studioDummyGroup = built.root;
  }

  previewStudioAbility(abilityId: string): boolean {
    const ab = this.registry.getAbility(abilityId);
    if (!ab) return false;
    const animState: AnimationState =
      ab.aimShape === 'dash_arrow' || ab.isGapCloser
        ? 'dodge_dash'
        : ab.aimShape === 'circle_ground' || ab.aimShape === 'line_beam'
          ? 'cast_spell'
          : ab.actions.some((a) => a.type === 'spawn_projectile')
            ? 'ranged_shoot'
            : 'primary_attack';
    this.studioArenaAnimState = animState;
    this.studioArenaAnimTimer = 0.6;
    if (animState === 'dodge_dash') {
      this.studioArenaDashTimer = 0.28;
    }
    this.studioManager.setAnimationState(animState);
    if (this.studioDummyGroup) {
      this.studioDummyHitFlash = 0.9;
    }
    this.sound.playSlash(ab.element);
    return true;
  }

  forceTintStudioAsset(patch: Partial<PbrMaterialSpec>): void {
    this.studioManager.updatePreviewMaterial(patch, true);
  }

  restoreStudioOriginalTextures(): void {
    if (!this.studioBlueprintId) return;
    const env = this.registry.get(this.studioBlueprintId);
    if (!env) return;
    const glbEntry = this.resolveGlbEntryForEnvelope(env);
    this.studioManager.setPreviewBlueprint(env, this.registry, glbEntry?.root, glbEntry?.animations);
  }

  private stepStudioArena(dt: number): void {
    const radius = this.studioManager.getArenaBounds();
    const maxBound = Math.max(4, radius - 1.5);
    const mx = this.latestInput.moveX;
    const mz = this.latestInput.moveZ;
    const moveMag = Math.hypot(mx, mz);
    const speed = this.latestInput.boost ? 7.5 : 4.2;

    if (moveMag > 0.05) {
      this.studioArenaPos.x += (mx / Math.max(1, moveMag)) * speed * dt;
      this.studioArenaPos.z += (mz / Math.max(1, moveMag)) * speed * dt;
      this.studioArenaRotY = Math.atan2(mx, mz);
    }

    if (this.latestInput.jump && this.studioArenaPos.y <= 0.05) {
      this.studioArenaVy = 6.2;
      this.studioArenaAnimState = 'jump';
      this.studioArenaAnimTimer = 0.45;
    }
    if (this.latestInput.attackHeld && this.studioArenaAnimTimer <= 0.1) {
      this.studioArenaAnimState = 'primary_attack';
      this.studioArenaAnimTimer = 0.42;
      if (this.studioDummyGroup) this.studioDummyHitFlash = 0.85;
      this.sound.playSlash('physical');
    }
    this.studioArenaVy -= 18 * dt;
    this.studioArenaPos.y += this.studioArenaVy * dt;
    if (this.studioArenaPos.y < 0.04) {
      this.studioArenaPos.y = 0.04;
      this.studioArenaVy = 0;
    }

    if (this.studioArenaDashTimer > 0) {
      this.studioArenaDashTimer = Math.max(0, this.studioArenaDashTimer - dt);
      this.studioArenaPos.x += Math.sin(this.studioArenaRotY) * 10 * dt;
      this.studioArenaPos.z += Math.cos(this.studioArenaRotY) * 10 * dt;
    }

    const rDist = Math.hypot(this.studioArenaPos.x, this.studioArenaPos.z);
    if (rDist > maxBound) {
      const s = maxBound / rDist;
      this.studioArenaPos.x *= s;
      this.studioArenaPos.z *= s;
    }

    if (this.studioArenaAnimTimer > 0) {
      this.studioArenaAnimTimer = Math.max(0, this.studioArenaAnimTimer - dt);
    } else if (this.studioArenaPos.y > 0.2) {
      this.studioArenaAnimState = 'jump';
    } else if (moveMag > 0.05) {
      this.studioArenaAnimState = this.latestInput.boost ? 'run' : 'walk';
    } else {
      this.studioArenaAnimState = 'idle';
    }

    this.studioManager.setPreviewTransform(this.studioArenaPos, this.studioArenaRotY, this.studioArenaAnimState);
  }

  updateStudioMaterial(
    patch: Partial<PbrMaterialSpec>,
    scale?: number,
    auraElement?: ElementType | null,
  ): void {
    this.studioManager.updateMaterialOverride(patch, scale, auraElement);
  }

  setStudioAnimation(state: AnimationState): void {
    this.studioManager.setAnimationState(state);
  }

  orbitStudio(dx: number, dy: number): void {
    this.studioManager.orbit(dx, dy);
  }

  zoomStudio(delta: number): void {
    this.studioManager.zoom(delta);
  }

  zoomCamera(delta: number): void {
    if (this.mode === 'studio') {
      this.studioManager.zoom(delta * 120);
      return;
    }
    this.cameraDistance = Math.max(5.5, Math.min(34, this.cameraDistance + delta * 1.4));
  }

  spawnBlueprintBatch(blueprintId: string, count: number): number {
    const safeCount = Math.max(1, Math.min(10, Math.round(count)));
    const hero = this.getPossessedEntity();
    const anchor = hero?.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) ?? hero : hero;
    const baseX = anchor?.transform.x ?? 0;
    const baseY = anchor?.transform.y ?? 3.5;
    const baseZ = anchor?.transform.z ?? 0;
    const yaw = anchor?.transform.rotY ?? Math.PI;
    let spawned = 0;

    for (let i = 0; i < safeCount; i++) {
      const arcSpan = Math.min(Math.PI * 0.72, (safeCount - 1) * 0.34);
      const frac = safeCount === 1 ? 0 : i / (safeCount - 1) - 0.5;
      const angle = yaw + frac * arcSpan;
      const row = Math.floor(i / 5);
      const dist = 5.5 + row * 3.0;
      const x = baseX + Math.sin(angle) * dist;
      const z = baseZ + Math.cos(angle) * dist;
      const id = this.spawnBlueprintAt(blueprintId, x, baseY + 0.5, z, { rotationY: yaw + Math.PI });
      if (id) {
        spawned++;
        this.tmpVecA.set(x, baseY, z);
        this.vfx.spawnHotReloadRing(this.tmpVecA, '#22d3ee');
      }
    }
    if (spawned > 0) this.sound.playHotReload();
    return spawned;
  }

  startAbilityAim(abilityId: string): boolean {
    const hero = this.getPossessedEntity();
    const ab = this.registry.getAbility(abilityId);
    if (!hero || !ab) return false;
    this.activeAimAbilityId = ab.id;
    const anchor = hero.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) ?? hero : hero;
    this.aimDirX = Math.sin(anchor.transform.rotY);
    this.aimDirZ = Math.cos(anchor.transform.rotY);
    this.aimTargetPoint.set(
      anchor.transform.x + this.aimDirX * Math.min(ab.range * 0.65, 12),
      anchor.transform.y,
      anchor.transform.z + this.aimDirZ * Math.min(ab.range * 0.65, 12),
    );
    this.updateAbilityAim();
    return true;
  }

  updateAbilityAim(ndcX?: number, ndcY?: number): void {
    if (!this.activeAimAbilityId) return;
    const hero = this.getPossessedEntity();
    const ab = this.registry.getAbility(this.activeAimAbilityId);
    if (!hero || !ab) {
      this.cancelAbilityAim();
      return;
    }
    const anchor = hero.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) ?? hero : hero;
    if (ndcX !== undefined && ndcY !== undefined) {
      this.aimNdc.set(ndcX, ndcY);
      this.aimGroundPlane.constant = -anchor.transform.y;
      this.aimRaycaster.setFromCamera(this.aimNdc, this.worldCamera);
      const hit = new THREE.Vector3();
      if (this.aimRaycaster.ray.intersectPlane(this.aimGroundPlane, hit)) {
        const dx = hit.x - anchor.transform.x;
        const dz = hit.z - anchor.transform.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.25) {
          this.aimDirX = dx / dist;
          this.aimDirZ = dz / dist;
          const clampedDist = Math.min(ab.range, dist);
          this.aimTargetPoint.set(
            anchor.transform.x + this.aimDirX * clampedDist,
            sampleTerrainHeight(this.currentScenario.id, anchor.transform.x + this.aimDirX * clampedDist, anchor.transform.z + this.aimDirZ * clampedDist),
            anchor.transform.z + this.aimDirZ * clampedDist,
          );
        }
      }
    } else {
      // Follow current facing / assisted target automatically for keyboard/gamepad aiming
      const nearest = this.ruleEngine.findNearestHostile(hero, ab.range);
      if (nearest) {
        const dx = nearest.transform.x - anchor.transform.x;
        const dz = nearest.transform.z - anchor.transform.z;
        const dist = Math.hypot(dx, dz) || 1;
        this.aimDirX = dx / dist;
        this.aimDirZ = dz / dist;
        this.aimTargetPoint.set(nearest.transform.x, nearest.transform.y, nearest.transform.z);
      } else {
        this.aimDirX = Math.sin(anchor.transform.rotY);
        this.aimDirZ = Math.cos(anchor.transform.rotY);
        const d = Math.min(ab.range * 0.65, 14);
        this.aimTargetPoint.set(
          anchor.transform.x + this.aimDirX * d,
          sampleTerrainHeight(this.currentScenario.id, anchor.transform.x + this.aimDirX * d, anchor.transform.z + this.aimDirZ * d),
          anchor.transform.z + this.aimDirZ * d,
        );
      }
    }

    this.tmpVecA.set(anchor.transform.x, anchor.transform.y, anchor.transform.z);
    this.aimTelegraph.update({
      shape: ab.aimShape,
      origin: this.tmpVecA,
      dirX: this.aimDirX,
      dirZ: this.aimDirZ,
      range: ab.range,
      coneAngleDeg: ab.coneAngleDeg,
      aoeRadius: ab.aoeRadius,
      beamWidth: ab.beamWidth,
      targetPoint: ab.aimShape === 'circle_ground' ? this.aimTargetPoint : undefined,
      color: elementToHex(ab.element),
      sampleHeight:
        this.currentScenario.id === 'sc_orbital_sector'
          ? undefined
          : (x, z) => sampleTerrainHeight(this.currentScenario.id, x, z),
      pulseTime: this.elapsedSec,
    });
  }

  releaseAbilityAim(): boolean {
    const abId = this.activeAimAbilityId;
    this.activeAimAbilityId = null;
    this.aimTelegraph.hide();
    this.inputMap.clearAbilityAim();
    if (!abId) return false;
    const hero = this.getPossessedEntity();
    if (!hero) return false;
    const ok = this.ruleEngine.executeAbility(
      hero,
      abId,
      this.currentScenario,
      null,
      { x: this.aimDirX, y: 0, z: this.aimDirZ },
      {
        aimDir: { x: this.aimDirX, y: 0, z: this.aimDirZ },
        aimPoint: { x: this.aimTargetPoint.x, y: this.aimTargetPoint.y, z: this.aimTargetPoint.z },
      },
    );
    if (ok) {
      this.recordTelemetry('combat_ability', 'info', `Ability cast: ${abId}`, { abilityId: abId }, false);
    }
    return ok;
  }

  cancelAbilityAim(): void {
    this.activeAimAbilityId = null;
    this.aimTelegraph.hide();
    this.inputMap.clearAbilityAim();
  }

  forkFromStudio(
    newName: string,
    patch: Partial<PbrMaterialSpec>,
    scale?: number,
    auraElement?: ElementType | null,
    equipItemId?: string,
  ): BlueprintEnvelope | null {
    if (!this.studioBlueprintId) return null;
    const source = this.registry.get(this.studioBlueprintId);
    if (!source) return null;

    const thumbnailUrl = this.studioManager.capturePreviewDataUrl(this.renderer, 320, 200) || undefined;
    const payloadPatch: Record<string, unknown> = { material: patch };
    if (scale !== undefined) payloadPatch.scale = scale;
    if (auraElement !== undefined) payloadPatch.auraElement = auraElement;

    if (source.kind === 'player' && equipItemId) {
      const equipBp = this.registry.getItem(equipItemId);
      const prevEquipped = Array.isArray(source.payload.equippedItemIds)
        ? (source.payload.equippedItemIds as string[]).filter((id) => {
            if (id === equipItemId) return false;
            if (!equipBp?.socket) return true;
            return this.registry.getItem(id)?.socket !== equipBp.socket;
          })
        : [];
      prevEquipped.push(equipItemId);
      payloadPatch.equippedItemIds = prevEquipped.slice(-6);
    }

    const forked = this.registry.forkBlueprint(source.id, {
      name: newName.trim() || `${source.name} (Fork)`,
      payloadPatch,
      thumbnailUrl,
    });
    if (!forked) return null;

    void this.storage.saveBlueprint(forked);
    void this.supabase.publishBlueprint(forked);
    this.studioBlueprintId = forked.id;
    this.spawnBlueprint(forked.id, true);
    this.signalBus.emit('toast', {
      id: `fork_${Date.now()}`,
      level: 'success',
      title: `Fork criado: ${forked.name}`,
      detail: 'Disponível no catálogo e injetado no mundo vivo!',
    });
    return forked;
  }

  async importGlbFile(file: File, category: 'player' | 'vehicle' | 'item' | 'prop' = 'player'): Promise<GlbImportReport> {
    try {
      const { report, rawBuffer } = await this.glbImporter.importFromFile(file, category, this.renderer);
      this.clearLastGlbError();

      this.registry.register(report.blueprint);
      this.registry.storeGlbBuffer(report.blueprint.id, rawBuffer);
      void this.storage.saveBlueprint(report.blueprint);
      void this.storage.saveGlbBuffer(report.blueprint.id, rawBuffer);

      try {
        const inst = await instantiateFromBuffer(rawBuffer, category);
        if (this.disposed) {
          disposeObjectTree(inst.root, true);
        } else {
          let animations = inst.animations;
          if (inst.hasSkeleton && animations.length === 0 && this.sharedHumanoidClips.length > 0) {
            animations = retargetClipsToSkeleton(this.sharedHumanoidClips, inst.root);
          }
          const prev = this.glbRoots.get(report.blueprint.id);
          if (prev) disposeObjectTree(prev.root, true);
          this.glbRoots.set(report.blueprint.id, {
            root: inst.root,
            animations,
            hasSkeleton: inst.hasSkeleton,
          });
        }
      } catch {
        // If re-parse fails, procedural fallback renders smoothly
      }

      this.recordTelemetry('glb_import_ok', 'info', `GLB imported: ${file.name}`, {
        triangles: report.triangleCount,
        bones: report.detectedBones.length,
        rigId: report.detectedRigId,
        retargetedFromLibrary: report.retargetedFromLibrary,
      });

      this.signalBus.emit('toast', {
        id: `glb_${Date.now()}`,
        level: report.warnings.length > 0 ? 'warning' : 'success',
        title: `GLB importado: ${report.blueprint.name}`,
        detail: `${report.triangleCount.toLocaleString()} tris • ${report.detectedBones.length} ossos`,
      });
      return report;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.lastGlbError = { fileName: file.name, message, at: Date.now() };
      this.recordTelemetry('glb_import_error', 'error', `GLB import failed (${file.name}): ${message}`, {
        fileName: file.name,
        sizeBytes: file.size,
      });
      this.signalBus.emit('toast', {
        id: `glb_err_${Date.now()}`,
        level: 'error',
        title: `Falha ao importar ${file.name}`,
        detail: message,
      });
      throw err;
    }
  }

  getLastGlbError(): GlbErrorRecord | null {
    return this.lastGlbError ? { ...this.lastGlbError } : null;
  }

  clearLastGlbError(): void {
    this.lastGlbError = null;
  }

  getRigProfiles(): RigProfileRecord[] {
    return [...this.rigProfiles];
  }

  getAnimationLibraries(): AnimationLibraryRecord[] {
    return [...this.animationLibraries];
  }

  private recordTelemetry(
    eventType: TelemetryEventType,
    severity: 'info' | 'warn' | 'error',
    summary: string,
    payload?: Record<string, unknown>,
    sendCloud = true,
  ): void {
    const entry: TelemetryBufferEntry = { ts: Date.now(), eventType, severity, summary, payload };
    this.telemetryBuffer.push(entry);
    if (this.telemetryBuffer.length > MAX_TELEMETRY_BUFFER) {
      this.telemetryBuffer.shift();
    }
    if (sendCloud && this.supabase.isConfigured()) {
      void this.supabase.logTelemetryEvent({
        sessionId: this.sessionId,
        eventType,
        severity,
        summary,
        payload,
      });
    }
  }

  exportTelemetryReport(): string {
    const stats = this.renderer.getStats();
    const report = {
      timestamp: new Date().toISOString(),
      version: '2.0.0',
      sessionId: this.sessionId,
      backend: this.renderer.getBackend(),
      qualityTier: this.renderer.getQualityTier(),
      fps: this.currentFps,
      drawCalls: stats.drawCalls,
      triangles: stats.triangles,
      activeWorldId: this.ecs.worldLore.worldId,
      scenarioId: this.currentScenario.id,
      entityCount: this.ecs.size,
      lastGlbError: this.lastGlbError,
      recentEvents: this.telemetryBuffer.slice(-60),
      aiJobs: this.orchestrator.getJobs().slice(0, 12),
    };
    this.recordTelemetry('session_export', 'info', 'Telemetry report exported', { events: this.telemetryBuffer.length });
    return JSON.stringify(report, null, 2);
  }

  setQualityTier(tier: QualityTierSetting): void {
    this.renderer.setQualityTier(tier);
  }

  setMuted(muted: boolean): void {
    this.sound.setMuted(muted);
  }

  isMuted(): boolean {
    return this.sound.isMuted();
  }

  getActiveEvents(): ActiveEventState[] {
    return this.eventEngine.getActiveEvents();
  }

  getLastDecisionTelemetry(): Tier2DecisionTelemetry | null {
    return this.lastDecisionTelemetry;
  }

  async submitAiPrompt(
    prompt: string,
    attachments?: Array<{ name: string; type: string; textContent?: string; dataUrl?: string }>,
    studioContext?: StudioContextPayload,
  ): Promise<AiJobTrace> {
    const hero = this.getPossessedEntity();
    const mappedAttachments = attachments?.map(mapAttachmentInput);
    const ctx = studioContext ?? (this.mode === 'studio' && this.studioBlueprintId
      ? { blueprintId: this.studioBlueprintId, selectedPart: this.studioSelectedPart ?? undefined }
      : undefined);
    const trace = await this.orchestrator.submitPrompt(prompt, {
      attachments: mappedAttachments,
      activeWorldId: this.ecs.worldLore.worldId,
      anchorPosition: hero
        ? [
            hero.transform.x + Math.sin(hero.transform.rotY) * 6,
            hero.transform.y + 0.5,
            hero.transform.z + Math.cos(hero.transform.rotY) * 6,
          ]
        : undefined,
      studioContext: ctx,
    });
    this.recordTelemetry('ai_job', trace.status === 'completed' ? 'info' : 'warn', `AI job ${trace.status}: ${prompt.slice(0, 80)}`, {
      jobId: trace.id,
      mode: trace.mode,
      provider: trace.provider,
      score: trace.validatorScore,
    });
    return trace;
  }

  captureViewportThumbnail(): string {
    return this.renderer.captureThumbnail(this.worldScene, this.worldCamera, 320, 200);
  }

  getHudState(): EngineHudState {
    const hero = this.getPossessedEntity();
    const mount = hero?.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) ?? null : null;
    const anchor = mount ?? hero;
    const speed = anchor ? Math.hypot(anchor.velocity.vx, anchor.velocity.vz) : 0;
    const zone: WorldZone = anchor
      ? sampleZone(
          this.currentScenario.id,
          anchor.transform.x,
          anchor.transform.y,
          anchor.transform.z,
          this.ecs.worldLore.physics.waterLevel,
          this.ecs.worldLore.physics.spaceAltitude,
        )
      : 'land';

    const abilities: EngineAbilitySlotHud[] = [];
    if (hero) {
      const abIds = this.ruleEngine.getEffectiveAbilityIds(hero);
      for (const abId of abIds.slice(0, 6)) {
        const ab = this.registry.getAbility(abId);
        if (!ab) continue;
        abilities.push({
          id: ab.id,
          name: ab.name,
          icon: ab.icon,
          element: ab.element,
          cooldown: hero.inventory?.cooldowns[ab.id] ?? 0,
          maxCooldown: ab.cooldown,
          energyCost: ab.energyCost,
          isCraftable: Boolean(ab.craftRecipe),
          canCraft: ab.craftRecipe ? this.ruleEngine.canCraftRecipe(hero, ab) : false,
        });
      }
    }

    const inventory = (hero?.inventory?.items ?? []).map((it) => {
      const bp = this.registry.getItem(it.itemId);
      return {
        itemId: it.itemId,
        name: bp?.name ?? it.itemId,
        qty: it.qty,
        itemType: bp?.itemType ?? 'resource',
      };
    });

    const equipped: Array<{ socket: SocketName; itemId: string; name: string }> = [];
    if (hero?.inventory) {
      for (const [sock, itemId] of Object.entries(hero.inventory.equipped)) {
        if (!itemId) continue;
        equipped.push({
          socket: sock as SocketName,
          itemId,
          name: this.registry.getItem(itemId)?.name ?? itemId,
        });
      }
    }

    const gpInfo = this.inputMap.getGamepadInfo();
    const stats = this.renderer.getStats();
    return {
      mode: this.mode,
      activeWorldId: this.ecs.worldLore.worldId,
      activeWorldName: this.ecs.worldLore.worldName,
      scenarioId: this.currentScenario.id,
      possessedEntityId: hero?.id ?? null,
      possessedName: hero?.name ?? '—',
      possessedArchetype: hero?.archetype ?? '—',
      mountedEntityId: mount?.id ?? null,
      mountedName: mount?.name ?? null,
      mountedKind: mount ? (mount.mount?.isVehicle ? 'vehicle' : 'mount') : null,
      hp: Math.round(hero?.stats?.hp ?? 0),
      maxHp: Math.round(hero?.stats?.maxHp ?? 100),
      energy: Math.round(hero?.stats?.energy ?? 0),
      maxEnergy: Math.round(hero?.stats?.maxEnergy ?? 100),
      altitude: Number((anchor?.transform.y ?? 0).toFixed(1)),
      speed: Number(speed.toFixed(1)),
      zone,
      activeElement: hero?.elemental.element ?? null,
      abilities,
      inventory,
      equipped,
      nearbyMountable: this.getNearbyMountable(),
      activeEvents: this.getActiveEvents(),
      atmospherePreset: this.ecs.atmosphere.preset,
      totalKills: this.ecs.worldLore.totalKills,
      craftedCount: this.ecs.worldLore.craftedCount,
      canRollback: this.ecs.getSnapshots().length > 0,
      muted: this.sound.isMuted(),
      backend: this.renderer.getBackend(),
      qualityTier: this.renderer.getQualityTier(),
      fps: this.currentFps,
      drawCalls: stats.drawCalls,
      triangles: stats.triangles,
      entityCount: this.ecs.size,
      peerCount: this.multiplayer.getPeers().length,
      studioBlueprintId: this.studioBlueprintId,
      aiBusy: this.orchestrator.isBusy(),
      usingDecisionWorker: this.decisionRuntime.isUsingWorker(),
      lastDecision: this.lastDecisionTelemetry,
      storageMode: this.storage.getStorageMode(),
      supabaseConfigured: this.supabase.isConfigured(),
      openRouterConfigured: this.openRouter.isConfigured(),
      activeInputDevice: this.inputMap.getActiveDevice(),
      inputPreference: this.inputMap.getPreference(),
      gamepadName: gpInfo.name,
      gamepadConnected: gpInfo.connected,
      rumbleEnabled: this.inputMap.isRumbleEnabled(),
      radar: this.buildRadarState(anchor),
    };
  }

  setUiActionHandlers(handlers: {
    onMenuToggle?: () => void;
    onToggleAiBar?: () => void;
    onToggleTelemetry?: () => void;
  }): void {
    this.uiActionHandlers = handlers;
  }

  setInputPreference(pref: InputPreference): void {
    this.inputMap.setPreference(pref);
  }

  setRumbleEnabled(enabled: boolean): void {
    this.inputMap.setRumbleEnabled(enabled);
  }

  resetCameraBehindHero(): void {
    const hero = this.getPossessedEntity();
    if (!hero) return;
    const anchor = hero.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) ?? hero : hero;
    this.cameraYaw = normalizeAngle(anchor.transform.rotY + Math.PI);
    this.cameraPitch = 0.28;
  }

  teleportHeroToLandmark(x: number, y: number, z: number): void {
    const hero = this.getPossessedEntity();
    if (!hero) return;
    const mount = hero.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) : null;
    const anchor = mount ?? hero;
    const isOrbital = this.currentScenario.id === 'sc_orbital_sector';
    const isShip = mount?.mount?.vehicleClass === 'ship';
    const targetY = isOrbital
      ? y
      : isShip
        ? this.ecs.worldLore.physics.waterLevel + 0.35
        : Math.max(y, sampleTerrainHeight(this.currentScenario.id, x, z) + (anchor.canFly ? 2.5 : 0.35));

    anchor.transform.x = x;
    anchor.transform.y = targetY;
    anchor.transform.z = z;
    anchor.velocity.vx = 0;
    anchor.velocity.vy = 0;
    anchor.velocity.vz = 0;
    if (mount) {
      hero.transform.x = x;
      hero.transform.y = targetY + mount.height * 0.45;
      hero.transform.z = z;
      hero.velocity.vx = 0;
      hero.velocity.vy = 0;
      hero.velocity.vz = 0;
    }

    this.resetCameraBehindHero();
    this.cameraLookAt.set(x, targetY + anchor.height * 0.85, z);
    this.tmpVecA.set(x, targetY, z);
    this.vfx.spawnHotReloadRing(this.tmpVecA, '#22d3ee');
    this.sound.playHotReload();
    this.inputMap.rumble(0.4, 90);
    this.signalBus.emit('toast', {
      id: `tp_${Date.now()}`,
      level: 'info',
      title: 'Viagem Rápida concluída',
      detail: `Teletransportado para (${Math.round(x)}, ${Math.round(z)}).`,
    });
  }

  private spawnCallout(
    text: string,
    color: string,
    isCrit: boolean,
    x: number,
    y: number,
    z: number,
    maxAge = 1.0,
  ): void {
    if (this.callouts.length >= 14) {
      this.callouts.shift();
    }
    this.callouts.push({
      id: `co_${++this.calloutSeq}`,
      text,
      color,
      isCrit,
      x,
      y,
      z,
      age: 0,
      maxAge,
    });
  }

  getProjectedCallouts(): ProjectedCallout[] {
    if (this.mode !== 'play' || this.callouts.length === 0) return [];
    const out: ProjectedCallout[] = [];
    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      const t = Math.min(1, c.age / c.maxAge);
      this.tmpProjVec.set(c.x, c.y + t * 2.2, c.z);
      this.tmpProjVec.project(this.worldCamera);
      if (this.tmpProjVec.z < -1 || this.tmpProjVec.z > 1) continue;
      const sx = (this.tmpProjVec.x * 0.5 + 0.5) * 100;
      const sy = (-this.tmpProjVec.y * 0.5 + 0.5) * 100;
      if (sx < -10 || sx > 110 || sy < -10 || sy > 110) continue;
      out.push({
        id: c.id,
        text: c.text,
        color: c.color,
        isCrit: c.isCrit,
        sx,
        sy,
        opacity: Math.max(0, 1 - t * t),
        scale: c.isCrit ? 1.18 - t * 0.16 : 0.96 - t * 0.1,
      });
    }
    return out;
  }

  private buildRadarState(anchor: EntityRecord | null): RadarState {
    const range = this.currentScenario.id === 'sc_orbital_sector' ? 110 : 65;
    const ax = anchor?.transform.x ?? 0;
    const az = anchor?.transform.z ?? 0;
    const blips: RadarBlip[] = [];
    const hero = this.getPossessedEntity();

    for (const e of this.ecs.getAllEntities()) {
      if (blips.length >= 36) break;
      if (hero && e.id === hero.id) continue;
      if (anchor && e.id === anchor.id) continue;
      if (e.kind === 'prop') continue;
      if (e.stats && !e.stats.alive) continue;
      const dx = e.transform.x - ax;
      const dz = e.transform.z - az;
      if (Math.hypot(dx, dz) > range) continue;

      let kind: RadarBlipKind;
      if (e.kind === 'loot') {
        kind = 'loot';
      } else if (e.mount?.isVehicle) {
        kind = 'vehicle';
      } else if (e.kind === 'player' && (e.archetype.includes('boss') || e.archetype === 'dragon')) {
        kind = 'boss';
      } else if (e.kind === 'player' && e.mount?.mountable && !e.mount.riderId && (!hero || !isHostileFaction(hero.faction, e.faction))) {
        kind = 'mount';
      } else if (hero && isHostileFaction(hero.faction, e.faction)) {
        kind = 'enemy';
      } else {
        kind = 'ally';
      }
      blips.push({ id: e.id, dx, dz, kind, label: e.name });
    }

    for (const peer of this.multiplayer.getPeers()) {
      if (peer.isSelf) continue;
      const dx = peer.x - ax;
      const dz = peer.z - az;
      if (Math.hypot(dx, dz) <= range) {
        blips.push({ id: peer.clientId, dx, dz, kind: 'peer', label: peer.displayName });
      }
    }

    return {
      playerYaw: anchor?.transform.rotY ?? 0,
      range,
      blips,
      landmarks: this.currentScenario.landmarks,
    };
  }

  private resolveGlbEntryForEnvelope(
    env: BlueprintEnvelope,
  ): { root: THREE.Group; animations: THREE.AnimationClip[]; hasSkeleton?: boolean } | undefined {
    const assetId = typeof env.payload.glbAssetId === 'string' ? env.payload.glbAssetId : undefined;
    return (assetId ? this.glbRoots.get(assetId) : undefined) ?? this.glbRoots.get(env.id);
  }

  private scheduleTier2AiBatch(): void {
    const hero = this.getPossessedEntity();
    const players = this.ecs.getPlayers();
    const observations: ObservationVector[] = [];

    for (const e of players) {
      if (!e.stats?.alive || !e.decision) continue;
      if (e.id === this.ecs.possessedEntityId) continue;
      if (e.mount?.riderId) continue;

      let nearestEnemy: EntityRecord | null = null;
      let nearestEnemyDist = 999;
      for (const other of players) {
        if (other.id === e.id || !other.stats?.alive) continue;
        if (!isHostileFaction(e.faction, other.faction)) continue;
        const d = Math.hypot(
          other.transform.x - e.transform.x,
          other.transform.y - e.transform.y,
          other.transform.z - e.transform.z,
        );
        if (d < nearestEnemyDist) {
          nearestEnemyDist = d;
          nearestEnemy = other;
        }
      }

      const ally = hero && hero.id !== e.id && !isHostileFaction(e.faction, hero.faction) ? hero : null;
      const allyDist = ally
        ? Math.hypot(ally.transform.x - e.transform.x, ally.transform.z - e.transform.z)
        : 999;
      const originX = e.controller?.patrolOriginX ?? 0;
      const originZ = e.controller?.patrolOriginZ ?? 0;
      const patrolDist = Math.hypot(e.transform.x - originX, e.transform.z - originZ);

      const abIds = this.ruleEngine.getEffectiveAbilityIds(e);
      const hasReadyAbility = abIds.some((id) => {
        const ab = this.registry.getAbility(id);
        if (!ab || (e.inventory?.cooldowns[id] ?? 0) > 0) return false;
        return (e.stats?.energy ?? 0) >= ab.energyCost;
      });

      observations.push({
        entityId: e.id,
        spec: e.decision.spec,
        selfHpRatio: e.stats.hp / Math.max(1, e.stats.maxHp),
        selfEnergyRatio: e.stats.energy / Math.max(1, e.stats.maxEnergy),
        hasEnemy: nearestEnemy !== null,
        enemyDistance: nearestEnemyDist,
        enemyHpRatio: nearestEnemy?.stats ? nearestEnemy.stats.hp / Math.max(1, nearestEnemy.stats.maxHp) : 1,
        hasAlly: ally !== null,
        allyDistance: allyDist,
        patrolDistance: patrolDist,
        hasReadyAbility,
        enemyHasElement: Boolean(nearestEnemy?.elemental.element),
        inWater: e.velocity.inWater,
        inAirOrSpace: e.canFly || this.currentScenario.id === 'sc_orbital_sector' || e.transform.y > 14,
        targetId: nearestEnemy?.id ?? ally?.id ?? null,
      });
    }

    if (observations.length > 0) {
      this.decisionRuntime.scheduleBatch(observations);
    }
  }

  private buildPhysicsInputForEntity(e: EntityRecord): PhysicsEntityInput | null {
    const hero = this.getPossessedEntity();
    const activeDriverId = hero?.mount?.ridingId ?? hero?.id ?? null;

    if (e.id === activeDriverId) {
      if (this.mode !== 'play') return null;
      const inp = this.latestInput;
      const isVehicleSteering =
        e.mount?.vehicleClass === 'car' ||
        e.mount?.vehicleClass === 'ship' ||
        e.mount?.vehicleClass === 'spaceship' ||
        e.archetype === 'pirate' ||
        e.archetype === 'drone' ||
        e.archetype === 'pilot';

      if (isVehicleSteering) {
        return {
          moveX: inp.moveX,
          moveZ: inp.moveZ,
          steer: -inp.moveX,
          throttle: -inp.moveZ,
          vertical: inp.jump ? 1 : inp.descend ? -1 : 0,
          jump: inp.jump,
          boost: inp.boost,
          drift: inp.boost && Math.abs(inp.moveX) > 0.3,
        };
      }

      // Camera-aligned movement for humanoids, horses, wolves, and flying dragons
      const forwardX = -Math.sin(this.cameraYaw);
      const forwardZ = -Math.cos(this.cameraYaw);
      const rightX = Math.cos(this.cameraYaw);
      const rightZ = -Math.sin(this.cameraYaw);
      const wx = rightX * inp.moveX + forwardX * -inp.moveZ;
      const wz = rightZ * inp.moveX + forwardZ * -inp.moveZ;
      return {
        moveX: wx,
        moveZ: wz,
        vertical: inp.jump ? 1 : inp.descend ? -1 : 0,
        jump: inp.jump,
        boost: inp.boost,
      };
    }

    if (e.kind !== 'player' || !e.stats?.alive || !e.decision) return null;

    const latest = this.decisionRuntime.getLatest(e.id);
    if (latest) {
      e.decision.currentAction = latest.selectedAction;
      e.decision.targetId = latest.targetId;
      e.decision.scores = latest.scores;
      e.decision.lastLatencyMs = latest.latencyMs;
    }

    const action = e.decision.currentAction;
    const target = e.decision.targetId ? this.ecs.getEntity(e.decision.targetId) : null;

    if (e.decision.spec.archetype === 'racer_ai') {
      // Smooth oval circuit racing along Neon Alpine track (rx=46, rz=60)
      if (e.controller) e.controller.patrolAngle += 0.012;
      const ang = e.controller?.patrolAngle ?? 0;
      const tx = Math.cos(ang + 0.32) * 46;
      const tz = Math.sin(ang + 0.32) * 60;
      const desiredYaw = Math.atan2(tx - e.transform.x, tz - e.transform.z);
      return {
        moveX: 0,
        moveZ: -1,
        desiredYaw,
        throttle: 0.92,
        jump: false,
        boost: Math.sin(this.elapsedSec * 1.4 + ang) > 0.55,
      };
    }

    if (action === 'patrol' || !target) {
      if (e.controller) {
        e.controller.patrolAngle += e.canFly ? 0.01 : 0.008;
        const rad = Math.max(6, e.controller.patrolRadius);
        const tx = e.controller.patrolOriginX + Math.cos(e.controller.patrolAngle) * rad;
        const tz = e.controller.patrolOriginZ + Math.sin(e.controller.patrolAngle) * rad;
        const dx = tx - e.transform.x;
        const dz = tz - e.transform.z;
        const dist = Math.hypot(dx, dz) || 1;
        const targetY = e.canFly ? (this.currentScenario.id === 'sc_orbital_sector' ? 20 : 22) : e.transform.y;
        return {
          moveX: (dx / dist) * 0.55,
          moveZ: (dz / dist) * 0.55,
          vertical: e.canFly ? Math.max(-0.5, Math.min(0.5, (targetY - e.transform.y) * 0.25)) : 0,
          jump: false,
          boost: false,
        };
      }
      return null;
    }

    const dx = target.transform.x - e.transform.x;
    const dz = target.transform.z - e.transform.z;
    const dist = Math.hypot(dx, dz) || 1;
    const nx = dx / dist;
    const nz = dz / dist;
    const vertToTarget = e.canFly
      ? Math.max(-0.7, Math.min(0.7, (target.transform.y + (this.currentScenario.id === 'sc_orbital_sector' ? 0 : 12) - e.transform.y) * 0.14))
      : 0;

    if (action === 'follow_ally') {
      if (dist < 5.5) return null;
      return { moveX: nx * 0.82, moveZ: nz * 0.82, vertical: vertToTarget, jump: false, boost: dist > 16 };
    }
    if (action === 'retreat' || action === 'flee') {
      return { moveX: -nx * 0.9, moveZ: -nz * 0.9, vertical: vertToTarget, jump: false, boost: action === 'flee' };
    }
    if (action === 'strafe') {
      const sign = e.id.charCodeAt(e.id.length - 1) % 2 === 0 ? 1 : -1;
      return {
        moveX: -nz * sign * 0.85,
        moveZ: nx * sign * 0.85,
        vertical: vertToTarget,
        desiredYaw: Math.atan2(dx, dz),
        jump: false,
        boost: e.archetype === 'drone',
      };
    }
    if (action === 'pursue') {
      return { moveX: nx * 0.92, moveZ: nz * 0.92, vertical: vertToTarget, jump: false, boost: dist > 20 };
    }
    // attack_melee / use_ability
    const standOff = e.decision.spec.preferredRange;
    if (dist > standOff + 0.8) {
      return { moveX: nx * 0.65, moveZ: nz * 0.65, vertical: vertToTarget, desiredYaw: Math.atan2(dx, dz), jump: false, boost: false };
    }
    return { moveX: 0, moveZ: 0, vertical: vertToTarget, desiredYaw: Math.atan2(dx, dz), jump: false, boost: false };
  }

  private executeAiActions(_dt: number): void {
    // Only let autonomous combatants strike when in Play or cinematic Hub preview
    for (const e of this.ecs.getPlayers()) {
      if (!e.stats?.alive || !e.decision || !e.controller) continue;
      if (e.id === this.ecs.possessedEntityId || e.mount?.riderId) continue;
      if (e.controller.attackCooldown > 0) continue;

      const action = e.decision.currentAction;
      if (action !== 'attack_melee' && action !== 'use_ability') continue;
      const target = e.decision.targetId ? this.ecs.getEntity(e.decision.targetId) : null;
      if (!target || !target.stats?.alive || !isHostileFaction(e.faction, target.faction)) continue;

      // In Hub mode keep AI fighting light so world looks alive without killing hero before user clicks Play
      if (this.mode === 'hub' && target.id === this.ecs.possessedEntityId) continue;

      const dist = Math.hypot(target.transform.x - e.transform.x, target.transform.z - e.transform.z);
      const abIds = this.ruleEngine.getEffectiveAbilityIds(e);
      if (abIds.length === 0) continue;

      if (action === 'use_ability') {
        const chosen = abIds.find((id) => {
          const ab = this.registry.getAbility(id);
          return ab && !ab.craftRecipe && (e.inventory?.cooldowns[id] ?? 0) <= 0 && dist <= ab.range + target.radius;
        });
        if (chosen) {
          this.ruleEngine.executeAbility(e, chosen, this.currentScenario, target);
          e.controller.attackCooldown = 1.6;
        }
      } else if (dist <= 5.2 + target.radius) {
        this.ruleEngine.executeAbility(e, abIds[0], this.currentScenario, target);
        e.controller.attackCooldown = 1.4;
      }
    }
  }

  private emitNearestAiDecisionTelemetry(hero: EntityRecord | null): void {
    let best: EntityRecord | null = null;
    let bestDist = Infinity;
    for (const e of this.ecs.getPlayers()) {
      if (!e.decision || !e.stats?.alive || e.id === this.ecs.possessedEntityId) continue;
      if (e.decision.scores.length === 0) continue;
      const d = hero ? Math.hypot(e.transform.x - hero.transform.x, e.transform.z - hero.transform.z) : 0;
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    if (!best?.decision) return;
    const payload: Tier2DecisionTelemetry = {
      entityId: best.id,
      entityName: best.name,
      archetype: best.decision.spec.archetype,
      selectedAction: best.decision.currentAction,
      latencyMs: best.decision.lastLatencyMs,
      scores: best.decision.scores.slice(0, 5).map((s) => ({ action: s.action, score: s.score })),
      targetId: best.decision.targetId,
    };
    this.lastDecisionTelemetry = payload;
    this.signalBus.emit('tier2DecisionUpdated', payload);
  }

  private updateCameraAngles(dt: number): void {
    if (this.mode === 'observer') {
      this.observerYaw += this.latestInput.cameraDeltaYaw;
      this.observerPitch = Math.max(-1.25, Math.min(1.1, this.observerPitch - this.latestInput.cameraDeltaPitch));
      const spd = this.latestInput.boost ? 48 : 22;
      const fwdX = -Math.sin(this.observerYaw) * Math.cos(this.observerPitch);
      const fwdY = Math.sin(this.observerPitch);
      const fwdZ = -Math.cos(this.observerYaw) * Math.cos(this.observerPitch);
      const rightX = Math.cos(this.observerYaw);
      const rightZ = -Math.sin(this.observerYaw);
      this.observerPos.x += (rightX * this.latestInput.moveX + fwdX * -this.latestInput.moveZ) * spd * dt;
      this.observerPos.y += (fwdY * -this.latestInput.moveZ + (this.latestInput.jump ? 1 : this.latestInput.descend ? -1 : 0)) * spd * dt;
      this.observerPos.z += (rightZ * this.latestInput.moveX + fwdZ * -this.latestInput.moveZ) * spd * dt;
      return;
    }

    if (this.mode === 'play') {
      this.cameraYaw += this.latestInput.cameraDeltaYaw;
      this.cameraPitch = Math.max(-0.25, Math.min(1.15, this.cameraPitch + this.latestInput.cameraDeltaPitch));
      this.cameraDistance = Math.max(5.5, Math.min(34, this.cameraDistance + this.latestInput.wheelDelta * 1.4));
    }
  }

  private updateCameraTransform(dt: number, hero: EntityRecord | null): void {
    if (this.mode === 'hub') {
      // Breathtaking slow cinematic orbit over the live Valley/Harbor/Dragon Peak on frame 1!
      const orbitAngle = this.elapsedSec * 0.14 + 0.55;
      const centerX = hero ? hero.transform.x : 0;
      const centerY = hero ? hero.transform.y + 3.2 : 5.5;
      const centerZ = hero ? hero.transform.z - 8 : -2;
      const radius = this.currentScenario.id === 'sc_orbital_sector' ? 38 : 26;
      this.worldCamera.position.set(
        centerX + Math.sin(orbitAngle) * radius,
        centerY + 9.5 + Math.sin(this.elapsedSec * 0.3) * 1.8,
        centerZ + Math.cos(orbitAngle) * radius,
      );
      this.worldCamera.lookAt(centerX, centerY - 0.5, centerZ - 4);
      return;
    }

    if (this.mode === 'observer') {
      this.worldCamera.position.copy(this.observerPos);
      this.tmpVecA.set(
        this.observerPos.x - Math.sin(this.observerYaw) * Math.cos(this.observerPitch) * 20,
        this.observerPos.y + Math.sin(this.observerPitch) * 20,
        this.observerPos.z - Math.cos(this.observerYaw) * Math.cos(this.observerPitch) * 20,
      );
      this.worldCamera.lookAt(this.tmpVecA);
      return;
    }

    if (!hero) return;
    const mount = hero.mount?.ridingId ? this.ecs.getEntity(hero.mount.ridingId) : null;
    const anchor = mount ?? hero;

    const adaptiveDist =
      mount?.mount?.vehicleClass === 'ship'
        ? Math.max(this.cameraDistance, 22)
        : mount?.mount?.vehicleClass === 'spaceship'
          ? Math.max(this.cameraDistance, 17)
          : mount?.mount?.vehicleClass === 'car'
            ? Math.max(this.cameraDistance, 13.5)
            : anchor.canFly
              ? Math.max(this.cameraDistance, 16)
              : this.cameraDistance;

    // Gentle auto-follow behind moving vehicles
    if (mount && Math.hypot(anchor.velocity.vx, anchor.velocity.vz) > 4.0 && Math.abs(this.latestInput.cameraDeltaYaw) < 0.0005) {
      const targetCamYaw = normalizeAngle(anchor.transform.rotY + Math.PI);
      const diff = normalizeAngle(targetCamYaw - this.cameraYaw);
      this.cameraYaw = normalizeAngle(this.cameraYaw + diff * Math.min(1, dt * 2.8));
    }

    this.tmpVecA.set(anchor.transform.x, anchor.transform.y + anchor.height * 0.85, anchor.transform.z);
    this.cameraLookAt.lerp(this.tmpVecA, Math.min(1, dt * 10));

    const camX = this.cameraLookAt.x + Math.sin(this.cameraYaw) * Math.cos(this.cameraPitch) * adaptiveDist;
    const camZ = this.cameraLookAt.z + Math.cos(this.cameraYaw) * Math.cos(this.cameraPitch) * adaptiveDist;
    const camYRaw = this.cameraLookAt.y + Math.sin(this.cameraPitch) * adaptiveDist + 1.2;
    const terrainFloor =
      this.currentScenario.id === 'sc_orbital_sector' ? -999 : sampleTerrainHeight(this.currentScenario.id, camX, camZ) + 1.5;

    this.tmpVecB.set(camX, Math.max(camYRaw, terrainFloor), camZ);
    this.worldCamera.position.lerp(this.tmpVecB, Math.min(1, dt * 9));

    // Apply decaying hit-shake unless user prefers reduced motion
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (this.cameraShake > 0.01 && !reducedMotion) {
      const mag = this.cameraShake * 0.45;
      this.worldCamera.position.x += Math.sin(this.elapsedSec * 57.3) * mag;
      this.worldCamera.position.y += Math.cos(this.elapsedSec * 63.1) * mag * 0.7;
    }

    this.worldCamera.lookAt(this.cameraLookAt);
  }

  private detachRidersFromMount(mountId: string): void {
    for (const [rid, rSlot] of this.entityVisuals.entries()) {
      if (rSlot.attachedToParentId === mountId && rSlot.asset) {
        this.worldScene.add(rSlot.asset.root);
        rSlot.asset.root.visible = true;
        rSlot.attachedToParentId = null;
        const rider = this.ecs.getEntity(rid);
        if (rider && (rider.animState === 'mounted_ride' || rider.animState === 'vehicle_pilot')) {
          rider.animState = 'idle';
        }
      }
    }
  }

  private syncEntityVisuals(dt: number): void {
    // Cleanup removed entities (detach any riders first so mount.dispose() never destroys rider meshes)
    for (const [id, slot] of this.entityVisuals.entries()) {
      if (!this.ecs.hasEntity(id)) {
        this.detachRidersFromMount(id);
        if (slot.asset) {
          slot.asset.root.parent?.remove(slot.asset.root);
          slot.asset.dispose();
        }
        if (slot.lootGroup) {
          this.worldScene.remove(slot.lootGroup);
          disposeObjectTree(slot.lootGroup);
        }
        this.entityVisuals.delete(id);
      }
    }

    // Pass 1: Ensure visual assets exist & apply material updates
    for (const e of this.ecs.getAllEntities()) {
      let slot = this.entityVisuals.get(e.id);
      if (!slot || e.dirtyVisual) {
        if (slot?.asset) {
          this.detachRidersFromMount(e.id);
          slot.asset.root.parent?.remove(slot.asset.root);
          slot.asset.dispose();
        }
        if (slot?.lootGroup) {
          this.worldScene.remove(slot.lootGroup);
          disposeObjectTree(slot.lootGroup);
        }

        slot = { blueprintId: e.blueprintId, lastRotY: e.transform.rotY, attachedToParentId: null };
        if (e.kind === 'loot' && e.loot) {
          slot.lootGroup = buildLootBeacon(e.loot.itemName, e.loot.element);
          this.worldScene.add(slot.lootGroup);
        } else if (e.kind === 'player') {
          const bp = this.registry.getPlayer(e.blueprintId);
          if (bp) {
            if (bp.glbUrl && !this.glbRoots.has(bp.id)) {
              void this.ensureGlbUrlLoaded(bp.glbUrl, bp.id);
            }
            const equippedItems: ItemBlueprint[] = [];
            if (e.inventory) {
              for (const itemId of Object.values(e.inventory.equipped)) {
                if (!itemId) continue;
                const it = this.registry.getItem(itemId);
                if (it) equippedItems.push(it);
              }
            }
            const customGlb = (bp.glbAssetId ? this.glbRoots.get(bp.glbAssetId) : undefined) ?? this.glbRoots.get(bp.id);
            slot.asset = buildPlayerVisual(bp, equippedItems, customGlb?.root, customGlb?.animations);
            this.worldScene.add(slot.asset.root);
          }
        } else if (e.kind === 'item') {
          const bp = e.vehicleItem ?? this.registry.getItem(e.blueprintId);
          if (bp) {
            if (bp.glbUrl && !this.glbRoots.has(bp.id)) {
              void this.ensureGlbUrlLoaded(bp.glbUrl, bp.id);
            }
            const customGlb = (bp.glbAssetId ? this.glbRoots.get(bp.glbAssetId) : undefined) ?? this.glbRoots.get(bp.id);
            slot.asset = buildItemVisual(bp, customGlb?.root, customGlb?.animations);
            this.worldScene.add(slot.asset.root);
          }
        }
        this.entityVisuals.set(e.id, slot);
        e.dirtyVisual = false;
        e.dirtyMaterial = false;
      } else if (e.dirtyMaterial && slot.asset) {
        // Uniform/property-only fast path without rebuilding mesh tree
        if (e.kind === 'player') {
          const bp = this.registry.getPlayer(e.blueprintId);
          if (bp) slot.asset.updateMaterial(bp.material);
        } else if (e.kind === 'item') {
          const bp = e.vehicleItem ?? this.registry.getItem(e.blueprintId);
          if (bp) slot.asset.updateMaterial(bp.material);
        }
        e.dirtyMaterial = false;
      }
    }

    // Pass 2: Attach riders to mount/vehicle sockets, control closed-cockpit visibility, and animate
    for (const e of this.ecs.getAllEntities()) {
      const slot = this.entityVisuals.get(e.id);
      if (!slot) continue;

      if (slot.lootGroup) {
        slot.lootGroup.position.set(e.transform.x, e.transform.y, e.transform.z);
        slot.lootGroup.rotation.y = e.transform.rotY;
        continue;
      }

      if (!slot.asset) continue;

      const ridingId = e.mount?.ridingId ?? null;
      const mountEnt = ridingId ? this.ecs.getEntity(ridingId) : null;
      const mountSlot = mountEnt ? this.entityVisuals.get(mountEnt.id) : null;

      if (mountEnt && mountSlot?.asset) {
        const isVehicle = Boolean(mountEnt.mount?.isVehicle);
        const socketNode = isVehicle
          ? (mountSlot.asset.sockets.pilot_socket ?? mountSlot.asset.root)
          : (mountSlot.asset.sockets.saddle_socket ?? mountSlot.asset.root);

        if (slot.asset.root.parent !== socketNode) {
          socketNode.add(slot.asset.root);
          slot.attachedToParentId = mountEnt.id;
        }
        if (socketNode === mountSlot.asset.root) {
          slot.asset.root.position.set(0, mountEnt.height * (isVehicle ? 0.45 : 0.68), 0);
        } else {
          slot.asset.root.position.set(0, 0, 0);
        }
        slot.asset.root.rotation.set(0, 0, 0);

        if (isVehicle) {
          e.animState = 'vehicle_pilot';
          const userFlag = mountSlot.asset.root.userData?.closedCockpit;
          const vehClass = mountEnt.vehicleItem?.vehicleClass ?? mountEnt.mount?.vehicleClass ?? '';
          const hideRider =
            userFlag === true || (userFlag === undefined && CLOSED_COCKPIT_CLASSES.has(vehClass));
          slot.asset.root.visible = !hideRider;
        } else {
          e.animState = 'mounted_ride';
          slot.asset.root.visible = true;
        }

        if (slot.asset.root.visible) {
          this.animationSystem.updateAssetAnimation(
            slot.asset,
            e.animState,
            Math.hypot(mountEnt.velocity.vx, mountEnt.velocity.vz),
            dt,
            this.elapsedSec,
            0,
            e.elemental.hitFlash,
          );
        }
        continue;
      }

      // Detached / dismounted: restore worldScene parenting, visibility, and idle state
      if (slot.attachedToParentId || slot.asset.root.parent !== this.worldScene) {
        this.worldScene.add(slot.asset.root);
        slot.asset.root.visible = true;
        slot.attachedToParentId = null;
        if (e.animState === 'mounted_ride' || e.animState === 'vehicle_pilot') {
          e.animState = 'idle';
        }
      }

      slot.asset.root.position.set(e.transform.x, e.transform.y, e.transform.z);
      slot.asset.root.rotation.set(e.transform.rotX, e.transform.rotY, e.transform.rotZ);

      // Update animation state heuristically from velocity when not in attack/hit/death timer
      const speed = Math.hypot(e.velocity.vx, e.velocity.vz);
      if (e.animTimer > 0) {
        e.animTimer = Math.max(0, e.animTimer - dt);
      } else if (e.stats && !e.stats.alive) {
        e.animState = 'death';
      } else if (e.canFly && !e.velocity.onGround) {
        e.animState = 'fly';
      } else if (!e.velocity.onGround && !e.velocity.inWater && e.velocity.vy > 1.2) {
        e.animState = 'jump';
      } else if (e.archetype === 'horse' || e.archetype === 'wolf') {
        e.animState = speed > 10 ? 'gallop' : speed > 1.2 ? 'walk' : 'idle';
      } else {
        e.animState = speed > 10 ? 'run' : speed > 1.2 ? 'walk' : 'idle';
      }

      const deltaYaw = normalizeAngle(e.transform.rotY - slot.lastRotY);
      slot.lastRotY = e.transform.rotY;
      const bankAngle = Math.max(-0.6, Math.min(0.6, (deltaYaw / Math.max(0.008, dt)) * 0.16));

      this.animationSystem.updateAssetAnimation(
        slot.asset,
        e.animState,
        speed,
        dt,
        this.elapsedSec,
        bankAngle,
        e.elemental.hitFlash,
        (notifier, clip) => {
          this.signalBus.emit('animationNotifier', { entityId: e.id, notifier, clip });
        },
      );
    }
  }

  private syncProjectiles(): void {
    const projs = this.physics.getProjectiles();
    const aliveIds = new Set<string>();
    for (const p of projs) {
      aliveIds.add(p.id);
      if (!this.activeProjectileIds.has(p.id)) {
        this.vfx.spawnProjectileMesh(p.id, p.element, p.radius);
        this.activeProjectileIds.add(p.id);
      }
      this.tmpVecA.set(p.x, p.y, p.z);
      this.vfx.updateProjectileMesh(p.id, this.tmpVecA);
    }
    for (const id of Array.from(this.activeProjectileIds)) {
      if (!aliveIds.has(id)) {
        this.vfx.removeProjectileMesh(id);
        this.activeProjectileIds.delete(id);
      }
    }
  }

  private syncPeerBeacons(): void {
    const peers = this.multiplayer.getPeers().filter((p) => !p.isSelf);
    const activeIds = new Set<string>();

    for (const peer of peers) {
      activeIds.add(peer.clientId);
      let beacon = this.peerBeacons.get(peer.clientId);
      if (!beacon) {
        beacon = new THREE.Group();
        const mat = new THREE.MeshStandardMaterial({
          color: peer.color,
          emissive: new THREE.Color(peer.color),
          emissiveIntensity: 1.9,
          metalness: 0.5,
          roughness: 0.25,
        });
        const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), mat);
        diamond.position.y = 2.6;
        const ringMat = new THREE.MeshBasicMaterial({
          color: peer.color,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.06, 8, 24), ringMat);
        ring.rotation.x = Math.PI * 0.5;
        ring.position.y = 0.2;
        beacon.add(diamond, ring);
        this.worldScene.add(beacon);
        this.peerBeacons.set(peer.clientId, beacon);
      }
      beacon.position.set(peer.x, peer.y, peer.z);
      beacon.rotation.y = this.elapsedSec * 1.4;
    }

    for (const [id, beacon] of this.peerBeacons.entries()) {
      if (!activeIds.has(id)) {
        this.worldScene.remove(beacon);
        disposeObjectTree(beacon);
        this.peerBeacons.delete(id);
      }
    }
  }
}
