import { useEffect, useState } from 'react';
import { GitFork, Play, Save, Sparkles } from 'lucide-react';
import type {
  AbilityBlueprint,
  AimShape,
  BlueprintEnvelope,
  ElementType,
} from '../core/schemas';
import { sliderVars } from './dialogUtils';
import { ELEMENT_UI } from './icons';

export interface AbilityEditorPanelProps {
  abilities: BlueprintEnvelope[];
  onTestAbility: (abilityId: string) => void;
  onSaveOrForkAbility: (ability: AbilityBlueprint, asFork: boolean, sourceId?: string) => void;
}

const AIM_SHAPES: Array<{ id: AimShape; label: string; desc: string }> = [
  { id: 'instant', label: 'Instantâneo', desc: 'Ativa imediatamente sem mira' },
  { id: 'cone', label: 'Cone', desc: 'Setor frontal em leque' },
  { id: 'circle_self', label: 'Área (Si)', desc: 'Círculo ao redor do herói' },
  { id: 'circle_ground', label: 'Área (Chão)', desc: 'Círculo direcionado no solo' },
  { id: 'line_beam', label: 'Feixe / Linha', desc: 'Raio ou corte linear' },
  { id: 'dash_arrow', label: 'Investida', desc: 'Seta de avanço / gap-closer' },
];

const ELEMENTS: ElementType[] = [
  'physical',
  'fire',
  'water',
  'ice',
  'lightning',
  'solar',
  'arcane',
  'shadow',
];

function TelegraphPreviewSvg({
  shape,
  element,
  coneAngleDeg,
  aoeRadius,
  beamWidth,
  range,
  meteorCount,
}: {
  shape: AimShape;
  element: ElementType;
  coneAngleDeg: number;
  aoeRadius: number;
  beamWidth: number;
  range: number;
  meteorCount: number;
}) {
  const color = ELEMENT_UI[element]?.color ?? '#38bdf8';
  const rad = ((Math.min(150, Math.max(20, coneAngleDeg)) / 2) * Math.PI) / 180;
  const coneLen = 44;
  const x1 = 60 - Math.sin(rad) * coneLen;
  const y1 = 76 - Math.cos(rad) * coneLen;
  const x2 = 60 + Math.sin(rad) * coneLen;
  const y2 = 76 - Math.cos(rad) * coneLen;
  const circleR = Math.max(12, Math.min(34, (aoeRadius / 20) * 34 + 10));
  const beamW = Math.max(8, Math.min(28, beamWidth * 4.5));

  return (
    <div className="ability-svg-box" aria-label={`Prévia da mira ${shape}`}>
      <svg viewBox="0 0 120 90" width="120" height="90">
        {/* Subtle ground grid */}
        <line x1="12" y1="45" x2="108" y2="45" stroke="rgba(148,163,184,0.12)" strokeDasharray="3 3" />
        <line x1="60" y1="8" x2="60" y2="82" stroke="rgba(148,163,184,0.12)" strokeDasharray="3 3" />

        {shape === 'cone' && (
          <path
            d={`M 60 76 L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${coneLen} ${coneLen} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`}
            fill={color}
            fillOpacity="0.22"
            stroke={color}
            strokeWidth="1.6"
          />
        )}

        {shape === 'circle_self' && (
          <circle
            cx="60"
            cy="52"
            r={circleR}
            fill={color}
            fillOpacity="0.2"
            stroke={color}
            strokeWidth="1.6"
            strokeDasharray="4 2"
          />
        )}

        {shape === 'circle_ground' && (
          <>
            <line x1="60" y1="76" x2="60" y2="34" stroke={color} strokeOpacity="0.45" strokeDasharray="3 3" />
            <circle
              cx="60"
              cy="34"
              r={Math.min(26, circleR)}
              fill={color}
              fillOpacity="0.22"
              stroke={color}
              strokeWidth="1.6"
            />
            {meteorCount > 0 && (
              <>
                <circle cx="52" cy="28" r="3" fill="#fef3c7" />
                <circle cx="68" cy="36" r="3" fill="#fef3c7" />
                {meteorCount > 2 && <circle cx="59" cy="43" r="2.6" fill="#fef3c7" />}
              </>
            )}
          </>
        )}

        {shape === 'line_beam' && (
          <rect
            x={60 - beamW / 2}
            y={12}
            width={beamW}
            height={64}
            rx={beamW / 4}
            fill={color}
            fillOpacity="0.24"
            stroke={color}
            strokeWidth="1.6"
          />
        )}

        {shape === 'dash_arrow' && (
          <>
            <path
              d="M 54 74 L 54 28 L 44 28 L 60 12 L 76 28 L 66 28 L 66 74 Z"
              fill={color}
              fillOpacity="0.24"
              stroke={color}
              strokeWidth="1.6"
            />
          </>
        )}

        {shape === 'instant' && (
          <>
            <circle cx="60" cy="52" r="18" fill={color} fillOpacity="0.16" stroke={color} strokeWidth="1.4" />
            <circle cx="60" cy="52" r="27" fill="none" stroke={color} strokeOpacity="0.4" strokeDasharray="2 3" />
          </>
        )}

        {/* Caster dot */}
        <circle
          cx="60"
          cy={shape === 'circle_self' || shape === 'instant' ? 52 : 76}
          r="5"
          fill="#f8fafc"
          stroke="#060911"
          strokeWidth="1.5"
        />
      </svg>
      <div className="ability-svg-caption mono">
        {AIM_SHAPES.find((s) => s.id === shape)?.label} • {range.toFixed(0)}m
      </div>
    </div>
  );
}

