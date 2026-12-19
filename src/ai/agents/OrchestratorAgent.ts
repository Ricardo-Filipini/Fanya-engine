import { ATMOSPHERE_PRESETS } from '../../core/atmospherePresets';
import type { BlueprintRegistry } from '../../core/BlueprintRegistry';
import type { SignalBus } from '../../core/SignalBus';
import type {
  AiJobTrace,
  AiProactiveSuggestion,
  AiTraceStep,
  SkillRecord,
  WorldBlueprint,
} from '../../core/schemas';
import { HarnessManager } from '../harness/HarnessManager';
import { OpenRouterClient } from '../providers/OpenRouterClient';
import {
  AssetVisualSubagent,
  RsiCuratorAgent,
  RulesAbilityEventSubagent,
  WorldScenarioSubagent,
  detectAtmospherePreset,
  type AttachmentContext,
  type SynthesizedArtifact,
} from './Subagents';
import { ValidatorAgent, type ValidatorTargetKind } from './ValidatorAgent';

export interface HotReloadApplyResult {
  snapshotId: string;
  entityIds: string[];
}

export interface OrchestratorOptions {
  registry: BlueprintRegistry;
  signalBus: SignalBus;
  harness?: HarnessManager;
  openRouter?: OpenRouterClient;
  onApplyArtifact?: (
    artifacts: SynthesizedArtifact[],
    trace: AiJobTrace,
  ) => Promise<HotReloadApplyResult> | HotReloadApplyResult;
  onSaveSkill?: (skill: SkillRecord) => Promise<void> | void;
}

export interface SubmitPromptOptions {
  attachments?: AttachmentContext[];
  activeWorldId?: string;
  anchorPosition?: [number, number, number];
}

