import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  LogIn,
  LogOut,
  Save,
  Sparkles,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { OpenRouterConfig } from '../ai/providers/OpenRouterClient';
import type { AuthUserSummary } from '../backend/SupabaseService';
import type { MultiplayerPeer } from '../core/schemas';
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
  onClearAiCache: () => void;

  // Supabase & Graphics
  supabaseUrl: string;
  supabaseKey: string;
  supabaseConfigured: boolean;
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
}

type SettingsTab = 'multiplayer' | 'ai' | 'supabase';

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
  onClearAiCache,
  supabaseUrl,
  supabaseKey,
  supabaseConfigured,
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
}: MultiplayerSettingsDialogProps) {
  const [tab, setTab] = useState<SettingsTab>('multiplayer');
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
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dialogRef = useNativeModalDialog(open, onClose);
  const TAB_ORDER: SettingsTab[] = ['multiplayer', 'ai', 'supabase'];

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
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
  }, [open, roomId, openRouterConfig, supabaseUrl, supabaseKey]);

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

      <div className="dialog-tabs" role="tablist" aria-label="Abas de configurações">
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
          id="settings-tab-ai"
          type="button"
          role="tab"
          className="dialog-tab"
          aria-selected={tab === 'ai'}
          aria-controls="settings-tabpanel"
          tabIndex={tab === 'ai' ? 0 : -1}
          onKeyDown={(e) => handleTabKeyDown(e, 1)}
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
          onKeyDown={(e) => handleTabKeyDown(e, 2)}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span className="chip">
                Modo ativo:{' '}
                <strong>
                  {openRouterActiveMode === 'byok'
                    ? 'BYOK (OpenRouter direto)'
                    : openRouterActiveMode === 'edge'
                      ? 'Edge Function Proxy'
                      : 'Sintetizador Local'}
                </strong>
              </span>
              <span className="chip">Zero eval • Zod clamping</span>
            </div>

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
            <div className="info-callout">
              O projeto existente <span className="mono">fanya-mvp</span> é mantido intacto. Configure abaixo apenas se desejar apontar para um projeto Supabase dedicado à engine.
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <span className={`chip ${supabaseConfigured ? 'chip-success' : 'chip-cyan'}`}>
                {supabaseConfigured ? 'Supabase Conectado' : 'Local-First Ativo'}
              </span>
              <span className="chip mono">Storage: {storageMode}</span>
              <span className="chip mono">Render: {backend.toUpperCase()}</span>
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
      </div>
    </dialog>
  );
}
