import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OpenRouterConfig } from './ai/providers/OpenRouterClient';
import type { AuthUserSummary } from './backend/SupabaseService';
import type {
  AiJobTrace,
  AiProactiveSuggestion,
  AnimationState,
  BlueprintEnvelope,
  ElementType,
  GlbImportReport,
  MultiplayerPeer,
  OkfNodeRecord,
  PbrMaterialSpec,
  SkillRecord,
} from './core/schemas';
import type { EngineMode, InputPreference, SignalLogEntry } from './core/SignalBus';
import { GameEngine, type EngineHudState } from './engine/GameEngine';
import type { MultiplayerTransport } from './net/MultiplayerManager';
import type { QualityTierSetting } from './render/RendererBootstrap';
import { AiCreatorBar, type AiAttachmentDraft } from './ui/AiCreatorBar';
import { CombatOverlay } from './ui/CombatOverlay';
import { GameplayHud, type ToastItem } from './ui/GameplayHud';
import { HarnessRsiDrawer } from './ui/HarnessRsiDrawer';
import { HubOverlay } from './ui/HubOverlay';
import { MultiplayerSettingsDialog, type SettingsTab } from './ui/MultiplayerSettingsDialog';
import { OntologyCatalogDrawer } from './ui/OntologyCatalogDrawer';
import { StudioPanel } from './ui/StudioPanel';
import { TelemetryPanel } from './ui/TelemetryPanel';

const DEFAULT_OR_CONFIG: OpenRouterConfig = {
  apiKey: '',
  edgeFunctionUrl: '',
  orchestratorModel: 'anthropic/claude-sonnet-4.5',
  fastModel: 'google/gemini-2.5-flash',
  visionModel: 'google/gemini-2.5-flash',
  validatorModel: 'openai/gpt-4o-mini',
};

