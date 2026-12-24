# ED Public Plugins

A collection of independent Claude Code plugins. Install only the ones you need.

| Plugin | Purpose |
| --- | --- |
| [figma-read](plugins/figma-read/README.md) | Read Figma designs through the REST API without an MCP server. |
| [token-audit](plugins/token-audit/README.md) | Analyze local Claude Code usage by activity, model and main/subagent. |

## Install

```bash
claude plugin marketplace add ed-m-jp/ed-public-plugins
claude plugin install figma-read@ed-public-plugins --scope user
claude plugin install token-audit@ed-public-plugins --scope user
```

Install either plugin independently. To update, run `claude plugin marketplace update ed-public-plugins` and update your installed plugins. Restart Claude Code or use `/reload-plugins`.

### Migrating from the old marketplace

If you installed from `figma-read-marketplace`, uninstall the old plugins using their original scope, remove the old marketplace, and register the new one:

```bash
claude plugin uninstall figma-read@figma-read-marketplace --scope user
claude plugin uninstall token-audit@figma-read-marketplace --scope user
claude plugin marketplace remove figma-read-marketplace
claude plugin marketplace add ed-m-jp/ed-public-plugins
claude plugin install figma-read@ed-public-plugins --scope user
claude plugin install token-audit@ed-public-plugins --scope user
```

Skip plugins you do not use and adjust the scope if needed. Your saved Figma token is separate and does not need to be recreated. Restart Claude Code or reload plugins and verify installation.

If you have a local Git checkout from before the repository rename, update its remote from the repository root:

```bash
git remote set-url origin https://github.com/ed-m-jp/ed-public-plugins.git
```

## Development

```bash
npm test
python3 -m unittest discover -s plugins/token-audit/skills/analyze/tools -p 'test_*.py'
claude plugin validate .
claude plugin validate ./plugins/figma-read
claude plugin validate ./plugins/token-audit
```

No personal tokens, transcripts or reports belong in this public repository. Fixture tests do not require real user data or network access.
