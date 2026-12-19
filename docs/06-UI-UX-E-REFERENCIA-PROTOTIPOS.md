---
id: doc-06-ui-ux-prototipos
title: 06 — Diretrizes de UI/UX e Síntese dos Protótipos (Inspiração)
version: 2.2.0
status: active
links:
  - docs/01-VISAO-E-ARQUITETURA.md
  - docs/02-ASSETS-GLB-E-PIPELINE-GRAFICO.md
  - docs/08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md
---

# 06 — Diretrizes de UI/UX e Síntese dos Protótipos (Inspiração)

## 1. Diretrizes de Experiência (Mobile-First + Desktop)
- **Estética:** Dark mode limpo e contemporâneo, acentos em azul cobalto e teal (`#1D4ED8`, `#025C75`), superfícies translúcidas (*glassmorphism*), baixa densidade textual e foco absoluto no mundo 3D.
- **Zero Fricção (Menos Cliques Possível):** Ao abrir a plataforma, o usuário já cai em um **Hub de Comunidade vivo** com 3 caminhos imediatos:
  1. **Jogar Agora (1 clique):** Entrar imediatamente em mundos prontos criados por outros usuários ou gerados proativamente pela própria plataforma (solo ou multiplayer).
  2. **Forkar & Remixar:** Pegar qualquer mundo, cenário, player, item ou habilidade da comunidade, modificar o que quiser (por texto, voz ou Estúdio 3D) e jogar na hora.
  3. **Criar do Zero / Compor:** Iniciar um universo novo em linguagem natural, combinando criações inéditas com assets já existentes na comunidade.
- **Canvas Fullscreen + Botão de IA Sempre Acessível:** A cena 3D ocupa 100% da viewport; menus, catálogo e console da IA abrem como drawers/sheets leves sem poluir a tela.
- **Interação por Voz (Microfone Simples) + Texto + Anexos:**
  - Botão de **microfone** leve e direto (usando Web Speech API nativa do browser, sem pesar o bundle, com transcrição editável e fallback para texto) para o usuário falar com a IA enquanto joga (ex.: *"coloca um dragão de gelo aqui e cria um evento de 2 minutos"*).
  - Suporte integrado a anexos (imagens, arquivos `.GLB`/texto e URLs) no mesmo fluxo.
- **Geração em Background Sem Travar o Jogo:**
  - Quando a IA precisar de segundos para criar ou adaptar algo complexo (ex.: gerar um orc e um dragão), o jogo **nunca pausa nem exibe tela de loading bloqueante**.
  - O usuário continua jogando normalmente enquanto um indicador discreto (pill/badge de status no topo) mostra o progresso em segundo plano; ao concluir e validar, o elemento entra na cena suavemente no próximo frame seguro.
- **Controles Adaptativos:** Joystick virtual + botões ergonômicos de ação/embarque no touch; WASD + Mouse + atalhos no desktop.
- **3 Modos Fluidos:**
  1. **Modo Jogador:** HUD limpa, combate, exploração, veículos, posse de `Players` e multiplayer.
  2. **Modo Criador:** Console em linguagem natural (voz/texto/anexos), sugestões proativas da IA, upload `.GLB` de 1 clique e Hot-Reload ao vivo.
  3. **Modo Estúdio / Observador:** Pedestal 3D (*Turntable*) para inspecionar, editar e **Forkar** assets, ou câmera livre para observar simulações autônomas.

## 2. Síntese dos Protótipos Anteriores (Inspiração — Não Engessar)
Antes deste handoff, construímos 3 protótipos HTML interativos (`v1`, `v2`, `v3`) para validar a visão. O Antigravity **não deve copiar esse código literalmente**, mas pode se inspirar no que funcionou muito bem:

1. **Onboarding Instantâneo (Pacotes de 1 Clique):**
   - Evitar "tela vazia intimidadora": oferecer experiências prontas para dar Play na hora (*Guerra no Vale das Montanhas* com pelotões e Dragão Alado, *Circuito Neon Alpine* de corrida 3D, *Santuário Celestial*, *Escaramuça Orbital* e *Batalha Naval*).
2. **Estúdio 3D & Fork Visual:**
   - Pedestal iluminado giratório para customizar armadura/material, arma, aura elemental, escala e testar animações — clicando em **Forkar** para salvar imediatamente no `BlueprintRegistry` e usar em qualquer cena.
3. **Mundo Aberto Sandbox Contínuo (Terra + Mar + Espaço):**
   - Provar na prática o poder da modularidade: começar a pé com um Cavaleiro, enfrentar Orcs e um Dragão, embarcar num Navio no porto para batalha naval, dirigir um Carro ou decolar numa Nave Estelar atravessando a atmosfera até um dogfight orbital.
4. **Reações Elementais Emergentes:**
   - Regras simples combinadas gerando surpresa (Fogo + Água → *Vapor Explosivo*; Raio + Água → *Eletrocução*; Gelo + Impacto Pesado → *Estilhaçar*).
5. **IA Live (Hot-Reload) + Telemetria Transparente:**
   - Comandos ao vivo (mudar clima, invocar chefe, encantar arma) sem reiniciar o jogo, junto a um painel opcional de **Telemetria** exibindo as probabilidades do **Tier 2 Utility AI** e o log do **`SignalBus`**.