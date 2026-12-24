#!/usr/bin/env node
import { Buffer } from 'node:buffer';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { formatNode, imageRefs } from './format.mjs';

const API = 'https://api.figma.com';
const TOKEN_FILE = join(homedir(), '.config', 'figma-read', 'token');
const MAX_RETRY_SECONDS = 60;
const DOWNLOAD_BATCH = 10;

const HELP = `Read-only Figma CLI. <link> is a Figma URL or a file key.

  login                    Save a personal access token (hidden prompt)
  whoami                   Show the account behind the token
  meta <link>              File name, last edit, your role
  tree <link>              Outline of pages, frames and layers, with node ids
  spec <link>              Layout, colours, text, components and interactions of a node
  render <link>            Export nodes to files (png, svg, jpg, pdf)
  images <link>            Download the original images used in a node
  components <link>        Published components and component sets
  styles <link>            Published styles
  comments <link>          Comment threads
  versions <link>          Version history
  dev-resources <link>     Links attached to nodes in Dev Mode
  get <path>               Any other GET endpoint, e.g. /v1/teams/123/components

  --ids 1:2,3:4            Nodes to read, instead of the link's node-id
  --depth <n>              Levels to read (tree defaults to 2, spec to everything)
  --file-version <id>      Read an old version (tree, spec, render)
  --search <text>          Filter components and styles by name
  --open                   Unresolved comments only
  --format <f>             render: png (default), svg, jpg, pdf
  --scale <n>              render: 0.01 to 4 (default 2)
  --out <dir>              render, images: target folder (default: a temp folder)
  --json                   Raw API response`;

class CliError extends Error {}

export function parseLink(link) {
  if (!link) throw new CliError('Missing Figma link or file key.');
  if (/^[A-Za-z0-9]+$/.test(link)) return { key: link, mainKey: link, id: null };

  const url = URL.canParse(link) ? new URL(link) : null;
  const match = url?.pathname.match(
    /^\/(?:design|file|board|slides|proto)\/([A-Za-z0-9]+)(?:\/branch\/([A-Za-z0-9]+))?/
  );
  if (!match || !/(^|\.)figma\.com$/.test(url.hostname)) throw new CliError(`Not a Figma file link: ${link}`);

  const [, mainKey, branchKey] = match;
  return { key: branchKey ?? mainKey, mainKey, id: url.searchParams.get('node-id')?.replaceAll('-', ':') ?? null };
}

async function readToken() {
  if (process.env.FIGMA_TOKEN) return process.env.FIGMA_TOKEN.trim();
  try {
    return (await readFile(TOKEN_FILE, 'utf8')).trim();
  } catch {
    throw new CliError('No Figma token. Run the login command in your own terminal, or set FIGMA_TOKEN.');
  }
}

