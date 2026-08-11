import { describe, expect, it } from "vitest";

import { clearWorshipPreviewStorage } from "./preview-storage";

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
