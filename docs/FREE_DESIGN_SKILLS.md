# Emil Kowalski et Impeccable : ressources gratuites

## Emil Kowalski

21 skills sous [licence MIT](https://github.com/emilkowalski/skills/blob/f2a50de0df80919bea4a498af1c7d2b38bce5ebf/LICENSE), épinglés au [commit f2a50de0](https://github.com/emilkowalski/skills/tree/f2a50de0df80919bea4a498af1c7d2b38bce5ebf). Catalogue de métadonnées, installation explicite, sans plugin natif ni compte. Chaque sélection inclut le point d'entrée et les fichiers associés utiles. La licence amont est à conserver si les fichiers sont redistribués (elle est située à la racine du dépôt, hors des dossiers de skills). Aucun service payant n'est nécessaire.

| Skill | Rôle |
|:--|:--|
| `animate-expo` | Build React Native and Expo motion, gestures, sheets, haptics and transitions with smooth device performance. |
| `animate` | Build purposeful web animations with appropriate easing, duration, interruption, timing and exit behavior. |
| `animation-performance` | Diagnose dropped frames and janky motion, choose compositor-friendly properties and keep animation within the frame budget. |
| `animation-vocabulary` | Identify precise names for visual motion effects from natural-language descriptions. |
| `apple-design` | Apply Apple-inspired interface principles, physical motion, feedback, typography and restraint to web UI. |
| `ask-emil` | Explicitly request a focused recommendation of which Emil skill or workflow fits a design-engineering task. |
| `ask-sonner` | Implement and troubleshoot Sonner React toasts, promises, positioning, themes, styling and accessibility. |
| `break-ui` | Stress-test UI components with extreme and missing data, render edge cases and report concrete fixes. |
| `choreograph` | Coordinate staggered entrances, exits, multiple moving elements and shared transitions into cohesive motion. |
| `emil-design-eng` | Refine UI interaction details, component polish, animation choices, hover and press feedback and tooltip timing. |
| `find-animation-opportunities` | Read-only exploration of where motion would improve an interface and where animation should be avoided. |
| `fix-layout-shift` | Measure and fix cumulative layout shift and post-interaction jumps at mobile and desktop sizes using approved local browser tools. |
| `gestures` | Build interruptible drag, swipe, sheet and hold interactions that follow the user's finger and preserve momentum. |
| `improve-animations` | Audit a codebase's motion and produce prioritized implementation plans without editing source code. |
| `learn-taste` | On explicit request, capture design corrections and reasons in durable project design guidance or lint rules. |
| `mobile-native` | Improve mobile web and PWA interactions, safe areas, viewport handling, touch feedback and native-feeling behavior. |
| `pick-ui-library` | On explicit request, choose suitable frontend libraries from a curated list; verify free licenses and avoid paid dependencies. |
| `prototype` | On explicit request, build distinct UI variants and a visual picker for choosing an implementation direction. |
| `remove-animations` | Remove distracting or unnecessary motion from high-frequency, functional and decorative UI surfaces. |
| `review-animations` | On explicit request, review existing motion against strict design-engineering standards and identify specific issues. |
| `write-swift` | Write and review modern Swift with value types, concurrency safety, protocols, performance and Swift Testing. |

Respecter les skills amont marqués `disable-model-invocation: true` : les invoquer seulement sur demande (ask-emil, learn-taste, pick-ui-library, prototype, review-animations). Les agents qui ne comprennent pas ce champ doivent appliquer cette règle explicitement ; le catalogue ne garantit pas sa prise en charge par tous les clients. Aucun package ni script exécuté lors de l'installation. Le script optionnel de fix-layout-shift lit une configuration JavaScript, lance un navigateur et peut supprimer/recréer le répertoire de résultats ; ne l'exécuter qu'après examen et autorisation dans un dossier de travail isolé. Sinon mesurer avec un navigateur local déjà disponible. Vérifier les licences et coûts des bibliothèques proposées, sans achat ni dépendance payante.

## Impeccable

L'entrée existante `impeccable` est actualisée, pas dupliquée : [v4.13.1](https://github.com/pbakaus/impeccable/tree/63469aab280ac4e0829ef97f85f7a224c85569ca), [Apache-2.0](https://github.com/pbakaus/impeccable/blob/63469aab280ac4e0829ef97f85f7a224c85569ca/LICENSE) et [notices tierces](https://github.com/pbakaus/impeccable/blob/63469aab280ac4e0829ef97f85f7a224c85569ca/NOTICE.md). Les références iOS et Android sont notamment dérivées du travail MIT de ehmo. Conserver les licences et notices amont en cas de redistribution ; les liens sont épinglés, les fichiers de licence racine ne font pas partie du dossier de skill installé.

**Mode documentaire local volontairement limité :** seuls SKILL.md et reference/ sont sélectionnés. Aucun moteur/binaire, script de lancement, hook, sous-agent natif, extension navigateur, connexion, catalogue hébergé, télémétrie ou installation npm. Le SKILL.md amont conserve des instructions qui supposent le moteur : appliquer directement son chemin de repli « Launcher unavailable », lire PRODUCT.md et DESIGN.md, charger le playbook nécessaire, et vérifier avec les outils locaux autorisés. Ne pas appeler le launcher, télécharger son moteur, exécuter `npx impeccable login/install` ni activer la télémétrie. Les modes natifs live/generate, pin, hooks, doctor, le détecteur déterministe et toute fonction nécessitant le moteur ne sont pas fournis par cette intégration. Ne pas prétendre avoir exécuté le détecteur. Les workflows de conception, critique, audit, polish, adapt, harden, layout, typeset, etc. restent exploitables comme guides, sans garantie de parité avec le produit natif.

## Utiliser un skill à la demande

```bash
agent-commons catalog search emil
agent-commons catalog info animation-performance
agent-commons catalog install animation-performance
# Après inspection :
agent-commons catalog install animation-performance --yes
agent-commons sync --skill animation-performance --agent codex --dry-run
agent-commons sync --skill animation-performance --agent codex
# Pour Impeccable déjà géré et non lié : examiner l'aperçu d'update
agent-commons catalog update impeccable
```

Exemple : « Utilise impeccable en mode documentaire local gratuit, sans moteur, hook, télémétrie ni service hébergé. Critique et améliore cet écran, puis vérifie le rendu avec les outils disponibles. » Ne charger que le skill nécessaire et les références pertinentes. Les vérifications de source et de licence ne constituent pas une recette fonctionnelle ni un audit de sécurité exhaustif.
