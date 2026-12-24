# Agent Commons — reprise opérationnelle

## Harmonisation Codex — travail local du 19 décembre 2026

- Copie isolée basée sur `main` `24330be45e09a36980b74dbd6c84ee81fac79000`. La copie SentinelBrain associée est `codex-sentinelbrain-harmonisation`, base `cb112505ed472fe881ff870d86ae30ad5792d3e3`. Les changements sont préparés pour revue en PR, sans fusion ni déploiement.
- Le marqueur `~/.codex/agent-commons-no-sync` protège Codex contre la synchronisation MCP et skills, y compris avec `--force` et `--adopt` ; les autres assistants conservent leur comportement. Les skills déjà présents dans le dossier partagé `~/.agents/skills` restent visibles pour Codex.
- Sur DEV01, copie isolée sans accès réseau pour l'exécution : typecheck, 328 tests réussis (2 ignorés), contrôles du catalogue et de la marketplace, et `npm pack --dry-run` réussis ; `npm ci` et audit haut niveau réussis (0 vulnérabilité). Les workflows CI distants ne sont pas exécutés pour ces modifications locales.
- WINDEV01 : clé ED25519 confirmée indépendamment par le propriétaire, accès `sentineldev` non administrateur confirmé. L'accès réseau de ce compte à COMPUTE01:22 et Proxmox:443 reste ouvert ; ne pas y exécuter de code tiers avant correction et nouvelle vérification du cloisonnement.
- Suite : revoir les deux PR et leurs CI ; fusion et déploiement nécessitent une autorisation distincte. Le profil n'est pas appliqué sur les postes ; les anciennes versions d'Agent Commons ne reconnaissent pas le marqueur.

**État de référence : 12 décembre 2026.** Vérifier les commits, PR et workflows **en direct** avant toute modification ; aucun SHA de ce fichier ne remplace GitHub.

## État prouvé

