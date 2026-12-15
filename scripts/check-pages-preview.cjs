const fs = require('node:fs');
const assert = require('node:assert/strict');
const base = process.argv[2];
const baselineFile = process.argv[3];
if (!base || !baselineFile || !/^https?:\/\//.test(base)) throw new Error('Usage: node scripts/check-pages-preview.cjs <preview URL> <SEO baseline JSON>');
async function get(path, options = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(base.replace(/\/$/, '') + path, { ...options, signal: AbortSignal.timeout(40000) });
      return { response, text: await response.text() };
    } catch (error) {
      if (attempt) throw new Error(`${path}: ${error.message}`);
    }
  }
}
const tags = html => [...html.matchAll(/<title>[^<]*<\/title>|<meta\b[^>]*>|<link\b[^>]*>/g)]
  .map(match => match[0]).filter(tag => !tag.startsWith('<link') || /rel="(?:canonical|alternate)"/.test(tag)).sort();
async function main() {
  const baseline = JSON.parse(fs.readFileSync(baselineFile, 'utf8'));
  for (const [route, expected] of Object.entries(baseline)) {
    const { response, text } = await get(route.startsWith('/') ? route : '/' + route);
    assert.equal(response.status, 200, route);
    if (route === 'robots.txt' && process.argv.includes('--allow-managed-robots-prefix') && text !== expected) {
      assert.ok(text.includes('# BEGIN Cloudflare Managed content') && text.endsWith(expected), 'Original robots directives must remain intact after Cloudflare-managed content');
      console.log('robots.txt: Cloudflare zone adds managed crawler rules; original directives preserved');
    } else assert.deepEqual(route.startsWith('/') ? tags(text) : text, expected, route);
    console.log(`${route}: 200, SEO parity passed`);
  }
  for (let i = 0; i < 20; i++) {
    for (const route of ['/api/tiktok', '/api/download']) {
      const { response, text } = await get(route + '?diagnostic=' + i);
      assert.equal(response.status, 400, route);
      assert.match(response.headers.get('content-type'), /application\/json/);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(JSON.parse(text).code, 'INVALID_URL');
    }
  }
  console.log('40 API validation requests passed; no 500/1102 responses.');
  for (const [route, status] of [['/download-ang-larawan-at-slide-ng-tiktok', 308], ['/not-a-real-page-diagnostic', 404], ['/api/not-a-real-route', 404]]) {
    const { response } = await get(route, { redirect: 'manual' });
    assert.equal(response.status, status, route);
    if (status === 308) assert.equal(new URL(response.headers.get('location'), base).pathname, '/tiktok-photo-downloader');
    console.log(`${route}: ${status}`);
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
