# Static Pages Migration

## Current Live Setup: No DNS Cutover

The December 15 live switch keeps `tiktokdownloader.ph` attached to the existing
`tiktokdownloader-ph` Worker. Its runtime is now a tiny streaming proxy to the
Pages production project, not OpenNext. **Do not follow the older domain-removal
procedure below unless a separate direct-Pages domain cutover is requested.**

- Pages production commit: `e870f86`; backend origin: `https://tiktokdownloader-ph-pages.pages.dev`.
- Active proxy version: `14f6b9e3-75fd-44fd-b9fc-c18c13504eb4`.
- Active deployment: `31029362-0963-435e-8085-2c1857e8bbf2`.
- Preserved OpenNext rollback version: `8bb827e2-15ff-439a-998b-54a84d76b029`.
- No custom domain, DNS record, certificate, or www redirect was removed or modified.
- `www` still returns 301 to `https://tiktokdownloader.ph/`.
- The new version was tested inactive, then at 0% public traffic with explicit version overrides on the real domain, before promotion to 100%.
- Sampled live-host override executions used 1 ms CPU with no exceptions. This is a sample, not an uptime or load guarantee.
- Ordinary post-promotion traffic passed all 18 pages' metadata checks, sitemap, 40 API validation requests, redirects/404s, real MP4/MP3 streaming and desktop/mobile rendering checks. `X-Site-Backend: cloudflare-pages` identifies the new path; `x-opennext` is absent on those pages.
- The public zone prepends Cloudflare-managed crawler policy to robots.txt. Its original source directives remain intact; the policy was not changed during this migration. The audit's explicit `--allow-managed-robots-prefix` flag checks that exception without weakening preview checks by default.
- Native proxy files: `workers/pages-proxy/index.ts` and `workers/pages-proxy/wrangler.jsonc`. They import no Next/OpenNext code. HTTP requests and response bodies stream directly; no media caching/buffering is added.
- Older hashed assets missing on Pages fall back only to the pinned old Worker's version-preview asset URL. This was verified against an actual previous-build JS file. Keep that version and its preview URL available; do not delete it or disable version previews without replacing this fallback. Normal pages and APIs never fall back to the failing OpenNext runtime.
- Keep Git auto-deploy disconnected on the existing Worker. Main pushes deploy Pages, which the proxy follows automatically. Do not point the proxy to the apex hostname: that would loop.
- Workers Free limits still apply to this front proxy (including the shared daily request allowance). Static Pages assets behind it do not remove the front Worker's invocation count; API requests also invoke Pages Functions. No paid resource was created.

### Rollback Without DNS Changes

The old version already had CPU-limit failures. Rollback restores that prior
state; it is not a cure for those original failures.

```powershell
npx wrangler versions deploy 8bb827e2-15ff-439a-998b-54a84d76b029@100 --config workers/pages-proxy/wrangler.jsonc --yes
```

Or open the existing Worker > Deployments, choose the preserved November 24
version and deploy it to 100%. Do not detach domains or change DNS for rollback.
For proxy updates, upload an inactive version with `wrangler versions upload`,
test it, then use `wrangler versions deploy`; do not deploy archived OpenNext code.

## Architecture

- All 18 pages, assets, robots.txt and sitemap.xml are exported to `out/` by `npm run build`.
- `public/_routes.json` invokes Pages Functions ONLY for `/api/*`. Do not broaden this to `/*`.
- `functions/api/tiktok.ts` and `functions/api/download.ts` use native Fetch/Streams; no Next/OpenNext runtime or Node compatibility flag.
- The original Worker configuration is archived in `wrangler.opennext.jsonc`. Do NOT deploy it as part of Pages setup.
- `open-next.config.ts` and the existing OpenNext dependency are retained for rollback, not loaded by Pages.
- Images are unoptimized static files. Old `/_next/image` URLs are intentionally not supported.
- Pages Functions still use the Workers Free CPU/request allowance. Verify deployed CPU and error metrics; local timings cannot prove compliance with the 10 ms limit.
- Existing Render/TikWM/free fallback services retain their independent quotas and availability limits.

## Environment Values

