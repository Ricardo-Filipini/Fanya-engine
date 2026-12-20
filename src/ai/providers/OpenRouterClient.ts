import type { z } from 'zod';

export type OpenRouterRole = 'orchestrator' | 'fast' | 'vision' | 'validator';

export interface OpenRouterModelPreset {
  id: string;
  label: string;
  provider: string;
  free: boolean;
  recommendedRoles: OpenRouterRole[];
  note: string;
}

export const DEFAULT_FREE_OPENROUTER_MODELS = {
  orchestratorModel: 'z-ai/glm-5.3:free',
  fastModel: 'nvidia/nemotron-3.5-lightning:free',
  visionModel: 'nvidia/nemotron-3.5-super-vl:free',
  validatorModel: 'recursive/flint-v1.1:free',
} as const;

export const OPENROUTER_MODEL_PRESETS: readonly OpenRouterModelPreset[] = [
  {
    id: 'z-ai/glm-5.3:free',
    label: 'GLM 5.3 (:free)',
    provider: 'Z.ai',
    free: true,
    recommendedRoles: ['orchestrator'],
    note: '1M ctx • tool calling, structured outputs e raciocínio ativo para orquestrar cenas e regras.',
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    label: 'Nemotron 3 Ultra 550B (:free)',
    provider: 'NVIDIA',
    free: true,
    recommendedRoles: ['orchestrator'],
    note: '1M ctx • alternativa direta para planejamento multi-etapa em pipelines de agentes.',
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    label: 'Nemotron 3.5 Lightning (:free)',
    provider: 'NVIDIA',
    free: true,
    recommendedRoles: ['fast'],
    note: 'MoE 3B/30B • 1M ctx • respostas rápidas com tools para alto volume.',
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    label: 'Gemma 4 26B A4B (:free)',
    provider: 'Google',
    free: true,
    recommendedRoles: ['fast'],
    note: 'Ultra-baixa latência para tarefas rápidas e estruturadas.',
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    label: 'Nemotron 3.5 Super VL (:free)',
    provider: 'NVIDIA',
    free: true,
    recommendedRoles: ['vision'],
    note: '1M ctx • multimodal (imagem/vídeo) + tool calling e structured outputs.',
  },
  {
    id: 'recursive/flint-v1.1:free',
    label: 'Flint v1.1 (:free)',
    provider: 'Recursive',
    free: true,
    recommendedRoles: ['validator'],
    note: '262K ctx • focado em agentes de código, caça a bugs e validação isolada.',
  },
  {
    id: 'google/gemma-4-31b-it:free',
    label: 'Gemma 4 31B (:free)',
    provider: 'Google',
    free: true,
    recommendedRoles: ['validator', 'orchestrator'],
    note: 'Alternativa confiável para validação com JSON rígido.',
  },
  {
    id: 'liquid/lfm-3-1.7b:free',
    label: 'LFM 3 1.7B (:free)',
    provider: 'Liquid',
    free: true,
    recommendedRoles: ['fast', 'validator'],
    note: 'Modelo compacto ultrarrápido para saídas estruturadas simples.',
  },
  {
    id: 'google/gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (pago)',
    provider: 'Google',
    free: false,
    recommendedRoles: ['fast', 'vision', 'validator', 'orchestrator'],
    note: 'Opção paga de baixa latência, visão multimodal e JSON estruturado.',
  },
];

export interface OpenRouterConfig {
  apiKey: string;
  edgeFunctionUrl?: string;
  supabasePublishableKey?: string;
  getAuthToken?: () => Promise<string | undefined>;
  orchestratorModel: string;
  fastModel: string;
  visionModel: string;
  validatorModel: string;
}

export interface ChatJsonOptions<T = Record<string, unknown>> {
  bypassCache?: boolean;
  authToken?: string;
  temperature?: number;
  maxTokens?: number;
  schema?: z.ZodType<T>;
}

interface CacheEntry {
  value: unknown;
  createdAt: number;
}

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 64;
const REQUEST_TIMEOUT_MS = 28_000;
const GUEST_STORAGE_KEY = 'fanya-guest-session-id';

let memoryGuestId: string | null = null;

function readEnvVar(name: string): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return typeof metaEnv?.[name] === 'string' ? metaEnv[name]!.trim() : '';
  } catch {
    return '';
  }
}

