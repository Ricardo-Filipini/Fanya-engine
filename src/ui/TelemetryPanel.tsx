import { Activity, Download, Trash2, X } from 'lucide-react';
import type { SignalLogEntry } from '../core/SignalBus';
import type { EngineHudState } from '../engine/GameEngine';

export interface TelemetryPanelProps {
  hud: EngineHudState;
  frameTimeMs: number;
  signalHistory: readonly SignalLogEntry[];
  studioOpen: boolean;
  onClearSignals: () => void;
  onExportTelemetry: () => void;
  onClose: () => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export function TelemetryPanel({
  hud,
  frameTimeMs,
  signalHistory,
  studioOpen,
  onClearSignals,
  onExportTelemetry,
  onClose,
}: TelemetryPanelProps) {
  const decision = hud.lastDecision;
  const maxScore = decision
    ? Math.max(0.01, ...decision.scores.map((s) => s.score))
    : 1;

  return (
    <aside
      className={`telemetry-panel glass-strong fanya-scroll${studioOpen ? ' telemetry-panel-shifted' : ''}`}
      aria-label="Painel de telemetria em tempo real"
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Activity size={14} color="#38bdf8" aria-hidden="true" />
          <h2 className="display-font" style={{ margin: 0, fontSize: '0.86rem', fontWeight: 700 }}>
            Telemetria & SignalBus
          </h2>
        </div>
        <button
          type="button"
          className="btn btn-icon btn-sm btn-ghost"
          onClick={onClose}
          aria-label="Fechar telemetria"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      {/* Metrics Grid */}
      <div className="metric-grid">
        <div className="metric-cell">
          <div className="metric-label">FPS</div>
          <div className="metric-value" style={{ color: hud.fps >= 50 ? '#34d399' : hud.fps >= 30 ? '#fbbf24' : '#fb7185' }}>
            {hud.fps}
          </div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Frame ms</div>
          <div className="metric-value">{frameTimeMs.toFixed(1)}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Draw Calls</div>
          <div className="metric-value">{hud.drawCalls}</div>
        </div>
        <div className="metric-cell">
          <div className="metric-label">Triângulos</div>
          <div className="metric-value">{(hud.triangles / 1000).toFixed(1)}k</div>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        <span className="chip chip-cyan mono">{hud.backend.toUpperCase()}</span>
        <span className="chip mono">{hud.qualityTier}</span>
        <span className="chip mono">{hud.entityCount} ent.</span>
        <span className={`chip mono ${hud.usingDecisionWorker ? 'chip-success' : 'chip-amber'}`}>
          {hud.usingDecisionWorker ? 'Worker Ativo' : 'Worker Fallback'}
        </span>
      </div>

      {/* Tier 2 Utility AI Bar Chart */}
      <section className="studio-section" aria-label="Tier 2 Utility AI">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 className="studio-section-title">Tier 2 Utility AI</h3>
          {decision && (
            <span className="mono" style={{ fontSize: '0.66rem', color: 'var(--ink-dim)' }}>
              {decision.latencyMs.toFixed(2)}ms
            </span>
          )}
        </div>

        {decision ? (
          <>
            <div style={{ fontSize: '0.72rem', color: 'var(--ink-secondary)' }}>
              <strong>{decision.entityName}</strong>{' '}
              <span className="mono" style={{ color: 'var(--ink-dim)' }}>
                ({decision.archetype})
              </span>
            </div>
            <div className="utility-bars">
              {decision.scores.map((item) => {
                const pct = Math.max(4, Math.min(100, (item.score / maxScore) * 100));
                const isBest = item.action === decision.selectedAction;
                return (
                  <div key={item.action} className="utility-row mono">
                    <span
                      style={{
                        color: isBest ? '#f8fafc' : 'var(--ink-muted)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={item.action}
                    >
                      {item.action}
                    </span>
                    <div className="utility-track">
                      <div
                        className={`utility-fill${isBest ? ' utility-fill-best' : ''}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span style={{ textAlign: 'right', color: isBest ? '#38bdf8' : 'var(--ink-muted)' }}>
                      {item.score.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <p style={{ margin: 0, fontSize: '0.72rem', color: 'var(--ink-muted)' }}>
            Aguardando primeira decisão autônoma de NPC/Mob...
          </p>
        )}
      </section>

      {/* Live SignalBus Feed */}
      <section className="studio-section" aria-label="Feed do SignalBus">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h3 className="studio-section-title">SignalBus ({signalHistory.length})</h3>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={onClearSignals}
            title="Limpar logs"
          >
            <Trash2 size={12} aria-hidden="true" />
            Limpar
          </button>
        </div>

        <div className="signal-feed fanya-scroll">
          {signalHistory.length === 0 ? (
            <div style={{ color: 'var(--ink-dim)' }}>Sem sinais recentes.</div>
          ) : (
            signalHistory
              .slice(-28)
              .reverse()
              .map((entry) => (
                <div key={entry.id} className="signal-row">
                  <span className="signal-time">{formatTime(entry.timestamp)}</span>
                  <span>{entry.summary}</span>
                </div>
              ))
          )}
        </div>
      </section>
      <button
        type="button"
        className="btn btn-sm btn-teal"
        style={{ width: '100%' }}
        onClick={onExportTelemetry}
      >
        <Download size={13} aria-hidden="true" />
        Exportar Telemetria (.json)
      </button>
    </aside>
  );
}
