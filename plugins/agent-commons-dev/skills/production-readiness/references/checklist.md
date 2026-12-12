# Matrice de contrôles

Chaque ligne décrit le minimum à vérifier, adapter ou tester. `[GATE]` signifie bloquant lorsque applicable. Les autres contrôles peuvent également devenir bloquants selon la sévérité constatée. N/A exige une justification factuelle. Les preuves proposées sont des exemples, pas des résultats acquis.

## LEG — Conformité, confidentialité et droits

| ID | Contrôle et preuve attendue |
|---|---|
| LEG-01 | [GATE] Juridictions, public, secteur et statut de l'éditeur identifiés ; obligations applicables documentées avec sources officielles datées. |
| LEG-02 | [GATE] Mentions légales accessibles si requises ; identité, contact, hébergeur et autres mentions réelles et validées. |
| LEG-03 | [GATE] Information de confidentialité adaptée aux traitements réels : finalités, bases légales, destinataires, durées, droits, transferts et contact selon contexte. |
| LEG-04 | [GATE] CGU/CGV si pertinentes ou requises ; version, acceptation et accès vérifiés selon le service. |
| LEG-05 | [GATE] Vente/abonnement : prix, renouvellement, résiliation, rétractation, remboursements et garanties selon règles applicables ; parcours testé en sandbox. |
| LEG-06 | [GATE] Inventaire réel des cookies, SDK, stockage navigateur et traceurs ; finalité, durée, tiers et exemptions justifiés. |
| LEG-07 | [GATE] Si consentement requis : aucun traceur concerné avant choix ; refus aussi simple que l'accord, choix par finalité, retrait facile, preuve et conservation adaptée. Tester réseau/stockage avant choix, refus, accord et retrait. Aucun bandeau inutile si absence de traceur soumis à consentement et aucune autre obligation applicable. |
| LEG-08 | Politique cookies conforme à l'inventaire réel ; accès aux préférences lorsqu'elles existent. |
| LEG-09 | [GATE] Analytics et intégrations tierces (vidéos, cartes, widgets, polices) : base légale, transferts, contrats et déclenchement conformes au contexte ; vérifier les requêtes. Exemption de consentement démontrée, jamais présumée. |
| LEG-10 | [GATE] Minimisation : champs, télémétrie, journaux et exports limités ; rétention et suppression définies et testées selon contexte. |
| LEG-11 | [GATE] Formulaires : information au point de collecte ; consentement distinct, libre et non précoché lorsque c'est la base applicable, notamment prospection selon contexte. Pas de consentement artificiel pour un traitement fondé sur une autre base. |
| LEG-12 | [GATE] Droits des personnes : procédure d'accès, rectification, effacement, opposition et portabilité selon applicabilité ; authentification, délais et suppression aval vérifiés. |
| LEG-13 | [GATE] Sous-traitants, registre des traitements, analyse d'impact, transferts et mesures de notification d'incident lorsque requis ; validation humaine pour les éléments juridiques. |
| LEG-14 | [GATE] Droits d'utilisation des images, médias, polices, contenus et licences des dépendances documentés ; aucun contenu sans autorisation nécessaire. |
| LEG-15 | [GATE] Aucun faux avis, faux chiffre, fausse promesse ou badge de certification inventé ; allégations vérifiables et parcours commerciaux loyaux. |
| LEG-16 | [GATE] Exigences légales d'accessibilité et obligations sectorielles (mineurs, santé, services réglementés, etc.) identifiées selon contexte ; preuves ou validation requises. |

## SEC — Sécurité applicative et supply chain

