type Environment = { EXTRACTOR_BACKEND_URL: string };

export async function pingExtractor(env: Environment, fetcher: typeof fetch = fetch) {
  const started = Date.now();
  const url = new URL(env.EXTRACTOR_BACKEND_URL);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".onrender.com") || url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Invalid extractor health origin");
  }
  // Manual redirects work on the pinned runtime and cannot send traffic to another origin.
  const response = await fetcher(url.origin + "/health", {
    method: "GET", cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(90000),
  });
  const healthy = response.ok;
  await response.body?.cancel();
  if (!healthy) throw new Error(`Extractor health returned ${response.status}`);
  return { status: response.status, elapsedMs: Date.now() - started };
}

export default {
  async scheduled(_event: unknown, env: Environment) {
    try {
      const result = await pingExtractor(env);
      console.info({ event: "extractor-health", outcome: "ok", ...result });
    } catch (error) {
      console.error({ event: "extractor-health", outcome: "failed", reason: error instanceof Error ? error.message : "Unknown error" });
      throw error;
    }
  },
};
