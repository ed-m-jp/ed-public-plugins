# ED Shared Plugins

A collection of independent Claude Code plugins. Install only the ones you need.

| Plugin | Purpose |
| --- | --- |
| [figma-read](plugins/figma-read/README.md) | Read Figma designs through the REST API without an MCP server. |
| [token-audit](plugins/token-audit/README.md) | Analyze local Claude Code usage by activity, model and main/subagent. |

## Install

```bash
claude plugin marketplace add ed-m-jp/figma-read
claude plugin install figma-read@figma-read-marketplace --scope user
claude plugin install token-audit@figma-read-marketplace --scope user
```

Install either plugin independently. Existing users can run `claude plugin marketplace update figma-read-marketplace` and update their installed plugins. The original marketplace identifier is intentionally retained for compatibility. Restart Claude Code or use `/reload-plugins`.

## Development

```bash
npm test
python3 -m unittest discover -s plugins/token-audit/skills/analyze/tools -p 'test_*.py'
claude plugin validate .
claude plugin validate ./plugins/figma-read
claude plugin validate ./plugins/token-audit
```

No personal tokens, transcripts or reports belong in this public repository. Fixture tests do not require real user data or network access.