export async function get(path, params = {}, token = null) {
  const url = new URL(path, API);
  // The token must never leave Figma's API host.
  if (url.origin !== API) throw new CliError(`Only ${API} paths are allowed.`);
  for (const [name, value] of Object.entries(params)) if (value != null) url.searchParams.set(name, value);

  const headers = { 'X-Figma-Token': token ?? (await readToken()) };
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url, { headers, redirect: 'error' });
    if (response.ok) return response.json();

    const wait = Number(response.headers.get('retry-after') ?? MAX_RETRY_SECONDS);
    if (response.status === 429 && wait <= MAX_RETRY_SECONDS && attempt < 4) {
      console.error(`Rate limited, retrying in ${wait}s`);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    if (response.status === 429) throw new CliError(`Rate limited by Figma. Try again in ${wait}s.`);
    throw new CliError(`Figma answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
}

async function login() {
  let token;
  if (process.stdin.isTTY) {
    process.stdout.write('Figma personal access token (hidden): ');
    const muted = new Writable({ write: (chunk, encoding, done) => done() });
    const prompt = createInterface({ input: process.stdin, output: muted, terminal: true });
    token = (await prompt.question('')).trim();
    prompt.close();
    process.stdout.write('\n');
  } else {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    token = Buffer.concat(chunks).toString('utf8').trim();
  }
  if (!token) throw new CliError('No token given.');

  const me = await get('/v1/me', {}, token);
  await mkdir(dirname(TOKEN_FILE), { recursive: true });
  await writeFile(TOKEN_FILE, token, { mode: 0o600 });
  await chmod(TOKEN_FILE, 0o600);
  return `Logged in as ${me.handle}. Token saved to ${TOKEN_FILE}`;
}

function targetIds({ id }, options, { required = false } = {}) {
  const ids = options.ids ? options.ids.split(',').map((value) => value.trim().replaceAll('-', ':')) : id ? [id] : [];
  if (required && !ids.length) throw new CliError('Give a link with a node-id, or --ids. Use tree to find ids.');
  return ids;
}

async function readNodes(key, ids, options, depth = options.depth) {
  const data = await get(`/v1/files/${key}/nodes`, { ids: ids.join(','), depth, version: options['file-version'] });
  const missing = ids.filter((id) => !data.nodes[id]);
  if (missing.length) throw new CliError(`Node not found: ${missing.join(', ')}`);
  return data;
}

async function tree(link, options) {
  const ids = targetIds(link, options);
  const depth = options.depth ?? 2;
  if (ids.length) {
    const data = await readNodes(link.key, ids, options, depth);
    return options.json
      ? data
      : Object.values(data.nodes)
          .map((entry) => formatNode(entry.document, entry, { outline: true }))
          .join('\n');
  }
  const data = await get(`/v1/files/${link.key}`, { depth, version: options['file-version'] });
  return options.json
    ? data
    : `${data.name} (last edit ${data.lastModified})\n${data.document.children.map((page) => formatNode(page, data, { outline: true })).join('\n')}`;
}

async function spec(link, options) {
  const data = await readNodes(link.key, targetIds(link, options, { required: true }), options);
  return options.json
    ? data
    : Object.values(data.nodes)
        .map((entry) => formatNode(entry.document, entry))
        .join('\n\n');
}

async function save({ name, url, extension }, folder) {
  const response = await fetch(url);
  if (!response.ok) throw new CliError(`Download of ${name} failed: ${response.status}`);
  const rawType = response.headers.get('content-type')?.split('/')[1]?.split(/[+;]/)[0];
  const type = rawType && /^[a-zA-Z0-9-]+$/.test(rawType) ? rawType : 'bin';
  const path = join(folder, `${name.replace(/[^\w-]+/g, '-')}.${extension ?? type ?? 'bin'}`);
  await writeFile(path, Buffer.from(await response.arrayBuffer()));
  return path;
}

async function download(files, options, key) {
  const folder = options.out ?? join(tmpdir(), 'figma-read', key);
  await mkdir(folder, { recursive: true });
  const paths = [];
  for (let start = 0; start < files.length; start += DOWNLOAD_BATCH) {
    const batch = files.slice(start, start + DOWNLOAD_BATCH);
    paths.push(...(await Promise.all(batch.map((item) => save(item, folder)))));
  }
  return paths;
}

async function render(link, options) {
  const ids = targetIds(link, options, { required: true });
  const format = options.format ?? 'png';
  if (!['png', 'svg', 'jpg', 'pdf'].includes(format)) throw new CliError('Invalid render format. Use png, svg, jpg or pdf.');
  const scale = format === 'png' || format === 'jpg' ? (options.scale ?? 2) : null;
  const data = await get(`/v1/images/${link.key}`, {
    ids: ids.join(','),
    format,
    scale,
    version: options['file-version'],
  });
  if (options.json) return data;
  const failed = ids.filter((id) => !data.images[id]);
  const files = ids
    .filter((id) => data.images[id])
    .map((id) => ({ name: id, url: data.images[id], extension: format }));
  const paths = await download(files, options, link.key);
  if (failed.length) throw new CliError([...paths, `Figma could not render: ${failed.join(', ')}`].join('\n'));
  return paths.join('\n');
}

async function images(link, options) {
  const ids = targetIds(link, options, { required: !options.json });
  const data = await get(`/v1/files/${link.key}/images`);
  if (options.json) return data;
  const { nodes } = await readNodes(link.key, ids, options);
  const files = [...imageRefs(Object.values(nodes).map((entry) => entry.document))]
    .filter((ref) => data.meta.images[ref])
    .map((ref) => ({ name: ref, url: data.meta.images[ref] }));
  return (await download(files, options, link.key)).join('\n');
}

const matches = (item, options) => item.name.toLowerCase().includes((options.search ?? '').toLowerCase());
const describe = (item) => (item.description ? ` - ${item.description.replace(/\s+/g, ' ')}` : '');

async function components({ mainKey }, options) {
  const [sets, single] = await Promise.all([
    get(`/v1/files/${mainKey}/component_sets`),
    get(`/v1/files/${mainKey}/components`),
  ]);
  if (options.json) return { component_sets: sets.meta.component_sets, components: single.meta.components };
  const line = (kind) => (item) =>
    `${kind} "${item.name}" ${item.node_id} page="${item.containing_frame?.pageName?.trim() ?? ''}"${describe(item)}`;
  // Variants are listed by their set, and read with spec.
  const standalone = single.meta.components.filter((item) => !item.containing_frame?.containingComponentSet);
  return [
    ...sets.meta.component_sets.filter((item) => matches(item, options)).map(line('SET')),
    ...standalone.filter((item) => matches(item, options)).map(line('COMPONENT')),
  ].join('\n');
}

async function styles({ mainKey }, options) {
  const data = await get(`/v1/files/${mainKey}/styles`);
  if (options.json) return data;
  const found = data.meta.styles.filter((item) => matches(item, options));
  return found.map((item) => `${item.style_type} "${item.name}" ${item.node_id}${describe(item)}`).join('\n');
}

async function comments({ key }, options) {
  const data = await get(`/v1/files/${key}/comments`, { as_md: true });
  if (options.json) return data;
  const line = (item) => `${item.user.handle} ${item.created_at.slice(0, 10)}: ${item.message}`;
  return data.comments
    .filter((item) => !item.parent_id && !(options.open && item.resolved_at))
    .map((root) => {
      const replies = data.comments.filter((item) => item.parent_id === root.id);
      replies.sort((a, b) => a.created_at.localeCompare(b.created_at));
      const place = root.client_meta?.node_id ? ` on ${root.client_meta.node_id}` : '';
      return [
        `[${root.resolved_at ? 'resolved' : 'open'}${place}] ${line(root)}`,
        ...replies.map((item) => `  ${line(item)}`),
      ].join('\n');
    })
    .join('\n');
}

async function versions({ key }, options) {
  const data = await get(`/v1/files/${key}/versions`, { page_size: 50 });
  if (options.json) return data;
  const lines = data.versions.map((item) =>
    [item.id, item.created_at, item.user?.handle, item.label, item.description].filter(Boolean).join('  ')
  );
  if (data.pagination?.next_page) lines.push(`Older: get '${data.pagination.next_page}'`);
  return lines.join('\n');
}

async function devResources(link, options) {
  const ids = targetIds(link, options);
  const data = await get(`/v1/files/${link.mainKey}/dev_resources`, { node_ids: ids.join(',') || null });
  return options.json
    ? data
    : data.dev_resources.map((item) => `${item.node_id} "${item.name}" ${item.url}`).join('\n');
}

const FILE_COMMANDS = {
  meta: ({ key }) => get(`/v1/files/${key}/meta`),
  tree,
  spec,
  render,
  images,
  components,
  styles,
  comments,
  versions,
  'dev-resources': devResources,
};

async function run(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ...Object.fromEntries(
        ['ids', 'depth', 'file-version', 'search', 'format', 'scale', 'out'].map((name) => [name, { type: 'string' }])
      ),
      open: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, target] = positionals;
  if (!command || values.help) return HELP;
  if (command === 'login') return login();
  if (command === 'whoami') return get('/v1/me');
  if (command === 'get') {
    if (!target) throw new CliError('Missing API path.');
    return get(target);
  }
  if (!Object.hasOwn(FILE_COMMANDS, command)) throw new CliError(`Unknown command: ${command}\n\n${HELP}`);
  return FILE_COMMANDS[command](parseLink(target), values);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const result = await run(process.argv.slice(2));
    console.log(typeof result === 'string' ? result || 'Nothing found.' : JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof CliError || error.code?.startsWith('ERR_PARSE_ARGS') ? error.message : error);
    process.exitCode = 1;
  }
}
