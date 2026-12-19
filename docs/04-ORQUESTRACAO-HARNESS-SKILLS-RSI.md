---
id: doc-04-orquestracao-harness-rsi
title: 04 — Orquestração Multiagente, Harness, Skills, OKF e RSI
version: 2.1.0
status: active
links:
  - docs/01-VISAO-E-ARQUITETURA.md
  - docs/05-BACKEND-SUPABASE-E-OPENROUTER.md
---

# 04 — Orquestração Multiagente, Harness, Skills, OKF e RSI

## 1. Arquitetura Multiagente com Segregação de Contexto
Em vez de um único prompt gigante e enviesado fazendo tudo, a IA interna da plataforma usa **orquestração especializada com contextos isolados**:

```text
Usuário (Texto + Anexos: Imagens, Arquivos, URLs)
        │
        ▼
┌──────────────────────────────────────────────────────────┐
│  ORQUESTRADOR (Ponto único de contato com o usuário)     │
│  - Entende intenção, consulta Harness e catálogo         │
│  - Planeja tarefas e delega com contexto mínimo exato    │
└───────┬──────────────────┬───────────────────┬───────────┘
        │                  │                   │
        ▼                  ▼                   ▼
 [Subagente Visual/   [Subagente de       [Subagente de
  Assets & GLB]        Mundo & Biomas]     Regras & Tier 2]
 (Contexto isolado)   (Contexto isolado)  (Contexto isolado)
        │                  │                   │
        └──────────────────┴───────────────────┘
                           │
                           ▼
┌──────────────────────────────────────────────────────────┐
│  AGENTE VALIDADOR INDEPENDENTE (Contexto Zerado / Crítico)│
│  - Sem histórico da geração (evita viés de confirmação)  │
│  - Audita: Zod, orçamento mobile, coesão, balanceamento  │
│  - Aprova -> Hot-Reload Atômico | Rejeita -> Feedback    │
└──────────────────────────────────────────────────────────┘
```

### Fast-Path vs. Multiagente
- **Edições simples** (ex.: *"deixe a espada azul"*, *"mude para pôr do sol"*): fast-path direto em 1 modelo rápido + Zod Guard para baixa latência e baixo custo.
- **Criações compostas** (ex.: *"crie um mundo vulcânico com um chefe orc e nova mecânica de calor"*): delegação para subagentes isolados + revisão pelo **Agente Validador com contexto zerado**.

## 2. IA Proativa (Mundo Vivo e Co-Criação Ativa)
A IA atua como co-criadora proativa, não apenas reativa:
- **Reuso Antes de Recriar:** Regra obrigatória do Orquestrador: consultar o `BlueprintRegistry` (busca semântica no Supabase) antes de gerar do zero. Se existir um `.GLB` ou blueprint compatível, priorizar **Fork + Composição**.
- **Propostas Contextuais:** Se o usuário cria um Cavaleiro e um bioma de montanha, a IA inspeciona o catálogo e propõe proativamente: *"Encontrei um Orc e um Dragão no catálogo — quer que eu faça um fork de gelo deles, crie um acampamento ao norte e adicione uma missão?"*

## 3. Criação Multimodal com Anexos
Em qualquer fluxo de criação (personagem, arma, cenário, regra ou mundo), o usuário pode anexar referências:
- **Imagens** (concept art, print, foto): enviadas a modelos com visão via OpenRouter para extrair paleta, silhueta, proporções e estilo visual.
- **Arquivos** (`.glb`, `.json`, `.md`, `.txt`): `.glb` entra direto no importador auto-normalizado; textos/JSON viram contexto de lore ou regras.
- **URLs / Sites de Referência:** resumo/extração segura de referências visuais ou mecânicas para inspiração.

## 4. Harness Engineering (Contexto Eficiente via Progressive Disclosure)
O **Harness** entrega para cada agente apenas o conhecimento estritamente necessário:
- **Índice Leve no Prompt:** Apenas lista resumida (slug, descrição curta, triggers) de Skills e nós OKF.
- **Carregamento Sob Demanda:** Quando a tarefa envolve criar um orc ou ajustar iluminação, o Harness carrega somente os 1–3 arquivos relevantes (ex.: `skills/create-character-asset/SKILL.md` + `okf/engine-invariants.okf.md`).
- **Separação Clara:**
  - **`SKILL.md` (Procedimental):** *Como fazer bem* uma tarefa (fluxo, padrões visuais, armadilhas conhecidas).
  - **`OKF` (Declarativo / Grafo Modular):** *Fatos, invariantes, contratos e limites* da engine.

## 5. RSI — Recursive Self-Improvement (Autoevolução na Plataforma)
Usuários e agentes podem evoluir a própria inteligência da engine continuamente:
1. O usuário avalia um resultado (ex.: *"esse orc ficou desproporcional, corrige assim e cria/melhora uma skill para os próximos orcs saírem perfeitos"*).
2. Um **Agente Curador (RSI)** transforma o aprendizado em uma nova versão de `SKILL.md` ou nó `OKF`.
3. O **Agente Validador Independente** revisa a mudança para impedir regressões ou conflitos com invariantes.
4. A Skill versionada é salva no Supabase (também forkeável). A partir desse momento, todos os usuários passam a se beneficiar automaticamente da melhoria.