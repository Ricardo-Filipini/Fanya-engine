---
id: doc-02-assets-graficos
title: 02 — Assets Procedurais, Importação .GLB, Rigging e Pipeline Gráfico
version: 2.1.0
status: active
links:
  - docs/01-VISAO-E-ARQUITETURA.md
  - docs/05-BACKEND-SUPABASE-E-OPENROUTER.md
---

# 02 — Assets Procedurais, Importação `.GLB`, Rigging e Pipeline Gráfico

## 1. Abordagem Híbrida Unificada: Procedural + `.GLB`
Para entregar **gráficos bonitos e variados** no navegador sem exigir modelagem manual pesada, a engine unifica duas fontes de geometria sob o mesmo contrato `AssetBlueprint`:

1. **Procedural Declarativo ("Mini-Blender" Leve):** Primitivas chanfradas, extrusões, revoluções (`Lathe`), tubos (`Tube`), espelhamento simétrico e deformadores em build-time. Ideal para armas, estruturas, veículos, props e prototipagem instantânea via LLM.
2. **Importação Universal de `.GLB` (Padrão-Ouro Web):** Usuários podem baixar modelos gratuitos (ex.: Quaternius, Poly Pizza, Kenney, Sketchfab CC0/CC-BY) ou exportar do Blender e subir um único arquivo `.GLB` (que já embute malha, texturas PBR, rig e animações).

> **Efeito Rede:** Todo `.GLB` importado entra no catálogo do Supabase e passa a servir como **base forkeável para a IA e outros usuários** (ex.: pegar um Orc `.GLB` importado, aplicar tint de gelo, escalar para `1.4x` e acoplar um martelo procedural no `hand_right_socket`).

## 2. Pipeline de Auto-Normalização de `.GLB` ("Subiu -> Já Joga")
Para que o usuário não precise configurar nada no Blender, ao importar um `.GLB` a engine executa automaticamente:
1. **Validação de Orçamento Mobile:** Checa peso do arquivo (ex.: limite configurável 5–10 MB), contagem de triângulos e suporte a compressão Draco/Meshopt.
2. **Normalização Espacial:** Mede `Box3`, ajusta a escala para a altura padrão da categoria (ex.: `1.8m` humanoide), posiciona a base exatamente em `Y = 0` e alinha a frente para `+Z`.
3. **Detecção de Esqueleto e Sockets:** Inspeciona ossos existentes (ex.: `mixamorigRightHand`, `Hand.R`, `Head`) e mapeia automaticamente para sockets padrão (`hand_right_socket`, `hand_left_socket`, `back_socket`, `head_socket`, `thruster_left/right`).
4. **Mapeamento Semântico de Animações:** Lê os `AnimationClips` embutidos (ex.: `Idle_01`, `Run`, `Sword_Slash`) e mapeia via heurística + IA para a state machine da engine (`idle`, `walk`, `run`, `primary_attack`, `hit_react`, `death`).
5. **Envelopamento + Thumbnail + Indexação:** Renderiza miniatura offscreen, gera tags/embedding semântico e salva no `BlueprintRegistry` + Supabase Storage (respeitando metadados de licença CC0/CC-BY).

## 3. Rigging, Sockets e Animação
- **Presets de Rig Padronizados:** `humanoid_v1`, `quadruped_v1`, `winged_v1`, `mech_v1`, `vehicle_wheel_v1`, `spaceship_hardpoints_v1`.
- **Skinning Pragmático:** Para modelos procedurais gerados por LLM, priorizar **Rig Hierárquico por Segmentos** (peças parentadas nos bones — estilizado, leve e imune a deformações quebradas). Para `.GLB` importados, usar o `SkinnedMesh` nativo.
- **Camadas Aditivas em Runtime:** Respiração, inclinação em curva (*banking*), recoil de impacto e *Look-At* na cabeça para dar vida a qualquer modelo.
- **Notifiers via Signals:** Keyframes de animação emitem eventos no `SignalBus` (ex.: `attackHitboxWindowOpened`, `footstepLanded`), mantendo visual e combate desacoplados.

## 4. Pipeline Gráfico de Alta Qualidade (WebGPU + TSL + Fallback WebGL2)
- **Renderizador:** Three.js r187+ com `WebGPURenderer` e TSL (compila para WGSL em WebGPU e transpila para GLSL em WebGL2).
- **Iluminação Dinâmica + IBL Procedural:**
  - `LightPool` com *priority culling* (limite de 4–6 luzes com sombra simultâneas próximas à câmera).
  - IBL procedural via `PMREMGenerator` (céu dinâmico, pôr do sol, caverna, espaço sideral) garantindo reflexos metálicos ricos sem baixar HDRIs pesados.
  - Neblina atmosférica vinculada ao bioma/dimensão, interpolada suavemente (`lerp`).
- **Pós-Processamento Modular (`PostProcessState`):**
  - Tone Mapping ACES/AgX (sempre ativo).
  - Bloom seletivo para runas, lâminas energizadas, magia e propulsores.
  - Color Grading / vinheta por bioma e SSAO/GTAO escalável por tier de hardware.
- **Materiais PBR Seguros para IA:**
  - Nível 1: `PbrMaterialSpec` declarativo (`albedo`, `metalness`, `roughness`, `emissive`, `clearcoat`, `fresnelRim`, `wearEdge`).
  - Nível 2: `MaterialGraph` JSON restrito a uma **whitelist fechada de nós TSL** (nunca GLSL/WGSL arbitrário).

## 5. Orçamento por Tier (Mobile-First)
- **Mobile / WebGL2:** 80–120 draw calls, 1–2 luzes com sombra (512–1024px), ACES + Bloom leve.
- **Desktop Padrão / WebGPU:** 200–500+ draw calls, 3–6 luzes com sombra (1024–2048px), ACES + Bloom + Grading + SSAO/GTAO.
- **Regras Anti-Stutter:** Usar `InstancedMesh`/`BatchedMesh` para entidades e props repetidos, `compileAsync` antes de exibir cenas, cache de geometrias/materiais por hash do blueprint e **zero** mutação estrutural de grafo TSL via ECS em runtime (apenas uniforms/buffers).