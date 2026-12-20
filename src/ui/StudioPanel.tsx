import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  GitFork,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
  Swords,
  Target,
  Upload,
  X,
} from 'lucide-react';
import type {
  AbilityBlueprint,
  AnimationLibraryRecord,
  AnimationState,
  BlueprintEnvelope,
  ElementType,
  GlbImportReport,
  ItemBlueprint,
  ModularAccessory,
  PartScales,
  PbrMaterialSpec,
  PlayerBlueprint,
  RigProfileRecord,
} from '../core/schemas';
import type { GlbErrorRecord, StudioViewMode } from '../engine/GameEngine';
import { AbilityEditorPanel } from './AbilityEditorPanel';
import { formatBytes, sliderVars } from './dialogUtils';
import { ANIM_LABEL, ELEMENT_UI, SOCKET_LABEL } from './icons';

export type StudioTab = 'characters' | 'mounts' | 'equipment' | 'scenarios' | 'abilities';
export type GlbImportCategory = 'player' | 'vehicle' | 'item' | 'prop';

export interface StudioPanelProps {
  blueprints: BlueprintEnvelope[];
  selectedBlueprintId: string | null;
  viewMode: StudioViewMode;
  tPose: boolean;
  selectedPart: string | null;
  lastGlbReport: GlbImportReport | null;
  glbError: GlbErrorRecord | null;
  rigProfiles: RigProfileRecord[];
  animationLibraries: AnimationLibraryRecord[];
  aiBusy: boolean;
  onSelectBlueprint: (id: string) => void;
  onSetViewMode: (mode: StudioViewMode) => void;
  onSetTPose: (enabled: boolean) => void;
  onClearSelectedPart: () => void;
  onUpdateMaterial: (patch: Partial<PbrMaterialSpec>, scale: number, aura: ElementType | null) => void;
  onForceTint: (patch: Partial<PbrMaterialSpec>) => void;
  onRestoreOriginalTextures: () => void;
  onSetAnimation: (state: AnimationState) => void;
  onEquipItem: (itemId: string | null, slot: 'right' | 'left') => void;
  onSummonMount: (blueprintId: string | null) => void;
  onSummonDummy: (blueprintId?: string) => void;
  onImportGlb: (file: File, category: GlbImportCategory) => void;
  onDismissGlbError: () => void;
  onDiagnoseGlbError: (err: GlbErrorRecord) => void;
  onForkAndSave: (
    newName: string,
    patch: Partial<PbrMaterialSpec>,
    scale: number,
    aura: ElementType | null,
    extras: {
      equipItemId?: string;
      modularAccessories?: ModularAccessory[];
      partScales?: PartScales;
    },
  ) => void;
  onSpawnInWorld: (id: string) => void;
  onTestAbility: (abilityId: string) => void;
  onSaveOrForkAbility: (ability: AbilityBlueprint, asFork: boolean, sourceId?: string) => void;
  onSubmitStudioAi: (prompt: string, context: { blueprintId?: string; selectedPart?: string }) => void;
  onBackToPlay: () => void;
}

const STUDIO_TABS: Array<{ id: StudioTab; label: string }> = [
  { id: 'characters', label: 'Personagens' },
  { id: 'mounts', label: 'Montarias & Veíc.' },
  { id: 'equipment', label: 'Equipamentos' },
  { id: 'scenarios', label: 'Cenários & Props' },
  { id: 'abilities', label: 'Habilidades' },
];

const PALETTE_SWATCHES: Array<{
  name: string;
  albedo: string;
  secondaryColor: string;
  accentColor: string;
  emissive: string;
}> = [
  { name: 'Solar', albedo: '#d97706', secondaryColor: '#1e293b', accentColor: '#fbbf24', emissive: '#f59e0b' },
  { name: 'Cobalto', albedo: '#2563eb', secondaryColor: '#0f172a', accentColor: '#38bdf8', emissive: '#0ea5e9' },
  { name: 'Esmeralda', albedo: '#059669', secondaryColor: '#0b1922', accentColor: '#34d399', emissive: '#10b981' },
  { name: 'Obsidiana', albedo: '#334155', secondaryColor: '#060911', accentColor: '#f59e0b', emissive: '#38bdf8' },
];

