import type {
  AiJobTrace,
  AiProactiveSuggestion,
  AtmosphereState,
  BlueprintKind,
  ElementType,
  MultiplayerPeer,
  SocketName,
  Tier2DecisionTelemetry,
} from './schemas';

export type EngineMode = 'hub' | 'play' | 'studio' | 'observer';
export type InputDeviceMode = 'keyboard' | 'gamepad' | 'touch';
export type InputPreference = 'auto' | InputDeviceMode;

export interface TelemetrySnapshot {
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  entityCount: number;
  backend: 'webgpu' | 'webgl2';
  qualityTier: 'mobile' | 'desktop';
  activeWorldId: string;
  possessedEntityId: string | null;
  mountedEntityId: string | null;
  altitude: number;
  zone: 'land' | 'water' | 'air' | 'space';
}

export interface SignalMap {
  entitySpawned: { entityId: string; blueprintId: string; name: string; kind: 'player' | 'item' | 'loot' | 'prop' };
  entityDestroyed: { entityId: string; reason: string };
  playerPossessed: { entityId: string; previousEntityId: string | null; name: string };
  playerMounted: { riderId: string; targetId: string; targetName: string; targetKind: 'mount' | 'vehicle'; socket: SocketName };
  playerDismounted: { riderId: string; targetId: string };
  abilityExecuted: { casterId: string; abilityId: string; abilityName: string; element: ElementType; targetId?: string };
  damageDealt: { sourceId: string; targetId: string; amount: number; element: ElementType; isCrit: boolean; remainingHp: number };
  elementalReaction: { reaction: 'vapor_explosivo' | 'eletrocucao' | 'estilhacar' | 'choque_termico'; label: string; x: number; y: number; z: number; bonusDamage: number };
  itemCrafted: { crafterId: string; itemId: string; itemName: string; consumed: string[] };
  itemDropped: { entityId: string; itemId: string; itemName: string; x: number; y: number; z: number };
  itemPickedUp: { playerId: string; itemId: string; itemName: string };
  eventStarted: { eventId: string; name: string; kind: string; durationSec?: number; description: string };
  eventUpdated: { eventId: string; name: string; progress: number; remainingSec?: number; objectiveText: string };
  eventCompleted: { eventId: string; name: string; success: boolean; rewardText?: string };
  worldLoaded: { worldId: string; worldName: string; scenarioId: string; entityCount: number };
  atmosphereChanged: AtmosphereState;
  aiJobUpdated: AiJobTrace;
  aiProactiveSuggestion: AiProactiveSuggestion;
  hotReloadApplied: { jobId: string; label: string; kind: BlueprintKind | 'atmosphere' | 'composite'; snapshotId: string; entityIds: string[] };
  hotReloadRolledBack: { snapshotId: string; reason: string };
  tier2DecisionUpdated: Tier2DecisionTelemetry;
  multiplayerPeerUpdated: { roomId: string; transport: 'supabase' | 'local-channel'; peers: MultiplayerPeer[] };
  studioStateChanged: { blueprintId: string | null; mode: EngineMode };
  animationNotifier: { entityId: string; notifier: string; clip: string };
  telemetryTick: TelemetrySnapshot;
  modeChanged: { mode: EngineMode; previous: EngineMode };
  inputDeviceChanged: {
    active: InputDeviceMode;
    preference: InputPreference;
    gamepadName: string | null;
    gamepadCount: number;
  };
  toast: { id: string; level: 'info' | 'success' | 'warning' | 'error'; title: string; detail?: string };
}

export type SignalKey = keyof SignalMap;

export interface SignalLogEntry {
  id: number;
  timestamp: number;
  signal: SignalKey;
  summary: string;
}

type Listener<K extends SignalKey> = (payload: SignalMap[K]) => void;

const MAX_LOG_SIZE = 80;

const SILENT_LOG_SIGNALS = new Set<SignalKey>(['telemetryTick', 'tier2DecisionUpdated']);

