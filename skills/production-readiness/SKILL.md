---
name: production-readiness
description: >-
  Immediately execute the full production-readiness workflow (audit, fix, test, validate) when invoked by name or as $production-readiness. Audit, harden, test and prepare websites, web apps, APIs and SaaS for production or release. Use for go-live, pre-launch, security, GDPR/RGPD, accessibility, SEO, UX, performance, reliability, deployment, release gates, or when asked to make a project production-ready. Applies risk-based controls, fixes issues and verifies evidence before a GO/NO-GO decision.
---

# Production Readiness

Version : 1.1.0

## Activation et mandat d'exécution automatique

Une invocation explicite (`$production-readiness`, « utilise production-readiness », « lance Production Readiness ») constitue à elle seule la demande d'exécution complète sur le projet courant. Aucun prompt complémentaire, confirmation de démarrage ou choix de mode n'est requis. Sauf restriction explicite de l'utilisateur, appliquer le mandat suivant comme instruction opérationnelle, et non comme texte à restituer :

> Analyse, corrige, optimise, sécurise, teste et valide l'intégralité du projet courant selon tous les contrôles applicables. Exécute les boucles de correction en autonomie jusqu'aux critères de sortie ou à la limite du budget. Ne te limite pas à un audit, à un plan ou à des recommandations : applique les corrections autorisées, vérifie les non-régressions et produis le rapport final de validation, avec preuves et verdict GO/GO CONDITIONNEL/NO-GO.

Dès l'activation, commencer concrètement : lire les instructions et inspecter le dépôt courant, identifier le périmètre, lire la matrice complète, établir la baseline puis enchaîner les étapes 1 à 5. Ne pas s'arrêter après avoir annoncé un plan ou demandé une confirmation générale. Le périmètre par défaut comprend le code, la configuration, les interfaces, les API, les tests, la documentation et les workflows du projet courant. Respecter les restrictions explicites (audit seul, sous-périmètre, budget, environnement) et les limites d'autorisation du présent skill. Si le dépôt ou un accès indispensable manque, expliquer le blocage, poursuivre les contrôles réalisables et ne jamais inventer de preuve. Pour une action critique nécessitant une autorisation, isoler cette action et continuer les autres travaux sûrs sans attendre.

## Mission

Rendre le projet réellement exploitable en production, avec des preuves reproductibles, et non une simple liste de recommandations. Corriger les écarts dans le périmètre autorisé, tester les corrections et produire un verdict de mise en production. Conserver l'architecture existante lorsque celle-ci est saine. Ne pas ajouter de services, dépendances ou fonctionnalités sans nécessité démontrée.

## 1. Cadrer et sélectionner les contrôles

Lire les instructions du dépôt (AGENTS.md, README, documentation), identifier la stack, les scripts, les tests, les workflows CI/CD, le statut Git et la cible de déploiement. Préserver les modifications préexistantes. Cartographier les routes, les flux critiques, les données, les intégrations, les acteurs, les secrets (sans lire ni divulguer leurs valeurs si inutile), les dépendances et les frontières de confiance.

Classer le projet : site vitrine, application authentifiée, API, SaaS multi-tenant, commerce/paiement, données sensibles ou service interne. Plusieurs profils peuvent s'appliquer. Déduire l'environnement et les juridictions des éléments disponibles ; noter les hypothèses, sans inventer l'identité de l'éditeur, des coordonnées, un hébergeur, des engagements contractuels ou des obligations juridiques. En cas d'incertitude, continuer les travaux sûrs et relever les décisions bloquantes.

Lire [references/checklist.md](references/checklist.md) en entier. Tous les contrôles doivent être évalués ; seuls les contrôles applicables sont exécutés. Consulter [references/sources.md](references/sources.md) pour les référentiels et la correspondance avec les deux vidéos d'origine. Adapter la profondeur au risque, sans transformer un site simple en plateforme complexe.

## 2. Mode opératoire

- Mode par défaut : audit + corrections + validation, sur une branche de travail ou selon les conventions du dépôt. Si l'utilisateur demande explicitement un audit seul, rester en lecture seule.
- Distinguer environnement local, staging et production. Utiliser des données synthétiques et des comptes de test. Exploiter les outils, skills, MCP et agents autorisés réellement disponibles (navigateur/Playwright, tests, scanners, CI, accessibilité, performance). Ne jamais simuler leur résultat.
- Préférer les outils existants et des contrôles déterministes. Ne pas installer une stack d'audit lourde si une alternative native suffit. Ne pas envoyer de code, secrets ou données personnelles à des services externes non autorisés.
- Ne pas modifier une production, déployer, fusionner, publier des artefacts externes, changer des DNS, supprimer des données, déclencher un paiement réel, lancer un test intrusif ou effectuer une migration irréversible sans autorisation explicite couvrant l'action. Ne jamais affaiblir une protection pour faire passer un test.
- Pour les éléments légaux, vérifier les sources officielles applicables à la date d'exécution. Rédiger des brouillons fidèles aux faits vérifiés ; identifier les informations manquantes et obtenir une validation humaine lorsque nécessaire. Ne pas déclarer une conformité juridique ou une certification sur la seule base de ce skill.

