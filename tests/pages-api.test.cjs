const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const loaded = new Map();
function load(file) {
  const filename = path.resolve(__dirname, '..', file);
  if (loaded.has(filename)) return loaded.get(filename).exports;
  const mod = new Module(filename, module);
  loaded.set(filename, mod);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = id => id.startsWith('@/') ? load(id.slice(2) + '.ts') : id.startsWith('.')
    ? load(path.relative(path.resolve(__dirname, '..'), path.resolve(path.dirname(filename), id + '.ts'))) : original(id);
  mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, filename);
  return mod.exports;
}
const { createPagesHandlers } = load('lib/pages-api.ts');
const { authorDetails, getExtractorConfig } = load('lib/tiktok-service.ts');
const { withTransientRetry } = load('lib/upstream-fetch.ts');
const env = { EXTRACTOR_BACKEND_URL: 'https://test.onrender.com', EXTRACTOR_API_KEY: 'unit-test-not-a-real-key-123456789012' };
const media = env.EXTRACTOR_BACKEND_URL + '/media/' + 'A'.repeat(43);
const context = (pathname, extra = {}) => ({ env, request: new Request('https://tiktokdownloader.ph' + pathname), ...extra });

test('Pages API validates requests without any provider calls and emits JSON', async () => {
  const handlers = createPagesHandlers(async () => { throw new Error('Must not fetch'); });
  for (const [method, pathname] of [['tiktok', '/api/tiktok'], ['download', '/api/download']]) {
    const response = await handlers[method](context(pathname));
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'INVALID_URL');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const wrong = await handlers[method](context(pathname, { request: new Request('https://example.com' + pathname, { method: 'POST' }) }));
    assert.equal(wrong.status, 405);
    assert.equal(wrong.headers.get('allow'), 'GET');
  }
});

test('Pages reads secrets from context bindings, derives real author, and does not invent watermark media', async () => {
  const handlers = createPagesHandlers(async (url, options) => {
    assert.equal(url, env.EXTRACTOR_BACKEND_URL + '/extract');
    assert.equal(options.headers.Authorization, 'Bearer ' + env.EXTRACTOR_API_KEY);
    return Response.json({ hdUrl: media });
  });
  const response = await handlers.tiktok(context('/api/tiktok?url=' + encodeURIComponent('https://www.tiktok.com/@livbedumb/video/7664638157358517534')));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-video-access'), 'render');
  assert.equal(data.author, 'livbedumb');
  assert.equal(data.authorUrl, 'https://www.tiktok.com/@livbedumb');
  assert.equal(data.wmUrl, '');
  assert.ok(!JSON.stringify(data).includes(env.EXTRACTOR_API_KEY));
});

test('author metadata wins over submitted username; unknown creators are neutral and unlinked', () => {
  assert.deepEqual(authorDetails('tiktok', '', '#', 'https://www.tiktok.com/@livbedumb/video/123'), {
    author: 'livbedumb', authorUrl: 'https://www.tiktok.com/@livbedumb',
  });
  assert.deepEqual(authorDetails('Creator', 'real.creator', '#', 'https://www.tiktok.com/@old/video/123'), {
    author: 'Creator', authorUrl: 'https://www.tiktok.com/@real.creator',
  });
  for (const value of ['https://vm.tiktok.com/short/', 'https://www.tiktok.com/@_/video/123', 'https://evil.example/@fake']) {
    assert.deepEqual(authorDetails('', '', '#', value), { author: 'Hindi kilalang creator', authorUrl: '' });
  }
});

test('invalid or missing extractor bindings never become arbitrary fetch destinations', () => {
  assert.equal(getExtractorConfig({ ...env, EXTRACTOR_BACKEND_URL: 'https://evil.example/' }), undefined);
  assert.equal(getExtractorConfig({ ...env, EXTRACTOR_API_KEY: '' }), undefined);
  assert.equal(getExtractorConfig(env).url, env.EXTRACTOR_BACKEND_URL);
});

test('download starts streaming before the upstream finishes', async () => {
  let controller;
  const body = new ReadableStream({ start(c) { controller = c; c.enqueue(new Uint8Array([1, 2])); } });
  const handlers = createPagesHandlers(async () => new Response(body, { headers: { 'content-type': 'video/mp4' } }));
  const response = await handlers.download(context('/api/download?url=' + encodeURIComponent(media)));
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  assert.deepEqual([...((await reader.read()).value)], [1, 2]);
  controller.enqueue(new Uint8Array([3]));
  controller.close();
  assert.deepEqual([...((await reader.read()).value)], [3]);
  assert.equal((await reader.read()).done, true);
});

test('download errors are sanitized JSON, including expired media and timeouts', async () => {
  for (const [fetcher, status, code] of [
    [async () => new Response('expired', { status: 410 }), 410, 'DOWNLOAD_UNAVAILABLE'],
    [async () => { throw new DOMException('secret upstream URL', 'TimeoutError'); }, 504, 'UPSTREAM_TIMEOUT'],
    [async () => new Response('<html>challenge</html>'), 502, 'DOWNLOAD_UNAVAILABLE'],
  ]) {
    const response = await createPagesHandlers(fetcher).download(context('/api/download?url=' + encodeURIComponent(media)));
    assert.equal(response.status, status);
    assert.equal((await response.json()).code, code);
  }
});

test('transient retry is bounded, cancels rejected bodies, and does not retry quota responses', async () => {
  let calls = 0;
  const fetcher = withTransientRetry(async () => ++calls === 1 ? new Response('busy', { status: 503 }) : new Response('ok'));
  assert.equal((await fetcher('https://example.com')).status, 200);
  assert.equal(calls, 2);
  calls = 0;
  const limited = withTransientRetry(async () => { calls++; return new Response('', { status: 429 }); });
  assert.equal((await limited('https://example.com')).status, 429);
  assert.equal(calls, 1);
  calls = 0;
  const fail = withTransientRetry(async () => { calls++; throw new TypeError('network error'); });
  await assert.rejects(fail('https://example.com'));
  assert.equal(calls, 2);
});

test('warmer calls only public health and validates destination without secrets', async () => {
  const { pingExtractor } = load('workers/extractor-warmer/index.ts');
  await pingExtractor(env, async (url, options) => {
    assert.equal(url, env.EXTRACTOR_BACKEND_URL + '/health');
    assert.equal(options.headers, undefined);
    assert.equal(options.redirect, 'manual');
    return Response.json({ ready: true });
  });
  await assert.rejects(pingExtractor({ EXTRACTOR_BACKEND_URL: 'http://localhost/' }));
});

test('warmer fails closed on redirects and unhealthy responses without following them', async () => {
  const { pingExtractor } = load('workers/extractor-warmer/index.ts');
  for (const status of [302, 401, 503]) {
    let calls = 0;
    await assert.rejects(pingExtractor(env, async (_url, options) => {
      calls++;
      assert.equal(options.redirect, 'manual');
      return new Response('', { status, headers: { location: 'https://other.example/' } });
    }), new RegExp(String(status)));
    assert.equal(calls, 1);
  }
});

test('only API paths invoke Functions; Pages and warmer do not import Next', () => {
  const routes = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/_routes.json')));
  assert.deepEqual(routes.include, ['/api/*']);
  assert.deepEqual(routes.exclude, []);
  for (const file of ['functions/api/tiktok.ts', 'functions/api/download.ts', 'lib/pages-api.ts', 'workers/extractor-warmer/index.ts']) {
    assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), /from ["'](?:next|@opennextjs)/);
  }
});