export function AbilityEditorPanel({
  abilities,
  onTestAbility,
  onSaveOrForkAbility,
}: AbilityEditorPanelProps) {
  const [selectedId, setSelectedId] = useState<string>(abilities[0]?.id ?? '');
  const [name, setName] = useState('Nova de Plasma');
  const [element, setElement] = useState<ElementType>('lightning');
  const [aimShape, setAimShape] = useState<AimShape>('cone');
  const [range, setRange] = useState(12);
  const [aoeRadius, setAoeRadius] = useState(6);
  const [coneAngleDeg, setConeAngleDeg] = useState(70);
  const [beamWidth, setBeamWidth] = useState(2.2);
  const [meteorCount, setMeteorCount] = useState(0);
  const [isGapCloser, setIsGapCloser] = useState(false);
  const [cooldown, setCooldown] = useState(2.0);
  const [energyCost, setEnergyCost] = useState(15);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const activeEnv = abilities.find((a) => a.id === selectedId) ?? abilities[0] ?? null;

  useEffect(() => {
    if (!activeEnv) return;
    const p = activeEnv.payload as unknown as Partial<AbilityBlueprint>;
    setName(p.name ?? activeEnv.name);
    setElement(p.element ?? 'physical');
    setAimShape(p.aimShape ?? 'instant');
    setRange(p.range ?? 6);
    setAoeRadius(p.aoeRadius ?? 6);
    setConeAngleDeg(p.coneAngleDeg ?? 70);
    setBeamWidth(p.beamWidth ?? 2.2);
    setMeteorCount(p.meteorCount ?? 0);
    setIsGapCloser(Boolean(p.isGapCloser));
    setCooldown(p.cooldown ?? 1.5);
    setEnergyCost(p.energyCost ?? 10);
    setStatusNote(null);
  }, [activeEnv?.id]);

  const buildDraft = (): AbilityBlueprint => {
    const base = (activeEnv?.payload ?? {}) as unknown as Partial<AbilityBlueprint>;
    return {
      id: activeEnv?.id ?? `ab_custom_${Date.now().toString(36)}`,
      name: name.trim() || 'Nova Habilidade',
      description: base.description ?? `Habilidade ${ELEMENT_UI[element].label} com mira ${aimShape}.`,
      element,
      icon:
        element === 'fire' || element === 'solar'
          ? 'flame'
          : element === 'ice'
            ? 'snowflake'
            : element === 'lightning'
              ? 'zap'
              : element === 'water'
                ? 'droplets'
                : aimShape === 'dash_arrow'
                  ? 'wind'
                  : 'swords',
      cooldown,
      energyCost,
      range,
      aimShape,
      coneAngleDeg,
      aoeRadius,
      beamWidth,
      isGapCloser,
      meteorCount,
      inputs: base.inputs ?? ['target_direction', 'caster_stats'],
      outputs: base.outputs ?? ['damage', 'signal'],
      formula: base.formula ?? 'attack * 1.25 + weaponBonus - targetDefense * 0.3',
      actions:
        base.actions && base.actions.length > 0
          ? base.actions
          : [
              aimShape === 'dash_arrow' || isGapCloser
                ? { type: 'dash_impulse', speed: 28, durationSec: 0.35 }
                : { type: 'aoe_blast', element, amount: 34, radius: aoeRadius },
            ],
      craftRecipe: base.craftRecipe,
    };
  };

  return (
    <div className="ability-editor" aria-label="Editor de Habilidades MOBA">
      <label className="field">
        <span className="field-label">Selecionar Habilidade</span>
        <select
          className="select"
          value={activeEnv?.id ?? ''}
          onChange={(e) => setSelectedId(e.target.value)}
        >
          {abilities.map((ab) => (
            <option key={ab.id} value={ab.id}>
              {ab.name}{ab.parentId ? ' (Fork)' : ''}
            </option>
          ))}
        </select>
      </label>

      <TelegraphPreviewSvg
        shape={aimShape}
        element={element}
        coneAngleDeg={coneAngleDeg}
        aoeRadius={aoeRadius}
        beamWidth={beamWidth}
        range={range}
        meteorCount={meteorCount}
      />

      <label className="field">
        <span className="field-label">Nome</span>
        <input
          type="text"
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
        />
      </label>

      <div className="field">
        <span className="field-label">Elemento</span>
        <div className="studio-chip-grid">
          {ELEMENTS.map((el) => (
            <button
              key={el}
              type="button"
              className="chip chip-btn"
              aria-pressed={element === el}
              onClick={() => setElement(el)}
            >
              <span
                className="popover-dot"
                style={{ background: ELEMENT_UI[el].color }}
                aria-hidden="true"
              />
              {ELEMENT_UI[el].label}
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span className="field-label">Formato de Mira (MOBA)</span>
        <select
          className="select"
          value={aimShape}
          onChange={(e) => setAimShape(e.target.value as AimShape)}
        >
          {AIM_SHAPES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} — {s.desc}
            </option>
          ))}
        </select>
      </label>

      <div className="ability-sliders-grid">
        <label className="field">
          <span className="field-label">
            <span>Alcance</span>
            <span className="mono">{range.toFixed(1)}m</span>
          </span>
          <input
            type="range"
            className="fanya-range"
            min={2}
            max={60}
            step={0.5}
            value={range}
            style={sliderVars(range, 2, 60)}
            onChange={(e) => setRange(Number(e.target.value))}
          />
        </label>

        <label className="field">
          <span className="field-label">
            <span>Raio AoE</span>
            <span className="mono">{aoeRadius.toFixed(1)}m</span>
          </span>
          <input
            type="range"
            className="fanya-range"
            min={1}
            max={25}
            step={0.5}
            value={aoeRadius}
            style={sliderVars(aoeRadius, 1, 25)}
            onChange={(e) => setAoeRadius(Number(e.target.value))}
          />
        </label>

        <label className="field">
          <span className="field-label">
            <span>Ângulo Cone</span>
            <span className="mono">{Math.round(coneAngleDeg)}°</span>
          </span>
          <input
            type="range"
            className="fanya-range"
            min={15}
            max={160}
            step={5}
            value={coneAngleDeg}
            style={sliderVars(coneAngleDeg, 15, 160)}
            onChange={(e) => setConeAngleDeg(Number(e.target.value))}
          />
        </label>

        <label className="field">
          <span className="field-label">
            <span>Largura Feixe</span>
            <span className="mono">{beamWidth.toFixed(1)}m</span>
          </span>
          <input
            type="range"
            className="fanya-range"
            min={0.6}
            max={6}
            step={0.2}
            value={beamWidth}
            style={sliderVars(beamWidth, 0.6, 6)}
            onChange={(e) => setBeamWidth(Number(e.target.value))}
          />
        </label>

        <label className="field">
          <span className="field-label">
            <span>Meteoros</span>
            <span className="mono">{meteorCount}</span>
          </span>
          <input
            type="range"
            className="fanya-range"
            min={0}
            max={8}
            step={1}
            value={meteorCount}
            style={sliderVars(meteorCount, 0, 8)}
            onChange={(e) => setMeteorCount(Number(e.target.value))}
          />
        </label>

        <label className="field">
          <span className="field-label">
            <span>Recarga (CD)</span>
            <span className="mono">{cooldown.toFixed(1)}s</span>
          </span>
          <input
            type="range"
            className="fanya-range"
            min={0.3}
            max={20}
            step={0.1}
            value={cooldown}
            style={sliderVars(cooldown, 0.3, 20)}
            onChange={(e) => setCooldown(Number(e.target.value))}
          />
        </label>
      </div>

      <label className="field">
        <span className="field-label">
          <span>Custo de Energia</span>
          <span className="mono">{Math.round(energyCost)}</span>
        </span>
        <input
          type="range"
          className="fanya-range"
          min={0}
          max={100}
          step={1}
          value={energyCost}
          style={sliderVars(energyCost, 0, 100)}
          onChange={(e) => setEnergyCost(Number(e.target.value))}
        />
      </label>

      <label className="rumble-toggle-row" style={{ padding: '7px 10px' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.76rem' }}>
          <Sparkles size={13} color="#38bdf8" aria-hidden="true" />
          <strong>Gap-Closer (avança até o alvo)</strong>
        </span>
        <input
          type="checkbox"
          className="fanya-switch"
          checked={isGapCloser}
          onChange={(e) => setIsGapCloser(e.target.checked)}
        />
      </label>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <button
          type="button"
          className="btn btn-amber"
          onClick={() => {
            const draft = buildDraft();
            onSaveOrForkAbility(draft, false, activeEnv?.id);
            onTestAbility(draft.id);
            setStatusNote('Testando na Arena 44×44m!');
          }}
        >
          <Play size={13} fill="currentColor" aria-hidden="true" />
          Testar na Arena
        </button>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              const draft = buildDraft();
              onSaveOrForkAbility(draft, false, activeEnv?.id);
              setStatusNote(`Salvo: ${draft.name}`);
            }}
          >
            <Save size={13} aria-hidden="true" />
            Salvar
          </button>
          <button
            type="button"
            className="btn btn-teal btn-sm"
            onClick={() => {
              const draft = buildDraft();
              onSaveOrForkAbility(draft, true, activeEnv?.id);
              setStatusNote(`Fork criado: ${draft.name}`);
            }}
          >
            <GitFork size={13} aria-hidden="true" />
            Forkar
          </button>
        </div>
      </div>

      {statusNote && (
        <span className="chip chip-success" role="status" style={{ alignSelf: 'flex-start' }}>
          {statusNote}
        </span>
      )}
    </div>
  );
}
