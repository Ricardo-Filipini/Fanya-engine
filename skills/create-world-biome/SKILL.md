---
id: skill-create-world-biome
name: create-world-biome
version: 1.0.0
category: world
triggers:
  - "cenário"
  - "bioma"
  - "clima"
  - "pôr do sol"
  - "noite"
  - "tempestade"
  - "vulcão"
  - "neve"
  - "espaço"
  - "atmosfera"
inputs:
  - "intenção de clima, iluminação, paleta e densidade do cenário"
outputs:
  - "AtmospherePatch ou ScenarioBlueprint validado por Zod"
---

# Skill: Biomas, Clima e Atmosfera Dinâmica

## Objetivo
Garantir atmosferas cinematográficas com alto contraste, leitura clara de silhuetas e transições suaves via uniforms (sem recompilar shaders).

## Fluxo Operacional
1. **Paleta em 3 Planos:** Separe sempre cor do céu (zenite), horizonte (neblina atmosférica) e luz direcional do sol/lua para gerar profundidade imediata.
2. **Transições Uniform-Only:** Altere `skyZenith`, `skyHorizon`, `fogColor`, `fogDensity`, `sunElevation`, `sunIntensity`, `ambientColor`, `stormIntensity` e `seaRoughness` sem mutar a estrutura do grafo de material.
3. **Orçamento Mobile:** Máximo 2 luzes com sombra no mobile (4 no desktop) e vegetação/rochas sempre via `InstancedMesh`.

## Armadilhas Comuns
- Neblina densa demais (`> 0.015`) apaga pontos de referência como porto, acampamento e plataforma de lançamento.
- Noite totalmente preta quebra a jogabilidade: mantenha luz de luar azulada e emissivos de runas/lanternas legíveis.
