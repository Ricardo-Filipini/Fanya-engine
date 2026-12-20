---
id: skill-kitbash-modular-character
name: kitbash-modular-character
version: 1.0.0
category: asset
triggers:
  - "kitbash"
  - "misturar personagem"
  - "acessorio"
  - "chapeu"
  - "asas"
  - "coroa"
  - "capa"
  - "combinar modelo"
inputs:
  - "blueprint base do catálogo (preferencialmente CC0 KayKit) e modificações pedidas"
outputs:
  - "PlayerBlueprint forkado com modularAccessories, partScales e paleta PBR"
---

# Skill: Kitbash Modular & Customização de Personagens

## Objetivo
Transformar os 9 personagens base **KayKit CC0** (`knight`, `barbarian`, `mage`, `rogue`, `rogue_hooded`, `skeleton_warrior`, `skeleton_mage`, `skeleton_rogue`, `skeleton_minion`) em heróis e vilões únicos sem precisar importar novos arquivos pesados.

## Fluxo Obrigatório
1. **Reuso Primeiro:** Escolha o `glbUrl` mais próximo (`rigId: 'humanoid_kaykit'`, 54 animações compartilhadas) e crie um **Fork** mantendo `attribution` quando existir.
2. **Acessórios Modulares:** Use a whitelist `modularAccessories`: `hat`, `ears`, `horns`, `wings`, `jetpack`, `halo`, `visor`, `crown` (até 8 itens; ative `canFly: true` se adicionar `wings` ou `jetpack`).
3. **Proporções Seguras:** Ajuste `partScales` (`head`, `ears`, `torso`, `arms`, `legs`) dentro de `[0.5, 2.5]` para criar anões, titãs ou criaturas estilizadas mantendo os pés no chão.
4. **Cor & Bloom Controlado:** Ao tingir GLBs texturizados, use slots separados (`albedo`, `secondaryColor`, `accentColor`), mantenha `emissiveIntensity <= 0.25` no corpo principal e reserve emissivo (`1.1..2.4`) para visor, halo ou aura.
5. **Loadout Coerente:** Equipe armas compatíveis com `hand_right_socket` / `hand_left_socket` (`item_cc0_greatsword`, `item_cc0_crossbow`, `item_cc0_twin_dagger`, `item_cc0_spellbook`, `item_shadow_katana`, `item_storm_staff`).

## Armadilhas Comuns
- Não sobrescrever `parentId` nem perder `attribution` de assets `CC-BY`.
- Evitar acessórios sobrepostos conflitantes (ex.: `hat` + `crown` simultâneos só quando pedido explicitamente).
