---
id: doc-01-arquitetura
title: 01 — Visão Geral e Arquitetura da Micro Game Engine 3D (AI-First)
version: 2.1.0
status: active
links:
  - docs/02-ASSETS-GLB-E-PIPELINE-GRAFICO.md
  - docs/03-REGRAS-DECISAO-E-MULTIPLAYER.md
  - docs/04-ORQUESTRACAO-HARNESS-SKILLS-RSI.md
---

# 01 — Visão Geral e Arquitetura da Micro Game Engine 3D (AI-First)

## 1. A Essência do Projeto: Uma Plataforma Evolutiva
Mais do que uma engine tradicional ou um único jogo, estamos construindo um **ecossistema 3D evolutivo no navegador** onde tudo pode ser criado, combinado, compartilhado, forkeado e melhorado continuamente:

1. **A IA opera a Engine** para criar assets, cenários, regras, modelos de decisão e jogos completos a partir de linguagem natural e anexos multimodais (imagens, arquivos, URLs).
2. **Os Usuários criam, importam e jogam** (solo ou multiplayer), podendo forkar qualquer asset, regra ou mundo criado por outras pessoas.
3. **A Engine alimenta a IA:** cada modelo `.GLB` importado ou asset procedural construído entra no catálogo compartilhado e vira referência para a IA reutilizar e forkar em gerações futuras.
4. **A IA melhora a si mesma (RSI):** através de Skills (`SKILL.md`) e nós de conhecimento (`OKF`), o aprendizado sobre *como criar melhor* (ex.: proporções de um orc, iluminação de floresta, balanceamento de chefões) é salvo e compartilhado com toda a plataforma.

## 2. Princípios Arquiteturais
- **100% Browser e Zero Dependência de Godot/Unity:** Bundle enxuto, carregamento rápido no celular e padrões consagrados (árvore de nós, composição de cenas, sinais desacoplados) implementados nativamente em TypeScript.
- **Modularidade e Fork por Padrão:** Personagens, armas, veículos, biomas, regras de combate, modelos de decisão e mundos são **Blueprints serializáveis** com árvore de linhagem (`parent_id` / fork).
- **Desacoplamento Radical via `SignalBus`:** Subsistemas (Física, ECS, Render, UI, Multiplayer, IA) não se acoplam diretamente; toda comunicação ocorre por sinais tipados.
- **Estado Puro (ECS) vs. Apresentação (Three.js):** O ECS mantém o estado canônico do mundo; o renderizador apenas reflete transformações e parâmetros via uniforms/buffers.
- **Segurança Declarativa:** Nenhuma saída de LLM vira `eval()` ou shader livre. Tudo passa por schemas **Zod**, clamping numérico, catálogos fechados e hot-reload transacional com rollback.

## 3. Arquitetura em 7 Camadas

| Camada | Responsabilidade | Direção Técnica Sugerida |
| :--- | :--- | :--- |
| **1. Núcleo ECS & Ciclo de Vida** | Entidades, traits puros, singletons, hierarquia `ChildOf` (`autoDestroy`) e loop determinístico. | Koota ECS (ou micro-ECS próprio) + `THREE.Timer`. |
| **2. Grafo de Cena & Signals** | Árvore de nós (`_enterTree`, `_ready`, `_process`, `_physicsProcess`, `getNode`) e barramento de eventos. | `SceneTree` próprio + `SignalBus` tipado. |
| **3. Assets & Renderização 3D** | Primitivas procedurais, importador `.GLB`, rigging/sockets, animação, iluminação, PBR/TSL e pós-processamento. | Three.js r187+ (`WebGPURenderer` + TSL com fallback WebGL2). |
| **4. Física & Espacialidade** | Colisões, corpos rígidos, raycasts, veículos (terra/mar/espaço) e zonas/biomas espaciais. | Rapier WASM (CCD) ou alternativa leve. |
| **5. Motor de Regras & IA de Gameplay** | `RulePacks` declarativos, combate, reações emergentes e Modelos de Decisão (Tier 2). | `RuleEngine` + `ActionRegistry` + `DecisionModelRuntime` (Web Worker). |
| **6. Multiagente, Harness & RSI** | Orquestrador, subagentes isolados, agente validador, anexos multimodais, Skills e OKFs. | OpenRouter API + Harness de Progressive Disclosure. |
| **7. Plataforma, Persistência & Multiplayer** | Auth Google, catálogo forkeável, Storage de `.GLB`/anexos, salas multiplayer e UI mobile-first. | Supabase (Auth, Postgres/`pgvector`, Storage, Realtime) + HTML/CSS/React isolado. |

## 4. Loop Principal (60 FPS) vs. Execução Assíncrona
- **Síncrono / Determinístico (dentro do frame):**
  1. `InputMap` (touch/teclado/mouse/gamepad) → ações semânticas.
  2. `_physicsProcess` (passo fixo) → física, colisões, hitboxes e reconciliação de rede.
  3. `_process` → sistemas ECS, animações, leitura de decisões do Tier 2 e envio de estado multiplayer.
  4. `SignalBus` → despacho de eventos para UI, áudio e efeitos visuais.
  5. `RenderPipeline` → sincronização de matrizes/uniforms e renderização.
- **Assíncrono (fora do `requestAnimationFrame`):**
  - Orquestração OpenRouter, downloads de `.GLB`, validação Zod + Agente Validador e compilação de novos assets.
  - Quando aprovados, entram no mundo no início do próximo frame seguro via **Hot-Reload Atômico** (com snapshot para rollback imediato).

## 5. Estrutura de Diretórios Sugerida (Ajustável pelo Antigravity)
```text
src/
├── core/         # Engine, ECS World, SignalBus, ClockLoop, BlueprintRegistry
├── scene/        # SceneTree, SceneNode, WorldStreaming, SpatialZones
├── assets/       # ProceduralBuilder, GlbImporter, AutoNormalizer, RigBuilder, AnimationSystem
├── render/       # RendererBootstrap, RenderPipeline, LightingPool, MaterialFactory (TSL)
├── physics/      # PhysicsWorld, VehicleControllers (Land/Sea/Space)
├── rules/        # RuleEngine, ActionRegistry, ExpressionEvaluator, ElementalReactions, LoreState
├── ai/
│   ├── tier2/    # DecisionModelRuntime (Utility AI / Decision Models / Worker)
│   ├── agents/   # Orchestrator, Subagents (Asset, World, Rules), ValidatorAgent
│   ├── harness/  # SkillLoader, OkfRetriever, ContextBudgeter, RsiManager
│   └── providers/# OpenRouterClient, MultimodalParser, ZodGuards
├── net/          # MultiplayerManager (Supabase Realtime), StateSync, RoomManager
├── backend/      # SupabaseClient, AuthGoogle, AssetCatalogRepo, StorageService
└── ui/           # Mobile-first HUD, CreatorConsole, Studio3D, CatalogBrowser, Telemetry
```