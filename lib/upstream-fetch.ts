// Retry only before returning a response body; never replay a partially streamed download.
export function withTransientRetry(fetcher: typeof fetch): typeof fetch {
  return async (input, init) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetcher(input, init);
        if (attempt || ![502, 503, 504].includes(response.status) || init?.signal?.aborted) return response;
        await response.body?.cancel();
      } catch (error) {
        if (attempt || init?.signal?.aborted || (error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name))) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  };
}
