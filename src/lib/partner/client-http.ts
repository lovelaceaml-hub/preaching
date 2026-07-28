"use client";

const DEFAULT_TIMEOUT_MS = 12_000;
const pendingIdempotencyKeys = new Map<string, string>();

type ApiErrorPayload = {
  error?: {
    code?: string;
    message?: string;
  };
};

export class PartnerHttpError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "PartnerHttpError";
  }
}
function mutationSignature(path: string, init: RequestInit): string {
  return `${init.method ?? "GET"}:${path}:${typeof init.body === "string" ? init.body : ""}`;
}

function idempotencyKeyFor(path: string, init: RequestInit): {
  key: string | null;
  signature: string | null;
} {
  const method = (init.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return { key: null, signature: null };
  }
  const signature = mutationSignature(path, init);
  const existing = pendingIdempotencyKeys.get(signature);
  if (existing) return { key: existing, signature };
  const key = crypto.randomUUID();
  pendingIdempotencyKeys.set(signature, key);
  return { key, signature };
}

export async function partnerFetch<T>(
  path: string,
  init: RequestInit = {},
  options: {
    timeoutMs?: number;
    fallbackMessage?: string;
    redirectForStepUp?: boolean;
  } = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(new DOMException("Request timed out", "TimeoutError")),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const { key, signature } = idempotencyKeyFor(path, init);
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (key && !headers.has("Idempotency-Key")) headers.set("Idempotency-Key", key);

  const abortFromCaller = () => controller.abort(init.signal?.reason);
  init.signal?.addEventListener("abort", abortFromCaller, { once: true });

  try {
    const response = await fetch(path, {
      cache: "no-store",
      ...init,
      headers,
      signal: controller.signal,
    });
    const data = (await response.json().catch(() => null)) as ApiErrorPayload | T | null;
    if (!response.ok) {
      const payload = data as ApiErrorPayload | null;
      const code = payload?.error?.code ?? "request_failed";
      if (
        code === "step_up_required" &&
        options.redirectForStepUp !== false &&
        typeof window !== "undefined"
      ) {
        const returnTo = `${window.location.pathname}${window.location.search}`;
        window.location.assign(
          `/partner/access?stepUp=1&returnTo=${encodeURIComponent(returnTo)}`,
        );
      }
      if (signature) pendingIdempotencyKeys.delete(signature);
      throw new PartnerHttpError(
        payload?.error?.message ?? options.fallbackMessage ?? "The request could not be completed.",
        code,
        response.status,
      );
    }
    if (signature) pendingIdempotencyKeys.delete(signature);
    return data as T;
  } catch (error) {
    if (controller.signal.aborted && !init.signal?.aborted) {
      throw new PartnerHttpError(
        "This is taking longer than expected. Try again; your saved information is safe.",
        "request_timeout",
        408,
      );
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
    init.signal?.removeEventListener("abort", abortFromCaller);
  }
}
