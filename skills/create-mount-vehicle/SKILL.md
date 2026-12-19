---
id: skill-create-mount-vehicle
name: create-mount-vehicle
version: 1.0.0
category: asset
triggers:
  - "montaria"
  - "cavalo"
  - "lobo"
  - "dragão"
  - "veículo"
  - "carro"
  - "navio"
  - "galeão"
  - "nave"
inputs:
  - "descrição do tipo de locomoção (terrestre, marítimo, aéreo, espacial)"
  - "blueprints compatíveis no catálogo"
outputs:
  - "PlayerBlueprint (mountable: true) ou ItemBlueprint (vehicle) validado por Zod"
---

# Skill: Montarias Vivas e Veículos Modulares

## Objetivo
Criar montarias vivas (cavalos, lobos, dragões) e veículos (carros, navios, naves espaciais) proporcionais, com sockets de acoplamento claros e física compatível com terra, mar, ar ou espaço.

## Fluxo Operacional
1. **Escolha Ontológica:**
   - Se a entidade é viva, pensa sozinha e luta (cavalo de guerra, lobo de gelo, dragão), crie como **`Player`** com `mountable: true` e rig `quadruped_v1` ou `winged_v1`.
   - Se é máquina/embarcação inanimada (carro turbo, galeão, nave estelar), crie como **`Item`** com `itemType: "vehicle"` e rig `vehicle_wheel_v1`, `ship_v1` ou `spaceship_v1`.
2. **Sockets Obrigatórios:**
   - Montarias: `saddle_socket` no dorso + `head_socket`.
   - Veículos: `pilot_socket` + `thruster_left`/`thruster_right` (para naves/carros) ou `turret_top` (canhão/torreta).
3. **Orçamento e Acabamento:**
   - Base exatamente em `Y = 0` e frente em `+Z`.
   - Contraste de materiais: casco/madeira fosca vs. metais e cristais/propulsores com emissivo `<= 4.0`.
   - Velocidades e escalas clamped nos limites da engine.

## Armadilhas Comuns
- Não criar `saddle_socket` enterrado dentro do tronco (posicionar acima do dorso).
- Não deixar emissivo exagerado nos propulsores (usar `<= 3.2` para Bloom nítido).
