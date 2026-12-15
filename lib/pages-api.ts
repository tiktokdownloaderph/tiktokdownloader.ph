import { apiError } from "./api-error";
import { createDownloadHandler } from "./download-media";
import { createTikTokService, getExtractorConfig, type VideoEnvironment } from "./tiktok-service";
import { withTransientRetry } from "./upstream-fetch";

export type ApiContext = { request: Request; env: VideoEnvironment };

export function createPagesHandlers(fetcher: typeof fetch = fetch) {
  const upstream = withTransientRetry(fetcher);
  let previous: VideoEnvironment | undefined;
  let service: ReturnType<typeof createTikTokService> | undefined;

  async function tiktok({ request, env }: ApiContext) {
    try {
      if (request.method !== "GET") return apiError("METHOD_NOT_ALLOWED", "Use GET.", 405, { Allow: "GET" });
      const url = new URL(request.url).searchParams.get("url");
      if (!url) return apiError("INVALID_URL", "url required", 400);
      if (url.length > 4096) return apiError("INVALID_URL", "The video URL is too long.", 400);
      const config = getExtractorConfig(env);
      // Retain bounded deduplication/cooldowns per isolate without retaining old secret configurations.
      if (!service || !previous || ["EXTRACTOR_BACKEND_URL", "EXTRACTOR_API_KEY", "TIKWM_API_KEY"].some(key =>
        env[key as keyof VideoEnvironment] !== previous![key as keyof VideoEnvironment])) {
        previous = { ...env };
        service = createTikTokService({ fetcher: upstream, getExtractor: () => config, getApiKey: () => env.TIKWM_API_KEY });
      }
      const result = await service.load(url);
      const headers: Record<string, string> = {
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "X-Video-Access": config ? "render" : env.TIKWM_API_KEY?.trim() ? "keyed" : "public",
      };
      if (result.retryAfter) headers["Retry-After"] = String(result.retryAfter);
      if (result.fallbackStatus) headers["X-Video-Fallback"] = result.fallbackStatus;
      return Response.json(result.body, { status: result.status, headers });
    } catch {
      return apiError("SERVICE_UNAVAILABLE", "Video service is temporarily unavailable.", 503);
    }
  }

  async function download({ request, env }: ApiContext) {
    if (request.method !== "GET") return apiError("METHOD_NOT_ALLOWED", "Use GET.", 405, { Allow: "GET" });
    try {
      return await createDownloadHandler({ fetcher: upstream, getExtractor: () => getExtractorConfig(env) })(request);
    } catch {
      return apiError("DOWNLOAD_FAILED", "Download is temporarily unavailable.", 502);
    }
  }
  return { tiktok, download };
}

export const pagesHandlers = createPagesHandlers();
