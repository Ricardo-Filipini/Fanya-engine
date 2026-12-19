import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileCode2,
  Link2,
  Loader2,
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { AiJobTrace, AiProactiveSuggestion } from '../core/schemas';
import type { InputDeviceMode } from '../core/SignalBus';

export interface AiAttachmentDraft {
  id: string;
  name: string;
  type: string;
  textContent?: string;
  dataUrl?: string;
}

export interface AiCreatorBarProps {
  expanded: boolean;
  traceOpen: boolean;
  aiBusy: boolean;
  canRollback: boolean;
  jobs: readonly AiJobTrace[];
  proactiveSuggestion: AiProactiveSuggestion | null;
  activeInputDevice?: InputDeviceMode;
  onToggleExpanded: (next: boolean) => void;
  onToggleTrace: (next: boolean) => void;
  onSubmitPrompt: (prompt: string, attachments: AiAttachmentDraft[]) => void;
  onImportGlb: (file: File) => void;
  onRollback: () => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const QUICK_CHIPS: Array<{ label: string; prompt: string }> = [
  { label: 'Cavaleiro de Gelo + Lobo', prompt: 'crie um cavaleiro de gelo com montaria lobo gigante' },
  { label: 'Pôr do Sol', prompt: 'mude o clima para pôr do sol dourado' },
  { label: 'Tempestade Elétrica', prompt: 'mude o clima para tempestade elétrica' },
  { label: 'Dragão Elétrico', prompt: 'crie um dragão elétrico voador' },
  { label: 'Magia de Raio', prompt: 'crie uma magia de raio em cadeia poderosa' },
];

export function AiCreatorBar({
  expanded,
  traceOpen,
  aiBusy,
  canRollback,
  jobs,
  proactiveSuggestion,
  activeInputDevice = 'keyboard',
  onToggleExpanded,
  onToggleTrace,
  onSubmitPrompt,
  onImportGlb,
  onRollback,
}: AiCreatorBarProps) {
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<AiAttachmentDraft[]>([]);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlValue, setUrlValue] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const recogRef = useRef<SpeechRecognitionLike | null>(null);

  const speechSupported = getSpeechCtor() !== null;
  const activeTrace =
    (selectedJobId ? jobs.find((j) => j.id === selectedJobId) : undefined) ?? jobs[0] ?? null;

  useEffect(() => {
    if (expanded) {
      inputRef.current?.focus();
    }
  }, [expanded]);

  useEffect(() => {
    return () => {
      try {
        recogRef.current?.stop();
      } catch {
        // Ignore cleanup stop errors
      }
    };
  }, []);

  const toggleVoice = () => {
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      setVoiceStatus('Seu navegador não suporta ditado por voz. Use texto.');
      return;
    }

    if (listening && recogRef.current) {
      try {
        recogRef.current.stop();
      } catch {
        // Ignore
      }
      setListening(false);
      setVoiceStatus(null);
      return;
    }

