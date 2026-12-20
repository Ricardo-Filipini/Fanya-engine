---
id: skill-create-boss-encounter
name: create-boss-encounter
version: 1.0.0
category: rules
triggers:
  - "criar boss"
  - "criar chefe"
  - "criar chefao"
  - "criar raid"
  - "encontro epico"
inputs:
  - "tema do chefão, arena e recompensa esperada"
  - "blueprints e habilidades existentes no catálogo"
outputs:
  - "PlayerBlueprint (boss_adaptive) + EventBlueprint (timed_boss) validados por Zod"
---

# Skill: Encontros de Chefão & Raids Cooperativas

## Objetivo
Criar chefões memoráveis com leitura visual clara, telegraphs justos (MOBA), escalonamento equilibrado para solo/co-op e recompensas desejáveis via `EventBlueprint`.

## Fluxo Obrigatório
1. **Silhueta & Escala:** Prefira fork de um `.GLB` ou arquétipo existente (`pl_orc_boss`, `pl_dragon_elder`, `pl_necromancer_lord`) com escala em `[1.4, 3.2]` e `decisionModel.archetype: 'boss_adaptive'`.
2. **Estatísticas de Chefe:** `maxHp` entre `650` e `2400`, `attack` entre `28` e `62`, `defense` entre `10` e `28`, `retreatHpRatio: 0.05` (chefões não fogem).
3. **Kit Telegrafado:** Combine ao menos 1 habilidade `circle_ground` (ex.: `ab_meteor_shower` / `ab_void_vortex`), 1 `line_beam` ou `cone` (ex.: `ab_laser_beam` / `ab_cone_cleave`) e 1 controle radial (`ab_frost_nova`).
4. **Contrato de Evento (`timed_boss`):** Associe `durationSec` entre `120` e `300`, `dropItemIds` raros e atmosfera dramática (`storm_night` ou `volcanic_ember`).
5. **Compatibilidade Co-op:** Mantenha valores de dano/knockback dentro dos clamps de `RuleEngine` e compatíveis com o sync de combate Realtime (`1..250` por golpe).

## Armadilhas Comuns
- Não use emissivo alto no corpo inteiro do chefe (mantenha `emissiveIntensity <= 0.25` na armadura principal).
- Nunca crie chefes invencíveis ou com cooldown zero.
