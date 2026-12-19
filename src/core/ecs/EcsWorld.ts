import type {
  AnimationState,
  AtmosphereState,
  DecisionModelSpec,
  ElementType,
  Faction,
  ItemBlueprint,
  SocketName,
  WorldPhysicsRules,
} from '../schemas';

export interface TransformComponent {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scale: number;
}

export interface VelocityComponent {
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  inWater: boolean;
}

export interface PlayerStatsComponent {
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  attack: number;
  defense: number;
  speed: number;
  alive: boolean;
  respawnTimer: number;
}

export interface InventoryComponent {
  items: Array<{ itemId: string; qty: number }>;
  equipped: Partial<Record<SocketName, string>>;
  abilityIds: string[];
  cooldowns: Record<string, number>;
}

export interface ControllerComponent {
  mode: 'human' | 'ai' | 'network' | 'parked';
  peerId?: string;
  patrolOriginX: number;
  patrolOriginZ: number;
  patrolRadius: number;
  patrolAngle: number;
  attackCooldown: number;
}

export interface MountStateComponent {
  riderId: string | null;
  ridingId: string | null;
  mountable: boolean;
  isVehicle: boolean;
  vehicleClass?: 'car' | 'ship' | 'spaceship';
  seatSocket: SocketName;
  maxSpeed: number;
}

export interface ElementalStatusComponent {
  element: ElementType | null;
  remainingSec: number;
  hitFlash: number;
}

export interface DecisionStateComponent {
  spec: DecisionModelSpec;
  currentAction: string;
  targetId: string | null;
  scores: Array<{ action: string; score: number }>;
  lastLatencyMs: number;
}

export interface LootDropComponent {
  itemId: string;
  itemName: string;
  qty: number;
  ttlSec: number;
  element: ElementType;
}

export interface EntityRecord {
  id: string;
  name: string;
  blueprintId: string;
  kind: 'player' | 'item' | 'loot' | 'prop';
  faction: Faction;
  archetype: string;
  canFly: boolean;
  transform: TransformComponent;
  velocity: VelocityComponent;
  radius: number;
  height: number;
  animState: AnimationState;
  animTimer: number;
  stats?: PlayerStatsComponent;
  inventory?: InventoryComponent;
  controller?: ControllerComponent;
  mount?: MountStateComponent;
  elemental: ElementalStatusComponent;
  decision?: DecisionStateComponent;
  loot?: LootDropComponent;
  dropItemIds: string[];
  vehicleItem?: ItemBlueprint;
  parentEntityId: string | null;
  autoDestroyWithParent: boolean;
  aiSpawnedTag?: string;
  dirtyVisual: boolean;
  dirtyMaterial: boolean;
}

export interface WorldLoreState {
  worldId: string;
  worldName: string;
  scenarioId: string;
  lore: string;
  physics: WorldPhysicsRules;
  factionsReputation: Record<string, number>;
  killsByBlueprint: Record<string, number>;
  totalKills: number;
  craftedCount: number;
  history: string[];
}

export interface EcsSnapshot {
  id: string;
  timestamp: number;
  label: string;
  entities: EntityRecord[];
  worldLore: WorldLoreState;
  atmosphere: AtmosphereState;
  possessedEntityId: string | null;
}

const MAX_SNAPSHOTS = 10;

export class EcsWorld {
  private entities = new Map<string, EntityRecord>();
  private snapshots: EcsSnapshot[] = [];
  private seq = 0;

  worldLore: WorldLoreState = {
    worldId: '',
    worldName: '',
    scenarioId: '',
    lore: '',
    physics: {
      gravity: 18,
      waterLevel: 0,
      spaceAltitude: 58,
      friendlyFire: false,
      elementalReactionsEnabled: true,
      maxShadowLights: 4,
    },
    factionsReputation: {},
    killsByBlueprint: {},
    totalKills: 0,
    craftedCount: 0,
    history: [],
  };

