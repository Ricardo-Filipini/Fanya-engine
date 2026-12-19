import {
  AbilityBlueprintSchema,
  ActionTypeSchema,
  AtmosphereStateSchema,
  EventBlueprintSchema,
  ItemBlueprintSchema,
  PlayerBlueprintSchema,
  ScenarioBlueprintSchema,
  SkillRecordSchema,
  WorldBlueprintSchema,
} from '../../core/schemas';
import { validateExpression } from '../../rules/ExpressionEvaluator';
import type { OpenRouterClient } from '../providers/OpenRouterClient';

export type ValidatorTargetKind =
  | 'player'
  | 'item'
  | 'ability'
  | 'event'
  | 'scenario'
  | 'world'
  | 'atmosphere'
  | 'skill';

export interface ValidationResult {
  approved: boolean;
  score: number;
  violations: string[];
  sanitized: Record<string, unknown>;
  verdict: string;
}

export interface ValidatorAuditOptions {
  useLlmAudit?: boolean;
  invariantsMd?: string;
}

const ALLOWED_ACTION_TYPES = new Set<string>(ActionTypeSchema.options);

const FORBIDDEN_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'eval(', regex: /eval\s*\(/i },
  { label: 'new Function', regex: /new\s+Function\b/i },
  { label: '<script', regex: /<script\b/i },
  { label: 'javascript:', regex: /javascript\s*:/i },
  { label: 'vbscript:', regex: /vbscript\s*:/i },
  { label: 'data:text/html', regex: /data\s*:\s*text\/html/i },
  { label: 'onerror=', regex: /onerror\s*=/i },
  { label: 'gl_FragColor', regex: /gl_FragColor/i },
  { label: 'gl_Position', regex: /gl_Position/i },
  { label: '@group(', regex: /@group\s*\(/i },
  { label: '@fragment', regex: /@fragment\b/i },
  { label: '@vertex', regex: /@vertex\b/i },
  { label: '@compute', regex: /@compute\b/i },
  { label: 'void main', regex: /void\s+main\b/i },
  { label: 'vec4(', regex: /vec4\s*\(/i },
  { label: '__proto__', regex: /__proto__/i },
  { label: 'constructor(', regex: /constructor\s*\(/i },
];

function scanForbiddenStrings(value: unknown, path = 'root', seen = new WeakSet<object>()): string[] {
  const hits: string[] = [];

  if (typeof value === 'string') {
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.regex.test(value)) {
        hits.push(`Segurança: padrão proibido "${pattern.label}" detectado em ${path}.`);
      }
    }
    return hits;
  }

  if (!value || typeof value !== 'object') {
    return hits;
  }

  if (seen.has(value as object)) return hits;
  seen.add(value as object);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      hits.push(...scanForbiddenStrings(value[i], `${path}[${i}]`, seen));
    }
    return hits;
  }

  const obj = value as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(obj)) {
    for (const pattern of FORBIDDEN_PATTERNS) {
      if (pattern.regex.test(key)) {
        hits.push(`Segurança: chave proibida "${pattern.label}" detectada em ${path}.${key}.`);
      }
    }
    const propValue = obj[key];
    hits.push(...scanForbiddenStrings(propValue, `${path}.${key}`, seen));
  }

  return hits;
}

function asFiniteNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function checkInvariantBounds(kind: ValidatorTargetKind, raw: Record<string, unknown>): string[] {
  const violations: string[] = [];

  if (kind === 'player') {
    const scale = asFiniteNumber(raw.scale);
    if (scale !== null && (scale < 0.4 || scale > 6.0)) {
      violations.push(`OKF entity_scale_range: scale de player (${scale}) fora de [0.4, 6.0].`);
    }
  }

  if (kind === 'item') {
    const scale = asFiniteNumber(raw.scale);
    if (scale !== null && (scale < 0.1 || scale > 25.0)) {
      violations.push(`OKF entity_scale_range: scale de item (${scale}) fora de [0.1, 25.0].`);
    }
  }

  const material = raw.material;
  if (material && typeof material === 'object' && !Array.isArray(material)) {
    const matObj = material as Record<string, unknown>;
    const emissive = asFiniteNumber(matObj.emissiveIntensity);
    if (emissive !== null && (emissive < 0 || emissive > 4.0)) {
      violations.push(`OKF max_emissive_intensity: emissiveIntensity (${emissive}) deve estar em [0, 4.0].`);
    }
  }

  if (kind === 'ability') {
    const cooldown = asFiniteNumber(raw.cooldown);
    if (cooldown !== null && (cooldown < 0.25 || cooldown > 60)) {
      violations.push(`OKF ability_io_contract: cooldown (${cooldown}) fora de [0.25, 60]s.`);
    }
    if (Array.isArray(raw.actions) && raw.actions.length === 0) {
      violations.push('OKF ability_io_contract: ability precisa de pelo menos 1 ação declarativa.');
    }
    if (typeof raw.formula === 'string') {
      const exprResult = validateExpression(raw.formula);
      if (!exprResult.ok) {
        violations.push(`OKF ability_io_contract: fórmula inválida (${exprResult.error ?? 'expressão não permitida'}).`);
      }
    }
  }

  if (kind === 'event') {
    const duration = asFiniteNumber(raw.durationSec);
    if (duration !== null && (duration < 15 || duration > 600)) {
      violations.push(`OKF events_transversal_layer: durationSec (${duration}) fora de [15, 600]s.`);
    }
  }

  if (kind === 'atmosphere') {
    const fogDensity = asFiniteNumber(raw.fogDensity);
    if (fogDensity !== null && (fogDensity < 0.0002 || fogDensity > 0.015)) {
      violations.push(`OKF atmosphere: fogDensity (${fogDensity}) fora de [0.0002, 0.015].`);
    }
  }

  if (kind === 'world') {
    const physics = raw.physics;
    if (physics && typeof physics === 'object' && !Array.isArray(physics)) {
      const maxLights = asFiniteNumber((physics as Record<string, unknown>).maxShadowLights);
      if (maxLights !== null && maxLights > 4) {
        violations.push(`OKF max_shadow_lights: maxShadowLights (${maxLights}) excede o limite de 4.`);
      }
    }
  }

  if (Array.isArray(raw.actions)) {
    for (let i = 0; i < raw.actions.length; i++) {
      const entry = raw.actions[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        violations.push(`OKF closed_action_registry: actions[${i}] inválido.`);
        continue;
      }
      const actionType = (entry as Record<string, unknown>).type;
      if (typeof actionType !== 'string' || !ALLOWED_ACTION_TYPES.has(actionType)) {
        violations.push(
          `OKF closed_action_registry: ação "${String(actionType)}" não pertence à lista fechada (${Array.from(ALLOWED_ACTION_TYPES).join(', ')}).`,
        );
      }
    }
  }

  return violations;
}

function getSchemaForKind(kind: ValidatorTargetKind) {
  switch (kind) {
    case 'player':
      return PlayerBlueprintSchema;
    case 'item':
      return ItemBlueprintSchema;
    case 'ability':
      return AbilityBlueprintSchema;
    case 'event':
      return EventBlueprintSchema;
    case 'scenario':
      return ScenarioBlueprintSchema;
    case 'world':
      return WorldBlueprintSchema;
    case 'atmosphere':
      return AtmosphereStateSchema.partial();
    case 'skill':
      return SkillRecordSchema;
  }
}

/**
 * Independent Zero-Context Validator Agent.
 * Holds ZERO conversation history — only inspects candidate JSON + OKF invariants + Zod v4 schemas.
 */
export class ValidatorAgent {
  constructor(
    private readonly openRouter?: OpenRouterClient,
    private readonly getInvariantsMd?: () => string,
  ) {}

  async audit(
    kind: ValidatorTargetKind,
    candidate: Record<string, unknown>,
    options?: ValidatorAuditOptions,
  ): Promise<ValidationResult> {
    const violations: string[] = [];

    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      return {
        approved: false,
        score: 0,
        violations: ['Candidato não é um objeto JSON válido.'],
        sanitized: {},
        verdict: 'Rejeitado: formato raiz inválido.',
      };
    }

