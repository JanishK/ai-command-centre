export class ProviderError extends Error {
  constructor(public status: number, message: string, public reauth = false) {
    super(message);
  }
}

/** fetch wrapper for provider REST APIs with timeouts and safe error messages. */
export async function providerFetch<T>(url: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.token) headers.set("Authorization", `Bearer ${init.token}`);
  const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: { message?: string } | string; error_description?: string };
      detail = typeof body.error === "string" ? `${body.error}${body.error_description ? `: ${body.error_description}` : ""}` : body.error?.message ?? "";
    } catch { /* non-JSON */ }
    throw new ProviderError(res.status, `Provider returned ${res.status}${detail ? ` (${detail.slice(0, 200)})` : ""}`, res.status === 401);
  }
  if (res.status === 202 || res.status === 204) return {} as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}
