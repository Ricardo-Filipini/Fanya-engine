import type { RealtimeChannel } from '@supabase/supabase-js';
import type { SupabaseService } from '../backend/SupabaseService';
import type { SignalBus } from '../core/SignalBus';
import {
  BlueprintEnvelopeSchema,
  MultiplayerStatePacketSchema,
  type BlueprintEnvelope,
  type MultiplayerPeer,
  type MultiplayerStatePacket,
} from '../core/schemas';

import type { ElementType } from '../core/schemas';

export type MultiplayerTransport = 'supabase' | 'local-channel';

export interface MultiplayerProfile {
  displayName?: string;
  color?: string;
}

export interface PublicRoomSummary {
  roomId: string;
  worldId: string;
  worldName: string;
  hostName: string;
  playerCount: number;
  updatedAt: number;
}

export interface RemoteCombatEvent {
  senderId: string;
  targetBlueprintId: string;
  targetName: string;
  amount: number;
  element: ElementType;
  x: number;
  y: number;
  z: number;
}

export type LocalStateInput = Omit<
  MultiplayerStatePacket,
  'clientId' | 'displayName' | 'roomId' | 'color' | 'ts'
> &
  Partial<Pick<MultiplayerStatePacket, 'displayName' | 'color'>>;

type HotReloadListener = (
  envelope: BlueprintEnvelope,
  senderId: string,
  spawnPosition?: [number, number, number],
) => void;

type CombatEventListener = (evt: RemoteCombatEvent) => void;

interface WireMessage {
  kind: 'state' | 'hot_reload' | 'combat_event' | 'leave';
  senderId: string;
  packet?: unknown;
  envelope?: unknown;
  spawnPosition?: unknown;
  combatEvent?: unknown;
}

const VALID_ELEMENTS = new Set<string>(['physical', 'fire', 'water', 'ice', 'lightning', 'solar', 'arcane']);
const BROADCAST_INTERVAL_MS = 66; // ~15 Hz
const PEER_STALE_MS = 6000;
const PRUNE_INTERVAL_MS = 1500;
const HOT_RELOAD_RATE_WINDOW_MS = 10_000;
const HOT_RELOAD_RATE_MAX = 5;
const COMBAT_RATE_WINDOW_MS = 1_000;
const COMBAT_RATE_MAX = 20;
const LOBBY_CHANNEL_NAME = 'fanya-lobby-v1';

const PEER_PALETTE = ['#38bdf8', '#22d3ee', '#f59e0b', '#34d399', '#fb7185', '#a78bfa', '#f97316'];

function generateClientId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `peer_${Date.now().toString(36)}_${rand}`;
}

function pickColor(seed: string): string {
  let sum = 0;
  for (let i = 0; i < seed.length; i++) sum += seed.charCodeAt(i);
  return PEER_PALETTE[sum % PEER_PALETTE.length];
}

function sanitizeSpawnPosition(raw: unknown): [number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 3) return undefined;
  const [x, y, z] = raw;
  if (
    typeof x !== 'number' || !Number.isFinite(x) ||
    typeof y !== 'number' || !Number.isFinite(y) ||
    typeof z !== 'number' || !Number.isFinite(z)
  ) {
    return undefined;
  }
  return [
    Math.max(-500, Math.min(500, x)),
    Math.max(-100, Math.min(300, y)),
    Math.max(-500, Math.min(500, z)),
  ];
}

function sanitizeCombatEvent(raw: unknown, fallbackSender?: string): RemoteCombatEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const senderId =
    typeof obj.senderId === 'string' && obj.senderId.trim()
      ? obj.senderId.trim().slice(0, 80)
      : fallbackSender ?? '';
  if (!senderId) return null;
  const targetBlueprintId = typeof obj.targetBlueprintId === 'string' ? obj.targetBlueprintId.trim().slice(0, 120) : '';
  const targetName = typeof obj.targetName === 'string' ? obj.targetName.trim().slice(0, 80) : '';
  const amount = Number(obj.amount);
  const x = Number(obj.x);
  const y = Number(obj.y);
  const z = Number(obj.z);
  const element = typeof obj.element === 'string' && VALID_ELEMENTS.has(obj.element) ? (obj.element as ElementType) : 'physical';
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    return null;
  }
  return {
    senderId,
    targetBlueprintId,
    targetName,
    amount: Math.max(1, Math.min(250, amount)),
    element,
    x: Math.max(-500, Math.min(500, x)),
    y: Math.max(-100, Math.min(300, y)),
    z: Math.max(-500, Math.min(500, z)),
  };
}

