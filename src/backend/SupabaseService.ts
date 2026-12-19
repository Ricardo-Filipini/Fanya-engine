import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { BlueprintRegistry } from '../core/BlueprintRegistry';
import {
  BlueprintEnvelopeSchema,
  SkillRecordSchema,
  type BlueprintEnvelope,
  type SkillRecord,
} from '../core/schemas';

export interface SupabaseConfig {
  url: string;
  publishableKey: string;
}

export interface AuthUserSummary {
  id: string;
  email?: string;
  displayName: string;
  avatarUrl?: string;
}

interface BlueprintRow {
  id: string;
  kind: BlueprintEnvelope['kind'];
  name: string;
  description: string | null;
  tags: string[] | null;
  world_id: string | null;
  parent_id: string | null;
  owner_id: string | null;
  visibility: 'public' | 'private';
  license: BlueprintEnvelope['license'];
  thumbnail_url: string | null;
  glb_storage_path: string | null;
  payload_json: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

interface SkillRow {
  id: string;
  name: string;
  version: string;
  category: SkillRecord['category'];
  triggers: string[] | null;
  content_md: string;
  parent_id: string | null;
  quality_score: number | null;
  source: SkillRecord['source'];
  updated_at: string;
}

function readEnvVar(name: string): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return typeof metaEnv?.[name] === 'string' ? metaEnv[name]!.trim() : '';
  } catch {
    return '';
  }
}

function mapUser(user: User | null): AuthUserSummary | null {
  if (!user) return null;
  const meta = user.user_metadata as Record<string, unknown> | undefined;
  const displayName =
    (typeof meta?.full_name === 'string' && meta.full_name) ||
    (typeof meta?.name === 'string' && meta.name) ||
    user.email?.split('@')[0] ||
    'Criador Fanya';
  const avatarUrl =
    (typeof meta?.avatar_url === 'string' && meta.avatar_url) ||
    (typeof meta?.picture === 'string' && meta.picture) ||
    undefined;

  return {
    id: user.id,
    email: user.email,
    displayName,
    avatarUrl,
  };
}

function toEnvelope(row: BlueprintRow): BlueprintEnvelope | null {
  const parsed = BlueprintEnvelopeSchema.safeParse({
    id: row.id,
    kind: row.kind,
    name: row.name,
    description: row.description ?? '',
    tags: Array.isArray(row.tags) ? row.tags : [],
    worldId: row.world_id ?? undefined,
    parentId: row.parent_id ?? null,
    ownerId: row.owner_id ?? 'fanya-system',
    visibility: row.visibility,
    license: row.license,
    thumbnailUrl: row.thumbnail_url ?? undefined,
    glbStoragePath: row.glb_storage_path ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    payload: row.payload_json ?? {},
  });
  return parsed.success ? parsed.data : null;
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64) || 'fanya-skill';
}

export class SupabaseService {
  private config: SupabaseConfig;
  private client: SupabaseClient | null = null;

  constructor(initial?: Partial<SupabaseConfig>) {
    this.config = {
      url: (initial?.url ?? readEnvVar('VITE_SUPABASE_URL')).trim(),
      publishableKey: (initial?.publishableKey ?? readEnvVar('VITE_SUPABASE_PUBLISHABLE_KEY')).trim(),
    };
    this.initClient();
  }

