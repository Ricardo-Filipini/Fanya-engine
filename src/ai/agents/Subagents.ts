import { ATMOSPHERE_PRESETS } from '../../core/atmospherePresets';
import type { BlueprintRegistry } from '../../core/BlueprintRegistry';
import {
  AbilityBlueprintSchema,
  EventBlueprintSchema,
  ItemBlueprintSchema,
  PlayerBlueprintSchema,
  ScenarioBlueprintSchema,
  SkillRecordSchema,
  type AbilityBlueprint,
  type AtmospherePreset,
  type AtmosphereState,
  type BlueprintEnvelope,
  type ElementType,
  type EventBlueprint,
  type OkfNodeRecord,
  type PbrMaterialSpec,
  type PlayerBlueprint,
  type ScenarioBlueprint,
  type SkillRecord,
} from '../../core/schemas';
import type { OpenRouterClient } from '../providers/OpenRouterClient';

export interface AttachmentContext {
  name: string;
  kind: 'image' | 'text' | 'glb' | 'url';
  textContent?: string;
  imageDataUrl?: string;
  url?: string;
}

export interface SynthesizedArtifact {
  kind: 'player' | 'item' | 'ability' | 'event' | 'atmosphere' | 'scenario';
  envelope?: BlueprintEnvelope;
  atmospherePatch?: Partial<AtmosphereState>;
  spawnPosition?: [number, number, number];
  forkedFromId?: string | null;
  summary: string;
}

export interface SubagentContext {
  prompt: string;
  registry: BlueprintRegistry;
  skills: SkillRecord[];
  okf: OkfNodeRecord[];
  attachments?: AttachmentContext[];
  activeWorldId?: string;
  retryFeedback?: string[];
  anchorPosition?: [number, number, number];
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function shortId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
}

