---
id: doc-08-ontologia-dominio
title: 08 — Ontologia Unificada e Modelo de Domínio do Jogo
version: 2.2.0
status: active
links:
  - docs/01-VISAO-E-ARQUITETURA.md
  - docs/03-REGRAS-DECISAO-E-MULTIPLAYER.md
  - okf/engine-invariants.okf.md
---

# 08 — Ontologia Unificada e Modelo de Domínio do Jogo

Este documento define as **6 camadas fundamentais** de tudo o que pode ser criado (por humanos ou pela IA), combinado, forkeado e executado dentro da Micro Game Engine 3D.

> **Nota de Terminologia (Importante para o Antigravity):**
> - **`Ability` (Habilidade do Player):** O que um personagem/entidade viva sabe fazer *dentro do jogo* (atacar, navegar, craftar, comer).
> - **`SKILL.md` (Skill do Harness/RSI):** Conhecimento procedimental usado *pelos agentes de IA da plataforma* para construir melhores assets/regras.

---

## 1. Visão Hierárquica e Relacional das 6 Camadas

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. MUNDO (World)                                                        │
│    Lore, física global, leis, facções e sistemas-base do universo       │
├─────────────────────────────────────────────────────────────────────────┤
│ 2. CENÁRIOS (Scenarios)  ◄──────────────►  3. PLAYERS (Atores Vivos)    │
│    Locais físicos renderizados             Heróis, NPCs, Mobs, Bosses   │
│    (montanha, mar, espaço, vila)           (Todos são Players!)         │
│                                            • Autônomos por padrão (IA)  │
│                                            • Controláveis a qq momento  │
│                                              ├── 4. ITENS / ASSETS      │
│                                              │   Equipáveis, veículos,  │
│                                              │   craftáveis, dropáveis  │
│                                              └── 5. HABILIDADES         │
│                                                  Conhecimento e ações   │
│                                                  (Input -> Output)      │
├─────────────────────────────────────────────────────────────────────────┤
│ 6. EVENTOS (Events) — Camada Transversal                                │
│    Costura Mundo, Cenários, Players, Itens e Habilidades com condições, │
│    quests, temporizadores, recompensas e aleatoriedade controlada       │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Detalhamento de Cada Camada

### 2.1 Mundo (`World`) — O Guia Raiz
É o contêiner superior que define a identidade e as regras do jogo:
- **Lore e Contexto:** História, facções, biomas possíveis e tom visual.
- **Regras e Física Global:** Gravidade padrão, leis de combate, economia de recursos e sistemas ativos.
- **Ordem de Criação:** O Mundo é criado primeiro (ou forkeado de outro Mundo) e serve de contrato para validar Cenários, Players, Itens, Habilidades e Eventos vinculados a ele.

### 2.2 Cenário (`Scenario`) — O Palco Físico
Um local concreto pertencente a um Mundo (ex.: montanha, oceano, estação orbital, floresta, masmorra):
- Herda as regras/física do Mundo e pode aplicar modificadores locais (ex.: gravidade baixa no espaço, água conduzindo eletricidade no mar).
- É o que o pipeline Three.js renderiza e onde a física espacial e as interações acontecem.
- Cenários podem se conectar entre si (transições de portal, viagem de nave/barco ou mundo aberto contínuo).

### 2.3 Player (`Player` / Ator Vivo) — Unificação Radical
**Princípio central:** *Heróis, NPCs, mobs, monstros e chefões são a mesma entidade arquitetural (`Player`).* Não existe separação rígida entre "código de jogador" e "código de monstro":
- **Autonomia Possessável (*Possessable Autonomy*):**
  - Todo `Player` possui um controlador autônomo (Tier 2 Utility AI / Behavior Tree) que o faz viver, explorar, coletar, lutar e interagir no cenário sozinho.
  - Um usuário humano pode **assumir o controle (possuir)** qualquer `Player` disponível no mundo a qualquer momento. Quando solta o controle, o `Player` retoma seu comportamento autônomo naturalmente.
