# Token Audit

Read-only Python 3.10+ analyzer derived from the original tokens4.py classification. No dependencies, hooks, MCP server or background process. User-invoked only.

## Install

```bash
claude plugin marketplace add ed-m-jp/ed-public-plugins
claude plugin install token-audit@ed-public-plugins --scope user
```

If already registered, update the marketplace instead of adding it again. If you installed from the former marketplace, follow the [migration instructions](../../README.md#migrating-from-the-old-marketplace). Reload plugins or restart Claude Code.

## Use

```text
/token-audit:analyze
/token-audit:analyze last 30 days
/token-audit:analyze 2026-12-01 to 2026-12-08
```

Default: last seven days, all projects under `$CLAUDE_CONFIG_DIR/projects` or `~/.claude/projects`. Specify an authorized narrower directory if desired. Time bounds are inclusive start/exclusive end; date-only means UTC midnight. The default report is a two-column Markdown table: Category and Share of cost-weighted tokens. Coding, Verification and Rest are the three disjoint parent rows. Verification includes QA, PR review, investigation, automated checks and external lookups; Rest includes replies without tools, tooling/memory/artifacts and PR/git admin. Child percentages use the same overall denominator. Use --json for detailed aggregate counts and model/main/subagent breakdowns. Neither format emits prompt text, titles, session IDs or paths.

Standalone from repository root:

```bash
python3 plugins/token-audit/skills/analyze/tools/tokens.py --since 2026-12-01 --until 2026-12-08
python3 plugins/token-audit/skills/analyze/tools/tokens.py --help
```

## Method and limits

Classifies requests using tool signals, turn intent and first-turn subagent metadata. Review, QA, coding, checks and rest are disjoint activity buckets; rest has further subtypes. `raw` is the sum of token components; `wt` weights input 1, five-minute cache writes 1.25, one-hour writes 2, cache reads 0.1 and output 5. Model and main/subagent fields are weighted breakdowns, not additional totals. Requests with repeated IDs are deduplicated; the first usable occurrence across files wins. Incomplete or unsupported transcript formats, missing usage and heuristic classification can affect accuracy. Missing cache duration is treated as five-minute. Counters are estimates of historical usage, not billing, plan limits, or quality metrics. No raw transcript content is returned; aggregate usage may still be confidential. The original fixed date and mtime filters have been replaced with timestamp-based filtering. No network access or transcript writes.

## Tests

```bash
python3 -m unittest discover -s plugins/token-audit/skills/analyze/tools -p 'test_*.py'
```
