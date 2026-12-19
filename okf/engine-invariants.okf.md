---
id: okf-engine-invariants
title: Invariantes Técnicas e Ontológicas da Micro Game Engine 3D
version: 1.1.0
tags: [invariants, security, performance, sockets, validation, ontology]
---

# Invariantes Técnicas e Ontológicas (Contrato de Validação)

## 1. Segurança de Execução
- `no_eval`: Proibido gerar ou executar JavaScript dinâmico (`eval`, `new Function`).
- `no_raw_shaders`: Proibido gerar código GLSL/WGSL livre; usar apenas `PbrMaterialSpec` ou `MaterialGraph` na whitelist TSL.
- `closed_action_registry`: `Abilities`, comportamentos e `Items` só podem referenciar primitivas registradas no `ActionRegistry`.

## 2. Invariantes de Domínio (Ontologia de 6 Camadas)
- `world_is_root`: Todo `Scenario`, `Player`, `Item`, `Ability` e `Event` deve respeitar as leis/física do `World` ao qual está vinculado.
- `unified_player_actor`: Heróis, NPCs, mobs e chefões compartilham a mesma estrutura de entidade (`Player`), diferenciando-se por contexto, `Items`, `Abilities` e perfil de decisão.
- `possessable_autonomy`: Todo `Player` deve operar autonomamente via Tier 2 quando não estiver sob controle humano e suportar troca limpa de controle (*possess/release*).
- `ability_io_contract`: Toda `Ability` deve declarar claramente seus `inputs` (recursos/alvos/ingredientes), modificadores aceitos de `Items` e `outputs` determinísticos/probabilísticos (incluindo crafting ou dano).
- `events_transversal_layer`: `Events` podem referenciar e combinar qualquer uma das outras 5 camadas com condições (quests), temporizadores ou aleatoriedade controlada (`seeded RNG`).

## 3. Orçamento e Clamping (Mobile-Safe)
- `entity_scale_range`: `[0.1, 25.0]` (Players jogáveis recomendados: `[0.5, 4.0]`).
- `max_shadow_lights`: `4` (mobile: `2`).
- `max_emissive_intensity`: `4.0` (evita estouro de Bloom).
- `ecs_tsl_isolation`: Nunca mutar estrutura de grafo TSL a partir de traits ECS em runtime; usar apenas Uniforms e Storage Buffers.

## 4. Contratos Padrão de Encaixe
- **Sockets Humanoides:** `hand_right_socket`, `hand_left_socket`, `back_socket`, `head_socket`, `chest_socket`.
- **Sockets de Veículos/Naves:** `pilot_socket`, `thruster_left`, `thruster_right`, `turret_top`.
- **Animações Base:** `idle`, `walk`, `run`, `primary_attack`, `hit_react`, `death`.