---
id: readme
title: Micro Game Engine 3D (AI-First) — Repositório de Handoff
version: 2.2.0
status: handoff-ready
audience: [antigravity-agent, developers]
---

# Micro Game Engine 3D (AI-First)

Plataforma e micro game engine 3D **100% browser** (mobile-first e desktop), construída do zero (sem dependência de Godot, Unity ou Unreal), projetada para ser operada, expandida e evoluída continuamente por **agentes de IA**, **modelos de decisão embarcados** e **usuários em linguagem natural (texto, voz e anexos)**.

## Visão em 1 Parágrafo
Uma engine leve baseada em **Three.js (WebGPU/TSL com fallback WebGL2)**, **ECS + Grafo de Cena com Signals**, **Física WASM**, **Supabase** (Auth Google, Storage de `.GLB`/anexos, catálogo compartilhado/forkeável com busca semântica e Multiplayer Realtime) e **OpenRouter** (orquestração multiagente multimodal). Todo o domínio segue uma ontologia unificada de 6 camadas (`World → Scenario → Player → Item & Ability → Event`), onde tudo que é criado ou importado vira um **Blueprint reutilizável e forkeável** — enquanto a própria IA evolui suas capacidades via **Harness, Skills modulares (`SKILL.md`) e OKF (RSI)**.

## Como Iniciar no Antigravity
1. Leia [`AGENTS.md`](./AGENTS.md) para as diretrizes operacionais, invariantes e carta branca de melhoria.
2. Navegue pelo índice completo em [`docs/00-INDEX.md`](./docs/00-INDEX.md).
3. Use o prompt pronto em [`ANTIGRAVITY_PROMPT.md`](./ANTIGRAVITY_PROMPT.md) para iniciar a revisão crítica e a construção no Antigravity.

## Estrutura do Repositório de Contexto
- `AGENTS.md`: Regras invioláveis, stack esperada e postura crítica para coding agents.
- `ANTIGRAVITY_PROMPT.md`: Prompt mestre pronto para copiar e colar no Antigravity.
- `docs/`: Especificação estratégica e arquitetural em 9 documentos interligados (`00` a `08`).
- `skills/`: Template e exemplo inicial de Skills modulares (`SKILL.md`) para RSI.
- `okf/`: Índice e nó inicial no padrão Open Knowledge Format (`.okf.md`) para o Harness.
- `prototypes/` *(opcional)*: Pasta recomendada para salvar os 3 protótipos HTML (`v1`, `v2`, `v3`) como inspiração visual e de UX.