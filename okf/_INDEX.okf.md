---
id: okf-index
title: Índice do Grafo de Conhecimento (OKF)
version: 1.1.0
---

# Open Knowledge Format (OKF) — Índice

O Harness utiliza este índice para carregar apenas os nós de conhecimento e skills estritamente necessários para o subagente atual (*Progressive Disclosure*).

| Nó OKF / Skill | Escopo | Quando Carregar |
| :--- | :--- | :--- |
| [`okf/engine-invariants.okf.md`](./engine-invariants.okf.md) | Regras técnicas invioláveis, limites mobile, segurança Zod e contratos de sockets/animações. | Sempre carregado para o **Agente Validador** e subagentes de criação. |
| [`skills/create-character-asset/SKILL.md`](../skills/create-character-asset/SKILL.md) | Proporções, rig humanoide, sockets, PBR e perfil Tier 2 para heróis/NPCs/mobs. | Criação ou fork de personagens. |
| [`skills/create-mount-vehicle/SKILL.md`](../skills/create-mount-vehicle/SKILL.md) | Montarias vivas (`Player` montável) vs veículos (`Item`), `saddle_socket`/`pilot_socket`. | Criação de cavalos, lobos, dragões, carros, navios e naves. |
| [`skills/create-world-biome/SKILL.md`](../skills/create-world-biome/SKILL.md) | Paleta de 3 planos, atmosfera uniform-only e orçamentos de luz/instancing. | Ajustes de clima, iluminação ou novos cenários. |
| [`skills/create-ability-event/SKILL.md`](../skills/create-ability-event/SKILL.md) | Contrato `Input -> Output`, `ActionRegistry`, reações elementais e eventos temporizados/quests. | Criação de habilidades, crafting, quests e chefes. |