export class MultiplayerManager {
  private readonly clientId = generateClientId();
  private displayName = `Criador-${this.clientId.slice(-4).toUpperCase()}`;
  private color = pickColor(this.clientId);
  private roomId: string | null = null;
  private transport: MultiplayerTransport = 'local-channel';

  private peers = new Map<string, MultiplayerPeer>();
  private hotReloadHistory = new Map<string, number[]>();
  private combatHistory = new Map<string, number[]>();
  private channel: BroadcastChannel | null = null;
  private realtimeChannel: RealtimeChannel | null = null;
  private lobbyChannel: RealtimeChannel | null = null;
  private pendingLobbyInfo: { roomId: string; worldId: string; worldName: string; hostName: string } | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private lastBroadcastTs = 0;
  private hotReloadListeners = new Set<HotReloadListener>();
  private combatListeners = new Set<CombatEventListener>();

  constructor(
    private readonly signalBus: SignalBus,
    private readonly supabase?: SupabaseService,
  ) {}

  getClientId(): string {
    return this.clientId;
  }

  getRoomId(): string | null {
    return this.roomId;
  }

  getTransport(): MultiplayerTransport {
    return this.transport;
  }

  getPeers(): MultiplayerPeer[] {
    return Array.from(this.peers.values());
  }

  onRemoteHotReload(listener: HotReloadListener): () => void {
    this.hotReloadListeners.add(listener);
    return () => {
      this.hotReloadListeners.delete(listener);
    };
  }

  onRemoteCombatEvent(listener: CombatEventListener): () => void {
    this.combatListeners.add(listener);
    return () => {
      this.combatListeners.delete(listener);
    };
  }

  subscribePublicLobby(onRooms: (rooms: PublicRoomSummary[]) => void): () => void {
    const supaClient = this.supabase?.getClient() ?? null;
    if (!supaClient) {
      onRooms([]);
      return () => {};
    }

    try {
      const ch = supaClient.channel(LOBBY_CHANNEL_NAME, {
        config: { presence: { key: this.clientId } },
      });

      const aggregate = () => {
        const rawState = ch.presenceState() as Record<string, Array<Record<string, unknown>>>;
        const grouped = new Map<string, PublicRoomSummary>();
        for (const presences of Object.values(rawState)) {
          for (const entry of presences) {
            const roomId = typeof entry.roomId === 'string' ? entry.roomId.trim().slice(0, 48) : '';
            if (!roomId) continue;
            const worldId = typeof entry.worldId === 'string' ? entry.worldId : 'world_vale_reinos';
            const worldName = typeof entry.worldName === 'string' ? entry.worldName : 'Vale dos Reinos';
            const hostName = typeof entry.hostName === 'string' ? entry.hostName : 'Criador';
            const updatedAt = typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now();
            const existing = grouped.get(roomId);
            if (existing) {
              existing.playerCount += 1;
              if (updatedAt > existing.updatedAt) existing.updatedAt = updatedAt;
            } else {
              grouped.set(roomId, { roomId, worldId, worldName, hostName, playerCount: 1, updatedAt });
            }
          }
        }
        onRooms(Array.from(grouped.values()).sort((a, b) => b.playerCount - a.playerCount || b.updatedAt - a.updatedAt));
      };

      ch.on('presence', { event: 'sync' }, aggregate);
      ch.on('presence', { event: 'join' }, aggregate);
      ch.on('presence', { event: 'leave' }, aggregate);
      ch.subscribe((status) => {
        if (status === 'SUBSCRIBED' && this.pendingLobbyInfo) {
          void ch.track({ ...this.pendingLobbyInfo, updatedAt: Date.now() });
        }
      });
      this.lobbyChannel = ch;

      return () => {
        if (this.lobbyChannel === ch) {
          this.lobbyChannel = null;
        }
        void ch.untrack().catch(() => {});
        void supaClient.removeChannel(ch).catch(() => {});
      };
    } catch {
      onRooms([]);
      return () => {};
    }
  }

