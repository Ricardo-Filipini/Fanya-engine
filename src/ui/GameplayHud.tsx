import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  Activity,
  Box,
  ChevronDown,
  Cpu,
  Eye,
  Gamepad2,
  Hammer,
  Keyboard,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  MoreHorizontal,
  Plus,
  Repeat,
  RotateCcw,
  Settings,
  Smartphone,
  Sparkles,
  Swords,
  Timer,
  Users,
  Volume2,
  VolumeX,
  Wind,
  Zap,
  ArrowUp,
  Car,
} from 'lucide-react';
import type { AiJobTrace, BlueprintEnvelope, WorldBlueprint } from '../core/schemas';
import type { EngineMode } from '../core/SignalBus';
import type { EngineHudState } from '../engine/GameEngine';
import { attachPopoverAnchorFallback, formatCountdown } from './dialogUtils';
import { AbilityIcon, ELEMENT_UI, ZONE_LABEL } from './icons';
import { WorldRadar } from './WorldRadar';

export interface ToastItem {
  id: string;
  level: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}

export interface GameplayHudProps {
  hud: EngineHudState;
  worlds: BlueprintEnvelope[];
  activeJob: AiJobTrace | null;
  toasts: ToastItem[];
  telemetryOpen: boolean;
  aiExpanded?: boolean;
  children?: ReactNode; // Bottom-center AiCreatorBar slot
  onGoHub: () => void;
  onSelectWorld: (worldId: string) => void;
  onSetMode: (mode: EngineMode) => void;
  onOpenCatalog: () => void;
  onOpenHarness: () => void;
  onToggleTelemetry: () => void;
  onOpenSettings: () => void;
  onOpenControlsSettings: () => void;
  onTeleportLandmark: (x: number, y: number, z: number, label: string) => void;
  onToggleMute: () => void;
  onRollback: () => void;
  onOpenTrace: () => void;
  onTriggerAbility: (index: number) => void;
  onAbilityAimStart: (abilityId: string) => void;
  onAbilityAimMove: (ndcX: number, ndcY: number) => void;
  onAbilityAimRelease: () => void;
  onAbilityAimCancel: () => void;
  onZoomCamera: (delta: number) => void;
  onTriggerCraft: () => void;
  onTriggerDash: () => void;
  onToggleMount: () => void;
  onPossessNext: () => void;
  onVirtualMove: (x: number, z: number) => void;
  onVirtualJump: (active: boolean) => void;
  onVirtualBoost: (active: boolean) => void;
  onVirtualAttack: (active: boolean) => void;
}

