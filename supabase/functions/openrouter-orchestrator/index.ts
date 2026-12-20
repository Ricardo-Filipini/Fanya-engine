// Fanya Engine 3D — Secure OpenRouter Orchestrator Edge Function (Deno)
// Deploy with verify_jwt: false to allow zero-key guest rate-limited usage
// and higher limits for signed-in Supabase users.
// Secrets required: OPENROUTER_API_KEY (set in Supabase Edge Function secrets).

import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

type OpenRouterRole = 'orchestrator' | 'fast' | 'vision' | 'validator';

interface RequestPayload {
  role?: OpenRouterRole;
  model?: string;
  system?: string;
  user?: string;
  imageDataUrl?: string;
  temperature?: number;
  maxTokens?: number;
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const RATE_LIMIT_WINDOW_MS = 60_000;
const AUTH_RATE_LIMIT_MAX_REQUESTS = 30;
const GUEST_RATE_LIMIT_MAX_REQUESTS = 10;

const requestLog = new Map<string, number[]>();

const DEFAULT_MODELS: Record<OpenRouterRole, string> = {
  orchestrator: Deno.env.get('OPENROUTER_ORCHESTRATOR_MODEL') ?? 'z-ai/glm-5.3:free',
  fast: Deno.env.get('OPENROUTER_FAST_MODEL') ?? 'nvidia/nemotron-3.5-lightning:free',
  vision: Deno.env.get('OPENROUTER_VISION_MODEL') ?? 'nvidia/nemotron-3.5-super-vl:free',
  validator: Deno.env.get('OPENROUTER_VALIDATOR_MODEL') ?? 'recursive/flint-v1.1:free',
};

const FALLBACK_MODELS: Record<OpenRouterRole, string[]> = {
  orchestrator: ['nvidia/nemotron-3-ultra-550b-a55b:free', 'recursive/flint-v1.1:free', 'google/gemma-4-31b-it:free'],
  fast: ['recursive/flint-v1.1:free', 'z-ai/glm-5.3:free', 'google/gemma-4-26b-a4b-it:free', 'liquid/lfm-3-1.7b:free'],
  vision: ['google/gemma-4-31b-it:free', 'z-ai/glm-5.3:free'],
  validator: ['z-ai/glm-5.3:free', 'google/gemma-4-31b-it:free', 'liquid/lfm-3-1.7b:free'],
};

const ALLOWED_MODELS = new Set<string>([
  ...Object.values(DEFAULT_MODELS),
  ...Object.values(FALLBACK_MODELS).flat(),
]);
const ALLOWED_PAID_MODELS = new Set<string>(
  (Deno.env.get('ALLOWED_PAID_MODELS') ?? 'google/gemini-2.5-flash,openai/gpt-4o-mini')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean),
);
const MAX_REQUEST_BODY_BYTES = 6_200_000;
const MAX_RATE_BUCKETS = 1500;

const SAFE_MODEL_SLUG_RE = /^[a-z0-9_.-]+\/[a-z0-9_.:-]+$/i;

function isAllowedModel(slug: string, authMode: 'authenticated' | 'guest'): boolean {
  if (!slug || slug.length > 120 || !SAFE_MODEL_SLUG_RE.test(slug)) return false;
  if (ALLOWED_MODELS.has(slug) || slug.endsWith(':free')) return true;
  if (authMode === 'authenticated' && ALLOWED_PAID_MODELS.has(slug)) return true;
  return false;
}

function checkRateLimit(bucketKey: string, limit: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (requestLog.get(bucketKey) ?? []).filter((ts) => ts >= cutoff);

  if (recent.length >= limit) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    requestLog.set(bucketKey, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  requestLog.set(bucketKey, recent);

  if (requestLog.size > MAX_RATE_BUCKETS) {
    for (const [key, timestamps] of requestLog.entries()) {
      const kept = timestamps.filter((ts) => ts >= cutoff);
      if (kept.length === 0) {
        requestLog.delete(key);
      } else {
        requestLog.set(key, kept);
      }
    }
    // Hard eviction cap if still over limit under flood
    if (requestLog.size > MAX_RATE_BUCKETS) {
      const excess = requestLog.size - MAX_RATE_BUCKETS;
      let removed = 0;
      for (const key of requestLog.keys()) {
        requestLog.delete(key);
        if (++removed >= excess) break;
      }
    }
  }

  return { allowed: true, retryAfterSec: 0 };
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const configuredOrigin = Deno.env.get('ALLOWED_ORIGIN') ?? '*';
  const requestOrigin = req.headers.get('Origin') ?? '';
  const isWildcard = configuredOrigin.trim() === '*';
  const allowedList = configuredOrigin
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-fanya-guest',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };

  if (isWildcard) {
    headers['Access-Control-Allow-Origin'] = '*';
  } else if (requestOrigin && allowedList.includes(requestOrigin)) {
    headers['Access-Control-Allow-Origin'] = requestOrigin;
    headers['Vary'] = 'Origin';
  } else {
    headers['Vary'] = 'Origin';
  }

  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });
}

