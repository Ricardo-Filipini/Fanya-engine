import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  Gamepad2,
  Keyboard,
  Link2,
  LogIn,
  LogOut,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Users,
  Vibrate,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_FREE_OPENROUTER_MODELS,
  OPENROUTER_MODEL_PRESETS,
  type OpenRouterConfig,
} from '../ai/providers/OpenRouterClient';
import type { AuthUserSummary, SupabaseConnectionMode } from '../backend/SupabaseService';
import type { MultiplayerPeer } from '../core/schemas';
import type { InputDeviceMode, InputPreference } from '../core/SignalBus';
import type { MultiplayerTransport } from '../net/MultiplayerManager';
import type { QualityTierSetting } from '../render/RendererBootstrap';
import { useNativeModalDialog } from './dialogUtils';

export interface MultiplayerSettingsDialogProps {
  open: boolean;
  onClose: () => void;

  // Multiplayer
  roomId: string | null;
  transport: MultiplayerTransport;
  peers: MultiplayerPeer[];
  onJoinRoom: (roomId: string, displayName: string) => Promise<void>;
  onLeaveRoom: () => Promise<void>;

  // OpenRouter
  openRouterConfig: OpenRouterConfig;
  openRouterActiveMode: 'byok' | 'edge' | 'local';
  onSaveOpenRouter: (patch: Partial<OpenRouterConfig>) => Promise<void>;
  onTestOpenRouter?: () => Promise<{ ok: boolean; mode: 'byok' | 'edge' | 'local'; model?: string; message: string }>;
  onClearAiCache: () => void;

  // Supabase & Graphics
  supabaseUrl: string;
  supabaseKey: string;
  supabaseConfigured: boolean;
  supabaseConnectionMode: SupabaseConnectionMode;
  authUser: AuthUserSummary | null;
  onSaveSupabase: (url: string, key: string) => Promise<void>;
  onGoogleLogin: () => Promise<string | null>;
  onLogout: () => Promise<void>;

  qualityTierSetting: QualityTierSetting;
  onSetQualityTier: (tier: QualityTierSetting) => void;
  muted: boolean;
  onToggleMute: () => void;
  backend: 'webgpu' | 'webgl2';
  storageMode: 'indexeddb' | 'memory';

  // Controls / Handheld
  initialTab?: SettingsTab;
  activeInputDevice: InputDeviceMode;
  inputPreference: InputPreference;
  gamepadName: string | null;
  gamepadConnected: boolean;
  rumbleEnabled: boolean;
  onSetInputPreference: (pref: InputPreference) => void;
  onSetRumbleEnabled: (enabled: boolean) => void;
}

export type SettingsTab = 'multiplayer' | 'ai' | 'supabase' | 'controls';

const HANDHELD_BUTTON_MAP: Array<{ button: string; action: string }> = [
  { button: 'Analógico Esq.', action: 'Mover personagem / veículo' },
  { button: 'Analógico Dir.', action: 'Câmera / Girar Estúdio 3D' },
  { button: 'RT / X', action: 'Atacar / Disparo principal' },
  { button: 'LT', action: 'Turbo / Zoom Estúdio' },
  { button: 'A', action: 'Pular / Subir / Confirmar' },
  { button: 'B', action: 'Dash / Descer / Voltar' },
  { button: 'Y', action: 'Montar / Embarcar' },
  { button: 'LB / RB', action: 'Habilidades rápidas' },
  { button: 'SELECT', action: 'Possuir próximo Player' },
  { button: 'START', action: 'Abrir / Fechar Hub' },
  { button: 'R3', action: 'Centralizar câmera' },
  { button: 'D-Pad ↑', action: 'Barra Criador IA' },
  { button: 'D-Pad ↓', action: 'Forjar item (Craft)' },
  { button: 'D-Pad ←', action: 'Painel de Telemetria' },
  { button: 'D-Pad →', action: 'Modo Observador' },
];