const MAX_VALIDATION_CYCLES = 2;

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function microYield(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function jobId(): string {
  return `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function classifyMode(prompt: string): {
  mode: AiJobTrace['mode'];
  needsAsset: boolean;
  needsWorld: boolean;
  needsRules: boolean;
} {
  const norm = normalizeText(prompt);

  if (/(melhor.*skill|evolu.*skill|cri.*skill|atualiz.*skill|rsi\b|aprend.*com)/.test(norm)) {
    return { mode: 'rsi', needsAsset: false, needsWorld: false, needsRules: false };
  }

  const hasAsset =
    /(cavaleiro|knight|lobo|wolf|dragao|dragon|cavalo|corcel|horse|orc|ogro|mago|mage|golem|pirata|corsario|carro|car\b|coupe|galeao|navio|barco|ship|nave|starfighter|espada|lamina|machado|alabarda|escudo|fork|forke)/.test(
      norm,
    );
  const hasRules =
    /(magia|habilidade|ability|feitico|spell|cura|heal|evento|event|chefe|boss|quest|missao|invasao)/.test(
      norm,
    ) ||
    (/(tempestade|tormenta)/.test(norm) && /(evento|event|crie|criar|create|iniciar|start)/.test(norm));
  const hasPreset = detectAtmospherePreset(norm) !== null;
  const hasWorld = hasPreset || /(ceu|sky|clima|iluminacao|neblina|fog|bioma|cenario|scenario|biome)/.test(norm);

  if (hasWorld && !hasAsset && !hasRules && !/(novo bioma|novo cenario)/.test(norm)) {
    return { mode: 'fast-path', needsAsset: false, needsWorld: true, needsRules: false };
  }

  return {
    mode: 'multi-agent',
    needsAsset: hasAsset || (!hasWorld && !hasRules),
    needsWorld: hasWorld,
    needsRules: hasRules,
  };
}

function getValidatorKind(artifact: SynthesizedArtifact): ValidatorTargetKind {
  if (artifact.kind === 'atmosphere') return 'atmosphere';
  return artifact.kind;
}

function getCandidateObject(artifact: SynthesizedArtifact): Record<string, unknown> {
  if (artifact.kind === 'atmosphere') {
    return (artifact.atmospherePatch ?? {}) as Record<string, unknown>;
  }
  return (artifact.envelope?.payload ?? {}) as Record<string, unknown>;
}

function cloneTrace(trace: AiJobTrace): AiJobTrace {
  return {
    ...trace,
    usedSkills: [...trace.usedSkills],
    usedOkf: [...trace.usedOkf],
    steps: trace.steps.map((s) => ({ ...s })),
  };
}

export class OrchestratorAgent {
  readonly harness: HarnessManager;
  readonly openRouter: OpenRouterClient;
  readonly validator: ValidatorAgent;
  readonly assetSubagent: AssetVisualSubagent;
  readonly worldSubagent: WorldScenarioSubagent;
  readonly rulesSubagent: RulesAbilityEventSubagent;
  readonly rsiCurator: RsiCuratorAgent;

  private readonly registry: BlueprintRegistry;
  private readonly signalBus: SignalBus;
  private readonly onApplyArtifact?: OrchestratorOptions['onApplyArtifact'];
  private readonly onSaveSkill?: OrchestratorOptions['onSaveSkill'];

  private jobs: AiJobTrace[] = [];
  private queue: Promise<unknown> = Promise.resolve();
  private activeCount = 0;

  constructor(options: OrchestratorOptions) {
    this.registry = options.registry;
    this.signalBus = options.signalBus;
    this.harness = options.harness ?? new HarnessManager();
    this.openRouter = options.openRouter ?? new OpenRouterClient();
    this.validator = new ValidatorAgent(this.openRouter, () => this.harness.getInvariantsMarkdown());
    this.assetSubagent = new AssetVisualSubagent(this.openRouter);
    this.worldSubagent = new WorldScenarioSubagent(this.openRouter);
    this.rulesSubagent = new RulesAbilityEventSubagent(this.openRouter);
    this.rsiCurator = new RsiCuratorAgent(this.openRouter);
    this.onApplyArtifact = options.onApplyArtifact;
    this.onSaveSkill = options.onSaveSkill;
  }

  getJobs(): readonly AiJobTrace[] {
    return this.jobs;
  }

  isBusy(): boolean {
    return this.activeCount > 0;
  }

  private emitJob(trace: AiJobTrace): void {
    this.signalBus.emit('aiJobUpdated', cloneTrace(trace));
  }

  private pushStep(trace: AiJobTrace, step: AiTraceStep): void {
    trace.steps.push(step);
    this.emitJob(trace);
  }

  submitPrompt(prompt: string, options?: SubmitPromptOptions): Promise<AiJobTrace> {
    const cleanPrompt = prompt.trim();
    const run = async (): Promise<AiJobTrace> => {
      this.activeCount++;
      try {
        return await this.executePrompt(cleanPrompt, options);
      } finally {
        this.activeCount--;
      }
    };

    const next = this.queue.then(run, run);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async executePrompt(prompt: string, options?: SubmitPromptOptions): Promise<AiJobTrace> {
    const classification = classifyMode(prompt);
    const trace: AiJobTrace = {
      id: jobId(),
      prompt,
      mode: classification.mode,
      provider: this.openRouter.isConfigured() ? 'openrouter' : 'local-synthesizer',
      status: 'queued',
      usedSkills: [],
      usedOkf: [],
      cycles: 0,
      steps: [],
      startedAt: Date.now(),
    };
    this.jobs.unshift(trace);
    if (this.jobs.length > 30) this.jobs.pop();
    this.emitJob(trace);

    if (!prompt) {
      trace.status = 'failed';
      trace.error = 'Prompt vazio.';
      trace.finishedAt = Date.now();
      this.emitJob(trace);
      return cloneTrace(trace);
    }

    if (classification.mode === 'rsi') {
      const skill = await this.evolveSkillInternal(prompt, undefined, trace);
      trace.resultSummary = skill
        ? `Skill "${skill.name}" evoluída para v${skill.version} (RSI).`
        : 'Não foi possível validar a evolução RSI.';
      trace.finishedAt = Date.now();
      this.emitJob(trace);
      return cloneTrace(trace);
    }

    try {
      await microYield();
      trace.status = 'planning';
      this.emitJob(trace);

      // Step 1: Harness Progressive Disclosure
      const tHarness = performance.now();
      const category =
        classification.mode === 'fast-path'
          ? 'world'
          : classification.needsAsset
            ? 'asset'
            : 'rules';
      const contextPack = this.harness.selectContextForTask(prompt, category, 3);
      trace.usedSkills = contextPack.skills.map((s) => `${s.id}@${s.version}`);
      trace.usedOkf = contextPack.okf.map((n) => n.id);
      this.pushStep(trace, {
        agent: 'Harness',
        status: 'ok',
        summary: `Progressive Disclosure: ${contextPack.skills.length} skill(s), ${contextPack.okf.length} nó(s) OKF.`,
        durationMs: Math.round(performance.now() - tHarness),
        detail: trace.usedSkills.join(', '),
      });

      // Step 2: Catalog-First Search
      const tSearch = performance.now();
      const catalogHits = this.registry.search(prompt, undefined, 6);
      trace.forkedFromId = catalogHits[0]?.id ?? null;
      this.pushStep(trace, {
        agent: 'CatalogSearch',
        status: 'ok',
        summary:
          catalogHits.length > 0
            ? `Catalog-First: ${catalogHits.length} blueprint(s) compatíveis (top: ${catalogHits[0].name}).`
            : 'Catalog-First: nenhum match direto; síntese declarativa habilitada.',
        durationMs: Math.round(performance.now() - tSearch),
        detail: catalogHits.map((h) => h.id).join(', '),
      });

      await microYield();
      trace.status = 'generating';
      this.emitJob(trace);

      // Step 3: Subagents + Zero-Context Validator retry loop (max 2 cycles)
      let approvedArtifacts: SynthesizedArtifact[] = [];
      let retryFeedback: string[] = [];
      let finalApproved = false;
      let lastScore = 0;
      let lastVerdict = '';

      for (let cycle = 1; cycle <= MAX_VALIDATION_CYCLES; cycle++) {
        trace.cycles = cycle;
        const candidates: SynthesizedArtifact[] = [];
        const baseCtx = {
          prompt,
          registry: this.registry,
          skills: contextPack.skills,
          okf: contextPack.okf,
          attachments: options?.attachments,
          activeWorldId: options?.activeWorldId,
          retryFeedback: retryFeedback.length > 0 ? retryFeedback : undefined,
          anchorPosition: options?.anchorPosition,
        };

        if (classification.needsAsset) {
          this.openRouter.clearLastError();
          const tSub = performance.now();
          const produced = await this.assetSubagent.synthesize(baseCtx);
          const providerErr = this.openRouter.getLastError();
          if (providerErr) {
            this.pushStep(trace, {
              agent: 'AssetVisualSubagent',
              status: 'warning',
              summary: 'OpenRouter/proxy indisponível; fallback local aplicado.',
              durationMs: Math.round(performance.now() - tSub),
              detail: providerErr,
            });
            this.openRouter.clearLastError();
          }
          if (produced.length > 0) {
            candidates.push(...produced);
            this.pushStep(trace, {
              agent: 'AssetVisualSubagent',
              status: 'ok',
              summary: `${produced.length} asset(s) sintetizado(s): ${produced.map((p) => p.envelope?.name ?? p.kind).join(', ')}.`,
              durationMs: Math.round(performance.now() - tSub),
            });
          }
        }

        if (classification.needsWorld) {
          this.openRouter.clearLastError();
          const tSub = performance.now();
          const produced = await this.worldSubagent.synthesize(baseCtx);
          const providerErr = this.openRouter.getLastError();
          if (providerErr) {
            this.pushStep(trace, {
              agent: 'WorldScenarioSubagent',
              status: 'warning',
              summary: 'OpenRouter/proxy indisponível; fallback local aplicado.',
              durationMs: Math.round(performance.now() - tSub),
              detail: providerErr,
            });
            this.openRouter.clearLastError();
          }
          if (produced.length > 0) {
            candidates.push(...produced);
            this.pushStep(trace, {
              agent: 'WorldScenarioSubagent',
              status: 'ok',
              summary: produced.map((p) => p.summary).join(' '),
              durationMs: Math.round(performance.now() - tSub),
            });
          }
        }

        if (classification.needsRules) {
          this.openRouter.clearLastError();
          const tSub = performance.now();
          const produced = await this.rulesSubagent.synthesize(baseCtx);
          const providerErr = this.openRouter.getLastError();
          if (providerErr) {
            this.pushStep(trace, {
              agent: 'RulesAbilityEventSubagent',
              status: 'warning',
              summary: 'OpenRouter/proxy indisponível; fallback local aplicado.',
              durationMs: Math.round(performance.now() - tSub),
              detail: providerErr,
            });
            this.openRouter.clearLastError();
          }
          if (produced.length > 0) {
            candidates.push(...produced);
            this.pushStep(trace, {
              agent: 'RulesAbilityEventSubagent',
              status: 'ok',
              summary: `${produced.length} regra(s)/evento(s): ${produced.map((p) => p.envelope?.name ?? p.kind).join(', ')}.`,
              durationMs: Math.round(performance.now() - tSub),
            });
          }
        }

        // Safety net if a broad prompt produced nothing in specialized subagents
        if (candidates.length === 0) {
          const fallback = await this.assetSubagent.synthesize(baseCtx);
          candidates.push(...fallback);
        }

        if (candidates.length === 0) {
          trace.status = 'failed';
          trace.error = 'Nenhum artefato compatível pôde ser sintetizado para este pedido.';
          trace.finishedAt = Date.now();
          this.pushStep(trace, {
            agent: 'Orchestrator',
            status: 'warning',
            summary: trace.error,
            durationMs: 1,
          });
          return cloneTrace(trace);
        }

        await microYield();
        trace.status = 'validating';
        this.emitJob(trace);

        const tVal = performance.now();
        const cycleViolations: string[] = [];
        const sanitizedList: SynthesizedArtifact[] = [];
        let minScore = 5;

        for (const artifact of candidates) {
          const vKind = getValidatorKind(artifact);
          const candidateObj = getCandidateObject(artifact);
          const result = await this.validator.audit(vKind, candidateObj, {
            invariantsMd: this.harness.getInvariantsMarkdown(),
          });

          minScore = Math.min(minScore, result.score);
          lastVerdict = result.verdict;

          if (!result.approved) {
            cycleViolations.push(...result.violations);
          } else if (artifact.kind === 'atmosphere') {
            sanitizedList.push({
              ...artifact,
              atmospherePatch: result.sanitized as SynthesizedArtifact['atmospherePatch'],
            });
          } else if (artifact.envelope) {
            sanitizedList.push({
              ...artifact,
              envelope: {
                ...artifact.envelope,
                payload: result.sanitized,
              },
            });
          }
        }

        lastScore = minScore;
        trace.validatorScore = minScore;
        trace.validatorVerdict = lastVerdict;

        if (cycleViolations.length === 0) {
          approvedArtifacts = sanitizedList;
          finalApproved = true;
          this.pushStep(trace, {
            agent: 'IndependentValidator',
            status: 'ok',
            summary: `Aprovado (${sanitizedList.length} artefato(s), nota ${minScore.toFixed(1)}/5, ciclo ${cycle}).`,
            durationMs: Math.round(performance.now() - tVal),
            detail: lastVerdict,
          });
          break;
        }

        retryFeedback = cycleViolations;
        this.pushStep(trace, {
          agent: 'IndependentValidator',
          status: cycle < MAX_VALIDATION_CYCLES ? 'warning' : 'rejected',
          summary: `Ciclo ${cycle}: ${cycleViolations.length} violação(ões) detectada(s).`,
          durationMs: Math.round(performance.now() - tVal),
          detail: cycleViolations.slice(0, 3).join(' | '),
        });
        await microYield();
      }

      if (!finalApproved || approvedArtifacts.length === 0) {
        trace.status = 'rolled_back';
        trace.error = `Rejeitado pelo Validador Independente após ${MAX_VALIDATION_CYCLES} ciclos (${lastScore.toFixed(1)}/5).`;
        trace.finishedAt = Date.now();
        this.emitJob(trace);
        this.signalBus.emit('toast', {
          id: trace.id,
          level: 'warning',
          title: 'Alteração bloqueada pelo Validador',
          detail: retryFeedback[0] ?? 'Invariantes OKF violados.',
        });
        return cloneTrace(trace);
      }

      // Step 4: Atomic Hot-Reload injection
      await microYield();
      trace.status = 'applying';
      this.emitJob(trace);

      const tApply = performance.now();
      const firstFork = approvedArtifacts.find((a) => a.forkedFromId)?.forkedFromId;
      if (firstFork) trace.forkedFromId = firstFork;

      let applyRes: HotReloadApplyResult;
      if (this.onApplyArtifact) {
        applyRes = await this.onApplyArtifact(approvedArtifacts, cloneTrace(trace));
      } else {
        const entityIds: string[] = [];
        for (const art of approvedArtifacts) {
          if (art.envelope) {
            this.registry.register(art.envelope);
            entityIds.push(art.envelope.id);
          }
          if (art.kind === 'atmosphere' && art.atmospherePatch) {
            const presetKey = art.atmospherePatch.preset ?? 'golden_sunset';
            const mergedAtmosphere = {
              ...ATMOSPHERE_PRESETS[presetKey],
              ...art.atmospherePatch,
            };
            this.signalBus.emit('atmosphereChanged', mergedAtmosphere);
          }
        }
        applyRes = { snapshotId: `snap_${trace.id}`, entityIds };
      }

      trace.snapshotId = applyRes.snapshotId;
      trace.resultSummary = approvedArtifacts.map((a) => a.summary).join(' ');
      trace.status = 'completed';
      trace.finishedAt = Date.now();

      const reloadKind =
        approvedArtifacts.length > 1
          ? 'composite'
          : approvedArtifacts[0].kind;

      this.pushStep(trace, {
        agent: 'HotReload',
        status: 'ok',
        summary: `Hot-Reload atômico aplicado (${approvedArtifacts.length} mudança(s), snapshot ${applyRes.snapshotId}).`,
        durationMs: Math.round(performance.now() - tApply),
      });

      this.signalBus.emit('hotReloadApplied', {
        jobId: trace.id,
        label: approvedArtifacts.map((a) => a.envelope?.name ?? 'Atmosfera').join(' + '),
        kind: reloadKind,
        snapshotId: applyRes.snapshotId,
        entityIds: applyRes.entityIds,
      });

      // Emit a proactive follow-up suggestion when appropriate
      this.generateProactiveSuggestion(options?.activeWorldId);

      return cloneTrace(trace);
    } catch (err) {
      trace.status = 'failed';
      trace.error = err instanceof Error ? err.message : 'Erro inesperado na orquestração.';
      trace.finishedAt = Date.now();
      this.emitJob(trace);
      return cloneTrace(trace);
    }
  }

  async evolveSkill(feedback: string, targetSkillId?: string): Promise<SkillRecord | null> {
    const trace: AiJobTrace = {
      id: jobId(),
      prompt: feedback.trim(),
      mode: 'rsi',
      provider: this.openRouter.isConfigured() ? 'openrouter' : 'local-synthesizer',
      status: 'queued',
      usedSkills: [],
      usedOkf: ['okf-engine-invariants'],
      cycles: 0,
      steps: [],
      startedAt: Date.now(),
    };
    this.jobs.unshift(trace);
    if (this.jobs.length > 30) this.jobs.pop();
    this.emitJob(trace);

    const saved = await this.evolveSkillInternal(feedback.trim(), targetSkillId, trace);
    trace.resultSummary = saved
      ? `Skill "${saved.name}" v${saved.version} validada e salva (RSI).`
      : 'Evolução de skill rejeitada pelo Validador.';
    trace.finishedAt = Date.now();
    this.emitJob(trace);
    return saved;
  }

  private async evolveSkillInternal(
    feedback: string,
    targetSkillId: string | undefined,
    trace: AiJobTrace,
  ): Promise<SkillRecord | null> {
    const existingSkills = this.harness.getSkills();
    const targetSkill =
      (targetSkillId ? existingSkills.find((s) => s.id === targetSkillId) : undefined) ??
      this.harness.selectContextForTask(feedback, undefined, 1).skills[0] ??
      null;

    if (targetSkill) {
      trace.usedSkills = [`${targetSkill.id}@${targetSkill.version}`];
    }

    trace.status = 'generating';
    this.emitJob(trace);

    for (let cycle = 1; cycle <= MAX_VALIDATION_CYCLES; cycle++) {
      trace.cycles = cycle;
      const tCurate = performance.now();
      const evolved = await this.rsiCurator.curateSkill(
        feedback,
        targetSkill,
        this.harness.getInvariantsMarkdown(),
      );

      this.pushStep(trace, {
        agent: 'RsiCuratorAgent',
        status: 'ok',
        summary: `Proposta RSI gerada: ${evolved.name} v${evolved.version}.`,
        durationMs: Math.round(performance.now() - tCurate),
      });

      trace.status = 'validating';
      this.emitJob(trace);

      const tVal = performance.now();
      const audit = await this.validator.audit('skill', evolved as unknown as Record<string, unknown>, {
        invariantsMd: this.harness.getInvariantsMarkdown(),
      });
      trace.validatorScore = audit.score;
      trace.validatorVerdict = audit.verdict;

      if (audit.approved) {
        const saved = this.harness.saveEvolvedSkill(audit.sanitized as SkillRecord);
        if (this.onSaveSkill) {
          await this.onSaveSkill(saved);
        }
        trace.status = 'completed';
        this.pushStep(trace, {
          agent: 'IndependentValidator',
          status: 'ok',
          summary: `Skill RSI aprovada (${audit.score.toFixed(1)}/5) e persistida.`,
          durationMs: Math.round(performance.now() - tVal),
        });
        return saved;
      }

      this.pushStep(trace, {
        agent: 'IndependentValidator',
        status: cycle < MAX_VALIDATION_CYCLES ? 'warning' : 'rejected',
        summary: `Skill RSI rejeitada no ciclo ${cycle}: ${audit.violations[0] ?? 'invariante violado'}.`,
        durationMs: Math.round(performance.now() - tVal),
      });
    }

    trace.status = 'rolled_back';
    trace.error = 'Skill RSI rejeitada pelo Validador Independente.';
    return null;
  }

  /** Inspects the catalog for blueprints absent from the active world and emits a proactive tip. */
  generateProactiveSuggestion(activeWorldId?: string): AiProactiveSuggestion | null {
    const world: WorldBlueprint | undefined = activeWorldId
      ? this.registry.getWorld(activeWorldId)
      : undefined;
    const activeIds = new Set<string>(world?.spawns.map((s) => s.blueprintId) ?? []);

    const candidates: Array<{ refId: string; label: string; prompt: string; reason: string }> = [
      {
        refId: 'pl_frost_wolf',
        label: 'Lobo de Gelo Montável',
        prompt: 'crie um lobo de gelo gigante montável',
        reason: 'Encontrei um Lobo Alfa no catálogo ainda ausente neste mundo.',
      },
      {
        refId: 'pl_dragon_elder',
        label: 'Dragão Elétrico',
        prompt: 'crie um dragão elétrico voador',
        reason: 'Um fork elemental do Dragão Alado adiciona verticalidade aérea imediata.',
      },
      {
        refId: 'veh_turbo_car',
        label: 'Coupé Turbo Vermelho',
        prompt: 'crie um carro vermelho turbo',
        reason: 'Um veículo rápido fora do catálogo permite explorar o terreno em segundos.',
      },
      {
        refId: 'veh_galleon',
        label: 'Galeão das Marés',
        prompt: 'crie um galeão azul das marés',
        reason: 'Desbloqueie batalhas navais com combos de Água + Raio.',
      },
      {
        refId: 'veh_starfighter',
        label: 'Caça Estelar Fanya-X',
        prompt: 'crie uma nave estelar ciano',
        reason: 'Permite decolar direto para a órbita e testar gravidade zero.',
      },
      {
        refId: 'pl_orc_boss',
        label: 'Evento de Chefe Orc',
        prompt: 'forke o orc com armadura dourada e um evento de chefe por 2 minutos',
        reason: 'Um desafio temporizado aumenta o ritmo e dropa recompensa rúnica.',
      },
    ];

    const chosen = candidates.find(
      (c) => !activeIds.has(c.refId) && Boolean(this.registry.get(c.refId)),
    );
    if (!chosen) return null;

    const suggestion: AiProactiveSuggestion = {
      id: `sug_${chosen.refId}_${Math.random().toString(36).slice(2, 5)}`,
      label: chosen.label,
      prompt: chosen.prompt,
      reason: chosen.reason,
      catalogRefId: chosen.refId,
    };

    this.signalBus.emit('aiProactiveSuggestion', suggestion);
    return suggestion;
  }
}
