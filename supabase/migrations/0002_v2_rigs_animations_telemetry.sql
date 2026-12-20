-- ============================================================================
-- Fanya Engine 3D — V2 Migration: Rigs, Shared Animations, Telemetry & Seed
-- Apply ONLY to dedicated fanya-engine Supabase project (bmpgwglqvpxmcthnkwcy).
-- ============================================================================

-- 1. Raise glb-models bucket limit to 25 MB to match V2 GlbImporter
update storage.buckets
set file_size_limit = 26214400
where id = 'glb-models';

-- 2. public.rig_profiles (3-tier hierarchy: Assets -> Rigs -> Animations)
create table if not exists public.rig_profiles (
  id text primary key check (char_length(id) between 1 and 80),
  name text not null check (char_length(name) between 1 and 100),
  archetype_family text not null check (
    archetype_family in ('humanoid', 'quadruped', 'winged', 'mech', 'vehicle', 'prop')
  ),
  bone_aliases jsonb not null default '{}'::jsonb check (pg_column_size(bone_aliases) <= 65536),
  default_sockets text[] not null default '{}'::text[] check (cardinality(default_sockets) <= 16),
  description text not null default '' check (char_length(description) <= 400),
  license text not null default 'CC0' check (license in ('CC0', 'CC-BY', 'PROPRIETARY', 'GENERATED')),
  owner_id uuid references auth.users(id) on delete set null,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists rig_profiles_owner_id_idx on public.rig_profiles (owner_id);
create index if not exists rig_profiles_family_visibility_idx on public.rig_profiles (archetype_family, visibility);

drop trigger if exists rig_profiles_set_updated_at on public.rig_profiles;
create trigger rig_profiles_set_updated_at
  before update on public.rig_profiles
  for each row execute function public.set_updated_at();

alter table public.rig_profiles enable row level security;

drop policy if exists "rig_profiles_select_anon" on public.rig_profiles;
create policy "rig_profiles_select_anon"
  on public.rig_profiles for select
  to anon
  using (visibility = 'public');

drop policy if exists "rig_profiles_select_auth" on public.rig_profiles;
create policy "rig_profiles_select_auth"
  on public.rig_profiles for select
  to authenticated
  using (visibility = 'public' or (select auth.uid()) = owner_id);

drop policy if exists "rig_profiles_insert_own" on public.rig_profiles;
create policy "rig_profiles_insert_own"
  on public.rig_profiles for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "rig_profiles_update_own" on public.rig_profiles;
create policy "rig_profiles_update_own"
  on public.rig_profiles for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "rig_profiles_delete_own" on public.rig_profiles;
create policy "rig_profiles_delete_own"
  on public.rig_profiles for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- 3. public.animation_libraries (Deduplicated shared animation packs)
create table if not exists public.animation_libraries (
  id text primary key check (char_length(id) between 1 and 120),
  name text not null check (char_length(name) between 1 and 100),
  rig_id text not null references public.rig_profiles(id) on delete cascade,
  glb_url text not null check (char_length(glb_url) between 1 and 400),
  clips text[] not null default '{}'::text[] check (cardinality(clips) <= 200),
  state_mapping jsonb not null default '{}'::jsonb check (pg_column_size(state_mapping) <= 32768),
  root_motion_stripped boolean not null default true,
  license text not null default 'CC0' check (license in ('CC0', 'CC-BY', 'PROPRIETARY', 'GENERATED')),
  owner_id uuid references auth.users(id) on delete set null,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists animation_libraries_rig_id_idx on public.animation_libraries (rig_id);
create index if not exists animation_libraries_owner_id_idx on public.animation_libraries (owner_id);

drop trigger if exists animation_libraries_set_updated_at on public.animation_libraries;
create trigger animation_libraries_set_updated_at
  before update on public.animation_libraries
  for each row execute function public.set_updated_at();

alter table public.animation_libraries enable row level security;

drop policy if exists "animation_libraries_select_anon" on public.animation_libraries;
create policy "animation_libraries_select_anon"
  on public.animation_libraries for select
  to anon
  using (visibility = 'public');

drop policy if exists "animation_libraries_select_auth" on public.animation_libraries;
create policy "animation_libraries_select_auth"
  on public.animation_libraries for select
  to authenticated
  using (visibility = 'public' or (select auth.uid()) = owner_id);

drop policy if exists "animation_libraries_insert_own" on public.animation_libraries;
create policy "animation_libraries_insert_own"
  on public.animation_libraries for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "animation_libraries_update_own" on public.animation_libraries;
create policy "animation_libraries_update_own"
  on public.animation_libraries for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "animation_libraries_delete_own" on public.animation_libraries;
create policy "animation_libraries_delete_own"
  on public.animation_libraries for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

-- 4. public.telemetry_events (Playtest feedback, errors, AI traces, FPS snapshots)
create table if not exists public.telemetry_events (
  id uuid primary key default gen_random_uuid(),
  session_id text not null check (char_length(session_id) between 1 and 80),
  owner_id uuid references auth.users(id) on delete set null,
  event_type text not null check (
    event_type in ('glb_import_error', 'glb_import_ok', 'ai_job', 'perf_sample', 'combat_ability', 'studio_action', 'client_error', 'session_export')
  ),
  severity text not null default 'info' check (severity in ('info', 'warn', 'error')),
  summary text not null default '' check (char_length(summary) <= 400),
  payload_json jsonb not null default '{}'::jsonb check (pg_column_size(payload_json) <= 65536),
  app_version text not null default '2.0.0' check (char_length(app_version) <= 24),
  created_at timestamptz not null default now()
);

create index if not exists telemetry_events_session_id_idx on public.telemetry_events (session_id);
create index if not exists telemetry_events_owner_id_idx on public.telemetry_events (owner_id);
create index if not exists telemetry_events_type_created_idx on public.telemetry_events (event_type, created_at desc);

alter table public.telemetry_events enable row level security;

-- Anon can submit guest telemetry (strictly owner_id IS NULL); cannot read other users' telemetry.
drop policy if exists "telemetry_insert_anon" on public.telemetry_events;
create policy "telemetry_insert_anon"
  on public.telemetry_events for insert
  to anon
  with check (owner_id is null);

drop policy if exists "telemetry_insert_auth" on public.telemetry_events;
create policy "telemetry_insert_auth"
  on public.telemetry_events for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "telemetry_select_own" on public.telemetry_events;
create policy "telemetry_select_own"
  on public.telemetry_events for select
  to authenticated
  using ((select auth.uid()) = owner_id);

-- 5. Least-privilege explicit grants (revoke defaults including TRUNCATE)
revoke all on table public.rig_profiles, public.animation_libraries, public.telemetry_events from public, anon, authenticated;
grant select on public.rig_profiles, public.animation_libraries to anon;
grant insert on public.telemetry_events to anon;

grant select, insert, update, delete on public.rig_profiles to authenticated;
grant select, insert, update, delete on public.animation_libraries to authenticated;
grant select, insert on public.telemetry_events to authenticated;

-- 6. Idempotent Seed Data (Base Rigs, Animation Library, Worlds, Core Blueprints)
insert into public.rig_profiles (id, name, archetype_family, bone_aliases, default_sockets, description, license, visibility)
values
  (
    'humanoid_kaykit',
    'Humanoide Padrão (KayKit / Mixamo / Quaternius)',
    'humanoid',
    '{"hips":["hips","pelvis","mixamorig:Hips","Hips","root"],"spine":["spine","chest","mixamorig:Spine","mixamorig:Spine2"],"head":["head","mixamorig:Head"],"hand_r":["handslot.r","hand.r","RightHand","mixamorig:RightHand"],"hand_l":["handslot.l","hand.l","LeftHand","mixamorig:LeftHand"]}'::jsonb,
    array['hand_right_socket','hand_left_socket','back_socket','head_socket','chest_socket'],
    'Rig humanoide unificado compatível com KayKit CC0, Quaternius e Mixamo.',
    'CC0',
    'public'
  ),
  (
    'quadruped_v1',
    'Quadrúpede Padrão (Montarias)',
    'quadruped',
    '{}'::jsonb,
    array['saddle_socket','head_socket'],
    'Rig para cavalos, lobos e criaturas montáveis terrestres.',
    'CC0',
    'public'
  ),
  (
    'winged_v1',
    'Alado / Dragão',
    'winged',
    '{}'::jsonb,
    array['saddle_socket','head_socket'],
    'Rig para dragões e criaturas voadoras montáveis.',
    'CC0',
    'public'
  ),
  (
    'mech_v1',
    'Mecha / Robô Gigante',
    'mech',
    '{}'::jsonb,
    array['pilot_socket','hand_right_socket','hand_left_socket','turret_top'],
    'Rig pesado bípede para robôs gigantes, golens e mechas pilotáveis.',
    'CC0',
    'public'
  ),
  (
    'vehicle_wheel_v1',
    'Veículo Terrestre / Blindado',
    'vehicle',
    '{}'::jsonb,
    array['pilot_socket','turret_top'],
    'Rig para carros, motos e tanques com assento interno.',
    'CC0',
    'public'
  ),
  (
    'prop_static',
    'Prop / Equipamento Estático',
    'prop',
    '{}'::jsonb,
    array['hand_right_socket','hand_left_socket'],
    'Base estática para armas, escudos, prédios e props de cenário.',
    'CC0',
    'public'
  )
on conflict (id) do nothing;

insert into public.animation_libraries (id, name, rig_id, glb_url, clips, state_mapping, root_motion_stripped, license, visibility)
values (
  'anim_lib_humanoid_kaykit',
  'Biblioteca Humanoide CC0 (KayKit Deduplicada)',
  'humanoid_kaykit',
  '/assets/models/animations/rig_humanoid_kaykit_anims.glb',
  array['Idle','Walking_A','Running_A','Jump_Full_Short','1H_Melee_Attack_Slice_Diagonal','2H_Melee_Attack_Chop','Ranged_Bow_Release','Spellcast_Shoot','Dodge_Forward','Hit_A','Death_A','Sit_Chair_Idle'],
  '{"idle":"Idle","walk":"Walking_A","run":"Running_A","jump":"Jump_Full_Short","primary_attack":"1H_Melee_Attack_Slice_Diagonal","heavy_attack":"2H_Melee_Attack_Chop","ranged_shoot":"Ranged_Bow_Release","cast_spell":"Spellcast_Shoot","dodge_dash":"Dodge_Forward","hit_react":"Hit_A","death":"Death_A","mounted_ride":"Sit_Chair_Idle","vehicle_pilot":"Sit_Chair_Idle"}'::jsonb,
  true,
  'CC0',
  'public'
)
on conflict (id) do nothing;

insert into public.worlds (id, name, subtitle, lore, tags, visibility)
values
  ('world_vale_reinos', 'Vale dos Reinos', 'Sandbox Contínuo — Terra, Mar & Espaço', 'Do forte solar às águas do Porto Real e à órbita de Fanya-Prime.', array['sandbox','terra-mar-espaco','rpg','destaque'], 'public'),
  ('world_neon_alpine', 'Circuito Neon Alpine', 'Corrida & Combate Turbo', 'Pista alpina iluminada por portais cobalto e âmbar.', array['corrida','veiculos','neon'], 'public'),
  ('world_orbital_skirmish', 'Escaramuça Orbital', 'Dogfight Zero-G', 'Acima da atmosfera de Fanya-Prime.', array['espaco','dogfight','sci-fi'], 'public'),
  ('world_naval_battle', 'Batalha Naval', 'Mar Tempestuoso & Combos Elementais', 'Ondas altas e tempestade elétrica no Arquipélago.', array['naval','oceano','tempestade'], 'public')
on conflict (id) do nothing;

insert into public.blueprints (id, kind, name, description, tags, visibility, license, payload_json)
values
  ('pl_knight_solar', 'player', 'Cavaleiro Solar', 'Cavaleiro aliado com espada solar e escudo.', array['knight','allies','cc0'], 'public', 'CC0', '{}'::jsonb),
  ('pl_orc_warrior', 'player', 'Guerreiro Orc', 'Guerreiro inimigo feroz com machado pesado.', array['orc','enemies','cc0'], 'public', 'CC0', '{}'::jsonb),
  ('pl_arcane_mage', 'player', 'Arquimaga Lyra', 'Maga arcana com cajado da tormenta.', array['mage','allies','cc0'], 'public', 'CC0', '{}'::jsonb),
  ('pl_shadow_ninja', 'player', 'Ninja das Sombras', 'Assassino ágil com katana e investida.', array['ninja','allies','cc0'], 'public', 'CC0', '{}'::jsonb),
  ('pl_elf_archer', 'player', 'Arqueira Élfica', 'Patrulheira élfica de longo alcance.', array['elf','archer','cc0'], 'public', 'CC0', '{}'::jsonb),
  ('pl_giant_robot', 'player', 'Robô Gigante Titã', 'Colosso mecânico blindado de combate.', array['robot','mech','gigante'], 'public', 'GENERATED', '{}'::jsonb),
  ('pl_frost_dragon', 'player', 'Dragão Glacial Borealis', 'Dragão aliado montável e voador.', array['dragon','allies','montaria','voador'], 'public', 'GENERATED', '{}'::jsonb),
  ('veh_titan_mech', 'item', 'Mecha Titã MK-IV', 'Mecha bípede pilotável com laser orbital.', array['vehicle','mech'], 'public', 'GENERATED', '{}'::jsonb),
  ('item_solar_sword', 'item', 'Espada do Alvorecer', 'Espada solar acoplável na mão direita.', array['weapon','solar'], 'public', 'CC0', '{}'::jsonb),
  ('item_royal_shield', 'item', 'Égide de Cobalto', 'Escudo defensivo acoplável na mão esquerda.', array['armor','shield'], 'public', 'CC0', '{}'::jsonb),
  ('ab_meteor_shower', 'ability', 'Chuva de Meteoros', 'Invoca meteoros flamejantes na área marcada.', array['ability','fire','moba'], 'public', 'GENERATED', '{}'::jsonb),
  ('ab_laser_beam', 'ability', 'Raio Laser Orbital', 'Feixe perfurante de longo alcance.', array['ability','lightning','moba'], 'public', 'GENERATED', '{}'::jsonb)
on conflict (id) do nothing;