export function GameplayHud({
  hud,
  worlds,
  activeJob,
  toasts,
  telemetryOpen,
  aiExpanded = false,
  children,
  onGoHub,
  onSelectWorld,
  onSetMode,
  onOpenCatalog,
  onOpenHarness,
  onToggleTelemetry,
  onOpenSettings,
  onOpenControlsSettings,
  onTeleportLandmark,
  onToggleMute,
  onRollback,
  onOpenTrace,
  onTriggerAbility,
  onAbilityAimStart,
  onAbilityAimMove,
  onAbilityAimRelease,
  onAbilityAimCancel,
  onZoomCamera,
  onTriggerCraft,
  onTriggerDash,
  onToggleMount,
  onPossessNext,
  onVirtualMove,
  onVirtualJump,
  onVirtualBoost,
  onVirtualAttack,
}: GameplayHudProps) {
  const worldPopId = useId();
  const morePopId = useId();
  const worldBtnRef = useRef<HTMLButtonElement | null>(null);
  const worldPopRef = useRef<HTMLDivElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const morePopRef = useRef<HTMLDivElement | null>(null);

  // Virtual joystick state
  const joyBaseRef = useRef<HTMLDivElement | null>(null);
  const joyPointerIdRef = useRef<number | null>(null);
  const aimingPointerRef = useRef<number | null>(null);
  const [joyKnob, setJoyKnob] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(
    () => typeof document !== 'undefined' && Boolean(document.fullscreenElement),
  );

  useEffect(() => {
    const clean1 = attachPopoverAnchorFallback(worldPopRef.current, worldBtnRef.current, false);
    const clean2 = attachPopoverAnchorFallback(morePopRef.current, moreBtnRef.current, true);
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      clean1();
      clean2();
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, []);

  const handleToggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen?.();
      } else {
        await document.documentElement.requestFullscreen?.();
      }
    } catch {
      // Gracefully ignore when browser blocks fullscreen or Safari lacks support
    }
  };

  const hidePopover = (ref: React.RefObject<HTMLDivElement | null>) => {
    const el = ref.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    try {
      el?.hidePopover?.();
    } catch {
      // Ignore if already closed
    }
  };

  const handleJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    joyPointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateJoyFromPointer(e);
  };

  const updateJoyFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = joyBaseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.36;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const scale = dist > maxR ? maxR / dist : 1;
    const kx = dx * scale;
    const ky = dy * scale;
    setJoyKnob({ x: kx, y: ky });
    onVirtualMove(kx / maxR, ky / maxR);
  };

  const handleJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateJoyFromPointer(e);
  };

  const handleJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    joyPointerIdRef.current = null;
    setJoyKnob({ x: 0, y: 0 });
    onVirtualMove(0, 0);
  };

  const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const enPct = Math.max(0, Math.min(100, (hud.energy / Math.max(1, hud.maxEnergy)) * 100));
  const activeEvent = hud.activeEvents.find((ev) => ev.status === 'active') ?? null;
  const craftSlot = hud.abilities.find((a) => a.isCraftable);
  const combatSlots = hud.abilities.filter((a) => !a.isCraftable).slice(0, 4);

  const showAiPill = Boolean(hud.aiBusy || activeJob);
  const jobLabel = (() => {
    if (hud.aiBusy && activeJob) {
      if (activeJob.status === 'validating') return 'Validando IA…';
      if (activeJob.status === 'applying') return 'Aplicando Hot-Reload…';
      if (activeJob.status === 'planning') return 'Planejando IA…';
      return 'IA criando em background…';
    }
    if (!activeJob) return '';
    if (activeJob.status === 'completed') {
      return `IA pronta${activeJob.validatorScore ? ` • ${activeJob.validatorScore.toFixed(1)}/5` : ''}`;
    }
    if (activeJob.status === 'rolled_back') return 'IA bloqueada pelo Validador';
    if (activeJob.status === 'failed') return 'Falha na geração IA';
    return 'IA';
  })();

  const inputMode = hud.activeInputDevice;
  const gamepadSlotBadges = ['RT', 'LB', 'RB', 'B'];
  const inputLabel = inputMode === 'gamepad' ? 'Controle' : inputMode === 'touch' ? 'Touch' : 'Teclado';

  return (
    <div
      className={`fanya-hud-layer${aiExpanded ? ' ai-expanded-open' : ''}`}
      data-input-mode={inputMode}
    >
      {/* Compact single-row Top Bar (<= 50px) */}
      <header className="topbar" aria-label="Barra principal">
        <div className="topbar-group">
          <button
            type="button"
            className="topbar-brand"
            onClick={onGoHub}
            title="Voltar ao Hub de Mundos"
          >
            <span className="brand-orb" aria-hidden="true">
              <Box size={13} strokeWidth={2.4} />
            </span>
            <span className="topbar-desktop-only">Fanya</span>
          </button>

          {/* World Selector Popover */}
          <button
            ref={worldBtnRef}
            type="button"
            className="btn btn-sm"
            aria-label={`Trocar mundo (atual: ${hud.activeWorldName})`}
            {...({ popovertarget: worldPopId } as Record<string, unknown>)}
          >
            <span className="topbar-world-label">{hud.activeWorldName}</span>
            <ChevronDown size={13} aria-hidden="true" />
          </button>

          <div
            ref={worldPopRef}
            id={worldPopId}
            className="fanya-popover"
            {...({ popover: 'auto' } as Record<string, unknown>)}
          >
            {worlds.map((w) => {
              const wb = w.payload as unknown as WorldBlueprint;
              const current = w.id === hud.activeWorldId;
              return (
                <button
                  key={w.id}
                  type="button"
                  className="popover-item"
                  aria-current={current ? 'true' : undefined}
                  onClick={() => {
                    hidePopover(worldPopRef);
                    onSelectWorld(w.id);
                  }}
                >
                  <span className="popover-item-left">
                    <span
                      className="popover-dot"
                      style={{ background: wb?.accentColor || '#38bdf8' }}
                      aria-hidden="true"
                    />
                    <span>{w.name}</span>
                  </span>
                  {w.parentId && <span className="chip chip-amber">Fork</span>}
                </button>
              );
            })}
            <div className="popover-sep" />
            <button
              type="button"
              className="popover-item"
              onClick={() => {
                hidePopover(worldPopRef);
                onGoHub();
              }}
            >
              <span>Ver Hub Inicial</span>
            </button>
          </div>

          {/* Mode Segmented Switch */}
          <div className="segmented" role="group" aria-label="Modo de visualização">
            <button
              type="button"
              className="segmented-btn"
              aria-pressed={hud.mode === 'play'}
              onClick={() => onSetMode('play')}
              title="Modo Jogar"
            >
              <Gamepad2 size={13} aria-hidden="true" />
              <span>Jogar</span>
            </button>
            <button
              type="button"
              className="segmented-btn"
              aria-pressed={hud.mode === 'studio'}
              onClick={() => onSetMode('studio')}
              title="Estúdio 3D"
            >
              <Box size={13} aria-hidden="true" />
              <span>Estúdio</span>
            </button>
            <button
              type="button"
              className="segmented-btn"
              aria-pressed={hud.mode === 'observer'}
              onClick={() => onSetMode('observer')}
              title="Câmera Livre [V]"
            >
              <Eye size={13} aria-hidden="true" />
              <span>Observador</span>
            </button>
          </div>
        </div>

        {/* Center: Non-blocking AI Progress Pill + Active Event Timer */}
        <div className="topbar-center">
          {showAiPill && (
            <div className="topbar-group">
              <button
                type="button"
                className={`ai-pill${hud.aiBusy ? ' ai-pill-busy' : ''}`}
                onClick={onOpenTrace}
                title="Abrir log multiagente da IA"
              >
                {hud.aiBusy ? (
                  <Loader2 size={12} className="spin-icon" aria-hidden="true" />
                ) : (
                  <Sparkles size={12} aria-hidden="true" />
                )}
                <span className="ai-pill-text">{jobLabel}</span>
              </button>
              {hud.canRollback && !hud.aiBusy && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={onRollback}
                  title="Desfazer último Hot-Reload (Rollback)"
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span className="topbar-desktop-only">Desfazer</span>
                </button>
              )}
            </div>
          )}

          {activeEvent && (
            <div className="event-pill" title={activeEvent.objectiveText}>
              <Timer size={12} aria-hidden="true" />
              <span className="event-pill-name">{activeEvent.name}</span>
              <span className="event-mini-track" aria-hidden="true">
                <span
                  className="event-mini-fill"
                  style={{ width: `${Math.round(Math.min(1, Math.max(0, activeEvent.progress)) * 100)}%` }}
                />
              </span>
              {activeEvent.remainingSec !== undefined && (
                <span className="mono">{formatCountdown(activeEvent.remainingSec)}</span>
              )}
            </div>
          )}
        </div>

        {/* Right: Peers + Utility triggers + Mobile overflow popover */}
        <div className="topbar-group">
          <button
            type="button"
            className="input-mode-pill"
            onClick={onOpenControlsSettings}
            title={`Modo de controle ativo: ${inputLabel}${hud.gamepadConnected ? ` (${hud.gamepadName ?? 'Gamepad'})` : ''} — clique para configurar`}
            aria-label={`Configurar controles (ativo: ${inputLabel})`}
          >
            {inputMode === 'gamepad' ? (
              <Gamepad2 size={13} aria-hidden="true" />
            ) : inputMode === 'touch' ? (
              <Smartphone size={13} aria-hidden="true" />
            ) : (
              <Keyboard size={13} aria-hidden="true" />
            )}
            <span className="topbar-desktop-only">{inputLabel}</span>
            {hud.gamepadConnected && <span className="status-led status-led-on" aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="btn btn-sm topbar-desktop-only"
            onClick={onOpenSettings}
            title="Multiplayer"
          >
            <Users size={13} aria-hidden="true" />
            <span className="mono">{Math.max(1, hud.peerCount)}</span>
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost topbar-desktop-only"
            onClick={onOpenCatalog}
            aria-label="Abrir catálogo de 6 camadas"
            title="Catálogo"
          >
            <Layers size={15} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost topbar-desktop-only"
            onClick={onOpenHarness}
            aria-label="Abrir Skills e autoevolução RSI"
            title="Skills / RSI"
          >
            <Cpu size={15} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost topbar-desktop-only"
            aria-pressed={telemetryOpen}
            onClick={onToggleTelemetry}
            aria-label="Alternar painel de telemetria"
            title="Telemetria"
          >
            <Activity size={15} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost topbar-desktop-only"
            onClick={onToggleMute}
            aria-label={hud.muted ? 'Ativar áudio' : 'Silenciar áudio'}
            title={hud.muted ? 'Ativar som' : 'Mudo'}
          >
            {hud.muted ? <VolumeX size={15} aria-hidden="true" /> : <Volume2 size={15} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost topbar-desktop-only"
            onClick={() => void handleToggleFullscreen()}
            aria-label={isFullscreen ? 'Sair de tela cheia' : 'Ativar tela cheia'}
            title={isFullscreen ? 'Sair de tela cheia' : 'Tela cheia'}
          >
            {isFullscreen ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={onOpenSettings}
            aria-label="Abrir configurações e multiplayer"
            title="Configurações"
          >
            <Settings size={15} aria-hidden="true" />
          </button>

          {/* Small-screen overflow menu via native Popover API */}
          <button
            ref={moreBtnRef}
            type="button"
            className="btn btn-icon btn-ghost topbar-overflow-trigger"
            aria-label="Mais ações"
            {...({ popovertarget: morePopId } as Record<string, unknown>)}
          >
            <MoreHorizontal size={17} aria-hidden="true" />
          </button>

          <div
            ref={morePopRef}
            id={morePopId}
            className="fanya-popover fanya-popover-end"
            {...({ popover: 'auto' } as Record<string, unknown>)}
          >
            <button
              type="button"
              className="popover-item"
              onClick={() => {
                hidePopover(morePopRef);
                onOpenCatalog();
              }}
            >
              <span className="popover-item-left">
                <Layers size={14} aria-hidden="true" />
                Catálogo (6 Camadas)
              </span>
            </button>
            <button
              type="button"
              className="popover-item"
              onClick={() => {
                hidePopover(morePopRef);
                onOpenHarness();
              }}
            >
              <span className="popover-item-left">
                <Cpu size={14} aria-hidden="true" />
                Skills & RSI
              </span>
            </button>
            <button
              type="button"
              className="popover-item"
              onClick={() => {
                hidePopover(morePopRef);
                onToggleTelemetry();
              }}
            >
              <span className="popover-item-left">
                <Activity size={14} aria-hidden="true" />
                {telemetryOpen ? 'Ocultar Telemetria' : 'Mostrar Telemetria'}
              </span>
            </button>
            <button
              type="button"
              className="popover-item"
              onClick={() => {
                hidePopover(morePopRef);
                onOpenControlsSettings();
              }}
            >
              <span className="popover-item-left">
                <Gamepad2 size={14} aria-hidden="true" />
                Controles ({inputLabel})
              </span>
            </button>
            <button
              type="button"
              className="popover-item"
              onClick={() => {
                hidePopover(morePopRef);
                void handleToggleFullscreen();
              }}
            >
              <span className="popover-item-left">
                {isFullscreen ? <Minimize2 size={14} aria-hidden="true" /> : <Maximize2 size={14} aria-hidden="true" />}
                {isFullscreen ? 'Sair de Tela Cheia' : 'Tela Cheia'}
              </span>
            </button>
            <button
              type="button"
              className="popover-item"
              onClick={() => {
                hidePopover(morePopRef);
                onToggleMute();
              }}
            >
              <span className="popover-item-left">
                {hud.muted ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
                {hud.muted ? 'Ativar Áudio' : 'Silenciar'}
              </span>
            </button>
            {hud.canRollback && (
              <>
                <div className="popover-sep" />
                <button
                  type="button"
                  className="popover-item"
                  onClick={() => {
                    hidePopover(morePopRef);
                    onRollback();
                  }}
                >
                  <span className="popover-item-left">
                    <RotateCcw size={14} aria-hidden="true" />
                    Desfazer Hot-Reload
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Live Toast Stack (Elemental Reactions, Craft, Loot, Hot-Reload) */}
      {toasts.length > 0 && hud.mode !== 'studio' && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.slice(-4).map((t) => (
            <div key={t.id} className={`toast-item toast-${t.level}`}>
              <div>
                <div className="toast-title">{t.title}</div>
                {t.detail && <div className="toast-detail">{t.detail}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Observer Mode Hint */}
      {hud.mode === 'observer' && (
        <div className="observer-pill glass-panel">
          <Eye size={15} aria-hidden="true" />
          <span>WASD + arrastar mouse para voar livremente • Espaço/Z altitude • Shift turbo</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onSetMode('play')}>
            Voltar ao Jogo
          </button>
        </div>
      )}

      {/* Tactical Circular World Radar + Fast Travel (hidden while Telemetry panel is open) */}
      {hud.mode === 'play' && !telemetryOpen && (
        <WorldRadar radar={hud.radar} onTeleportLandmark={onTeleportLandmark} />
      )}

      {/* Bottom Gameplay Dock */}
      {hud.mode === 'play' && (
        <>
          <div className="bottom-dock">
            {/* Possessed Player Card */}
            <section className="player-card glass-panel" aria-label="Personagem possuído">
              <div className="player-card-head">
                <div style={{ minWidth: 0 }}>
                  <h2 className="player-name">{hud.possessedName}</h2>
                  <div className="player-sub">
                    <span>{hud.mountedName ? `Em ${hud.mountedName}` : hud.possessedArchetype}</span>
                    {hud.activeElement && (
                      <span
                        className="chip"
                        style={{
                          padding: '1px 5px',
                          fontSize: '0.62rem',
                          color: ELEMENT_UI[hud.activeElement].color,
                        }}
                      >
                        {ELEMENT_UI[hud.activeElement].label}
                      </span>
                    )}
                  </div>
                </div>
                <span className="chip chip-cyan mono">
                  {ZONE_LABEL[hud.zone]} • {hud.altitude}m
                </span>
              </div>

              <div className="stat-bar">
                <div className="stat-bar-label mono">
                  <span>HP</span>
                  <span>
                    {hud.hp}/{hud.maxHp}
                  </span>
                </div>
                <div className="stat-track">
                  <div
                    className={`stat-fill-hp${hpPct < 30 ? ' stat-fill-hp-low' : ''}`}
                    style={{ width: `${hpPct}%` }}
                  />
                </div>
              </div>

              <div className="stat-bar">
                <div className="stat-bar-label mono">
                  <span>Energia</span>
                  <span>
                    {hud.energy}/{hud.maxEnergy}
                  </span>
                </div>
                <div className="stat-track">
                  <div className="stat-fill-en" style={{ width: `${enPct}%` }} />
                </div>
              </div>

              <div className="player-card-foot">
                <span className="mono" style={{ fontSize: '0.66rem', color: 'var(--ink-muted)' }}>
                  {hud.speed.toFixed(1)} m/s • {hud.totalKills} abates
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={onPossessNext}
                  title="Assumir controle de outro Player [Tab / SELECT]"
                >
                  <Repeat size={12} aria-hidden="true" />
                  <span>Possuir</span>
                  {inputMode === 'gamepad' && <span className="gamepad-badge">SELECT</span>}
                  {inputMode === 'keyboard' && <kbd className="kbd-badge">Tab</kbd>}
                </button>
              </div>
            </section>

            {/* Bottom Center: Contextual Mount Prompt + AI Creator Bar */}
            <div className="bottom-center-stack">
              {hud.mountedName ? (
                <button type="button" className="mount-prompt" onClick={onToggleMount}>
                  {inputMode === 'gamepad' && <span className="gamepad-badge">Y</span>}
                  {inputMode === 'keyboard' && <kbd className="kbd-badge">E</kbd>}
                  <span>Desmontar de {hud.mountedName}</span>
                </button>
              ) : hud.nearbyMountable ? (
                <button type="button" className="mount-prompt" onClick={onToggleMount}>
                  <Car size={14} aria-hidden="true" />
                  {inputMode === 'gamepad' && <span className="gamepad-badge">Y</span>}
                  {inputMode === 'keyboard' && <kbd className="kbd-badge">E</kbd>}
                  <span>
                    {hud.nearbyMountable.kind === 'vehicle' ? 'Embarcar' : 'Montar'} em {hud.nearbyMountable.name}
                  </span>
                </button>
              ) : null}

              {children}
            </div>

            {/* Abilities 1-4 + Craft [C] */}
            <section className="ability-dock glass-panel" aria-label="Habilidades">
              {combatSlots.map((slot, idx) => {
                const cdRatio = slot.maxCooldown > 0 ? Math.min(1, slot.cooldown / slot.maxCooldown) : 0;
                const onCd = slot.cooldown > 0.05;
                const elMeta = ELEMENT_UI[slot.element];
                const slotIndex = hud.abilities.findIndex((a) => a.id === slot.id);
                return (
                  <button
                    key={slot.id}
                    type="button"
                    className="ability-slot"
                    style={{ '--el-color': elMeta.color } as CSSProperties}
                    disabled={onCd}
                    onPointerDown={(e) => {
                      if (onCd) return;
                      e.stopPropagation();
                      aimingPointerRef.current = e.pointerId;
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // Ignore capture errors on synthetic events
                      }
                      onAbilityAimStart(slot.id);
                    }}
                    onPointerMove={(e) => {
                      if (aimingPointerRef.current !== e.pointerId) return;
                      e.stopPropagation();
                      const ndcX = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
                      const ndcY = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
                      onAbilityAimMove(ndcX, ndcY);
                    }}
                    onPointerUp={(e) => {
                      if (aimingPointerRef.current !== e.pointerId) return;
                      e.stopPropagation();
                      aimingPointerRef.current = null;
                      onAbilityAimRelease();
                    }}
                    onPointerCancel={(e) => {
                      if (aimingPointerRef.current !== e.pointerId) return;
                      aimingPointerRef.current = null;
                      onAbilityAimCancel();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onTriggerAbility(slotIndex);
                      }
                    }}
                    title={`${slot.name} (${elMeta.label} • ${slot.energyCost} energia) — segure para mirar`}
                    aria-label={`${slot.name}${inputMode === 'keyboard' ? `, tecla ${idx + 1}` : inputMode === 'gamepad' ? `, botão ${gamepadSlotBadges[idx]}` : ''}${onCd ? `, recarga ${slot.cooldown.toFixed(1)}s` : ''}`}
                  >
                    {inputMode === 'gamepad' && (
                      <span className="ability-slot-key gamepad-slot-key">{gamepadSlotBadges[idx]}</span>
                    )}
                    {inputMode === 'keyboard' && (
                      <span className="ability-slot-key">{idx + 1}</span>
                    )}
                    <span className="ability-slot-dot" aria-hidden="true" />
                    <AbilityIcon icon={slot.icon} size={18} />
                    <span className="ability-slot-label">{slot.name.split(' ')[0]}</span>
                    {onCd && (
                      <>
                        <span
                          className="ability-slot-cd-fill"
                          style={{ height: `${Math.round(cdRatio * 100)}%` }}
                          aria-hidden="true"
                        />
                        <span className="ability-slot-cd">{slot.cooldown.toFixed(1)}</span>
                      </>
                    )}
                  </button>
                );
              })}

              <button
                type="button"
                className={`ability-slot${craftSlot?.canCraft ? ' craft-slot-ready' : ''}`}
                style={{ '--el-color': '#f59e0b' } as CSSProperties}
                onClick={onTriggerCraft}
                title={
                  craftSlot
                    ? `${craftSlot.name}${craftSlot.canCraft ? ' (Pronto para forjar!)' : ' (Colete materiais)'}`
                    : 'Forjar [C / ↓]'
                }
                aria-label="Forjar item"
              >
                {inputMode === 'gamepad' && <span className="ability-slot-key gamepad-slot-key">↓</span>}
                {inputMode === 'keyboard' && <span className="ability-slot-key">C</span>}
                <Hammer size={18} aria-hidden="true" />
                <span className="ability-slot-label">{craftSlot?.canCraft ? 'Forjar!' : 'Forja'}</span>
              </button>
            </section>
          </div>

          {/* Compact Touch / Handheld Camera Zoom Pills */}
          <div className="camera-zoom-pills" role="group" aria-label="Zoom da câmera">
            <button
              type="button"
              className="zoom-pill-btn glass-panel"
              onClick={() => onZoomCamera(-1.8)}
              aria-label="Aproximar câmera"
              title="Aproximar câmera (+)"
            >
              <Plus size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="zoom-pill-btn glass-panel"
              onClick={() => onZoomCamera(1.8)}
              aria-label="Afastar câmera"
              title="Afastar câmera (−)"
            >
              <Minus size={15} aria-hidden="true" />
            </button>
          </div>

          {/* Mobile Touch Controls (auto-visible on coarse pointers / <= 820px) */}
          <div className="touch-controls" aria-label="Controles touch">
            <div
              ref={joyBaseRef}
              className="touch-joystick-base"
              onPointerDown={handleJoyDown}
              onPointerMove={handleJoyMove}
              onPointerUp={handleJoyUp}
              onPointerCancel={handleJoyUp}
              role="application"
              aria-label="Joystick de movimento"
            >
              <div
                className="touch-joystick-knob"
                style={{ transform: `translate3d(${joyKnob.x}px, ${joyKnob.y}px, 0)` }}
              />
            </div>

            <div className="touch-action-pad">
              <button
                type="button"
                className="touch-btn touch-btn-primary"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onVirtualAttack(true);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  onVirtualAttack(false);
                }}
                onPointerCancel={() => onVirtualAttack(false)}
                aria-label="Atacar"
              >
                <Swords size={18} aria-hidden="true" />
                <span>Atacar</span>
              </button>

              <button
                type="button"
                className="touch-btn"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onVirtualJump(true);
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  onVirtualJump(false);
                }}
                onPointerCancel={() => onVirtualJump(false)}
                aria-label="Pular ou subir"
              >
                <ArrowUp size={18} aria-hidden="true" />
                <span>Subir</span>
              </button>

              <button
                type="button"
                className="touch-btn"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onVirtualBoost(true);
                  onTriggerDash();
                }}
                onPointerUp={(e) => {
                  e.stopPropagation();
                  onVirtualBoost(false);
                }}
                onPointerCancel={() => onVirtualBoost(false)}
                aria-label="Turbo ou investida"
              >
                <Wind size={18} aria-hidden="true" />
                <span>Turbo</span>
              </button>

              {hud.mountedName || hud.nearbyMountable ? (
                <button
                  type="button"
                  className="touch-btn touch-btn-amber"
                  onClick={onToggleMount}
                  aria-label="Montar ou embarcar"
                >
                  <Zap size={18} aria-hidden="true" />
                  <span>{hud.mountedName ? 'Sair' : 'Montar'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="touch-btn"
                  onClick={onPossessNext}
                  aria-label="Trocar personagem possuído"
                >
                  <Repeat size={17} aria-hidden="true" />
                  <span>Possuir</span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
