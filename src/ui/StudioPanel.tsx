import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  GitFork,
  Plus,
  Upload,
} from 'lucide-react';
import type {
  AnimationState,
  BlueprintEnvelope,
  ElementType,
  GlbImportReport,
  ItemBlueprint,
  PbrMaterialSpec,
  PlayerBlueprint,
} from '../core/schemas';
import { formatBytes, sliderVars } from './dialogUtils';
import { ANIM_LABEL, ELEMENT_UI, SOCKET_LABEL } from './icons';

export interface StudioPanelProps {
  blueprints: BlueprintEnvelope[];
  selectedBlueprintId: string | null;
  lastGlbReport: GlbImportReport | null;
  onSelectBlueprint: (id: string) => void;
  onUpdateMaterial: (patch: Partial<PbrMaterialSpec>, scale: number, aura: ElementType | null) => void;
  onSetAnimation: (state: AnimationState) => void;
  onImportGlb: (file: File) => void;
  onForkAndSave: (
    newName: string,
    patch: Partial<PbrMaterialSpec>,
    scale: number,
    aura: ElementType | null,
    equipItemId?: string,
  ) => void;
  onSpawnInWorld: (id: string) => void;
  onBackToPlay: () => void;
}

const AURA_OPTIONS: Array<ElementType | null> = [
  null,
  'fire',
  'ice',
  'lightning',
  'solar',
  'water',
  'arcane',
  'shadow',
];

const ANIM_OPTIONS: AnimationState[] = [
  'idle',
  'walk',
  'run',
  'primary_attack',
  'fly',
  'gallop',
  'hit_react',
];

