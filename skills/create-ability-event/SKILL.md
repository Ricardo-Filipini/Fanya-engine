---
id: skill-create-ability-event
name: create-ability-event
version: 1.0.0
category: rules
triggers:
  - "habilidade"
  - "magia"
  - "ataque"
  - "craft"
  - "receita"
  - "evento"
  - "chefe"
  - "boss"
  - "quest"
  - "missão"
  - "reação"
inputs:
  - "contexto do mundo, elementos disponíveis e objetivo de gameplay"
outputs:
  - "AbilityBlueprint ou EventBlueprint validado por Zod e ActionRegistry fechado"
---

# Skill: Habilidades, Crafting e Eventos Transversais

## Objetivo
Construir mecânicas divertidas, seguras e equilibradas usando exclusivamente o `ActionRegistry` fechado e o contrato `Input -> Output`.

## Fluxo Operacional
1. **Contrato Explícito de Habilidade:** Declare `inputs`, `energyCost`, `cooldown`, `element`, `formula` (AST matemática segura) e `actions` pertencentes à lista fechada (`deal_damage`, `apply_element`, `heal`, `spawn_projectile`, `aoe_blast`, `dash_impulse`, `craft_item`, `drop_item`, `equip_item`, `spawn_entity`, `buff_stat`, `set_atmosphere`, `start_event`).
2. **Sinergia Elemental:** Aproveite as reações nativas (`fire + water -> Vapor Explosivo`, `lightning + water -> Eletrocução`, `ice + heavy -> Estilhaçar`, `fire + ice -> Choque Térmico`).
3. **Eventos Transversais:** Use `conditional_quest` para metas claras com recompensa, ou `timed_boss` / `timed_weather` com `durationSec` entre `30` e `600` e `seed` determinística.

## Armadilhas Comuns
- Nunca emitir código JS (`eval`, `Function`) ou expressões sem clamping.
- Cooldown menor que `0.25s` causa spam visual e desbalanceamento.
