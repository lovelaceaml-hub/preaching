"use client";

import { clearAllWorshipStorage } from "@/lib/worship/preview-storage";
import { clearSharedPartnerMe } from "@/lib/partner/support-mode-client";

const DEFAULT_TIMEOUT_MS = 12_000;
const IDEMPOTENCY_KEY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_STORAGE_PREFIX = "preaching-partner-mutation:";
const AUTH_PATH_PREFIX = "/api/partner/auth/";
// Before this sweep, these two empty-body auth mutations were the only auth
// signatures that could strand every later attempt from the same browser.
const LEGACY_EMPTY_AUTH_SIGNATURES = [
  "POST:/api/partner/auth/logout:",
  "DELETE:/api/partner/auth/email:",
] as const;
type PendingIdempotencyKey = {
  key: string;
  createdAt: number;
  path?: string;
  completionUnconfirmed?: boolean;
};
const pendingIdempotencyKeys = new Map<string, PendingIdempotencyKey>();
let authIdempotencySweepPromise: Promise<void> | null = null;

type ApiErrorPayload = {
  error?: {
    code?: string;
    message?: string;
    details?: Record<string, unknown>;
  };
};

export class PartnerHttpError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "PartnerHttpError";
  }
}
function mutationSignature(path: string, init: RequestInit): string {
  return `${init.method ?? "GET"}:${path}:${typeof init.body === "string" ? init.body : ""}`;
}

function isAuthPath(path: string): boolean {
  return path.startsWith(AUTH_PATH_PREFIX);
}

async function signatureHash(signature: string): Promise<string> {
  const signatureBytes = new TextEncoder().encode(signature);
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", signatureBytes)),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function sweepAuthIdempotencyKeys(): Promise<void> {
  if (typeof window === "undefined") return;

  try {
    const legacyStorageKeys = new Set<string>();
    for (const signature of LEGACY_EMPTY_AUTH_SIGNATURES) {
      legacyStorageKeys.add(`${IDEMPOTENCY_STORAGE_PREFIX}${await signatureHash(signature)}`);
    }

    const storage = window.localStorage;
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const storageKey = storage.key(index);
      if (!storageKey?.startsWith(IDEMPOTENCY_STORAGE_PREFIX)) continue;

      let isAuthRecord = legacyStorageKeys.has(storageKey);
      if (!isAuthRecord) {
        const stored = storage.getItem(storageKey);
        if (!stored) continue;
        try {
          const candidate = JSON.parse(stored) as { path?: unknown };
          isAuthRecord = typeof candidate.path === "string" && isAuthPath(candidate.path);
        } catch {
          // An unrecognizable non-auth record is left alone.
        }
      }

      if (isAuthRecord) storage.removeItem(storageKey);
    }
  } catch {
    // Browser privacy settings may block storage or Web Crypto.
  }
}

function ensureAuthIdempotencySweep(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  authIdempotencySweepPromise ??= sweepAuthIdempotencyKeys();
  return authIdempotencySweepPromise;
}

