import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_FREE_OPENROUTER_MODELS, type OpenRouterConfig } from './ai/providers/OpenRouterClient';
import type { AuthUserSummary, SupabaseConnectionMode } from './backend/SupabaseService';
import type {
  AbilityBlueprint,
  AiJobTrace,
  AiProactiveSuggestion,
  AnimationLibraryRecord,
  AnimationState,
  BlueprintEnvelope,
  ElementType,
  GlbImportReport,
  ModularAccessory,
  MultiplayerPeer,
  OkfNodeRecord,
  PartScales,
  PbrMaterialSpec,
  RigProfileRecord,
  SkillRecord,
} from './core/schemas';
import type { EngineMode, InputPreference, SignalLogEntry } from './core/SignalBus';
import {
  GameEngine,
  type EngineHudState,
  type GlbErrorRecord,
  type StudioViewMode,
} from './engine/GameEngine';
import type { MultiplayerTransport, PublicRoomSummary } from './net/MultiplayerManager';
import type { QualityTierSetting } from './render/RendererBootstrap';
import { AiCreatorBar, type AiAttachmentDraft } from './ui/AiCreatorBar';
import { CombatOverlay } from './ui/CombatOverlay';
import { GameplayHud, type ToastItem } from './ui/GameplayHud';
import { HarnessRsiDrawer } from './ui/HarnessRsiDrawer';
import { HubOverlay } from './ui/HubOverlay';
import { MultiplayerSettingsDialog, type SettingsTab } from './ui/MultiplayerSettingsDialog';
import { OntologyCatalogDrawer } from './ui/OntologyCatalogDrawer';
import { StudioPanel, type GlbImportCategory } from './ui/StudioPanel';
import { TelemetryPanel } from './ui/TelemetryPanel';