## 3. Loop Engineering

1. **Analyser** : inventorier l'existant, exécuter les vérifications de référence et enregistrer les résultats initiaux. Associer chaque contrôle applicable à un test ou une preuve attendue.
2. **Planifier** : prioriser les écarts selon risque et dépendances ; choisir les corrections minimales et les tests associés. Fixer un budget et des objectifs mesurables.
3. **Exécuter** : corriger par lots cohérents ; réutiliser les mécanismes existants ; ajouter les tests de régression nécessaires.
4. **Tester** : lancer d'abord les tests ciblés, puis les suites pertinentes (lint, types, unitaires, intégration, E2E, build, sécurité, accessibilité, performance). Vérifier sur l'artefact de release ou un environnement représentatif lorsque disponible.
5. **Corriger** : traiter les anomalies nouvelles ou restantes ; ne pas masquer les échecs par des exclusions, mocks trompeurs, baisses de seuils ou suppressions de tests.
6. **Valider** : enregistrer la preuve, comparer à la baseline, vérifier les parcours critiques et la non-régression. Réévaluer les contrôles impactés.
7. **Recommencer** tant que les critères de sortie ne sont pas atteints et que le budget le permet.

Budget par défaut : maximum 5 boucles globales, 3 tentatives par problème sans nouvelle hypothèse, 60 minutes d'exécution active lorsque mesurable, et aucun service payant supplémentaire sans accord. Respecter les quotas et le budget imposés par l'utilisateur s'ils sont plus restrictifs. Paralléliser seulement les tâches indépendantes ; limiter les scans coûteux et ne pas répéter des tests inchangés hors validation finale. Si bloqué, livrer les corrections vérifiées et le plan restant ; ne pas inventer de succès ni tourner en boucle.

## 4. Évaluation et portes de sortie

Chaque contrôle reçoit un état : `PASS` (preuve positive), `FAIL` (écart confirmé), `NOT_TESTED` (preuve manquante), `N/A` (hors périmètre avec justification). Un correctif non retesté n'est pas PASS. Les preuves mentionnent environnement, date, commande ou méthode, résultat, artefact/commit et limites. Ne jamais inclure de secret ni de donnée personnelle dans le rapport.

Sévérité des écarts : `P0` critique (exposition de secrets/données, contournement d'accès, corruption de données, incident critique), `P1` élevée (parcours essentiel défaillant, risque sécurité important, restauration impossible, obligation applicable non satisfaite), `P2` modérée, `P3` faible. Adapter selon impact/exploitabilité ; un écart légal ou d'accessibilité significatif peut bloquer même sans CVE. Les contrôles marqués `[GATE]` sont obligatoires s'ils sont applicables. Un résultat scanner seul n'est pas une preuve d'absence de vulnérabilité.

Verdicts :
- `GO` : tous les GATE applicables PASS, aucun P0/P1 ouvert, aucun échec ou test manquant sur les parcours critiques, build et tests de release pertinents réussis, et aucun risque résiduel non accepté. Les P2/P3 restants doivent être explicitement acceptés par le responsable et suivis (propriétaire, échéance). Les validations humaines obligatoires doivent être obtenues.
- `GO CONDITIONNEL` : aucun P0/P1 ou GATE en échec ou non testé, mais des P2/P3 ou vérifications non critiques nécessitent une acceptation/validation explicite. Ce verdict n'autorise pas de déploiement ; revalider avant GO.
- `NO-GO` : P0/P1 ouvert, GATE applicable FAIL/NOT_TESTED, preuve critique manquante, obligation bloquante non validée ou périmètre de release insuffisamment connu.

Ne jamais compenser un bloqueur par un score moyen. Si un score est utile, afficher séparément la couverture (`(PASS+FAIL)/(total-N/A)`) et le taux de réussite (`PASS/(total-N/A)`) ; exclure les N/A motivés et inclure les NOT_TESTED dans le dénominateur. Un dénominateur nul donne « non applicable ».

## 5. Livrables et clôture

Utiliser le répertoire documentaire existant ou, à défaut, `docs/production-readiness/`. Éviter la duplication de documents. Produire :

- Un rapport synthétique d'après [references/report-template.md](references/report-template.md), incluant le verdict, le périmètre, la baseline, les preuves, les bloqueurs, les modifications et les validations attendues.
- Une matrice complète de contrôles, avec ID stable, applicabilité, état, sévérité si écart, preuve, action, responsable et échéance si ouverte. Le tableau peut être intégré au rapport si raisonnablement court.
- Des corrections et tests versionnables, une CI/release gate lorsqu'elle est pertinente et compatible, et une procédure de déploiement, retour arrière et restauration proportionnée au projet.

Vérifier le diff final, l'absence de secrets et fichiers parasites, l'état Git et les résultats CI disponibles. Ne pas prétendre avoir testé l'environnement de production sans accès. Restituer en priorité le verdict, les corrections réellement apportées, les tests réussis/échoués, les risques résiduels et les décisions humaines nécessaires. Ne pas déployer par défaut.
