const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const routes = ['/', ...fs.readdirSync(path.join(root, 'app')).filter(name =>
  fs.existsSync(path.join(root, 'app', name, 'page.tsx'))).map(name => '/' + name)];
function snapshot(directory) {
  const result = {};
  for (const route of routes) {
    const file = path.join(directory, route === '/' ? 'index.html' : route.slice(1) + '.html');
    const html = fs.readFileSync(file, 'utf8');
    result[route] = [...html.matchAll(/<title>[^<]*<\/title>|<meta\b[^>]*>|<link\b[^>]*>/g)]
      .map(match => match[0]).filter(tag => !tag.startsWith('<link') || /rel="(?:canonical|alternate)"/.test(tag)).sort();
  }
  for (const name of ['robots.txt', 'sitemap.xml']) {
    const candidate = path.join(directory, name);
    const file = fs.existsSync(candidate) && fs.statSync(candidate).isFile() ? name : name + '.body';
    result[name] = fs.readFileSync(path.join(directory, file), 'utf8');
  }
  return result;
}
const [mode, baseline] = process.argv.slice(2);
if (!baseline) throw new Error('Supply a baseline JSON path outside the repository.');
if (mode === '--capture') {
  fs.writeFileSync(baseline, JSON.stringify(snapshot(path.join(root, '.next/server/app')), null, 2));
  console.log(`Captured SEO baseline for ${routes.length} pages.`);
} else {
  assert.deepEqual(snapshot(path.join(root, 'out')), JSON.parse(fs.readFileSync(baseline, 'utf8')));
  console.log(`SEO parity passed for ${routes.length} pages, robots.txt and sitemap.xml.`);
}
