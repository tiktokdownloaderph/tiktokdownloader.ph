// Provision only a new, Git-connected Pages project. Never change DNS or an existing Worker.
const fs = require('node:fs');
const path = require('node:path');
const account = 'ce79619874309d80a31d0110a0970608';
const project = 'tiktokdownloader-ph-pages';
async function main() {
  const config = fs.readFileSync(path.join(process.env.APPDATA, 'xdg.config/.wrangler/config/default.toml'), 'utf8');
  const token = config.match(/^oauth_token\s*=\s*"([^"]+)"/m)?.[1];
  if (!token) throw new Error('Run npx wrangler login first.');
  const call = async (suffix, options = {}) => {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${suffix}`, {
      ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    const data = await response.json();
    return { status: response.status, ...data };
  };
  const existing = await call(`/pages/projects/${project}`);
  if (existing.success) {
    console.log(JSON.stringify({ project, exists: true, gitConnected: !!existing.result.source, domains: existing.result.domains }));
    return;
  }
  if (existing.status !== 404) throw new Error('Could not verify that the preview project does not exist.');
  const repository = await (await fetch('https://api.github.com/repos/tiktokdownloaderph/tiktokdownloader.ph', {
    headers: { 'User-Agent': 'tiktokdownloader-pages-migration' },
  })).json();
  if (!repository.id || !repository.owner?.id) throw new Error('Could not identify the existing GitHub repository.');
  const env_vars = {
    EXTRACTOR_BACKEND_URL: { type: 'plain_text', value: 'https://tiktok-extractor-test.onrender.com' },
  };
  if (!process.env.EXTRACTOR_API_KEY || process.env.EXTRACTOR_API_KEY.length < 32) throw new Error('Local extractor secret is missing or invalid.');
  for (const key of ['EXTRACTOR_API_KEY', 'TIKWM_API_KEY']) {
    if (process.env[key]) env_vars[key] = { type: 'secret_text', value: process.env[key] };
  }
  if (process.env.NEXT_PUBLIC_GA_ID) env_vars.NEXT_PUBLIC_GA_ID = { type: 'plain_text', value: process.env.NEXT_PUBLIC_GA_ID };
  const result = await call('/pages/projects', { method: 'POST', body: JSON.stringify({
    name: project, production_branch: 'main',
    build_config: { build_command: 'npm run build', destination_dir: 'out', root_dir: '' },
    source: { type: 'github', config: {
      owner: 'tiktokdownloaderph', owner_id: String(repository.owner.id),
      repo_name: 'tiktokdownloader.ph', repo_id: String(repository.id), production_branch: 'main',
      deployments_enabled: true, production_deployments_enabled: false, preview_deployment_setting: 'none',
    } },
    deployment_configs: {
      preview: { compatibility_date: '2026-10-30', env_vars },
      production: { compatibility_date: '2026-10-30', env_vars },
    },
  }) });
  if (!result.success) {
    console.log(JSON.stringify({ success: false, status: result.status, errors: result.errors?.map(error => ({ code: error.code, message: error.message })) }));
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ project: result.result.name, gitConnected: !!result.result.source, subdomain: result.result.subdomain, bindingNames: Object.keys(env_vars), autoProductionDeploys: false, customDomainsChanged: false }));
}
main().catch(() => { console.error('Preview provisioning failed; credentials and secret values are not logged.'); process.exitCode = 1; });
