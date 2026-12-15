const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const path = require('node:path');
const filename = path.join(__dirname, '../workers/pages-proxy/index.ts');
const mod = new Module(filename, module);
mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { createProxy, PAGES_ORIGIN, LEGACY_ASSET_ORIGIN } = mod.exports;

test('proxy has a fixed Pages destination and preserves path, query and method', async () => {
  const proxy = createProxy(async request => {
    assert.equal(request.url, PAGES_ORIGIN + '/api/tiktok?url=https%3A%2F%2Ftiktok.com%2Ftest');
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'manual');
    assert.equal(request.headers.get('host'), null);
    assert.equal(request.headers.get('x-forwarded-host'), 'tiktokdownloader.ph');
    return Response.json({ ok: true });
  });
  const response = await proxy(new Request('https://tiktokdownloader.ph/api/tiktok?url=https%3A%2F%2Ftiktok.com%2Ftest'));
  assert.equal(response.headers.get('x-site-backend'), 'cloudflare-pages');
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('downloads stream before completion without buffering or losing media headers', async () => {
  let controller;
  const stream = new ReadableStream({ start(c) { controller = c; c.enqueue(new Uint8Array([1, 2])); } });
  const proxy = createProxy(async () => new Response(stream, { headers: { 'content-type': 'video/mp4', 'content-disposition': 'attachment; filename=test.mp4' } }));
  const response = await proxy(new Request('https://tiktokdownloader.ph/api/download?url=test'));
  assert.equal(response.headers.get('content-disposition'), 'attachment; filename=test.mp4');
  const reader = response.body.getReader();
  assert.deepEqual([...((await reader.read()).value)], [1, 2]);
  controller.close();
  assert.equal((await reader.read()).done, true);
});

test('protocol-relative incoming paths cannot change the proxy destination', async () => {
  const proxy = createProxy(async request => {
    assert.equal(new URL(request.url).origin, PAGES_ORIGIN);
    return new Response('ok');
  });
  assert.equal((await proxy(new Request('https://tiktokdownloader.ph//evil.example/path'))).status, 200);
});

test('Pages-origin redirects stay on the visitor domain while external redirects are untouched', async () => {
  for (const [location, expected] of [[PAGES_ORIGIN + '/about?x=1', 'https://tiktokdownloader.ph/about?x=1'], ['https://example.com/', 'https://example.com/']]) {
    const response = await createProxy(async () => new Response(null, { status: 308, headers: { location } }))(new Request('https://tiktokdownloader.ph/old'));
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), expected);
  }
});

test('old hashed assets have a pinned-version fallback but APIs never fall back to OpenNext', async () => {
  let calls = 0;
  const proxy = createProxy(async request => {
    calls++;
    return request.url.startsWith(LEGACY_ASSET_ORIGIN)
      ? new Response('old JS', { headers: { 'content-type': 'application/javascript' } })
      : new Response('not found', { status: 404 });
  });
  const old = await proxy(new Request('https://tiktokdownloader.ph/_next/static/chunks/old.js'));
  assert.equal(await old.text(), 'old JS');
  assert.equal(old.headers.get('x-legacy-asset'), '1');
  assert.equal(calls, 2);
  calls = 0;
  assert.equal((await proxy(new Request('https://tiktokdownloader.ph/api/missing'))).status, 404);
  assert.equal(calls, 1);
});

test('provider failures produce sanitized no-store errors and HEAD responses stay bodyless', async () => {
  const response = await createProxy(async () => { throw new Error('private upstream details'); })(new Request('https://tiktokdownloader.ph/api/download'));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'SERVICE_UNAVAILABLE');
  const head = await createProxy(async () => new Response(null))(new Request('https://tiktokdownloader.ph/', { method: 'HEAD' }));
  assert.equal(head.body, null);
});
