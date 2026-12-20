import okfInvariantsRaw from '../../../okf/engine-invariants.okf.md?raw';
import okfIndexRaw from '../../../okf/_INDEX.okf.md?raw';
import skillCharacterRaw from '../../../skills/create-character-asset/SKILL.md?raw';
import skillMountVehicleRaw from '../../../skills/create-mount-vehicle/SKILL.md?raw';
import skillWorldBiomeRaw from '../../../skills/create-world-biome/SKILL.md?raw';
import skillAbilityEventRaw from '../../../skills/create-ability-event/SKILL.md?raw';
import skillBossEncounterRaw from '../../../skills/create-boss-encounter/SKILL.md?raw';
import skillKitbashRaw from '../../../skills/kitbash-modular-character/SKILL.md?raw';
import skillMobaAbilityRaw from '../../../skills/design-moba-ability/SKILL.md?raw';
import {
  OkfNodeRecordSchema,
  SkillRecordSchema,
  type AiJobTrace,
  type OkfNodeRecord,
  type SkillRecord,
} from '../../core/schemas';

export interface HarnessHistoryEntry {
  id: number;
  timestamp: number;
  action: 'load_builtin' | 'select_context' | 'save_skill' | 'load_saved_skills' | 'record_trace';
  summary: string;
  skillIds: string[];
  okfIds: string[];
}

export interface HarnessTraceSummary {
  id: string;
  timestamp: number;
  prompt: string;
  mode: AiJobTrace['mode'];
  status: AiJobTrace['status'];
  provider: AiJobTrace['provider'];
  usedSkills: string[];
  usedOkf: string[];
  validatorScore?: number;
  resultSummary?: string;
  fastPathSkippedValidator: boolean;
}

interface ParsedFrontmatter {
  meta: Record<string, string | string[]>;
  body: string;
}

const VALID_SKILL_CATEGORIES = new Set<SkillRecord['category']>([
  'asset',
  'world',
  'rules',
  'lighting',
  'decision-model',
  'general',
]);

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Pure, zero-eval YAML frontmatter parser for SKILL.md and *.okf.md files. */
export function parseFrontmatter(raw: string): ParsedFrontmatter {
  const text = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n') : '';
  if (!text.startsWith('---\n')) {
    return { meta: {}, body: text };
  }

  const endIdx = text.indexOf('\n---', 4);
  if (endIdx === -1) {
    return { meta: {}, body: text };
  }

  const header = text.slice(4, endIdx);
  const bodyStart = text.indexOf('\n', endIdx + 4);
  const body = bodyStart === -1 ? '' : text.slice(bodyStart + 1).trim();

  const meta: Record<string, string | string[]> = {};
  let activeArrayKey: string | null = null;

  for (const rawLine of header.split('\n')) {
    const line = rawLine.trimEnd();
    if (!line.trim() || line.trim().startsWith('#')) continue;

    if (activeArrayKey && /^\s+-\s+/.test(line)) {
      const item = unquote(line.replace(/^\s+-\s+/, ''));
      const current = meta[activeArrayKey];
      if (Array.isArray(current) && item) {
        current.push(item);
      }
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      activeArrayKey = null;
      continue;
    }

    const key = line.slice(0, colonIdx).trim();
    const rest = line.slice(colonIdx + 1).trim();

    if (!key) continue;

    if (rest === '') {
      meta[key] = [];
      activeArrayKey = key;
    } else if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1).trim();
      meta[key] = inner
        ? inner.split(',').map((entry) => unquote(entry)).filter(Boolean)
        : [];
      activeArrayKey = null;
    } else {
      meta[key] = unquote(rest);
      activeArrayKey = null;
    }
  }

  return { meta, body };
}

function asString(value: string | string[] | undefined, fallback: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (Array.isArray(value) && value.length > 0) return value[0];
  return fallback;
}