async function idempotencyKeyFor(path: string, init: RequestInit): Promise<{
  key: string | null;
  signature: string | null;
  storageKey: string | null;
  completionUnconfirmed: boolean;
}> {
  await ensureAuthIdempotencySweep();
  const method = (init.method ?? "GET").toUpperCase();
  if (
    isAuthPath(path)
    || method === "GET"
    || method === "HEAD"
    || method === "OPTIONS"
  ) {
    return { key: null, signature: null, storageKey: null, completionUnconfirmed: false };
  }
  const signature = mutationSignature(path, init);
  const now = Date.now();
  const existing = pendingIdempotencyKeys.get(signature);
  const storageKey = `${IDEMPOTENCY_STORAGE_PREFIX}${await signatureHash(signature)}`;
  let persisted: PendingIdempotencyKey | null = null;
  try {
    const stored = window.localStorage.getItem(storageKey);
    if (stored) {
      const candidate = JSON.parse(stored) as {
        key?: unknown;
        createdAt?: unknown;
        path?: unknown;
        completionUnconfirmed?: unknown;
      };
      if (
        typeof candidate.key === "string"
        && typeof candidate.createdAt === "number"
        && now - candidate.createdAt < IDEMPOTENCY_KEY_TTL_MS
      ) {
        persisted = {
          key: candidate.key,
          createdAt: candidate.createdAt,
          path: typeof candidate.path === "string" ? candidate.path : undefined,
          completionUnconfirmed: candidate.completionUnconfirmed === true,
        };
      } else {
        window.localStorage.removeItem(storageKey);
      }
    }
  } catch {
    // Browser privacy settings may block storage; in-memory retries still work.
  }
  const reusable = existing && now - existing.createdAt < IDEMPOTENCY_KEY_TTL_MS
    ? existing
    : persisted;
  if (reusable) {
    pendingIdempotencyKeys.set(signature, reusable);
    return {
      key: reusable.key,
      signature,
      storageKey,
      completionUnconfirmed: reusable.completionUnconfirmed === true,
    };
  }
  pendingIdempotencyKeys.delete(signature);
  const key = crypto.randomUUID();
  const createdAt = now;
  pendingIdempotencyKeys.set(signature, { key, createdAt, path });
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({ key, createdAt, path }));
  } catch {
    // Browser privacy settings may block storage; the server still deduplicates this page.
  }
  return { key, signature, storageKey, completionUnconfirmed: false };
}

function clearIdempotencyKey(signature: string, storageKey: string | null): void {
  pendingIdempotencyKeys.delete(signature);
  if (!storageKey) return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Nothing else is required when browser storage is unavailable.
  }
}

export async function partnerFetch<T>(
  path: string,
  init: RequestInit = {},
  options: {
    timeoutMs?: number;
    fallbackMessage?: string;
    /**
     * No-op since the 2026-08-07 simple sign-in change removed every step-up
     * ceremony; kept so existing call sites keep compiling until they are
     * cleaned up module by module.
     */
    redirectForStepUp?: boolean;
  } = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(new DOMException("Request timed out", "TimeoutError")),
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const {
    key,
    signature,
    storageKey,
    completionUnconfirmed,
  } = await idempotencyKeyFor(path, init);
  if (completionUnconfirmed) {
    window.clearTimeout(timeout);
    throw new PartnerHttpError(
      "This change already finished, but its retry record was not confirmed. Refresh to see the saved result instead of submitting it again.",
      "mutation_completed_unconfirmed",
      409,
    );
  }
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
        signature &&
        code !== "mutation_in_progress" &&
        code !== "mutation_status_unknown"
      ) {
        clearIdempotencyKey(signature, storageKey);
      }
      throw new PartnerHttpError(
        payload?.error?.message ?? options.fallbackMessage ?? "The request could not be completed.",
        code,
        response.status,
        payload?.error?.details,
      );
    }
    if (
      signature
      && key
      && response.headers.get("X-Idempotency-Status") === "completion-unconfirmed"
    ) {
      const record = pendingIdempotencyKeys.get(signature) ?? {
        key,
        createdAt: Date.now(),
        path,
      };
      const protectedRecord = { ...record, completionUnconfirmed: true };
      pendingIdempotencyKeys.set(signature, protectedRecord);
      if (storageKey) {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(protectedRecord));
        } catch {
          // In-memory protection remains active for this page.
        }
      }
    } else if (signature) {
      clearIdempotencyKey(signature, storageKey);
    }
    if (path === "/api/partner/auth/logout") {
      try {
        clearAllWorshipStorage();
        clearSharedPartnerMe();
        window.sessionStorage.removeItem("lvzion:worship:selected-service");
      } catch {
        // Sign-out succeeds even when browser storage is unavailable.
      }
    }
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
