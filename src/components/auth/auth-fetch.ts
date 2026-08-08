"use client";

/**
 * The fetch the auth forms use, deliberately NOT partnerFetch.
 *
 * partnerFetch derives a 24-hour idempotency key from the request body and
 * persists it in localStorage. For an auth POST the body holds a password, so
 * that machinery would leave password-derived hashes on the device and replay
 * stale sign-in attempts — the exact localStorage lockouts the never-strand
 * work exists to kill. Credentials get a plain, stateless request.
 */

export class AuthRequestError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "AuthRequestError";
  }
}

export async function authFetch<T>(
  path: string,
  body: Record<string, unknown>,
  fallbackMessage: string,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AuthRequestError(
      "The connection did not go through. Check your signal and try again.",
      "network_error",
      0,
    );
  }
  const data = (await response.json().catch(() => null)) as
    | { error?: { code?: string; message?: string } }
    | T
    | null;
  if (!response.ok) {
    const payload = data as { error?: { code?: string; message?: string } } | null;
    throw new AuthRequestError(
      payload?.error?.message ?? fallbackMessage,
      payload?.error?.code ?? "request_failed",
      response.status,
    );
  }
  return data as T;
}
