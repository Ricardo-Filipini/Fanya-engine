---
id: skill-design-moba-ability
name: design-moba-ability
version: 1.0.0
category: rules
triggers:
  - "criar habilidade"
  - "criar poder"
  - "criar magia"
  - "skill moba"
  - "chuva de meteoros"
  - "raio laser"
  - "dash"
inputs:
  - "descrição do efeito, elemento, alcance e formato de mira"
outputs:
  - "AbilityBlueprint JSON validado por Zod usando apenas o ActionRegistry fechado"
---

# Skill: Design de Habilidades MOBA & Reações Elementais

## Objetivo
Projetar habilidades de alto impacto com telegraphs claros (segurar para mirar, soltar para disparar), sinergias elementais e segurança determinística via `ActionRegistry` fechado (13 ações).

## Fluxo Obrigatório
1. **Formato de Mira (`aimShape`):**
   - `cone`: cortes amplos e sopros (`coneAngleDeg` entre `30` e `110`).
   - `circle_ground`: meteoros, vórtices e artilharia à distância (`aoeRadius` entre `3` e `12`, `range` até `45`).
   - `circle_self`: auras defensivas, escudos e explosões radiais (`heal`, `buff_stat`, `knockback`).
   - `line_beam`: raios perfurantes e disparos precisos (`beamWidth` entre `0.8` e `3.5`).
   - `dash_arrow`: investidas de esquiva ou aproximação (`isGapCloser: true` com i-frames curtos).
2. **Reações Elementais Emergentes:** Combine `fire`, `water`, `ice`, `lightning`, `solar`, `arcane` e `physical` para disparar `vapor_explosivo`, `eletrocucao`, `estilhacar` e `choque_termico`.
3. **ActionRegistry Fechado:** Use exclusivamente as 13 ações permitidas (`deal_damage`, `apply_element`, `heal`, `spawn_projectile`, `aoe_blast`, `dash_impulse`, `craft_item`, `drop_item`, `equip_item`, `spawn_entity`, `buff_stat`, `set_atmosphere`, `start_event`).
4. **Fórmula Segura:** Expresse dano em sintaxe matemática pura (ex.: `attack * 1.45 + weaponBonus - targetDefense * 0.2`), zero JS livre ou `eval`.

## Armadilhas Comuns
- Não esquecer `cooldown >= 0.4` e `energyCost >= 0`.
- Nunca gerar `aimShape` sem `range` coerente para o telegraph no chão.