  announceRoomInLobby(info: { roomId: string; worldId: string; worldName: string; hostName: string }): void {
    this.pendingLobbyInfo = {
      roomId: info.roomId.trim().slice(0, 48),
      worldId: info.worldId.slice(0, 120),
      worldName: info.worldName.slice(0, 80),
      hostName: info.hostName.slice(0, 48),
    };
    if (this.lobbyChannel) {
      void this.lobbyChannel.track({ ...this.pendingLobbyInfo, updatedAt: Date.now() }).catch(() => {});
    }
  }

  private checkCombatRateLimit(senderId: string): boolean {
    const now = Date.now();
    const cutoff = now - COMBAT_RATE_WINDOW_MS;
    const recent = (this.combatHistory.get(senderId) ?? []).filter((ts) => ts >= cutoff);
    if (recent.length >= COMBAT_RATE_MAX) {
      this.combatHistory.set(senderId, recent);
      return false;
    }
    recent.push(now);
    this.combatHistory.set(senderId, recent);
    return true;
  }

  private handleIncomingCombatEvent(raw: unknown, fallbackSender?: string): void {
    const evt = sanitizeCombatEvent(raw, fallbackSender);
    if (!evt || evt.senderId === this.clientId) return;
    if (!this.checkCombatRateLimit(evt.senderId)) return;
    for (const listener of this.combatListeners) {
      listener(evt);
    }
  }

  /** Exposed for tests and direct local simulation of sanitized incoming combat payloads. */
  ingestRemoteCombatEvent(raw: unknown): boolean {
    const evt = sanitizeCombatEvent(raw);
    if (!evt || evt.senderId === this.clientId) return false;
    if (!this.checkCombatRateLimit(evt.senderId)) return false;
    for (const listener of this.combatListeners) {
      listener(evt);
    }
    return true;
  }

  broadcastCombatEvent(evt: Omit<RemoteCombatEvent, 'senderId'>): void {
    if (!this.roomId) return;
    const sanitized = sanitizeCombatEvent({ ...evt, senderId: this.clientId });
    if (!sanitized) return;

    if (this.transport === 'supabase' && this.realtimeChannel) {
      void this.realtimeChannel.send({
        type: 'broadcast',
        event: 'combat_event',
        payload: sanitized,
      });
    } else if (this.channel) {
      const msg: WireMessage = { kind: 'combat_event', senderId: this.clientId, combatEvent: sanitized };
      this.channel.postMessage(msg);
    }
  }

  async joinRoom(
    roomId: string,
    profile?: MultiplayerProfile,
  ): Promise<{ roomId: string; transport: MultiplayerTransport }> {
    const cleanRoom = roomId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'vale-prime';
    await this.leaveRoom();

    if (profile?.displayName?.trim()) {
      this.displayName = profile.displayName.trim().slice(0, 48);
    }
    if (profile?.color && /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.test(profile.color)) {
      this.color = profile.color;
    }

    this.roomId = cleanRoom;
    this.peers.clear();
    this.hotReloadHistory.clear();
    this.combatHistory.clear();
    this.peers.set(this.clientId, {
      clientId: this.clientId,
      displayName: this.displayName,
      possessedEntityId: null,
      possessedName: this.displayName,
      x: 0,
      y: 3,
      z: 0,
      rotY: 0,
      animState: 'idle',
      color: this.color,
      lastSeen: Date.now(),
      isSelf: true,
    });

    const supaClient = this.supabase?.getClient() ?? null;
    if (supaClient) {
      try {
        const rt = supaClient.channel(`room:${cleanRoom}`, {
          config: {
            presence: { key: this.clientId },
            broadcast: { self: false },
          },
        });

        rt.on('broadcast', { event: 'state' }, ({ payload }) => {
          this.handleIncomingState(payload);
        });

        rt.on('broadcast', { event: 'hot_reload' }, ({ payload }) => {
          this.handleIncomingHotReload(payload);
        });

        rt.on('broadcast', { event: 'combat_event' }, ({ payload }) => {
          this.handleIncomingCombatEvent(payload);
        });

        rt.on('presence', { event: 'leave' }, ({ key }) => {
          if (typeof key === 'string' && key !== this.clientId) {
            this.hotReloadHistory.delete(key);
            this.combatHistory.delete(key);
            if (this.peers.delete(key)) {
              this.emitPeers();
            }
          }
        });

        rt.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            void rt.track({
              clientId: this.clientId,
              displayName: this.displayName,
              color: this.color,
              joinedAt: Date.now(),
            });
          }
        });

