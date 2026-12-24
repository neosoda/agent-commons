# Claude marketplace / Marketplace Claude

Agent Commons is also distributed as a native Claude plugin marketplace. This is a separate installation channel: it does not install or run the Agent Commons runtime, CLI, Skill Hub or cross-client synchronizer.

## Installation

In Claude Code (interactive):

```text
/plugin marketplace add neosoda/agent-commons
/plugin install agent-commons-core@agent-commons
/plugin install agent-commons-design@agent-commons
```

In a terminal: `claude plugin marketplace add neosoda/agent-commons`, then `claude plugin install agent-commons-core@agent-commons`. In a Claude interface that supports adding GitHub marketplaces, enter `neosoda/agent-commons`, then select individual plugins. Desktop/cloud support for local MCP processes may differ.

- **agent-commons-core** (8 skills): Autonomous workflows, Loop Engineering, context budgeting and approval gates.
- **agent-commons-dev** (13 skills): Spec-driven development, architecture, tests, release readiness and DevOps.
- **agent-commons-design** (16 skills): UX/UI, visual design systems, accessibility, motion and anti-slop review.
- **agent-commons-security** (7 skills): Defensive security, threat modeling and dependency review.
- **agent-commons-marketing** (5 skills): SEO/GEO, marketing psychology, positioning and launch planning.
- **agent-commons-mcp** (3 skills): MCP development skills and optional local XERJ connector (preinstalled executable required).

Only install packs relevant to the task. Claude discovers their descriptions and loads full skill instructions on demand; this is not Agent Commons' own context router. Existing manually installed or synchronized copies may cause duplicates; avoid enabling both for the same skill. Optional upstream scripts, dependencies and external services are not implicitly trusted. Skills are copied intact, including their license and references; two nested libraries (Grim Prompter and Claude SEO) receive generated root adapters for discovery. Claude SEO is reference-only, not the upstream native runtime; some workflows may still need local tooling or other skills. This is an initial curated subset, not the entire catalogue.

### MCP: explicit opt-in

The MCP pack declares only XERJ as a native stdio server. First separately install and verify the official executable using the [XERJ guide](XERJ.md), restrict index roots and permissions, then enter its absolute path when enabling the plugin. Claude can start that executable when the plugin is enabled. No automatic download, credential, shell wrapper, Docker gateway, browser automation or filesystem root is provisioned. Do not enable the pack if you do not want that server running. Other MCP integrations remain managed by the existing [MCP workflow](SKILLS_AND_MCP.md#mcp--quatre-étapes-distinctes). No live Claude handshake is claimed.

## Maintenance / Maintenance du dépôt

`catalog/claude-marketplace.json` is the explicit allowlist; `skills/` and the existing catalog remain authoritative. Generated plugin directories are self-contained because Claude copies them into its cache and does not support paths escaping a plugin root. Do not edit the generated copies directly.

```bash
npm run marketplace:generate
npm run marketplace:check
claude plugin validate .
```

Run `claude plugin validate plugins/agent-commons-core` (and each other pack), then test an installation in a separate Claude configuration, inspect the component inventory and invoke a representative skill. Version is deliberately omitted from generated manifests to let Claude use Git revisions for updates; the CLI may warn about the missing explicit version. The npm check validates exact file parity and manifests, not actual Claude execution. See [official marketplace documentation](https://code.claude.com/docs/en/plugin-marketplaces).

## Français

Ajoutez le dépôt dans Claude, puis installez uniquement les packs utiles. Les skills sont disponibles nativement sans installer Agent Commons ; le moteur autonome et la synchronisation multi-clients restent séparés. Le pack MCP ne télécharge rien : XERJ doit être installé, vérifié et configuré explicitement. Les copies générées conservent les licences et références. La recette Claude Code/Cowork et le handshake MCP réel restent à effectuer.
