---
id: doc-09-revisao-critica-v1
title: 09 — Revisão Crítica e Decisões Arquiteturais da V1
version: 1.0.0
status: active
links:
  - AGENTS.md
  - docs/01-VISAO-E-ARQUITETURA.md
  - docs/05-BACKEND-SUPABASE-E-OPENROUTER.md
  - docs/08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md
---

# 09 — Revisão Crítica e Decisões Arquiteturais da V1

## 1. Pontos Fortes da Especificação Original
- **Ontologia de 6 camadas (`World → Scenario → Player → Item & Ability → Event`):** Altamente coesa. Unificar heróis, NPCs, mobs e chefões como `Players` com autonomia possessável elimina duplicação de sistemas e viabiliza jogos emergentes e multiplayer assimétrico.
- **Execução declarativa + `ActionRegistry` fechado + Zod:** Previne execução arbitrária (`eval`), alucinação de shaders e crashes em runtime.
- **Multiagente com Validador de contexto zerado + Harness (Skills/OKF):** Reduz viés de confirmação e evita *context bloat* em gerações compostas.
- **Abordagem híbrida `.GLB` + Procedural:** Permite beleza visual imediata sem tentar reimplementar o Blender no navegador.

## 2. Críticas Sinceras, Lacunas Encontradas e Melhorias Aplicadas

### 2.1 Renderizador Único Compartilhado vs. Múltiplos Contextos
- **Risco identificado:** A documentação descrevia Estúdio 3D (Turntable), geração de thumbnails offscreen e canvas principal sem especificar compartilhamento de contexto. Browsers limitam contextos WebGL simultâneos (8–16; ainda menos no mobile Safari).
- **Decisão V1:** `RendererBootstrap.ts` instancia **um único contexto** (`WebGPU` quando suportado e validado via `init()`, com fallback automático transparente para `WebGL2` + `EffectComposer` + `UnrealBloomPass` + `OutputPass` ACES). O Mundo 3D, o Estúdio 3D e `captureThumbnail()` compartilham esse mesmo renderer.

### 2.2 Montarias Vivas (`Player`) vs. Veículos (`Item`)
- **Lacuna na Ontologia:** `docs/08` colocava montarias como `Item` e criaturas vivas como `Player`, criando ambiguidade para um cavalo de guerra, lobo gigante ou dragão que também luta, corre sozinho e pode ser possuído.
- **Decisão V1:** Suporte unificado ao encaixe (`E` / botão touch):
  - **Montarias Vivas (`Player` com `mountable: true`):** entidades vivas com IA Tier 2, HP e habilidades próprias (ex.: Corcel de Guerra, Lobo de Gelo, Dragão Alado). Ao montar, o cavaleiro se acopla ao `saddle_socket`.
  - **Veículos (`Item` do tipo `vehicle`):** entidades manipuláveis no mundo (Galeão Real, Carro Turbo, Nave Estelar Fanya-X) com `pilot_socket`.

### 2.3 Física Determinística Leve vs. Rapier WASM no Dia 1
- **Risco identificado:** Adicionar Rapier WASM logo no bootstrap aumenta peso do bundle e exige coordenação assíncrona antes de validar o feeling de terra/mar/espaço.
- **Decisão V1:** `PhysicsWorld.ts` implementa simulação de passo fixo (`1/60s`) determinística atrás de uma interface modular (pronta para trocar/acoplar Rapier depois), com `TerrainHeightfield` compartilhado entre física e render, `SpatialGrid`, colisão cápsula/esfera, CCD (sub-stepping para projéteis), flutuabilidade multi-ponto em ondas Gerstner, drift/boost pads e transição atmosfera → zero-G.

### 2.4 Proteção do Projeto Supabase Existente (`fanya-mvp`)
- **Achado real no ambiente:** O projeto Supabase conectado `fanya-mvp` já hospeda tabelas de outro produto (`apps`, `personal_skills`, `okf_private_nodes`, `user_connectors`).
- **Decisão V1:** Mantemos `fanya-mvp` **100% intocado**. Entregamos:
  1. `supabase/migrations/0001_fanya_engine_schema.sql` pronta para um projeto Supabase dedicado da Fanya Engine (Postgres 17 + `pgvector` + HNSW/GIN + RLS com `(select auth.uid())`, `TO authenticated`/`TO anon`, `WITH CHECK`, buckets Storage com `INSERT + SELECT + UPDATE`).
  2. `supabase/functions/openrouter-orchestrator/index.ts` protegendo a `OPENROUTER_API_KEY`.
  3. **Local-First completo out-of-the-box:** persistência em IndexedDB + **Multiplayer local multi-aba via `BroadcastChannel`** + **Fallback Inteligente Local do pipeline Multiagente** para que tudo funcione imediatamente mesmo sem credenciais configuradas.

### 2.5 IA Tier 2 + Orquestração Multiagente Honesta
- **Crítica:** Prometer ONNX neural treinado no dia 1 gera complexidade falsa. Utility AI com curvas de resposta normalizadas, traços de personalidade (`aggression`, `caution`, `loyalty`, `curiosity`), memória de alvo e execução em Web Worker entrega autonomia visível, barata e auditável (`1–5 ms`), pronta para receber modelos ONNX depois sem mudar o contrato `ObservationVector -> DecisionModel -> ActionDistribution`.
- **Sincronização de Hot-Reload:** Toda mutação da IA gera snapshot ECS antes de aplicar e entra no próximo frame seguro com `rollbackLastHotReload()` em 1 clique.

### 2.6 Texturas PBR Procedurais + Céu/Oceano Uniform-Only
- Em vez de malhas lisas sem microdetalhe ou URLs externas que quebram, geramos mapas Albedo/Bump/Roughness procedurais em canvas com cache por hash (aço escovado, rocha, terreno splat, madeira naval, runas) e shaders de céu/oceano exclusivamente orientados por uniforms.

### 2.7 Estabilização de Contratos Zod v4
- Todos os schemas usam Zod v4 estrito com clamping numérico (`scale`, `emissiveIntensity <= 4.0`, `metalness/roughness/clearcoat ∈ [0,1]`), zero `eval`, zero GLSL/WGSL livre e whitelist fechada no `ActionRegistry`.

## 3. Como Evoluir nas Próximas Versões (V2+)
1. Conectar projeto Supabase dedicado + Google OAuth + deploy da Edge Function `openrouter-orchestrator`.
2. Ativar embeddings reais (`pgvector`) para busca semântica de blueprints e skills entre milhares de criações comunitárias.
3. Plug-in opcional de Rapier WASM para colisões de malha complexa (`Trimesh`/`ConvexHull`) e *ragdolls*.
4. Compilador visual de `MaterialGraph` TSL nativo quando WebGPU estiver amplamente estável nos dispositivos alvo.
5. Shards persistentes por `world_id:scenario_id` e autoridade server-side para arenas competitivas.