const INITIAL_HUD: EngineHudState = {
  mode: 'hub',
  activeWorldId: 'world_vale_reinos',
  activeWorldName: 'Vale dos Reinos',
  scenarioId: 'sc_vale_coast',
  possessedEntityId: null,
  possessedName: 'Cavaleiro Solar',
  possessedArchetype: 'knight',
  mountedEntityId: null,
  mountedName: null,
  mountedKind: null,
  hp: 200,
  maxHp: 200,
  energy: 100,
  maxEnergy: 100,
  altitude: 3,
  speed: 0,
  zone: 'land',
  activeElement: null,
  abilities: [],
  inventory: [],
  equipped: [],
  nearbyMountable: null,
  activeEvents: [],
  atmospherePreset: 'golden_sunset',
  totalKills: 0,
  craftedCount: 0,
  canRollback: false,
  muted: false,
  backend: 'webgl2',
  qualityTier: 'desktop',
  fps: 60,
  drawCalls: 0,
  triangles: 0,
  entityCount: 0,
  peerCount: 0,
  studioBlueprintId: null,
  aiBusy: false,
  usingDecisionWorker: false,
  lastDecision: null,
  storageMode: 'indexeddb',
  supabaseConfigured: false,
  openRouterConfigured: false,
  activeInputDevice: 'keyboard',
  inputPreference: 'auto',
  gamepadName: null,
  gamepadConnected: false,
  rumbleEnabled: true,
  radar: { playerYaw: 0, range: 65, blips: [], landmarks: [] },
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const authUnsubRef = useRef<(() => void) | null>(null);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const [hud, setHud] = useState<EngineHudState>(INITIAL_HUD);
  const [frameTimeMs, setFrameTimeMs] = useState(16.7);
  const [blueprints, setBlueprints] = useState<BlueprintEnvelope[]>([]);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [okfNodes, setOkfNodes] = useState<OkfNodeRecord[]>([]);
  const [signalHistory, setSignalHistory] = useState<SignalLogEntry[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // AI state
  const [aiExpanded, setAiExpanded] = useState(false);
  const [aiTraceOpen, setAiTraceOpen] = useState(false);
  const [jobs, setJobs] = useState<AiJobTrace[]>([]);
  const [proactiveSuggestion, setProactiveSuggestion] = useState<AiProactiveSuggestion | null>(null);

  // Panels / Dialogs
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('multiplayer');
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [lastGlbReport, setLastGlbReport] = useState<GlbImportReport | null>(null);

  // Multiplayer & External Configs
  const [mpRoomId, setMpRoomId] = useState<string | null>(null);
  const [mpTransport, setMpTransport] = useState<MultiplayerTransport>('local-channel');
  const [mpPeers, setMpPeers] = useState<MultiplayerPeer[]>([]);
  const [orConfig, setOrConfig] = useState<OpenRouterConfig>(DEFAULT_OR_CONFIG);
  const [supaUrl, setSupaUrl] = useState('');
  const [supaKey, setSupaKey] = useState('');
  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [qualitySetting, setQualitySetting] = useState<QualityTierSetting>('auto');

  const pushToast = useCallback((item: ToastItem) => {
    setToasts((prev) => [...prev.slice(-5), item]);
    const prevTimer = toastTimersRef.current.get(item.id);
    if (prevTimer) clearTimeout(prevTimer);
    const t = setTimeout(() => {
      setToasts((curr) => curr.filter((x) => x.id !== item.id));
      toastTimersRef.current.delete(item.id);
    }, 3600);
    toastTimersRef.current.set(item.id, t);
  }, []);

  const syncEngineData = useCallback((engine: GameEngine) => {
    setBlueprints(engine.registry.getAll());
    setSkills(engine.harness.getSkills());
    setOkfNodes(engine.harness.getOkfNodes());
    setJobs([...engine.orchestrator.getJobs()]);
    setHud(engine.getHudState());
  }, []);

  const bindSupabaseAuthListener = useCallback(async (engine: GameEngine, isCancelled?: () => boolean) => {
    authUnsubRef.current?.();
    authUnsubRef.current = null;
    if (!engine.supabase.isConfigured()) {
      if (!isCancelled?.()) setAuthUser(null);
      return;
    }
    const user = await engine.supabase.getCurrentUser();
    if (isCancelled?.() || engineRef.current !== engine) return;
    setAuthUser(user);
    authUnsubRef.current = engine.supabase.onAuthStateChange((u) => {
      if (engineRef.current === engine) setAuthUser(u);
    });
  }, []);

  // Mount single GameEngine instance on fullscreen canvas host
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const engine = new GameEngine();
    engineRef.current = engine;

    const bus = engine.signalBus;
    const unsubs: Array<() => void> = [];

    // Seed initial lists immediately (frame 1 ready)
    syncEngineData(engine);

    unsubs.push(
      engine.registry.onChange(() => {
        setBlueprints(engine.registry.getAll());
      }),
    );

    unsubs.push(bus.on('toast', (p) => pushToast(p)));

    unsubs.push(
      bus.on('elementalReaction', (p) => {
        pushToast({
          id: `rx_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          level: 'warning',
          title: `${p.label}!`,
          detail: `+${Math.round(p.bonusDamage)} dano elemental bônus`,
        });
      }),
    );

    unsubs.push(
      bus.on('itemCrafted', (p) => {
        pushToast({
          id: `craft_${Date.now()}`,
          level: 'success',
          title: `Forjado: ${p.itemName}`,
          detail: 'Equipado e pronto para combate!',
        });
      }),
    );

    unsubs.push(
      bus.on('itemPickedUp', (p) => {
        pushToast({
          id: `pick_${Date.now()}_${p.itemId}`,
          level: 'info',
          title: `Coletado: ${p.itemName}`,
        });
      }),
    );

    unsubs.push(
      bus.on('hotReloadApplied', (p) => {
        pushToast({
          id: `hr_${p.jobId}`,
          level: 'success',
          title: `Hot-Reload aplicado`,
          detail: p.label,
        });
        setHud(engine.getHudState());
      }),
    );

    unsubs.push(
      bus.on('hotReloadRolledBack', (p) => {
        pushToast({
          id: `rb_${Date.now()}`,
          level: 'warning',
          title: 'Rollback concluído',
          detail: p.reason,
        });
        setHud(engine.getHudState());
      }),
    );

    unsubs.push(
      bus.on('aiJobUpdated', () => {
        setJobs([...engine.orchestrator.getJobs()]);
        setSkills(engine.harness.getSkills());
        setHud(engine.getHudState());
      }),
    );

    unsubs.push(
      bus.on('aiProactiveSuggestion', (sug) => {
        setProactiveSuggestion(sug);
      }),
    );

    unsubs.push(
      bus.on('multiplayerPeerUpdated', (p) => {
        setMpRoomId(p.roomId);
        setMpTransport(p.transport);
        setMpPeers([...p.peers]);
      }),
    );

    unsubs.push(
      bus.on('telemetryTick', (t) => {
        setFrameTimeMs(t.frameTimeMs);
      }),
    );

    unsubs.push(
      bus.on('modeChanged', () => {
        setHud(engine.getHudState());
      }),
    );

    unsubs.push(
      bus.on('worldLoaded', (p) => {
        setHud(engine.getHudState());
        const sug = engine.orchestrator.generateProactiveSuggestion(p.worldId);
        setProactiveSuggestion(sug);
      }),
    );

    unsubs.push(
      bus.on('studioStateChanged', () => {
        setHud(engine.getHudState());
      }),
    );

    unsubs.push(
      bus.on('eventStarted', (p) => {
        pushToast({
          id: `ev_start_${p.eventId}_${Date.now()}`,
          level: 'info',
          title: `Evento: ${p.name}`,
          detail: p.description.slice(0, 72),
        });
      }),
    );

    unsubs.push(
      bus.on('eventCompleted', (p) => {
        pushToast({
          id: `ev_done_${p.eventId}_${Date.now()}`,
          level: p.success ? 'success' : 'warning',
          title: p.success ? `Evento concluído: ${p.name}` : `Evento encerrado: ${p.name}`,
          detail: p.rewardText,
        });
      }),
    );

    // Wire gamepad / handheld UI action handlers (START, D-Pad ↑, D-Pad ←)
    engine.setUiActionHandlers({
      onMenuToggle: () => {
        const curr = engine.getMode();
        if (curr === 'hub') engine.setMode('play');
        else engine.setMode('hub');
        setHud(engine.getHudState());
      },
      onToggleAiBar: () => {
        if (engine.getMode() === 'play') {
          setAiExpanded((v) => !v);
        }
      },
      onToggleTelemetry: () => {
        if (engine.getMode() !== 'hub') {
          setTelemetryOpen((v) => !v);
        }
      },
    });

    unsubs.push(
      bus.on('inputDeviceChanged', () => {
        setHud(engine.getHudState());
      }),
    );

    // Mount WebGL2/WebGPU engine and load persisted settings asynchronously
    let cancelled = false;
    void engine.mount(host).then(async () => {
      if (cancelled || engineRef.current !== engine) return;

      try {
        const [savedOr, savedSupa, savedQuality, savedMuted, savedInputPref, savedRumble] = await Promise.all([
          engine.storage.loadSetting<Partial<OpenRouterConfig>>('openrouter_config'),
          engine.storage.loadSetting<{ url?: string; publishableKey?: string }>('supabase_config'),
          engine.storage.loadSetting<QualityTierSetting>('quality_tier'),
          engine.storage.loadSetting<boolean>('audio_muted'),
          engine.storage.loadSetting<InputPreference>('input_preference'),
          engine.storage.loadSetting<boolean>('rumble_enabled'),
        ]);
        if (cancelled || engineRef.current !== engine) return;

        if (savedInputPref) {
          engine.setInputPreference(savedInputPref);
        }
        if (typeof savedRumble === 'boolean') {
          engine.setRumbleEnabled(savedRumble);
        }

        if (savedOr) {
          const applied = engine.openRouter.configure(savedOr);
          setOrConfig(applied);
        } else {
          setOrConfig(engine.openRouter.getConfig());
        }

        if (savedSupa?.url || savedSupa?.publishableKey) {
          engine.supabase.configure({
            url: savedSupa.url ?? '',
            publishableKey: savedSupa.publishableKey ?? '',
          });
        }
        const cfgSupa = engine.supabase.getConfig();
        engine.openRouter.configure({ supabasePublishableKey: cfgSupa.publishableKey });
        setSupaUrl(cfgSupa.url);
        setSupaKey(cfgSupa.publishableKey);

        if (savedQuality) {
          engine.setQualityTier(savedQuality);
          setQualitySetting(savedQuality);
        }
        if (typeof savedMuted === 'boolean') {
          engine.setMuted(savedMuted);
        }

        await bindSupabaseAuthListener(engine, () => cancelled);
        if (cancelled || engineRef.current !== engine) return;
      } catch {
        // Local-first mode works smoothly without saved settings
      }

      if (cancelled || engineRef.current !== engine) return;
      syncEngineData(engine);
      setProactiveSuggestion(engine.orchestrator.generateProactiveSuggestion(engine.getHudState().activeWorldId));
    });

    // Throttled 150ms HUD snapshot & SignalBus feed sync (keeps 60 FPS loop untouched)
    const hudTimer = setInterval(() => {
      if (cancelled) return;
      setHud(engine.getHudState());
      setSignalHistory([...engine.signalBus.getHistory()]);
    }, 150);

    return () => {
      cancelled = true;
      clearInterval(hudTimer);
      for (const t of toastTimersRef.current.values()) clearTimeout(t);
      toastTimersRef.current.clear();
      authUnsubRef.current?.();
      authUnsubRef.current = null;
      for (const fn of unsubs) fn();
      engine.dispose();
      engineRef.current = null;
    };
  }, [bindSupabaseAuthListener, pushToast, syncEngineData]);

  // Global keyboard shortcuts (non-modal Escape & '/' AI bar focus)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (catalogOpen || harnessOpen || settingsOpen) return;

      if (e.key === '/' && hud.mode === 'play') {
        e.preventDefault();
        setAiExpanded(true);
      } else if (e.key === 'Escape') {
        if (aiExpanded) {
          setAiExpanded(false);
        } else if (telemetryOpen) {
          setTelemetryOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [catalogOpen, harnessOpen, settingsOpen, aiExpanded, telemetryOpen, hud.mode]);

  const worlds = useMemo(
    () => blueprints.filter((b) => b.kind === 'world'),
    [blueprints],
  );

  // Handlers
  const handlePlayWorld = useCallback((worldId: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.sound.unlock();
    engine.loadWorld(worldId);
    engine.setMode('play');
    setHud(engine.getHudState());
  }, []);

  const handleForkWorld = useCallback(
    (worldId: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      const source = engine.registry.get(worldId);
      if (!source) return;
      const forked = engine.registry.forkBlueprint(worldId, {
        name: `${source.name} (Fork)`,
      });
      if (!forked) return;
      void engine.storage.saveBlueprint(forked);
      void engine.supabase.publishBlueprint(forked);
      pushToast({
        id: `fork_w_${Date.now()}`,
        level: 'success',
        title: `Fork criado: ${forked.name}`,
        detail: 'Salvo no catálogo e carregado no mundo!',
      });
      engine.loadWorld(forked.id);
      engine.setMode('play');
      setHud(engine.getHudState());
    },
    [pushToast],
  );

  const handleForkAnyBlueprint = useCallback(
    (blueprintId: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      const source = engine.registry.get(blueprintId);
      if (!source) return;
      if (source.kind === 'world') {
        handleForkWorld(blueprintId);
        return;
      }
      const forked = engine.registry.forkBlueprint(blueprintId, {
        name: `${source.name} (Fork)`,
      });
      if (!forked) return;
      void engine.storage.saveBlueprint(forked);
      void engine.supabase.publishBlueprint(forked);
      pushToast({
        id: `fork_${Date.now()}`,
        level: 'success',
        title: `Fork criado: ${forked.name}`,
        detail: 'Disponível no Catálogo de 6 Camadas.',
      });
    },
    [handleForkWorld, pushToast],
  );

  const handleOpenStudio = useCallback((blueprintId?: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.sound.unlock();
    const fallbackId =
      blueprintId ??
      engine.getHudState().studioBlueprintId ??
      engine.registry.getByKind('player')[0]?.id ??
      'pl_knight_solar';
    engine.openInStudio(fallbackId);
    setHud(engine.getHudState());
  }, []);

  const handleSetMode = useCallback(
    (mode: EngineMode) => {
      const engine = engineRef.current;
      if (!engine) return;
      engine.sound.unlock();
      if (mode === 'studio') {
        handleOpenStudio();
        return;
      }
      engine.setMode(mode);
      setHud(engine.getHudState());
    },
    [handleOpenStudio],
  );

  const handleImportGlb = useCallback(
    async (file: File) => {
      const engine = engineRef.current;
      if (!engine) return;
      try {
        const report = await engine.importGlbFile(file, 'player');
        setLastGlbReport(report);
        engine.openInStudio(report.blueprint.id);
        setHud(engine.getHudState());
      } catch (err) {
        pushToast({
          id: `glb_err_${Date.now()}`,
          level: 'error',
          title: 'Falha ao importar .GLB',
          detail: err instanceof Error ? err.message : 'Verifique se o arquivo é válido.',
        });
      }
    },
    [pushToast],
  );

  const handleSubmitAi = useCallback(
    (promptText: string, drafts: AiAttachmentDraft[]) => {
      const engine = engineRef.current;
      if (!engine) return;
      engine.sound.unlock();
      // Non-blocking background orchestration: user keeps playing at 60 FPS!
      void engine.submitAiPrompt(
        promptText,
        drafts.map((d) => ({
          name: d.name,
          type: d.type,
          textContent: d.textContent,
          dataUrl: d.dataUrl,
        })),
      );
    },
    [],
  );

  const handleToggleMute = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = !engine.isMuted();
    engine.setMuted(next);
    void engine.storage.saveSetting('audio_muted', next);
    setHud(engine.getHudState());
  }, []);

  const handleRollback = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.rollbackLastHotReload();
    setHud(engine.getHudState());
  }, []);

  const handleForkFromStudio = useCallback(
    (
      newName: string,
      patch: Partial<PbrMaterialSpec>,
      scale: number,
      aura: ElementType | null,
      equipItemId?: string,
    ) => {
      const engine = engineRef.current;
      if (!engine) return;
      const forked = engine.forkFromStudio(newName, patch, scale, aura, equipItemId);
      if (forked) {
        setHud(engine.getHudState());
      }
    },
    [],
  );

  const handleEvolveSkill = useCallback(
    async (feedback: string, targetSkillId?: string) => {
      const engine = engineRef.current;
      if (!engine) return null;
      const result = await engine.orchestrator.evolveSkill(feedback, targetSkillId);
      setSkills(engine.harness.getSkills());
      setJobs([...engine.orchestrator.getJobs()]);
      return result;
    },
    [],
  );

  const handleJoinRoom = useCallback(async (roomId: string, displayName: string) => {
    const engine = engineRef.current;
    if (!engine) return;
    const res = await engine.multiplayer.joinRoom(roomId, { displayName });
    setMpRoomId(res.roomId);
    setMpTransport(res.transport);
    setMpPeers([...engine.multiplayer.getPeers()]);
    void engine.storage.saveSetting('mp_display_name', displayName);
  }, []);

  const handleLeaveRoom = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    await engine.multiplayer.leaveRoom();
    setMpRoomId(null);
    setMpPeers([]);
  }, []);

  const handleSaveOpenRouter = useCallback(async (patch: Partial<OpenRouterConfig>) => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = engine.openRouter.configure(patch);
    setOrConfig(next);
    await engine.storage.saveSetting('openrouter_config', engine.openRouter.getSerializableConfig());
    setHud(engine.getHudState());
  }, []);

  const handleSaveSupabase = useCallback(
    async (url: string, publishableKey: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      const cleanUrl = url.trim();
      const cleanKey = publishableKey.trim();
      engine.supabase.configure({ url: cleanUrl, publishableKey: cleanKey });
      engine.openRouter.configure({ supabasePublishableKey: cleanKey });
      setSupaUrl(cleanUrl);
      setSupaKey(cleanKey);
      await engine.storage.saveSetting('supabase_config', { url: cleanUrl, publishableKey: cleanKey });
      if (engineRef.current !== engine) return;
      await bindSupabaseAuthListener(engine);
      if (engineRef.current !== engine) return;
      setHud(engine.getHudState());
    },
    [bindSupabaseAuthListener],
  );

  const openRouterActiveMode: 'byok' | 'edge' | 'local' = orConfig.apiKey.trim()
    ? 'byok'
    : orConfig.edgeFunctionUrl?.trim()
      ? 'edge'
      : 'local';

  return (
    <div className="fanya-app">
      {/* Live 100% Fullscreen 3D World / Studio Turntable Canvas */}
      <div
        ref={canvasHostRef}
        className="fanya-canvas-host"
        aria-label="Viewport 3D em tempo real da Fanya Engine"
      />

      {/* Non-interactive 3D Floating Combat Callouts (damage, crits, elemental reactions) */}
      <CombatOverlay engineRef={engineRef} active={hud.mode === 'play'} />

      {/* Hub Overlay floats cleanly over live sunset valley */}
      {hud.mode === 'hub' && (
        <HubOverlay
          worlds={worlds}
          activeWorldId={hud.activeWorldId}
          supabaseConfigured={hud.supabaseConfigured}
          storageMode={hud.storageMode}
          onPlayWorld={handlePlayWorld}
          onForkWorld={handleForkWorld}
          onOpenStudio={() => handleOpenStudio()}
          onCreateWithAi={() => {
            engineRef.current?.sound.unlock();
            engineRef.current?.setMode('play');
            setAiExpanded(true);
          }}
          onImportGlb={(f) => void handleImportGlb(f)}
          onOpenCatalog={() => setCatalogOpen(true)}
          onOpenSettings={() => {
            setSettingsInitialTab('multiplayer');
            setSettingsOpen(true);
          }}
        />
      )}

      {/* Active Gameplay / Studio / Observer HUD */}
      {hud.mode !== 'hub' && (
        <GameplayHud
          hud={hud}
          worlds={worlds}
          activeJob={jobs[0] ?? null}
          toasts={toasts}
          telemetryOpen={telemetryOpen}
          aiExpanded={aiExpanded}
          onGoHub={() => handleSetMode('hub')}
          onSelectWorld={(id) => {
            setAiExpanded(false);
            engineRef.current?.loadWorld(id);
            engineRef.current?.setMode('play');
          }}
          onSetMode={handleSetMode}
          onOpenCatalog={() => setCatalogOpen(true)}
          onOpenHarness={() => {
            if (engineRef.current) {
              setSkills(engineRef.current.harness.getSkills());
              setOkfNodes(engineRef.current.harness.getOkfNodes());
            }
            setHarnessOpen(true);
          }}
          onToggleTelemetry={() => setTelemetryOpen((v) => !v)}
          onOpenSettings={() => {
            setSettingsInitialTab('multiplayer');
            setSettingsOpen(true);
          }}
          onOpenControlsSettings={() => {
            setSettingsInitialTab('controls');
            setSettingsOpen(true);
          }}
          onTeleportLandmark={(x, y, z) => {
            engineRef.current?.teleportHeroToLandmark(x, y, z);
            setHud(engineRef.current?.getHudState() ?? hud);
          }}
          onToggleMute={handleToggleMute}
          onRollback={handleRollback}
          onOpenTrace={() => {
            if (hud.mode !== 'play') handleSetMode('play');
            setAiExpanded(true);
            setAiTraceOpen(true);
          }}
          onTriggerAbility={(idx) => engineRef.current?.triggerAbilitySlot(idx)}
          onTriggerCraft={() => engineRef.current?.triggerCraft()}
          onTriggerDash={() => engineRef.current?.triggerDashSpecial()}
          onToggleMount={() => engineRef.current?.toggleMountNearby()}
          onPossessNext={() => engineRef.current?.possessNextPlayer()}
          onVirtualMove={(x, z) => engineRef.current?.inputMap.setVirtualMove(x, z)}
          onVirtualJump={(a) => engineRef.current?.inputMap.setVirtualJump(a)}
          onVirtualBoost={(a) => engineRef.current?.inputMap.setVirtualBoost(a)}
          onVirtualAttack={(a) => engineRef.current?.inputMap.setVirtualAttack(a)}
        >
          <AiCreatorBar
            expanded={aiExpanded}
            traceOpen={aiTraceOpen}
            aiBusy={hud.aiBusy}
            canRollback={hud.canRollback}
            jobs={jobs}
            proactiveSuggestion={proactiveSuggestion}
            activeInputDevice={hud.activeInputDevice}
            onToggleExpanded={setAiExpanded}
            onToggleTrace={setAiTraceOpen}
            onSubmitPrompt={handleSubmitAi}
            onImportGlb={(f) => void handleImportGlb(f)}
            onRollback={handleRollback}
          />
        </GameplayHud>
      )}

      {/* Studio 3D Turntable Editor Panel */}
      {hud.mode === 'studio' && (
        <StudioPanel
          blueprints={blueprints}
          selectedBlueprintId={hud.studioBlueprintId}
          lastGlbReport={lastGlbReport}
          onSelectBlueprint={(id) => engineRef.current?.openInStudio(id)}
          onUpdateMaterial={(patch, scale, aura) =>
            engineRef.current?.updateStudioMaterial(patch, scale, aura)
          }
          onSetAnimation={(st: AnimationState) => engineRef.current?.setStudioAnimation(st)}
          onImportGlb={(f) => void handleImportGlb(f)}
          onForkAndSave={handleForkFromStudio}
          onSpawnInWorld={(id) => {
            engineRef.current?.spawnBlueprint(id, true);
            pushToast({
              id: `spawn_${Date.now()}`,
              level: 'success',
              title: 'Invocado no mundo vivo!',
              detail: 'Volte ao modo Jogar para interagir.',
            });
          }}
          onBackToPlay={() => handleSetMode('play')}
        />
      )}

      {/* Non-modal Floating Telemetry Panel */}
      {telemetryOpen && hud.mode !== 'hub' && (
        <TelemetryPanel
          hud={hud}
          frameTimeMs={frameTimeMs}
          signalHistory={signalHistory}
          studioOpen={hud.mode === 'studio'}
          onClearSignals={() => {
            engineRef.current?.signalBus.clearHistory();
            setSignalHistory([]);
          }}
          onClose={() => setTelemetryOpen(false)}
        />
      )}

      {/* Native <dialog> — 6-Layer Ontology Catalog */}
      <OntologyCatalogDrawer
        open={catalogOpen}
        blueprints={blueprints}
        onClose={() => setCatalogOpen(false)}
        onPlayWorld={handlePlayWorld}
        onSpawn={(id) => {
          engineRef.current?.spawnBlueprint(id, true);
          engineRef.current?.setMode('play');
          pushToast({
            id: `cat_spawn_${Date.now()}`,
            level: 'success',
            title: 'Invocado no mundo!',
          });
        }}
        onOpenStudio={(id) => handleOpenStudio(id)}
        onFork={handleForkAnyBlueprint}
        onStartEvent={(eventId) => {
          engineRef.current?.eventEngine.startEventById(eventId);
          engineRef.current?.setMode('play');
        }}
      />

      {/* Native <dialog> — Harness Skills & RSI Evolution */}
      <HarnessRsiDrawer
        open={harnessOpen}
        skills={skills}
        okfNodes={okfNodes}
        onClose={() => setHarnessOpen(false)}
        onEvolveSkill={handleEvolveSkill}
      />

      {/* Native <dialog> — Multiplayer, OpenRouter & Supabase Settings */}
      <MultiplayerSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        roomId={mpRoomId}
        transport={mpTransport}
        peers={mpPeers}
        onJoinRoom={handleJoinRoom}
        onLeaveRoom={handleLeaveRoom}
        openRouterConfig={orConfig}
        openRouterActiveMode={openRouterActiveMode}
        onSaveOpenRouter={handleSaveOpenRouter}
        onClearAiCache={() => engineRef.current?.openRouter.clearCache()}
        supabaseUrl={supaUrl}
        supabaseKey={supaKey}
        supabaseConfigured={hud.supabaseConfigured}
        authUser={authUser}
        onSaveSupabase={handleSaveSupabase}
        onGoogleLogin={async () => {
          const res = await engineRef.current?.supabase.signInWithGoogle();
          return res?.ok ? null : res?.error ?? 'Não foi possível iniciar login Google.';
        }}
        onLogout={async () => {
          await engineRef.current?.supabase.signOut();
          setAuthUser(null);
        }}
        qualityTierSetting={qualitySetting}
        onSetQualityTier={(tier) => {
          setQualitySetting(tier);
          engineRef.current?.setQualityTier(tier);
          void engineRef.current?.storage.saveSetting('quality_tier', tier);
        }}
        muted={hud.muted}
        onToggleMute={handleToggleMute}
        backend={hud.backend}
        storageMode={hud.storageMode}
        initialTab={settingsInitialTab}
        activeInputDevice={hud.activeInputDevice}
        inputPreference={hud.inputPreference}
        gamepadName={hud.gamepadName}
        gamepadConnected={hud.gamepadConnected}
        rumbleEnabled={hud.rumbleEnabled}
        onSetInputPreference={(pref) => {
          engineRef.current?.setInputPreference(pref);
          void engineRef.current?.storage.saveSetting('input_preference', pref);
          if (engineRef.current) setHud(engineRef.current.getHudState());
        }}
        onSetRumbleEnabled={(enabled) => {
          engineRef.current?.setRumbleEnabled(enabled);
          void engineRef.current?.storage.saveSetting('rumble_enabled', enabled);
          if (engineRef.current) setHud(engineRef.current.getHudState());
        }}
      />
    </div>
  );
}
export default App;
