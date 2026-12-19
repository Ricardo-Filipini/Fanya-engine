---
id: doc-05-backend-supabase-openrouter
title: 05 — Backend (Supabase) e Roteamento de IA (OpenRouter)
version: 2.2.0
status: active
links:
  - docs/01-VISAO-E-ARQUITETURA.md
  - docs/03-REGRAS-DECISAO-E-MULTIPLAYER.md
  - docs/04-ORQUESTRACAO-HARNESS-SKILLS-RSI.md
  - docs/08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md
---

# 05 — Backend (Supabase) e Roteamento de IA (OpenRouter)

## 1. Supabase como Espinha Dorsal da Plataforma
O Antigravity pode provisionar e gerenciar o banco, RLS, Storage e Edge Functions diretamente pelo plugin do Supabase.

### 1.1 Autenticação
- **Google OAuth** como login principal (1 clique no mobile e desktop).
- **Modo Visitante / Sandbox Local** opcional para experimentar instantaneamente antes de salvar ou publicar.

### 1.2 Modelo de Dados Conceitual (PostgreSQL + `pgvector`)
O Antigravity tem liberdade para refinar colunas, índices e RLS, preservando o alinhamento com a ontologia de 6 camadas (`docs/08-ONTOLOGIA-E-MODELO-DE-DOMINIO.md`):
- `profiles`: perfil básico do criador/jogador.
- `blueprints`: catálogo unificado e forkeável de todos os blocos da engine:
  - `kind`: `'scenario' | 'player' | 'item' | 'ability' | 'event' | 'rig' | 'animation' | 'decision_model' | 'visual_theme'`
  - `id`, `name`, `description`, `tags`, `world_id` (opcional, quando vinculado a um mundo específico), `parent_id` (árvore de **Fork**), `owner_id`, `visibility` (`public`/`private`), `payload_json`, `glb_storage_path`, `thumbnail_url`, `embedding vector`, `license`, `stats`.
- `worlds` (jogos/mundos jogáveis): entidade raiz contendo lore, física/regras globais, composição de referências a `blueprints` (cenários, players, itens, habilidades e eventos), configuração multiplayer e `parent_id` (para fork de mundos inteiros).
- `skills` e `okf_nodes`: base versionada do **Harness + RSI** (`slug`, `version`, `content_md`, `triggers`, `embedding`, `parent_id`, `quality_score`).
- `multiplayer_rooms`: salas ativas associadas a um `world_id`, host atual, mapeamento de usuários para `possessed_player_id`, capacidade e estado persistente resumido.
- `attachments`: metadados de imagens, arquivos e URLs anexados em sessões de criação multimodal.

### 1.3 Supabase Storage (Buckets)
- `glb-models`: arquivos `.GLB` validados e normalizados.
- `thumbnails`: prévias geradas automaticamente para navegação rápida no Hub e no catálogo.
- `user-attachments`: imagens e arquivos de referência multimodais.

### 1.4 Segurança (Row Level Security — RLS)
- Leitura pública para `blueprints`, `worlds` e `skills` marcados como `public`.
- Escrita restrita ao `owner_id`; qualquer outro usuário edita criando um **Fork** (`parent_id` apontando para o original).

## 2. Integração OpenRouter (Multi-Modelo & Segurança)
- **Proteção da Chave:** Em produção, rotear chamadas ao OpenRouter via **Supabase Edge Function** para nunca expor a API Key no bundle do cliente. Em dev local ou modo BYOK (*Bring Your Own Key*), permitir uso seguro via variável de ambiente.
- **Roteamento Inteligente por Papel:**
  - *Orquestrador & Planejamento:* modelo forte em raciocínio e tool-calling.
  - *Visão / Anexos Multimodais:* modelo com visão para analisar concept arts e prints.
  - *Subagentes / Fast-Path:* modelos rápidos e econômicos com **Structured Outputs (JSON Schema)**.
  - *Agente Validador:* modelo independente com contexto zerado focado em precisão e invariantes.
- **Guardrails Operacionais:**
  - Cache semântico por hash do pedido + contexto.
  - Fila assíncrona em background com feedback discreto na UI (sem pausar o jogo nem travar 60 FPS).
  - Limite de retries entre subagente e validador (máx. 2 ciclos antes de fallback seguro).