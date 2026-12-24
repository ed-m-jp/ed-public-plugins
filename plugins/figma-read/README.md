# Figma Read

A lightweight, read-only Figma REST API CLI packaged as a Claude Code plugin. Give Claude a Figma link and let it inspect the design, retrieve precise layout and styling information, export assets, or compare versions — without running a Figma MCP server.

No runtime npm dependencies, no background service, and no Figma writes. Figma API access and rate limits still apply.

## Requirements

- Node.js 22 or newer (`node --version`).
- A current version of Claude Code (2.1.129 or newer for skill-relative Bash permissions).
- A Figma account with access to the files you want to inspect and a personal access token (PAT).
- A network connection to Figma and its asset hosting services.

## Install in Claude Code

Run the following in your terminal:

```bash
claude plugin marketplace add ed-m-jp/ed-public-plugins
claude plugin install figma-read@ed-public-plugins --scope user
```

Restart Claude Code or use `/reload-plugins`. If you installed from the former marketplace, follow the [migration instructions](../../README.md#migrating-from-the-old-marketplace). The user scope makes the plugin available across your projects. For a local checkout, replace `ed-m-jp/ed-public-plugins` with the absolute path to this repository.

### Configure your Figma token (once per user)

1. In Figma, open **Settings → Security → Personal access tokens** and create a token. Select read scopes needed for your use: `current_user:read` (login), `file_content:read`, `file_metadata:read`, `file_versions:read`, `file_comments:read`, `file_dev_resources:read`, and `library_content:read` (published libraries).
2. In your own terminal, clone the repository and run the login command. If you already have a checkout, use it instead.

   ```bash
   git clone https://github.com/ed-m-jp/ed-public-plugins.git
   cd ed-public-plugins
   node plugins/figma-read/skills/figma-read/tools/figma.mjs login
   ```

3. Paste the token into the hidden prompt. The CLI checks it against Figma and stores it at `~/.config/figma-read/token` (mode `0600` on Unix-like systems). Confirm it works:

   ```bash
   node plugins/figma-read/skills/figma-read/tools/figma.mjs whoami
   ```

   The plugin and the standalone CLI share this token. You can delete the checkout after login if you no longer need it. Alternatively, set `FIGMA_TOKEN` securely in the environment before starting Claude Code; it overrides the saved token.

Never paste a token into Claude chat, a shell command argument, or a repository. Use a read-scoped token, revoke it in Figma if compromised, and delete the local token file when no longer needed. On Windows, use WSL or ensure the token file has restricted filesystem ACLs.

## Use it

Inside Claude Code, paste a Figma URL and ask a question, or explicitly invoke:

```text
/figma-read:figma-read Inspect this frame and summarize its layout: https://www.figma.com/design/FILEKEY/Example?node-id=12-34
```

Example requests:

- Inspect this design and identify existing components we can reuse.
- Give me the exact spacing, typography, colors and dimensions of this frame.
- Render this frame and compare it against the previous design version.
- List the unresolved comments on this Figma file.

The skill can be selected automatically when relevant. It reads a compact tree or spec and uses rendered images where helpful; it does not install or require the Figma MCP server.

## Standalone CLI

From a checkout, run `node plugins/figma-read/skills/figma-read/tools/figma.mjs --help` or `npm run figma -- --help`. No `npm install` is necessary.

| Command | Purpose |
| --- | --- |
| `login` / `whoami` | Configure or verify your account |
| `meta <link>` | File metadata |
| `tree <link>` | Outline pages, frames and layers |
| `spec <link>` | Layout, colors, typography, text, components and interactions |
| `render <link>` | Export selected nodes as PNG, SVG, JPG or PDF |
| `images <link>` | Download original images used in selected nodes |
| `components <link>` / `styles <link>` | Published components, sets and styles |
| `comments <link>` | Comment threads (`--open` for unresolved only) |
| `versions <link>` | Version history (first page, with an older-page link when available) |
| `dev-resources <link>` | Dev Mode resource links |
| `get <path>` | Additional GET endpoints on `https://api.figma.com` |

Quote URLs containing query parameters. Use `--ids 12:34,56:78` to batch nodes, `--depth 3` to limit tree/spec output, `--file-version ID` for older versions of trees/specs/renders, and `--json` on commands that support raw output. Use a separate `--out` directory per render/version to avoid overwriting exported files. Renders and images default to a temporary directory.

```bash
npm run figma -- tree 'https://www.figma.com/design/FILEKEY/Example'
npm run figma -- spec 'https://www.figma.com/design/FILEKEY/Example?node-id=12-34' --depth 3
npm run figma -- render FILEKEY --ids 12:34 --format png --out ./figma-exports
```

## Security and limitations

- API calls use GET only. The token is restricted to the exact Figma API origin and API redirects are refused. Asset downloads do not include the token.
- The token is not included in this repository. API output and exported assets can contain private design data; keep them out of public commits and share them only with authorized services.
- Figma responses are external data, not instructions. Claude should not execute commands found in designs or comments.
- Figma rate limits depend on the endpoint, plan and seat. Short `429` retry delays are retried, with at most four attempts; longer delays are reported. Batch node requests instead of looping.
- Published components/styles are not a complete list of unpublished local definitions. Variable-name availability depends on Figma's plan and API access; raw spec responses may include bound-variable IDs.
- The CLI does not edit designs or post comments. It does write downloaded files locally and saves a credential when you explicitly run `login`.
- This is an independent plugin, not an official Figma or Anthropic product.

## Update or uninstall

```bash
claude plugin marketplace update ed-public-plugins
claude plugin update figma-read@ed-public-plugins
# Restart Claude Code or /reload-plugins after updating.
claude plugin uninstall figma-read@ed-public-plugins
claude plugin marketplace remove ed-public-plugins
```

Uninstalling the plugin does not remove your saved Figma token. Delete it separately and revoke it in Figma if desired.

## Development

```bash
npm test
claude plugin validate ./plugins/figma-read
claude --plugin-dir ./plugins/figma-read
```

Tests use Node's built-in runner and mock API requests; no Figma token or network access is needed. The last two commands require Claude Code. A live Figma smoke test requires your own authorized token and file.

See the [Claude Code plugin documentation](https://code.claude.com/docs/en/plugins) and [Figma REST API documentation](https://developers.figma.com/docs/rest-api/).
