---
id: skill-template
name: nome-da-skill
version: 1.0.0
category: asset | world | rules | lighting | decision-model
triggers:
  - "palavra-chave ou intenção que ativa esta skill"
inputs:
  - "contexto mínimo que o subagente precisa receber"
outputs:
  - "schema Zod ou artefato esperado"
---

# Skill: [Nome da Skill]

## Objetivo
Descreva em 1–2 frases o resultado de alta qualidade que esta skill garante.

## Fluxo Operacional
1. **Consultar Catálogo Primeiro:** Verifique se já existe um blueprint ou `.GLB` compatível para fazer **Fork** antes de construir do zero.
2. **Construir / Compor:** Diretrizes práticas de proporção, materiais, iluminação ou balanceamento.
3. **Validar Orçamento:** Garanta aderência aos limites mobile e às invariantes da engine (`okf/engine-invariants.okf.md`).

## Armadilhas Comuns (Aprendizados RSI)
- Registre aqui erros anteriores já corrigidos para que agentes futuros nunca os repitam.

## Critérios de Aceite (Agente Validador)
- [ ] Passa no schema Zod com clamping válido?
- [ ] Respeita sockets/presets padrão e orçamento de draw calls?