// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import {
  buildWorshipStorageKey,
  clearAllWorshipStorage,
  clearWorshipPreviewStorage,
  clearWorshipStorageForActor,
  readWorshipStorage,
  writeWorshipStorage,
  WORSHIP_OFFLINE_DUTIES_OWNER_KEY,
  WORSHIP_STORAGE_TTL_MS,
} from "./preview-storage";

function fakeStorage(initialKeys: string[]) {
  const keys = [...initialKeys];
  return {
    get length() {
      return keys.length;
    },
    key(index: number) {
      return keys[index] ?? null;
    },
    removeItem(key: string) {
      const index = keys.indexOf(key);
      if (index >= 0) keys.splice(index, 1);
    },
    keys,
  };
}

describe("clearWorshipPreviewStorage", () => {
  it("clears assignments and every Songs preview record but preserves unrelated data", () => {
    const storage = fakeStorage([
      "lvzion:worship-preview:workspace:coordinator",
      "lvzion:worship-preview:songs-workspace:v1",
      "lvzion:worship-preview:songs-draft:v1:2030-08-10_afternoon",
      "lv-zion-worship-test:authenticated-coordinator",
      "lvzion:worship:songs-draft:v1:real-service",
      "unrelated:preference",
    ]);

    clearWorshipPreviewStorage(storage);

    expect(storage.keys).toEqual([
      "lvzion:worship:songs-draft:v1:real-service",
      "unrelated:preference",
    ]);
  });
});

describe("buildWorshipStorageKey", () => {
  it("builds actor and department scoped v2 keys", () => {
    expect(
      buildWorshipStorageKey({
        actorId: "member-1",
        departmentId: "worship-team",
        kind: "assignment-draft",
        id: "service-9",
      }),
    ).toBe("lvzion:worship:v2:member-1:worship-team:assignment-draft:service-9");

    expect(
      buildWorshipStorageKey({ actorId: "member-1", kind: "offline-own-duties" }),
    ).toBe("lvzion:worship:v2:member-1:-:offline-own-duties:-");
  });
});

describe("writeWorshipStorage and readWorshipStorage", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("expires entries older than the TTL and removes them", () => {
    const key = buildWorshipStorageKey({
      actorId: "member-1",
      kind: "songs-draft",
      id: "setlist-1",
    });
    const savedAt = 1_000_000;
    writeWorshipStorage(key, { songs: ["a", "b"] }, savedAt);

    const stillFresh = readWorshipStorage<{ songs: string[] }>(
      key,
      savedAt + WORSHIP_STORAGE_TTL_MS - 1,
      WORSHIP_STORAGE_TTL_MS,
    );
    expect(stillFresh).toEqual({ songs: ["a", "b"] });

    const expired = readWorshipStorage<{ songs: string[] }>(
      key,
      savedAt + WORSHIP_STORAGE_TTL_MS + 1,
      WORSHIP_STORAGE_TTL_MS,
    );
    expect(expired).toBeNull();
    expect(window.localStorage.getItem(key)).toBeNull();
  });
});

describe("clearWorshipStorageForActor", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("clears only the given actor's keys", () => {
    const actorOneKey = buildWorshipStorageKey({ actorId: "member-1", kind: "assignment-draft" });
    const actorTwoKey = buildWorshipStorageKey({ actorId: "member-2", kind: "assignment-draft" });
    window.localStorage.setItem(actorOneKey, "one");
    window.localStorage.setItem(actorTwoKey, "two");
    window.localStorage.setItem("unrelated:preference", "keep");

    clearWorshipStorageForActor("member-1");

    expect(window.localStorage.getItem(actorOneKey)).toBeNull();
    expect(window.localStorage.getItem(actorTwoKey)).toBe("two");
    expect(window.localStorage.getItem("unrelated:preference")).toBe("keep");
  });
});

describe("clearAllWorshipStorage", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("clears legacy and v2 keys on full clear", () => {
    const v2Key = buildWorshipStorageKey({ actorId: "member-1", kind: "offline-own-duties" });
    // A member signed in before the account-scoped migration may still hold
    // this exact pre-v2 literal key; a full clear must remove it too.
    const legacyLiteralKey = "lvzion:worship:offline-own-duties:v1";
    // Parameterized pre-v2 keys carry a per-record id after the prefix and
    // cannot be matched as a literal; a full clear must sweep them by prefix.
    const legacyAssignmentDraftKey = "lv-zion-worship-assignment-draft:service-9";
    const legacySongsDraftKey = "lvzion:worship:songs-draft:v1:2030-08-10_afternoon";
    window.localStorage.setItem(v2Key, "v2");
    window.localStorage.setItem(legacyLiteralKey, "legacy");
    window.localStorage.setItem(legacyAssignmentDraftKey, "legacy-assignment-draft");
    window.localStorage.setItem(legacySongsDraftKey, "legacy-songs-draft");
    // The device offline-duties owner pointer lives under the v2 prefix, so
    // a full clear (such as on logout) must remove it along with everything
    // else rather than leaving it to point a new signed-in actor at the
    // previous member's data.
    window.localStorage.setItem(WORSHIP_OFFLINE_DUTIES_OWNER_KEY, "member-1");
    window.localStorage.setItem("lvzion:worship-preview:workspace:coordinator", "preview");
    window.localStorage.setItem("lv-zion-worship-test:authenticated-coordinator", "test");
    window.localStorage.setItem("unrelated:preference", "keep");

    clearAllWorshipStorage();

    expect(window.localStorage.getItem(v2Key)).toBeNull();
    expect(window.localStorage.getItem(legacyLiteralKey)).toBeNull();
    expect(window.localStorage.getItem(legacyAssignmentDraftKey)).toBeNull();
    expect(window.localStorage.getItem(legacySongsDraftKey)).toBeNull();
    expect(window.localStorage.getItem(WORSHIP_OFFLINE_DUTIES_OWNER_KEY)).toBeNull();
    expect(window.localStorage.getItem("lvzion:worship-preview:workspace:coordinator")).toBeNull();
    expect(window.localStorage.getItem("lv-zion-worship-test:authenticated-coordinator")).toBeNull();
    expect(window.localStorage.getItem("unrelated:preference")).toBe("keep");
  });
});
