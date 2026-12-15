export function apiError(code: string, error: string, status: number, extra: Record<string, string> = {}) {
  return Response.json({ code, error }, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra },
  });
}