const ACCESSORY_OPTIONS: Array<{ id: ModularAccessory; label: string }> = [
  { id: 'hat', label: 'Chapéu' },
  { id: 'ears', label: 'Orelhas' },
  { id: 'horns', label: 'Chifres' },
  { id: 'wings', label: 'Asas' },
  { id: 'jetpack', label: 'Jetpack' },
  { id: 'halo', label: 'Auréola' },
  { id: 'visor', label: 'Visor' },
  { id: 'crown', label: 'Coroa' },
];

const PART_SCALE_FIELDS: Array<{ key: keyof PartScales; label: string }> = [
  { key: 'head', label: 'Cabeça' },
  { key: 'ears', label: 'Orelhas' },
  { key: 'torso', label: 'Tronco' },
  { key: 'arms', label: 'Braços' },
  { key: 'legs', label: 'Pernas' },
];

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
  'jump',
  'primary_attack',
  'heavy_attack',
  'ranged_shoot',
  'cast_spell',
  'dodge_dash',
  'mounted_ride',
  'vehicle_pilot',
  'hit_react',
  'death',
  'tpose',
];

const STUDIO_AI_CHIPS = [
  'Coloque orelhas maiores',
  'Crie um chapéu',
  'Adicione asas',
  'Junte com dragão',
  'Pinte de dourado',
];

const DEFAULT_PART_SCALES: PartScales = { head: 1, ears: 1, torso: 1, arms: 1, legs: 1 };