Set these on the NEW Pages project under Settings > Variables and Secrets for BOTH Preview and Production, then redeploy:

| Name | Type | Value |
| --- | --- | --- |
| EXTRACTOR_BACKEND_URL | Variable | https://tiktok-extractor-test.onrender.com |
| EXTRACTOR_API_KEY | Secret | Same private value as Render, at least 32 characters |
| TIKWM_API_KEY | Optional secret | Existing valid TikWM API key, if available |
| NEXT_PUBLIC_GA_ID | Optional build variable | Preserve the current analytics ID if configured |

No NEXT_PUBLIC secret, Render password, PORT, or manual NODE_ENV is needed.
Bindings are read from Pages' `context.env`, not `process.env`.
Never put the extractor key into Git, client bundles, URLs, or command-line arguments.

## Local Checks

```powershell
npm ci
npm run build
npm run build:functions
npm test
npx wrangler pages dev out --port 8788 --env-file .env.local
```

Preview URL: http://localhost:8788
The existing ignored `.env.local` supplies local-only bindings; it is not uploaded.
`npm run dev` still runs the frontend in Next dev, but API testing must use the Pages preview.
When capturing SEO parity BEFORE migrating, run:

```powershell
node scripts/verify-pages.cjs --capture "$env:TEMP/tiktok-pages-seo-baseline.json"
```

After the export, compare against that same baseline:

```powershell
node scripts/verify-pages.cjs --compare "$env:TEMP/tiktok-pages-seo-baseline.json"
```

## Hosted Preview First

1. Do not push this migration to the existing Worker's auto-deployed main branch yet. Use a dedicated preview branch (for example `static-pages-preview`).
2. In Cloudflare > Workers & Pages > Create > Pages > Connect to Git, select the existing GitHub repository. This creates a separate Pages project, NOT another API Worker.
3. Name the project `tiktokdownloader-ph-pages`. Use production branch `main`, enable preview builds for `static-pages-preview`, set framework preset to None, build command `npm run build`, and output directory `out`. The old main branch may fail its initial export build; do not attach the domain. The migration branch must pass its preview build first.
4. Set the Preview bindings listed above, then rebuild the preview branch. Do not use the OpenNext build/deploy command. Pages automatically bundles the root `functions/` directory.
5. Alternatively, after creating the intended Pages project and authenticating with `npx wrangler login`, `npm run deploy:pages:preview` uploads only a preview branch. It never moves the custom domain. Do not create a Direct Upload project if you intend to use Git integration later.
6. Check every URL on the branch's `pages.dev` preview: static pages, direct refreshes, client navigation, metadata, canonical/hreflang, 404s, redirects, robots, sitemap, images and PWA. Canonical URLs must STILL point to https://tiktokdownloader.ph, not pages.dev. Cloudflare preview noindex headers are expected on preview only.
7. Check real video and audio loads/downloads, private/invalid links, missing watermark variants and unknown authors. Repeat empty-URL validation requests; these must consistently return JSON 400, not 500/1102.
8. Check Functions CPU/error metrics and logs on the DEPLOYED preview; keep it on Free. Do not cut over if 1102 occurs. Static requests must not invoke Functions. Other Workers share the account's daily Free request allowance.

## Scheduled Extractor Health Check

Pages Functions do not support Cron Triggers. A separate tiny schedule-only Worker is required; the website and both APIs remain in one Pages project and one domain.

```powershell
npx wrangler deploy --config workers/extractor-warmer/wrangler.jsonc --dry-run
npx wrangler deploy --config workers/extractor-warmer/wrangler.jsonc
```

- Worker name: `tiktokdownloader-extractor-warmer`.
- Schedule: `*/10 * * * *` (UTC, every 10 minutes).
- GETs only the extractor's public `/health` endpoint; no key and no extraction/conversion calls. Uses `redirect: manual` and rejects non-2xx statuses without following redirects, compatible with the pinned Workers runtime. Each invocation logs a small status/outcome record.
- No HTTP route, custom domain, or workers.dev endpoint. It has no effect on site routing.
- To disable, remove the Cron Trigger in its dashboard. Monitor failed invocations rather than assuming permanent uptime.
- Render Free still allows restarts/suspension and has shared workspace instance-hour/bandwidth limits. Keeping one service warm uses roughly 720-744 hours/month out of the workspace's 750-hour allowance; additional free services can exhaust it sooner. This is not an uptime guarantee.