    try {
      const recog = new Ctor();
      recog.lang = 'pt-BR';
      recog.interimResults = true;
      recog.continuous = false;
      const baseText = prompt.trim();

      recog.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0]?.transcript ?? '';
        }
        const merged = [baseText, transcript.trim()].filter(Boolean).join(' ');
        setPrompt(merged);
      };

      recog.onerror = () => {
        setListening(false);
        setVoiceStatus('Não foi possível acessar o microfone. Verifique a permissão.');
      };

      recog.onend = () => {
        setListening(false);
      };

      recogRef.current = recog;
      setVoiceStatus('Ouvindo em PT-BR… clique novamente para parar.');
      setListening(true);
      recog.start();
    } catch {
      setListening(false);
      setVoiceStatus('Reconhecimento de voz indisponível neste dispositivo.');
    }
  };

  const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

  const handleFiles = (files: FileList | null) => {
    if (!files) return;
    let remaining = Math.max(0, 4 - attachments.length);
    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.glb') || lower.endsWith('.gltf')) {
        onImportGlb(file);
        continue;
      }

      if (remaining <= 0) {
        setVoiceStatus('Limite máximo de 4 anexos por pedido.');
        break;
      }

      if (file.type.startsWith('image/')) {
        if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
          setVoiceStatus(`Formato de imagem não suportado (${file.type}). Use PNG, JPEG ou WebP.`);
          continue;
        }
        if (file.size > 4 * 1024 * 1024) {
          setVoiceStatus(`Imagem "${file.name}" excede 4 MB. Use uma imagem menor.`);
          continue;
        }
        remaining -= 1;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : undefined;
          if (!dataUrl) return;
          setAttachments((prev) =>
            prev.length >= 4
              ? prev
              : [
                  ...prev,
                  {
                    id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    name: file.name,
                    type: file.type,
                    dataUrl,
                  },
                ],
          );
        };
        reader.readAsDataURL(file);
        continue;
      }

      if (file.size > 256 * 1024) {
        setVoiceStatus(`Arquivo "${file.name}" excede 256 KB para anexo de texto.`);
        continue;
      }
      remaining -= 1;
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result.slice(0, 6000) : '';
        setAttachments((prev) =>
          prev.length >= 4
            ? prev
            : [
                ...prev,
                {
                  id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  name: file.name,
                  type: file.type || 'text/plain',
                  textContent: text,
                },
              ],
        );
      };
      reader.readAsText(file);
    }
  };

  const addUrlAttachment = () => {
    const clean = urlValue.trim();
    if (!clean) return;
    if (!/^https?:\/\//i.test(clean)) {
      setVoiceStatus('Informe uma URL iniciando com https:// ou http://.');
      return;
    }
    if (attachments.length >= 4) {
      setVoiceStatus('Limite máximo de 4 anexos por pedido.');
      return;
    }
    setAttachments((prev) => [
      ...prev,
      {
        id: `url_${Date.now()}`,
        name: clean.replace(/^https?:\/\//i, '').slice(0, 28) || 'Link',
        type: 'url',
        textContent: clean,
      },
    ]);
    setUrlValue('');
    setShowUrlInput(false);
  };

  const submitText = (overridePrompt?: string) => {
    const text = (overridePrompt ?? prompt).trim();
    if (!text) return;
    if (overridePrompt) {
      // Clear staged attachments so old images never leak into quick prompt chips
      setAttachments([]);
      onSubmitPrompt(text, []);
    } else {
      onSubmitPrompt(text, attachments);
      setPrompt('');
      setAttachments([]);
    }
    setVoiceStatus(null);
  };

  if (!expanded) {
    return (
      <div className="ai-bar-wrap">
        <button
          type="button"
          className="ai-trigger-pill"
          onClick={() => onToggleExpanded(true)}
          aria-expanded="false"
        >
          {aiBusy ? (
            <Loader2 size={15} className="spin-icon" aria-hidden="true" />
          ) : (
            <Sparkles size={15} aria-hidden="true" style={{ color: 'var(--accent-cyan)' }} />
          )}
          <span>{aiBusy ? 'IA gerando em background…' : 'Criar com IA'}</span>
          {activeInputDevice === 'gamepad' && <span className="gamepad-badge">↑</span>}
          {activeInputDevice === 'keyboard' && <span className="kbd-badge">/</span>}
        </button>
      </div>
    );
  }

  return (
    <div className="ai-bar-wrap">
      <section className="ai-composer glass-strong" aria-label="Criador com IA multimodal">
        <div className="ai-composer-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={14} aria-hidden="true" style={{ color: 'var(--accent-cyan)' }} />
            <strong className="display-font" style={{ fontSize: '0.82rem' }}>
              Criador IA Ao Vivo
            </strong>
            {aiBusy && (
              <span className="chip chip-amber">
                <span className="spin-dot" aria-hidden="true" />
                Background
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => onToggleTrace(!traceOpen)}
              aria-expanded={traceOpen}
            >
              <span>Trace{jobs.length > 0 ? ` (${jobs.length})` : ''}</span>
              {traceOpen ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronUp size={13} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="btn btn-icon btn-sm btn-ghost"
              onClick={() => onToggleExpanded(false)}
              aria-label="Recolher barra de IA"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Proactive Suggestion + 1-click Prompt Chips */}
        <div className="ai-chips-row fanya-scroll" role="region" aria-label="Sugestões rápidas de IA">
          {proactiveSuggestion && (
            <button
              type="button"
              className="chip chip-amber chip-btn"
              onClick={() => submitText(proactiveSuggestion.prompt)}
              title={proactiveSuggestion.reason}
            >
              <Sparkles size={11} aria-hidden="true" />
              {proactiveSuggestion.label}
            </button>
          )}
          {QUICK_CHIPS.map((c) => (
            <button
              key={c.label}
              type="button"
              className="chip chip-btn"
              onClick={() => submitText(c.prompt)}
            >
              {c.label}
            </button>
          ))}
        </div>

        {/* Multimodal Attachment Chips */}
        {attachments.length > 0 && (
          <div className="ai-attachments-row">
            {attachments.map((att) => (
              <span key={att.id} className="att-chip">
                {att.dataUrl ? (
                  <img src={att.dataUrl} alt={att.name} className="att-thumb" />
                ) : att.type === 'url' ? (
                  <Link2 size={13} aria-hidden="true" />
                ) : (
                  <FileCode2 size={13} aria-hidden="true" />
                )}
                <span style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {att.name}
                </span>
                <button
                  type="button"
                  className="att-remove"
                  aria-label={`Remover anexo ${att.name}`}
                  onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Inline URL Input */}
        {showUrlInput && (
          <div className="ai-url-row">
            <input
              type="url"
              className="input"
              placeholder="https://exemplo.com/referencia"
              value={urlValue}
              onChange={(e) => setUrlValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addUrlAttachment();
                }
              }}
            />
            <button type="button" className="btn btn-sm btn-teal" onClick={addUrlAttachment}>
              Anexar
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowUrlInput(false)}>
              Fechar
            </button>
          </div>
        )}

        {/* Main Prompt Row */}
        <form
          className="ai-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            submitText();
          }}
        >
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => fileRef.current?.click()}
            title="Anexar imagem, .GLB, .json, .md ou .txt"
            aria-label="Anexar arquivo multimodal"
          >
            <Plus size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            onClick={() => setShowUrlInput((s) => !s)}
            title="Adicionar URL de referência"
            aria-label="Adicionar URL"
          >
            <Link2 size={15} aria-hidden="true" />
          </button>
          <input
            ref={fileRef}
            type="file"
            multiple
            accept="image/*,.glb,.gltf,.json,.md,.txt"
            className="sr-only"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.currentTarget.value = '';
            }}
          />

          <input
            ref={inputRef}
            type="text"
            className="ai-prompt-input"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ex: crie um cavaleiro de gelo com montaria lobo gigante e um evento de chefe por 2 minutos"
            aria-label="Comando para a IA"
          />

          <button
            type="button"
            className={`btn btn-icon${listening ? ' ai-mic-active' : ''}`}
            onClick={toggleVoice}
            aria-pressed={listening}
            aria-label={listening ? 'Parar ditado por voz' : 'Ditar comando por voz'}
            title={
              speechSupported
                ? listening
                  ? 'Parar microfone'
                  : 'Falar comando (PT-BR)'
                : 'Ditagem de voz indisponível neste navegador'
            }
          >
            {listening ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
          </button>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={!prompt.trim()}
          >
            <Send size={14} aria-hidden="true" />
            <span className="topbar-desktop-only">Enviar</span>
          </button>
        </form>

        {voiceStatus && (
          <div style={{ fontSize: '0.7rem', color: 'var(--accent-cyan)' }} role="status">
            {voiceStatus}
          </div>
        )}

        {/* Expandable Multi-Agent Trace Drawer */}
        {traceOpen && (
          <div className="ai-trace-panel fanya-scroll" aria-label="Trace multiagente">
            {jobs.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
                Envie um comando acima para inspecionar o Orquestrador, Harness Skills, Subagentes e o Validador Independente.
              </p>
            ) : (
              <>
                {jobs.length > 1 && (
                  <select
                    className="select"
                    aria-label="Selecionar execução de IA"
                    value={activeTrace?.id ?? ''}
                    onChange={(e) => setSelectedJobId(e.target.value)}
                  >
                    {jobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        [{j.mode}] {j.prompt.slice(0, 56)} ({j.status})
                      </option>
                    ))}
                  </select>
                )}

                {activeTrace && (
                  <>
                    <div className="trace-meta-row">
                      <span className="chip chip-cyan mono">{activeTrace.mode}</span>
                      <span className="chip mono">{activeTrace.provider}</span>
                      {activeTrace.validatorScore !== undefined && (
                        <span className={`chip mono${activeTrace.validatorScore >= 3.5 ? ' chip-success' : ' chip-danger'}`}>
                          Validador {activeTrace.validatorScore.toFixed(1)}/5
                        </span>
                      )}
                      {activeTrace.forkedFromId && (
                        <span className="chip chip-amber mono">Fork: {activeTrace.forkedFromId}</span>
                      )}
                      {canRollback && (
                        <button type="button" className="btn btn-sm" onClick={onRollback}>
                          <RotateCcw size={12} aria-hidden="true" />
                          Desfazer (Rollback)
                        </button>
                      )}
                    </div>

                    {(activeTrace.usedSkills.length > 0 || activeTrace.usedOkf.length > 0) && (
                      <div className="trace-meta-row">
                        {activeTrace.usedSkills.map((sk) => (
                          <span key={sk} className="chip mono">
                            SKILL: {sk}
                          </span>
                        ))}
                        {activeTrace.usedOkf.map((okf) => (
                          <span key={okf} className="chip mono">
                            OKF: {okf}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="trace-timeline">
                      {activeTrace.steps.map((step, i) => (
                        <div key={`${activeTrace.id}_${i}`} className="trace-step">
                          <span aria-hidden="true" style={{ marginTop: 2 }}>
                            {step.status === 'ok' ? (
                              <CheckCircle2 size={13} color="#34d399" />
                            ) : step.status === 'warning' ? (
                              <AlertTriangle size={13} color="#f59e0b" />
                            ) : step.status === 'rejected' ? (
                              <XCircle size={13} color="#fb7185" />
                            ) : (
                              <Loader2 size={13} className="spin-icon" color="#38bdf8" />
                            )}
                          </span>
                          <div>
                            <span className="trace-step-agent">{step.agent}</span>
                            <span>{step.summary}</span>
                            {step.detail && <div className="trace-step-detail">{step.detail}</div>}
                          </div>
                          <span className="mono" style={{ color: 'var(--ink-dim)', fontSize: '0.66rem' }}>
                            {step.durationMs}ms
                          </span>
                        </div>
                      ))}
                    </div>

                    {activeTrace.resultSummary && (
                      <div style={{ fontSize: '0.73rem', color: '#a7f3d0' }}>
                        {activeTrace.resultSummary}
                      </div>
                    )}
                    {activeTrace.error && (
                      <div style={{ fontSize: '0.73rem', color: '#fda4af' }}>
                        {activeTrace.error}
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
