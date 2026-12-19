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

export type MultiplayerTransport = 'supabase' | 'local-channel';

export interface MultiplayerProfile {
  displayName?: string;
  color?: string;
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

interface WireMessage {
  kind: 'state' | 'hot_reload' | 'leave';
  senderId: string;
  packet?: unknown;
  envelope?: unknown;
  spawnPosition?: unknown;
}

const BROADCAST_INTERVAL_MS = 66; // ~15 Hz
const PEER_STALE_MS = 6000;
const PRUNE_INTERVAL_MS = 1500;
const HOT_RELOAD_RATE_WINDOW_MS = 10_000;
const HOT_RELOAD_RATE_MAX = 5;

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

export class MultiplayerManager {
  private readonly clientId = generateClientId();
  private displayName = `Criador-${this.clientId.slice(-4).toUpperCase()}`;
  private color = pickColor(this.clientId);
  private roomId: string | null = null;
  private transport: MultiplayerTransport = 'local-channel';

  private peers = new Map<string, MultiplayerPeer>();
  private hotReloadHistory = new Map<string, number[]>();
  private channel: BroadcastChannel | null = null;
  private realtimeChannel: RealtimeChannel | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private lastBroadcastTs = 0;
  private hotReloadListeners = new Set<HotReloadListener>();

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

        rt.on('presence', { event: 'leave' }, ({ key }) => {
          if (typeof key === 'string' && key !== this.clientId) {
            this.hotReloadHistory.delete(key);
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
      } else if (msg.kind === 'leave') {
        this.hotReloadHistory.delete(msg.senderId);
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
    this.peers.clear();
    this.hotReloadHistory.clear();
  }

  dispose(): void {
    void this.leaveRoom();
    this.hotReloadListeners.clear();
  }
}
