import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { get, parseLink } from './figma.mjs';
import { formatNode, imageRefs } from './format.mjs';

describe('parseLink', () => {
  it('reads the file key and node id', () => {
    assert.deepEqual(parseLink('https://www.figma.com/design/abc123/Name?node-id=12-34&t=x'), {
      key: 'abc123', mainKey: 'abc123', id: '12:34',
    });
  });
  it('keeps both keys of a branch link', () => {
    assert.deepEqual(parseLink('https://www.figma.com/design/main1/branch/branch2/Name'), {
      key: 'branch2', mainKey: 'main1', id: null,
    });
  });
  it('accepts a bare key and rejects other sites', () => {
    assert.equal(parseLink('abc123').key, 'abc123');
    assert.throws(() => parseLink('https://notfigma.com/design/abc123/Name'), /Not a Figma file link/);
  });
});

describe('get', () => {
  for (const path of ['https://example.com/v1/me', '//example.com/v1/me']) {
    it(`never sends the token to ${path}`, async (t) => {
      const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected request'); });
      await assert.rejects(get(path, {}, 'token'), /Only https:\/\/api\.figma\.com/);
      assert.equal(fetch.mock.callCount(), 0);
    });
  }
  it('retries after a short rate limit and stops on a long one', async (t) => {
    const limited = (seconds) => new Response('', { status: 429, headers: { 'retry-after': seconds } });
    const responses = [limited('0'), Response.json({ ok: true }), limited('9000')];
    t.mock.method(globalThis, 'fetch', async () => responses.shift());
    t.mock.method(console, 'error', () => {});
    assert.deepEqual(await get('/v1/me', {}, 'token'), { ok: true });
    await assert.rejects(get('/v1/me', {}, 'token'), /Try again in 9000s/);
  });
  it('sends the token only to Figma and refuses redirects', async (t) => {
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(url.origin, 'https://api.figma.com');
      assert.equal(options.headers['X-Figma-Token'], 'test-token');
      assert.equal(options.redirect, 'error');
      return Response.json({ ok: true });
    });
    assert.deepEqual(await get('/v1/me', {}, 'test-token'), { ok: true });
  });
});

describe('formatNode', () => {
  const card = {
    id: '1:1',
    name: 'Card',
    type: 'FRAME',
    layoutMode: 'VERTICAL',
    itemSpacing: 8,
    paddingTop: 16,
    absoluteBoundingBox: { x: 0, y: 0, width: 320, height: 100 },
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, opacity: 0.5 }],
    children: [
      {
        id: '1:2',
        name: 'Title',
        type: 'TEXT',
        characters: 'Hello',
        style: { fontFamily: 'Inter', fontWeight: 600, fontSize: 16, lineHeightPx: 24 },
        styles: { text: 'S:1' },
      },
      { id: '1:3', name: 'Button', type: 'INSTANCE', componentId: 'C:1' },
      { id: '1:4', name: 'Old', type: 'FRAME', visible: false, children: [{ id: '1:5', name: 'x', type: 'FRAME' }] },
    ],
  };
  const names = {
    styles: { 'S:1': { name: 'Body/M' } },
    components: { 'C:1': { name: 'Size=M', componentSetId: 'CS:1' } },
    componentSets: { 'CS:1': { name: 'Button' } },
  };

  it('prints one line per visible node', () => {
    assert.deepEqual(formatNode(card, names).split('\n'), [
      'FRAME "Card" 1:1 320x100 col gap=8 pad=16,0,0,0 fill=#ffffff/0.5',
      '  TEXT "Title" 1:2 text-style="Body/M" font="Inter 600 16/24" text="Hello"',
      '  INSTANCE "Button" 1:3 component="Button / Size=M"',
      '  FRAME "Old" 1:4 hidden',
    ]);
  });

  it('prints structure only in outline mode', () => {
    assert.equal(formatNode(card, names, { outline: true }).split('\n')[0], 'FRAME "Card" 1:1 320x100');
  });
});

it('collects image fills at any depth', () => {
  assert.deepEqual([...imageRefs([{ children: [{ fills: [{ type: 'IMAGE', imageRef: 'ref1' }] }] }])], ['ref1']);
});


it('runs the CLI from outside the plugin directory', () => {
  const cli = fileURLToPath(new URL('./figma.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, '--help'], { cwd: '/', encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Read-only Figma CLI/);
});

it('rejects an invalid render format before making an API request', () => {
  const cli = fileURLToPath(new URL('./figma.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'render', 'abc123', '--ids', '1:2', '--format', '../bad'], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid render format/);
});