export function StudioPanel({
  blueprints,
  selectedBlueprintId,
  viewMode,
  tPose,
  selectedPart,
  lastGlbReport,
  glbError,
  rigProfiles,
  animationLibraries,
  aiBusy,
  onSelectBlueprint,
  onSetViewMode,
  onSetTPose,
  onClearSelectedPart,
  onUpdateMaterial,
  onForceTint,
  onRestoreOriginalTextures,
  onSetAnimation,
  onEquipItem,
  onSummonMount,
  onSummonDummy,
  onImportGlb,
  onDismissGlbError,
  onDiagnoseGlbError,
  onForkAndSave,
  onSpawnInWorld,
  onTestAbility,
  onSaveOrForkAbility,
  onSubmitStudioAi,
  onBackToPlay,
}: StudioPanelProps) {
  const [tab, setTab] = useState<StudioTab>('characters');
  const [glbCategory, setGlbCategory] = useState<GlbImportCategory>('player');
  const [forkName, setForkName] = useState('');
  const [albedo, setAlbedo] = useState('#94a3b8');
  const [secondaryColor, setSecondaryColor] = useState('#1e293b');
  const [accentColor, setAccentColor] = useState('#38bdf8');
  const [emissiveEnabled, setEmissiveEnabled] = useState(false);
  const [emissiveHex, setEmissiveHex] = useState('#38bdf8');
  const [metalness, setMetalness] = useState(0.5);
  const [roughness, setRoughness] = useState(0.4);
  const [clearcoat, setClearcoat] = useState(0.3);
  const [emissiveIntensity, setEmissiveIntensity] = useState(0.6);
  const [scale, setScale] = useState(1.0);
  const [aura, setAura] = useState<ElementType | null>(null);
  const [accessories, setAccessories] = useState<ModularAccessory[]>([]);
  const [partScales, setPartScales] = useState<PartScales>(DEFAULT_PART_SCALES);
  const [equipRightId, setEquipRightId] = useState('');
  const [equipLeftId, setEquipLeftId] = useState('');
  const [mountId, setMountId] = useState('');
  const [activeAnim, setActiveAnim] = useState<AnimationState>('idle');
  const [dragOver, setDragOver] = useState(false);
  const [studioPrompt, setStudioPrompt] = useState('');

  const fileRef = useRef<HTMLInputElement | null>(null);

  const playerCharacters = useMemo(
    () =>
      blueprints.filter((b) => {
        if (b.kind !== 'player') return false;
        const p = b.payload as unknown as PlayerBlueprint;
        return !p.mountable;
      }),
    [blueprints],
  );

  const mountsAndVehicles = useMemo(
    () =>
      blueprints.filter((b) => {
        if (b.kind === 'player') return Boolean((b.payload as unknown as PlayerBlueprint).mountable);
        if (b.kind === 'item') return (b.payload as unknown as ItemBlueprint).itemType === 'vehicle';
        return false;
      }),
    [blueprints],
  );

  const equipmentItems = useMemo(
    () =>
      blueprints.filter((b) => {
        if (b.kind !== 'item') return false;
        const t = (b.payload as unknown as ItemBlueprint).itemType;
        return t === 'weapon' || t === 'armor' || t === 'cape' || t === 'consumable' || t === 'resource';
      }),
    [blueprints],
  );

  const scenariosAndProps = useMemo(
    () =>
      blueprints.filter((b) => {
        if (b.kind === 'scenario') return true;
        if (b.kind === 'item') return (b.payload as unknown as ItemBlueprint).itemType === 'prop';
        return false;
      }),
    [blueprints],
  );

  const abilityBps = useMemo(
    () => blueprints.filter((b) => b.kind === 'ability'),
    [blueprints],
  );

  const tabListItems = useMemo(() => {
    switch (tab) {
      case 'mounts':
        return mountsAndVehicles;
      case 'equipment':
        return equipmentItems;
      case 'scenarios':
        return scenariosAndProps;
      case 'characters':
      default:
        return playerCharacters;
    }
  }, [tab, playerCharacters, mountsAndVehicles, equipmentItems, scenariosAndProps]);

  const activeEnv =
    blueprints.find((b) => b.id === selectedBlueprintId) ??
    tabListItems[0] ??
    playerCharacters[0] ??
    null;

  const isItemKind = activeEnv?.kind === 'item';
  const isPlayerKind = activeEnv?.kind === 'player';
  const scaleMin = isItemKind ? 0.1 : 0.4;
  const scaleMax = isItemKind ? 25.0 : 6.0;
  const scaleStep = isItemKind ? 0.1 : 0.05;

  const detectedRigId = isPlayerKind
    ? ((activeEnv?.payload as unknown as PlayerBlueprint)?.rigId ??
      (activeEnv?.payload as unknown as PlayerBlueprint)?.rigPreset ??
      'humanoid_v1')
    : null;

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
      setEmissiveHex(mat.emissive ?? '#38bdf8');
      setEmissiveEnabled((mat.emissiveIntensity ?? 0) > 0.05);
      setMetalness(mat.metalness ?? 0.45);
      setRoughness(mat.roughness ?? 0.45);
      setClearcoat(mat.clearcoat ?? 0.25);
      setEmissiveIntensity(mat.emissiveIntensity ?? 0.4);
    }
    setScale(Math.max(nextMin, Math.min(nextMax, payload.scale ?? 1.0)));
    setAura((payload.auraElement as ElementType | undefined) ?? null);
    setAccessories(Array.isArray(payload.modularAccessories) ? [...payload.modularAccessories] : []);
    setPartScales({ ...DEFAULT_PART_SCALES, ...(payload.partScales ?? {}) });
  }, [activeEnv?.id]);

  const buildCurrentMaterialPatch = (overrides?: Partial<{
    albedo: string;
    secondaryColor: string;
    accentColor: string;
    emissiveHex: string;
    emissiveEnabled: boolean;
    metalness: number;
    roughness: number;
    clearcoat: number;
    emissiveIntensity: number;
  }>): Partial<PbrMaterialSpec> => {
    const useEmissive = overrides?.emissiveEnabled ?? emissiveEnabled;
    const nextEmiInt = overrides?.emissiveIntensity ?? emissiveIntensity;
    return {
      albedo: overrides?.albedo ?? albedo,
      secondaryColor: overrides?.secondaryColor ?? secondaryColor,
      accentColor: overrides?.accentColor ?? accentColor,
      emissive: overrides?.emissiveHex ?? emissiveHex,
      metalness: overrides?.metalness ?? metalness,
      roughness: overrides?.roughness ?? roughness,
      clearcoat: overrides?.clearcoat ?? clearcoat,
      emissiveIntensity: useEmissive ? nextEmiInt : 0,
    };
  };

  const applyTint = (
    overrides?: Partial<{
      albedo: string;
      secondaryColor: string;
      accentColor: string;
      emissiveHex: string;
      emissiveEnabled: boolean;
      metalness: number;
      roughness: number;
      clearcoat: number;
      emissiveIntensity: number;
      scale: number;
      aura: ElementType | null;
    }>,
    forceGlbTint = false,
  ) => {
    const patch = buildCurrentMaterialPatch(overrides);
    const nextScale = overrides?.scale ?? scale;
    const nextAura =
      overrides && Object.prototype.hasOwnProperty.call(overrides, 'aura')
        ? (overrides.aura ?? null)
        : aura;
    if (forceGlbTint) {
      onForceTint(patch);
    }
    onUpdateMaterial(patch, nextScale, nextAura);
  };

  const handleToggleAccessory = (acc: ModularAccessory) => {
    setAccessories((prev) =>
      prev.includes(acc) ? prev.filter((x) => x !== acc) : [...prev, acc],
    );
  };

  const handleSendStudioAi = (override?: string) => {
    const text = (override ?? studioPrompt).trim();
    if (!text) return;
    onSubmitStudioAi(text, {
      blueprintId: activeEnv?.id,
      selectedPart: selectedPart ?? undefined,
    });
    if (!override) setStudioPrompt('');
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % STUDIO_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + STUDIO_TABS.length) % STUDIO_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = STUDIO_TABS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const target = STUDIO_TABS[nextIdx].id;
    setTab(target);
    document.getElementById(`studio-tab-${target}`)?.focus();
  };

  return (
    <>
      <div className="studio-hint glass-panel">
        {viewMode === 'inspect'
          ? 'Clique no modelo para selecionar parte • Arraste para girar • Scroll para zoom'
          : 'Arena 44×44m ativa • WASD para mover • Teste armas, montarias e habilidades ao vivo!'}
      </div>

      <aside className="studio-panel studio-panel-v2 glass-strong fanya-scroll" aria-label="Estúdio 3D V2">
        {/* Header */}
        <div className="studio-v2-head">
          <div>
            <h1 className="display-font" style={{ margin: 0, fontSize: '1.02rem', fontWeight: 700 }}>
              Estúdio 3D
            </h1>
            <span style={{ fontSize: '0.68rem', color: 'var(--ink-muted)' }}>
              Inspeção, Rig, Cores & Arena de Testes
            </span>
          </div>
          <button type="button" className="btn btn-sm" onClick={onBackToPlay}>
            <ArrowLeft size={13} aria-hidden="true" />
            Voltar ao Jogo
          </button>
        </div>

        {/* Top Mode Toggle: Inspect vs Arena + T-Pose */}
        <div className="studio-mode-bar">
          <div className="segmented" role="group" aria-label="Modo do Estúdio" style={{ flex: 1 }}>
            <button
              type="button"
              className="segmented-btn"
              style={{ flex: 1, justifyContent: 'center' }}
              aria-pressed={viewMode === 'inspect'}
              onClick={() => onSetViewMode('inspect')}
            >
              Inspecionar
            </button>
            <button
              type="button"
              className="segmented-btn"
              style={{ flex: 1, justifyContent: 'center' }}
              aria-pressed={viewMode === 'arena'}
              onClick={() => onSetViewMode('arena')}
            >
              Campo de Teste
            </button>
          </div>
          <button
            type="button"
            className={`btn btn-sm${tPose ? ' btn-amber' : ''}`}
            aria-pressed={tPose}
            onClick={() => onSetTPose(!tPose)}
            title="Alternar pose em T (braços abertos)"
          >
            T-Pose
          </button>
        </div>

        {/* Selected Part Badge from Raycast */}
        {selectedPart && (
          <div className="studio-part-badge" role="status">
            <span>
              <Target size={12} aria-hidden="true" style={{ marginRight: 4, verticalAlign: '-2px' }} />
              Parte selecionada: <strong className="mono">{selectedPart}</strong>
            </span>
            <button
              type="button"
              className="att-remove"
              aria-label="Limpar seleção de parte"
              onClick={onClearSelectedPart}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Inline GLB Import Error Banner (ZERO silent failures!) */}
        {glbError && (
          <div className="glb-error-banner" role="alert">
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
              <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                <AlertTriangle size={15} color="#fbbf24" style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.76rem', color: '#fef3c7' }}>
                    Falha ao importar: <span className="mono">{glbError.fileName}</span>
                  </div>
                  <div style={{ fontSize: '0.7rem', color: '#fecdd3', marginTop: 2 }}>
                    {glbError.message}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="att-remove"
                aria-label="Dispensar erro GLB"
                onClick={onDismissGlbError}
              >
                <X size={13} aria-hidden="true" />
              </button>
            </div>
            <button
              type="button"
              className="btn btn-sm btn-amber"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => onDiagnoseGlbError(glbError)}
            >
              <Sparkles size={12} aria-hidden="true" />
              Diagnosticar com IA
            </button>
          </div>
        )}

        {/* 5 Sub-Tabs */}
        <div className="studio-tabs fanya-scroll" role="tablist" aria-label="Categorias do Estúdio">
          {STUDIO_TABS.map((t, idx) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                id={`studio-tab-${t.id}`}
                type="button"
                role="tab"
                className="studio-tab"
                aria-selected={active}
                aria-controls="studio-tabpanel"
                tabIndex={active ? 0 : -1}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div id="studio-tabpanel" role="tabpanel" aria-labelledby={`studio-tab-${tab}`} className="studio-tabpanel">
          {tab === 'abilities' ? (
            <AbilityEditorPanel
              abilities={abilityBps}
              onTestAbility={(abId) => {
                onSetViewMode('arena');
                onTestAbility(abId);
              }}
              onSaveOrForkAbility={onSaveOrForkAbility}
            />
          ) : (
            <>
              {/* Blueprint Picker for active tab */}
              <label className="field">
                <span className="field-label">
                  <span>Blueprint ({STUDIO_TABS.find((t) => t.id === tab)?.label})</span>
                  <span className="mono">{tabListItems.length}</span>
                </span>
                <select
                  className="select"
                  value={activeEnv?.id ?? ''}
                  onChange={(e) => onSelectBlueprint(e.target.value)}
                >
                  {tabListItems.map((bp) => (
                    <option key={bp.id} value={bp.id}>
                      {bp.name}{bp.license === 'CC0' ? ' [CC0]' : ''}{bp.parentId ? ' (Fork)' : ''}
                    </option>
                  ))}
                  {!tabListItems.some((b) => b.id === activeEnv?.id) && activeEnv && (
                    <option value={activeEnv.id}>{activeEnv.name} (Atual)</option>
                  )}
                </select>
              </label>

              {/* GLB Importer + Category Selector */}
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <select
                  className="select"
                  style={{ width: 122 }}
                  aria-label="Categoria do GLB"
                  value={glbCategory}
                  onChange={(e) => setGlbCategory(e.target.value as GlbImportCategory)}
                >
                  <option value="player">Player</option>
                  <option value="vehicle">Veículo</option>
                  <option value="item">Item/Arma</option>
                  <option value="prop">Prop/Cenário</option>
                </select>
                <div
                  className={`glb-dropzone glb-dropzone-compact${dragOver ? ' glb-dropzone-active' : ''}`}
                  role="button"
                  tabIndex={0}
                  style={{ flex: 1 }}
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
                    if (f) onImportGlb(f, glbCategory);
                  }}
                >
                  <Upload size={14} color="#38bdf8" aria-hidden="true" />
                  <span style={{ fontSize: '0.74rem', fontWeight: 600 }}>Importar .GLB</span>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".glb,.gltf"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) onImportGlb(f, glbCategory);
                      e.currentTarget.value = '';
                    }}
                  />
                </div>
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
                    <span>{formatBytes(lastGlbReport.fileSizeBytes)}</span>
                    <span>{lastGlbReport.triangleCount.toLocaleString()} tris</span>
                    <span>{lastGlbReport.drawCallCount} draws</span>
                    <span>Escala {lastGlbReport.normalizedScale.toFixed(2)}×</span>
                    <span>{lastGlbReport.detectedBones.length} ossos</span>
                    <span>Rig: {lastGlbReport.detectedRigId ?? 'auto'}</span>
                  </div>
                  {lastGlbReport.retargetedFromLibrary && (
                    <div style={{ fontSize: '0.68rem', color: '#7dd3fc' }}>
                      Retarget automático: {lastGlbReport.retargetedFromLibrary}
                    </div>
                  )}
                  {lastGlbReport.warnings.map((w, i) => (
                    <div key={i} style={{ fontSize: '0.68rem', color: '#fde68a' }}>
                      • {w}
                    </div>
                  ))}
                </div>
              )}

              {/* Simplified 3-Color Picker + Emissive + Palette Presets */}
              <section className="studio-section" aria-label="Cores e Material">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <h2 className="studio-section-title">Cores & Material</h2>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={onRestoreOriginalTextures}
                    title="Restaurar texturas originais do modelo"
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    Restaurar
                  </button>
                </div>

                {/* Curated Palette Swatches */}
                <div className="palette-swatches">
                  {PALETTE_SWATCHES.map((sw) => (
                    <button
                      key={sw.name}
                      type="button"
                      className="swatch-btn"
                      onClick={() => {
                        setAlbedo(sw.albedo);
                        setSecondaryColor(sw.secondaryColor);
                        setAccentColor(sw.accentColor);
                        setEmissiveHex(sw.emissive);
                        applyTint(
                          {
                            albedo: sw.albedo,
                            secondaryColor: sw.secondaryColor,
                            accentColor: sw.accentColor,
                            emissiveHex: sw.emissive,
                          },
                          true,
                        );
                      }}
                    >
                      <span className="swatch-dots" aria-hidden="true">
                        <span style={{ background: sw.albedo }} />
                        <span style={{ background: sw.secondaryColor }} />
                        <span style={{ background: sw.accentColor }} />
                      </span>
                      <span>{sw.name}</span>
                    </button>
                  ))}
                </div>

                <div className="color-grid-3">
                  <label className="field">
                    <span className="field-label">Cor Principal</span>
                    <input
                      type="color"
                      className="color-input"
                      value={albedo}
                      onChange={(e) => {
                        setAlbedo(e.target.value);
                        applyTint({ albedo: e.target.value }, true);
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
                        applyTint({ secondaryColor: e.target.value }, true);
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
                        applyTint({ accentColor: e.target.value }, true);
                      }}
                    />
                  </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.72rem', color: 'var(--ink-secondary)', cursor: 'pointer', flex: 1 }}>
                    <input
                      type="checkbox"
                      className="fanya-switch"
                      checked={emissiveEnabled}
                      onChange={(e) => {
                        setEmissiveEnabled(e.target.checked);
                        applyTint({ emissiveEnabled: e.target.checked }, true);
                      }}
                    />
                    <span>Brilho Emissivo</span>
                  </label>
                  {emissiveEnabled && (
                    <input
                      type="color"
                      className="color-input"
                      style={{ width: 52, height: 28 }}
                      aria-label="Cor emissiva"
                      value={emissiveHex}
                      onChange={(e) => {
                        setEmissiveHex(e.target.value);
                        applyTint({ emissiveHex: e.target.value, emissiveEnabled: true }, true);
                      }}
                    />
                  )}
                </div>

                <div className="ability-sliders-grid">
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
                        applyTint({ metalness: v }, true);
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
                        applyTint({ roughness: v }, true);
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
                        applyTint({ clearcoat: v }, true);
                      }}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">
                      <span>Escala</span>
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
                        applyTint({ scale: v });
                      }}
                    />
                  </label>
                </div>

                {emissiveEnabled && (
                  <label className="field">
                    <span className="field-label">
                      <span>Intensidade Emissiva</span>
                      <span className="mono">{emissiveIntensity.toFixed(2)}</span>
                    </span>
                    <input
                      type="range"
                      className="fanya-range"
                      min={0.1}
                      max={4}
                      step={0.05}
                      value={emissiveIntensity}
                      style={sliderVars(emissiveIntensity, 0.1, 4)}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setEmissiveIntensity(v);
                        applyTint({ emissiveIntensity: v, emissiveEnabled: true }, true);
                      }}
                    />
                  </label>
                )}
              </section>

              {/* Modular Accessories & Part Scales (for Players) */}
              {isPlayerKind && (
                <section className="studio-section" aria-label="Acessórios e proporções">
                  <h2 className="studio-section-title">Acessórios Modulares</h2>
                  <div className="studio-chip-grid">
                    {ACCESSORY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className="chip chip-btn"
                        aria-pressed={accessories.includes(opt.id)}
                        onClick={() => handleToggleAccessory(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <details className="md-details">
                    <summary>Escalas por Parte (Cabeça, Orelhas, Tronco...)</summary>
                    <div style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {PART_SCALE_FIELDS.map((pf) => (
                        <label key={pf.key} className="field">
                          <span className="field-label">
                            <span>{pf.label}</span>
                            <span className="mono">{partScales[pf.key].toFixed(2)}×</span>
                          </span>
                          <input
                            type="range"
                            className="fanya-range"
                            min={0.5}
                            max={2.5}
                            step={0.05}
                            value={partScales[pf.key]}
                            style={sliderVars(partScales[pf.key], 0.5, 2.5)}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              setPartScales((prev) => ({ ...prev, [pf.key]: v }));
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  </details>
                </section>
              )}

              {/* Equip, Summon Mount & Target Dummy */}
              <section className="studio-section" aria-label="Equipar e Testar na Arena">
                <h2 className="studio-section-title">Equipar & Testar na Arena</h2>
                {isPlayerKind && (
                  <div className="two-col-form">
                    <label className="field">
                      <span className="field-label">Mão Direita</span>
                      <select
                        className="select"
                        value={equipRightId}
                        onChange={(e) => {
                          setEquipRightId(e.target.value);
                          onEquipItem(e.target.value || null, 'right');
                        }}
                      >
                        <option value="">Padrão</option>
                        {equipmentItems.map((it) => {
                          const p = it.payload as unknown as ItemBlueprint;
                          return (
                            <option key={it.id} value={it.id}>
                              {it.name} ({p.socket ? SOCKET_LABEL[p.socket] : p.itemType})
                            </option>
                          );
                        })}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Mão Esquerda</span>
                      <select
                        className="select"
                        value={equipLeftId}
                        onChange={(e) => {
                          setEquipLeftId(e.target.value);
                          onEquipItem(e.target.value || null, 'left');
                        }}
                      >
                        <option value="">Padrão</option>
                        {equipmentItems.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}

                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
                  <label className="field" style={{ flex: 1 }}>
                    <span className="field-label">Invocar Montaria / Veículo</span>
                    <select
                      className="select"
                      value={mountId}
                      onChange={(e) => {
                        setMountId(e.target.value);
                        if (viewMode !== 'arena') onSetViewMode('arena');
                        onSummonMount(e.target.value || null);
                      }}
                    >
                      <option value="">Nenhum</option>
                      {mountsAndVehicles.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="btn btn-sm btn-teal"
                    style={{ minHeight: 36 }}
                    onClick={() => {
                      if (viewMode !== 'arena') onSetViewMode('arena');
                      onSummonDummy();
                    }}
                    title="Invocar alvo Orc na Arena"
                  >
                    <Swords size={13} aria-hidden="true" />
                    Alvo
                  </button>
                </div>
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
                        applyTint({ aura: el });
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

              {/* Rig & Animations Panel */}
              <section className="studio-section" aria-label="Rig e animações">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <h2 className="studio-section-title">Rig & Animações</h2>
                  {detectedRigId && <span className="chip chip-cyan mono">{detectedRigId}</span>}
                </div>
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
                <details className="md-details">
                  <summary>
                    Bibliotecas ({rigProfiles.length} rigs • {animationLibraries.length} anim libs)
                  </summary>
                  <div className="md-pre" style={{ fontSize: '0.68rem' }}>
                    {rigProfiles.map((r) => `• RIG ${r.id} (${r.archetypeFamily})`).join('\n')}
                    {animationLibraries.length > 0 ? '\n' : ''}
                    {animationLibraries.map((a) => `• ANIM ${a.name} [${a.clips.length} clips]`).join('\n')}
                  </div>
                </details>
              </section>

              {/* Dedicated Studio AI Bar */}
              <section className="studio-section" aria-label="IA do Estúdio">
                <h2 className="studio-section-title">
                  <Sparkles size={11} style={{ marginRight: 4, verticalAlign: '-1px' }} aria-hidden="true" />
                  Editar com IA no Estúdio
                </h2>
                <div className="studio-chip-grid">
                  {STUDIO_AI_CHIPS.map((txt) => (
                    <button
                      key={txt}
                      type="button"
                      className="chip chip-btn chip-amber"
                      onClick={() => handleSendStudioAi(txt)}
                    >
                      {txt}
                    </button>
                  ))}
                </div>
                <form
                  className="ai-input-row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSendStudioAi();
                  }}
                >
                  <input
                    type="text"
                    className="input"
                    value={studioPrompt}
                    onChange={(e) => setStudioPrompt(e.target.value)}
                    placeholder={selectedPart ? `Editar "${selectedPart}" com IA...` : 'Ex: adicione asas douradas'}
                    aria-label="Comando de IA para o Estúdio"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-icon"
                    disabled={aiBusy || !studioPrompt.trim()}
                    aria-label="Enviar comando de IA no Estúdio"
                  >
                    <Send size={14} aria-hidden="true" />
                  </button>
                </form>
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
                      buildCurrentMaterialPatch(),
                      scale,
                      aura,
                      {
                        equipItemId: equipRightId || undefined,
                        modularAccessories: isPlayerKind ? accessories : undefined,
                        partScales: isPlayerKind ? partScales : undefined,
                      },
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
            </>
          )}
        </div>
      </aside>
    </>
  );
}