function asStringArray(value: string | string[] | undefined): string[] {
  if (Array.isArray(value)) return value.filter((item) => item.trim().length > 0);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function safeRaw(input: unknown): string {
  return typeof input === 'string' ? input : '';
}

function parseSkillDocument(raw: unknown, fallbackId: string): SkillRecord | null {
  const content = safeRaw(raw);
  if (content.trim().length < 10) return null;

  const { meta } = parseFrontmatter(content);
  const rawCategory = asString(meta.category, 'general') as SkillRecord['category'];
  const category = VALID_SKILL_CATEGORIES.has(rawCategory) ? rawCategory : 'general';

  const parsed = SkillRecordSchema.safeParse({
    id: asString(meta.id, fallbackId),
    name: asString(meta.name, fallbackId),
    version: asString(meta.version, '1.0.0'),
    category,
    triggers: asStringArray(meta.triggers).slice(0, 24),
    contentMd: content.slice(0, 16000),
    parentId: null,
    qualityScore: 4.6,
    updatedAt: '2026-12-19T12:00:00.000Z',
    source: 'builtin',
  });

  return parsed.success ? parsed.data : null;
}

function parseOkfDocument(raw: unknown, fallbackId: string): OkfNodeRecord | null {
  const content = safeRaw(raw);
  if (content.trim().length < 10) return null;

  const { meta } = parseFrontmatter(content);
  const parsed = OkfNodeRecordSchema.safeParse({
    id: asString(meta.id, fallbackId),
    title: asString(meta.title, fallbackId),
    version: asString(meta.version, '1.0.0'),
    tags: asStringArray(meta.tags).slice(0, 16),
    contentMd: content.slice(0, 16000),
    source: 'builtin',
  });

  return parsed.success ? parsed.data : null;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export class HarnessManager {
  private skills = new Map<string, SkillRecord>();
  private okfNodes = new Map<string, OkfNodeRecord>();
  private history: HarnessHistoryEntry[] = [];
  private recentTraces: HarnessTraceSummary[] = [];
  private invariantsMd = '';
  private indexMd = '';
  private seq = 0;

  constructor() {
    this.loadBuiltinKnowledge();
  }

  private loadBuiltinKnowledge(): void {
    this.invariantsMd = safeRaw(okfInvariantsRaw);
    this.indexMd = safeRaw(okfIndexRaw);

    const okfEntries: Array<[unknown, string]> = [
      [okfInvariantsRaw, 'okf-engine-invariants'],
      [okfIndexRaw, 'okf-index'],
    ];

    for (const [raw, fallbackId] of okfEntries) {
      const node = parseOkfDocument(raw, fallbackId);
      if (node) this.okfNodes.set(node.id, node);
    }

    const skillEntries: Array<[unknown, string]> = [
      [skillCharacterRaw, 'skill-create-character-asset'],
      [skillMountVehicleRaw, 'skill-create-mount-vehicle'],
      [skillWorldBiomeRaw, 'skill-create-world-biome'],
      [skillAbilityEventRaw, 'skill-create-ability-event'],
      [skillBossEncounterRaw, 'skill-create-boss-encounter'],
      [skillKitbashRaw, 'skill-kitbash-modular-character'],
      [skillMobaAbilityRaw, 'skill-design-moba-ability'],
    ];

    for (const [raw, fallbackId] of skillEntries) {
      const skill = parseSkillDocument(raw, fallbackId);
      if (skill) this.skills.set(skill.id, skill);
    }

    this.recordHistory(
      'load_builtin',
      `Harness inicializado (${this.skills.size} skills, ${this.okfNodes.size} nós OKF).`,
      Array.from(this.skills.keys()),
      Array.from(this.okfNodes.keys()),
    );
  }

  private recordHistory(
    action: HarnessHistoryEntry['action'],
    summary: string,
    skillIds: string[],
    okfIds: string[],
  ): void {
    this.history.push({
      id: ++this.seq,
      timestamp: Date.now(),
      action,
      summary,
      skillIds,
      okfIds,
    });
    if (this.history.length > 60) {
      this.history.shift();
    }
  }

  getSkills(): SkillRecord[] {
    return Array.from(this.skills.values());
  }

  getOkfNodes(): OkfNodeRecord[] {
    return Array.from(this.okfNodes.values());
  }

  getInvariantsMarkdown(): string {
    if (this.invariantsMd) return this.invariantsMd;
    return this.okfNodes.get('okf-engine-invariants')?.contentMd ?? '';
  }

  /** Lightweight Progressive Disclosure index injected into planner prompts. */
  getIndexSummary(): string {
    const skillLines = Array.from(this.skills.values()).map(
      (skill) =>
        `- [SKILL:${skill.id}] ${skill.name} v${skill.version} (${skill.category}, ${skill.source}) — triggers: ${skill.triggers.slice(0, 6).join(', ')}`,
    );
    const okfLines = Array.from(this.okfNodes.values()).map(
      (node) =>
        `- [OKF:${node.id}] ${node.title} v${node.version} — tags: ${node.tags.slice(0, 6).join(', ')}`,
    );

    const header = this.indexMd
      ? 'Índice OKF & Skills disponíveis (carregar somente os relevantes sob demanda):'
      : 'Harness Index:';

    return [header, ...okfLines, ...skillLines].join('\n');
  }

  /** Progressive Disclosure: selects only the 1..maxFiles most relevant skills plus invariants OKF. */
  selectContextForTask(
    prompt: string,
    category?: SkillRecord['category'],
    maxFiles = 3,
  ): { skills: SkillRecord[]; okf: OkfNodeRecord[] } {
    const normalizedPrompt = normalizeText(prompt);
    const tokens = normalizedPrompt
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length >= 3);

    const cap = Math.max(1, Math.min(6, maxFiles));

    const scoredSkills = Array.from(this.skills.values()).map((skill) => {
      let score = 0;

      if (category && skill.category === category) {
        score += 6;
      }

      for (const trigger of skill.triggers) {
        const normTrigger = normalizeText(trigger);
        if (normTrigger && normalizedPrompt.includes(normTrigger)) {
          score += 9;
        } else if (tokens.some((tok) => normTrigger.includes(tok) || tok.includes(normTrigger))) {
          score += 3;
        }
      }

      const normName = normalizeText(`${skill.id} ${skill.name}`);
      const normContent = normalizeText(skill.contentMd.slice(0, 1200));

      for (const tok of tokens) {
        if (normName.includes(tok)) score += 4;
        if (normContent.includes(tok)) score += 1;
      }

      if (skill.source === 'rsi' || skill.source === 'supabase') {
        score += 1.5;
      }

      return { skill, score };
    });

    const selectedSkills = scoredSkills
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, cap)
      .map((entry) => entry.skill);

    if (selectedSkills.length === 0) {
      const fallback = category
        ? this.getSkills().filter((skill) => skill.category === category).slice(0, 1)
        : this.getSkills().slice(0, 1);
      selectedSkills.push(...fallback);
    }

    const invariants = this.okfNodes.get('okf-engine-invariants');
    const selectedOkf: OkfNodeRecord[] = invariants ? [invariants] : [];

    for (const node of this.okfNodes.values()) {
      if (node.id === 'okf-engine-invariants' || node.id === 'okf-index') continue;
      const hay = normalizeText(`${node.title} ${node.tags.join(' ')}`);
      if (tokens.some((tok) => hay.includes(tok)) && selectedOkf.length < Math.max(2, cap)) {
        selectedOkf.push(node);
      }
    }

    this.recordHistory(
      'select_context',
      `Selecionadas ${selectedSkills.length} skill(s) e ${selectedOkf.length} nó(s) OKF para: "${prompt.slice(0, 48)}"`,
      selectedSkills.map((s) => s.id),
      selectedOkf.map((n) => n.id),
    );

    return { skills: selectedSkills, okf: selectedOkf };
  }

  saveEvolvedSkill(skill: SkillRecord): SkillRecord {
    const validated = SkillRecordSchema.parse(skill);
    this.skills.set(validated.id, validated);
    this.recordHistory(
      'save_skill',
      `Skill RSI salva: ${validated.name} v${validated.version} (${validated.id})`,
      [validated.id],
      [],
    );
    return validated;
  }

  loadSavedSkills(skills: SkillRecord[]): void {
    const loadedIds: string[] = [];
    for (const candidate of skills) {
      const parsed = SkillRecordSchema.safeParse(candidate);
      if (!parsed.success) continue;
      const next = parsed.data;
      const existing = this.skills.get(next.id);
      if (existing) {
        const cmp = compareSemver(next.version, existing.version);
        if (cmp < 0) continue;
        if (cmp === 0 && existing.source !== 'builtin' && next.source === 'builtin') continue;
      }
      this.skills.set(next.id, next);
      loadedIds.push(next.id);
    }
    if (loadedIds.length > 0) {
      this.recordHistory(
        'load_saved_skills',
        `Carregadas ${loadedIds.length} skill(s) persistidas.`,
        loadedIds,
        [],
      );
    }
  }

  /** Records job trace metrics without applying validation or RSI penalties to fast-path reuse. */
  recordJobTrace(
    trace: Pick<
      AiJobTrace,
      | 'id'
      | 'prompt'
      | 'mode'
      | 'status'
      | 'provider'
      | 'usedSkills'
      | 'usedOkf'
      | 'validatorScore'
      | 'resultSummary'
    >,
  ): void {
    const fastPathSkippedValidator =
      trace.mode === 'fast-path' && trace.validatorScore === undefined;
    const summary: HarnessTraceSummary = {
      id: trace.id,
      timestamp: Date.now(),
      prompt: trace.prompt.slice(0, 180),
      mode: trace.mode,
      status: trace.status,
      provider: trace.provider,
      usedSkills: [...trace.usedSkills],
      usedOkf: [...trace.usedOkf],
      validatorScore: trace.validatorScore,
      resultSummary: trace.resultSummary?.slice(0, 240),
      fastPathSkippedValidator,
    };
    this.recentTraces.unshift(summary);
    if (this.recentTraces.length > 40) {
      this.recentTraces.pop();
    }
    this.recordHistory(
      'record_trace',
      fastPathSkippedValidator
        ? `Fast-Path reutilizou catálogo validado (${trace.status}).`
        : `Trace [${trace.mode}/${trace.status}]: "${trace.prompt.slice(0, 42)}"`,
      trace.usedSkills,
      trace.usedOkf,
    );
  }

  getRecentTraces(limit = 20): readonly HarnessTraceSummary[] {
    return this.recentTraces.slice(0, Math.max(1, limit));
  }

  getHistory(): readonly HarnessHistoryEntry[] {
    return this.history;
  }
}
