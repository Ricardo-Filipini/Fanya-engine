-- ============================================================================
-- Fanya Engine 3D — Initial Schema Migration (PostgreSQL 17 + pgvector)
-- CRITICAL: Apply ONLY to a DEDICATED Fanya Engine Supabase project.
-- Do NOT apply to fanya-mvp or any unrelated live project.
-- ============================================================================

create extension if not exists vector;

-- Reusable updated_at trigger helper (security invoker, locked search_path)
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke execute on function public.set_updated_at() from public, anon, authenticated;

-- ============================================================================
-- 1. public.worlds (Layer 1 — Root ontological container, forkable)
-- Created before profiles FK binding so preferred_world_id is strictly enforced.
-- ============================================================================
create table if not exists public.worlds (
  id text primary key check (char_length(id) between 1 and 160),
  name text not null check (char_length(name) between 1 and 100),
  subtitle text not null default '' check (char_length(subtitle) <= 160),
  lore text not null default '' check (char_length(lore) <= 2000),
  tags text[] not null default '{}'::text[] check (cardinality(tags) <= 16),
  parent_id text references public.worlds(id) on delete set null,
  owner_id uuid references auth.users(id) on delete set null,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  payload_json jsonb not null default '{}'::jsonb check (pg_column_size(payload_json) <= 262144),
  thumbnail_url text check (
    thumbnail_url is null
    or (
      char_length(thumbnail_url) <= 500000
      and thumbnail_url ~ '^(https://|data:image/(png|jpeg|webp);base64,)'
    )
  ),
  embedding public.vector(1536),
  fork_count integer not null default 0 check (fork_count >= 0),
  play_count integer not null default 0 check (play_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists worlds_owner_id_idx on public.worlds (owner_id);
create index if not exists worlds_parent_id_idx on public.worlds (parent_id);
create index if not exists worlds_visibility_idx on public.worlds (visibility);
create index if not exists worlds_tags_gin_idx on public.worlds using gin (tags);
create index if not exists worlds_payload_gin_idx on public.worlds using gin (payload_json jsonb_path_ops);
create index if not exists worlds_embedding_hnsw_idx on public.worlds using hnsw (embedding public.vector_cosine_ops);

drop trigger if exists worlds_set_updated_at on public.worlds;
create trigger worlds_set_updated_at
  before update on public.worlds
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 2. public.profiles (Basic creator/player profile linked to auth.users)
-- ============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Criador Fanya' check (char_length(display_name) between 1 and 80),
  avatar_url text check (
    avatar_url is null
    or (char_length(avatar_url) <= 2048 and avatar_url ~ '^https://')
  ),
  preferred_world_id text references public.worlds(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists profiles_preferred_world_id_idx on public.profiles (preferred_world_id);

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 3. public.blueprints (Unified forkable catalog for all 6 ontology layers)
-- ============================================================================
create table if not exists public.blueprints (
  id text primary key check (char_length(id) between 1 and 160),
  kind text not null check (
    kind in (
      'world',
      'scenario',
      'player',
      'item',
      'ability',
      'event',
      'rig',
      'animation',
      'decision_model',
      'visual_theme'
    )
  ),
  name text not null check (char_length(name) between 1 and 100),
  description text not null default '' check (char_length(description) <= 600),
  tags text[] not null default '{}'::text[] check (cardinality(tags) <= 16),
  world_id text references public.worlds(id) on delete set null,
  parent_id text references public.blueprints(id) on delete set null,
  owner_id uuid references auth.users(id) on delete set null,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  license text not null default 'GENERATED' check (license in ('CC0', 'CC-BY', 'PROPRIETARY', 'GENERATED')),
  payload_json jsonb not null default '{}'::jsonb check (pg_column_size(payload_json) <= 262144),
  glb_storage_path text check (glb_storage_path is null or char_length(glb_storage_path) <= 400),
  thumbnail_url text check (
    thumbnail_url is null
    or (
      char_length(thumbnail_url) <= 500000
      and thumbnail_url ~ '^(https://|data:image/(png|jpeg|webp);base64,)'
    )
  ),
  embedding public.vector(1536),
  stats jsonb not null default '{}'::jsonb check (pg_column_size(stats) <= 16384),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists blueprints_owner_id_idx on public.blueprints (owner_id);
create index if not exists blueprints_parent_id_idx on public.blueprints (parent_id);
create index if not exists blueprints_world_id_idx on public.blueprints (world_id);
create index if not exists blueprints_kind_visibility_idx on public.blueprints (kind, visibility);
create index if not exists blueprints_updated_at_idx on public.blueprints (updated_at desc);
create index if not exists blueprints_tags_gin_idx on public.blueprints using gin (tags);
create index if not exists blueprints_payload_gin_idx on public.blueprints using gin (payload_json jsonb_path_ops);
create index if not exists blueprints_embedding_hnsw_idx on public.blueprints using hnsw (embedding public.vector_cosine_ops);

drop trigger if exists blueprints_set_updated_at on public.blueprints;
create trigger blueprints_set_updated_at
  before update on public.blueprints
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 4. public.skills (Harness + RSI versioned procedural SKILL.md records)
-- ============================================================================
create table if not exists public.skills (
  id text primary key check (char_length(id) between 1 and 120),
  slug text not null check (char_length(slug) between 1 and 80),
  name text not null check (char_length(name) between 1 and 80),
  version text not null default '1.0.0' check (char_length(version) between 1 and 24),
  category text not null default 'general' check (
    category in ('asset', 'world', 'rules', 'lighting', 'decision-model', 'general')
  ),
  triggers text[] not null default '{}'::text[] check (cardinality(triggers) <= 24),
  content_md text not null check (char_length(content_md) between 10 and 16000),
  parent_id text references public.skills(id) on delete set null,
  owner_id uuid references auth.users(id) on delete set null,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  quality_score numeric(3, 2) not null default 4.50 check (quality_score between 0 and 5),
  embedding public.vector(1536),
  source text not null default 'rsi' check (source in ('builtin', 'rsi', 'supabase')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists skills_owner_id_idx on public.skills (owner_id);
create index if not exists skills_parent_id_idx on public.skills (parent_id);
create index if not exists skills_slug_idx on public.skills (slug);
create index if not exists skills_category_visibility_idx on public.skills (category, visibility);
create index if not exists skills_triggers_gin_idx on public.skills using gin (triggers);
create index if not exists skills_embedding_hnsw_idx on public.skills using hnsw (embedding public.vector_cosine_ops);

drop trigger if exists skills_set_updated_at on public.skills;
create trigger skills_set_updated_at
  before update on public.skills
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 5. public.okf_nodes (Declarative Open Knowledge Format graph nodes)
-- ============================================================================
create table if not exists public.okf_nodes (
  id text primary key check (char_length(id) between 1 and 120),
  title text not null check (char_length(title) between 1 and 120),
  version text not null default '1.0.0' check (char_length(version) between 1 and 24),
  tags text[] not null default '{}'::text[] check (cardinality(tags) <= 16),
  content_md text not null check (char_length(content_md) between 10 and 16000),
  owner_id uuid references auth.users(id) on delete set null,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  embedding public.vector(1536),
  source text not null default 'builtin' check (source in ('builtin', 'rsi', 'supabase')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists okf_nodes_owner_id_idx on public.okf_nodes (owner_id);
create index if not exists okf_nodes_visibility_idx on public.okf_nodes (visibility);
create index if not exists okf_nodes_tags_gin_idx on public.okf_nodes using gin (tags);
create index if not exists okf_nodes_embedding_hnsw_idx on public.okf_nodes using hnsw (embedding public.vector_cosine_ops);

drop trigger if exists okf_nodes_set_updated_at on public.okf_nodes;
create trigger okf_nodes_set_updated_at
  before update on public.okf_nodes
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 6. public.multiplayer_rooms (Live session registry paired with Realtime)
-- ============================================================================
create table if not exists public.multiplayer_rooms (
  id text primary key check (char_length(id) between 1 and 80),
  world_id text references public.worlds(id) on delete cascade,
  host_user_id uuid references auth.users(id) on delete set null,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  capacity integer not null default 16 check (capacity between 1 and 64),
  active_players jsonb not null default '[]'::jsonb check (pg_column_size(active_players) <= 65536),
  state_summary jsonb not null default '{}'::jsonb check (pg_column_size(state_summary) <= 65536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists multiplayer_rooms_world_id_idx on public.multiplayer_rooms (world_id);
create index if not exists multiplayer_rooms_host_user_id_idx on public.multiplayer_rooms (host_user_id);
create index if not exists multiplayer_rooms_visibility_idx on public.multiplayer_rooms (visibility);

drop trigger if exists multiplayer_rooms_set_updated_at on public.multiplayer_rooms;
create trigger multiplayer_rooms_set_updated_at
  before update on public.multiplayer_rooms
  for each row execute function public.set_updated_at();

-- ============================================================================
-- 7. public.attachments (Multimodal images, GLBs, JSON/MD/TXT, and URL refs)
-- ============================================================================
create table if not exists public.attachments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  blueprint_id text references public.blueprints(id) on delete set null,
  kind text not null check (kind in ('image', 'glb', 'text', 'json', 'markdown', 'url')),
  file_name text not null check (char_length(file_name) between 1 and 240),
  mime_type text check (mime_type is null or char_length(mime_type) <= 120),
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  storage_path text check (storage_path is null or char_length(storage_path) <= 400),
  source_url text check (
    source_url is null
    or (char_length(source_url) <= 2048 and source_url ~ '^https://')
  ),
  extracted_summary text check (extracted_summary is null or char_length(extracted_summary) <= 4000),
  created_at timestamptz not null default now()
);

create index if not exists attachments_owner_id_idx on public.attachments (owner_id);
create index if not exists attachments_blueprint_id_idx on public.attachments (blueprint_id);

-- ============================================================================
-- 8. Explicit Grants (Defense-in-Depth alongside RLS)
-- ============================================================================
revoke all on all tables in schema public from anon, authenticated;

grant usage on schema public to anon, authenticated;

grant select on public.worlds, public.blueprints, public.skills, public.okf_nodes, public.multiplayer_rooms to anon;

grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.worlds to authenticated;
grant select, insert, update, delete on public.blueprints to authenticated;
grant select, insert, update, delete on public.skills to authenticated;
grant select, insert, update, delete on public.okf_nodes to authenticated;
grant select, insert, update, delete on public.multiplayer_rooms to authenticated;
grant select, insert, update, delete on public.attachments to authenticated;

-- ============================================================================
-- 9. Row Level Security (RLS) — Enabled on EVERY table (Idempotent policies)
-- Uses `TO anon` / `TO authenticated` (never deprecated auth.role()),
-- wraps `(select auth.uid())`, includes BOTH USING and WITH CHECK on UPDATE,
-- and never trusts user_metadata for authorization.
-- ============================================================================

-- profiles
alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using ((select auth.uid()) = id);

-- worlds
alter table public.worlds enable row level security;

drop policy if exists "worlds_select_anon_public" on public.worlds;
create policy "worlds_select_anon_public"
  on public.worlds for select
  to anon
  using (visibility = 'public');

drop policy if exists "worlds_select_authenticated" on public.worlds;
create policy "worlds_select_authenticated"
  on public.worlds for select
  to authenticated
  using (visibility = 'public' or (select auth.uid()) = owner_id);

drop policy if exists "worlds_insert_own" on public.worlds;
create policy "worlds_insert_own"
  on public.worlds for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "worlds_update_own" on public.worlds;
create policy "worlds_update_own"
  on public.worlds for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "worlds_delete_own" on public.worlds;
create policy "worlds_delete_own"
  on public.worlds for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- blueprints
alter table public.blueprints enable row level security;

drop policy if exists "blueprints_select_anon_public" on public.blueprints;
create policy "blueprints_select_anon_public"
  on public.blueprints for select
  to anon
  using (visibility = 'public');

drop policy if exists "blueprints_select_authenticated" on public.blueprints;
create policy "blueprints_select_authenticated"
  on public.blueprints for select
  to authenticated
  using (visibility = 'public' or (select auth.uid()) = owner_id);

drop policy if exists "blueprints_insert_own" on public.blueprints;
create policy "blueprints_insert_own"
  on public.blueprints for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "blueprints_update_own" on public.blueprints;
create policy "blueprints_update_own"
  on public.blueprints for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "blueprints_delete_own" on public.blueprints;
create policy "blueprints_delete_own"
  on public.blueprints for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- skills
alter table public.skills enable row level security;

drop policy if exists "skills_select_anon_public" on public.skills;
create policy "skills_select_anon_public"
  on public.skills for select
  to anon
  using (visibility = 'public');

drop policy if exists "skills_select_authenticated" on public.skills;
create policy "skills_select_authenticated"
  on public.skills for select
  to authenticated
  using (visibility = 'public' or (select auth.uid()) = owner_id);

drop policy if exists "skills_insert_own" on public.skills;
create policy "skills_insert_own"
  on public.skills for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "skills_update_own" on public.skills;
create policy "skills_update_own"
  on public.skills for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "skills_delete_own" on public.skills;
create policy "skills_delete_own"
  on public.skills for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- okf_nodes
alter table public.okf_nodes enable row level security;

drop policy if exists "okf_nodes_select_anon_public" on public.okf_nodes;
create policy "okf_nodes_select_anon_public"
  on public.okf_nodes for select
  to anon
  using (visibility = 'public');

drop policy if exists "okf_nodes_select_authenticated" on public.okf_nodes;
create policy "okf_nodes_select_authenticated"
  on public.okf_nodes for select
  to authenticated
  using (visibility = 'public' or (select auth.uid()) = owner_id);

drop policy if exists "okf_nodes_insert_own" on public.okf_nodes;
create policy "okf_nodes_insert_own"
  on public.okf_nodes for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "okf_nodes_update_own" on public.okf_nodes;
create policy "okf_nodes_update_own"
  on public.okf_nodes for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "okf_nodes_delete_own" on public.okf_nodes;
create policy "okf_nodes_delete_own"
  on public.okf_nodes for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- multiplayer_rooms
alter table public.multiplayer_rooms enable row level security;

drop policy if exists "rooms_select_anon_public" on public.multiplayer_rooms;
create policy "rooms_select_anon_public"
  on public.multiplayer_rooms for select
  to anon
  using (visibility = 'public');

drop policy if exists "rooms_select_authenticated" on public.multiplayer_rooms;
create policy "rooms_select_authenticated"
  on public.multiplayer_rooms for select
  to authenticated
  using (visibility = 'public' or (select auth.uid()) = host_user_id);

drop policy if exists "rooms_insert_host" on public.multiplayer_rooms;
create policy "rooms_insert_host"
  on public.multiplayer_rooms for insert
  to authenticated
  with check ((select auth.uid()) = host_user_id);

drop policy if exists "rooms_update_host" on public.multiplayer_rooms;
create policy "rooms_update_host"
  on public.multiplayer_rooms for update
  to authenticated
  using ((select auth.uid()) = host_user_id)
  with check ((select auth.uid()) = host_user_id);

drop policy if exists "rooms_delete_host" on public.multiplayer_rooms;
create policy "rooms_delete_host"
  on public.multiplayer_rooms for delete
  to authenticated
  using ((select auth.uid()) = host_user_id);

-- attachments (strictly private to owner)
alter table public.attachments enable row level security;

drop policy if exists "attachments_select_own" on public.attachments;
create policy "attachments_select_own"
  on public.attachments for select
  to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "attachments_insert_own" on public.attachments;
create policy "attachments_insert_own"
  on public.attachments for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "attachments_update_own" on public.attachments;
create policy "attachments_update_own"
  on public.attachments for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "attachments_delete_own" on public.attachments;
create policy "attachments_delete_own"
  on public.attachments for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- ============================================================================
-- 10. Semantic Search RPC (SECURITY INVOKER, locked empty search_path)
-- Preserves caller RLS and avoids search_path hijacking.
-- ============================================================================
create or replace function public.match_blueprints(
  query_embedding public.vector(1536),
  match_count integer default 8,
  filter_kind text default null,
  similarity_threshold double precision default 0.35
)
returns table (
  id text,
  kind text,
  name text,
  description text,
  tags text[],
  parent_id text,
  payload_json jsonb,
  glb_storage_path text,
  thumbnail_url text,
  similarity double precision
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    b.id,
    b.kind,
    b.name,
    b.description,
    b.tags,
    b.parent_id,
    b.payload_json,
    b.glb_storage_path,
    b.thumbnail_url,
    1 - (b.embedding operator(public.<=>) query_embedding) as similarity
  from public.blueprints as b
  where b.embedding is not null
    and (filter_kind is null or b.kind = filter_kind)
    and (1 - (b.embedding operator(public.<=>) query_embedding)) >= similarity_threshold
  order by b.embedding operator(public.<=>) query_embedding
  limit least(greatest(coalesce(match_count, 8), 1), 32);
$$;

revoke execute on function public.match_blueprints(public.vector, integer, text, double precision) from public;
grant execute on function public.match_blueprints(public.vector, integer, text, double precision) to anon, authenticated;

-- ============================================================================
-- 11. Storage Buckets & Upsert-Ready RLS Policies
-- Note: Supabase Storage upsert requires INSERT + SELECT + UPDATE policies.
-- First path segment must match auth.uid() for writes and private reads.
-- glb-models is tightened to 10 MB; clients/importers must also verify the
-- 4-byte 'glTF' binary magic header before parsing or uploading.
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'glb-models',
    'glb-models',
    true,
    10485760,
    array['model/gltf-binary', 'application/octet-stream']
  ),
  (
    'thumbnails',
    'thumbnails',
    true,
    5242880,
    array['image/png', 'image/jpeg', 'image/webp']
  ),
  (
    'user-attachments',
    'user-attachments',
    false,
    20971520,
    array['image/png', 'image/jpeg', 'image/webp', 'application/json', 'text/plain', 'text/markdown', 'model/gltf-binary']
  )
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Public read for normalized GLB models and thumbnails
drop policy if exists "storage_glb_thumbnails_public_read" on storage.objects;
create policy "storage_glb_thumbnails_public_read"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id in ('glb-models', 'thumbnails'));

-- Authenticated owner read for private multimodal attachments (also required for upsert)
drop policy if exists "storage_attachments_owner_select" on storage.objects;
create policy "storage_attachments_owner_select"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'user-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Authenticated owner upload (INSERT) scoped to user folder
drop policy if exists "storage_owner_insert" on storage.objects;
create policy "storage_owner_insert"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id in ('glb-models', 'thumbnails', 'user-attachments')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Authenticated owner overwrite (UPDATE for upsert) with both USING and WITH CHECK
drop policy if exists "storage_owner_update" on storage.objects;
create policy "storage_owner_update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id in ('glb-models', 'thumbnails', 'user-attachments')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id in ('glb-models', 'thumbnails', 'user-attachments')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Authenticated owner delete
drop policy if exists "storage_owner_delete" on storage.objects;
create policy "storage_owner_delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id in ('glb-models', 'thumbnails', 'user-attachments')
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
