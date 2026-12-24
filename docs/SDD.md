# Spécifications et SDD

Module natif **optionnel** de Spec-Driven Development : cadrer un changement, relier exigences, tâches et contrôles, garder des preuves, préparer une passation. Tout reste dans le dossier du projet. Aucun réseau, aucun modèle appelé, aucun lien obligatoire avec le moteur de missions ou SentinelBrain.

*English: see the [short guide](#in-english) below; the complete reference is `agent-commons sdd --help`.*

## Quand l'utiliser

| Situation | Mode | Documents |
|:--|:--|:--|
| Question, correctif simple | aucun | aucun |
| Correctif isolé à tracer | `quick` | tâches, tests |
| Fonctionnalité significative | `standard` | PRD, TRD, tâches, tests |
| Nouveau produit, refonte, migration | `full` | les sept documents (+ parcours, UI/UX, schéma backend) |

## Parcours

Dans le projet à gérer (ou avec `--project <dossier>`) :

```bash
agent-commons sdd init --mode standard
agent-commons sdd spec new recuperation-compte
agent-commons sdd task add --spec recuperation-compte --title "Créer le point d'entrée" \
  --requirement FR-001 --acceptance AC-001 --test test --module src
agent-commons sdd brief --task T-001            # texte à donner à n'importe quel assistant
agent-commons sdd verify --task T-001           # aperçu ; --run exécute et enregistre la preuve
agent-commons sdd task set T-001 --status done  # refusé sans preuve à jour
agent-commons sdd audit
agent-commons sdd handoff --summary "Faits" --remaining "Prochaine étape"
```

Le même parcours est disponible dans `agent-commons web`, onglet **Specs / SDD** : ajouter le dossier du projet, choisir le niveau, éditer les documents, suivre les tâches, lancer audits et contrôles, générer un brief. « Préparer dans Mission Control » remplit le formulaire de mission existant, sans rien mettre en file.

Pour que les assistants connaissent la méthode : `agent-commons catalog install spec-driven-development --yes`, puis une synchronisation normale. Le skill figure aussi dans le pack Claude `agent-commons-dev`.

## Fichiers

| Emplacement | Contenu | Git |
|:--|:--|:--|
| `specs/<id>/` | Documents Markdown et manifeste `sentinel.json` (nom conservé pour la compatibilité) | oui |
| `.agent-commons/sdd/` | `config.json`, `tasks.json` (registre des tâches), `state.json` (passations), `reviews/` | oui |
| `.agent-commons/sdd/audits/`, `validations/`, `logs/`, `*.log` | Rapports, sorties des contrôles, journaux | **non** (ignorés, conservés sur le disque) |
| `.agent-commons/sdd/integrity.key` | Clé locale qui signe les preuves | **jamais** (ignorée) |
| `~/.agents/sdd-projects.json` | Projets ouverts dans le Skill Hub | hors projet |
| `~/.agents/backups/sdd/` | Sauvegardes vérifiées (`agent-commons sdd backup`, migration) ; elles contiennent la clé | hors projet |

`agent-commons restore` ne concerne que les agents. Pour restaurer un projet, copier les fichiers de la sauvegarde dans `.agent-commons/sdd/`, sans `backup.json` : les preuves signées restent vérifiables.

Ces exclusions sont écrites dans `.agent-commons/sdd/.gitignore` par `init` et `migrate`. Un projet créé avant ce réglage garde son fichier : y ajouter `audits/`, `validations/`, `logs/` et `*.log`, puis, si ces dossiers étaient déjà suivis, les retirer de Git sans les effacer du disque :

```bash
git rm -r --cached --ignore-unmatch .agent-commons/sdd/audits .agent-commons/sdd/validations
```

L'historique Git déjà publié n'est pas réécrit par cette commande.

Aucune purge n'est automatique : audits et validations s'accumulent sur le disque (un audit identique au précédent n'est pas réécrit). Les fichiers de plus de 8 Mo et les documents de plus de 128 Ko sont refusés. Un fichier illisible ou d'un format inconnu est refusé, jamais réécrit.

## Preuves et limites

- `verify` n'exécute rien sans `--run`. Il lance uniquement les scripts `lint`, `typecheck`, `test`, `build` de `package.json`, ou l'audit de production du gestionnaire. Ces scripts sont le code du projet et s'exécutent **sans sandbox**. Les autres écosystèmes (Python, Go, PowerShell…) nécessitent un script `package.json` d'appel pour produire une preuve.
- Une preuve vaut pour l'état exact des fichiers. Après une modification, l'audit la signale comme périmée (alerte) ; une tâche terminée sans aucune preuve vérifiée reste une erreur.
- La signature détecte une altération, pas un utilisateur local malveillant qui possède la clé.
- Les preuves sont propres à la machine. Dans un autre clone ou en CI, une tâche terminée apparaît sans preuve (`missing-evidence`) : relancer `agent-commons sdd verify --task T-001 --run`. Des preuves copiées sans la clé apparaissent « non vérifiables ».
- Secrets connus, valeurs d'environnement sensibles et chemins locaux sont retirés des sorties enregistrées. Relire tout de même avant de publier un dépôt.
- Des contrôles réussis ne valent pas approbation humaine. Une approbation est une déclaration : son auteur n'est pas authentifié.

## Migrer depuis Sentinel SDD

```bash
agent-commons sdd projects import          # liste les projets connus de l'ancien outil (--yes pour les ajouter)
cd mon-projet
agent-commons sdd migrate                  # aperçu, n'écrit rien
agent-commons sdd migrate --yes            # sauvegarde, copie, vérifie
agent-commons sdd audit
```

- Repris : configuration, tâches, passations, audits, revues, validations et clé d'intégrité. Les preuves signées par Sentinel SDD restent vérifiables.
- `.sentinel-sdd/` et `specs/` ne sont pas modifiés. Retour arrière : supprimer `.agent-commons/sdd/`.
- Relancer la commande est sans effet. Si l'ancien CLI modifie `.sentinel-sdd/` après coup, la divergence est signalée et rien n'est fusionné.
- Non repris : rôles, adaptateurs et skill générés dans chaque projet, remplacés par le skill partagé. Les copies personnalisées restent dans la sauvegarde.
- `AGENTS.md`, `CLAUDE.md` et les anciens skills de projet sont signalés, jamais modifiés.

| Sentinel SDD | Agent Commons |
|:--|:--|
| `sdd gui` | `agent-commons web` |
| `sdd spec update-doc` | `sdd spec save` |
| `sdd task set-status`, `set-priority`, `set-dependencies` | `sdd task set` |
| `sdd validate`, `sdd audit` | `sdd audit` (`--dry-run` pour ne rien enregistrer) |
| `sdd work guide`, `sdd work brief` | `sdd status`, `sdd brief` |
| `sdd approval record` | `sdd approve` |
| `sdd context snapshot` | `sdd handoff` |
| `sdd skills install`, `--native-adapters` | `catalog install spec-driven-development`, puis `sync` |
| `sdd doctor`, `sdd upgrade`, `sdd uninstall` | `sdd doctor`, `sdd migrate`, suppression manuelle |

### Désinstaller l'ancien outil

Une fois **tous** les projets migrés et audités :

1. `agent-commons sdd doctor` liste ce qui reste sur la machine, sans rien supprimer.
2. `npm uninstall -g sentinel-sdd`
3. Supprimer les dossiers signalés : skills `sentinel-sdd` des assistants et `~/.sentinel-sdd/`.
4. Dans chaque projet, retirer les mentions de Sentinel SDD des fichiers d'instructions et adapter les scripts, tâches planifiées ou workflows qui appellent `sdd` ou `sentinel-sdd`.
5. Supprimer `.sentinel-sdd/` quand la sauvegarde n'est plus utile.

## In English

Optional, local Spec-Driven Development: requirements, linked tasks, deterministic audits and signed evidence, in the project folder. No network, no model call, no required provider. Skip it for questions and simple fixes; use `quick` for an isolated change, `standard` for a feature, `full` for a new product, redesign or migration.

```bash
agent-commons sdd init --mode standard
agent-commons sdd spec new account-recovery
agent-commons sdd task add --spec account-recovery --title "Create the recovery endpoint" \
  --requirement FR-001 --acceptance AC-001 --test test --module src
agent-commons sdd verify --task T-001           # preview; --run executes the project scripts, without a sandbox
agent-commons sdd task set T-001 --status done  # refused without current evidence
agent-commons sdd audit
```

- **In Git:** `specs/`, and `config.json`, `tasks.json`, `state.json`, `reviews/` under `.agent-commons/sdd/`.
- **Local only:** `integrity.key`, `audits/`, `validations/`, `logs/`, `*.log`. In another clone, run the checks again.
- Passing checks never amount to human approval.
- From Sentinel SDD: `agent-commons sdd migrate` previews, `--yes` backs up and copies. The former folder is left untouched.