function capitalize(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : word;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

const FORBIDDEN_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function deepMerge(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = structuredClone(target);
  for (const [k, v] of Object.entries(patch)) {
    if (FORBIDDEN_MERGE_KEYS.has(k)) continue;
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      Object.hasOwn(out, k) &&
      out[k] &&
      typeof out[k] === 'object' &&
      !Array.isArray(out[k])
    ) {
      out[k] = deepMerge(out[k] as Record<string, unknown>, v as Record<string, unknown>);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

/** Builds a non-mutating fork envelope so atomic rollback snapshots stay pure until hot-reload commit. */
function buildForkEnvelope(
  source: BlueprintEnvelope,
  overrides: {
    id?: string;
    name: string;
    description: string;
    tags?: string[];
    payloadPatch: Record<string, unknown>;
    worldId?: string;
  },
): BlueprintEnvelope {
  const now = new Date().toISOString();
  const forkId = overrides.id ?? `${source.id}_fork_${Math.random().toString(36).slice(2, 7)}`;
  const merged = deepMerge(source.payload, overrides.payloadPatch);
  merged.id = forkId;
  merged.name = overrides.name;

  return {
    ...structuredClone(source),
    id: forkId,
    name: overrides.name,
    description: overrides.description,
    tags: Array.from(new Set([...source.tags, ...(overrides.tags ?? []), 'fork', 'ai-generated'])).slice(0, 16),
    worldId: overrides.worldId ?? source.worldId,
    parentId: source.id,
    ownerId: 'local-creator',
    createdAt: now,
    updatedAt: now,
    payload: merged,
  };
}

function buildNewEnvelope(
  kind: BlueprintEnvelope['kind'],
  payload: Record<string, unknown> & { id: string; name: string },
  description: string,
  tags: string[],
  worldId?: string,
): BlueprintEnvelope {
  const now = new Date().toISOString();
  return {
    id: payload.id,
    kind,
    name: payload.name,
    description,
    tags: Array.from(new Set([...tags, 'ai-generated'])).slice(0, 16),
    worldId,
    parentId: null,
    ownerId: 'local-creator',
    visibility: 'public',
    license: 'GENERATED',
    createdAt: now,
    updatedAt: now,
    payload,
  };
}

interface ColorEntry {
  terms: string[];
  label: string;
  albedo: string;
  secondary: string;
  accent: string;
  emissive: string;
  metalness?: number;
  roughness?: number;
  clearcoat?: number;
}

const COLOR_LEXICON: ColorEntry[] = [
  { terms: ['dourado', 'dourada', 'ouro', 'gold', 'golden'], label: 'Dourado', albedo: '#eab308', secondary: '#713f12', accent: '#fde047', emissive: '#f59e0b', metalness: 0.92, roughness: 0.16, clearcoat: 0.7 },
  { terms: ['vermelho', 'vermelha', 'red', 'rubi', 'carmesim', 'scarlet'], label: 'Vermelho', albedo: '#dc2626', secondary: '#450a0a', accent: '#f87171', emissive: '#ef4444', clearcoat: 0.85 },
  { terms: ['cobalto', 'cobalt'], label: 'Cobalto', albedo: '#1d4ed8', secondary: '#0f172a', accent: '#38bdf8', emissive: '#0284c7', clearcoat: 0.75 },
  { terms: ['azul', 'blue', 'safira', 'sapphire'], label: 'Azul', albedo: '#2563eb', secondary: '#172554', accent: '#60a5fa', emissive: '#38bdf8' },
  { terms: ['esmeralda', 'emerald'], label: 'Esmeralda', albedo: '#059669', secondary: '#064e3b', accent: '#34d399', emissive: '#10b981', clearcoat: 0.65 },
  { terms: ['verde', 'green', 'jade'], label: 'Verde', albedo: '#16a34a', secondary: '#14532d', accent: '#4ade80', emissive: '#22c55e' },
  { terms: ['prata', 'prateado', 'prateada', 'silver'], label: 'Prateado', albedo: '#cbd5e1', secondary: '#334155', accent: '#e2e8f0', emissive: '#94a3b8', metalness: 0.9, roughness: 0.18 },
  { terms: ['preto', 'preta', 'negro', 'negra', 'black', 'obsidiana', 'obsidian'], label: 'Obsidiana', albedo: '#1e293b', secondary: '#090d16', accent: '#64748b', emissive: '#475569', metalness: 0.65, roughness: 0.28 },
  { terms: ['branco', 'branca', 'white', 'marfim', 'ivory', 'neve'], label: 'Marfim', albedo: '#e2e8f0', secondary: '#475569', accent: '#bae6fd', emissive: '#e0f2fe', roughness: 0.32 },
  { terms: ['ciano', 'cyan', 'turquesa', 'turquoise'], label: 'Ciano', albedo: '#0891b2', secondary: '#083344', accent: '#22d3ee', emissive: '#06b6d4', clearcoat: 0.8 },
  { terms: ['laranja', 'orange', 'ambar', 'amber'], label: 'Âmbar', albedo: '#ea580c', secondary: '#431407', accent: '#fb923c', emissive: '#f97316' },
  { terms: ['roxo', 'roxa', 'purple', 'violeta', 'violet'], label: 'Violeta', albedo: '#7c3aed', secondary: '#2e1065', accent: '#c084fc', emissive: '#a855f7' },
  { terms: ['rosa', 'pink', 'magenta'], label: 'Magenta', albedo: '#db2777', secondary: '#500724', accent: '#f472b6', emissive: '#ec4899' },
];

interface ElementEntry {
  element: ElementType;
  terms: string[];
  label: string;
  albedo: string;
  secondary: string;
  accent: string;
  emissive: string;
  emissiveIntensity: number;
  abilityId: string;
  atmosphere: AtmospherePreset;
}

const ELEMENT_LEXICON: ElementEntry[] = [
  { element: 'ice', terms: ['gelo', 'gelado', 'gelada', 'glacial', 'frost', 'ice', 'crio', 'cryo', 'neve', 'snow'], label: 'de Gelo', albedo: '#bfe8ff', secondary: '#1a3b5c', accent: '#38bdf8', emissive: '#38bdf8', emissiveIntensity: 1.6, abilityId: 'ab_frost_nova', atmosphere: 'frost_dawn' },
  { element: 'lightning', terms: ['eletric', 'raio', 'relampag', 'trovao', 'tempest', 'storm', 'lightning', 'thunder', 'plasma', 'volt'], label: 'Elétrico', albedo: '#38bdf8', secondary: '#0c2340', accent: '#7dd3fc', emissive: '#22d3ee', emissiveIntensity: 2.3, abilityId: 'ab_storm_bolt', atmosphere: 'electric_storm' },
  { element: 'fire', terms: ['fogo', 'igneo', 'chama', 'flame', 'fire', 'lava', 'vulc', 'infernal', 'brasa', 'magma'], label: 'de Fogo', albedo: '#c2410c', secondary: '#2b1410', accent: '#fb923c', emissive: '#f97316', emissiveIntensity: 2.0, abilityId: 'ab_dragon_breath', atmosphere: 'volcanic_dusk' },
  { element: 'water', terms: ['agua', 'water', 'mare', 'oceano', 'aqua', 'hydro', 'tsunami', 'maritimo'], label: 'das Marés', albedo: '#0284c7', secondary: '#0c4a6e', accent: '#7dd3fc', emissive: '#0ea5e9', emissiveIntensity: 1.3, abilityId: 'ab_water_wave', atmosphere: 'electric_storm' },
  { element: 'shadow', terms: ['sombra', 'shadow', 'trevas', 'abissal', 'void', 'necro', 'escuridao', 'noturn'], label: 'das Sombras', albedo: '#312e81', secondary: '#09090b', accent: '#a855f7', emissive: '#7c3aed', emissiveIntensity: 1.7, abilityId: 'ab_storm_bolt', atmosphere: 'starry_night' },
  { element: 'solar', terms: ['solar', 'luz', 'light', 'sagrado', 'celestial', 'aurora', 'radiante'], label: 'Solar', albedo: '#f59e0b', secondary: '#451a03', accent: '#fef08a', emissive: '#fbbf24', emissiveIntensity: 1.8, abilityId: 'ab_solar_slash', atmosphere: 'golden_sunset' },
  { element: 'arcane', terms: ['arcano', 'arcane', 'runic', 'mistic', 'mystic', 'cosmic', 'estelar', 'magico'], label: 'Arcano', albedo: '#6366f1', secondary: '#1e1b4b', accent: '#38bdf8', emissive: '#818cf8', emissiveIntensity: 2.0, abilityId: 'ab_plasma_lance', atmosphere: 'deep_space' },
];

function detectColor(normText: string): ColorEntry | null {
  for (const entry of COLOR_LEXICON) {
    if (entry.terms.some((term) => new RegExp(`\\b${term}\\b`).test(normText))) {
      return entry;
    }
  }
  return null;
}

function detectElement(normText: string): ElementEntry | null {
  for (const entry of ELEMENT_LEXICON) {
    if (entry.terms.some((term) => normText.includes(term))) {
      return entry;
    }
  }
  return null;
}

function detectScaleModifier(normText: string): { multiplier: number; label: string } | null {
  if (/(colossal|titanico|gigantesco|titan\b)/.test(normText)) {
    return { multiplier: 1.95, label: 'Colossal' };
  }
  if (/(gigante|giant|enorme|huge|massive)/.test(normText)) {
    return { multiplier: 1.65, label: 'Gigante' };
  }
  if (/(anciao|elder|alfa|alpha|supremo|lendario)/.test(normText)) {
    return { multiplier: 1.45, label: 'Alfa' };
  }
  if (/(grande|big|large)/.test(normText)) {
    return { multiplier: 1.25, label: 'Grande' };
  }
  if (/(mini|tiny|pequeno|pequena|small|anao|bebe|filhote)/.test(normText)) {
    return { multiplier: 0.65, label: 'Mini' };
  }
  return null;
}

/** Extracts a narrow local phrase around a noun so modifiers like "lobo gigante" stay scoped to the wolf. */
function extractLocalClause(normPrompt: string, keywordRegex: RegExp): string {
  const segments = normPrompt.split(/\b(?:com|and|with|e um|e uma|e o|e a|mais|,|;)\b/);
  for (const seg of segments) {
    if (keywordRegex.test(seg)) {
      return seg.trim();
    }
  }
  return normPrompt;
}

function detectDurationSec(normPrompt: string, fallback = 120): number {
  const minMatch = normPrompt.match(/(\d+(?:[.,]\d+)?)\s*(?:minuto|minutos|minute|minutes|min)\b/);
  if (minMatch) {
    const mins = Number.parseFloat(minMatch[1].replace(',', '.'));
    if (Number.isFinite(mins)) return Math.round(clamp(mins * 60, 15, 600));
  }
  const secMatch = normPrompt.match(/(\d+)\s*(?:segundo|segundos|second|seconds|seg|sec|s)\b/);
  if (secMatch) {
    const secs = Number.parseInt(secMatch[1], 10);
    if (Number.isFinite(secs)) return Math.round(clamp(secs, 15, 600));
  }
  return fallback;
}

function extractAttachmentNotes(attachments?: AttachmentContext[]): {
  note: string;
  imageDataUrl?: string;
  jsonHints?: Record<string, unknown>;
} {
  if (!attachments || attachments.length === 0) return { note: '' };
  const notes: string[] = [];
  let imageDataUrl: string | undefined;
  let jsonHints: Record<string, unknown> | undefined;

  for (const att of attachments) {
    if (att.kind === 'image' && att.imageDataUrl) {
      imageDataUrl = att.imageDataUrl;
      notes.push(`imagem de referência "${att.name}"`);
    } else if (att.kind === 'text' && att.textContent) {
      notes.push(`arquivo "${att.name}" (${att.textContent.slice(0, 60).replace(/\s+/g, ' ')})`);
      if (att.name.toLowerCase().endsWith('.json')) {
        try {
          const parsed = JSON.parse(att.textContent) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            jsonHints = parsed as Record<string, unknown>;
          }
        } catch {
          // Non-JSON text attachment ignored safely
        }
      }
    } else if (att.kind === 'glb') {
      notes.push(`GLB "${att.name}"`);
    } else if (att.kind === 'url' && att.url) {
      notes.push(`URL "${att.url}"`);
    }
  }

  return {
    note: notes.length > 0 ? ` [Ref: ${notes.join(', ')}]` : '',
    imageDataUrl,
    jsonHints,
  };
}

function applyMaterialPatch(
  base: PbrMaterialSpec,
  color: ColorEntry | null,
  element: ElementEntry | null,
  isMetallicArmor = false,
): PbrMaterialSpec {
  const next: PbrMaterialSpec = { ...base };
  if (element) {
    next.albedo = element.albedo;
    next.secondaryColor = element.secondary;
    next.accentColor = element.accent;
    next.emissive = element.emissive;
    next.emissiveIntensity = Math.min(3.5, element.emissiveIntensity);
    next.fresnelRim = Math.min(2.0, Math.max(base.fresnelRim, 1.0));
  }
  if (color) {
    next.albedo = color.albedo;
    next.secondaryColor = color.secondary;
    next.accentColor = color.accent;
    if (!element) {
      next.emissive = color.emissive;
      next.emissiveIntensity = Math.min(2.4, Math.max(base.emissiveIntensity, 0.9));
    }
    if (color.metalness !== undefined) next.metalness = color.metalness;
    if (color.roughness !== undefined) next.roughness = color.roughness;
    if (color.clearcoat !== undefined) next.clearcoat = color.clearcoat;
  }
  if (isMetallicArmor) {
    next.metalness = Math.max(next.metalness, 0.85);
    next.roughness = Math.min(next.roughness, 0.25);
    next.clearcoat = Math.max(next.clearcoat, 0.55);
  }
  return next;
}

export function detectAtmospherePreset(normPrompt: string): AtmospherePreset | null {
  if (/(por do sol|poente|entardecer|sunset|golden hour|dusk dourado)/.test(normPrompt)) return 'golden_sunset';
  if (
    /(tempestade|tormenta|trovoada|chuva|storm|thunder)/.test(normPrompt) ||
    (/(eletric|relampag)/.test(normPrompt) && /(ceu|clima|tempo|sky|weather|atmosfera|atmosphere|noite|mar)/.test(normPrompt))
  ) {
    return 'electric_storm';
  }
  if (/(noite|estrelad|luar|night|midnight|starry)/.test(normPrompt)) return 'starry_night';
  if (/(vulca|lava|inferno|magma|volcan)/.test(normPrompt)) return 'volcanic_dusk';
  if (/(espaco|orbita|cosmos|estelar|deep space|galaxia)/.test(normPrompt)) return 'deep_space';
  if (/(amanhecer gelado|neve|glacial|frost dawn|aurora gelada|inverno|artico)/.test(normPrompt)) return 'frost_dawn';
  if (/(dia alpino|dia claro|manha|ensolarado|alpine day|sunny|meio dia)/.test(normPrompt)) return 'alpine_day';
  return null;
}

function buildContextPrompt(ctx: SubagentContext): string {
  const skillText = ctx.skills.map((s) => `### SKILL ${s.name} v${s.version}\n${s.contentMd.slice(0, 1400)}`).join('\n\n');
  const okfText = ctx.okf.map((n) => `### OKF ${n.id}\n${n.contentMd.slice(0, 1200)}`).join('\n\n');
  const attText = (ctx.attachments ?? [])
    .filter((a) => a.textContent)
    .map((a) => `Anexo ${a.name}: ${a.textContent!.slice(0, 800)}`)
    .join('\n');
  const retry = ctx.retryFeedback?.length
    ? `\nCORREÇÕES OBRIGATÓRIAS DO VALIDADOR:\n- ${ctx.retryFeedback.join('\n- ')}`
    : '';
  return [skillText, okfText, attText, retry].filter(Boolean).join('\n\n');
}

function offsetPos(base: [number, number, number] | undefined, dx: number, dy: number, dz: number): [number, number, number] {
  const [x, y, z] = base ?? [0, 3, 2];
  return [
    clamp(Math.round((x + dx) * 10) / 10, -250, 250),
    clamp(Math.round((y + dy) * 10) / 10, -20, 180),
    clamp(Math.round((z + dz) * 10) / 10, -250, 250),
  ];
}

export class AssetVisualSubagent {
  constructor(private readonly openRouter?: OpenRouterClient) {}

  async synthesize(ctx: SubagentContext): Promise<SynthesizedArtifact[]> {
    const attInfo = extractAttachmentNotes(ctx.attachments);

    if (this.openRouter?.isConfigured()) {
      try {
        const llmArtifacts = await this.synthesizeWithOpenRouter(ctx, attInfo.imageDataUrl);
        if (llmArtifacts.length > 0) return llmArtifacts;
      } catch {
        // Graceful fallback to deterministic Local Synthesizer (warning surfaced by Orchestrator)
      }
    }

    return this.synthesizeLocal(ctx, attInfo);
  }

  private async synthesizeWithOpenRouter(
    ctx: SubagentContext,
    imageDataUrl?: string,
  ): Promise<SynthesizedArtifact[]> {
    const catalogSummary = ctx.registry
      .search(ctx.prompt, undefined, 6)
      .map((bp) => `- ${bp.id} (${bp.kind}): ${bp.name} [${bp.tags.join(',')}]`)
      .join('\n');

    const system = [
      'Você é o AssetVisualSubagent da Fanya Engine 3D (contexto isolado).',
      'Regra Catalog-First: prefira FORK de blueprints existentes retornando parentId.',
      'Retorne APENAS JSON: {"artifacts": [{"kind": "player"|"item", "forkedFromId": string|null, "summary": string, "payload": PlayerBlueprint|ItemBlueprint}]}.',
      'Limites: player.scale em [0.4,6], item.scale em [0.1,25], emissiveIntensity<=4.0.',
      buildContextPrompt(ctx),
    ].join('\n\n');

    const user = `Pedido: "${ctx.prompt}"\nCatálogo compatível:\n${catalogSummary || '(nenhum match direto)'}`;
    const res = await this.openRouter!.chatJson<{
      artifacts?: Array<{
        kind?: 'player' | 'item';
        forkedFromId?: string | null;
        summary?: string;
        payload?: Record<string, unknown>;
      }>;
    }>(imageDataUrl ? 'vision' : 'fast', system, user, imageDataUrl, {
      bypassCache: Boolean(ctx.retryFeedback?.length),
    });

    if (!Array.isArray(res.artifacts)) return [];

    const out: SynthesizedArtifact[] = [];
    for (const raw of res.artifacts.slice(0, 3)) {
      if (!raw.payload || (raw.kind !== 'player' && raw.kind !== 'item')) continue;
      const schema = raw.kind === 'player' ? PlayerBlueprintSchema : ItemBlueprintSchema;
      const parsed = schema.safeParse(raw.payload);
      if (!parsed.success) continue;
      const payload = parsed.data as Record<string, unknown> & { id: string; name: string };
      const source = raw.forkedFromId ? ctx.registry.get(raw.forkedFromId) : undefined;
      const env = source
        ? buildForkEnvelope(source, {
            id: payload.id,
            name: payload.name,
            description: raw.summary ?? source.description,
            payloadPatch: payload,
            worldId: ctx.activeWorldId,
          })
        : buildNewEnvelope(raw.kind, payload, raw.summary ?? payload.name, [raw.kind], ctx.activeWorldId);
      out.push({
        kind: raw.kind,
        envelope: env,
        spawnPosition: offsetPos(ctx.anchorPosition, 3.5 + out.length * 4, 0, -2),
        forkedFromId: source?.id ?? null,
        summary: raw.summary ?? `${raw.kind} "${payload.name}" criado via OpenRouter.`,
      });
    }
    return out;
  }

  private synthesizeLocal(
    ctx: SubagentContext,
    attInfo: ReturnType<typeof extractAttachmentNotes>,
  ): SynthesizedArtifact[] {
    const norm = normalizeText(ctx.prompt);
    const globalColor = detectColor(norm);
    const globalElement = detectElement(norm);
    const artifacts: SynthesizedArtifact[] = [];
    let spawnOffset = 0;

    const jsonScaleHint =
      typeof attInfo.jsonHints?.scale === 'number' && Number.isFinite(attInfo.jsonHints.scale)
        ? attInfo.jsonHints.scale
        : undefined;

    const pushPlayerFork = (
      sourceId: string,
      opts: {
        clauseRegex: RegExp;
        fallbackName: string;
        archetypeOverride?: PlayerBlueprint['archetype'];
        decisionArchetype?: PlayerBlueprint['decisionModel']['archetype'];
        mountable?: boolean;
        canFly?: boolean;
        equippedItems?: string[];
        extraAbilities?: string[];
        factionOverride?: PlayerBlueprint['faction'];
        metallicArmor?: boolean;
        exactScale?: number;
        inheritGlobalElement?: boolean;
      },
    ): boolean => {
      const sourceEnv =
        ctx.registry.get(sourceId) ??
        ctx.registry.search(opts.fallbackName, 'player', 1)[0];
      if (!sourceEnv || sourceEnv.kind !== 'player') return false;
      const basePlayer = ctx.registry.getPlayer(sourceEnv.id);
      if (!basePlayer) return false;

      const clause = extractLocalClause(norm, opts.clauseRegex);
      const localColor = detectColor(clause) ?? globalColor;
      const localElement = detectElement(clause) ?? (opts.inheritGlobalElement !== false ? globalElement : null);
      const localScale = detectScaleModifier(clause);

      const scaleFactor =
        opts.exactScale ??
        jsonScaleHint ??
        (localScale ? localScale.multiplier : basePlayer.scale);

      const clampedScale = clamp(scaleFactor, 0.4, 6.0);
      const powerMult = clamp(clampedScale / Math.max(0.8, basePlayer.scale), 0.7, 2.5);

      const nameParts = [opts.fallbackName];
      if (localColor && !opts.fallbackName.toLowerCase().includes(localColor.label.toLowerCase())) {
        nameParts.push(localColor.label);
      }
      if (localElement && !normalizeText(nameParts.join(' ')).includes(normalizeText(localElement.label.replace(/^de |^das /, '')))) {
        nameParts.push(localElement.label);
      }
      if (localScale && !normalizeText(nameParts.join(' ')).includes(normalizeText(localScale.label))) {
        nameParts.push(localScale.label);
      }
      const finalName = nameParts.join(' ').slice(0, 78);

      const updatedMaterial = applyMaterialPatch(
        basePlayer.material,
        localColor,
        localElement,
        opts.metallicArmor,
      );

      const abilitySet = new Set(basePlayer.abilityIds);
      if (localElement) abilitySet.add(localElement.abilityId);
      if (opts.extraAbilities) {
        for (const ab of opts.extraAbilities) abilitySet.add(ab);
      }

      const nextPayload: Record<string, unknown> = {
        archetype: opts.archetypeOverride ?? basePlayer.archetype,
        faction: opts.factionOverride ?? basePlayer.faction,
        scale: Math.round(clampedScale * 100) / 100,
        mountable: opts.mountable ?? basePlayer.mountable,
        canFly: opts.canFly ?? basePlayer.canFly,
        auraElement: localElement?.element ?? basePlayer.auraElement,
        material: updatedMaterial,
        stats: {
          maxHp: Math.round(clamp(basePlayer.stats.maxHp * (powerMult > 1.1 ? powerMult : 1.05), 10, 5000)),
          maxEnergy: Math.round(clamp(basePlayer.stats.maxEnergy * (powerMult > 1.1 ? 1.25 : 1), 10, 1000)),
          attack: Math.round(clamp(basePlayer.stats.attack * (powerMult > 1.1 ? powerMult * 0.92 : 1.08), 1, 300)),
          defense: Math.round(clamp(basePlayer.stats.defense + (opts.metallicArmor ? 6 : 2), 0, 120)),
          speed: Math.round(clamp(basePlayer.stats.speed * (localScale?.multiplier === 0.65 ? 1.18 : 1.0), 1, 40) * 10) / 10,
        },
        equippedItemIds: opts.equippedItems ?? basePlayer.equippedItemIds,
        abilityIds: Array.from(abilitySet).slice(0, 8),
        decisionModel: {
          ...basePlayer.decisionModel,
          archetype: opts.decisionArchetype ?? basePlayer.decisionModel.archetype,
          elementalFocus: localElement?.element ?? basePlayer.decisionModel.elementalFocus,
        },
      };

      const env = buildForkEnvelope(sourceEnv, {
        name: finalName,
        description: `Fork de ${sourceEnv.name}${localElement ? ` (${localElement.label})` : ''}${localColor ? ` cor ${localColor.label}` : ''}.${attInfo.note}`,
        tags: [
          localElement?.element ?? '',
          localColor?.label.toLowerCase() ?? '',
          opts.mountable ? 'montaria' : '',
          localScale ? localScale.label.toLowerCase() : '',
        ].filter(Boolean),
        payloadPatch: nextPayload,
        worldId: ctx.activeWorldId,
      });

      artifacts.push({
        kind: 'player',
        envelope: env,
        spawnPosition: offsetPos(ctx.anchorPosition, 3 + spawnOffset * 3.8, opts.canFly ? 6 : 0, -2 - spawnOffset * 1.5),
        forkedFromId: sourceEnv.id,
        summary: `Fork de "${sourceEnv.name}" -> "${finalName}" (scale ${clampedScale.toFixed(2)}x${localElement ? `, aura ${localElement.element}` : ''}${opts.mountable ? ', montável' : ''}).${attInfo.note}`,
      });
      spawnOffset++;
      return true;
    };

    const pushItemFork = (
      sourceId: string,
      opts: {
        clauseRegex: RegExp;
        fallbackName: string;
        speedBoost?: number;
        attackBoost?: number;
      },
    ): boolean => {
      const sourceEnv =
        ctx.registry.get(sourceId) ??
        ctx.registry.search(opts.fallbackName, 'item', 1)[0];
      if (!sourceEnv || sourceEnv.kind !== 'item') return false;
      const baseItem = ctx.registry.getItem(sourceEnv.id);
      if (!baseItem) return false;

      const clause = extractLocalClause(norm, opts.clauseRegex);
      const localColor = detectColor(clause) ?? globalColor;
      const localElement = detectElement(clause) ?? globalElement;
      const localScale = detectScaleModifier(clause);

      const nameParts = [opts.fallbackName];
      if (localColor && !normalizeText(opts.fallbackName).includes(normalizeText(localColor.label))) {
        nameParts.push(localColor.label);
      }
      if (localElement && !normalizeText(nameParts.join(' ')).includes(normalizeText(localElement.label.replace(/^de |^das /, '')))) {
        nameParts.push(localElement.label);
      }
      const finalName = nameParts.join(' ').slice(0, 78);
      const isTurbo = /(turbo|nitro|veloz|rapido|super|hiper)/.test(clause);

      const updatedMaterial = applyMaterialPatch(baseItem.material, localColor, localElement, true);
      const nextScale = clamp(localScale ? baseItem.scale * localScale.multiplier : baseItem.scale, 0.1, 25.0);
      const nextSpeed = clamp(baseItem.maxSpeed + (opts.speedBoost ?? (isTurbo ? 8 : 0)), 1, 70);

      const env = buildForkEnvelope(sourceEnv, {
        name: finalName,
        description: `Fork modular de ${sourceEnv.name}${isTurbo ? ' (Turbo)' : ''}.${attInfo.note}`,
        tags: [
          localElement?.element ?? '',
          localColor?.label.toLowerCase() ?? '',
          isTurbo ? 'turbo' : '',
        ].filter(Boolean),
        payloadPatch: {
          element: localElement?.element ?? baseItem.element,
          scale: Math.round(nextScale * 100) / 100,
          maxSpeed: Math.round(nextSpeed),
          material: updatedMaterial,
          modifiers: {
            ...baseItem.modifiers,
            attackBonus: clamp(baseItem.modifiers.attackBonus + (opts.attackBoost ?? 4), -50, 250),
            speedBonus: clamp(baseItem.modifiers.speedBonus + (isTurbo ? 10 : 0), -20, 60),
            elementOverride: localElement?.element ?? baseItem.modifiers.elementOverride,
          },
        },
        worldId: ctx.activeWorldId,
      });

      artifacts.push({
        kind: 'item',
        envelope: env,
        spawnPosition: offsetPos(ctx.anchorPosition, 5 + spawnOffset * 4.5, baseItem.vehicleClass === 'spaceship' ? 4 : 0.4, 2),
        forkedFromId: sourceEnv.id,
        summary: `Fork de "${sourceEnv.name}" -> "${finalName}"${baseItem.itemType === 'vehicle' ? ` (maxSpeed ${Math.round(nextSpeed)})` : ''}.${attInfo.note}`,
      });
      spawnOffset++;
      return true;
    };

    // Match composite players first (knight + wolf, orc, dragon, horse, mage, golem)
    if (/(cavaleiro|knight|paladino|paladin)/.test(norm)) {
      const clause = extractLocalClause(norm, /(cavaleiro|knight|paladino|paladin)/);
      const isIce = detectElement(clause)?.element === 'ice' || (globalElement?.element === 'ice' && !/(mago|dragao)/.test(clause));
      pushPlayerFork('pl_knight_solar', {
        clauseRegex: /(cavaleiro|knight|paladino|paladin)/,
        fallbackName: 'Cavaleiro',
        metallicArmor: true,
        equippedItems: isIce ? ['item_frost_halberd', 'item_royal_shield'] : ['item_solar_sword', 'item_royal_shield'],
        extraAbilities: isIce ? ['ab_frost_nova', 'ab_hero_dash', 'ab_solar_heal'] : ['ab_solar_slash', 'ab_hero_dash'],
        exactScale: detectScaleModifier(clause)?.multiplier ?? 1.08,
      });
    }

    if (/(lobo|wolf|warg)/.test(norm)) {
      const clause = extractLocalClause(norm, /(lobo|wolf|warg)/);
      const isGiant = /(gigante|giant|enorme|huge)/.test(clause);
      pushPlayerFork('pl_frost_wolf', {
        clauseRegex: /(lobo|wolf|warg)/,
        fallbackName: 'Lobo',
        mountable: true,
        exactScale: isGiant ? 1.65 : detectScaleModifier(clause)?.multiplier,
      });
    }

    if (/(dragao|dragon|wyvern|drake)/.test(norm)) {
      pushPlayerFork('pl_dragon_elder', {
        clauseRegex: /(dragao|dragon|wyvern|drake)/,
        fallbackName: 'Dragão',
        mountable: true,
        canFly: true,
        decisionArchetype: 'boss_adaptive',
        factionOverride: /(aliad|meu|ally|montaria)/.test(norm) ? 'allies' : 'enemies',
      });
    }

    if (/(cavalo|corcel|horse|steed|garanhao|unicor)/.test(norm)) {
      pushPlayerFork('pl_warhorse', {
        clauseRegex: /(cavalo|corcel|horse|steed|garanhao|unicor)/,
        fallbackName: 'Corcel',
        mountable: true,
      });
    }

    if (/(orc|ogro|ogre)/.test(norm)) {
      const wantsBoss = /(chefe|boss|gigante|giant|rei|lider)/.test(norm);
      const hasArmor = /(armadura|armor|dourad|ouro|metal)/.test(norm);
      pushPlayerFork(wantsBoss ? 'pl_orc_boss' : 'pl_orc_warrior', {
        clauseRegex: /(orc|ogro|ogre)/,
        fallbackName: wantsBoss ? 'Chefe Orc' : 'Orc',
        metallicArmor: hasArmor,
        factionOverride: /(aliad|ally)/.test(norm) ? 'allies' : 'enemies',
        exactScale: wantsBoss ? 1.85 : undefined,
      });
    }

    if (/(mago|mage|feiticeiro|wizard|bruxo|arcanista|clerigo)/.test(norm)) {
      pushPlayerFork('pl_royal_guard', {
        clauseRegex: /(mago|mage|feiticeiro|wizard|bruxo|arcanista|clerigo)/,
        fallbackName: 'Mago',
        archetypeOverride: 'mage',
        decisionArchetype: 'tactical_ranged',
        equippedItems: ['item_crystal'],
        extraAbilities: ['ab_storm_bolt', 'ab_frost_nova', 'ab_solar_heal'],
      });
    }

    if (/(golem|tita\b|colosso|sentinela de pedra)/.test(norm)) {
      pushPlayerFork('pl_orc_boss', {
        clauseRegex: /(golem|tita\b|colosso|sentinela de pedra)/,
        fallbackName: 'Golem',
        archetypeOverride: 'golem',
        decisionArchetype: 'boss_adaptive',
        metallicArmor: true,
        exactScale: 1.75,
        extraAbilities: ['ab_orc_smash', 'ab_frost_nova'],
      });
    }

    if (/(pirata|corsario)/.test(norm)) {
      pushPlayerFork('pl_pirate_raider', {
        clauseRegex: /(pirata|corsario)/,
        fallbackName: 'Corsário',
      });
    }

    // Match vehicles & items
    if (/(carro|car\b|coupe|buggy|veiculo turbo|bolide)/.test(norm)) {
      pushItemFork('veh_turbo_car', {
        clauseRegex: /(carro|car\b|coupe|buggy|veiculo turbo|bolide)/,
        fallbackName: 'Coupé Turbo',
        speedBoost: 6,
      });
    }

    if (/(galeao|navio|barco|ship|fragata|caravela)/.test(norm)) {
      const isPirate = /(pirata|corsario)/.test(norm);
      pushItemFork(isPirate ? 'veh_pirate_ship' : 'veh_galleon', {
        clauseRegex: /(galeao|navio|barco|ship|fragata|caravela)/,
        fallbackName: isPirate ? 'Fragata Corsária' : 'Galeão',
      });
    }

    if (/(nave|starfighter|espacial|caca estelar|spaceship|foguet)/.test(norm)) {
      pushItemFork('veh_starfighter', {
        clauseRegex: /(nave|starfighter|espacial|caca estelar|spaceship|foguet)/,
        fallbackName: 'Nave Estelar',
        speedBoost: 8,
      });
    }

    if (/(espada|lamina|sword|blade)/.test(norm) && !/(cavaleiro|knight)/.test(norm)) {
      pushItemFork('item_solar_sword', {
        clauseRegex: /(espada|lamina|sword|blade)/,
        fallbackName: 'Lâmina',
        attackBoost: 10,
      });
    }

    if (/(machado|axe)/.test(norm)) {
      pushItemFork('item_orc_axe', {
        clauseRegex: /(machado|axe)/,
        fallbackName: 'Machado',
        attackBoost: 12,
      });
    }

    if (/(alabarda|halberd|lanca|spear)/.test(norm)) {
      pushItemFork('item_frost_halberd', {
        clauseRegex: /(alabarda|halberd|lanca|spear)/,
        fallbackName: 'Alabarda',
        attackBoost: 10,
      });
    }

    if (/(escudo|shield|egide)/.test(norm) && !/(cavaleiro|knight)/.test(norm)) {
      pushItemFork('item_royal_shield', {
        clauseRegex: /(escudo|shield|egide)/,
        fallbackName: 'Égide',
      });
    }

    // Fallback catalog-first search if prompt asked to fork/create something unrecognized
    if (artifacts.length === 0 && /(fork|forke|crie|criar|create|gera|spawn|adicion|personagem|heroi|monstro|inimigo)/.test(norm)) {
      const hits = ctx.registry.search(ctx.prompt, undefined, 1);
      const top = hits[0];
      if (top && top.kind === 'player') {
        pushPlayerFork(top.id, {
          clauseRegex: /.+/,
          fallbackName: capitalize(top.name.split(' ')[0] || 'Herói'),
        });
      } else if (top && top.kind === 'item') {
        pushItemFork(top.id, {
          clauseRegex: /.+/,
          fallbackName: capitalize(top.name.split(' ')[0] || 'Item'),
        });
      }
    }

    return artifacts;
  }
}

export class WorldScenarioSubagent {
  constructor(private readonly openRouter?: OpenRouterClient) {}

  async synthesize(ctx: SubagentContext): Promise<SynthesizedArtifact[]> {
    const norm = normalizeText(ctx.prompt);

    if (this.openRouter?.isConfigured()) {
      try {
        const system = [
          'Você é o WorldScenarioSubagent da Fanya Engine 3D (contexto isolado).',
          'Retorne APENAS JSON válido: {"atmospherePatch": Partial<AtmosphereState> | null, "scenario": ScenarioBlueprint | null, "summary": string}.',
          'Mantenha fogDensity em [0.0002, 0.015] e transições uniform-only.',
          buildContextPrompt(ctx),
        ].join('\n\n');
        const res = await this.openRouter.chatJson<{
          atmospherePatch?: Record<string, unknown> | null;
          scenario?: Record<string, unknown> | null;
          summary?: string;
        }>('fast', system, `Pedido: "${ctx.prompt}"`, undefined, {
          bypassCache: Boolean(ctx.retryFeedback?.length),
        });

        const out: SynthesizedArtifact[] = [];
        if (res.atmospherePatch && typeof res.atmospherePatch === 'object') {
          out.push({
            kind: 'atmosphere',
            atmospherePatch: res.atmospherePatch as Partial<AtmosphereState>,
            summary: res.summary ?? 'Atmosfera atualizada via OpenRouter.',
          });
        }
        if (res.scenario && typeof res.scenario === 'object') {
          const parsed = ScenarioBlueprintSchema.safeParse(res.scenario);
          if (parsed.success) {
            out.push({
              kind: 'scenario',
              envelope: buildNewEnvelope(
                'scenario',
                parsed.data as Record<string, unknown> & { id: string; name: string },
                res.summary ?? parsed.data.name,
                [parsed.data.biome, 'cenario'],
                ctx.activeWorldId,
              ),
              summary: res.summary ?? `Cenário "${parsed.data.name}" sintetizado.`,
            });
          }
        }
        if (out.length > 0) return out;
      } catch {
        // Fallback to Local Synthesizer
      }
    }

    const out: SynthesizedArtifact[] = [];
    const preset = detectAtmospherePreset(norm);
    const wantsScenario = /(novo cenario|novo bioma|criar bioma|criar cenario|new biome|new scenario|cidadela de gelo)/.test(norm);

    if (wantsScenario) {
      const biome: ScenarioBlueprint['biome'] = /(vulca|lava)/.test(norm)
        ? 'volcanic_peak'
        : /(gelo|neve|frost|cidadela)/.test(norm)
          ? 'frost_citadel'
          : /(espaco|orbita)/.test(norm)
            ? 'orbital_space'
            : /(mar|arquipelago|tempestade|ilha)/.test(norm)
              ? 'storm_archipelago'
              : /(neon|pista|corrida)/.test(norm)
                ? 'neon_alpine'
                : 'valley_coast';
      const chosenPreset = preset ?? (biome === 'volcanic_peak' ? 'volcanic_dusk' : biome === 'frost_citadel' ? 'frost_dawn' : 'golden_sunset');
      const scenario: ScenarioBlueprint = {
        id: shortId('sc'),
        name: `Cenário ${biome.replace('_', ' ')}`,
        worldId: ctx.activeWorldId,
        biome,
        size: 260,
        gravityMultiplier: biome === 'orbital_space' ? 0 : 1,
        waterEnabled: biome === 'valley_coast' || biome === 'storm_archipelago',
        waterConductive: biome === 'storm_archipelago',
        atmospherePreset: chosenPreset,
        terrainSeed: Math.floor(1000 + Math.random() * 9000),
        landmarks: [
          { label: 'Marco Central', kind: 'checkpoint', x: 0, y: 4, z: 0 },
          { label: 'Cume Principal', kind: 'summit', x: 18, y: 14, z: -28 },
        ],
      };
      out.push({
        kind: 'scenario',
        envelope: buildNewEnvelope(
          'scenario',
          scenario as unknown as Record<string, unknown> & { id: string; name: string },
          `Cenário ${biome} com atmosfera ${chosenPreset}.`,
          [biome, 'cenario'],
          ctx.activeWorldId,
        ),
        summary: `Novo cenário "${scenario.name}" criado (${biome}).`,
      });
    }

    if (preset) {
      const base = structuredClone(ATMOSPHERE_PRESETS[preset]);
      if (/(neblina densa|fog denso|heavy fog)/.test(norm)) {
        base.fogDensity = Math.min(0.012, base.fogDensity * 1.9);
      }
      if (/(sem neblina|ceu limpo|clear sky)/.test(norm)) {
        base.fogDensity = 0.0012;
      }
      out.push({
        kind: 'atmosphere',
        atmospherePatch: base,
        summary: `Atmosfera ajustada para o preset "${preset}" (uniform-only, 0 recompilação de shader).`,
      });
    } else if (/(ceu|sky|iluminacao|clima|neblina|fog|luz)/.test(norm)) {
      const color = detectColor(norm);
      if (color) {
        out.push({
          kind: 'atmosphere',
          atmospherePatch: {
            skyHorizon: color.albedo,
            fogColor: color.secondary,
            sunColor: color.accent,
          },
          summary: `Paleta atmosférica ajustada para tom ${color.label} (uniform-only).`,
        });
      }
    }

    return out;
  }
}

export class RulesAbilityEventSubagent {
  constructor(private readonly openRouter?: OpenRouterClient) {}

  async synthesize(ctx: SubagentContext): Promise<SynthesizedArtifact[]> {
    if (this.openRouter?.isConfigured()) {
      try {
        const system = [
          'Você é o RulesAbilityEventSubagent da Fanya Engine 3D (contexto isolado).',
          'Use EXCLUSIVAMENTE ações da ActionRegistry fechada: deal_damage, apply_element, heal, spawn_projectile, aoe_blast, dash_impulse, craft_item, drop_item, equip_item, spawn_entity, buff_stat, set_atmosphere, start_event.',
          'Cooldown >= 0.25s. Event durationSec entre 15 e 600.',
          'Retorne APENAS JSON: {"artifacts": [{"kind": "ability"|"event", "summary": string, "payload": AbilityBlueprint|EventBlueprint}]}.',
          buildContextPrompt(ctx),
        ].join('\n\n');
        const res = await this.openRouter.chatJson<{
          artifacts?: Array<{
            kind?: 'ability' | 'event';
            summary?: string;
            payload?: Record<string, unknown>;
          }>;
        }>('fast', system, `Pedido: "${ctx.prompt}"`, undefined, {
          bypassCache: Boolean(ctx.retryFeedback?.length),
        });

        if (Array.isArray(res.artifacts)) {
          const out: SynthesizedArtifact[] = [];
          for (const raw of res.artifacts.slice(0, 3)) {
            if (!raw.payload || (raw.kind !== 'ability' && raw.kind !== 'event')) continue;
            const schema = raw.kind === 'ability' ? AbilityBlueprintSchema : EventBlueprintSchema;
            const parsed = schema.safeParse(raw.payload);
            if (!parsed.success) continue;
            const payload = parsed.data as Record<string, unknown> & { id: string; name: string };
            out.push({
              kind: raw.kind,
              envelope: buildNewEnvelope(
                raw.kind,
                payload,
                raw.summary ?? payload.name,
                [raw.kind],
                ctx.activeWorldId,
              ),
              summary: raw.summary ?? `${raw.kind} "${payload.name}" criada via OpenRouter.`,
            });
          }
          if (out.length > 0) return out;
        }
      } catch {
        // Fallback to Local Synthesizer
      }
    }

    return this.synthesizeLocal(ctx);
  }

  private synthesizeLocal(ctx: SubagentContext): SynthesizedArtifact[] {
    const norm = normalizeText(ctx.prompt);
    const elementInfo = detectElement(norm);
    const element: ElementType = elementInfo?.element ?? 'arcane';
    const out: SynthesizedArtifact[] = [];

    const wantsAbility = /(magia|habilidade|ability|feitico|spell|poder|ataque|cura|heal|bola de fogo|fireball|nevasca|blizzard)/.test(norm);
    const wantsEvent = /(evento|event|chefe|boss|quest|missao|invasao|onda|tormenta|tempestade)/.test(norm);

    if (wantsAbility) {
      const isHeal = /(cura|heal|regenera|vida|vital|bencao)/.test(norm);
      const isDash = /(dash|investida|teleporte|salto|impulso)/.test(norm);
      const isAoe = /(nova|onda|tempestade|nevasca|blizzard|explosao|area|aoe)/.test(norm);

      let ability: AbilityBlueprint;

      if (isHeal) {
        ability = {
          id: shortId('ab_heal'),
          name: elementInfo ? `Cura ${elementInfo.label}` : 'Cura Radiante',
          description: 'Restaura vida do portador e reforça a defesa temporariamente.',
          element: elementInfo?.element ?? 'solar',
          icon: 'sparkles',
          cooldown: 4.0,
          energyCost: 16,
          range: 4,
          inputs: ['caster_stats', 'energy'],
          outputs: ['heal', 'buff_defense', 'signal'],
          formula: '75 + defense * 1.2',
          actions: [
            { type: 'heal', amount: 85 },
            { type: 'buff_stat', stat: 'defense', amount: 6, durationSec: 10 },
          ],
        };
      } else if (isDash) {
        ability = {
          id: shortId('ab_dash'),
          name: `Investida ${elementInfo ? elementInfo.label : 'Arcana'}`,
          description: 'Impulso rápido seguido de explosão elemental de impacto.',
          element,
          icon: 'wind',
          cooldown: 2.2,
          energyCost: 12,
          range: 12,
          inputs: ['target_direction', 'energy'],
          outputs: ['dash_impulse', 'aoe_damage', 'signal'],
          formula: 'attack * 1.25 + 14',
          actions: [
            { type: 'dash_impulse', speed: 30, durationSec: 0.35 },
            { type: 'aoe_blast', element, amount: 34, radius: 4.8 },
          ],
        };
      } else {
        const iconMap: Partial<Record<ElementType, string>> = {
          lightning: 'zap',
          fire: 'flame',
          ice: 'snowflake',
          water: 'droplets',
          solar: 'sun',
          shadow: 'moon',
          arcane: 'sparkles',
        };
        const label =
          element === 'lightning'
            ? 'Magia de Raio'
            : element === 'fire'
              ? 'Explosão de Fogo'
              : element === 'ice'
                ? 'Nevasca Glacial'
                : element === 'water'
                  ? 'Torrente Aquática'
                  : `Pulso ${elementInfo?.label ?? 'Arcano'}`;

        ability = {
          id: shortId(`ab_${element}`),
          name: label,
          description: `Conjura energia ${element} com sinergia elemental nativa.`,
          element,
          icon: iconMap[element] ?? 'sparkles',
          cooldown: isAoe ? 2.8 : 1.35,
          energyCost: isAoe ? 20 : 14,
          range: isAoe ? 14 : 36,
          inputs: ['target_direction', 'energy', 'caster_stats'],
          outputs: [isAoe ? 'aoe_damage' : 'projectile', `element_${element}`, 'signal'],
          formula: 'attack * 1.35 + 18 - targetDefense * 0.25',
          actions: isAoe
            ? [
                { type: 'aoe_blast', element, amount: 48, radius: 10.5 },
                { type: 'apply_element', element, durationSec: 6 },
              ]
            : [
                { type: 'spawn_projectile', element, amount: 40, speed: 42, radius: 1.4 },
                { type: 'apply_element', element, durationSec: 5 },
              ],
        };
      }

      out.push({
        kind: 'ability',
        envelope: buildNewEnvelope(
          'ability',
          ability as unknown as Record<string, unknown> & { id: string; name: string },
          ability.description,
          ['ability', ability.element, 'combat'],
          ctx.activeWorldId,
        ),
        summary: `Ability "${ability.name}" [${ability.element}] criada (cooldown ${ability.cooldown}s, ${ability.actions.length} ações).`,
      });
    }

    if (wantsEvent) {
      const durationSec = detectDurationSec(norm, 120);
      const isWeather = /(tempestade|tormenta|clima|chuva|storm|weather)/.test(norm) && !/(chefe|boss)/.test(norm);
      const isQuest = /(quest|missao|colet)/.test(norm) && !/(chefe|boss)/.test(norm);
      const isBoss = /(chefe|boss|dragao|orc|gigante|lider)/.test(norm) || (!isWeather && !isQuest);

      const eventPreset: AtmospherePreset = elementInfo?.atmosphere ?? (isWeather ? 'electric_storm' : 'golden_sunset');
      const targetBp =
        /(dragao|dragon)/.test(norm)
          ? 'pl_dragon_elder'
          : /(lobo|wolf)/.test(norm)
            ? 'pl_frost_wolf'
            : 'pl_orc_boss';

      const eventPayload: EventBlueprint = isWeather
        ? {
            id: shortId('ev_weather'),
            name: `Tempestade ${element === 'lightning' ? 'Elétrica' : (elementInfo?.label ?? 'Elétrica')}`,
            description: `Evento climático dinâmico por ${durationSec}s ativando atmosfera ${eventPreset}.`,
            eventType: 'timed_weather',
            seed: Math.floor(100 + Math.random() * 9000),
            durationSec,
            autoStart: true,
            trigger: { kind: 'timer', delaySec: 0 },
            actions: [{ type: 'set_atmosphere', preset: eventPreset }],
            rewards: { dropItemId: 'item_crystal', label: 'Cristal da Tormenta' },
          }
        : isQuest
          ? {
              id: shortId('ev_quest'),
              name: `Missão ${elementInfo ? elementInfo.label : 'do Vale'}`,
              description: 'Complete o objetivo para desbloquear uma recompensa lendária.',
              eventType: 'conditional_quest',
              seed: Math.floor(100 + Math.random() * 9000),
              durationSec,
              autoStart: true,
              trigger: { kind: 'collect_items', targetBlueprintId: 'item_crystal', requiredCount: 2 },
              actions: [{ type: 'buff_stat', stat: 'attack', amount: 12, durationSec: 30 }],
              rewards: { dropItemId: 'item_runic_blade', label: 'Lâmina Rúnica Celeste' },
            }
          : {
              id: shortId('ev_boss'),
              name: `Evento de Chefe ${elementInfo ? elementInfo.label : 'Supremo'}`,
              description: `Sobreviva e derrote o chefe em ${durationSec}s para conquistar recompensa lendária.`,
              eventType: 'timed_boss',
              seed: Math.floor(100 + Math.random() * 9000),
              durationSec,
              autoStart: true,
              trigger: {
                kind: 'kill_count',
                targetBlueprintId: targetBp,
                requiredCount: 1,
              },
              actions: [
                { type: 'set_atmosphere', preset: isBoss ? eventPreset : 'golden_sunset' },
              ],
              rewards: {
                dropItemId: element === 'ice' ? 'item_frost_halberd' : 'item_runic_blade',
                label: element === 'ice' ? 'Alabarda Glacial' : 'Lâmina Rúnica Celeste',
              },
            };

      out.push({
        kind: 'event',
        envelope: buildNewEnvelope(
          'event',
          eventPayload as unknown as Record<string, unknown> & { id: string; name: string },
          eventPayload.description,
          [eventPayload.eventType, 'evento', element],
          ctx.activeWorldId,
        ),
        summary: `Evento "${eventPayload.name}" (${eventPayload.eventType}, ${durationSec}s) agendado.`,
      });
    }

    return out;
  }
}

function bumpMinorVersion(version: string): string {
  const parts = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const major = parts[0] ?? 1;
  const minor = (parts[1] ?? 0) + 1;
  return `${major}.${minor}.0`;
}

export class RsiCuratorAgent {
  constructor(private readonly openRouter?: OpenRouterClient) {}

  async curateSkill(
    feedback: string,
    baseSkill: SkillRecord | null,
    invariantsMd: string,
  ): Promise<SkillRecord> {
    const cleanFeedback = feedback.trim();
    const fallbackBase: SkillRecord = baseSkill ?? {
      id: shortId('skill-rsi'),
      name: 'skill-rsi-evoluida',
      version: '1.0.0',
      category: 'asset',
      triggers: [],
      contentMd: '# Skill RSI\n\n## Fluxo Operacional\n1. Seguir invariantes OKF e reuso via Fork.\n\n## Armadilhas Comuns\n- Respeitar limites mobile.\n',
      parentId: null,
      qualityScore: 4.5,
      updatedAt: new Date().toISOString(),
      source: 'rsi',
    };

    if (this.openRouter?.isConfigured()) {
      try {
        const system = [
          'Você é o RsiCuratorAgent da Fanya Engine 3D.',
          'Transforme o feedback do criador em uma nova versão de SkillRecord JSON válida.',
          'Adicione o aprendizado sob "## Armadilhas Comuns (Aprendizados RSI)" sem violar os invariantes OKF.',
          invariantsMd.slice(0, 1800),
        ].join('\n\n');
        const user = `Feedback: "${cleanFeedback}"\nSkill base: ${JSON.stringify(fallbackBase)}`;
        const candidate = await this.openRouter.chatJson<Record<string, unknown>>(
          'orchestrator',
          system,
          user,
          undefined,
          { schema: SkillRecordSchema },
        );
        return SkillRecordSchema.parse({
          ...candidate,
          source: 'rsi',
          parentId: baseSkill?.id ?? null,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Graceful fallback to deterministic curator
      }
    }

    const nextVersion = baseSkill ? bumpMinorVersion(baseSkill.version) : '1.0.0';
    const feedbackTokens = normalizeText(cleanFeedback)
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4)
      .slice(0, 5);

    const mergedTriggers = Array.from(new Set([...fallbackBase.triggers, ...feedbackTokens])).slice(0, 24);
    const learningLine = `- **[v${nextVersion}]** ${cleanFeedback} *(aplicado via RSI em ${new Date().toISOString().slice(0, 10)})*`;

    let updatedMd = fallbackBase.contentMd.trim();
    if (/##\s*Armadilhas Comuns/i.test(updatedMd)) {
      updatedMd = updatedMd.replace(
        /##\s*Armadilhas Comuns([^\n]*)/i,
        '## Armadilhas Comuns (Aprendizados RSI)',
      );
      updatedMd = `${updatedMd}\n${learningLine}\n`;
    } else {
      updatedMd = `${updatedMd}\n\n## Armadilhas Comuns (Aprendizados RSI)\n${learningLine}\n`;
    }

    if (updatedMd.startsWith('---')) {
      updatedMd = updatedMd.replace(
        /^version:\s*[^\n]+/m,
        `version: ${nextVersion}`,
      );
    }

    return SkillRecordSchema.parse({
      id: fallbackBase.id,
      name: fallbackBase.name,
      version: nextVersion,
      category: fallbackBase.category,
      triggers: mergedTriggers,
      contentMd: updatedMd.slice(0, 16000),
      parentId: baseSkill?.id ?? null,
      qualityScore: clamp(fallbackBase.qualityScore + 0.1, 0, 5),
      updatedAt: new Date().toISOString(),
      source: 'rsi',
    });
  }
}
