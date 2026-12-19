import { useState } from 'react';
import { Cpu, Loader2, Sparkles, X } from 'lucide-react';
import type { OkfNodeRecord, SkillRecord } from '../core/schemas';
import { useNativeModalDialog } from './dialogUtils';

export interface HarnessRsiDrawerProps {
  open: boolean;
  skills: SkillRecord[];
  okfNodes: OkfNodeRecord[];
  onClose: () => void;
  onEvolveSkill: (feedback: string, targetSkillId?: string) => Promise<SkillRecord | null>;
}

export function HarnessRsiDrawer({
  open,
  skills,
  okfNodes,
  onClose,
  onEvolveSkill,
}: HarnessRsiDrawerProps) {
  const [targetSkillId, setTargetSkillId] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const dialogRef = useNativeModalDialog(open, onClose);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = feedback.trim();
    if (!clean || busy) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const updated = await onEvolveSkill(clean, targetSkillId || undefined);
      if (updated) {
        setStatusMsg({
          kind: 'ok',
          text: `Skill "${updated.name}" evoluída para v${updated.version} e validada!`,
        });
        setFeedback('');
      } else {
        setStatusMsg({
          kind: 'err',
          text: 'Proposta RSI rejeitada pelo Validador Independente.',
        });
      }
    } catch {
      setStatusMsg({ kind: 'err', text: 'Erro ao executar autoevolução RSI.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="fanya-dialog"
      aria-labelledby="harness-dialog-title"
      {...({ closedby: 'any' } as Record<string, unknown>)}
    >
      <div className="dialog-header">
        <div>
          <h1 id="harness-dialog-title" className="dialog-title">
            Harness Skills & Autoevolução (RSI)
          </h1>
          <p className="dialog-subtitle">
            Skills modulares (<span className="mono">SKILL.md</span>) e invariantes OKF carregados sob demanda pelo Orquestrador.
          </p>
        </div>
        <form method="dialog">
          <button type="submit" className="btn btn-icon btn-ghost" aria-label="Fechar Skills e RSI">
            <X size={18} aria-hidden="true" />
          </button>
        </form>
      </div>

      <div className="dialog-body fanya-scroll">
        {/* RSI Evolution Form */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: 12,
            borderRadius: 'var(--radius-md)',
            background: 'rgba(2, 92, 117, 0.14)',
            border: '1px solid rgba(56, 189, 248, 0.25)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={15} color="#38bdf8" aria-hidden="true" />
            <strong className="display-font" style={{ fontSize: '0.9rem' }}>
              Evoluir Skill (RSI)
            </strong>
          </div>

          <label className="field">
            <span className="field-label">Skill alvo</span>
            <select
              className="select"
              value={targetSkillId}
              onChange={(e) => setTargetSkillId(e.target.value)}
            >
              <option value="">Detectar automaticamente pelo feedback</option>
              {skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (v{s.version} • {s.category})
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field-label">Feedback ou nova diretriz</span>
            <textarea
              className="textarea"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              placeholder="Ex: Quando criar orcs, mantenha altura entre 1.2 e 1.6 e machado pesado"
              autoFocus
            />
          </label>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
              Passa pelo <span className="mono">RsiCuratorAgent</span> + Validador Independente (contexto zerado).
            </span>
            <button type="submit" className="btn btn-primary" disabled={busy || !feedback.trim()}>
              {busy ? (
                <>
                  <Loader2 size={14} className="spin-icon" aria-hidden="true" />
                  Evoluindo…
                </>
              ) : (
                <>
                  <Cpu size={14} aria-hidden="true" />
                  Evoluir Skill
                </>
              )}
            </button>
          </div>

          {statusMsg && (
            <div
              role="status"
              className={`chip ${statusMsg.kind === 'ok' ? 'chip-success' : 'chip-danger'}`}
              style={{ alignSelf: 'flex-start', padding: '5px 10px' }}
            >
              {statusMsg.text}
            </div>
          )}
        </form>

        {/* Active Skills */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="studio-section-title">Skills Ativas ({skills.length})</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {skills.map((skill) => (
              <article key={skill.id} className="catalog-card" style={{ gap: 8 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <h3 className="catalog-card-title">{skill.name}</h3>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    <span className="chip chip-cyan mono">v{skill.version}</span>
                    <span className="chip">{skill.category}</span>
                    <span className={`chip ${skill.source === 'rsi' ? 'chip-amber' : ''}`}>
                      {skill.source}
                    </span>
                    <span className="chip chip-success mono">
                      ★ {skill.qualityScore.toFixed(1)}
                    </span>
                  </div>
                </div>
                {skill.triggers.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    {skill.triggers.slice(0, 8).map((t) => (
                      <span key={t} className="chip mono">
                        {t}
                      </span>
                    ))}
                  </div>
                )}
                <details className="md-details">
                  <summary>Ver instruções SKILL.md</summary>
                  <pre className="md-pre fanya-scroll">{skill.contentMd}</pre>
                </details>
              </article>
            ))}
          </div>
        </section>

        {/* OKF Knowledge Nodes */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 className="studio-section-title">Nós OKF ({okfNodes.length})</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {okfNodes.map((node) => (
              <article key={node.id} className="catalog-card" style={{ gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <h3 className="catalog-card-title mono" style={{ fontSize: '0.84rem' }}>
                    {node.title}
                  </h3>
                  <span className="chip mono">v{node.version}</span>
                </div>
                <details className="md-details">
                  <summary>Ver conteúdo OKF</summary>
                  <pre className="md-pre fanya-scroll">{node.contentMd}</pre>
                </details>
              </article>
            ))}
          </div>
        </section>
      </div>
    </dialog>
  );
}