- **Composição de todo `Player`:**
  1. **Contexto e Estado:** Atributos (vida, energia, fome, reputação), memória local e facção.
  2. **Itens / Assets (`Inventory` + `Sockets`):** O que ele carrega, veste, empunha, pilota ou pode dropar ao ser derrotado.
  3. **Habilidades (`Abilities`):** O que ele sabe executar.

### 2.4 Itens / Assets (`Item`) — Modificadores e Utilizáveis
Tudo o que um `Player` pode usar, equipar (*wearables*), pilotar ou manipular no mundo (ex.: espada, arco e flecha, capa, armadura, montaria, carro, navio, nave espacial, poção):
- **Modificadores Declarativos:** Itens modificam atributos do `Player`, alteram o comportamento de Habilidades (ex.: dano elemental, alcance, velocidade) ou concedem novas Habilidades enquanto equipados/pilotados.
- **Ciclo de Vida Dinâmico:** Itens podem ser **criados (craftados) durante o jogo** por um `Player` (ex.: coletar madeira + corda e craftar um arco e flecha), transferidos, equipados em sockets ou **dropados** no cenário.

### 2.5 Habilidades (`Ability`) — Contrato Input → Output
Representam o conhecimento, a lógica e o repertório de ações que um `Player` pode executar (atacar, movimentar-se, navegar, viajar, comer, craftar, negociar, conjurar):
- **Contrato Puro `Input -> Execução -> Output`:**
  - **Input:** Intenção/parâmetros (alvo, direção, ingredientes, recurso gasto) + contexto do `Player`, do `Scenario` e modificadores dos `Items` equipados.
  - **Execução:** Validada por regras declarativas (`RuleEngine` + `ActionRegistry`, com suporte a Tier 2 quando houver desfecho probabilístico/inteligente).
  - **Output Esperado:** Efeitos concretos no mundo (causar dano, spawnar/craftar um novo `Item`, curar, aplicar status, mover entre cenários) + emissão de `Signals`.

### 2.6 Eventos (`Event`) — A Camada Transversal Dinâmica
Os Eventos conectam qualquer combinação das 5 camadas anteriores para gerar narrativa, progressão e imprevisibilidade:
- **Eventos Condicionais / Quests (Definidos):**
  - *Condição (Trigger):* ex. *"O Player possui os 5 itens rúnicos e entrou no Cenário Pico Vulcânico"*.
  - *Ação / Desafio:* Libera o confronto com um `Player` chefe (Dragão).
  - *Recompensa / Consequência:* Dropa um `Item` lendário, desbloqueia uma `Ability` ou altera o estado do `World`.
- **Eventos Aleatórios / Temporizados (Dinâmicos):**
  - *Exemplo:* *"Um monstro chefe surgiu no cenário por 3 minutos — derrote-o antes do tempo acabar para ganhar o item X"* ou *"Tempestade elétrica no oceano por 90 segundos"*.
- **Motor de Eventos:** Avalia triggers continuamente via `SignalBus` e temporizadores com RNG baseado em semente (*seeded RNG*), permitindo tanto eventos pré-definidos pelo criador quanto eventos injetados proativamente pela IA em runtime.

---

## 3. Fluxo de Criação Recomendado (Humano ou IA)
Para manter coerência automática entre todas as peças:
1. **Criar ou Forkar o `World`** (lore, física, regras globais).
2. **Em paralelo, criar/forkar `Scenarios` e `Players`** vinculados ao `World`.
3. **Equipar e capacitar os `Players`** com **`Items`** (incluindo `.GLB` importados) e **`Abilities`** (incluindo receitas de crafting).
4. **Conectar tudo com `Events`** (quests, condições, temporizadores e aleatoriedade) para dar ritmo e vida ao mundo.