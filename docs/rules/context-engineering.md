# Context Engineering, Token Optimization & Loop Engineering

> **Source unique de vérité** : `agent-commons` (`docs/rules/context-engineering.md`).
> Les clients locaux (`~/.codex/AGENTS.md`, `~/.claude/CLAUDE.md`, `~/.gemini/GEMINI.md`)
> doivent référencer cette source sans dupliquer ce contenu.

## 1. Divulgation progressive (Progressive Disclosure)

1. **Catalogue maîtrisé** : exposer <= 25 skills en profil `frugal` par défaut (via `agent-commons profiles` et `catalog/mission-profiles.json`). Ne jamais lier 200+ skills en permanence dans Codex.
2. **Routage à la demande** : utiliser `agent-commons skills route "<tâche>"` (métadonnées seules) puis `agent-commons skills load <id>` uniquement si nécessaire.
3. **Symboles avant fichiers** : privilégier `serena` (`get_symbols_overview`, `find_symbol`, `find_referencing_symbols`) ou `xerj` (`xerj_def`, `xerj_search`) avant toute lecture de fichier.
4. **Recherches ciblées** : exclure `node_modules`, `.next`, `dist`, `build`, `.cache`, `coverage`, `.git`, `.serena`. Jamais de scan récursif large sans filtre.
5. **Sorties de commandes bornées** : filtrer (`Select-Object -First/Last`, `Select-String`) ou rediriger les logs volumineux vers un fichier hors contexte. Dans Codex, maintenir `tool_output_token_limit = 4000`.
6. **Traitements volumineux hors contexte** : exécuter les analyses de masse (logs, JSONL, audits de dépôt) via script local Python/Node et n'ingérer que le résumé structuré.

## 2. Mémoire & Prompt Caching

- **Mémoire retenue** : **XERJ** (`http://127.0.0.1:9200`) pour les décisions durables (`namespace: proj_<slug>`) et les handoffs courts (`sess_<slug>`).
- **Anti-injection répétitive** :
  - Injecter le handoff **une seule fois** au `SessionStart`.
  - **Interdire** le `hook-recall` automatique sur `UserPromptSubmit` (évite 2 KB/tour de bloat et protège le prompt caching).
  - Appeler `xerj_memory_recall` uniquement sur demande ou début de tâche complexe.
- **Compaction maîtrisée** :
  - Dans Codex : `model_auto_compact_token_limit = 64000` (à ajuster selon les mesures `agent-commons metrics`).
  - Éviter les compactions prématurées (< 32k) qui cassent le prompt cache, et les contextes non bornés (> 150k) qui font exploser le coût par tour.
- **Zéro secret** : ne jamais mémoriser, logger ou committer un token, mot de passe ou identifiant.

## 3. Loop Engineering maîtrisé

Cycle nominal :

```text
Analyser -> Planifier -> Implémenter -> Tester -> Corriger -> Valider
```

Règles anti-boucle :
- Travailler par **lots fonctionnels cohérents** (éviter 1 outil = 1 micro-changement sur 30 tours).
- **Ne pas relancer** une validation déjà réussie (typecheck, lint, test, build) si aucun fichier concerné n'a changé.
- **Seuil d'échec (3 essais max)** : après 2–3 tentatives échouées sur la même erreur, arrêter, diagnostiquer la cause racine et changer de stratégie.
- **Monothread par défaut** : désactiver les sous-agents par défaut dans Codex (`[agents] enabled = false`, `multi_agent = false`, `multi_agent_v2 = false`). Ne déléguer que pour des tâches réellement indépendantes et parallélisables.
- **Qualité non négociable** : ne jamais sacrifier sécurité, sandbox, tests ou fiabilité pour économiser des tokens.

## 4. Évaluation objective de la stack