- Dépôt [neosoda/agent-commons](https://github.com/neosoda/agent-commons), branche `main`.
- Release cible : `v0.6.2` (`package.json` et `package-lock.json` alignés sur `0.6.2`, `main` contient les **248 / 253 skills** hors ligne depuis la PR #142 `c058b55`). La publication npm via `.github/workflows/publish.yml` reste conditionnée au bootstrap OIDC Trusted Publisher + variable `NPM_PUBLISH_ENABLED=true`.
- `main` est protégé par un ruleset : **11 contrôles requis** (6 tests OS/Node, 3 XERJ réels, Chromium, Windows portable) sur une branche à jour avec `main`. L'auto-merge GitHub est désactivé : fusionner à la main avec `gh pr merge --squash --match-head-commit <sha>`.
- 21 environnements IA reconnus, 254 skills et 11 MCP **référencés** (dont 13 compétences optionnelles 100x Engineer v0.1.1, XERJ et Sellbird) ; référencé ≠ installé ≠ opérationnel.
- **Bibliothèque autonome hors ligne (`catalog/bundled-skills.json`) :** **248 / 253 skills** physiquement intégrés sous `skills/` avec provenance épinglée, licence vérifiée et empreintes blob SHA-1 validées par le moteur `src/library/ingest.ts` (`GitRunner.withStream`, récupération mutualisée par `(repository, ref)`, `GIT_NO_LAZY_FETCH=1`, vidange EOF tar, support `installPaths`/`entrypoint`). **5 exceptions documentées :** `lemo-opuscar` (`LEGAL_LICENSE` : `CC-BY-NC-4.0`, redistribution commerciale non autorisée), `agent-cost-report` (`SECRET_DETECTED` : fixture de test `sk-or-...`), `video-shotcraft` (`SYMLINK_UNSUPPORTED` : lien symbolique `workbench/demosrc`), `3dviz-pro-max` (`OVERSIZED` : 805 fichiers / `.glb`), `brag` (`OVERSIZED` : 15,82 Mo / `.mp3`).
- Gestion/synchronisation skills et MCP, snapshots, Extension Manager (incluant CLI/skills 100x Engineer avec profils `lite`/`standard`/`deep` et garde-fous SHA-256) et Skill Hub local. Runtime de missions local **expérimental** : correctif Windows 8.3 (PR #117), outils MCP autorisés un par un (environnement par liste blanche), plan/checkpoints, interruption d'outil sur perte de bail/pause/annulation, mémoire SQLite FTS5, file/worker avec état et preuves 100x visibles dans Mission Control, drain de maintenance transactionnel, avis CLI consultatifs.

- Skill original `production-readiness` v1.1 : 93 contrôles, catalogue épinglé, installation/synchronisation explicites ; aucun nouveau moteur, aucun déploiement implicite. La recette sur un projet réel reste à effectuer.

- Marketplace Claude native : six packs optionnels, sélection initiale de 52 skills embarqués, générés depuis le catalogue ; XERJ local préinstallé uniquement dans le pack MCP. Contrôle de dérive `npm run marketplace:check` ; recette réelle Claude Code/Cowork et handshake MCP non attestés. [Guide](docs/CLAUDE_MARKETPLACE.md).

- Module SDD natif optionnel (`src/sdd/`, `agent-commons sdd`, onglet Specs / SDD, skill `spec-driven-development`) : reprend Sentinel SDD, avec migration prévisualisée. [Guide](docs/SDD.md). À faire par l'opérateur : migrer les projets existants avant de supprimer l'ancien dépôt.

- Maintenance : Dependabot cible uniquement les dépendances propres au dépôt et les GitHub Actions. Les dépendances embarquées sous `skills/` et `plugins/` sont mises à jour par réingestion amont épinglée, pas par modification directe des snapshots.

## Validation et limites

La CI et les tests simulés ne prouvent **pas** une recette complète Windows 11 + LM Studio + RTX 5070 Ti ni l'exécution d'une relecture par un second modèle payant réel. Sur branche `feat/100x-engineer-integration` : tests locaux et recette isolée `100x-engineer-skill-0.1.1.tgz` passés sur Windows 11 (Node v24.22.2) ; Linux/macOS et `web-visual-smoke` Chromium restent à valider par la CI GitHub de la PR. Pas de sandbox OS forte : une mission avec `--allow-write` **et** `--allow-tests` peut exécuter du code arbitraire (voir [SECURITY](SECURITY.md)). L'archive Windows portable reste **non signée** (SmartScreen, NVDA et VoiceOver non certifiés). Pas de délégation multi-agent mutante, pas d'interface LAN authentifiée. Aucun déploiement AGENTS01/SentinelBrain n'est attesté par ce dépôt, même si des PR (#121, #122) préparent ce déploiement.

**Sources de vérité :** [CAPABILITIES](docs/CAPABILITIES.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [AGENT_RUNTIME](docs/AGENT_RUNTIME.md) · [SKILLS_AND_MCP](docs/SKILLS_AND_MCP.md) · [SECURITY](SECURITY.md) · [DECISIONS](docs/DECISIONS.md) · [ROADMAP](docs/ROADMAP.md). Guides des intégrations optionnelles : [100x Engineer](docs/100X_ENGINEER.md), [XERJ](docs/XERJ.md), [Sellbird](docs/SELLBIRD.md), [Claude SEO](docs/CLAUDE_SEO.md), [Uizze gratuit](docs/UIZZE.md), [Emil et Impeccable](docs/FREE_DESIGN_SKILLS.md), [Scroll World local](skills/scroll-world/SKILL.md).

## Prochaine action concrète

Recréer la release `v0.6.2` après fusion de l'alignement de version pour déclencher `release-assets.yml` et attacher `AgentCommons-win-x64-portable.zip` + `.sha256` ; pour npm, configurer le Trusted Publisher OIDC sur npmjs.com et activer la variable GitHub `NPM_PUBLISH_ENABLED=true`.

## Reprise rapide pour un agent neuf

1. Lire `AGENTS.md` puis ce handoff.
2. Examiner `git status`, `main`, les PR ouvertes et leurs contrôles sur le SHA exact.
3. Ouvrir **uniquement** le document spécialisé utile au changement.
4. Travailler sur une branche dédiée, lancer les validations locales, attendre les 11 contrôles requis, fusionner, recontrôler `main`, puis mettre à jour ce handoff si l'état change.

**Historique :** [versions antérieures via Git](docs/archive/INDEX.md), [CHANGELOG](CHANGELOG.md), [releases](docs/releases/) et l'historique des PR GitHub.
