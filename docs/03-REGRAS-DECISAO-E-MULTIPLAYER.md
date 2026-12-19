---
id: doc-03-regras-decisao-multiplayer
title: 03 — Motor de Regras, IA de Decisão Embarcada e Multiplayer
version: 2.2.0
status: active
links:
  - docs/01-VISAO-E-ARQUITETURA.md
  - docs/08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md
  - docs/04-ORQUESTRACAO-HARNESS-SKILLS-RSI.md
  - docs/05-BACKEND-SUPABASE-E-OPENROUTER.md
---

# 03 — Motor de Regras, IA de Decisão Embarcada e Multiplayer

## 1. Inteligência em 3 Tiers (Jogos Vivos a 60 FPS)

| Tier | Papel no Gameplay | Latência Alvo | Execução | Exemplos |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 — Determinístico** | Física, colisões, hitboxes, cooldowns, fórmulas de dano, crafting e reações elementais. | `< 1 ms` | Síncrono no ECS / `RuleEngine` | Knockback do martelo, craftar arco e flecha, reação *Vapor Explosivo* (Fogo + Água). |
| **Tier 2 — Decisão Embarcada** | Autonomia tática em tempo real de todos os `Players` (heróis sem humano, NPCs, mobs, chefões) e resolução probabilística de ações emergentes. | `1–15 ms` | Local no browser / Web Worker (Utility AI, Decision Trees, modelos leves ONNX/WASM ou micro-LLM rápido sob demanda) | Player autônomo decide flanquear, recuar, usar item ou chamar aliados; resolução inteligente de desfechos de habilidades. |
| **Tier 3 — Criativo & Orquestração** | Criação de mundos, cenários, players, itens, habilidades, eventos e missões. | `0.5–5 s` | Assíncrono via OpenRouter (fora do loop 60 FPS) | Gerar novo chefe, criar evento temporizado proativo, adaptar regras do mundo. |

## 2. Motor de Regras Data-Driven (`RulePacks`) e Ontologia Viva
Toda mecânica segue o modelo unificado de 6 camadas (`docs/08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md`), sendo serializável em JSON e validada em Zod:
- **`WorldLoreState` (Mundo & Cenários):** Singleton com regras globais, física, facções, matriz de reputação (`-1.0` a `+1.0`) e histórico de eventos.
- **Unificação `Player` + Autonomia Possessável:** Heróis, NPCs e monstros são todos `Players`. Cada `Player` roda seu comportamento automatizado (Tier 2) continuamente; quando um usuário humano assume o controle (*possess*), o `InputMap` substitui o controlador autônomo sem recriar a entidade — e devolve à IA ao soltar.
- **Habilidades (`Ability`) com Contrato `Input -> Output`:** Todo conhecimento/ação executável (atacar, mover, navegar, comer, craftar) recebe inputs do contexto + modificadores dos `Items` equipados, executa operações do `ActionRegistry` fechado e produz outputs concretos (dano, novo item criado, deslocamento, status) + `Signals`.
- **Itens / Assets (`Item`) Dinâmicos:** Armas, roupas/capas, montarias e veículos modificam atributos/habilidades, podem ser **craftados durante o jogo** por `Players` e **dropados** no cenário.
- **`ExpressionEvaluator` Seguro:** Fórmulas de dano, crítico, resistências e knockback rodam sobre AST matemática restrita com clamping (zero `eval`).
- **Motor de Eventos (`EventEngine`) Transversal:** Orquestra tanto **eventos condicionais/quests** (ex.: exigir 5 itens para liberar um chefe e conceder recompensa) quanto **eventos aleatórios ou temporizados** (ex.: chefe surpresa por 3 minutos), combinando qualquer elemento do Mundo, Cenários, Players, Itens e Habilidades via `SignalBus` e *seeded RNG*.

## 3. Modelos de Decisão Embarcados (IA como Mecânica Nativa)
A engine trata modelos de decisão como parte nativa das mecânicas do jogo:
- **Contrato Padrão:** `ObservationVector` (features normalizadas do `Player`, alvo, `Scenario` e `Items`) → `DecisionModel` (Utility Curves, Decision Tree ou modelo compacto ONNX/WebGPU) → `ActionDistribution` (probabilidades/pesos de saída).
- **Configuração pela LLM:** A LLM configura o schema do modelo de decisão (features observadas, pesos de personalidade, curvas de resposta e transições) em JSON validado — nunca código arbitrário.

## 4. Arquitetura Multiplayer (Salas, Co-op e Mini-MMO no Browser)
O usuário pode criar um mundo/jogo e permitir que outras pessoas se conectem e assumam o controle de `Players` no mesmo mundo em tempo real:

### Estratégia Pragmática em Estágios
1. **Estágio 1 — Salas Multiplayer via Supabase Realtime:**
   - **Presence:** Lista de usuários conectados na sala, qual `Player` cada um está controlando (`possessed_player_id`) e status.
   - **Broadcast (WebSockets):** Sincronização a 10–20 Hz (com interpolação no cliente) de posição, rotação, estado de animação, execução de `Abilities` e `Events` do `SignalBus`.
   - **Autoridade Leve:** Host eleito (criador da sala) ou regras coordenadas via Postgres/Edge Functions gerencia `Players` autônomos (mobs/NPCs), drops, crafting e eventos globais.
2. **Estágio 2 — Mundos Persistentes & Shards estilo MMO:**
   - Particionamento por cenários/zonas (`world_id:scenario_id`) para escalar jogadores sem saturar o broadcast global.
   - Persistência de inventário, itens craftados, facções e estado de eventos no PostgreSQL.
   - **Sync de Hot-Reload de IA:** Quando o criador ou a IA proativa gera um novo asset, regra ou evento, o `blueprint_id` persistido no Supabase é transmitido via Realtime e todos os clientes conectados sincronizam instantaneamente.