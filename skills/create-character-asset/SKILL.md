---
id: skill-create-character-asset
name: create-character-asset
version: 1.0.0
category: asset
triggers:
  - "criar personagem"
  - "criar cavaleiro"
  - "criar orc"
  - "criar mago"
  - "forkar personagem"
inputs:
  - "descrição em linguagem natural e/ou anexos visuais"
  - "resumo de blueprints/GLBs compatíveis encontrados no catálogo"
outputs:
  - "AssetBlueprint JSON validado por Zod"
---

# Skill: Criação e Fork de Personagens 3D

## Objetivo
Produzir personagens 3D visualmente marcantes, proporcionais e prontos para animação e combate na engine, priorizando reuso e **Fork** de `.GLB` ou blueprints existentes.

## Fluxo Obrigatório
1. **Busca & Fork Primeiro:** Se o catálogo já possui um `.GLB` ou blueprint da mesma espécie/arquétipo (ex.: `orc_base_glb`), crie um **Fork** aplicando `materialOverride`, `scale`, novos equipamentos nos sockets e aura, em vez de modelar do zero.
2. **Rig e Proporções:** Use o preset `humanoid_v1` (altura padrão `~1.8m`, pés em `Y = 0`). Mantenha escalas jogáveis em `[0.5, 4.0]`.
3. **Sockets Obrigatórios:** Garanta `hand_right_socket`, `hand_left_socket`, `head_socket` e `back_socket` para permitir acoplamento dinâmico de armas e itens.
4. **Acabamento PBR:** Combine contraste de superfícies (ex.: metal `metalness: 0.85, roughness: 0.25` + tecido fosco `roughness: 0.85` + emissivos pontuais para Bloom seletivo).
5. **Decisão Tier 2:** Associe um perfil inicial compatível (ex.: `melee_aggressive`, `tactical_ranged`, `boss_adaptive`).

## Armadilhas Comuns
- Evitar dezenas de malhas separadas com materiais distintos (respeitar orçamento de draw calls no mobile).
- Evitar emissivo forte no corpo inteiro (estoura o Bloom e destrói a leitura da silhueta).