## Low-Traffic Domain Cutover (Manual, Only After Preview Passes)

1. Screenshot/export the existing Worker's domain/routes and DNS settings. Keep its last working deployment/version and secrets intact for rollback. Do not delete the Worker.
2. Disable the old `tiktokdownloader-ph` Worker's Git auto-build/deploy trigger before merging the migration. This prevents the Pages configuration being deployed into the old Worker.
3. On the NEW Pages project, enable production deployments and the desired preview-branch builds (both were disabled during provisioning). Merge the approved preview branch to main and let its production deployment complete. Check its production `pages.dev` URL and Production bindings again before touching DNS.
4. During the chosen low-traffic window, remove `tiktokdownloader.ph` from the old Worker's Custom Domains (and any old catch-all route that targets it). Record exactly what was removed.
5. Immediately use NEW Pages project > Custom domains > Set up a custom domain > `tiktokdownloader.ph`. Follow Cloudflare's same-zone DNS instructions; let Pages create/replace the required record. Do not manually guess a DNS target or leave conflicting Worker routes. Do not transfer www unless it is currently in use; preserve any existing www-to-apex redirect.
6. Wait for domain/certificate status Active. Purge the site's Cloudflare cache once AFTER Pages is active. Do not enable Cache Everything for `/api/*`; both Functions explicitly return no-store.
7. Verify the live homepage and all page URLs, redirects, sitemap, canonical/alternate tags, headers, real video/audio downloads, PWA/offline behavior and API errors. Confirm there is no production `X-Robots-Tag: noindex` left from preview.
8. Watch error rates and CPU for at least one real traffic window. Keep the old Worker available until stable. If gates fail, remove the Pages custom domain, restore the previous Worker domain/route and DNS exactly as recorded, and purge the cache. Do not delete either project while diagnosing.

## Service Worker and Cache Safety

- The new worker uses `tiktokdownloader-offline-v2-pages`, calls skipWaiting after caching the offline page, deletes the old owned offline caches, and claims clients.
- Registration explicitly checks for an update. The existing worker never cached page HTML, JavaScript, API responses, downloads or media; neither does this one.
- `/sw.js` is no-store; hashed `/_next/static/*` assets are immutable; other Pages files use normal revalidation. Unrelated caches are not deleted.
- No forced navigation/reload interrupts active downloads. Existing already-open tabs can still hold the old document in memory until refreshed; refresh/reopen them after cutover. Do not indiscriminately unregister all service workers or clear unrelated site storage.
- Install identity, scope, manifest, icons and offline fallback remain unchanged.

## Validation Status

Local original and static builds passed; 18-page SEO tags plus robots.txt/sitemap.xml matched exactly. Tests cover API bindings, author handling, JSON errors, retries, streaming and PWA cache boundaries. Real Render-backed MP4 and MP3 stream prefixes were verified through local Pages. Hosted preview metrics and production cutover remain separate gates; no production domain change is implied by these local checks.

### Hosted Preview, December 15, 2026