export function StudioPanel({
  blueprints,
  selectedBlueprintId,
  lastGlbReport,
  onSelectBlueprint,
  onUpdateMaterial,
  onSetAnimation,
  onImportGlb,
  onForkAndSave,
  onSpawnInWorld,
  onBackToPlay,
}: StudioPanelProps) {
  const playerBps = blueprints.filter((b) => b.kind === 'player');
  const itemBps = blueprints.filter((b) => b.kind === 'item');
  const equippableItems = itemBps.filter((b) => {
    const p = b.payload as unknown as ItemBlueprint;
    return p.itemType === 'weapon' || p.itemType === 'armor' || p.itemType === 'cape';
  });

  const activeEnv = blueprints.find((b) => b.id === selectedBlueprintId) ?? playerBps[0] ?? itemBps[0] ?? null;

  const [forkName, setForkName] = useState('');
  const [albedo, setAlbedo] = useState('#94a3b8');
  const [secondaryColor, setSecondaryColor] = useState('#1e293b');
  const [accentColor, setAccentColor] = useState('#38bdf8');
  const [emissiveHex, setEmissiveHex] = useState('#000000');
  const [metalness, setMetalness] = useState(0.5);
  const [roughness, setRoughness] = useState(0.4);
  const [clearcoat, setClearcoat] = useState(0.3);
  const [emissiveIntensity, setEmissiveIntensity] = useState(0.6);
  const [scale, setScale] = useState(1.0);
  const [aura, setAura] = useState<ElementType | null>(null);
  const [equipItemId, setEquipItemId] = useState('');
  const [activeAnim, setActiveAnim] = useState<AnimationState>('idle');
  const [dragOver, setDragOver] = useState(false);

  const fileRef = useRef<HTMLInputElement | null>(null);

  const isItemKind = activeEnv?.kind === 'item';
  const scaleMin = isItemKind ? 0.1 : 0.4;
  const scaleMax = isItemKind ? 25.0 : 6.0;
  const scaleStep = isItemKind ? 0.1 : 0.05;

  // Sync sliders when selected blueprint changes
  useEffect(() => {
    if (!activeEnv) return;
    const payload = activeEnv.payload as unknown as Partial<PlayerBlueprint & ItemBlueprint>;
    const mat = payload.material;
    const nextMin = activeEnv.kind === 'item' ? 0.1 : 0.4;
    const nextMax = activeEnv.kind === 'item' ? 25.0 : 6.0;
    setForkName(`${activeEnv.name} (Fork)`);
    if (mat) {
      setAlbedo(mat.albedo ?? '#94a3b8');
      setSecondaryColor(mat.secondaryColor ?? '#1e293b');
      setAccentColor(mat.accentColor ?? '#38bdf8');
      setEmissiveHex(mat.emissive ?? '#000000');
      setMetalness(mat.metalness ?? 0.45);
      setRoughness(mat.roughness ?? 0.45);
      setClearcoat(mat.clearcoat ?? 0.25);
      setEmissiveIntensity(mat.emissiveIntensity ?? 0.4);
    }
    setScale(Math.max(nextMin, Math.min(nextMax, payload.scale ?? 1.0)));
    setAura((payload.auraElement as ElementType | undefined) ?? null);
    setEquipItemId(payload.equippedItemIds?.[0] ?? '');
  }, [activeEnv?.id]);

  const emitMaterialPatch = (overrides?: Partial<{
    albedo: string;
    secondaryColor: string;
    accentColor: string;
    emissiveHex: string;
    metalness: number;
    roughness: number;
    clearcoat: number;
    emissiveIntensity: number;
    scale: number;
    aura: ElementType | null;
  }>) => {
    const nextAlbedo = overrides?.albedo ?? albedo;
    const nextSec = overrides?.secondaryColor ?? secondaryColor;
    const nextAcc = overrides?.accentColor ?? accentColor;
    const nextEmiHex = overrides?.emissiveHex ?? emissiveHex;
    const nextMet = overrides?.metalness ?? metalness;
    const nextRou = overrides?.roughness ?? roughness;
    const nextClr = overrides?.clearcoat ?? clearcoat;
    const nextEmi = overrides?.emissiveIntensity ?? emissiveIntensity;
    const nextScale = overrides?.scale ?? scale;
    const nextAura =
      overrides && Object.prototype.hasOwnProperty.call(overrides, 'aura')
        ? (overrides.aura ?? null)
        : aura;

    onUpdateMaterial(
      {
        albedo: nextAlbedo,
        secondaryColor: nextSec,
        accentColor: nextAcc,
        emissive: nextEmiHex,
        metalness: nextMet,
        roughness: nextRou,
        clearcoat: nextClr,
        emissiveIntensity: nextEmi,
      },
      nextScale,
      nextAura,
    );
  };

  return (
    <>
      <div className="studio-hint glass-panel">
        Arraste no pedestal para girar • Scroll para zoom
      </div>

      <aside className="studio-panel glass-strong fanya-scroll" aria-label="Estúdio 3D e Editor PBR">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div>
            <h1 className="display-font" style={{ margin: 0, fontSize: '1.02rem', fontWeight: 700 }}>
              Estúdio 3D
            </h1>
            <span style={{ fontSize: '0.7rem', color: 'var(--ink-muted)' }}>
              Turntable PBR, Sockets & Fork
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onBackToPlay}>
            <ArrowLeft size={13} aria-hidden="true" />
            Voltar ao Jogo
          </button>
        </div>

        {/* Blueprint Selector */}
        <label className="field">
          <span className="field-label">Blueprint em inspeção</span>
          <select
            className="select"
            value={activeEnv?.id ?? ''}
            onChange={(e) => onSelectBlueprint(e.target.value)}
          >
            <optgroup label="Players (Heróis, NPCs, Montarias, Bosses)">
              {playerBps.map((bp) => (
                <option key={bp.id} value={bp.id}>
                  {bp.name}{bp.parentId ? ' (Fork)' : ''}
                </option>
              ))}
            </optgroup>
            <optgroup label="Itens, Armas & Veículos">
              {itemBps.map((bp) => (
                <option key={bp.id} value={bp.id}>
                  {bp.name}{bp.parentId ? ' (Fork)' : ''}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        {/* GLB Dropzone & Diagnostics Report */}
        <div
          className={`glb-dropzone${dragOver ? ' glb-dropzone-active' : ''}`}
          role="button"
          tabIndex={0}
          aria-label="Importar arquivo GLB ou GLTF"
          onClick={() => fileRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) onImportGlb(f);
          }}
        >
          <Upload size={18} color="#38bdf8" aria-hidden="true" />
          <div style={{ fontSize: '0.78rem', fontWeight: 600 }}>
            Arraste ou importe <span className="mono">.GLB / .GLTF</span>
          </div>
          <span style={{ fontSize: '0.68rem', color: 'var(--ink-muted)' }}>
            Auto-normalização de escala, sockets e animações
          </span>
          <input
            ref={fileRef}
            type="file"
            accept=".glb,.gltf"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onImportGlb(f);
              e.currentTarget.value = '';
            }}
          />
        </div>

        {lastGlbReport && (
          <div className="glb-report" aria-label="Diagnóstico GLB">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ fontWeight: 600, color: '#f8fafc', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {lastGlbReport.fileName}
              </span>
              {lastGlbReport.warnings.length === 0 ? (
                <span className="chip chip-success">
                  <CheckCircle2 size={10} aria-hidden="true" /> OK
                </span>
              ) : (
                <span className="chip chip-amber">
                  <AlertTriangle size={10} aria-hidden="true" /> {lastGlbReport.warnings.length} aviso(s)
                </span>
              )}
            </div>
            <div className="glb-report-grid mono">
              <span>Tamanho: {formatBytes(lastGlbReport.fileSizeBytes)}</span>
              <span>Tris: {lastGlbReport.triangleCount.toLocaleString()}</span>
              <span>Draw calls: {lastGlbReport.drawCallCount}</span>
              <span>Escala: {lastGlbReport.normalizedScale.toFixed(2)}×</span>
              <span>Ossos: {lastGlbReport.detectedBones.length}</span>
              <span>Altura orig.: {lastGlbReport.originalHeight.toFixed(2)}m</span>
            </div>
            {lastGlbReport.mappedSockets.length > 0 && (
              <div style={{ fontSize: '0.68rem', color: 'var(--ink-secondary)' }}>
                Sockets: {lastGlbReport.mappedSockets.map((s) => SOCKET_LABEL[s] ?? s).join(', ')}
              </div>
            )}
            {Object.keys(lastGlbReport.mappedAnimations).length > 0 && (
              <div style={{ fontSize: '0.68rem', color: 'var(--ink-secondary)' }}>
                Anims: {Object.entries(lastGlbReport.mappedAnimations).map(([k, v]) => `${k}→${v}`).join(', ')}
              </div>
            )}
            {lastGlbReport.warnings.map((w, i) => (
              <div key={i} style={{ fontSize: '0.68rem', color: '#fde68a' }}>
                • {w}
              </div>
            ))}
          </div>
        )}

        {/* Live PBR Material Editor */}
        <section className="studio-section" aria-label="Material PBR ao vivo">
          <h2 className="studio-section-title">Material PBR Ao Vivo</h2>
          <div className="color-grid-4">
            <label className="field">
              <span className="field-label">Albedo</span>
              <input
                type="color"
                className="color-input"
                value={albedo}
                onChange={(e) => {
                  setAlbedo(e.target.value);
                  emitMaterialPatch({ albedo: e.target.value });
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Secundária</span>
              <input
                type="color"
                className="color-input"
                value={secondaryColor}
                onChange={(e) => {
                  setSecondaryColor(e.target.value);
                  emitMaterialPatch({ secondaryColor: e.target.value });
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Destaque</span>
              <input
                type="color"
                className="color-input"
                value={accentColor}
                onChange={(e) => {
                  setAccentColor(e.target.value);
                  emitMaterialPatch({ accentColor: e.target.value });
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Emissiva</span>
              <input
                type="color"
                className="color-input"
                value={emissiveHex}
                onChange={(e) => {
                  setEmissiveHex(e.target.value);
                  emitMaterialPatch({ emissiveHex: e.target.value });
                }}
              />
            </label>
          </div>

          <label className="field">
            <span className="field-label">
              <span>Metalness</span>
              <span className="mono">{metalness.toFixed(2)}</span>
            </span>
            <input
              type="range"
              className="fanya-range"
              min={0}
              max={1}
              step={0.02}
              value={metalness}
              style={sliderVars(metalness, 0, 1)}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMetalness(v);
                emitMaterialPatch({ metalness: v });
              }}
            />
          </label>

          <label className="field">
            <span className="field-label">
              <span>Roughness</span>
              <span className="mono">{roughness.toFixed(2)}</span>
            </span>
            <input
              type="range"
              className="fanya-range"
              min={0.04}
              max={1}
              step={0.02}
              value={roughness}
              style={sliderVars(roughness, 0.04, 1)}
              onChange={(e) => {
                const v = Number(e.target.value);
                setRoughness(v);
                emitMaterialPatch({ roughness: v });
              }}
            />
          </label>

          <label className="field">
            <span className="field-label">
              <span>Clearcoat</span>
              <span className="mono">{clearcoat.toFixed(2)}</span>
            </span>
            <input
              type="range"
              className="fanya-range"
              min={0}
              max={1}
              step={0.02}
              value={clearcoat}
              style={sliderVars(clearcoat, 0, 1)}
              onChange={(e) => {
                const v = Number(e.target.value);
                setClearcoat(v);
                emitMaterialPatch({ clearcoat: v });
              }}
            />
          </label>

          <label className="field">
            <span className="field-label">
              <span>Intensidade Emissiva</span>
              <span className="mono">{emissiveIntensity.toFixed(2)}</span>
            </span>
            <input
              type="range"
              className="fanya-range"
              min={0}
              max={4}
              step={0.05}
              value={emissiveIntensity}
              style={sliderVars(emissiveIntensity, 0, 4)}
              onChange={(e) => {
                const v = Number(e.target.value);
                setEmissiveIntensity(v);
                emitMaterialPatch({ emissiveIntensity: v });
              }}
            />
          </label>

          <label className="field">
            <span className="field-label">
              <span>Escala ({isItemKind ? 'Item' : 'Player'})</span>
              <span className="mono">{scale.toFixed(2)}×</span>
            </span>
            <input
              type="range"
              className="fanya-range"
              min={scaleMin}
              max={scaleMax}
              step={scaleStep}
              value={scale}
              style={sliderVars(scale, scaleMin, scaleMax)}
              onChange={(e) => {
                const v = Number(e.target.value);
                setScale(v);
                emitMaterialPatch({ scale: v });
              }}
            />
          </label>
        </section>

        {/* Aura Elemental */}
        <section className="studio-section" aria-label="Aura elemental">
          <h2 className="studio-section-title">Aura Elemental</h2>
          <div className="studio-chip-grid">
            {AURA_OPTIONS.map((el) => (
              <button
                key={el ?? 'none'}
                type="button"
                className="chip chip-btn"
                aria-pressed={aura === el}
                onClick={() => {
                  setAura(el);
                  emitMaterialPatch({ aura: el });
                }}
              >
                {el ? (
                  <>
                    <span
                      className="popover-dot"
                      style={{ background: ELEMENT_UI[el].color }}
                      aria-hidden="true"
                    />
                    {ELEMENT_UI[el].label}
                  </>
                ) : (
                  'Nenhuma'
                )}
              </button>
            ))}
          </div>
        </section>

        {/* Equipment Socket Picker (for players) */}
        {activeEnv?.kind === 'player' && (
          <section className="studio-section" aria-label="Equipar no socket da mão">
            <h2 className="studio-section-title">Socket de Equipamento</h2>
            <select
              className="select"
              value={equipItemId}
              aria-label="Item para equipar no fork"
              onChange={(e) => setEquipItemId(e.target.value)}
            >
              <option value="">Manter equipamento padrão</option>
              {equippableItems.map((it) => {
                const p = it.payload as unknown as ItemBlueprint;
                return (
                  <option key={it.id} value={it.id}>
                    {it.name} ({p.socket ? SOCKET_LABEL[p.socket] : p.itemType})
                  </option>
                );
              })}
            </select>
          </section>
        )}

        {/* Animation Preview */}
        <section className="studio-section" aria-label="Preview de animações">
          <h2 className="studio-section-title">Animação</h2>
          <div className="studio-chip-grid">
            {ANIM_OPTIONS.map((st) => (
              <button
                key={st}
                type="button"
                className="chip chip-btn"
                aria-pressed={activeAnim === st}
                onClick={() => {
                  setActiveAnim(st);
                  onSetAnimation(st);
                }}
              >
                {ANIM_LABEL[st]}
              </button>
            ))}
          </div>
        </section>

        {/* Fork & Save + Spawn */}
        <section className="studio-section" aria-label="Fork e salvamento">
          <label className="field">
            <span className="field-label">Nome do novo Fork</span>
            <input
              type="text"
              className="input"
              value={forkName}
              onChange={(e) => setForkName(e.target.value)}
              placeholder="Ex: Cavaleiro Solar Obsidian"
            />
          </label>

          <button
            type="button"
            className="btn btn-primary"
            disabled={!activeEnv}
            onClick={() => {
              if (!activeEnv) return;
              onForkAndSave(
                forkName,
                {
                  albedo,
                  secondaryColor,
                  accentColor,
                  emissive: emissiveHex,
                  metalness,
                  roughness,
                  clearcoat,
                  emissiveIntensity,
                },
                scale,
                aura,
                equipItemId || undefined,
              );
            }}
          >
            <GitFork size={14} aria-hidden="true" />
            Forkar & Salvar no Catálogo
          </button>

          <button
            type="button"
            className="btn btn-teal"
            disabled={!activeEnv}
            onClick={() => {
              if (activeEnv) onSpawnInWorld(activeEnv.id);
            }}
          >
            <Plus size={14} aria-hidden="true" />
            Invocar no Mundo
          </button>
        </section>
      </aside>
    </>
  );
}
