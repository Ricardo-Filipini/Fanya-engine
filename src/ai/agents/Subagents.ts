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
  type AimShape,
  type AtmospherePreset,
  type AtmosphereState,
  type BlueprintEnvelope,
  type ElementType,
  type EventBlueprint,
  type ModularAccessory,
  type OkfNodeRecord,
  type PartScales,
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

export interface StudioContext {
  blueprintId?: string;
  selectedPart?: string;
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
  studioContext?: StudioContext;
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

function blendHex(hexA: string, hexB: string): string {
  const parse = (h: string): [number, number, number] => {
    const clean = h.replace('#', '');
    const full = clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '8').slice(0, 6);
    const n = Number.parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [r1, g1, b1] = parse(hexA);
  const [r2, g2, b2] = parse(hexB);
  const toHex = (c: number) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0');
  return `#${toHex((r1 + r2) / 2)}${toHex((g1 + g2) / 2)}${toHex((b1 + b2) / 2)}`;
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

/** Actionable GLB import diagnostic helper used by Studio's "Diagnosticar com IA" button. */
export function diagnoseGlbError(prompt: string): string {
  const norm = normalizeText(prompt);
  const findings: string[] = [];

  if (/(draco|khr_draco)/.test(norm)) {
    findings.push('Compressão Draco detectada: confirme que os decoders em `/draco/` estão acessíveis e servidos com MIME `application/wasm`.');
  }
  if (/(ktx2|basis|webp|texture)/.test(norm)) {
    findings.push('Textura comprimida ou ausente: exporte em `.GLB` com texturas PNG/JPEG embutidas (máx. 1024px para mobile).');
  }
  if (/(magic|header|assinatura|gltf|corrupt|invalid)/.test(norm)) {
    findings.push('Cabeçalho binário inválido: garanta um arquivo `.GLB` binário (4 bytes iniciais `glTF`), não `.gltf` separado com `.bin` externo.');
  }
  if (/(25|size|tamanho|grande|mb|limit|payload)/.test(norm)) {
    findings.push('Limite de tamanho excedido (máx. 25 MB): reduza triângulos/texturas com Blender Decimate ou `gltf-transform optimize`.');
  }
  if (/(cors|404|fetch|network|failed to load)/.test(norm)) {
    findings.push('Erro de rede/CORS: verifique se a URL usa HTTPS com cabeçalho CORS liberado ou faça upload direto no bucket `glb-models`.');
  }
  if (/(skeleton|bone|skin|retarget|rig|osso|t-pose|tpose)/.test(norm)) {
    findings.push('Rig/Esqueleto incompatível: nomeie ossos segundo o padrão Mixamo/KayKit (`Hips`, `Spine`, `Head`, `RightHand`, `LeftHand`) e aplique escala (Ctrl+A) antes de exportar.');
  }
  if (/(anim|clip|mixer|track)/.test(norm)) {
    findings.push('Animações ausentes ou com nomes diferentes: inclua clips base (`Idle`, `Walk`, `Run`, `Attack`) ou vincule à biblioteca compartilhada `rig_humanoid_kaykit_anims.glb`.');
  }
  if (/(nan|scale|bounding|gigante|minuscul|piso|ground)/.test(norm)) {
    findings.push('Escala ou pivô incorreto: centralize o personagem na origem com os pés em `Y = 0` e altura aproximada de `1.8m` olhando para `+Z`.');
  }

  if (findings.length === 0) {
    findings.push(
      'Checklist geral GLB: 1) Exporte binário `.GLB` único (<= 25 MB) com texturas embutidas; 2) Aplique Scale/Rotation no Blender (pés em Y=0, frente +Z); 3) Prefira rig humanoide KayKit/Mixamo para retarget automático de animações; 4) Use <= 50k triângulos para manter 60 FPS no mobile.',
    );
  }

  return `Diagnóstico GLB:\n- ${findings.join('\n- ')}`;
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
  { element: 'fire', terms: ['fogo', 'igneo', 'chama', 'flame', 'fire', 'lava', 'vulc', 'infernal', 'brasa', 'magma', 'meteoro'], label: 'de Fogo', albedo: '#c2410c', secondary: '#2b1410', accent: '#fb923c', emissive: '#f97316', emissiveIntensity: 2.0, abilityId: 'ab_dragon_breath', atmosphere: 'volcanic_dusk' },
  { element: 'water', terms: ['agua', 'water', 'mare', 'oceano', 'aqua', 'hydro', 'tsunami', 'maritimo'], label: 'das Marés', albedo: '#0284c7', secondary: '#0c4a6e', accent: '#7dd3fc', emissive: '#0ea5e9', emissiveIntensity: 1.3, abilityId: 'ab_water_wave', atmosphere: 'electric_storm' },
  { element: 'shadow', terms: ['sombra', 'shadow', 'trevas', 'abissal', 'void', 'necro', 'escuridao', 'noturn'], label: 'das Sombras', albedo: '#312e81', secondary: '#09090b', accent: '#a855f7', emissive: '#7c3aed', emissiveIntensity: 1.7, abilityId: 'ab_cone_cleave', atmosphere: 'starry_night' },
  { element: 'solar', terms: ['solar', 'luz', 'light', 'sagrado', 'celestial', 'aurora', 'radiante'], label: 'Solar', albedo: '#f59e0b', secondary: '#451a03', accent: '#fef08a', emissive: '#fbbf24', emissiveIntensity: 1.8, abilityId: 'ab_solar_slash', atmosphere: 'golden_sunset' },
  { element: 'arcane', terms: ['arcano', 'arcane', 'runic', 'mistic', 'mystic', 'cosmic', 'estelar', 'magico'], label: 'Arcano', albedo: '#6366f1', secondary: '#1e1b4b', accent: '#38bdf8', emissive: '#818cf8', emissiveIntensity: 2.0, abilityId: 'ab_plasma_lance', atmosphere: 'deep_space' },
];

const ACCESSORY_LEXICON: Array<{ accessory: ModularAccessory; regex: RegExp; label: string }> = [
  { accessory: 'hat', regex: /\b(chapeu|hat|gorro|elmo)\b/, label: 'chapéu' },
  { accessory: 'ears', regex: /\b(orelha|orelhas|ear|ears)\b/, label: 'orelhas' },
  { accessory: 'horns', regex: /\b(chifre|chifres|horn|horns)\b/, label: 'chifres' },
  { accessory: 'wings', regex: /\b(asa|asas|wing|wings)\b/, label: 'asas' },
  { accessory: 'jetpack', regex: /\b(jetpack|propulsor|foguete)\b/, label: 'jetpack' },
  { accessory: 'halo', regex: /\b(halo|aureola)\b/, label: 'halo' },
  { accessory: 'visor', regex: /\b(visor|oculos|goggles)\b/, label: 'visor' },
  { accessory: 'crown', regex: /\b(coroa|crown|tiara)\b/, label: 'coroa' },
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

function detectAccessories(normText: string): ModularAccessory[] {
  const out: ModularAccessory[] = [];
  for (const entry of ACCESSORY_LEXICON) {
    if (entry.regex.test(normText)) {
      out.push(entry.accessory);
    }
  }
  return out;
}

function detectScaleModifier(normText: string): { multiplier: number; label: string } | null {
  if (/(colossal|titanico|gigantesco|titan\b)/.test(normText)) {
    return { multiplier: 2.35, label: 'Colossal' };
  }
  if (/(gigante|giant|enorme|huge|massive)/.test(normText)) {
    return { multiplier: 1.85, label: 'Gigante' };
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
    /(tempestade|tormenta|trovoada|storm|thunder)/.test(normPrompt) ||
    (/\bchuva\b/.test(normPrompt) && !/chuva\s+(?:de\s+)?meteor/.test(normPrompt)) ||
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
  const studio = ctx.studioContext?.blueprintId
    ? `CONTEXTO DE STUDIO: blueprintId=${ctx.studioContext.blueprintId}${ctx.studioContext.selectedPart ? `, selectedPart=${ctx.studioContext.selectedPart}` : ''}`
    : '';
  const retry = ctx.retryFeedback?.length
    ? `\nCORREÇÕES OBRIGATÓRIAS DO VALIDADOR:\n- ${ctx.retryFeedback.join('\n- ')}`
    : '';
  return [skillText, okfText, attText, studio, retry].filter(Boolean).join('\n\n');
}

function offsetPos(base: [number, number, number] | undefined, dx: number, dy: number, dz: number): [number, number, number] {
  const [x, y, z] = base ?? [0, 3, 2];
  return [
    clamp(Math.round((x + dx) * 10) / 10, -250, 250),
    clamp(Math.round((y + dy) * 10) / 10, -20, 180),
    clamp(Math.round((z + dz) * 10) / 10, -250, 250),
  ];
}

function lookupPlayerBlueprintForTerm(
  term: string,
  registry: BlueprintRegistry,
): BlueprintEnvelope | null {
  const norm = normalizeText(term);
  const directMap: Array<{ regex: RegExp; id: string }> = [
    { regex: /(robo|robot|androide|cyborg)/, id: 'pl_giant_robot' },
    { regex: /(mech|mecha)/, id: 'pl_giant_robot' },
    { regex: /(dragao|dragon|wyvern|drake)/, id: 'pl_dragon_elder' },
    { regex: /(ninja|shinobi|ladino|rogue)/, id: 'pl_shadow_ninja' },
    { regex: /(elfo|elfa|elf|arqueir|archer)/, id: 'pl_elf_archer' },
    { regex: /(demonio|demon|diabo)/, id: 'pl_abyss_demon' },
    { regex: /(troll|bruto)/, id: 'pl_troll_brute' },
    { regex: /(esqueleto|skeleton)/, id: 'pl_skeleton_warrior' },
    { regex: /(cyberpunk|gunner|atirador)/, id: 'pl_cyber_gunner' },
    { regex: /(orc|ogro|ogre)/, id: 'pl_orc_warrior' },
    { regex: /(mago|mage|feiticeiro|wizard)/, id: 'pl_arcane_mage' },
    { regex: /(golem|colosso)/, id: 'pl_obsidian_golem' },
    { regex: /(lobo|wolf)/, id: 'pl_frost_wolf' },
    { regex: /(cavalo|corcel|horse)/, id: 'pl_warhorse' },
    { regex: /(humano|human|cavaleiro|knight|guerreiro|heroi)/, id: 'pl_knight_solar' },
    { regex: /(pirata|corsario)/, id: 'pl_pirate_raider' },
  ];

  for (const entry of directMap) {
    if (entry.regex.test(norm)) {
      const env = registry.get(entry.id);
      if (env && env.kind === 'player') return env;
    }
  }

  return registry.search(term, 'player', 1)[0] ?? null;
}

function resolveRequestedArchetype(normText: string): PlayerBlueprint['archetype'] | null {
  if (/(troll)/.test(normText)) return 'troll';
  if (/(robo|robot)/.test(normText)) return 'robot';
  if (/(mech|mecha)/.test(normText)) return 'mech';
  if (/(ninja|shinobi)/.test(normText)) return 'ninja';
  if (/(elfo|elfa|elf\b)/.test(normText)) return 'elf';
  if (/(arqueir|archer)/.test(normText)) return 'archer';
  if (/(demonio|demon\b)/.test(normText)) return 'demon';
  if (/(esqueleto|skeleton)/.test(normText)) return 'skeleton';
  if (/(cyberpunk)/.test(normText)) return 'cyberpunk';
  if (/(esport|sport|atleta)/.test(normText)) return 'sport';
  if (/(gigante|giant)/.test(normText)) return 'giant';
  if (/(dragao|dragon)/.test(normText)) return 'dragon';
  if (/(golem)/.test(normText)) return 'golem';
  if (/(mago|mage)/.test(normText)) return 'mage';
  if (/(cavaleiro|knight)/.test(normText)) return 'knight';
  if (/(orc)/.test(normText)) return 'orc';
  return null;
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
      .search(ctx.prompt, undefined, 8)
      .map((bp) => `- ${bp.id} (${bp.kind}): ${bp.name} [${bp.tags.join(',')}]`)
      .join('\n');

    const system = [
      'Você é o AssetVisualSubagent da Fanya Engine 3D V2 (contexto isolado).',
      'Regra Catalog-First: prefira FORK ou KITBASH de blueprints existentes retornando forkedFromId.',
      'Archetypes de Player suportados: knight, mage, ranger, orc, boss_orc, dragon, horse, wolf, golem, pirate, pilot, drone, robot, mech, ninja, elf, archer, demon, troll, giant, cyberpunk, sport, skeleton, custom.',
      'Veículos suportados (vehicleClass): car, ship, spaceship, motorcycle, tank, plane, mech. Armas (weaponCategory): melee, bow, gun, staff, shield, hat, armor.',
      'Campos opcionais V2 de Player: glbUrl, rigId, partScales {head, ears, torso, arms, legs}, modularAccessories (hat|ears|horns|wings|jetpack|halo|visor|crown).',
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
      bypassCache: Boolean(ctx.retryFeedback?.length || ctx.studioContext?.blueprintId),
    });

    if (!Array.isArray(res.artifacts)) return [];

    const out: SynthesizedArtifact[] = [];
    for (const raw of res.artifacts.slice(0, 3)) {
      if (!raw.payload || (raw.kind !== 'player' && raw.kind !== 'item')) continue;
      const schema = raw.kind === 'player' ? PlayerBlueprintSchema : ItemBlueprintSchema;
      const parsed = schema.safeParse(raw.payload);
      if (!parsed.success) continue;
      const payload = parsed.data as Record<string, unknown> & { id: string; name: string };
      const sourceId = raw.forkedFromId ?? ctx.studioContext?.blueprintId;
      const source = sourceId ? ctx.registry.get(sourceId) : undefined;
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

  private tryStudioContextualEdit(
    ctx: SubagentContext,
    attInfo: ReturnType<typeof extractAttachmentNotes>,
  ): SynthesizedArtifact[] | null {
    const targetId = ctx.studioContext?.blueprintId;
    if (!targetId) return null;

    const sourceEnv = ctx.registry.get(targetId);
    if (!sourceEnv || (sourceEnv.kind !== 'player' && sourceEnv.kind !== 'item')) return null;

    const norm = normalizeText(ctx.prompt);
    const selectedPart = normalizeText(ctx.studioContext?.selectedPart ?? '');
    const color = detectColor(norm);
    const element = detectElement(norm);
    const isBigger = /(maior|maiores|aument|grande|gigante|expand|grow|bigger|larger)/.test(norm);
    const isSmaller = /(menor|menores|diminu|reduz|pequen|shrink|smaller)/.test(norm);
    const isRemove = /(remov|tir|retir|sem\s+|remove|delete)/.test(norm);
    const changeNotes: string[] = [];

    if (sourceEnv.kind === 'player') {
      const base = ctx.registry.getPlayer(sourceEnv.id);
      if (!base) return null;

      const partScales: PartScales = {
        head: base.partScales?.head ?? 1,
        ears: base.partScales?.ears ?? 1,
        torso: base.partScales?.torso ?? 1,
        arms: base.partScales?.arms ?? 1,
        legs: base.partScales?.legs ?? 1,
      };
      let partChanged = false;
      const bump = isBigger ? 1.38 : isSmaller ? 0.72 : 1.0;

      const applyPartScale = (part: keyof PartScales, label: string, min: number, max: number) => {
        if (bump !== 1.0) {
          partScales[part] = Math.round(clamp(partScales[part] * bump, min, max) * 100) / 100;
          partChanged = true;
          changeNotes.push(`${label} ${partScales[part]}x`);
        }
      };

      if (/(orelha|ear)/.test(norm) || (selectedPart.includes('ear') && (isBigger || isSmaller))) {
        applyPartScale('ears', 'orelhas', 0.4, 3.0);
      }
      if (/(cabeca|head)/.test(norm) || (selectedPart.includes('head') && (isBigger || isSmaller))) {
        applyPartScale('head', 'cabeça', 0.4, 2.5);
      }
      if (/(braco|arm)/.test(norm) || (selectedPart.includes('arm') && (isBigger || isSmaller))) {
        applyPartScale('arms', 'braços', 0.5, 2.2);
      }
      if (/(perna|leg)/.test(norm) || (selectedPart.includes('leg') && (isBigger || isSmaller))) {
        applyPartScale('legs', 'pernas', 0.5, 2.2);
      }
      if (/(torso|peito|tronco|chest)/.test(norm) || (selectedPart.includes('torso') && (isBigger || isSmaller))) {
        applyPartScale('torso', 'torso', 0.5, 2.2);
      }

      const accSet = new Set<ModularAccessory>(base.modularAccessories ?? []);
      const mentionedAcc = detectAccessories(norm);
      for (const acc of mentionedAcc) {
        if (isRemove) {
          accSet.delete(acc);
          changeNotes.push(`removido ${acc}`);
        } else if (acc !== 'ears' || !partChanged || /(coloc|adicion|bot|cri|add)/.test(norm)) {
          accSet.add(acc);
          changeNotes.push(`acessório ${acc}`);
        }
      }

      let nextScale = base.scale;
      if (!partChanged && mentionedAcc.length === 0 && /(escala|scale|tamanho|size)/.test(norm)) {
        nextScale = Math.round(clamp(base.scale * (isBigger ? 1.3 : isSmaller ? 0.78 : 1), 0.4, 6.0) * 100) / 100;
        changeNotes.push(`escala ${nextScale}x`);
      }

      const nextStats = { ...base.stats };
      if (/(dano|ataque|forca|attack|damage)/.test(norm)) {
        nextStats.attack = Math.round(clamp(nextStats.attack * (isSmaller ? 0.8 : 1.25), 1, 300));
        changeNotes.push(`ataque ${nextStats.attack}`);
      }
      if (/(veloc|speed|rapido)/.test(norm)) {
        nextStats.speed = Math.round(clamp(nextStats.speed * (isSmaller ? 0.8 : 1.25), 1, 40) * 10) / 10;
        changeNotes.push(`velocidade ${nextStats.speed}`);
      }
      if (/(vida|hp|resist)/.test(norm)) {
        nextStats.maxHp = Math.round(clamp(nextStats.maxHp * (isSmaller ? 0.8 : 1.25), 10, 5000));
        changeNotes.push(`HP ${nextStats.maxHp}`);
      }
      if (/(defesa|defense)/.test(norm)) {
        nextStats.defense = Math.round(clamp(nextStats.defense + (isSmaller ? -3 : 6), 0, 120));
        changeNotes.push(`defesa ${nextStats.defense}`);
      }

      const nextMat = applyMaterialPatch(base.material, color, element, /(metal|armadura|dourad|prata)/.test(norm));
      if (color) changeNotes.push(`cor ${color.label}`);
      if (element) changeNotes.push(`aura ${element.element}`);

      const suffix = color ? ` ${color.label}` : element ? ` ${element.label}` : ' (Edit)';
      const finalName = `${base.name.replace(/ \(Edit\)$/, '')}${suffix}`.slice(0, 78);

      const env = buildForkEnvelope(sourceEnv, {
        name: finalName,
        description: `Edição contextual no Studio sobre ${sourceEnv.name}: ${changeNotes.join(', ') || 'ajuste visual'}.${attInfo.note}`,
        tags: ['studio-edit', ...(Array.from(accSet)), element?.element ?? ''].filter(Boolean),
        payloadPatch: {
          scale: nextScale,
          material: nextMat,
          auraElement: element?.element ?? base.auraElement,
          partScales: partChanged || base.partScales ? partScales : undefined,
          modularAccessories: accSet.size > 0 || base.modularAccessories ? Array.from(accSet).slice(0, 8) : undefined,
          canFly: accSet.has('wings') ? true : base.canFly,
          stats: nextStats,
        },
        worldId: ctx.activeWorldId,
      });

      return [
        {
          kind: 'player',
          envelope: env,
          spawnPosition: offsetPos(ctx.anchorPosition, 3, 0, -2),
          forkedFromId: sourceEnv.id,
          summary: `Studio edit em "${sourceEnv.name}" -> "${finalName}" (${changeNotes.join(', ') || 'ajustes PBR'}).`,
        },
      ];
    }

    const baseItem = ctx.registry.getItem(sourceEnv.id);
    if (!baseItem) return null;

    const nextMat = applyMaterialPatch(baseItem.material, color, element, true);
    const nextScale = /(escala|scale|maior|menor|gigante)/.test(norm)
      ? Math.round(clamp(baseItem.scale * (isBigger ? 1.3 : isSmaller ? 0.78 : 1), 0.1, 25.0) * 100) / 100
      : baseItem.scale;
    const nextSpeed = /(veloc|speed|turbo|rapido)/.test(norm)
      ? Math.round(clamp(baseItem.maxSpeed + (isSmaller ? -6 : 10), 1, 70))
      : baseItem.maxSpeed;
    const nextAttackBonus = /(dano|ataque|attack)/.test(norm)
      ? clamp(baseItem.modifiers.attackBonus + (isSmaller ? -5 : 10), -50, 250)
      : baseItem.modifiers.attackBonus;

    if (color) changeNotes.push(`cor ${color.label}`);
    if (element) changeNotes.push(`elemento ${element.element}`);
    if (nextScale !== baseItem.scale) changeNotes.push(`escala ${nextScale}x`);
    if (nextSpeed !== baseItem.maxSpeed) changeNotes.push(`velocidade ${nextSpeed}`);

    const finalName = `${baseItem.name.replace(/ \(Edit\)$/, '')}${color ? ` ${color.label}` : ' (Edit)'}`.slice(0, 78);
    const env = buildForkEnvelope(sourceEnv, {
      name: finalName,
      description: `Edição contextual no Studio sobre ${sourceEnv.name}: ${changeNotes.join(', ') || 'ajuste PBR'}.${attInfo.note}`,
      tags: ['studio-edit', color?.label.toLowerCase() ?? '', element?.element ?? ''].filter(Boolean),
      payloadPatch: {
        scale: nextScale,
        maxSpeed: nextSpeed,
        element: element?.element ?? baseItem.element,
        material: nextMat,
        modifiers: {
          ...baseItem.modifiers,
          attackBonus: nextAttackBonus,
          elementOverride: element?.element ?? baseItem.modifiers.elementOverride,
        },
      },
      worldId: ctx.activeWorldId,
    });

    return [
      {
        kind: 'item',
        envelope: env,
        spawnPosition: offsetPos(ctx.anchorPosition, 4, 0.5, 1),
        forkedFromId: sourceEnv.id,
        summary: `Studio edit em "${sourceEnv.name}" -> "${finalName}" (${changeNotes.join(', ') || 'ajustes PBR'}).`,
      },
    ];
  }

  private tryKitbashMerge(
    ctx: SubagentContext,
    attInfo: ReturnType<typeof extractAttachmentNotes>,
  ): SynthesizedArtifact[] | null {
    const norm = normalizeText(ctx.prompt);
    const match = norm.match(
      /(?:junta|junte|juntando|combina|combine|combinando|mistura|misture|misturando|funde|fundir|fusao|kitbash|merge)\s+(.+?)\s+(?:com|e|with|and|\+)\s+(.+?)(?:\s+(?:para fazer|para criar|virando|gerando|fazendo|into|to make)\s+(.+))?$/,
    );
    if (!match) return null;

    const termA = match[1].replace(/^(?:o|a|um|uma)\s+/, '').trim();
    const termB = match[2].replace(/^(?:o|a|um|uma)\s+/, '').trim();
    const resultHint = match[3]?.trim() ?? '';

    const envA = lookupPlayerBlueprintForTerm(termA, ctx.registry);
    const envB = lookupPlayerBlueprintForTerm(termB, ctx.registry);
    if (!envA || !envB || envA.id === envB.id) return null;

    const pA = ctx.registry.getPlayer(envA.id);
    const pB = ctx.registry.getPlayer(envB.id);
    if (!pA || !pB) return null;

    const color = detectColor(norm);
    const element = detectElement(norm);
    const requestedArch = resultHint ? resolveRequestedArchetype(resultHint) : null;
    const mergedArch: PlayerBlueprint['archetype'] =
      requestedArch ??
      (pA.archetype === 'robot' || pB.archetype === 'robot'
        ? 'mech'
        : pA.archetype === 'dragon' || pB.archetype === 'dragon'
          ? 'dragon'
          : pA.archetype);

    const blendedMaterial: PbrMaterialSpec = applyMaterialPatch(
      {
        ...pA.material,
        albedo: blendHex(pA.material.albedo, pB.material.albedo),
        secondaryColor: blendHex(pA.material.secondaryColor, pB.material.secondaryColor),
        accentColor: blendHex(pA.material.accentColor, pB.material.accentColor),
        metalness: Math.round(((pA.material.metalness + pB.material.metalness) / 2) * 100) / 100,
        roughness: Math.round(((pA.material.roughness + pB.material.roughness) / 2) * 100) / 100,
        emissive: blendHex(pA.material.emissive, pB.material.emissive),
        emissiveIntensity: Math.min(3.5, Math.max(pA.material.emissiveIntensity, pB.material.emissiveIntensity)),
      },
      color,
      element,
      pA.archetype === 'robot' || pB.archetype === 'robot',
    );

    const mergedAccessories = Array.from(
      new Set<ModularAccessory>([
        ...(pA.modularAccessories ?? []),
        ...(pB.modularAccessories ?? []),
        ...detectAccessories(norm),
        ...(pB.archetype === 'dragon' && !pA.canFly ? (['wings'] as ModularAccessory[]) : []),
        ...(pB.archetype === 'robot' ? (['visor'] as ModularAccessory[]) : []),
      ]),
    ).slice(0, 8);

    const mergedAbilities = Array.from(new Set([...pA.abilityIds, ...pB.abilityIds])).slice(0, 8);
    const mergedItems = Array.from(new Set([...pA.equippedItemIds, ...pB.equippedItemIds])).slice(0, 6);
    const scaleBoost = requestedArch === 'troll' || requestedArch === 'giant' ? 1.55 : 1.1;
    const finalScale = Math.round(clamp(Math.max(pA.scale, pB.scale, scaleBoost), 0.4, 6.0) * 100) / 100;

    const cleanHintName = resultHint
      ? resultHint
          .replace(/^(?:um|uma|o|a)\s+/, '')
          .split(/\s+/)
          .map(capitalize)
          .join(' ')
      : '';
    const finalName = (
      cleanHintName
        ? `${cleanHintName} Híbrido`
        : `${pA.name.split(' ')[0]} + ${pB.name.split(' ')[0]}`
    ).slice(0, 78);

    const rigPreset: PlayerBlueprint['rigPreset'] =
      mergedArch === 'robot' || mergedArch === 'mech'
        ? 'mech_v1'
        : pA.rigPreset === 'winged_v1' || pB.rigPreset === 'winged_v1'
          ? 'winged_v1'
          : pA.rigPreset;

    const env = buildForkEnvelope(envA, {
      name: finalName,
      description: `Kitbash de ${envA.name} (${envA.id}) + ${envB.name} (${envB.id}).${attInfo.note}`,
      tags: ['kitbash', 'hybrid', mergedArch, envB.id.slice(0, 24)],
      payloadPatch: {
        archetype: mergedArch,
        rigPreset,
        scale: finalScale,
        mountable: pA.mountable || pB.mountable,
        canFly: pA.canFly || pB.canFly || mergedAccessories.includes('wings'),
        auraElement: element?.element ?? pA.auraElement ?? pB.auraElement,
        modularAccessories: mergedAccessories.length > 0 ? mergedAccessories : undefined,
        material: blendedMaterial,
        stats: {
          maxHp: Math.round(clamp(((pA.stats.maxHp + pB.stats.maxHp) / 2) * 1.15, 10, 5000)),
          maxEnergy: Math.round(clamp(((pA.stats.maxEnergy + pB.stats.maxEnergy) / 2) * 1.1, 10, 1000)),
          attack: Math.round(clamp(((pA.stats.attack + pB.stats.attack) / 2) * 1.15, 1, 300)),
          defense: Math.round(clamp(((pA.stats.defense + pB.stats.defense) / 2) * 1.1, 0, 120)),
          speed: Math.round(clamp((pA.stats.speed + pB.stats.speed) / 2, 1, 40) * 10) / 10,
        },
        equippedItemIds: mergedItems,
        abilityIds: mergedAbilities,
      },
      worldId: ctx.activeWorldId,
    });

    return [
      {
        kind: 'player',
        envelope: env,
        spawnPosition: offsetPos(ctx.anchorPosition, 4, pA.canFly || pB.canFly ? 4 : 0, -2),
        forkedFromId: envA.id,
        summary: `Kitbash "${finalName}" combinando "${envA.name}" + "${envB.name}" (escala ${finalScale.toFixed(2)}x, ${mergedAbilities.length} habilidades).${attInfo.note}`,
      },
    ];
  }

  private synthesizeLocal(
    ctx: SubagentContext,
    attInfo: ReturnType<typeof extractAttachmentNotes>,
  ): SynthesizedArtifact[] {
    // 1. Studio contextual edit priority
    const studioResult = this.tryStudioContextualEdit(ctx, attInfo);
    if (studioResult) return studioResult;

    // 2. Kitbash / merge two blueprints priority
    const kitbashResult = this.tryKitbashMerge(ctx, attInfo);
    if (kitbashResult) return kitbashResult;

    const norm = normalizeText(ctx.prompt);
    const globalColor = detectColor(norm);
    const globalElement = detectElement(norm);
    const globalAccessories = detectAccessories(norm);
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
        rigPresetOverride?: PlayerBlueprint['rigPreset'];
        rigIdOverride?: string;
        glbUrlOverride?: string;
        decisionArchetype?: PlayerBlueprint['decisionModel']['archetype'];
        mountable?: boolean;
        canFly?: boolean;
        equippedItems?: string[];
        extraAbilities?: string[];
        extraAccessories?: ModularAccessory[];
        partScalesOverride?: Partial<PartScales>;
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
        (localScale ? Math.max(basePlayer.scale, localScale.multiplier) : basePlayer.scale);

      const clampedScale = clamp(scaleFactor, 0.4, 6.0);
      const powerMult = clamp(clampedScale / Math.max(0.8, basePlayer.scale), 0.7, 2.5);

      const nameParts = [opts.fallbackName];
      if (localColor && !normalizeText(opts.fallbackName).includes(normalizeText(localColor.label))) {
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

      const accSet = new Set<ModularAccessory>([
        ...(basePlayer.modularAccessories ?? []),
        ...(opts.extraAccessories ?? []),
        ...globalAccessories,
      ]);

      const nextPartScales = opts.partScalesOverride
        ? {
            head: opts.partScalesOverride.head ?? basePlayer.partScales?.head ?? 1,
            ears: opts.partScalesOverride.ears ?? basePlayer.partScales?.ears ?? 1,
            torso: opts.partScalesOverride.torso ?? basePlayer.partScales?.torso ?? 1,
            arms: opts.partScalesOverride.arms ?? basePlayer.partScales?.arms ?? 1,
            legs: opts.partScalesOverride.legs ?? basePlayer.partScales?.legs ?? 1,
          }
        : basePlayer.partScales;

      const nextPayload: Record<string, unknown> = {
        archetype: opts.archetypeOverride ?? basePlayer.archetype,
        rigPreset: opts.rigPresetOverride ?? basePlayer.rigPreset,
        rigId: opts.rigIdOverride ?? basePlayer.rigId,
        glbUrl: opts.glbUrlOverride ?? basePlayer.glbUrl,
        faction: opts.factionOverride ?? basePlayer.faction,
        scale: Math.round(clampedScale * 100) / 100,
        mountable: opts.mountable ?? basePlayer.mountable,
        canFly: (opts.canFly ?? basePlayer.canFly) || accSet.has('wings'),
        auraElement: localElement?.element ?? basePlayer.auraElement,
        modularAccessories: accSet.size > 0 ? Array.from(accSet).slice(0, 8) : undefined,
        partScales: nextPartScales,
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
          opts.archetypeOverride ?? basePlayer.archetype,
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
      const nextScale = clamp(localScale ? baseItem.scale * Math.min(localScale.multiplier, 1.8) : baseItem.scale, 0.1, 25.0);
      const nextSpeed = clamp(baseItem.maxSpeed + (opts.speedBoost ?? (isTurbo ? 8 : 0)), 1, 70);

      const env = buildForkEnvelope(sourceEnv, {
        name: finalName,
        description: `Fork modular de ${sourceEnv.name}${isTurbo ? ' (Turbo)' : ''}.${attInfo.note}`,
        tags: [
          baseItem.vehicleClass ?? baseItem.weaponCategory ?? baseItem.itemType,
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
        spawnPosition: offsetPos(ctx.anchorPosition, 5 + spawnOffset * 4.5, baseItem.vehicleClass === 'spaceship' || baseItem.vehicleClass === 'plane' ? 4 : 0.4, 2),
        forkedFromId: sourceEnv.id,
        summary: `Fork de "${sourceEnv.name}" -> "${finalName}"${baseItem.itemType === 'vehicle' ? ` (maxSpeed ${Math.round(nextSpeed)})` : ''}.${attInfo.note}`,
      });
      spawnOffset++;
      return true;
    };

    // Match V2 archetypes first (robot, mecha, ninja, elf, archer, demon, troll, skeleton, cyberpunk, sport, giant)
    const isMechVehicle = /(mech|mecha)/.test(norm) && /(veiculo|pilotar|dirigir|item|maquina)/.test(norm);

    if (/(robo|robot|androide|cyborg)/.test(norm) || (/(mech|mecha)/.test(norm) && !isMechVehicle)) {
      const wantsMech = /(mech|mecha)/.test(norm);
      const isGiant = /(gigante|giant|colossal|titan|enorme)/.test(norm);
      pushPlayerFork('pl_giant_robot', {
        clauseRegex: /(robo|robot|androide|cyborg|mech|mecha)/,
        fallbackName: wantsMech ? 'Mecha Titã' : 'Robô',
        archetypeOverride: wantsMech ? 'mech' : 'robot',
        rigPresetOverride: 'mech_v1',
        metallicArmor: true,
        mountable: true,
        extraAccessories: ['jetpack', 'visor'],
        extraAbilities: ['ab_laser_beam', 'ab_meteor_shower', 'ab_hero_dash'],
        exactScale: isGiant ? 2.45 : undefined,
      });
    }

    if (isMechVehicle) {
      pushItemFork('veh_titan_mech', {
        clauseRegex: /(mech|mecha)/,
        fallbackName: 'Mech de Combate',
        speedBoost: 6,
      });
    }

    if (/(ninja|shinobi|assassino|ladino|rogue)/.test(norm)) {
      pushPlayerFork('pl_shadow_ninja', {
        clauseRegex: /(ninja|shinobi|assassino|ladino|rogue)/,
        fallbackName: 'Ninja',
        archetypeOverride: 'ninja',
        rigIdOverride: 'humanoid_kaykit',
        glbUrlOverride: '/assets/models/characters/rogue.glb',
        equippedItems: ['item_shadow_katana'],
        extraAbilities: ['ab_hero_dash', 'ab_cone_cleave', 'ab_solar_slash'],
      });
    }

    if (/(elfo|elfa|elf\b|arqueiro|arqueira|archer)/.test(norm)) {
      const isElf = /(elfo|elfa|elf\b)/.test(norm);
      pushPlayerFork('pl_elf_archer', {
        clauseRegex: /(elfo|elfa|elf\b|arqueiro|arqueira|archer)/,
        fallbackName: isElf ? 'Elfo Arqueiro' : 'Arqueiro',
        archetypeOverride: isElf ? 'elf' : 'archer',
        rigIdOverride: 'humanoid_kaykit',
        glbUrlOverride: '/assets/models/characters/rogue_hooded.glb',
        partScalesOverride: isElf ? { ears: 1.55 } : undefined,
        equippedItems: ['item_longbow'],
        extraAbilities: ['ab_bow_shot', 'ab_hero_dash', 'ab_frost_nova'],
        decisionArchetype: 'tactical_ranged',
      });
    }

    if (/(demonio|demon\b|diabo|balrog)/.test(norm)) {
      pushPlayerFork('pl_abyss_demon', {
        clauseRegex: /(demonio|demon\b|diabo|balrog)/,
        fallbackName: 'Demônio',
        archetypeOverride: 'demon',
        canFly: true,
        extraAccessories: ['horns', 'wings'],
        factionOverride: /(aliad|meu|ally)/.test(norm) ? 'allies' : 'enemies',
        extraAbilities: ['ab_dragon_breath', 'ab_cone_cleave', 'ab_meteor_shower'],
      });
    }

    if (/(troll|ogro bruto)/.test(norm)) {
      pushPlayerFork('pl_troll_brute', {
        clauseRegex: /(troll|ogro bruto)/,
        fallbackName: 'Troll',
        archetypeOverride: 'troll',
        factionOverride: /(aliad|ally)/.test(norm) ? 'allies' : 'enemies',
      });
    }

    if (/(esqueleto|skeleton|caveira|lich|morto-vivo)/.test(norm)) {
      const isCaster = /(mago|mage|lich|feiticeir)/.test(norm);
      pushPlayerFork(isCaster ? 'pl_skeleton_mage' : 'pl_skeleton_warrior', {
        clauseRegex: /(esqueleto|skeleton|caveira|lich|morto-vivo)/,
        fallbackName: isCaster ? 'Esqueleto Mago' : 'Esqueleto Guerreiro',
        archetypeOverride: 'skeleton',
        rigIdOverride: 'humanoid_kaykit',
        glbUrlOverride: isCaster
          ? '/assets/models/characters/skeleton_mage.glb'
          : '/assets/models/characters/skeleton_warrior.glb',
        factionOverride: /(aliad|ally)/.test(norm) ? 'allies' : 'enemies',
      });
    }

    if (/(cyberpunk|gunner|atirador|soldado futurista)/.test(norm)) {
      pushPlayerFork('pl_cyber_gunner', {
        clauseRegex: /(cyberpunk|gunner|atirador|soldado futurista)/,
        fallbackName: 'Cyberpunk',
        archetypeOverride: 'cyberpunk',
        equippedItems: ['item_plasma_rifle'],
        extraAbilities: ['ab_gun_burst', 'ab_laser_beam', 'ab_hero_dash'],
        decisionArchetype: 'tactical_ranged',
      });
    }

    if (/(esport|sport|atleta|futebol|corredor)/.test(norm)) {
      pushPlayerFork('pl_knight_solar', {
        clauseRegex: /(esport|sport|atleta|futebol|corredor)/,
        fallbackName: 'Atleta',
        archetypeOverride: 'sport',
        rigIdOverride: 'humanoid_kaykit',
        glbUrlOverride: '/assets/models/characters/rogue.glb',
        equippedItems: [],
        extraAbilities: ['ab_hero_dash', 'ab_solar_heal'],
      });
    }

    // Match composite classic players (knight + wolf, dragon, horse, orc, mage, golem, pirate)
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

    if (/(orc|ogro|ogre)/.test(norm) && !/(troll)/.test(norm)) {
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

    if (/(mago|mage|feiticeiro|wizard|bruxo|arcanista|clerigo)/.test(norm) && !/(esqueleto|skeleton)/.test(norm)) {
      pushPlayerFork('pl_arcane_mage', {
        clauseRegex: /(mago|mage|feiticeiro|wizard|bruxo|arcanista|clerigo)/,
        fallbackName: 'Mago',
        archetypeOverride: 'mage',
        decisionArchetype: 'tactical_ranged',
        equippedItems: ['item_storm_staff'],
        extraAbilities: ['ab_storm_bolt', 'ab_frost_nova', 'ab_meteor_shower', 'ab_solar_heal'],
      });
    }

    if (/(golem|tita\b|colosso|sentinela de pedra)/.test(norm) && !/(robo|robot|mech)/.test(norm)) {
      pushPlayerFork('pl_obsidian_golem', {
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

    // Standalone "gigante" when no specific species matched yet
    if (artifacts.length === 0 && /\b(gigante|giant)\b/.test(norm)) {
      pushPlayerFork('pl_troll_brute', {
        clauseRegex: /(gigante|giant)/,
        fallbackName: 'Gigante',
        archetypeOverride: 'giant',
        exactScale: 2.6,
        factionOverride: /(aliad|ally)/.test(norm) ? 'allies' : 'enemies',
      });
    }

    // Match vehicles & weapons (V2 + classic)
    if (/(moto|motocicleta|motorcycle|bike)/.test(norm)) {
      pushItemFork('veh_cyber_moto', {
        clauseRegex: /(moto|motocicleta|motorcycle|bike)/,
        fallbackName: 'Moto Turbo',
        speedBoost: 8,
      });
    }

    if (/(tanque|tank|blindado)/.test(norm)) {
      pushItemFork('veh_iron_tank', {
        clauseRegex: /(tanque|tank|blindado)/,
        fallbackName: 'Tanque Blindado',
        attackBoost: 14,
      });
    }

    if (/(aviao|airplane|plane|jato|jet\b)/.test(norm) || (/\bcaca\b/.test(norm) && !/(espacial|estelar)/.test(norm))) {
      pushItemFork('veh_sky_jet', {
        clauseRegex: /(aviao|airplane|plane|jato|jet\b|caca)/,
        fallbackName: 'Caça Supersônico',
        speedBoost: 10,
      });
    }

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

    if (/\b(arco|bow|besta|crossbow)\b/.test(norm) && !/(arqueir|elf)/.test(norm)) {
      pushItemFork('item_longbow', {
        clauseRegex: /(arco|bow|besta|crossbow)/,
        fallbackName: 'Arco Longo',
        attackBoost: 8,
      });
    }

    if (/\b(rifle|pistola|gun|blaster|arma de fogo)\b/.test(norm) && !/(cyberpunk|gunner)/.test(norm)) {
      pushItemFork('item_plasma_rifle', {
        clauseRegex: /(rifle|pistola|gun|blaster|arma de fogo)/,
        fallbackName: 'Rifle de Plasma',
        attackBoost: 10,
      });
    }

    if (/\b(katana|adaga|dagger)\b/.test(norm) && !/(ninja)/.test(norm)) {
      pushItemFork('item_shadow_katana', {
        clauseRegex: /(katana|adaga|dagger)/,
        fallbackName: 'Katana',
        attackBoost: 10,
      });
    }

    if (/\b(cajado|staff|varinha)\b/.test(norm) && !/(mago|mage)/.test(norm)) {
      pushItemFork('item_storm_staff', {
        clauseRegex: /(cajado|staff|varinha)/,
        fallbackName: 'Cajado',
        attackBoost: 9,
      });
    }

    if (/\b(grimorio|livro|spellbook)\b/.test(norm)) {
      pushItemFork('item_cc0_spellbook', {
        clauseRegex: /(grimorio|livro|spellbook)/,
        fallbackName: 'Grimório',
        attackBoost: 6,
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
          'Você é o RulesAbilityEventSubagent da Fanya Engine 3D V2 (contexto isolado).',
          'Use EXCLUSIVAMENTE ações da ActionRegistry fechada: deal_damage, apply_element, heal, spawn_projectile, aoe_blast, dash_impulse, craft_item, drop_item, equip_item, spawn_entity, buff_stat, set_atmosphere, start_event.',
          'Campos MOBA opcionais em AbilityBlueprint: aimShape (instant|cone|circle_self|circle_ground|line_beam|dash_arrow), coneAngleDeg [15,160], aoeRadius [1,25], beamWidth [0.6,6], isGapCloser, meteorCount [0,8].',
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

    const wantsAbility =
      /(magia|habilidade|ability|feitico|spell|poder|ataque|cura|heal|bola de fogo|fireball|nevasca|blizzard|meteoro|meteor|laser|feixe|beam|cone|leque|varredura|dash|investida)/.test(
        norm,
      );
    const wantsEvent = /(evento|event|chefe|boss|quest|missao|invasao|onda|tormenta|tempestade)/.test(norm);

    if (wantsAbility) {
      const isMeteor = /(meteoro|meteor|chuva de fogo|chuva meteor)/.test(norm);
      const isLaser = /(laser|feixe|beam|raio laser)/.test(norm);
      const isCone = /(cone|leque|varredura|sopro)/.test(norm);
      const isHeal = /(cura|heal|regenera|vida|vital|bencao)/.test(norm);
      const isDash = /(dash|investida|teleporte|salto|impulso|blink)/.test(norm);
      const isAoe = /(nova|onda|tempestade|nevasca|blizzard|explosao|area|aoe)/.test(norm);

      let ability: AbilityBlueprint;

      if (isMeteor) {
        const meteorEl: ElementType = elementInfo?.element ?? 'fire';
        ability = {
          id: shortId('ab_meteor'),
          name: `Chuva de Meteoros ${elementInfo ? elementInfo.label : 'Ígnea'}`,
          description: 'Invoca 5 meteoros sobre a área alvo marcada no chão.',
          element: meteorEl,
          icon: 'flame',
          cooldown: 6.0,
          energyCost: 30,
          range: 38,
          aimShape: 'circle_ground',
          coneAngleDeg: 70,
          aoeRadius: 8.5,
          beamWidth: 2.2,
          isGapCloser: false,
          meteorCount: 5,
          inputs: ['aim_point', 'energy'],
          outputs: ['meteor_impact', `aoe_${meteorEl}`, 'shake'],
          formula: 'attack * 2.1 + 28',
          actions: [
            { type: 'aoe_blast', element: meteorEl, amount: 65, radius: 8.5 },
            { type: 'apply_element', element: meteorEl, durationSec: 6 },
          ],
        };
      } else if (isLaser) {
        const beamEl: ElementType = elementInfo?.element ?? 'lightning';
        ability = {
          id: shortId('ab_laser'),
          name: `Feixe Laser ${elementInfo ? elementInfo.label : 'Orbital'}`,
          description: 'Dispara um feixe de energia contínuo e perfurante em linha reta.',
          element: beamEl,
          icon: 'zap',
          cooldown: 3.8,
          energyCost: 24,
          range: 42,
          aimShape: 'line_beam',
          coneAngleDeg: 30,
          aoeRadius: 4,
          beamWidth: 2.4,
          isGapCloser: false,
          meteorCount: 0,
          inputs: ['aim_direction', 'energy'],
          outputs: ['piercing_beam', `element_${beamEl}`, 'signal'],
          formula: 'attack * 1.9 + 24',
          actions: [
            { type: 'aoe_blast', element: beamEl, amount: 58, radius: 4.5 },
            { type: 'apply_element', element: beamEl, durationSec: 5 },
          ],
        };
      } else if (isCone) {
        ability = {
          id: shortId('ab_cone'),
          name: `Varredura em Cone ${elementInfo ? elementInfo.label : ''}`.trim(),
          description: 'Ataque frontal amplo em leque de 90 graus.',
          element,
          icon: 'swords',
          cooldown: 2.0,
          energyCost: 12,
          range: 11,
          aimShape: 'cone',
          coneAngleDeg: 90,
          aoeRadius: 6,
          beamWidth: 2.0,
          isGapCloser: false,
          meteorCount: 0,
          inputs: ['aim_direction', 'equipped_weapon'],
          outputs: ['cone_damage', 'knockback', 'signal'],
          formula: 'attack * 1.45 + weaponBonus',
          actions: [
            { type: 'aoe_blast', element, amount: 38, radius: 6.5 },
            { type: 'apply_element', element, durationSec: 4 },
          ],
        };
      } else if (isHeal) {
        ability = {
          id: shortId('ab_heal'),
          name: elementInfo ? `Cura ${elementInfo.label}` : 'Cura Radiante',
          description: 'Restaura vida do portador e reforça a defesa temporariamente.',
          element: elementInfo?.element ?? 'solar',
          icon: 'sparkles',
          cooldown: 4.0,
          energyCost: 16,
          range: 4,
          aimShape: 'circle_self',
          coneAngleDeg: 70,
          aoeRadius: 5,
          beamWidth: 2.0,
          isGapCloser: false,
          meteorCount: 0,
          inputs: ['caster_stats', 'energy'],
          outputs: ['heal', 'buff_defense', 'signal'],
          formula: '75 + defense * 1.2',
          actions: [
            { type: 'heal', amount: 85 },
            { type: 'buff_stat', stat: 'defense', amount: 6, durationSec: 10 },
          ],
        };
      } else if (isDash) {
        const dashElLabel =
          element === 'lightning'
            ? 'Elétrica'
            : element === 'arcane'
              ? 'Arcana'
              : (elementInfo?.label ?? 'Arcana');
        ability = {
          id: shortId('ab_dash'),
          name: `Investida ${dashElLabel}`,
          description: 'Avanço rápido de fechamento de distância com impacto elemental.',
          element,
          icon: 'wind',
          cooldown: 2.2,
          energyCost: 12,
          range: 14,
          aimShape: 'dash_arrow',
          coneAngleDeg: 45,
          aoeRadius: 4.8,
          beamWidth: 2.0,
          isGapCloser: true,
          meteorCount: 0,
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
        const aimShape: AimShape = isAoe ? 'circle_self' : 'line_beam';

        ability = {
          id: shortId(`ab_${element}`),
          name: label,
          description: `Conjura energia ${element} com sinergia elemental nativa.`,
          element,
          icon: iconMap[element] ?? 'sparkles',
          cooldown: isAoe ? 2.8 : 1.35,
          energyCost: isAoe ? 20 : 14,
          range: isAoe ? 14 : 36,
          aimShape,
          coneAngleDeg: 70,
          aoeRadius: isAoe ? 10.5 : 4,
          beamWidth: 1.8,
          isGapCloser: false,
          meteorCount: 0,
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
          ['ability', ability.element, ability.aimShape, 'combat'],
          ctx.activeWorldId,
        ),
        summary: `Ability "${ability.name}" [${ability.element}, ${ability.aimShape}] criada (cooldown ${ability.cooldown}s, ${ability.actions.length} ações).`,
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
            : /(robo|robot|mech)/.test(norm)
              ? 'pl_giant_robot'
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
