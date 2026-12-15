export const PAGES_ORIGIN = "https://tiktokdownloader-ph-pages.pages.dev";
export const LEGACY_ASSET_ORIGIN = "https://8bb827e2-tiktokdownloader-ph.tiktokdownloader-ph.workers.dev";

export function createProxy(fetcher: typeof fetch = fetch) {
  return async (request: Request) => {
    const incoming = new URL(request.url);
    const target = new URL(PAGES_ORIGIN);
    target.pathname = incoming.pathname;
    target.search = incoming.search;
    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.delete("cf-workers-version-overrides");
    headers.delete("cloudflare-workers-version-overrides");
    headers.set("X-Forwarded-Host", incoming.host);
    headers.set("X-Forwarded-Proto", "https");
    const init: RequestInit = {
      method: request.method, headers, redirect: "manual",
      body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(180000)]),
    };
    try {
      let upstream = await fetcher(new Request(target, init));
      let legacyAsset = false;
      // Older open tabs can still request the previous build's hashed JS/CSS.
      if (upstream.status === 404 && ["GET", "HEAD"].includes(request.method) && incoming.pathname.startsWith("/_next/static/")) {
        const old = new URL(LEGACY_ASSET_ORIGIN);
        old.pathname = incoming.pathname;
        old.search = incoming.search;
        const fallback = await fetcher(new Request(old, { ...init, body: undefined }));
        if (fallback.ok && /(?:javascript|css|font|octet-stream)/i.test(fallback.headers.get("content-type") || "")) {
          await upstream.body?.cancel();
          upstream = fallback;
          legacyAsset = true;
        } else await fallback.body?.cancel();
      }
      const responseHeaders = new Headers(upstream.headers);
      responseHeaders.set("X-Site-Backend", "cloudflare-pages");
      if (legacyAsset) responseHeaders.set("X-Legacy-Asset", "1");
      const location = responseHeaders.get("location");
      if (location) {
        const redirect = new URL(location, target);
        if (redirect.origin === PAGES_ORIGIN) {
          responseHeaders.set("location", incoming.origin + redirect.pathname + redirect.search + redirect.hash);
        }
      }
      if (incoming.pathname.startsWith("/api/")) responseHeaders.set("Cache-Control", "no-store");
      return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
    } catch {
      const responseHeaders = { "Cache-Control": "no-store", "X-Site-Backend": "cloudflare-pages" };
      if (incoming.pathname.startsWith("/api/")) {
        return Response.json({ code: "SERVICE_UNAVAILABLE", error: "The service is temporarily unavailable. Please try again." }, { status: 503, headers: responseHeaders });
      }
      return new Response("Temporarily unavailable. Please try again.", { status: 503, headers: responseHeaders });
    }
  };
}

export default { fetch: createProxy() };
