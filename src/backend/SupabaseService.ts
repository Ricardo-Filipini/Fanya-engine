import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { BlueprintRegistry } from '../core/BlueprintRegistry';
import {
  AnimationLibraryRecordSchema,
  BlueprintEnvelopeSchema,
  RigProfileRecordSchema,
  SkillRecordSchema,
  type AnimationLibraryRecord,
  type BlueprintEnvelope,
  type RigProfileRecord,
  type SkillRecord,
} from '../core/schemas';

export type SupabaseConnectionMode = 'env-shared' | 'custom' | 'offline';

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

export type TelemetryEventType =
  | 'glb_import_error'
  | 'glb_import_ok'
  | 'ai_job'
  | 'perf_sample'
  | 'combat_ability'
  | 'studio_action'
  | 'client_error'
  | 'session_export';

export interface TelemetryEventInput {
  sessionId: string;
  eventType: TelemetryEventType;
  severity?: 'info' | 'warn' | 'error';
  summary: string;
  payload?: Record<string, unknown>;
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

interface RigProfileRow {
  id: string;
  name: string;
  archetype_family: RigProfileRecord['archetypeFamily'];
  bone_aliases: Record<string, string[]> | null;
  default_sockets: string[] | null;
  description: string | null;
  license: RigProfileRecord['license'];
  created_at?: string;
}

interface AnimationLibraryRow {
  id: string;
  name: string;
  rig_id: string;
  glb_url: string;
  clips: string[] | null;
  state_mapping: Record<string, string> | null;
  root_motion_stripped: boolean | null;
  license: AnimationLibraryRecord['license'];
  created_at?: string;
}

const MAX_GLB_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB (matches V2 migration 0002)
const GLB_MAGIC_GLTF = 0x46546c67; // 'glTF' little-endian

function readEnvVar(name: string): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return typeof metaEnv?.[name] === 'string' ? metaEnv[name]!.trim() : '';
  } catch {
    return '';
  }
}

function hasValidGlbMagicHeader(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const view = new DataView(buffer);
  return view.getUint32(0, true) === GLB_MAGIC_GLTF;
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
  private readonly envUrl: string;
  private readonly envPublishableKey: string;
  private config: SupabaseConfig;
  private client: SupabaseClient | null = null;

  constructor(initial?: Partial<SupabaseConfig>) {
    this.envUrl = readEnvVar('VITE_SUPABASE_URL');
    this.envPublishableKey = readEnvVar('VITE_SUPABASE_PUBLISHABLE_KEY');
    this.config = {
      url: (initial?.url !== undefined ? initial.url : this.envUrl).trim(),
      publishableKey: (
        initial?.publishableKey !== undefined ? initial.publishableKey : this.envPublishableKey
      ).trim(),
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

  getConnectionMode(): SupabaseConnectionMode {
    if (!this.client) return 'offline';
    const isSharedEnv =
      Boolean(this.envUrl) &&
      Boolean(this.envPublishableKey) &&
      this.config.url === this.envUrl &&
      this.config.publishableKey === this.envPublishableKey;
    return isSharedEnv ? 'env-shared' : 'custom';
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

  /** Uploads a GLB buffer up to 25 MB after validating its 4-byte 'glTF' binary magic header. */
  async uploadGlb(
    assetId: string,
    buffer: ArrayBuffer,
  ): Promise<{ ok: boolean; storagePath?: string; publicUrl?: string; error?: string }> {
    if (!this.client) {
      return { ok: false, error: 'Supabase não configurado (GLB mantido apenas localmente).' };
    }
    if (!buffer || buffer.byteLength === 0) {
      return { ok: false, error: 'Buffer GLB vazio.' };
    }
    if (buffer.byteLength > MAX_GLB_UPLOAD_BYTES) {
      return {
        ok: false,
        error: `GLB excede o limite de 25 MB (${(buffer.byteLength / (1024 * 1024)).toFixed(1)} MB).`,
      };
    }
    if (!hasValidGlbMagicHeader(buffer)) {
      return {
        ok: false,
        error: 'Cabeçalho binário inválido: o arquivo não possui assinatura mágica "glTF".',
      };
    }

    const user = await this.getCurrentUser();
    if (!user) {
      return { ok: false, error: 'Faça login com Google para enviar arquivos GLB.' };
    }

    const safeId = slugify(assetId);
    const path = `${user.id}/${safeId}.glb`;

    try {
      const { error: uploadError } = await this.client.storage
        .from('glb-models')
        .upload(path, buffer, {
          contentType: 'model/gltf-binary',
          upsert: true,
        });
      if (uploadError) {
        return { ok: false, error: uploadError.message };
      }

      const { data: pubData } = this.client.storage.from('glb-models').getPublicUrl(path);
      return {
        ok: true,
        storagePath: path,
        publicUrl: pubData?.publicUrl,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao enviar GLB.' };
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
        const up = await this.uploadGlb(bp.id, glbBuffer);
        if (!up.ok) {
          return { ok: false, error: up.error };
        }
        storagePath = up.storagePath;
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

  async loadRigProfiles(): Promise<RigProfileRecord[]> {
    if (!this.client) return [];
    try {
      const { data, error } = await this.client
        .from('rig_profiles')
        .select('id, name, archetype_family, bone_aliases, default_sockets, description, license, created_at')
        .limit(60);
      if (error || !Array.isArray(data)) return [];

      const out: RigProfileRecord[] = [];
      for (const row of data as RigProfileRow[]) {
        const parsed = RigProfileRecordSchema.safeParse({
          id: row.id,
          name: row.name,
          archetypeFamily: row.archetype_family,
          boneAliases: row.bone_aliases ?? {},
          defaultSockets: Array.isArray(row.default_sockets) ? row.default_sockets : [],
          description: row.description ?? '',
          license: row.license,
          createdAt: row.created_at,
        });
        if (parsed.success) out.push(parsed.data);
      }
      return out;
    } catch {
      return [];
    }
  }

  async loadAnimationLibraries(): Promise<AnimationLibraryRecord[]> {
    if (!this.client) return [];
    try {
      const { data, error } = await this.client
        .from('animation_libraries')
        .select('id, name, rig_id, glb_url, clips, state_mapping, root_motion_stripped, license, created_at')
        .limit(80);
      if (error || !Array.isArray(data)) return [];

      const out: AnimationLibraryRecord[] = [];
      for (const row of data as AnimationLibraryRow[]) {
        const parsed = AnimationLibraryRecordSchema.safeParse({
          id: row.id,
          name: row.name,
          rigId: row.rig_id,
          glbUrl: row.glb_url,
          clips: Array.isArray(row.clips) ? row.clips : [],
          stateMapping: row.state_mapping ?? {},
          rootMotionStripped: row.root_motion_stripped ?? true,
          license: row.license,
          createdAt: row.created_at,
        });
        if (parsed.success) out.push(parsed.data);
      }
      return out;
    } catch {
      return [];
    }
  }

  /** Fire-and-forget safe telemetry logger respecting RLS (owner_id nullable for guest playtests). */
  async logTelemetryEvent(ev: TelemetryEventInput): Promise<void> {
    if (!this.client) return;
    try {
      const user = await this.getCurrentUser();
      await this.client.from('telemetry_events').insert({
        session_id: ev.sessionId.slice(0, 80) || 'anonymous',
        owner_id: user?.id ?? null,
        event_type: ev.eventType,
        severity: ev.severity ?? 'info',
        summary: ev.summary.slice(0, 400),
        payload_json: ev.payload ?? {},
        app_version: '2.0.0',
      });
    } catch {
      // Never throw from telemetry logging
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