        this.realtimeChannel = rt;
        this.transport = 'supabase';
      } catch {
        this.setupLocalChannel(cleanRoom);
      }
    } else {
      this.setupLocalChannel(cleanRoom);
    }

    this.pruneTimer = setInterval(() => this.pruneStalePeers(), PRUNE_INTERVAL_MS);
    this.emitPeers();
    return { roomId: cleanRoom, transport: this.transport };
  }

  private setupLocalChannel(roomId: string): void {
    this.transport = 'local-channel';
    if (typeof BroadcastChannel === 'undefined') {
      this.channel = null;
      return;
    }

    const ch = new BroadcastChannel(`fanya-engine-room-${roomId}`);
    ch.onmessage = (event: MessageEvent<WireMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || typeof msg.senderId !== 'string') return;
      if (msg.senderId === this.clientId) return;

      if (msg.kind === 'state') {
        this.handleIncomingState(msg.packet);
      } else if (msg.kind === 'hot_reload') {
        this.handleIncomingHotReload(msg);
      } else if (msg.kind === 'combat_event') {
        this.handleIncomingCombatEvent(msg.combatEvent, msg.senderId);
      } else if (msg.kind === 'leave') {
        this.hotReloadHistory.delete(msg.senderId);
        this.combatHistory.delete(msg.senderId);
        if (this.peers.delete(msg.senderId)) {
          this.emitPeers();
        }
      }
    };
    this.channel = ch;
  }

  private checkHotReloadRateLimit(senderId: string): boolean {
    const now = Date.now();
    const cutoff = now - HOT_RELOAD_RATE_WINDOW_MS;
    const timestamps = (this.hotReloadHistory.get(senderId) ?? []).filter((ts) => ts >= cutoff);
    if (timestamps.length >= HOT_RELOAD_RATE_MAX) {
      this.hotReloadHistory.set(senderId, timestamps);
      return false;
    }
    timestamps.push(now);
    this.hotReloadHistory.set(senderId, timestamps);
    return true;
  }

  private handleIncomingState(raw: unknown): void {
    const parsed = MultiplayerStatePacketSchema.safeParse(raw);
    if (!parsed.success) return;
    const pkt = parsed.data;
    if (pkt.clientId === this.clientId || (this.roomId && pkt.roomId !== this.roomId)) return;

    this.peers.set(pkt.clientId, {
      clientId: pkt.clientId,
      displayName: pkt.displayName,
      possessedEntityId: pkt.possessedEntityId,
      possessedName: pkt.possessedName,
      x: pkt.x,
      y: pkt.y,
      z: pkt.z,
      rotY: pkt.rotY,
      animState: pkt.animState,
      color: pkt.color,
      lastSeen: Date.now(),
      isSelf: false,
    });
    this.emitPeers();
  }

  private handleIncomingHotReload(raw: unknown): void {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const msg = raw as Record<string, unknown>;
    const senderId = typeof msg.senderId === 'string' ? msg.senderId.slice(0, 80) : '';
    if (!senderId || senderId === this.clientId || !msg.envelope) return;

    if (!this.checkHotReloadRateLimit(senderId)) return;

    const parsed = BlueprintEnvelopeSchema.safeParse(msg.envelope);
    if (!parsed.success) return;

    const sanitizedSpawn = sanitizeSpawnPosition(msg.spawnPosition);
    for (const listener of this.hotReloadListeners) {
      listener(parsed.data, senderId, sanitizedSpawn);
    }
  }

  broadcastState(state: LocalStateInput): void {
    if (!this.roomId) return;

    const now = Date.now();
    if (now - this.lastBroadcastTs < BROADCAST_INTERVAL_MS) return;
    this.lastBroadcastTs = now;

    const candidate: MultiplayerStatePacket = {
      clientId: this.clientId,
      displayName: state.displayName ?? this.displayName,
      roomId: this.roomId,
      possessedEntityId: state.possessedEntityId,
      possessedName: state.possessedName,
      x: state.x,
      y: state.y,
      z: state.z,
      rotY: state.rotY,
      animState: state.animState,
      color: state.color ?? this.color,
      ts: now,
    };

    const validated = MultiplayerStatePacketSchema.safeParse(candidate);
    if (!validated.success) return;
    const pkt = validated.data;

    this.peers.set(this.clientId, {
      clientId: pkt.clientId,
      displayName: pkt.displayName,
      possessedEntityId: pkt.possessedEntityId,
      possessedName: pkt.possessedName,
      x: pkt.x,
      y: pkt.y,
      z: pkt.z,
      rotY: pkt.rotY,
      animState: pkt.animState,
      color: pkt.color,
      lastSeen: now,
      isSelf: true,
    });

    if (this.transport === 'supabase' && this.realtimeChannel) {
      void this.realtimeChannel.send({
        type: 'broadcast',
        event: 'state',
        payload: pkt,
      });
    } else if (this.channel) {
      const msg: WireMessage = { kind: 'state', senderId: this.clientId, packet: pkt };
      this.channel.postMessage(msg);
    }
  }

  broadcastHotReload(envelope: BlueprintEnvelope, spawnPosition?: [number, number, number]): void {
    if (!this.roomId) return;
    const validated = BlueprintEnvelopeSchema.safeParse(envelope);
    if (!validated.success) return;

    const safeSpawn = sanitizeSpawnPosition(spawnPosition);
    const msg: WireMessage = {
      kind: 'hot_reload',
      senderId: this.clientId,
      envelope: validated.data,
      spawnPosition: safeSpawn,
    };

    if (this.transport === 'supabase' && this.realtimeChannel) {
      void this.realtimeChannel.send({
        type: 'broadcast',
        event: 'hot_reload',
        payload: msg,
      });
    } else if (this.channel) {
      this.channel.postMessage(msg);
    }
  }

  private pruneStalePeers(): void {
    const cutoff = Date.now() - PEER_STALE_MS;
    const rateCutoff = Date.now() - HOT_RELOAD_RATE_WINDOW_MS;
    let changed = false;

    for (const [id, peer] of this.peers.entries()) {
      if (!peer.isSelf && peer.lastSeen < cutoff) {
        this.peers.delete(id);
        this.hotReloadHistory.delete(id);
        changed = true;
      }
    }

    for (const [id, timestamps] of this.hotReloadHistory.entries()) {
      const fresh = timestamps.filter((ts) => ts >= rateCutoff);
      if (fresh.length === 0) {
        this.hotReloadHistory.delete(id);
      } else {
        this.hotReloadHistory.set(id, fresh);
      }
    }

    if (changed) this.emitPeers();
  }

  private emitPeers(): void {
    if (!this.roomId) return;
    this.signalBus.emit('multiplayerPeerUpdated', {
      roomId: this.roomId,
      transport: this.transport,
      peers: this.getPeers(),
    });
  }

  async leaveRoom(): Promise<void> {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }

    if (this.channel) {
      try {
        this.channel.postMessage({ kind: 'leave', senderId: this.clientId } satisfies WireMessage);
        this.channel.close();
      } catch {
        // Ignore already-closed channel
      }
      this.channel = null;
    }

    if (this.realtimeChannel) {
      const rt = this.realtimeChannel;
      this.realtimeChannel = null;
      try {
        await rt.untrack();
        const client = this.supabase?.getClient();
        if (client) {
          await client.removeChannel(rt);
        }
      } catch {
        // Ignore teardown errors when offline
      }
    }

    this.roomId = null;
    this.pendingLobbyInfo = null;
    if (this.lobbyChannel) {
      void this.lobbyChannel.untrack().catch(() => {});
    }
    this.peers.clear();
    this.hotReloadHistory.clear();
    this.combatHistory.clear();
  }

  dispose(): void {
    void this.leaveRoom();
    if (this.lobbyChannel) {
      const lch = this.lobbyChannel;
      this.lobbyChannel = null;
      const client = this.supabase?.getClient();
      void lch.untrack().catch(() => {});
      if (client) void client.removeChannel(lch).catch(() => {});
    }
    this.hotReloadListeners.clear();
    this.combatListeners.clear();
  }
}
