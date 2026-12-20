import { useRef, type CSSProperties } from 'react';
import {
  Box,
  Cloud,
  GitFork,
  Layers,
  Play,
  Settings,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { BlueprintEnvelope, WorldBlueprint } from '../core/schemas';
import type { PublicRoomSummary } from '../net/MultiplayerManager';

export interface HubOverlayProps {
  worlds: BlueprintEnvelope[];
  activeWorldId: string;
  supabaseConfigured: boolean;
  storageMode: 'indexeddb' | 'memory';
  publicRooms?: PublicRoomSummary[];
  onJoinPublicRoom?: (roomId: string, worldId?: string) => void;
  onCreatePublicRoom?: () => void;
  onPlayWorld: (worldId: string) => void;
  onForkWorld: (worldId: string) => void;
  onOpenStudio: () => void;
  onCreateWithAi: () => void;
  onImportGlb: (file: File) => void;
  onOpenCatalog: () => void;
  onOpenSettings: () => void;
}

function worldBiomeLabel(world: WorldBlueprint | undefined): string {
  switch (world?.scenarioId) {
    case 'sc_vale_coast':
      return 'Terra • Mar • Espaço';
    case 'sc_neon_alpine':
      return 'Corrida Turbo';
    case 'sc_orbital_sector':
      return 'Zero-G Orbital';
    case 'sc_storm_archipelago':
      return 'Naval • Tempestade';
    default:
      return 'Sandbox 3D';
  }
}

export function HubOverlay({
  worlds,
  activeWorldId,
  supabaseConfigured,
  storageMode,
  publicRooms = [],
  onJoinPublicRoom,
  onCreatePublicRoom,
  onPlayWorld,
  onForkWorld,
  onOpenStudio,
  onCreateWithAi,
  onImportGlb,
  onOpenCatalog,
  onOpenSettings,
}: HubOverlayProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);

  return (
    <div className="hub-overlay">
      {/* Minimal translucent header */}
      <header className="hub-header">
        <div className="hub-brand-mark glass-panel fanya-interactive">
          <span className="brand-orb" aria-hidden="true">
            <Box size={14} strokeWidth={2.4} />
          </span>
          <span>Fanya Engine</span>
        </div>

        <div className="hub-status-row fanya-interactive">
          <button
            type="button"
            className="btn btn-sm glass-panel"
            onClick={onOpenSettings}
            title="Configurações de conta, Supabase e gráficos"
          >
            <Cloud size={13} aria-hidden="true" />
            <span>
              {supabaseConfigured
                ? 'Supabase Conectado'
                : storageMode === 'indexeddb'
                  ? 'Local-First (IndexedDB)'
                  : 'Sessão Local'}
            </span>
          </button>
          <button
            type="button"
            className="btn btn-icon glass-panel"
            onClick={onOpenSettings}
            aria-label="Abrir configurações"
            title="Configurações"
          >
            <Settings size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Bottom floating hero + live lobby + 4 playable world cards leaving live 3D valley clear above */}
      <div className="hub-bottom">
        <div className="hub-hero fanya-interactive">
          <div className="hub-hero-copy">
            <span className="chip chip-cyan" style={{ alignSelf: 'flex-start' }}>
              <Sparkles size={11} aria-hidden="true" />
              Micro Game Engine 3D • AI-First
            </span>
            <h1 className="hub-title">Fanya Engine 3D</h1>
            <p className="hub-tagline">
              Jogue, forke mundos, importe <span className="mono">.GLB</span> e crie ao vivo com IA sem travar os 60 FPS.
            </p>
          </div>

          <div className="hub-quick-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={onCreateWithAi}>
              <Sparkles size={16} aria-hidden="true" />
              Criar com IA
            </button>
            <button type="button" className="btn btn-teal btn-lg" onClick={onOpenStudio}>
              <Box size={16} aria-hidden="true" />
              Estúdio 3D
            </button>
            <button
              type="button"
              className="btn btn-lg"
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={16} aria-hidden="true" />
              Importar .GLB
            </button>
            <button type="button" className="btn btn-lg" onClick={onOpenCatalog}>
              <Layers size={16} aria-hidden="true" />
              Catálogo
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".glb,.gltf"
              className="sr-only"
              aria-label="Selecionar arquivo GLB ou GLTF"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportGlb(f);
                e.currentTarget.value = '';
              }}
            />
          </div>
        </div>

        {/* Live Public Lobby Strip */}
        {(onCreatePublicRoom || onJoinPublicRoom) && (
          <section className="hub-lobby-bar glass-panel fanya-interactive" aria-label="Salas públicas ao vivo">
            <div className="hub-lobby-label">
              <span className="status-led status-led-on" aria-hidden="true" />
              <span>Salas Ao Vivo</span>
            </div>
            <div className="hub-lobby-rooms">
              {publicRooms.length > 0 ? (
                publicRooms.slice(0, 4).map((room) => (
                  <button
                    key={room.roomId}
                    type="button"
                    className="chip chip-btn chip-cyan"
                    onClick={() => onJoinPublicRoom?.(room.roomId, room.worldId)}
                    title={`${room.worldName} • Host: ${room.hostName}`}
                  >
                    <span className="mono">{room.roomId}</span>
                    <span>• {room.playerCount} online • Entrar</span>
                  </button>
                ))
              ) : (
                <span className="hub-lobby-empty">
                  Nenhuma sala pública ativa — crie uma agora e compartilhe o link!
                </span>
              )}
            </div>
            {onCreatePublicRoom && (
              <button
                type="button"
                className="btn btn-sm btn-teal"
                onClick={onCreatePublicRoom}
              >
                Criar Sala Pública
              </button>
            )}
          </section>
        )}

        {/* Playable Worlds Shelf: 4-col grid on desktop, snap-scroll swipe row on mobile */}
        <section
          className="hub-worlds-scroller fanya-interactive"
          aria-label="Mundos prontos para jogar"
        >
          {worlds.slice(0, 8).map((env) => {
            const payload = env.payload as unknown as WorldBlueprint;
            const accent = payload?.accentColor || '#38bdf8';
            const isActive = env.id === activeWorldId;
            return (
              <article
                key={env.id}
                className={`world-card${isActive ? ' world-card-active' : ''}`}
                style={{ '--card-accent': accent } as CSSProperties}
              >
                <div className="world-card-top">
                  <div className="world-card-meta">
                    <span className="chip" style={{ color: accent, borderColor: 'rgba(148,163,184,0.18)' }}>
                      {worldBiomeLabel(payload)}
                    </span>
                    {env.parentId && (
                      <span className="chip chip-amber">Fork</span>
                    )}
                  </div>
                  <h2 className="world-card-title">{env.name}</h2>
                  <p className="world-card-sub">
                    {payload?.subtitle || env.description}
                  </p>
                </div>

                <div className="world-card-tags">
                  {env.tags.slice(0, 3).map((tag) => (
                    <span key={tag} className="chip">
                      {tag}
                    </span>
                  ))}
                </div>

                <div className="world-card-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm btn-play"
                    onClick={() => onPlayWorld(env.id)}
                  >
                    <Play size={13} fill="currentColor" aria-hidden="true" />
                    Jogar Agora
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onForkWorld(env.id)}
                    aria-label={`Forkar ${env.name}`}
                    title="Criar fork editável deste mundo"
                  >
                    <GitFork size={13} aria-hidden="true" />
                    Forkar
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      </div>
    </div>
  );
}