function deriveDefaultEdgeUrl(): string | undefined {
  const explicit = readEnvVar('VITE_OPENROUTER_EDGE_FUNCTION_URL');
  if (explicit) return explicit;
  const supaUrl = readEnvVar('VITE_SUPABASE_URL');
  if (!supaUrl) return undefined;
  return `${supaUrl.replace(/\/+$/, '')}/functions/v1/openrouter-orchestrator`;
}

/** Returns a stable guest session ID persisted in sessionStorage for Edge Function rate-limiting. */
export function getOrCreateGuestSessionId(): string {
  if (memoryGuestId) return memoryGuestId;
  try {
    if (typeof sessionStorage !== 'undefined') {
      const existing = sessionStorage.getItem(GUEST_STORAGE_KEY);
      if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) {
        memoryGuestId = existing;
        return existing;
      }
      const generated = `gst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(GUEST_STORAGE_KEY, generated);
      memoryGuestId = generated;
      return generated;
    }
  } catch {
    // Private browsing or non-DOM runtime fallback
  }
  memoryGuestId = `gst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return memoryGuestId;
}

/** Ensures Edge Function proxy URLs strictly use HTTPS or loopback HTTP for local development. */
export function isSafeEdgeFunctionUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Deterministic FNV-1a 32-bit hex digest used for semantic request caching. */
export function computeSemanticHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Safely extracts JSON from raw LLM text (handles ```json fences and prose wrappers). */
export function extractJsonFromText(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Resposta JSON vazia do provedor de IA.');
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    // Fallback: locate the first balanced object or array substring without regex backtracking.
    const firstBrace = candidate.indexOf('{');
    const firstBracket = candidate.indexOf('[');
    const start =
      firstBrace === -1
        ? firstBracket
        : firstBracket === -1
          ? firstBrace
          : Math.min(firstBrace, firstBracket);

    if (start === -1) {
      throw new Error('Nenhum objeto JSON válido encontrado na resposta da IA.');
    }

    const openChar = candidate[start];
    const closeChar = openChar === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
      } else if (ch === openChar) {
        depth++;
      } else if (ch === closeChar) {
        depth--;
        if (depth === 0) {
          const slice = candidate.slice(start, i + 1);
          return JSON.parse(slice) as unknown;
        }
      }
    }

    throw new Error('JSON truncado ou malformado na resposta da IA.');
  }
}

export class OpenRouterClient {
  private config: OpenRouterConfig;
  private cache = new Map<string, CacheEntry>();
  private lastError: string | null = null;
  private lastUsedModel: string | null = null;

  constructor(initial?: Partial<OpenRouterConfig>) {
    const edgeUrl = deriveDefaultEdgeUrl();
    const pubKey = readEnvVar('VITE_SUPABASE_PUBLISHABLE_KEY');
    this.config = {
      apiKey: readEnvVar('VITE_OPENROUTER_API_KEY'),
      edgeFunctionUrl: edgeUrl || undefined,
      supabasePublishableKey: pubKey || undefined,
      orchestratorModel: readEnvVar('VITE_OPENROUTER_ORCHESTRATOR_MODEL') || DEFAULT_FREE_OPENROUTER_MODELS.orchestratorModel,
      fastModel: readEnvVar('VITE_OPENROUTER_FAST_MODEL') || DEFAULT_FREE_OPENROUTER_MODELS.fastModel,
      visionModel: readEnvVar('VITE_OPENROUTER_VISION_MODEL') || DEFAULT_FREE_OPENROUTER_MODELS.visionModel,
      validatorModel: readEnvVar('VITE_OPENROUTER_VALIDATOR_MODEL') || DEFAULT_FREE_OPENROUTER_MODELS.validatorModel,
      ...initial,
    };
  }

  configure(patch: Partial<OpenRouterConfig>): OpenRouterConfig {
    this.config = {
      ...this.config,
      ...patch,
      apiKey: patch.apiKey !== undefined ? patch.apiKey.trim() : this.config.apiKey,
      edgeFunctionUrl:
        patch.edgeFunctionUrl !== undefined
          ? patch.edgeFunctionUrl.trim() || undefined
          : this.config.edgeFunctionUrl,
      supabasePublishableKey:
        patch.supabasePublishableKey !== undefined
          ? patch.supabasePublishableKey.trim() || undefined
          : this.config.supabasePublishableKey,
      getAuthToken: patch.getAuthToken !== undefined ? patch.getAuthToken : this.config.getAuthToken,
    };
    return this.getConfig();
  }

  getConfig(): OpenRouterConfig {
    return { ...this.config };
  }

  getSerializableConfig(): Omit<OpenRouterConfig, 'getAuthToken'> {
    const { getAuthToken: _omit, ...serializable } = this.config;
    return serializable;
  }

  isConfigured(): boolean {
    if (this.config.apiKey.trim()) return true;
    const edgeUrl = this.config.edgeFunctionUrl?.trim();
    return Boolean(edgeUrl && isSafeEdgeFunctionUrl(edgeUrl));
  }

  getLastError(): string | null {
    return this.lastError;
  }

  clearLastError(): void {
    this.lastError = null;
  }

  clearCache(): void {
    this.cache.clear();
  }

  /** Tests active cloud AI route (BYOK or Edge Function) with a minimal uncached ping. */
  async testConnection(): Promise<{ ok: boolean; mode: 'byok' | 'edge' | 'local'; model?: string; message: string }> {
    const hasKey = Boolean(this.config.apiKey.trim());
    const edgeUrl = this.config.edgeFunctionUrl?.trim();
    const mode: 'byok' | 'edge' | 'local' = hasKey
      ? 'byok'
      : edgeUrl && isSafeEdgeFunctionUrl(edgeUrl)
        ? 'edge'
        : 'local';

    if (mode === 'local') {
      return {
        ok: false,
        mode: 'local',
        message: 'Usando sintetizador local (nenhuma Edge Function ou API key configurada).',
      };
    }

    const model = this.config.fastModel;
    this.lastUsedModel = null;
    try {
      await this.chatJson<{ ok?: boolean }>(
        'fast',
        'Respond strictly with JSON: {"ok":true}',
        'ping',
        undefined,
        { bypassCache: true, maxTokens: 160, temperature: 0 },
      );
      const respondingModel = this.lastUsedModel ?? model;
      return {
        ok: true,
        mode,
        model: respondingModel,
        message: `IA na nuvem conectada e respondendo (${respondingModel}).`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('MISSING_SERVER_KEY') || msg.includes('HTTP 503')) {
        return {
          ok: false,
          mode,
          model,
          message: 'Servidor Supabase ativo, mas falta adicionar OPENROUTER_API_KEY em Supabase → Edge Function Secrets.',
        };
      }
      return {
        ok: false,
        mode,
        model,
        message: msg.slice(0, 180),
      };
    }
  }

  private resolveModel(role: OpenRouterRole): string {
    switch (role) {
      case 'orchestrator':
        return this.config.orchestratorModel;
      case 'vision':
        return this.config.visionModel;
      case 'validator':
        return this.config.validatorModel;
      case 'fast':
      default:
        return this.config.fastModel;
    }
  }

  private readCache(key: string): { hit: boolean; value: unknown } {
    const entry = this.cache.get(key);
    if (!entry) return { hit: false, value: undefined };
    if (Date.now() - entry.createdAt > CACHE_TTL_MS) {
      this.cache.delete(key);
      return { hit: false, value: undefined };
    }
    return { hit: true, value: entry.value };
  }

  private writeCache(key: string, value: unknown): void {
    if (this.cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, { value, createdAt: Date.now() });
  }

  async chatJson<T = Record<string, unknown>>(
    role: OpenRouterRole,
    system: string,
    user: string,
    imageDataUrl?: string,
    options?: ChatJsonOptions<T>,
  ): Promise<T> {
    if (!this.isConfigured()) {
      const edgeRaw = this.config.edgeFunctionUrl?.trim();
      const msg =
        edgeRaw && !isSafeEdgeFunctionUrl(edgeRaw)
          ? 'Edge Function URL insegura: use https:// (ou http://localhost / http://127.0.0.1 em dev).'
          : 'OpenRouter não configurado (defina API key BYOK ou Edge Function URL segura).';
      this.lastError = msg;
      throw new Error(msg);
    }

    const effectiveRole: OpenRouterRole = imageDataUrl ? 'vision' : role;
    const model = this.resolveModel(effectiveRole);
    const cacheKey = computeSemanticHash(
      `${effectiveRole}|${model}|${system.trim().toLowerCase()}|${user.trim().toLowerCase()}|${imageDataUrl ? computeSemanticHash(imageDataUrl) : 'no-img'}`,
    );

    if (!options?.bypassCache) {
      const cached = this.readCache(cacheKey);
      if (cached.hit) {
        return this.applySchema(cached.value, options?.schema);
      }
    }

    const useProxy = Boolean(this.config.edgeFunctionUrl && !this.config.apiKey);
    try {
      const rawText = useProxy
        ? await this.callEdgeFunction(effectiveRole, model, system, user, imageDataUrl, options)
        : await this.callOpenRouterDirect(model, system, user, imageDataUrl, options);

      const parsedJson = extractJsonFromText(rawText);
      const validated = this.applySchema(parsedJson, options?.schema);
      this.writeCache(cacheKey, parsedJson);
      this.lastError = null;
      return validated;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Erro desconhecido ao chamar OpenRouter.';
      throw err;
    }
  }

  private applySchema<T>(data: unknown, schema?: z.ZodType<T>): T {
    if (!schema) return data as T;
    const result = schema.safeParse(data);
    if (!result.success) {
      const details = result.error.issues
        .slice(0, 4)
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ');
      throw new Error(`Validação Zod falhou no retorno OpenRouter: ${details}`);
    }
    return result.data;
  }

  private async callEdgeFunction(
    role: OpenRouterRole,
    model: string,
    system: string,
    user: string,
    imageDataUrl?: string,
    options?: ChatJsonOptions<unknown>,
  ): Promise<string> {
    const endpoint = this.config.edgeFunctionUrl!;
    if (!isSafeEdgeFunctionUrl(endpoint)) {
      throw new Error('Edge Function URL inválida: apenas https:// ou http://localhost/127.0.0.1 são permitidos.');
    }

    const token = options?.authToken ?? (await this.config.getAuthToken?.());
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      } else {
        headers['x-fanya-guest'] = getOrCreateGuestSessionId();
      }
      if (this.config.supabasePublishableKey) {
        headers.apikey = this.config.supabasePublishableKey;
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          role,
          model,
          system,
          user,
          imageDataUrl,
          temperature: options?.temperature ?? 0.35,
          maxTokens: options?.maxTokens ?? 2400,
        }),
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new Error(`Edge Function OpenRouter HTTP ${response.status}: ${bodyText.slice(0, 220)}`);
      }

      const data = (await response.json()) as {
        model?: string;
        content?: string;
        choices?: Array<{ message?: { content?: string } }>;
      };
      this.lastUsedModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : model;
      const content = data.content ?? data.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        throw new Error('Resposta inesperada da Edge Function OpenRouter.');
      }
      return content;
    } finally {
      clearTimeout(timer);
    }
  }

  private async callOpenRouterDirect(
    model: string,
    system: string,
    user: string,
    imageDataUrl?: string,
    options?: ChatJsonOptions<unknown>,
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const userContent = imageDataUrl
        ? [
            { type: 'text', text: user },
            { type: 'image_url', image_url: { url: imageDataUrl } },
          ]
        : user;

      const bodyPayload: Record<string, unknown> = {
        model,
        temperature: options?.temperature ?? 0.35,
        max_tokens: options?.maxTokens ?? 2400,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: userContent },
        ],
      };

      if (!model.startsWith('anthropic/') && !model.endsWith(':free')) {
        bodyPayload.response_format = { type: 'json_object' };
      }

      const response = await fetch(OPENROUTER_API_URL, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
          'HTTP-Referer': typeof window !== 'undefined' ? window.location.origin : 'https://fanya.engine',
          'X-Title': 'Fanya Engine 3D',
        },
        body: JSON.stringify(bodyPayload),
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        throw new Error(`OpenRouter HTTP ${response.status}: ${bodyText.slice(0, 220)}`);
      }

      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      };
      const rawContent = data.choices?.[0]?.message?.content;
      if (typeof rawContent === 'string') return rawContent;
      if (Array.isArray(rawContent)) {
        return rawContent.map((part) => part.text ?? '').join('\n');
      }
      throw new Error('OpenRouter não retornou conteúdo de mensagem.');
    } finally {
      clearTimeout(timer);
    }
  }
}