function isValidRole(value: unknown): value is OpenRouterRole {
  return value === 'orchestrator' || value === 'fast' || value === 'vision' || value === 'validator';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function supportsJsonResponseFormat(model: string): boolean {
  return !model.startsWith('anthropic/') && !model.includes(':free');
}

function getGuestClientKey(req: Request): string {
  // Ignore client-controlled x-fanya-guest for rate limiting; rely strictly on proxy IP headers.
  const cfIp = req.headers.get('cf-connecting-ip')?.trim();
  const realIp = req.headers.get('x-real-ip')?.trim();
  const xff = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return `guest:${(cfIp || realIp || xff || 'unknown').slice(0, 64)}`;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  const contentLengthHeader = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLengthHeader) && contentLengthHeader > MAX_REQUEST_BODY_BYTES) {
    return jsonResponse({ error: 'Payload excede o limite máximo permitido (6.2MB).' }, 413, corsHeaders);
  }

  const openRouterKey = Deno.env.get('OPENROUTER_API_KEY')?.trim();
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim();
  const supabaseAnonKey =
    Deno.env.get('SUPABASE_ANON_KEY')?.trim() ??
    Deno.env.get('SUPABASE_PUBLISHABLE_KEY')?.trim();

  if (!openRouterKey) {
    return jsonResponse(
      {
        error: 'OPENROUTER_API_KEY não configurada no servidor. Use o sintetizador local ou configure a chave no Supabase Secrets.',
        code: 'MISSING_SERVER_KEY',
      },
      503,
      corsHeaders,
    );
  }

  // Optional JWT verification: signed-in users get higher quota, guests get strict per-IP quota.
  let rateKey = getGuestClientKey(req);
  let rateLimit = GUEST_RATE_LIMIT_MAX_REQUESTS;
  let authMode: 'authenticated' | 'guest' = 'guest';

  const authHeader = req.headers.get('Authorization') ?? '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const candidateToken = bearerMatch?.[1]?.trim() ?? '';

  if (candidateToken && supabaseUrl && supabaseAnonKey && candidateToken !== supabaseAnonKey) {
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: authError } = await supabase.auth.getUser(candidateToken);
    if (!authError && userData?.user) {
      rateKey = `user:${userData.user.id}`;
      rateLimit = AUTH_RATE_LIMIT_MAX_REQUESTS;
      authMode = 'authenticated';
    }
  }

  const rate = checkRateLimit(rateKey, rateLimit);
  if (!rate.allowed) {
    return jsonResponse(
      { error: 'Limite de requisições excedido. Tente novamente em instantes.' },
      429,
      corsHeaders,
      { 'Retry-After': String(rate.retryAfterSec) },
    );
  }

  let payload: RequestPayload;
  try {
    const rawBody = await req.text();
    if (rawBody.length > MAX_REQUEST_BODY_BYTES) {
      return jsonResponse({ error: 'Payload excede o limite máximo permitido (6.2MB).' }, 413, corsHeaders);
    }
    payload = JSON.parse(rawBody) as RequestPayload;
  } catch {
    return jsonResponse({ error: 'Body JSON inválido.' }, 400, corsHeaders);
  }

  if (!payload || typeof payload !== 'object') {
    return jsonResponse({ error: 'Payload inválido.' }, 400, corsHeaders);
  }

  const role: OpenRouterRole = payload.imageDataUrl
    ? 'vision'
    : isValidRole(payload.role)
      ? payload.role
      : 'fast';

  const system = typeof payload.system === 'string' ? payload.system.trim() : '';
  const user = typeof payload.user === 'string' ? payload.user.trim() : '';

  if (!system || !user) {
    return jsonResponse({ error: 'Campos "system" e "user" são obrigatórios.' }, 400, corsHeaders);
  }
  if (system.length > 24_000 || user.length > 16_000) {
    return jsonResponse({ error: 'Prompt excede o limite de tamanho permitido.' }, 413, corsHeaders);
  }

  const requestedModel = typeof payload.model === 'string' ? payload.model.trim() : '';
  if (requestedModel && !isAllowedModel(requestedModel, authMode)) {
    return jsonResponse(
      { error: 'Modelo não permitido neste modo. Use os modelos gratuitos (:free) ou faça login para modelos pagos permitidos.' },
      400,
      corsHeaders,
    );
  }
  const model = requestedModel || DEFAULT_MODELS[role];

  const temperature =
    typeof payload.temperature === 'number' && Number.isFinite(payload.temperature)
      ? clamp(payload.temperature, 0, 1.2)
      : 0.35;

  const maxTokens =
    typeof payload.maxTokens === 'number' && Number.isFinite(payload.maxTokens)
      ? Math.round(clamp(payload.maxTokens, 128, 4096))
      : 2200;

  let imageDataUrl: string | undefined;
  if (typeof payload.imageDataUrl === 'string' && payload.imageDataUrl.trim()) {
    const trimmedUrl = payload.imageDataUrl.trim();
    if (!/^data:image\/(png|jpeg|webp);base64,/i.test(trimmedUrl)) {
      return jsonResponse({ error: 'imageDataUrl deve ser data URL base64 PNG/JPEG/WEBP.' }, 400, corsHeaders);
    }
    if (trimmedUrl.length > 6_000_000) {
      return jsonResponse({ error: 'Imagem excede o tamanho máximo permitido (~4MB).' }, 413, corsHeaders);
    }
    imageDataUrl = trimmedUrl;
  }

  const userContent = imageDataUrl
    ? [
        { type: 'text', text: user },
        { type: 'image_url', image_url: { url: imageDataUrl } },
      ]
    : user;

  const candidateModels = [model, ...FALLBACK_MODELS[role].filter((m) => m !== model)].slice(0, 4);
  const deadline = Date.now() + 30_000;
  let lastStatus = 502;
  let lastMessage =
    'Falha ao processar solicitação nos modelos de IA. Se usar modelos :free, verifique limite diário ou opt-in de privacidade no painel do OpenRouter.';
  let lastUpstreamCode: number | string | undefined;

  for (let attempt = 0; attempt < candidateModels.length; attempt++) {
    const remainingMs = deadline - Date.now();
    if (attempt > 0 && remainingMs < 3_000) {
      break;
    }
    const usedModel = candidateModels[attempt];
    const upstreamBody: Record<string, unknown> = {
      model: usedModel,
      temperature,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: userContent },
      ],
    };

    if (supportsJsonResponseFormat(usedModel)) {
      upstreamBody.response_format = { type: 'json_object' };
    }

    const attemptTimeoutMs = Math.min(14_000, Math.max(4_000, remainingMs));
    const upstreamController = new AbortController();
    const timeout = setTimeout(() => upstreamController.abort(), attemptTimeoutMs);

    try {
      const upstream = await fetch(OPENROUTER_URL, {
        method: 'POST',
        signal: upstreamController.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openRouterKey}`,
          'HTTP-Referer': Deno.env.get('PUBLIC_SITE_URL') ?? 'https://fanya-engine-3d-719395546298.us-east1.run.app',
          'X-Title': 'Fanya Engine 3D',
        },
        body: JSON.stringify(upstreamBody),
      });

      if (!upstream.ok) {
        console.error('OpenRouter upstream failure', { status: upstream.status, usedModel, role, authMode, attempt });
        lastUpstreamCode = upstream.status;
        lastStatus = upstream.status === 429 ? 429 : 502;
        lastMessage =
          upstream.status === 429
            ? 'Limite temporário atingido nos modelos gratuitos OpenRouter. Aguarde ou verifique sua cota diária.'
            : 'Provedor OpenRouter indisponível para o modelo solicitado. Em modelos :free, confira o opt-in de privacidade no painel OpenRouter.';

        const retryable =
          upstream.status === 404 ||
          upstream.status === 429 ||
          upstream.status === 502 ||
          upstream.status === 503;
        if (retryable && attempt + 1 < candidateModels.length) {
          continue;
        }
        return jsonResponse({ error: lastMessage, code: upstream.status }, lastStatus, corsHeaders);
      }

      const upstreamJson = (await upstream.json()) as {
        choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
        usage?: Record<string, unknown>;
      };

      const rawContent = upstreamJson.choices?.[0]?.message?.content;
      const content =
        typeof rawContent === 'string'
          ? rawContent
          : Array.isArray(rawContent)
            ? rawContent.map((part) => part.text ?? '').join('\n')
            : '';

      if (!content) {
        console.error('OpenRouter empty content', { usedModel, role, authMode, attempt });
        lastStatus = 502;
        lastMessage = 'Provedor de IA retornou resposta vazia. Verifique o opt-in de privacidade de modelos :free no OpenRouter.';
        if (attempt + 1 < candidateModels.length) {
          continue;
        }
        return jsonResponse({ error: lastMessage }, 502, corsHeaders);
      }

      return jsonResponse(
        {
          role,
          model: usedModel,
          fallbackUsed: attempt > 0,
          authMode,
          content,
          usage: upstreamJson.usage ?? null,
        },
        200,
        corsHeaders,
        {
          'X-Fanya-Role': role,
          'X-Fanya-Model': usedModel,
          'X-Fanya-Auth': authMode,
        },
      );
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      console.error('OpenRouter request exception', { isAbort, usedModel, role, authMode, attempt });
      lastStatus = isAbort ? 504 : 502;
      lastMessage = isAbort
        ? 'Timeout ao chamar provedor de IA (limite de 14s por tentativa / 30s total).'
        : 'Falha de conexão com o provedor OpenRouter. Em modelos :free, confira o opt-in de privacidade e limite diário.';
      if (!isAbort && attempt + 1 < candidateModels.length) {
        continue;
      }
      return jsonResponse({ error: lastMessage, code: lastUpstreamCode }, lastStatus, corsHeaders);
    } finally {
      clearTimeout(timeout);
    }
  }

  return jsonResponse({ error: lastMessage, code: lastUpstreamCode }, lastStatus, corsHeaders);
});
