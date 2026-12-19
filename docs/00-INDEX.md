---
id: docs-index
title: Índice da Documentação — Micro Game Engine 3D (AI-First)
version: 2.2.0
status: active
---

# Índice da Documentação

Esta documentação foi escrita em **nível arquitetural e direcional**: define visão, ontologia, contratos e guardrails sem engessar os detalhes de implementação do Antigravity.

| Documento | Foco Principal | Quando Consultar |
| :--- | :--- | :--- |
| [`01-VISAO-E-ARQUITETURA.md`](./01-VISAO-E-ARQUITETURA.md) | Propósito evolutivo, arquitetura em 7 camadas, loop 60 FPS e estrutura modular. | Início do projeto e decisões estruturais. |
| [`02-ASSETS-GLB-E-PIPELINE-GRAFICO.md`](./02-ASSETS-GLB-E-PIPELINE-GRAFICO.md) | Modelagem procedural, importação universal `.GLB` com auto-normalização, rigging/sockets, animação e pipeline WebGPU/TSL. | Renderizador, Estúdio 3D e importador `.GLB`. |
| [`03-REGRAS-DECISAO-E-MULTIPLAYER.md`](./03-REGRAS-DECISAO-E-MULTIPLAYER.md) | IA em 3 tiers, modelos de decisão embarcados, `RulePacks` seguros, habilidades/eventos e Multiplayer Realtime. | Mecânicas, autonomia de Players e salas online. |
| [`04-ORQUESTRACAO-HARNESS-SKILLS-RSI.md`](./04-ORQUESTRACAO-HARNESS-SKILLS-RSI.md) | Orquestrador + subagentes isolados + agente validador sem viés, IA proativa, anexos multimodais, Harness, `SKILL.md`, `OKF` e RSI. | Cérebro multiagente e autoevolução da plataforma. |
| [`05-BACKEND-SUPABASE-E-OPENROUTER.md`](./05-BACKEND-SUPABASE-E-OPENROUTER.md) | Schema conceitual Supabase (Auth Google, Storage, catálogo forkeável, `pgvector`, Realtime) e roteamento OpenRouter. | Setup de backend, persistência e segurança. |
| [`06-UI-UX-E-REFERENCIA-PROTOTIPOS.md`](./06-UI-UX-E-REFERENCIA-PROTOTIPOS.md) | Experiência mobile-first, modos Criador/Jogador/Observador e síntese dos 3 protótipos como inspiração. | Design de interface, controles e onboarding. |
| [`07-ROADMAP-CRITICAS-E-RISCOS.md`](./07-ROADMAP-CRITICAS-E-RISCOS.md) | Autoanálise crítica, cortes inteligentes de escopo, matriz de riscos reais e roadmap em 5 marcos jogáveis. | Planejamento de sprints e mitigação de gargalos. |
| [`08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md`](./08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md) | Modelo unificado em 6 camadas: `World → Scenario → Player (autônomo/controlável) → Item & Ability → Event`. | Modelagem de dados, ECS, gameplay e prompts da IA. |

## Artefatos Iniciais para o Harness (RSI)
- [`../skills/_TEMPLATE_SKILL.md`](../skills/_TEMPLATE_SKILL.md) — Padrão para criação e versionamento de novas Skills pela própria IA.
- [`../skills/create-character-asset/SKILL.md`](../skills/create-character-asset/SKILL.md) — Skill inicial concreta para criação e fork de personagens 3D.
- [`../okf/_INDEX.okf.md`](../okf/_INDEX.okf.md) — Índice do grafo de conhecimento modular (Open Knowledge Format).
- [`../okf/engine-invariants.okf.md`](../okf/engine-invariants.okf.md) — Invariantes técnicas e ontológicas consumidas pelo Agente Validador e subagentes.