export function MultiplayerSettingsDialog({
  open,
  onClose,
  roomId,
  transport,
  peers,
  onJoinRoom,
  onLeaveRoom,
  openRouterConfig,
  openRouterActiveMode,
  onSaveOpenRouter,
  onTestOpenRouter,
  onClearAiCache,
  supabaseUrl,
  supabaseKey,
  supabaseConfigured,
  supabaseConnectionMode,
  authUser,
  onSaveSupabase,
  onGoogleLogin,
  onLogout,
  qualityTierSetting,
  onSetQualityTier,
  muted,
  onToggleMute,
  backend,
  storageMode,
  initialTab = 'multiplayer',
  activeInputDevice,
  inputPreference,
  gamepadName,
  gamepadConnected,
  rumbleEnabled,
  onSetInputPreference,
  onSetRumbleEnabled,
}: MultiplayerSettingsDialogProps) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [roomInput, setRoomInput] = useState(roomId || 'vale-prime');
  const [displayName, setDisplayName] = useState('Criador');

  const [apiKey, setApiKey] = useState(openRouterConfig.apiKey);
  const [edgeUrl, setEdgeUrl] = useState(openRouterConfig.edgeFunctionUrl ?? '');
  const [orchModel, setOrchModel] = useState(openRouterConfig.orchestratorModel);
  const [fastModel, setFastModel] = useState(openRouterConfig.fastModel);
  const [visionModel, setVisionModel] = useState(openRouterConfig.visionModel);
  const [validatorModel, setValidatorModel] = useState(openRouterConfig.validatorModel);

  const [supaUrlInput, setSupaUrlInput] = useState(supabaseUrl);
  const [supaKeyInput, setSupaKeyInput] = useState(supabaseKey);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [testingAi, setTestingAi] = useState(false);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dialogRef = useNativeModalDialog(open, onClose);
  const TAB_ORDER: SettingsTab[] = ['multiplayer', 'controls', 'ai', 'supabase'];

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setRoomInput(roomId || 'vale-prime');
    setApiKey(openRouterConfig.apiKey);
    setEdgeUrl(openRouterConfig.edgeFunctionUrl ?? '');
    setOrchModel(openRouterConfig.orchestratorModel);
    setFastModel(openRouterConfig.fastModel);
    setVisionModel(openRouterConfig.visionModel);
    setValidatorModel(openRouterConfig.validatorModel);
    setSupaUrlInput(supabaseUrl);
    setSupaKeyInput(supabaseKey);
    setFeedback(null);
  }, [open, initialTab, roomId, openRouterConfig, supabaseUrl, supabaseKey]);

  const showTempFeedback = (msg: string) => {
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    setFeedback(msg);
    feedbackTimerRef.current = setTimeout(() => {
      setFeedback((curr) => (curr === msg ? null : curr));
      feedbackTimerRef.current = null;
    }, 3200);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ORDER.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_ORDER.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = TAB_ORDER[nextIdx];
    setTab(target);
    document.getElementById(`settings-tab-${target}`)?.focus();
  };

  return (
    <dialog
      ref={dialogRef}
      className="fanya-dialog"
      style={{ width: 'min(680px, calc(100vw - 24px))' }}
      aria-labelledby="settings-dialog-title"
      {...({ closedby: 'any' } as Record<string, unknown>)}
    >
      <div className="dialog-header">
        <div>
          <h1 id="settings-dialog-title" className="dialog-title">
            Multiplayer & Configurações
          </h1>
          <p className="dialog-subtitle">
            Salas em tempo real, provedores de IA (BYOK / Edge) e persistência local-first / Supabase.
          </p>
        </div>
        <form method="dialog">
          <button type="submit" className="btn btn-icon btn-ghost" aria-label="Fechar configurações">
            <X size={18} aria-hidden="true" />
          </button>
        </form>
      </div>

      <div className="dialog-tabs fanya-scroll" role="tablist" aria-label="Abas de configurações">
        <button
          id="settings-tab-multiplayer"
          type="button"
          role="tab"
          className="dialog-tab"
          aria-selected={tab === 'multiplayer'}
          aria-controls="settings-tabpanel"
          tabIndex={tab === 'multiplayer' ? 0 : -1}
          onKeyDown={(e) => handleTabKeyDown(e, 0)}
          onClick={() => setTab('multiplayer')}
        >
          <Users size={14} aria-hidden="true" />
          Multiplayer
        </button>
        <button
          id="settings-tab-controls"
          type="button"
          role="tab"
          className="dialog-tab"
          aria-selected={tab === 'controls'}
          aria-controls="settings-tabpanel"
          tabIndex={tab === 'controls' ? 0 : -1}
          onKeyDown={(e) => handleTabKeyDown(e, 1)}
          onClick={() => setTab('controls')}
        >
          <Gamepad2 size={14} aria-hidden="true" />
          Controles
        </button>
        <button
          id="settings-tab-ai"
          type="button"
          role="tab"
          className="dialog-tab"
          aria-selected={tab === 'ai'}
          aria-controls="settings-tabpanel"
          tabIndex={tab === 'ai' ? 0 : -1}
          onKeyDown={(e) => handleTabKeyDown(e, 2)}
          onClick={() => setTab('ai')}
        >
          <Sparkles size={14} aria-hidden="true" />
          IA (OpenRouter)
        </button>
        <button
          id="settings-tab-supabase"
          type="button"
          role="tab"
          className="dialog-tab"
          aria-selected={tab === 'supabase'}
          aria-controls="settings-tabpanel"
          tabIndex={tab === 'supabase' ? 0 : -1}
          onKeyDown={(e) => handleTabKeyDown(e, 3)}
          onClick={() => setTab('supabase')}
        >
          <Cloud size={14} aria-hidden="true" />
          Supabase & Gráficos
        </button>
      </div>

      <div
        id="settings-tabpanel"
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
        className="dialog-body fanya-scroll"
      >
        {feedback && (
          <div className="chip chip-success" role="status" style={{ alignSelf: 'flex-start', padding: '5px 10px' }}>
            {feedback}
          </div>
        )}

        {tab === 'multiplayer' && (
          <>
            <div className="info-callout">
              Dica: abra uma <strong>2ª aba do navegador</strong> nesta mesma sala para testar presença, movimento e Hot-Reload multiplayer ao vivo agora mesmo!
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
              <span className="chip">
                Sala atual: <strong className="mono">{roomId || 'offline'}</strong>
              </span>
              <span className={`chip ${transport === 'supabase' ? 'chip-success' : 'chip-cyan'}`}>
                {transport === 'supabase' ? 'Supabase Realtime' : 'BroadcastChannel Local'}
              </span>
              <span className="chip mono">{peers.length} conectado(s)</span>
            </div>

            <div className="two-col-form">
              <label className="field">
                <span className="field-label">Seu nome de criador</span>
                <input
                  type="text"
                  className="input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={32}
                />
              </label>
              <label className="field">
                <span className="field-label">ID da sala</span>
                <input
                  type="text"
                  className="input mono"
                  value={roomInput}
                  onChange={(e) => setRoomInput(e.target.value)}
                  placeholder="vale-prime"
                  maxLength={48}
                />
              </label>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  await onJoinRoom(roomInput, displayName);
                  showTempFeedback(`Conectado à sala "${roomInput || 'vale-prime'}".`);
                }}
              >
                <Users size={14} aria-hidden="true" />
                {roomId ? 'Trocar / Reconectar Sala' : 'Entrar na Sala'}
              </button>
              <button
                type="button"
                className="btn btn-teal"
                onClick={async () => {
                  const targetRoom = (roomInput.trim() || roomId || 'vale-prime').slice(0, 48);
                  const url = `${window.location.origin}/?room=${encodeURIComponent(targetRoom)}&play=1`;
                  try {
                    await navigator.clipboard.writeText(url);
                    showTempFeedback(`Link da sala copiado: ?room=${targetRoom}`);
                  } catch {
                    showTempFeedback(`Compartilhe: ${url}`);
                  }
                }}
              >
                <Link2 size={14} aria-hidden="true" />
                Copiar Link da Sala
              </button>
              {roomId && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={async () => {
                    await onLeaveRoom();
                    showTempFeedback('Você saiu da sala multiplayer.');
                  }}
                >
                  Sair da Sala
                </button>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <h2 className="studio-section-title">Participantes na Sala</h2>
              {peers.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                  Entre em uma sala para sincronizar sua posição e criações de IA com outros jogadores.
                </p>
              ) : (
                peers.map((peer) => (
                  <div key={peer.clientId} className="peer-row">
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        className="popover-dot"
                        style={{ background: peer.color, width: 10, height: 10 }}
                        aria-hidden="true"
                      />
                      <strong>{peer.displayName}</strong>
                      {peer.isSelf && <span className="chip chip-cyan">você</span>}
                    </span>
                    <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
                      {peer.possessedName}
                    </span>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {tab === 'ai' && (
          <>
            <div className="info-callout">
              Quando o <strong>Supabase compartilhado</strong> está ativo, você não precisa digitar chaves de IA — o servidor roteia via Edge Function automaticamente. Chaves próprias (BYOK) são opcionais abaixo.
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="chip">
                Modo ativo:{' '}
                <strong>
                  {openRouterActiveMode === 'byok'
                    ? 'BYOK (OpenRouter direto)'
                    : openRouterActiveMode === 'edge'
                      ? 'Edge Function Compartilhada'
                      : 'Sintetizador Local'}
                </strong>
              </span>
              <span className="chip">Zero eval • Zod clamping</span>
            </div>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="studio-section-title" style={{ margin: 0 }}>Presets de Modelos (Free / Fast)</h2>
                <button
                  type="button"
                  className="btn btn-teal"
                  style={{ minHeight: 36, padding: '4px 10px', fontSize: '0.74rem' }}
                  onClick={() => {
                    setOrchModel(DEFAULT_FREE_OPENROUTER_MODELS.orchestratorModel);
                    setFastModel(DEFAULT_FREE_OPENROUTER_MODELS.fastModel);
                    setVisionModel(DEFAULT_FREE_OPENROUTER_MODELS.visionModel);
                    setValidatorModel(DEFAULT_FREE_OPENROUTER_MODELS.validatorModel);
                    showTempFeedback('Stack Gratuito (Dez/2026) aplicado nos 4 papéis.');
                  }}
                >
                  <Sparkles size={13} aria-hidden="true" />
                  Aplicar Stack Gratuito (Dez/2026)
                </button>
              </div>
              <div className="studio-chip-grid">
                {OPENROUTER_MODEL_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`chip chip-btn${preset.free ? ' chip-success' : ''}`}
                    title={preset.note}
                    onClick={() => {
                      if (preset.recommendedRoles.includes('orchestrator')) setOrchModel(preset.id);
                      if (preset.recommendedRoles.includes('fast')) setFastModel(preset.id);
                      if (preset.recommendedRoles.includes('vision')) setVisionModel(preset.id);
                      if (preset.recommendedRoles.includes('validator')) setValidatorModel(preset.id);
                      showTempFeedback(`Preset aplicado: ${preset.label}`);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <p style={{ margin: '2px 0 0', fontSize: '0.7rem', color: 'var(--ink-muted)', lineHeight: 1.4 }}>
                Modelos <span className="mono">:free</span> têm limite padrão de 50 req/dia (ou 1.000/dia com US$ 10 em créditos). Se algum provedor gratuito retornar erro, verifique a opção de privacidade no painel do OpenRouter.
              </p>
            </section>

            <details className="md-details">
              <summary>Configuração Avançada / BYOK Opcional (API Key própria)</summary>
              <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label className="field">
                  <span className="field-label">OpenRouter API Key (salva apenas no IndexedDB local)</span>
                  <input
                    type="password"
                    className="input mono"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-or-v1-..."
                    autoComplete="off"
                  />
                </label>

                <label className="field">
                  <span className="field-label">Edge Function URL (opcional — substitui BYOK no browser)</span>
                  <input
                    type="url"
                    className="input mono"
                    value={edgeUrl}
                    onChange={(e) => setEdgeUrl(e.target.value)}
                    placeholder="https://seu-projeto.supabase.co/functions/v1/openrouter-orchestrator"
                  />
                </label>
              </div>
            </details>

            <div className="two-col-form">
              <label className="field">
                <span className="field-label">Modelo Orchestrator</span>
                <input
                  type="text"
                  className="input mono"
                  value={orchModel}
                  onChange={(e) => setOrchModel(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Modelo Fast</span>
                <input
                  type="text"
                  className="input mono"
                  value={fastModel}
                  onChange={(e) => setFastModel(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Modelo Vision (Multimodal)</span>
                <input
                  type="text"
                  className="input mono"
                  value={visionModel}
                  onChange={(e) => setVisionModel(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Modelo Validator (Contexto Zerado)</span>
                <input
                  type="text"
                  className="input mono"
                  value={validatorModel}
                  onChange={(e) => setValidatorModel(e.target.value)}
                />
              </label>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  await onSaveOpenRouter({
                    apiKey,
                    edgeFunctionUrl: edgeUrl,
                    orchestratorModel: orchModel,
                    fastModel,
                    visionModel,
                    validatorModel,
                  });
                  showTempFeedback('Configuração OpenRouter salva no IndexedDB.');
                }}
              >
                <Save size={14} aria-hidden="true" />
                Salvar IA
              </button>
              {onTestOpenRouter && (
                <button
                  type="button"
                  className="btn btn-teal"
                  disabled={testingAi}
                  onClick={async () => {
                    setTestingAi(true);
                    try {
                      const res = await onTestOpenRouter();
                      showTempFeedback(res.message);
                    } finally {
                      setTestingAi(false);
                    }
                  }}
                >
                  <Zap size={14} aria-hidden="true" />
                  {testingAi ? 'Testando...' : 'Testar IA'}
                </button>
              )}
              <button
                type="button"
                className="btn"
                onClick={() => {
                  onClearAiCache();
                  showTempFeedback('Cache semântico de IA limpo.');
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
                Limpar Cache
              </button>
            </div>
          </>
        )}

        {tab === 'supabase' && (
          <>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <span
                className={`chip ${
                  supabaseConnectionMode === 'env-shared'
                    ? 'chip-success'
                    : supabaseConnectionMode === 'custom'
                      ? 'chip-cyan'
                      : 'chip-amber'
                }`}
              >
                {supabaseConnectionMode === 'env-shared'
                  ? 'Supabase compartilhado conectado (sem precisar digitar chave)'
                  : supabaseConnectionMode === 'custom'
                    ? 'Supabase customizado'
                    : 'Modo offline local'}
              </span>
              <span className="chip mono">Storage: {storageMode}</span>
              <span className="chip mono">Render: {backend.toUpperCase()}</span>
            </div>

            <div className="info-callout">
              O projeto existente <span className="mono">fanya-mvp</span> é mantido intacto. Configure abaixo apenas se desejar apontar para um projeto Supabase dedicado à engine.
            </div>

            <label className="field">
              <span className="field-label">Supabase Project URL</span>
              <input
                type="url"
                className="input mono"
                value={supaUrlInput}
                onChange={(e) => setSupaUrlInput(e.target.value)}
                placeholder="https://xxxxx.supabase.co"
              />
            </label>

            <label className="field">
              <span className="field-label">Supabase Publishable Key (anon)</span>
              <input
                type="password"
                className="input mono"
                value={supaKeyInput}
                onChange={(e) => setSupaKeyInput(e.target.value)}
                placeholder="sb_publishable_..."
                autoComplete="off"
              />
            </label>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  await onSaveSupabase(supaUrlInput, supaKeyInput);
                  showTempFeedback('Configuração Supabase atualizada.');
                }}
              >
                <Save size={14} aria-hidden="true" />
                Salvar Supabase
              </button>

              {supabaseConfigured && !authUser && (
                <button
                  type="button"
                  className="btn btn-teal"
                  onClick={async () => {
                    const err = await onGoogleLogin();
                    if (err) showTempFeedback(err);
                  }}
                >
                  <LogIn size={14} aria-hidden="true" />
                  Entrar com Google
                </button>
              )}

              {authUser && (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={async () => {
                    await onLogout();
                    showTempFeedback('Sessão encerrada.');
                  }}
                >
                  <LogOut size={14} aria-hidden="true" />
                  Sair ({authUser.displayName})
                </button>
              )}
            </div>

            <section className="studio-section">
              <h2 className="studio-section-title">Gráficos & Áudio</h2>
              <div className="two-col-form">
                <label className="field">
                  <span className="field-label">Orçamento Gráfico</span>
                  <select
                    className="select"
                    value={qualityTierSetting}
                    onChange={(e) => onSetQualityTier(e.target.value as QualityTierSetting)}
                  >
                    <option value="auto">Auto (Adaptativo)</option>
                    <option value="desktop">Desktop (Alta Qualidade)</option>
                    <option value="mobile">Mobile (Leve / 60 FPS)</option>
                  </select>
                </label>

                <div className="field">
                  <span className="field-label">Efeitos Sonoros (Web Audio)</span>
                  <button type="button" className="btn" onClick={onToggleMute} style={{ width: '100%' }}>
                    {muted ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
                    {muted ? 'Áudio Silenciado' : 'Áudio Ativo'}
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
        {tab === 'controls' && (
          <>
            <div className="gamepad-status-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  className={`status-led${gamepadConnected ? ' status-led-on' : ''}`}
                  aria-hidden="true"
                />
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.86rem', color: '#f8fafc' }}>
                    {gamepadConnected ? (gamepadName || 'Controle conectado') : 'Nenhum controle detectado'}
                  </div>
                  <div style={{ fontSize: '0.73rem', color: 'var(--ink-muted)' }}>
                    {gamepadConnected
                      ? `Modo ativo agora: ${activeInputDevice === 'gamepad' ? 'Controle' : activeInputDevice === 'touch' ? 'Touch' : 'Teclado & Mouse'}`
                      : 'Conecte ou pressione qualquer botão do seu controle / Anbernic / Steam Deck.'}
                  </div>
                </div>
              </div>
              <span className={`chip ${gamepadConnected ? 'chip-success' : ''}`}>
                {gamepadConnected ? 'Online' : 'Standby'}
              </span>
            </div>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h2 className="studio-section-title">Preferência de Interface</h2>
              <div className="pref-cards-grid" role="group" aria-label="Modo de controle preferido">
                {(
                  [
                    { id: 'auto', label: 'Automático', desc: 'Detecta ao tocar ou apertar' },
                    { id: 'gamepad', label: 'Controle', desc: 'Anbernic, Deck, Xbox, PS' },
                    { id: 'touch', label: 'Touch', desc: 'Joystick e botões virtuais' },
                    { id: 'keyboard', label: 'Teclado', desc: 'WASD + Mouse no desktop' },
                  ] as const
                ).map((opt) => {
                  const active = inputPreference === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`pref-card${active ? ' pref-card-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => {
                        onSetInputPreference(opt.id);
                        showTempFeedback(`Modo de entrada: ${opt.label}.`);
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: '0.82rem' }}>
                        {opt.id === 'gamepad' ? (
                          <Gamepad2 size={14} aria-hidden="true" />
                        ) : opt.id === 'touch' ? (
                          <Smartphone size={14} aria-hidden="true" />
                        ) : opt.id === 'keyboard' ? (
                          <Keyboard size={14} aria-hidden="true" />
                        ) : (
                          <Sparkles size={14} aria-hidden="true" />
                        )}
                        {opt.label}
                      </span>
                      <span style={{ fontSize: '0.68rem', color: 'var(--ink-muted)' }}>
                        {opt.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <label className="rumble-toggle-row">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Vibrate size={16} color="#38bdf8" aria-hidden="true" />
                <span>
                  <strong style={{ display: 'block', fontSize: '0.82rem' }}>Vibração Háptica (Rumble)</strong>
                  <span style={{ fontSize: '0.7rem', color: 'var(--ink-muted)' }}>
                    Resposta tátil em impactos, combos elementais e viagem rápida.
                  </span>
                </span>
              </span>
              <input
                type="checkbox"
                className="fanya-switch"
                checked={rumbleEnabled}
                onChange={(e) => {
                  onSetRumbleEnabled(e.target.checked);
                  showTempFeedback(e.target.checked ? 'Vibração ativada.' : 'Vibração desativada.');
                }}
              />
            </label>

            <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h2 className="studio-section-title">Mapa de Botões (Handheld / Anbernic / Xbox / PS)</h2>
              <div className="controls-map-grid">
                {HANDHELD_BUTTON_MAP.map((entry) => (
                  <div key={entry.button} className="controls-map-row">
                    <span className="gamepad-badge controls-map-key">{entry.button}</span>
                    <span className="controls-map-desc">{entry.action}</span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </dialog>
  );
}