| ID | Contrôle et preuve attendue |
|---|---|
| SEC-01 | [GATE] Secrets uniquement côté serveur/coffre adapté ; aucun secret dans dépôt, historique pertinent, bundles, logs ou images. Scanner sans exposer les valeurs ; rotation d'un secret compromis via procédure autorisée. |
| SEC-02 | [GATE] HTTPS et TLS valides pour interfaces exposées ; redirections, absence de mixed content, cookies Secure, HSTS si compatible ; test sur cible représentative. |
| SEC-03 | [GATE] Authentification, récupération, révocation, expiration et rotation de session sûres ; MFA pour accès sensibles selon risque ; test des parcours et échecs. |
| SEC-04 | [GATE] Autorisations serveur, moindre privilège, refus par défaut ; tester accès anonymes, utilisateurs ordinaires, administrateurs et accès direct aux objets (IDOR/BOLA). |
| SEC-05 | [GATE] SaaS : isolation des tenants sur lecture, écriture, recherche, export, caches, fichiers, tâches et événements ; tests croisés avec deux tenants. |
| SEC-06 | [GATE] Validation serveur des entrées, requêtes paramétrées, encodage contextuel ; tester injections et XSS sur environnement autorisé. |
| SEC-07 | [GATE] Protection CSRF si authentification pertinente, CORS restrictif, attributs cookies appropriés ; tester requêtes inter-origines et mutations. |
| SEC-08 | En-têtes de sécurité adaptés : CSP, protection framing, MIME sniffing, referrer policy ; tester compatibilité et absence de régression. |
| SEC-09 | [GATE] Rate limits, anti-spam et anti-abus sur login, formulaires, invitations, réinitialisation et API coûteuses ; ne pas exclure les utilisateurs légitimes. |
| SEC-10 | [GATE] Uploads : type/contenu, taille, noms, stockage isolé, autorisations, traitement sûr ; tester fichiers invalides et accès croisés. |
| SEC-11 | [GATE] SSRF, traversée de chemin, redirections ouvertes et exécution de commandes : protections des fonctionnalités concernées et tests négatifs. |
| SEC-12 | [GATE] Dépendances et images : inventaire/lockfiles, scan CVE/secrets, versions supportées, triage documenté selon exploitabilité ; aucun risque élevé non traité. |
| SEC-13 | [GATE] Configuration de production : debug désactivé, erreurs sans détails sensibles, droits DB/stockage/services minimaux, interfaces internes non exposées. |
| SEC-14 | [GATE] Données sensibles chiffrées en transit et au repos selon risque, clés gérées séparément, hash de mots de passe adapté si gestion locale. |
| SEC-15 | [GATE] Webhooks et API : authentification/signature, rejeu, idempotence, scopes et limites ; tests de signature invalide et doublons. |
| SEC-16 | [GATE] CI/CD : permissions minimales, isolation runners, secrets non accessibles aux contributions non fiables, protection des branches et provenance des artefacts selon risque. |
| SEC-17 | Modèle de menace proportionné ; contrôles OWASP ASVS pertinents sélectionnés, tests de sécurité et limites de couverture documentés. |

## SEO — Découvrabilité et partage

| ID | Contrôle et preuve attendue |
|---|---|
| SEO-01 | Titres et meta descriptions uniques et pertinents pour les pages publiques ; inspecter HTML rendu. |
| SEO-02 | Open Graph et métadonnées sociales avec aperçu réel, image valide et URLs absolues. |
| SEO-03 | Favicon et identité cohérentes ; vérifier affichage et ressources HTTP. |
| SEO-04 | Sitemap et robots.txt adaptés aux pages publiques ; contrôler URLs canoniques, indexation et absence de routes privées dans le sitemap. |
| SEO-05 | [GATE] Zones privées protégées par authentification/autorisation ; robots.txt et noindex ne sont jamais des mécanismes de sécurité. |
| SEO-06 | HTML sémantique, hiérarchie des titres, URL canoniques, redirections et données structurées pertinentes ; pas de balisage trompeur. |
| SEO-07 | Liens internes, codes HTTP et navigation crawlables ; pas de liens cassés ni de boucles de redirection sur parcours publics. |

## A11Y — Accessibilité