function summarizeSignal<K extends SignalKey>(signal: K, payload: SignalMap[K]): string {
  switch (signal) {
    case 'entitySpawned': {
      const p = payload as SignalMap['entitySpawned'];
      return `Spawn ${p.name} (${p.kind})`;
    }
    case 'damageDealt': {
      const p = payload as SignalMap['damageDealt'];
      return `Dano ${Math.round(p.amount)} [${p.element}]${p.isCrit ? ' CRIT' : ''}`;
    }
    case 'elementalReaction': {
      const p = payload as SignalMap['elementalReaction'];
      return `Reação: ${p.label} (+${Math.round(p.bonusDamage)})`;
    }
    case 'playerPossessed': {
      const p = payload as SignalMap['playerPossessed'];
      return `Possuído: ${p.name}`;
    }
    case 'playerMounted': {
      const p = payload as SignalMap['playerMounted'];
      return `Montou em ${p.targetName} (${p.socket})`;
    }
    case 'playerDismounted':
      return 'Desmontou';
    case 'abilityExecuted': {
      const p = payload as SignalMap['abilityExecuted'];
      return `Ability: ${p.abilityName} [${p.element}]`;
    }
    case 'itemCrafted': {
      const p = payload as SignalMap['itemCrafted'];
      return `Craft: ${p.itemName}`;
    }
    case 'itemPickedUp': {
      const p = payload as SignalMap['itemPickedUp'];
      return `Coletou: ${p.itemName}`;
    }
    case 'eventStarted': {
      const p = payload as SignalMap['eventStarted'];
      return `Evento iniciado: ${p.name}`;
    }
    case 'eventCompleted': {
      const p = payload as SignalMap['eventCompleted'];
      return `Evento ${p.success ? 'concluído' : 'encerrado'}: ${p.name}`;
    }
    case 'hotReloadApplied': {
      const p = payload as SignalMap['hotReloadApplied'];
      return `Hot-Reload: ${p.label}`;
    }
    case 'hotReloadRolledBack': {
      const p = payload as SignalMap['hotReloadRolledBack'];
      return `Rollback: ${p.reason}`;
    }
    case 'aiJobUpdated': {
      const p = payload as SignalMap['aiJobUpdated'];
      return `IA [${p.status}]: ${p.prompt.slice(0, 42)}`;
    }
    case 'worldLoaded': {
      const p = payload as SignalMap['worldLoaded'];
      return `Mundo: ${p.worldName} (${p.entityCount} ent.)`;
    }
    case 'atmosphereChanged': {
      const p = payload as SignalMap['atmosphereChanged'];
      return `Clima: ${p.preset}`;
    }
    case 'animationNotifier': {
      const p = payload as SignalMap['animationNotifier'];
      return `Anim ${p.clip}: ${p.notifier}`;
    }
    case 'inputDeviceChanged': {
      const p = payload as SignalMap['inputDeviceChanged'];
      return `Controle: ${p.active}${p.gamepadName ? ` (${p.gamepadName.slice(0, 24)})` : ''}`;
    }
    default:
      return String(signal);
  }
}

export class SignalBus {
  private listeners = new Map<SignalKey, Set<Listener<never>>>();
  private history: SignalLogEntry[] = [];
  private seq = 0;

  on<K extends SignalKey>(signal: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(signal);
    if (!set) {
      set = new Set();
      this.listeners.set(signal, set);
    }
    set.add(listener as Listener<never>);
    return () => {
      this.off(signal, listener);
    };
  }

  off<K extends SignalKey>(signal: K, listener: Listener<K>): void {
    const set = this.listeners.get(signal);
    if (!set) return;
    set.delete(listener as Listener<never>);
  }

  emit<K extends SignalKey>(signal: K, payload: SignalMap[K]): void {
    if (!SILENT_LOG_SIGNALS.has(signal)) {
      this.history.push({
        id: ++this.seq,
        timestamp: Date.now(),
        signal,
        summary: summarizeSignal(signal, payload),
      });
      if (this.history.length > MAX_LOG_SIZE) {
        this.history.shift();
      }
    }
    const set = this.listeners.get(signal);
    if (!set || set.size === 0) return;
    for (const fn of set) {
      (fn as Listener<K>)(payload);
    }
  }

  getHistory(): readonly SignalLogEntry[] {
    return this.history;
  }

  clearHistory(): void {
    this.history = [];
  }

  clearListeners(): void {
    this.listeners.clear();
  }
}
