---
id: doc-07-roadmap-riscos
title: 07 — Autoanálise Crítica, Matriz de Riscos e Roadmap de Execução
version: 2.1.0
status: active
links:
  - AGENTS.md
  - docs/01-VISAO-E-ARQUITETURA.md
---

# 07 — Autoanálise Crítica, Matriz de Riscos e Roadmap de Execução

## 1. Autoanálise Crítica (Cortes Inteligentes de Escopo)
Projetos ambiciosos falham quando tentam entregar tudo ao mesmo tempo. Diretrizes pragmáticas para o Antigravity:

1. **Evitar Escopo Infinito no Dia 1:** Entregar por **marcos verticais jogáveis**. Primeiro a fundação visual + ECS + Supabase Auth/Catálogo; depois importador `.GLB` + Estúdio/Fork; depois Regras/Tier 2; depois IA multiagente OpenRouter; por fim Multiplayer Realtime e RSI completo.
2. **Importador `.GLB` > Recriar o Blender:** Um construtor procedural enxuto combinado a um **importador `.GLB` impecável com auto-normalização** entrega muito mais beleza visual em menos tempo e destrava o catálogo compartilhado.
3. **Multiplayer Realista no Browser:** Começar com **Supabase Realtime (Presence + Broadcast)** por sala/zona com interpolação no cliente, sem construir servidor dedicado customizado cedo demais.
4. **Economia na Orquestração Multiagente:** Usar fast-path de 1 modelo rápido para ajustes simples; acionar múltiplos subagentes + Validador sem viés apenas para criações maiores ou atualizações de Skills/RSI.

## 2. Matriz de Riscos Técnicos e Mitigações

| Risco Crítico | Impacto | Mitigação Obrigatória |
| :--- | :--- | :--- |
| **Acoplamento ECS + TSL** | Recompilação síncrona de shaders em runtime gera travamentos (stutter). | ECS mantém apenas dados puros; shaders leem exclusivamente Uniforms e Storage Buffers. |
| **Fallback WebGPU → WebGL2** | Quebra visual ou crash em celulares sem WebGPU. | Feature-gating no boot, shader budgets por tier e `compileAsync`. |
| **Modelos `.GLB` Pesados** | Estouro de memória em smartphones. | Limite de peso/triângulos no upload, suporte a Draco/Meshopt e feedback claro ao usuário. |
| **Alucinação / Segurança de LLM** | JSON malformado, valores extremos ou código arbitrário. | Zod estrito com clamping, `ActionRegistry` fechado, whitelist TSL, Agente Validador isolado e rollback por snapshot. |
| **Desincronização Multiplayer + Hot-Reload** | Jogadores veem estados divergentes após geração da IA. | Mutações de IA geram `blueprint_id` salvo no Supabase e replicado via Realtime Broadcast para toda a sala. |
| **Context Bloat em Skills/OKF** | Agentes lentos, caros e imprecisos. | Harness com Progressive Disclosure estrito (índice curto + máximo 2–3 arquivos abertos por tarefa). |

## 3. Roadmap em 5 Marcos Jogáveis

- **Marco 1 — Fundação Visual, ECS e Supabase (Base Viva):**
  - Setup Vite + TS (`strict`) + Three.js (WebGPU/TSL + fallback WebGL2) + ECS + `SignalBus` + Física (Rapier).
  - Setup Supabase (Google Auth + tabelas iniciais `blueprints`/`worlds` + Storage).
  - 1 cena vitrine responsiva (mobile + desktop) com iluminação dinâmica, IBL procedural e Bloom.
- **Marco 2 — Estúdio 3D, Importador `.GLB` e Catálogo Forkeável:**
  - Upload simples de `.GLB` com auto-normalização (escala, chão, ossos/sockets, animações) + construtor procedural base.
  - Estúdio 3D (*Turntable*) para personalizar, **Forkar** e salvar/explorar no catálogo do Supabase.
- **Marco 3 — Motor de Regras, IA Tier 2 e Sandbox Explorável:**
  - `RulePacks` em Zod, `ActionRegistry`, combate, reações elementais e `DecisionModelRuntime` (Utility AI local em Web Worker).
  - Modo Sandbox conectando exploração, combate e veículos modulares.
- **Marco 4 — IA Multiagente (OpenRouter), Multimodalidade e Proatividade:**
  - Orquestrador + Subagentes isolados + Agente Validador (contexto zerado) via OpenRouter (protegido por Edge Function).
  - Anexos multimodais (imagens, arquivos, URLs), busca/fork automático no catálogo e sugestões proativas.
  - Hot-Reload atômico ao vivo com snapshot e rollback.
- **Marco 5 — Multiplayer Realtime & Autoevolução (RSI):**
  - Salas compartilhadas via Supabase Realtime (Presence + Broadcast + sync de Hot-Reload).
  - Harness completo de `SKILL.md` e `OKF` no Supabase + fluxo de RSI onde melhorias de Skills beneficiam todos os usuários.