  private initClient(): void {
    if (!this.config.url || !this.config.publishableKey) {
      this.client = null;
      return;
    }

    try {
      this.client = createClient(this.config.url, this.config.publishableKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
        realtime: {
          params: {
            eventsPerSecond: 20,
          },
        },
      });
    } catch {
      this.client = null;
    }
  }

  configure(patch: Partial<SupabaseConfig>): boolean {
    if (patch.url !== undefined) this.config.url = patch.url.trim();
    if (patch.publishableKey !== undefined) this.config.publishableKey = patch.publishableKey.trim();
    this.initClient();
    return this.isConfigured();
  }

  getConfig(): SupabaseConfig {
    return { ...this.config };
  }

  getClient(): SupabaseClient | null {
    return this.client;
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  getEdgeFunctionUrl(functionName = 'openrouter-orchestrator'): string | undefined {
    if (!this.config.url) return undefined;
    const base = this.config.url.replace(/\/+$/, '');
    return `${base}/functions/v1/${functionName}`;
  }

  async signInWithGoogle(redirectTo?: string): Promise<{ ok: boolean; error?: string }> {
    if (!this.client) {
      return { ok: false, error: 'Supabase não configurado (modo local-first ativo).' };
    }

    try {
      const target =
        redirectTo ?? (typeof window !== 'undefined' ? window.location.origin : undefined);
      const { error } = await this.client.auth.signInWithOAuth({
        provider: 'google',
        options: target ? { redirectTo: target } : undefined,
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro no login Google.' };
    }
  }

  async signOut(): Promise<void> {
    if (!this.client) return;
    try {
      await this.client.auth.signOut();
    } catch {
      // Offline / local fallback
    }
  }

  async getAccessToken(): Promise<string | undefined> {
    if (!this.client) return undefined;
    try {
      const { data, error } = await this.client.auth.getSession();
      if (error) return undefined;
      const token = data.session?.access_token;
      return typeof token === 'string' && token.length > 0 ? token : undefined;
    } catch {
      return undefined;
    }
  }

  async getCurrentUser(): Promise<AuthUserSummary | null> {
    if (!this.client) return null;
    try {
      const { data, error } = await this.client.auth.getUser();
      if (error) return null;
      return mapUser(data.user);
    } catch {
      return null;
    }
  }

  onAuthStateChange(callback: (user: AuthUserSummary | null) => void): () => void {
    if (!this.client) {
      return () => undefined;
    }

    const { data } = this.client.auth.onAuthStateChange((_event, session) => {
      callback(mapUser(session?.user ?? null));
    });

    return () => {
      data.subscription.unsubscribe();
    };
  }

  async syncBlueprints(
    registry: BlueprintRegistry,
    options?: { validateRemote?: (bp: BlueprintEnvelope) => Promise<boolean> },
  ): Promise<{ pulled: number; pushed: number; error?: string }> {
    if (!this.client) {
      return { pulled: 0, pushed: 0 };
    }

    let pulled = 0;
    let pushed = 0;

    try {
      const { data, error } = await this.client
        .from('blueprints')
        .select(
          'id, kind, name, description, tags, world_id, parent_id, owner_id, visibility, license, thumbnail_url, glb_storage_path, payload_json, created_at, updated_at',
        )
        .order('updated_at', { ascending: false })
        .limit(200);

      if (error) {
        return { pulled: 0, pushed: 0, error: error.message };
      }

      if (Array.isArray(data)) {
        for (const row of data as BlueprintRow[]) {
          if (registry.isSeedId(row.id)) continue;
          const env = toEnvelope(row);
          if (!env) continue;
          const existing = registry.get(env.id);
          if (existing && Date.parse(env.updatedAt) <= Date.parse(existing.updatedAt)) {
            continue;
          }
          if (options?.validateRemote) {
            const approved = await options.validateRemote(env);
            if (!approved) continue;
          }
          try {
            registry.register(env, { fromRemote: true });
            pulled++;
          } catch {
            // Skip protected or invalid remote entry
          }
        }
      }

      const user = await this.getCurrentUser();
      if (user) {
        const localForks = registry
          .getAll()
          .filter((bp) => bp.ownerId === user.id || bp.ownerId === 'local-creator');

        for (const bp of localForks.slice(0, 40)) {
          const res = await this.publishBlueprint({ ...bp, ownerId: user.id });
          if (res.ok) pushed++;
        }
      }

      return { pulled, pushed };
    } catch (err) {
      return {
        pulled,
        pushed,
        error: err instanceof Error ? err.message : 'Falha na sincronização de blueprints.',
      };
    }
  }

  async publishBlueprint(
    bp: BlueprintEnvelope,
    glbBuffer?: ArrayBuffer,
  ): Promise<{ ok: boolean; storagePath?: string; error?: string }> {
    if (!this.client) {
      return { ok: false, error: 'Supabase não configurado (salvo apenas localmente).' };
    }

    const user = await this.getCurrentUser();
    if (!user) {
      return { ok: false, error: 'Faça login com Google para publicar no catálogo.' };
    }

    try {
      let storagePath = bp.glbStoragePath;

      if (glbBuffer && glbBuffer.byteLength > 0) {
        const path = `${user.id}/${bp.id}.glb`;
        const { error: uploadError } = await this.client.storage
          .from('glb-models')
          .upload(path, glbBuffer, {
            contentType: 'model/gltf-binary',
            upsert: true,
          });
        if (uploadError) {
          return { ok: false, error: uploadError.message };
        }
        storagePath = path;
      }

      const { error } = await this.client.from('blueprints').upsert(
        {
          id: bp.id,
          kind: bp.kind,
          name: bp.name,
          description: bp.description,
          tags: bp.tags,
          world_id: bp.worldId ?? null,
          parent_id: bp.parentId,
          owner_id: user.id,
          visibility: bp.visibility,
          license: bp.license,
          thumbnail_url: bp.thumbnailUrl ?? null,
          glb_storage_path: storagePath ?? null,
          payload_json: bp.payload,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' },
      );

      if (error) return { ok: false, error: error.message };
      return { ok: true, storagePath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao publicar blueprint.' };
    }
  }

  async downloadGlbBuffer(storagePath: string): Promise<ArrayBuffer | null> {
    if (!this.client || !storagePath) return null;
    try {
      const { data, error } = await this.client.storage.from('glb-models').download(storagePath);
      if (error || !data) return null;
      return await data.arrayBuffer();
    } catch {
      return null;
    }
  }

  async saveSkill(skill: SkillRecord): Promise<{ ok: boolean; error?: string }> {
    if (!this.client) {
      return { ok: false, error: 'Supabase não configurado (skill salva localmente).' };
    }

    const user = await this.getCurrentUser();
    if (!user) {
      return { ok: false, error: 'Faça login para sincronizar skills RSI na nuvem.' };
    }

    try {
      const { error } = await this.client.from('skills').upsert(
        {
          id: skill.id,
          slug: slugify(skill.name),
          name: skill.name,
          version: skill.version,
          category: skill.category,
          triggers: skill.triggers,
          content_md: skill.contentMd,
          parent_id: skill.parentId,
          owner_id: user.id,
          visibility: 'public',
          quality_score: skill.qualityScore,
          source: skill.source,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' },
      );
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao salvar skill.' };
    }
  }

  async loadSkills(): Promise<SkillRecord[]> {
    if (!this.client) return [];
    try {
      const { data, error } = await this.client
        .from('skills')
        .select('id, name, version, category, triggers, content_md, parent_id, quality_score, source, updated_at')
        .order('updated_at', { ascending: false })
        .limit(80);
      if (error || !Array.isArray(data)) return [];

      const out: SkillRecord[] = [];
      for (const row of data as SkillRow[]) {
        const parsed = SkillRecordSchema.safeParse({
          id: row.id,
          name: row.name,
          version: row.version,
          category: row.category,
          triggers: Array.isArray(row.triggers) ? row.triggers : [],
          contentMd: row.content_md,
          parentId: row.parent_id ?? null,
          qualityScore: typeof row.quality_score === 'number' ? row.quality_score : 4.5,
          updatedAt: row.updated_at,
          source: row.source === 'builtin' ? 'supabase' : row.source,
        });
        if (parsed.success) out.push(parsed.data);
      }
      return out;
    } catch {
      return [];
    }
  }

  async recordAttachment(meta: {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    kind: 'image' | 'glb' | 'text' | 'json' | 'markdown' | 'url';
    storagePath?: string;
    sourceUrl?: string;
    blueprintId?: string;
    extractedSummary?: string;
  }): Promise<{ ok: boolean; error?: string }> {
    if (!this.client) return { ok: false, error: 'Supabase não configurado.' };
    const user = await this.getCurrentUser();
    if (!user) return { ok: false, error: 'Usuário não autenticado.' };

    try {
      const { error } = await this.client.from('attachments').insert({
        owner_id: user.id,
        blueprint_id: meta.blueprintId ?? null,
        kind: meta.kind,
        file_name: meta.fileName,
        mime_type: meta.mimeType,
        size_bytes: meta.sizeBytes,
        storage_path: meta.storagePath ?? null,
        source_url: meta.sourceUrl ?? null,
        extracted_summary: meta.extractedSummary ?? null,
      });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao registrar anexo.' };
    }
  }
}
