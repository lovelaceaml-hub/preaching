export const WORSHIP_PREVIEW_STORAGE_PREFIX = "lvzion:worship-preview:";
export const WORSHIP_TEST_WORKSPACE_STORAGE_PREFIX = "lv-zion-worship-test:";
export const WORSHIP_STORAGE_V2_PREFIX = "lvzion:worship:v2:";

/** Browser-local Worship data older than this is treated as gone, not stale. */
export const WORSHIP_STORAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type PreviewStorage = Pick<Storage, "key" | "length" | "removeItem">;

export type WorshipStorageKind =
  | "assignment-draft"
  | "assignment-preview"
  | "songs-draft"
  | "offline-own-duties"
  | "offline-own-duties-owner";

/**
 * Fixed, non-parameterized pre-v2 keys that a browser signed in before this
 * migration may still hold. Parameterized legacy keys (per-department, per-
 * setlist) cannot be matched exactly and are not included here; the ones
 * that fall under the preview prefix are still swept by that prefix check.
 */
const WORSHIP_LEGACY_LITERAL_KEYS: readonly string[] = [
  "lvzion:worship:offline-own-duties:v1",
];

/**
 * Parameterized pre-v2 key prefixes: each one is followed by a per-record id
 * (a draft id, a setlist id) that cannot be matched exactly, so a full clear
 * sweeps every key starting with one of these instead of listing literals.
 */
const WORSHIP_LEGACY_PARAMETERIZED_KEY_PREFIXES: readonly string[] = [
  "lv-zion-worship-assignment-draft:",
  "lvzion:worship:songs-draft:v1:",
];

/** Clear every browser-local mutation owned by the authenticated Worship preview. */
export function clearWorshipPreviewStorage(storage: PreviewStorage): void {
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (
      key?.startsWith(WORSHIP_PREVIEW_STORAGE_PREFIX) ||
      key?.startsWith(WORSHIP_TEST_WORKSPACE_STORAGE_PREFIX)
    ) {
      storage.removeItem(key);
    }
  }
}

/**
 * Build an account-scoped, versioned Worship offline storage key.
 *
 * Scoping every key to the signed-in actor keeps one member's browser-local
 * draft from surfacing for the next person who signs in on the same device;
 * the version segment lets a future envelope change tell an old key from a
 * new one instead of guessing at what an unversioned key held.
 */
export function buildWorshipStorageKey(input: {
  actorId: string;
  departmentId?: string | null;
  kind: WorshipStorageKind;
  id?: string | null;
}): string {
  const { actorId, departmentId, kind, id } = input;
  return `${WORSHIP_STORAGE_V2_PREFIX}${actorId}:${departmentId ?? "-"}:${kind}:${id ?? "-"}`;
}

/**
 * Fixed, un-actor-scoped pointer recording which actor most recently enabled
 * offline duties on this device. WorshipOfflineDuties reads it only when it
 * has no signed-in actor id of its own (the service-worker offline fallback
 * route has no session), so it can still resolve the right actor's saved
 * duties instead of falling back to a shared "anonymous" record. The stored
 * value is that actor's opaque account id, never a name or email. It lives
 * under the v2 prefix, so clearAllWorshipStorage already removes it.
 */
export const WORSHIP_OFFLINE_DUTIES_OWNER_KEY = buildWorshipStorageKey({
  actorId: "device",
  kind: "offline-own-duties-owner",
});

type WorshipStorageEnvelope<T> = {
  savedAt: number;
  value: T;
};

/** Store a value under a Worship v2 key, wrapped with its save time. */
export function writeWorshipStorage<T>(key: string, value: T, nowMs: number): void {
  if (typeof window === "undefined") return;
  const envelope: WorshipStorageEnvelope<T> = { savedAt: nowMs, value };
  window.localStorage.setItem(key, JSON.stringify(envelope));
}

/**
 * Read a value stored under a Worship v2 key. Returns null, and removes the
 * entry, once it is older than ttlMs or is not a well-formed envelope.
 */
export function readWorshipStorage<T>(key: string, nowMs: number, ttlMs: number): T | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(key);
  if (!raw) return null;
  try {
    const envelope = JSON.parse(raw) as Partial<WorshipStorageEnvelope<T>>;
    if (typeof envelope.savedAt !== "number" || nowMs - envelope.savedAt > ttlMs) {
      window.localStorage.removeItem(key);
      return null;
    }
    return envelope.value as T;
  } catch {
    window.localStorage.removeItem(key);
    return null;
  }
}

/** Remove every Worship v2 key scoped to one actor, such as on that actor's logout. */
export function clearWorshipStorageForActor(actorId: string): void {
  if (typeof window === "undefined") return;
  const prefix = `${WORSHIP_STORAGE_V2_PREFIX}${actorId}:`;
  const storage = window.localStorage;
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) {
      storage.removeItem(key);
    }
  }
}

/** Remove every Worship key, v2 and legacy, regardless of actor. */
export function clearAllWorshipStorage(): void {
  if (typeof window === "undefined") return;
  const storage = window.localStorage;
  for (let index = storage.length - 1; index >= 0; index -= 1) {
    const key = storage.key(index);
    if (
      key?.startsWith(WORSHIP_STORAGE_V2_PREFIX) ||
      key?.startsWith(WORSHIP_PREVIEW_STORAGE_PREFIX) ||
      key?.startsWith(WORSHIP_TEST_WORKSPACE_STORAGE_PREFIX) ||
      (key !== null && WORSHIP_LEGACY_LITERAL_KEYS.includes(key)) ||
      (key !== null && WORSHIP_LEGACY_PARAMETERIZED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix)))
    ) {
      storage.removeItem(key);
    }
  }
}
