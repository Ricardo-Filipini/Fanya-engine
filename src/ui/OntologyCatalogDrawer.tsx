import { useMemo, useState } from 'react';
import {
  Box,
  GitFork,
  Play,
  Plus,
  Search,
  X,
  Zap,
} from 'lucide-react';
import type { BlueprintEnvelope, BlueprintKind } from '../core/schemas';
import { useNativeModalDialog } from './dialogUtils';

export interface OntologyCatalogDrawerProps {
  open: boolean;
  blueprints: BlueprintEnvelope[];
  onClose: () => void;
  onPlayWorld: (worldId: string) => void;
  onSpawnBatch: (blueprintId: string, count: number) => number;
  onOpenStudio: (blueprintId: string) => void;
  onFork: (blueprintId: string) => void;
  onStartEvent: (eventId: string) => void;
}

type SourceFilter = 'all' | 'cc0' | 'community' | 'fork';

const LAYERS: Array<{ kind: BlueprintKind; label: string }> = [
  { kind: 'world', label: 'Mundos' },
  { kind: 'scenario', label: 'Cenários' },
  { kind: 'player', label: 'Players' },
  { kind: 'item', label: 'Itens & Veículos' },
  { kind: 'ability', label: 'Habilidades' },
  { kind: 'event', label: 'Eventos' },
];

const SOURCE_FILTERS: Array<{ id: SourceFilter; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'cc0', label: 'CC0' },
  { id: 'community', label: 'Comunidade' },
  { id: 'fork', label: 'Fork' },
];

const BATCH_COUNTS = [1, 3, 5] as const;

