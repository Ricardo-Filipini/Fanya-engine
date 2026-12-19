---
id: agents-guide
title: Guia Operacional para Coding Agents (Antigravity)
version: 2.2.0
status: active
---

# AGENTS.md — Diretrizes para o Antigravity

Você está assumindo a engenharia de uma **Micro Game Engine 3D AI-First 100% Browser**.
Este documento define **o que é inviolável** e **onde você tem liberdade total para criticar, refatorar e melhorar**.

## 1. Postura Esperada (Arquiteto Crítico + Entrega Pragmática)
- **Critique antes de codar:** Antes de iniciar cada marco, faça uma análise crítica dos documentos em `docs/`. Se identificar gargalos reais, over-engineering ou soluções mais limpas e performáticas, **proponha e documente a melhoria**.
- **Protótipos são inspiração, não prisão:** Os protótipos resumidos em `docs/06-UI-UX-E-REFERENCIA-PROTOTIPOS.md` existem para ilustrar o que encantou o usuário (gráficos caprichados, modo estúdio/fork, sandbox terra/mar/espaço, presets de 1 clique, hot-reload). Você tem liberdade total para redesenhar e superar isso.
- **Fatias verticais jogáveis:** Priorize sempre entregas **bonitas, leves e jogáveis no celular e no desktop** a cada marco.

## 2. Invariantes Arquiteturais (Não Quebrar)
1. **Zero dependência de engines externas:** Nada de Godot, Unity ou Unreal. Implemente árvore de nós, composição de cenas e Signals nativamente em TypeScript.
2. **Estado separado do Render:** O ECS é a única fonte da verdade. O Three.js apenas observa e sincroniza via uniforms, storage buffers e instancing — **nunca** mutar a estrutura do grafo TSL a partir de traits ECS em runtime (evita recompilação síncrona de shaders).
3. **Execução Segura de IA (Zero `eval` / Shader Livre):** Toda saída de LLM deve ser declarativa, validada por **Zod** com clamping numérico, restrita a um `ActionRegistry` fechado e whitelist de nós TSL, com snapshot e rollback automático em caso de erro.
4. **Loop de 60 FPS Intocável & Geração Não-Bloqueante:** Chamadas ao OpenRouter, validação multiagente e downloads/compilações pesadas rodam sempre em background fora do `requestAnimationFrame` — o usuário continua jogando normalmente até a injeção atômica no próximo frame seguro.
5. **Ontologia Unificada e Fork por Padrão:** Siga as 6 camadas de `docs/08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md` (`World → Scenario → Player → Item & Ability → Event`), tratando heróis, NPCs e mobs como `Players` com autonomia possessável. Tudo (incluindo `.GLB` importados e Skills) é Blueprint serializável, compartilhável e forkeável via Supabase.
6. **Mobile-First + Zero Fricção:** Hub inicial de 1 clique (Jogar / Forkar / Criar), interação por texto, voz (microfone simples) e anexos, controles touch ergonômicos e orçamento gráfico adaptado para celular.

## 3. Stack & Integrações Esperadas
- **Engine / Frontend:** TypeScript (`strict: true`), Vite, Three.js r187+ (`WebGPURenderer` + TSL com fallback automático para WebGL2), ECS leve (Koota ou micro-ECS próprio), Rapier WASM (CCD) ou alternativa leve, Zod.
- **UI:** Camada HTML/CSS (ex.: React + Tailwind) isolada sobre o canvas 3D, comunicando-se exclusivamente via `SignalBus`.
- **Backend (Plugin Supabase):** Auth (**Google OAuth**), PostgreSQL (+ `pgvector` para busca semântica de blueprints/skills), Storage (`.GLB`, anexos multimodais, thumbnails) e **Supabase Realtime** (Multiplayer: Presence + Broadcast).
- **IA (OpenRouter):** Roteamento multi-modelo (rápido, visão/multimodal, raciocínio), Orquestrador + Subagentes com contexto isolado + Agente Validador com contexto zerado.

## 4. Fluxo de Trabalho Recomendado
1. Leia `docs/00-INDEX.md` e os documentos relevantes.
2. Entregue sua revisão crítica + plano de marcos jogáveis + lista de credenciais/envs necessários.
3. Configure o Supabase via plugin e avance por marcos verticais testáveis no browser.
4. Mantenha `docs/`, `skills/` e `okf/` sincronizados com a evolução real do código.