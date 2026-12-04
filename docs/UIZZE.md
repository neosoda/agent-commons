# Uizze : intégration gratuite uniquement

Cinq skills publics de [UIZZE](https://github.com/uizze/uizze) sont référencés au commit immuable [`63e3b0903250dcbefbd13dbcd212afadafc52850`](https://github.com/uizze/uizze/tree/63e3b0903250dcbefbd13dbcd212afadafc52850). Le [README amont](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/README.md) confirme que les skills fonctionnent sans compte ni MCP. Le MCP hébergé est payant et **n'est ni référencé, ni configuré, ni installé** dans Agent Commons.

| Skill | Usage gratuit | Licence |
|:--|:--|:--|
| `anti-ui-slop` | Contrat de design, états, critique et vérification visuelle | Apache-2.0 |
| `ui-design` | Conception web/mobile, audit, design system, polish | Apache-2.0 |
| `image-to-ui` | Implémentation d'une capture fournie, comparaison et correction | MIT |
| `ui-radar` | Recherche ciblée dans le catalogue public gratuit | MIT |
| `uizze-ui` | Conception et validation à partir des ressources locales | MIT |

## Limite stricte du mode gratuit

Les fichiers amont sont conservés sans modification et contiennent des mentions du service payant. Pour ce pack, ignorer ces branches optionnelles et toute suggestion d'abonnement : ne pas connecter `https://uizze.com/mcp`, ne pas créer de compte, ne pas demander de jeton, ne pas appeler les outils hébergés payants ni télécharger de ressources premium. Utiliser uniquement les fichiers du projet, les références fournies, les outils locaux déjà autorisés et le catalogue public accessible sans compte. En cas d'indisponibilité, continuer localement ou déclarer la limite ; ne pas contourner les contrôles d'accès. Les droits sur les captures, polices, icônes et marques sont distincts des licences du code. L'accès public ne confère pas un droit de redistribution.

Le catalogue reste constitué de métadonnées : aucune installation globale ou exécution de script. Les scripts Node de vérification du skill anti-ui-slop sont optionnels et ne sont pas exécutés par l'installateur ; inspecter leur code avant invocation. Les intégrations GitHub Action, plugins clients, starters, Storybook, benchmark et MCP ne sont pas importées. Les licences et notices de chaque package (dont les attributions MIT et Apache-2.0 des playbooks Impeccable) sont conservées à l'installation ; voir la [carte des licences](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/LICENSING.md). Aucun audit de sécurité complet ni recette fonctionnelle n'est revendiqué.

## Utilisation

```bash
agent-commons catalog search uizze
agent-commons catalog info anti-ui-slop
agent-commons catalog install anti-ui-slop
# Après inspection explicite :
agent-commons catalog install anti-ui-slop --yes
agent-commons sync --skill anti-ui-slop --agent codex --dry-run
agent-commons sync --skill anti-ui-slop --agent codex
```

Choisir un seul skill selon la tâche et remplacer son identifiant ou le client dans les commandes. Exemple : « Utilise anti-ui-slop sur cet écran, exclusivement en mode gratuit et local, sans MCP Uizze ni abonnement. Implémente les corrections autorisées, vérifie le rendu et indique les limites. »