    // 1. Recursive security check for forbidden tokens (keys + values)
    const securityViolations = scanForbiddenStrings(candidate);
    violations.push(...securityViolations);

    // 2. Pre-clamp OKF invariants check
    const invariantViolations = checkInvariantBounds(kind, candidate);
    violations.push(...invariantViolations);

    // 3. Exact Zod v4 schema validation & numeric clamping
    const schema = getSchemaForKind(kind);
    const parsed = schema.safeParse(candidate);
    let sanitized: Record<string, unknown> = structuredClone(candidate);

    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const issuePath = issue.path.join('.') || 'root';
        violations.push(`Zod [${kind}.${issuePath}]: ${issue.message}`);
      }
    } else {
      sanitized = parsed.data as Record<string, unknown>;
    }

    // Calculate deterministic score (0..5)
    let score = 5.0;
    score -= securityViolations.length * 2.5;
    score -= invariantViolations.length * 1.1;
    if (!parsed.success) {
      score -= Math.min(3.0, parsed.error.issues.length * 0.75);
    }

    let approved = securityViolations.length === 0 && invariantViolations.length === 0 && parsed.success;
    let verdict = approved
      ? `Aprovado na auditoria determinística (${kind}) sem violações de segurança ou invariantes OKF.`
      : `Rejeitado com ${violations.length} violação(ões) em ${kind}.`;

    // 4. Optional independent zero-context LLM audit pass (when OpenRouter is configured)
    const shouldRunLlm =
      approved &&
      options?.useLlmAudit !== false &&
      Boolean(this.openRouter?.isConfigured());

    if (shouldRunLlm && this.openRouter) {
      try {
        const invariants = options?.invariantsMd ?? this.getInvariantsMd?.() ?? '';
        const llmSystem = [
          'Você é o Agente Validador Independente da Fanya Engine 3D (ZERO histórico da geração).',
          'Avalie exclusivamente o JSON candidato contra os invariantes OKF abaixo.',
          'Responda APENAS JSON válido: {"approved": boolean, "score": number (0-5), "violations": string[], "verdict": string}.',
          invariants ? `\n--- OKF INVARIANTS ---\n${invariants.slice(0, 3500)}` : '',
        ].join('\n');

        const llmUser = `Tipo: ${kind}\nCandidato JSON:\n${JSON.stringify(sanitized).slice(0, 6000)}`;
        const auditRes = await this.openRouter.chatJson<{
          approved?: boolean;
          score?: number;
          violations?: unknown[];
          verdict?: string;
        }>('validator', llmSystem, llmUser, undefined, { temperature: 0.1, maxTokens: 600 });

        const llmViolations = Array.isArray(auditRes.violations)
          ? auditRes.violations.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 6)
          : [];

        if (typeof auditRes.score === 'number' && Number.isFinite(auditRes.score)) {
          score = Math.min(score, Math.max(0, Math.min(5, auditRes.score)));
        }

        if (auditRes.approved === false || llmViolations.length > 0) {
          approved = false;
          violations.push(...llmViolations.map((v) => `LLM Auditor: ${v}`));
          verdict = typeof auditRes.verdict === 'string' && auditRes.verdict.trim()
            ? auditRes.verdict.trim()
            : `Rejeitado pelo auditor independente LLM (${llmViolations.length} apontamento(s)).`;
        } else if (typeof auditRes.verdict === 'string' && auditRes.verdict.trim()) {
          verdict = `${auditRes.verdict.trim()} [Zero-Context LLM OK]`;
        }
      } catch {
        verdict = `${verdict} (LLM secundário indisponível; aprovado via Zod/OKF local).`;
      }
    }

    const clampedScore = Math.round(Math.max(0, Math.min(5, score)) * 100) / 100;
    return {
      approved,
      score: clampedScore,
      violations,
      sanitized,
      verdict,
    };
  }
}