- Project `tiktokdownloader-ph-pages` is Git-connected to the existing repository, with automatic production and preview Git builds initially disabled. No custom domains are attached.
- Preview: https://static-pages-preview.tiktokdownloader-ph-pages.pages.dev
- Immutable deployment: https://e8bf641d.tiktokdownloader-ph-pages.pages.dev
- Preview and Production extractor bindings were set from the existing ignored local configuration. No TikWM key or analytics ID was present locally to copy.
- All 18 pages plus robots.txt/sitemap.xml passed hosted SEO parity checks. Forty API validation requests returned JSON 400 with no 500/1102. The photo migration returned 308; unknown pages and API routes returned 404.
- A real public video loaded via Render with the correct username/profile; hosted MP4 (`ftyp`) and MP3 (`ID3`) stream prefixes passed.
- Local desktop/mobile rendering, image and watermark checks passed. Hosted desktop rendering passed; hosted mobile browser checks encountered local transport errors (connection reset/QUIC), so that hosted check remains open.
- Browser inspection confirmed the v2 service worker controls the local page, the old offline cache is removed, and the fallback document is cached with status 200. Playwright's forced-offline navigation instead displayed the browser network-error page; navigation requests were not observed by the service-worker fetch listener in that run. Unit-level offline fallback tests pass, but a real-browser offline relaunch check is still required before cutover.
- Warmer deployed with `*/10 * * * *`, version `62943812-f86e-4357-9d35-e07eb18cf950`. No site route was added.
- Preview CPU analytics were not yet populated at inspection; confirm Free-plan CPU usage before cutover. The existing live Worker's separate metrics still showed roughly 87 ms median CPU, and it has not been changed.
- The initial Next.js 16.4.3 build emitted a security-upgrade warning. This was subsequently addressed with the approved patch update described below.
- Production DNS, domain mapping and existing Worker deployment are untouched. Migration source changes are local until committed/pushed deliberately to a preview branch.

### H.264 and Next.js Patch Follow-Up

- Next.js was upgraded from 16.4.3 to 16.4.6, with matching lockfile/env/SWC packages. The production static build and all 44 API/PWA tests passed. npm audit no longer reports Next.js as vulnerable; other existing dependency advisories remain outside this scoped update.
- New immutable preview: https://15a8468b.tiktokdownloader-ph-pages.pages.dev. The `static-pages-preview` alias points to it. Hosted 18-page SEO parity and 40 JSON validation requests passed again.
- Extractor branch commit `fc9b0aa` prefers explicit TikTok H.264 formats, then other H.264 codec variants, with HEVC fallback only when no compatible H.264 candidate exists. It retains progressive audio/video, trusted-host, DRM and protocol checks. It does not transcode video.
- All 18 Python extractor tests passed, including real MP3 conversion regressions. Render health confirms `formatPolicy: h264-first-v1` is live.
- A fresh public-video download through the new Pages preview was inspected with FFmpeg: H.264 High / avc1, 720x1280, 30 fps; one frame decoded successfully.
- The Pages API result cache namespace changed to avoid reusing HEVC results from the previous policy. Extractor restarts clear its own in-memory result cache.
- Production Worker deployment was checked read-only and still points to its November 24 version. No domain/DNS cutover or main-branch push was performed.
- The local C: drive was full. Only this project's generated `.next`/`.open-next` output was cleared. The local `.next` path is now a junction to `D:\CodexTemp\tiktokdownloader-20261215\next`, with dependency resolution linked back to this checkout; this machine-only arrangement is ignored by Git. Python test dependencies and the downloaded codec-verification sample are isolated under the same D: folder.

### Warmer Compatibility Correction

- The first warmer used `redirect: error`, unsupported under its pinned Workers runtime without a newer compatibility flag. A real workerd scheduled invocation reproduced the immediate TypeError before any outbound health request.
- The dashboard exception supplied by the user confirmed the same unsupported redirect-mode failure on every run. A scan of `functions/` and its `lib/` dependencies found no `redirect: error` usage; extractor/fallback/download redirect handling already uses manual mode.
- Changed to `redirect: manual`, reject non-2xx responses without following Location, call public `/health` without authentication, and log small status/elapsed-time or failure records.
- Local scheduled invocation now returns 200. All 45 Node API/PWA tests pass, including a regression test for redirect/401/503 rejection.
- Corrected warmer deployment: `cb818f30-6e61-48fb-b290-6b92ea1fe198`, with the original `*/10 * * * *` schedule retained. Historical error counters are not reset by deployment.
- Live real-time logs confirmed the next scheduled invocation at 2026-12-15 17:30:41 UTC (22:30:41 Pakistan time): outcome `ok`, HTTP 200, elapsed 255 ms, CPU time 1 ms, no exceptions. This verifies a real deployed cron execution, not only the local test.
- Pages auto-build pause was explicitly confirmed: `production_deployments_enabled: false`, `preview_deployment_setting: none`. This was intentional during preview validation and must be resumed before the planned main-branch production build. No custom-domain/DNS changes were made during this correction.