export function OntologyCatalogDrawer({
  open,
  blueprints,
  onClose,
  onPlayWorld,
  onSpawnBatch,
  onOpenStudio,
  onFork,
  onStartEvent,
}: OntologyCatalogDrawerProps) {
  const [activeLayer, setActiveLayer] = useState<BlueprintKind>('player');
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [batchCount, setBatchCount] = useState<number>(1);
  const [addedFeedback, setAddedFeedback] = useState<Record<string, number>>({});
  const dialogRef = useNativeModalDialog(open, onClose);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % LAYERS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + LAYERS.length) % LAYERS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = LAYERS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const targetLayer = LAYERS[nextIdx].kind;
    setActiveLayer(targetLayer);
    const btn = document.getElementById(`catalog-tab-${targetLayer}`);
    btn?.focus();
  };

  const byId = useMemo(() => {
    const map = new Map<string, BlueprintEnvelope>();
    for (const bp of blueprints) map.set(bp.id, bp);
    return map;
  }, [blueprints]);

  const forkCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const bp of blueprints) {
      if (bp.parentId) {
        counts.set(bp.parentId, (counts.get(bp.parentId) ?? 0) + 1);
      }
    }
    return counts;
  }, [blueprints]);

  const filtered = useMemo(() => {
    const q = query
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    return blueprints
      .filter((bp) => bp.kind === activeLayer)
      .filter((bp) => {
        if (sourceFilter === 'cc0') return bp.license === 'CC0';
        if (sourceFilter === 'fork') return Boolean(bp.parentId);
        if (sourceFilter === 'community') return bp.ownerId !== 'fanya-system';
        return true;
      })
      .filter((bp) => {
        if (!q) return true;
        const hay = `${bp.name} ${bp.description} ${bp.tags.join(' ')} ${bp.id}`
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
        return hay.includes(q);
      });
  }, [blueprints, activeLayer, query, sourceFilter]);

  return (
    <dialog
      ref={dialogRef}
      className="fanya-dialog"
      aria-labelledby="catalog-dialog-title"
      {...({ closedby: 'any' } as Record<string, unknown>)}
    >
      <div className="dialog-header">
        <div>
          <h1 id="catalog-dialog-title" className="dialog-title">
            Catálogo de 6 Camadas
          </h1>
          <p className="dialog-subtitle">
            Ontologia unificada com linhagem de forks: Mundo → Cenário → Player → Item → Habilidade → Evento.
          </p>
        </div>
        <form method="dialog" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="submit" className="btn btn-primary btn-sm">
            Voltar ao Jogo
          </button>
          <button type="submit" className="btn btn-icon btn-ghost" aria-label="Fechar catálogo">
            <X size={18} aria-hidden="true" />
          </button>
        </form>
      </div>

      <div className="dialog-tabs fanya-scroll" role="tablist" aria-label="Camadas da ontologia">
        {LAYERS.map((layer, idx) => {
          const count = blueprints.filter((b) => b.kind === layer.kind).length;
          const isSelected = activeLayer === layer.kind;
          return (
            <button
              key={layer.kind}
              id={`catalog-tab-${layer.kind}`}
              type="button"
              role="tab"
              className="dialog-tab"
              aria-selected={isSelected}
              aria-controls="catalog-tabpanel"
              tabIndex={isSelected ? 0 : -1}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              onClick={() => setActiveLayer(layer.kind)}
            >
              <span>{layer.label}</span>
              <span className="chip mono">{count}</span>
            </button>
          );
        })}
      </div>

      <div
        id="catalog-tabpanel"
        role="tabpanel"
        aria-labelledby={`catalog-tab-${activeLayer}`}
        className="dialog-body fanya-scroll"
      >
        <div className="catalog-toolbar">
          <label className="field" style={{ position: 'relative', flex: 1, minWidth: 180 }}>
            <span className="sr-only">Buscar no catálogo</span>
            <Search
              size={15}
              aria-hidden="true"
              style={{ position: 'absolute', left: 10, top: 11, color: 'var(--ink-dim)' }}
            />
            <input
              type="search"
              className="input"
              style={{ paddingLeft: 34 }}
              placeholder={`Buscar em ${LAYERS.find((l) => l.kind === activeLayer)?.label ?? 'catálogo'}...`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoFocus
            />
          </label>

          {(activeLayer === 'player' || activeLayer === 'item') && (
            <div className="catalog-batch-pills" role="group" aria-label="Quantidade ao invocar">
              <span style={{ fontSize: '0.7rem', color: 'var(--ink-muted)' }}>Lote:</span>
              {BATCH_COUNTS.map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  className="chip chip-btn mono"
                  aria-pressed={batchCount === cnt}
                  onClick={() => setBatchCount(cnt)}
                >
                  ×{cnt}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="studio-chip-grid" role="group" aria-label="Filtrar origem">
          {SOURCE_FILTERS.map((sf) => (
            <button
              key={sf.id}
              type="button"
              className="chip chip-btn"
              aria-pressed={sourceFilter === sf.id}
              onClick={() => setSourceFilter(sf.id)}
            >
              {sf.label}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <p style={{ color: 'var(--ink-muted)', margin: '8px 0' }}>
            Nenhum blueprint encontrado para "{query}".
          </p>
        ) : (
          <div className="dialog-grid">
            {filtered.map((bp) => {
              const parentName = bp.parentId ? byId.get(bp.parentId)?.name ?? bp.parentId : null;
              const childrenCount = forkCounts.get(bp.id) ?? 0;

              return (
                <article key={bp.id} className="catalog-card">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {bp.thumbnailUrl && (
                      <img src={bp.thumbnailUrl} alt={bp.name} className="catalog-card-thumb" />
                    )}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {bp.license === 'CC0' && (
                        <span className="chip chip-success mono">CC0</span>
                      )}
                      {bp.license === 'CC-BY' && (
                        <span className="chip chip-cyan mono">CC-BY</span>
                      )}
                      {bp.license === 'PROPRIETARY' && (
                        <span className="chip chip-amber mono">Local</span>
                      )}
                      {parentName && (
                        <span className="chip chip-amber">Fork de {parentName}</span>
                      )}
                      {childrenCount > 0 && (
                        <span className="chip chip-cyan mono">
                          {childrenCount} fork{childrenCount > 1 ? 's' : ''}
                        </span>
                      )}
                      {bp.glbStoragePath && (
                        <span className="chip mono">.GLB</span>
                      )}
                      {addedFeedback[bp.id] && (
                        <span className="chip chip-cyan mono">+{addedFeedback[bp.id]} adicionados!</span>
                      )}
                    </div>
                    <div>
                      <h2 className="catalog-card-title">{bp.name}</h2>
                      <p className="catalog-card-desc">{bp.description}</p>
                      {bp.attribution && (
                        <p style={{ margin: '3px 0 0', fontSize: '0.67rem', color: 'var(--ink-muted)' }}>
                          Crédito: {bp.attribution}
                        </p>
                      )}
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {bp.tags.slice(0, 4).map((t) => (
                        <span key={t} className="chip">{t}</span>
                      ))}
                    </div>
                  </div>

                  <div className="catalog-actions">
                    {bp.kind === 'world' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => {
                          onPlayWorld(bp.id);
                          onClose();
                        }}
                      >
                        <Play size={12} fill="currentColor" aria-hidden="true" />
                        Jogar
                      </button>
                    )}

                    {(bp.kind === 'player' || bp.kind === 'item') && (
                      <>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => {
                            // Keep catalog open so creators can spawn multiple assets smoothly!
                            const added = onSpawnBatch(bp.id, batchCount);
                            if (added > 0) {
                              setAddedFeedback((prev) => ({
                                ...prev,
                                [bp.id]: (prev[bp.id] ?? 0) + added,
                              }));
                            }
                          }}
                        >
                          <Plus size={12} aria-hidden="true" />
                          Invocar ×{batchCount}
                        </button>
                        <button
                          type="button"
                          className="btn btn-teal btn-sm"
                          onClick={() => {
                            onOpenStudio(bp.id);
                            onClose();
                          }}
                        >
                          <Box size={12} aria-hidden="true" />
                          Estúdio
                        </button>
                      </>
                    )}

                    {bp.kind === 'event' && (
                      <button
                        type="button"
                        className="btn btn-amber btn-sm"
                        onClick={() => {
                          onStartEvent(bp.id);
                          onClose();
                        }}
                      >
                        <Zap size={12} aria-hidden="true" />
                        Iniciar
                      </button>
                    )}

                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onFork(bp.id)}
                    >
                      <GitFork size={12} aria-hidden="true" />
                      Forkar
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </dialog>
  );
}