| ID | Contrôle et preuve attendue |
|---|---|
| A11Y-01 | Images informatives avec alternatives pertinentes ; décorations ignorées par les technologies d'assistance. |
| A11Y-02 | Contraste WCAG AA cible : texte normal 4,5:1, grand texte 3:1, composants graphiques pertinents 3:1 ; vérifier thèmes et états. |
| A11Y-03 | [GATE] Parcours essentiels entièrement utilisables au clavier ; focus visible et logique, aucun piège clavier, modales accessibles. |
| A11Y-04 | [GATE] Formulaires : labels, erreurs liées aux champs, messages accessibles, instructions et saisie clavier ; test manuel et automatisé. |
| A11Y-05 | Boutons et liens avec nom accessible explicite, rôle correct et taille de cible adaptée. |
| A11Y-06 | Structure sémantique, langue, régions, titres, notifications et états dynamiques accessibles ; tester lecteur d'écran sur parcours critiques selon risque. |
| A11Y-07 | Zoom/reflow, orientation, réduction des animations, sous-titres ou alternatives médias selon contexte. |
| A11Y-08 | [GATE] Aucun obstacle majeur aux parcours essentiels ; rapport axe ou équivalent et tests manuels ; référentiel légal applicable distingué de la cible WCAG 2.2 AA. Ne pas déduire une conformité complète d'un scan automatisé. |

## UX — Interface et confiance

| ID | Contrôle et preuve attendue |
|---|---|
| UX-01 | Responsive réel mobile/tablette/desktop ; tester au minimum 360, 768 et 1440 px, adapter selon public. Pas de débordement bloquant. |
| UX-02 | Hiérarchie visuelle, composants, espacements, typographie et navigation cohérents ; captures et revue des écrans principaux. |
| UX-03 | Action principale claire par écran lorsque pertinent ; libellés compréhensibles et absence de CTA concurrents inutiles ou dark patterns. |
| UX-04 | États chargement, vide, erreur, succès, hors ligne si pertinent ; aucun écran blanc ou action silencieuse. |
| UX-05 | Pages 404/500 utiles pour interfaces web, statut HTTP correct et retour vers navigation ; API : erreurs structurées et cohérentes. |
| UX-06 | Aucun placeholder, Lorem ipsum, faux avis, bouton inactif inexpliqué, design générique incohérent ou contenu de démo en production. |
| UX-07 | Actions destructives avec confirmation adaptée et récupération si possible ; retours d'action et messages contextualisés. |

## PERF — Performances

| ID | Contrôle et preuve attendue |
|---|---|
| PERF-01 | Images dimensionnées et compressées, formats adaptés, lazy loading hors contenu critique, dimensions réservées. |
| PERF-02 | Mesurer pages représentatives en build production, mobile et desktop ; cible Core Web Vitals terrain p75 LCP ≤ 2,5 s, INP ≤ 200 ms, CLS ≤ 0,1. Sans données terrain, publier mesures labo et limites ; TBT n'est pas INP. |
| PERF-03 | Bundles, polices, ressources tierces et chargement différé maîtrisés ; éviter les optimisations qui cassent l'accessibilité ou l'UX. |
| PERF-04 | Cache, compression et invalidation corrects ; aucune réponse privée mise en cache publiquement. |
| PERF-05 | API/DB : latences p95, pagination, index et requêtes N+1, timeouts ; fixer budgets adaptés aux parcours et ressources. |
| PERF-06 | [GATE] Sous charge représentative autorisée, aucun épuisement de ressources ou dégradation bloquante ; comparer au budget convenu. |

## QA — Qualité fonctionnelle et tests

| ID | Contrôle et preuve attendue |
|---|---|
| QA-01 | [GATE] Build de production reproductible ; lint, vérification de types et suites applicables réussis ; conserver les commandes et sorties. |
| QA-02 | [GATE] Parcours métiers essentiels en E2E : accès, création, modification, suppression, recherche, export et autres fonctions selon projet. |
| QA-03 | [GATE] Formulaires valident côté serveur ; feedback client, limites, formats, doublons, erreurs et anti-spam testés. |
| QA-04 | Aucun lien ou navigation cassés, erreur JS non gérée ou ressource essentielle indisponible sur parcours testés. |
| QA-05 | Tests unitaires et intégration des règles métier, permissions, erreurs, transactions et cas limites ; couverture ciblée sur risques plutôt qu'un chiffre arbitraire. |
| QA-06 | [GATE] Régressions sur fonctions critiques corrigées et retestées ; aucun test critique ignoré sans résolution. |
| QA-07 | Compatibilité navigateurs et appareils adaptés au public ; tester sur versions ciblées et documenter les exclusions. |
| QA-08 | Données de démo, fonctionnalités incomplètes, flags et configuration production contrôlés ; aucune fonctionnalité critique factice. |