const DEFAULT_OR_CONFIG: OpenRouterConfig = {
  apiKey: '',
  edgeFunctionUrl: '',
  ...DEFAULT_FREE_OPENROUTER_MODELS,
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
  const studioPickDownRef = useRef<{ x: number; y: number } | null>(null);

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

  // Panels / Dialogs / Studio V2
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>('multiplayer');
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [lastGlbReport, setLastGlbReport] = useState<GlbImportReport | null>(null);
  const [glbError, setGlbError] = useState<GlbErrorRecord | null>(null);
  const [studioViewMode, setStudioViewMode] = useState<StudioViewMode>('inspect');
  const [studioTPose, setStudioTPose] = useState(false);
  const [studioSelectedPart, setStudioSelectedPart] = useState<string | null>(null);
  const [rigProfiles, setRigProfiles] = useState<RigProfileRecord[]>([]);
  const [animationLibraries, setAnimationLibraries] = useState<AnimationLibraryRecord[]>([]);

  // Multiplayer & External Configs
  const [mpRoomId, setMpRoomId] = useState<string | null>(null);
  const [mpTransport, setMpTransport] = useState<MultiplayerTransport>('local-channel');
  const [mpPeers, setMpPeers] = useState<MultiplayerPeer[]>([]);
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);
  const [orConfig, setOrConfig] = useState<OpenRouterConfig>(DEFAULT_OR_CONFIG);
  const [supaUrl, setSupaUrl] = useState('');
  const [supaKey, setSupaKey] = useState('');
  const [supaConnMode, setSupaConnMode] = useState<SupabaseConnectionMode>('offline');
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
    setRigProfiles(engine.getRigProfiles());
    setAnimationLibraries(engine.getAnimationLibraries());
    setSupaConnMode(engine.supabase.getConnectionMode());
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
          const patch: Partial<OpenRouterConfig> = { ...savedOr };
          if (!patch.edgeFunctionUrl?.trim()) {
            delete patch.edgeFunctionUrl;
          }
          const applied = engine.openRouter.configure(patch);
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

      const unsubLobby = engine.multiplayer.subscribePublicLobby((rooms) => {
        if (!cancelled && engineRef.current === engine) {
          setPublicRooms(rooms);
        }
      });
      unsubs.push(unsubLobby);

      // Support shareable ?room=<id>&play=1 links
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const roomParam = params.get('room')?.trim();
        const playParam = params.get('play');
        if (playParam === '1') {
          engine.setMode('play');
          setHud(engine.getHudState());
        }
        if (roomParam && /^[a-zA-Z0-9_-]{2,48}$/.test(roomParam)) {
          void engine.multiplayer.joinRoom(roomParam, { displayName: 'Criador' }).then((res) => {
            if (cancelled || engineRef.current !== engine) return;
            const currentHud = engine.getHudState();
            engine.multiplayer.announceRoomInLobby({
              roomId: res.roomId,
              worldId: currentHud.activeWorldId,
              worldName: currentHud.activeWorldName,
              hostName: 'Criador',
            });
            setMpRoomId(res.roomId);
            setMpTransport(res.transport);
            setMpPeers([...engine.multiplayer.getPeers()]);
            pushToast({
              id: `room_${Date.now()}`,
              level: 'info',
              title: `Sala compartilhada conectada: ${roomParam}`,
            });
          });
        }
      }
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
    setStudioSelectedPart(null);
    engine.openInStudio(fallbackId);
    setRigProfiles(engine.getRigProfiles());
    setAnimationLibraries(engine.getAnimationLibraries());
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
    async (file: File, category: GlbImportCategory = 'player') => {
      const engine = engineRef.current;
      if (!engine) return;
      try {
        const report = await engine.importGlbFile(file, category);
        setGlbError(null);
        setLastGlbReport(report);
        setStudioSelectedPart(null);
        engine.openInStudio(report.blueprint.id);
        setHud(engine.getHudState());
      } catch (err) {
        const recorded = engine.getLastGlbError() ?? {
          fileName: file.name,
          message: err instanceof Error ? err.message : 'Verifique se o arquivo é válido.',
          at: Date.now(),
        };
        setGlbError(recorded);
        if (engine.getMode() !== 'studio') {
          handleOpenStudio();
        }
      }
    },
    [handleOpenStudio],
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
      extras: {
        equipItemId?: string;
        modularAccessories?: ModularAccessory[];
        partScales?: PartScales;
      },
    ) => {
      const engine = engineRef.current;
      if (!engine) return;
      const forked = engine.forkFromStudio(newName, patch, scale, aura, extras.equipItemId);
      if (forked) {
        if (forked.kind === 'player' && (extras.modularAccessories || extras.partScales)) {
          const updated: BlueprintEnvelope = {
            ...forked,
            payload: {
              ...forked.payload,
              ...(extras.modularAccessories ? { modularAccessories: extras.modularAccessories } : {}),
              ...(extras.partScales ? { partScales: extras.partScales } : {}),
            },
          };
          engine.registry.register(updated);
          void engine.storage.saveBlueprint(updated);
          void engine.supabase.publishBlueprint(updated);
        }
        setHud(engine.getHudState());
      }
    },
    [],
  );

  const handleSaveOrForkAbility = useCallback(
    (ability: AbilityBlueprint, asFork: boolean, sourceId?: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      if (asFork && sourceId && engine.registry.get(sourceId)) {
        const forked = engine.registry.forkBlueprint(sourceId, {
          name: ability.name,
          description: ability.description,
          payloadPatch: ability as unknown as Record<string, unknown>,
        });
        if (forked) {
          void engine.storage.saveBlueprint(forked);
          void engine.supabase.publishBlueprint(forked);
          pushToast({
            id: `ab_fork_${Date.now()}`,
            level: 'success',
            title: `Habilidade forkada: ${forked.name}`,
          });
        }
        return;
      }

      const now = new Date().toISOString();
      const existing = engine.registry.get(ability.id);
      const env: BlueprintEnvelope = {
        id: ability.id,
        kind: 'ability',
        name: ability.name,
        description: ability.description,
        tags: [ability.element, ability.aimShape, 'ability'],
        parentId: existing?.parentId ?? null,
        ownerId: existing?.ownerId ?? 'local-creator',
        visibility: 'public',
        license: existing?.license ?? 'GENERATED',
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        payload: ability as unknown as Record<string, unknown>,
      };
      engine.registry.register(env);
      void engine.storage.saveBlueprint(env);
      void engine.supabase.publishBlueprint(env);
      pushToast({
        id: `ab_save_${Date.now()}`,
        level: 'success',
        title: `Habilidade salva: ${ability.name}`,
      });
    },
    [pushToast],
  );

  const handleExportTelemetry = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const json = engine.exportTelemetryReport();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fanya-telemetria-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({
      id: `tel_exp_${Date.now()}`,
      level: 'success',
      title: 'Telemetria exportada (.json)',
    });
  }, [pushToast]);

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
    const currentHud = engine.getHudState();
    engine.multiplayer.announceRoomInLobby({
      roomId: res.roomId,
      worldId: currentHud.activeWorldId,
      worldName: currentHud.activeWorldName,
      hostName: displayName || 'Criador',
    });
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
      setSupaConnMode(engine.supabase.getConnectionMode());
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
        onPointerDown={(e) => {
          if (hud.mode === 'studio' && studioViewMode === 'inspect') {
            studioPickDownRef.current = { x: e.clientX, y: e.clientY };
          }
        }}
        onPointerUp={(e) => {
          const down = studioPickDownRef.current;
          studioPickDownRef.current = null;
          if (!down || hud.mode !== 'studio' || studioViewMode !== 'inspect') return;
          if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const ndcX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
          const ndcY = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
          const part = engineRef.current?.pickStudioPart(ndcX, ndcY) ?? null;
          setStudioSelectedPart(part);
        }}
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
          publicRooms={publicRooms}
          onJoinPublicRoom={(roomId, worldId) => {
            const engine = engineRef.current;
            if (!engine) return;
            if (worldId && engine.registry.getWorld(worldId)) {
              engine.loadWorld(worldId);
            }
            engine.setMode('play');
            setHud(engine.getHudState());
            void handleJoinRoom(roomId, authUser?.displayName || 'Criador').then(() => {
              pushToast({
                id: `join_pub_${Date.now()}`,
                level: 'info',
                title: `Você entrou na sala ${roomId}`,
              });
            });
          }}
          onCreatePublicRoom={() => {
            const engine = engineRef.current;
            if (!engine) return;
            const newRoom = `sala-${Math.random().toString(36).slice(2, 6)}`;
            engine.setMode('play');
            setHud(engine.getHudState());
            void handleJoinRoom(newRoom, authUser?.displayName || 'Criador').then(async () => {
              const url = `${window.location.origin}/?room=${encodeURIComponent(newRoom)}&play=1`;
              try {
                await navigator.clipboard.writeText(url);
                pushToast({
                  id: `new_pub_${Date.now()}`,
                  level: 'success',
                  title: `Sala ${newRoom} criada!`,
                  detail: 'Link copiado para compartilhar.',
                });
              } catch {
                pushToast({
                  id: `new_pub_${Date.now()}`,
                  level: 'success',
                  title: `Sala ${newRoom} criada!`,
                  detail: url,
                });
              }
            });
          }}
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
          onAbilityAimStart={(abId) => {
            engineRef.current?.sound.unlock();
            engineRef.current?.startAbilityAim(abId);
          }}
          onAbilityAimMove={(ndcX, ndcY) => engineRef.current?.updateAbilityAim(ndcX, ndcY)}
          onAbilityAimRelease={() => engineRef.current?.releaseAbilityAim()}
          onAbilityAimCancel={() => engineRef.current?.cancelAbilityAim()}
          onZoomCamera={(delta) => engineRef.current?.zoomCamera(delta)}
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

      {/* Studio 3D V2 Turntable & Arena Panel */}
      {hud.mode === 'studio' && (
        <StudioPanel
          blueprints={blueprints}
          selectedBlueprintId={hud.studioBlueprintId}
          viewMode={studioViewMode}
          tPose={studioTPose}
          selectedPart={studioSelectedPart}
          lastGlbReport={lastGlbReport}
          glbError={glbError}
          rigProfiles={rigProfiles}
          animationLibraries={animationLibraries}
          aiBusy={hud.aiBusy}
          onSelectBlueprint={(id) => {
            setStudioSelectedPart(null);
            engineRef.current?.openInStudio(id);
          }}
          onSetViewMode={(mode) => {
            setStudioViewMode(mode);
            engineRef.current?.setStudioViewMode(mode);
          }}
          onSetTPose={(enabled) => {
            setStudioTPose(enabled);
            engineRef.current?.setStudioTPose(enabled);
          }}
          onClearSelectedPart={() => setStudioSelectedPart(null)}
          onUpdateMaterial={(patch, scale, aura) =>
            engineRef.current?.updateStudioMaterial(patch, scale, aura)
          }
          onForceTint={(patch) => engineRef.current?.forceTintStudioAsset(patch)}
          onRestoreOriginalTextures={() => engineRef.current?.restoreStudioOriginalTextures()}
          onSetAnimation={(st: AnimationState) => engineRef.current?.setStudioAnimation(st)}
          onEquipItem={(itemId, slot) => engineRef.current?.setStudioEquipItem(itemId, slot)}
          onSummonMount={(bpId) => engineRef.current?.summonStudioMount(bpId)}
          onSummonDummy={(bpId) => engineRef.current?.summonStudioDummy(bpId)}
          onImportGlb={(f, category) => void handleImportGlb(f, category)}
          onDismissGlbError={() => {
            setGlbError(null);
            engineRef.current?.clearLastGlbError();
          }}
          onDiagnoseGlbError={(err) => {
            void engineRef.current?.submitAiPrompt(
              `Diagnosticar erro GLB: ${err.fileName} — ${err.message}`,
              undefined,
              { blueprintId: hud.studioBlueprintId ?? undefined, selectedPart: studioSelectedPart ?? undefined },
            );
            pushToast({
              id: `glb_diag_${Date.now()}`,
              level: 'info',
              title: 'Diagnóstico enviado para IA',
              detail: 'Confira o resultado no Trace da IA em background.',
            });
          }}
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
          onTestAbility={(abilityId) => {
            setStudioViewMode('arena');
            engineRef.current?.setStudioViewMode('arena');
            engineRef.current?.previewStudioAbility(abilityId);
          }}
          onSaveOrForkAbility={handleSaveOrForkAbility}
          onSubmitStudioAi={(prompt, context) => {
            engineRef.current?.sound.unlock();
            void engineRef.current?.submitAiPrompt(prompt, undefined, context);
            pushToast({
              id: `st_ai_${Date.now()}`,
              level: 'info',
              title: 'IA editando no Estúdio',
              detail: prompt.slice(0, 60),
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
          onExportTelemetry={handleExportTelemetry}
          onClose={() => setTelemetryOpen(false)}
        />
      )}

      {/* Native <dialog> — 6-Layer Ontology Catalog */}
      <OntologyCatalogDrawer
        open={catalogOpen}
        blueprints={blueprints}
        onClose={() => setCatalogOpen(false)}
        onPlayWorld={handlePlayWorld}
        onSpawnBatch={(id, count) => {
          const added = engineRef.current?.spawnBlueprintBatch(id, count) ?? 0;
          if (added > 0) {
            pushToast({
              id: `cat_spawn_${Date.now()}`,
              level: 'success',
              title: `+${added} invocado(s) no mundo!`,
            });
          }
          return added;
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
        onTestOpenRouter={async () => {
          if (!engineRef.current) {
            return { ok: false, mode: 'local', message: 'Engine ainda inicializando.' };
          }
          return engineRef.current.openRouter.testConnection();
        }}
        onClearAiCache={() => engineRef.current?.openRouter.clearCache()}
        supabaseUrl={supaUrl}
        supabaseKey={supaKey}
        supabaseConfigured={hud.supabaseConfigured}
        supabaseConnectionMode={supaConnMode}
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