  atmosphere: AtmosphereState = {
    preset: 'golden_sunset',
    skyZenith: '#0b1e48',
    skyHorizon: '#e5955a',
    fogColor: '#2d4365',
    fogDensity: 0.0028,
    sunElevation: 0.32,
    sunAzimuth: 0.85,
    sunColor: '#ffd3a1',
    sunIntensity: 2.4,
    ambientColor: '#5279b8',
    ambientIntensity: 0.75,
    stormIntensity: 0,
    seaRoughness: 0.35,
    spaceBlend: 0,
  };

  possessedEntityId: string | null = null;

  nextId(prefix: string): string {
    return `${prefix}_${++this.seq}`;
  }

  addEntity(record: EntityRecord): EntityRecord {
    this.entities.set(record.id, record);
    return record;
  }

  getEntity(id: string): EntityRecord | undefined {
    return this.entities.get(id);
  }

  hasEntity(id: string): boolean {
    return this.entities.has(id);
  }

  getAllEntities(): EntityRecord[] {
    return Array.from(this.entities.values());
  }

  getPlayers(): EntityRecord[] {
    const out: EntityRecord[] = [];
    for (const e of this.entities.values()) {
      if (e.kind === 'player') out.push(e);
    }
    return out;
  }

  getMountables(): EntityRecord[] {
    const out: EntityRecord[] = [];
    for (const e of this.entities.values()) {
      if (e.mount && (e.mount.mountable || e.mount.isVehicle)) out.push(e);
    }
    return out;
  }

  getLoot(): EntityRecord[] {
    const out: EntityRecord[] = [];
    for (const e of this.entities.values()) {
      if (e.kind === 'loot') out.push(e);
    }
    return out;
  }

  /** Removes entity and recursively destroys children tagged with autoDestroyWithParent (ChildOf semantics). */
  removeEntity(id: string): string[] {
    const removed: string[] = [];
    const stack = [id];
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (!this.entities.has(current)) continue;
      for (const candidate of this.entities.values()) {
        if (candidate.parentEntityId === current && candidate.autoDestroyWithParent) {
          stack.push(candidate.id);
        }
      }
      this.entities.delete(current);
      removed.push(current);
      if (this.possessedEntityId === current) {
        this.possessedEntityId = null;
      }
    }
    return removed;
  }

  clear(): void {
    this.entities.clear();
    this.snapshots = [];
    this.possessedEntityId = null;
  }

  clearSnapshots(): void {
    this.snapshots = [];
  }

  get size(): number {
    return this.entities.size;
  }

  createSnapshot(label: string): EcsSnapshot {
    const snap: EcsSnapshot = {
      id: `snap_${Date.now()}_${++this.seq}`,
      timestamp: Date.now(),
      label,
      entities: structuredClone(Array.from(this.entities.values())),
      worldLore: structuredClone(this.worldLore),
      atmosphere: structuredClone(this.atmosphere),
      possessedEntityId: this.possessedEntityId,
    };
    this.snapshots.push(snap);
    if (this.snapshots.length > MAX_SNAPSHOTS) {
      this.snapshots.shift();
    }
    return snap;
  }

  restoreSnapshot(snapshotId?: string): EcsSnapshot | null {
    const idx = snapshotId
      ? this.snapshots.findIndex((s) => s.id === snapshotId)
      : this.snapshots.length - 1;
    if (idx < 0) return null;
    const snap = this.snapshots[idx];
    this.entities.clear();
    for (const e of structuredClone(snap.entities)) {
      e.dirtyVisual = true;
      e.dirtyMaterial = true;
      this.entities.set(e.id, e);
    }
    this.worldLore = structuredClone(snap.worldLore);
    this.atmosphere = structuredClone(snap.atmosphere);
    this.possessedEntityId = snap.possessedEntityId;
    this.snapshots.splice(idx, 1);
    return snap;
  }

  getSnapshots(): readonly EcsSnapshot[] {
    return this.snapshots;
  }
}