| Composant | Statut | Rôle retenu |
|---|---|---|
| **XERJ** | **Conserver (optimisé)** | Mémoire persistante cross-agents + recherche code/définitions. Hooks : `SessionStart` + `Stop` uniquement (pas `UserPromptSubmit`). |
| **Serena** | **Conserver** | Navigation AST/LSP ciblée (`find_symbol`, `get_symbols_overview`). |
| **SentinelBrain** | **Conserver (réintégré)** | MCP corpus/RAG privé & état plateforme LAN (`sentinelbrain-*`). Différé nativement par Codex (surcoût statique ~0 token) ; complémentaire à XERJ et `agent-commons`. |
| **Caveman** | **Conserver (directive compacte)** | Le hook `codex-sessionstart.js` injectait **4 550 car. (~1 138 tokens)** par session. Remplacé par une directive compacte (~240 car. / ~60 tokens) dans `AGENTS.md` (-95 % de coût d'injection, mêmes économies en sortie). |
| **Context Mode** | **Désactiver / archiver** | Binaire absent du PATH ; ses 6 hooks et son MCP échouaient à chaque tour. Redondant avec XERJ + Serena. |
| **TokenEconomizer** | **Désactiver** | 5 hooks Python redondants avec XERJ + limites natives Codex ; modifiait silencieusement `.codex/config.toml` locaux. |
| **RTK** | **Non installé** | Inutile face à `tool_output_token_limit` natif + filtrage PowerShell/script. |

## 5. Configurations de référence par agent

- **Codex Desktop / CLI** (`~/.codex/config.toml`) :
  - `model = "gpt-6.1-terra"`, `model_reasoning_effort = "medium"`, `service_tier = "default"`
  - `model_auto_compact_token_limit = 64000`, `tool_output_token_limit = 4000`, `project_doc_max_bytes = 16384`
  - `[agents] enabled = false`, `[features] fast_mode = false`, `ultrafast_mode = false`, `multi_agent = false`, `multi_agent_v2 = false`
  - `[skills] max_context_tokens = 2000` + profil `frugal` appliqué via `agent-commons profile-apply frugal` (génère `[[skills.config]]` pour masquer les skills hors profil de `~/.agents/skills` sans rien supprimer).
  - MCP actifs par défaut : `serena`, `xerj`, `sentinelbrain` (et `node_repl` bundled Desktop). Spécialisés (`github`, `MCP_DOCKER`, `playwright`, `filesystem`, `fetch`, `context-mode`) désactivés par défaut et réactivables via `agent-commons profile-apply <coding|web-qa|infra-ops|research>`.
  - Persistance sync : `~/.agents/mcp.json` conserve `agents.codex.enabled = false` pour `filesystem`, `fetch`, `playwright`, `git` afin qu'`agent-commons sync` ne réactive pas ces MCP dans Codex.
  - Ne jamais remplacer manuellement les binaires MSIX Desktop ni affaiblir `sandbox_mode = "workspace-write"` ou `approval_policy = "on-request"`.
- **Claude Code** (`~/.claude/settings.json` + `CLAUDE.md`) :
  - Conserver `CLAUDE.md` concis pointant vers `agent-commons`.
  - Désactiver `tokeneconomizer@tokeneconomizer` et `context-mode@context-mode` ; retirer `hook-recall` sur `UserPromptSubmit`.
- **Gemini CLI** (`~/.gemini/settings.json` + `GEMINI.md`) :
  - Retirer le MCP cassé `context-mode` ; conserver `xerj` et `serena` ; activer les autres MCP par profil.
- **Antigravity** :
  - Conserver les règles globales courtes, utiliser les outils MCP en chargement lazy et privilégier les recherches ciblées.

## 6. Mesure & Audit

```bash
# Appliquer ou changer de profil de mission (backup automatique)
agent-commons profile-apply frugal
agent-commons profile-apply coding --dry-run

# Analyser les sessions Codex locales (sans double comptage, zéro appel LLM)
agent-commons metrics
agent-commons metrics --since 2026-12-06 --json

# Auditer la conformité gouvernance & détecter les régressions/doublons/surcharges projet
agent-commons audit-tokens --projects-root A:\PROJETS

# Suivi local quotas + mesure statique Desktop + benchmark reproductible (voir docs/BENCHMARK.md)
powershell -ExecutionPolicy Bypass -File scripts\benchmark-codex.ps1 -Status -PromptInput
```