## OPS — Exploitation et résilience

| ID | Contrôle et preuve attendue |
|---|---|
| OPS-01 | [GATE] Configuration par environnement, paramètres obligatoires validés, démarrage propre et reproductible sur cible ou staging représentatif. |
| OPS-02 | [GATE] Déploiement versionné, CI et procédure reproductible ; smoke tests avant/après, responsabilité de validation et artefact identifié. |
| OPS-03 | [GATE] Migrations testées sur copie synthétique/représentative ; compatibilité, sauvegarde et stratégie de retour arrière ou roll-forward sûre. |
| OPS-04 | [GATE] Données persistantes : sauvegardes chiffrées/protégées selon risque, rétention, RPO/RTO et restauration testée dans un environnement isolé. |
| OPS-05 | [GATE] Rollback de release testé ou stratégie de récupération démontrée ; ne pas supposer qu'un revert code annule une migration. |
| OPS-06 | Health checks utiles, readiness/liveness si pertinents, arrêt propre, timeouts et limites de ressources adaptés. |
| OPS-07 | [GATE] Surveillance et alertes des fonctions critiques, certificats, disponibilité et erreurs ; vérifier un déclenchement de test et sa réception. |
| OPS-08 | Logs structurés, rotation/rétention, métriques et corrélation des erreurs ; pas de secrets ni données personnelles inutiles. |
| OPS-09 | [GATE] Défaillances des dépendances externes, retries bornés, backoff, tâches idempotentes, files et erreurs terminales ; tester les cas critiques. |
| OPS-10 | Runbook incident, responsabilités, escalade, procédures de diagnostic et accès d'urgence contrôlés. |
| OPS-11 | Capacité, coûts récurrents, quotas, stockage et limites documentés ; éviter les services payants ou composants superflus. |

## SAAS — Produit commercial et intégrations

| ID | Contrôle et preuve attendue |
|---|---|
| SAAS-01 | [GATE] Onboarding, connexion, invitations, rôles, suspension et suppression de compte/tenant fonctionnels. |
| SAAS-02 | [GATE] Paiement sandbox : tarifs, devise, abonnement, facturation, annulation, remboursements et événements ; aucune donnée carte brute si prestataire externalisé. |
| SAAS-03 | [GATE] Droits d'accès par offre contrôlés côté serveur, quotas, upgrades/downgrades et expiration ; pas d'accès premium indu. |
| SAAS-04 | [GATE] Cycle de vie des données client : export, suppression, rétention et isolation ; tests incluant fichiers et traitements asynchrones. |
| SAAS-05 | Contacts support, documentation utilisateur et procédures d'exploitation cohérents avec les fonctionnalités réelles. |
| SAAS-06 | Mesure d'audience facultative : installer uniquement si utile et autorisé ; événements minimisés, pas de PII inutile, respect du consentement/exemption ; tester collecte et refus. |
| SAAS-07 | [GATE] Intégrations email et notifications critiques : délivrabilité et gestion des erreurs, liens valides, domaine/SPF/DKIM/DMARC selon contexte, pas d'envoi réel non autorisé. |
| SAAS-08 | Si IA : évaluer confidentialité des entrées/sorties, isolation, prompt injection, permissions outils, coûts/quotas, erreurs et abus ; tester sur données non sensibles. |

## MAINT — Maintenabilité et livraison

| ID | Contrôle et preuve attendue |
|---|---|
| MAINT-01 | Documentation d'installation, configuration, architecture, commandes et exploitation à jour ; tester une installation propre lorsque possible. |
| MAINT-02 | Code maintenable, conventions existantes, dépendances justifiées ; éviter duplication et refonte gratuite. |
| MAINT-03 | CI pertinente, tests reproductibles, versions d'outils épinglées si nécessaire et processus de mise à jour documenté. |
| MAINT-04 | [GATE] Diff final relu, pas de secrets, artefacts temporaires ou modifications hors périmètre ; traçabilité du commit et des résultats. |
| MAINT-05 | Backlog résiduel avec responsable, sévérité et échéance ; validation explicite des exceptions avant GO. |
