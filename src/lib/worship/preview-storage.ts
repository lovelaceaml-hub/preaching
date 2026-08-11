export const WORSHIP_PREVIEW_STORAGE_PREFIX = "lvzion:worship-preview:";
export const WORSHIP_TEST_WORKSPACE_STORAGE_PREFIX = "lv-zion-worship-test:";

type PreviewStorage = Pick<Storage, "key" | "length" | "removeItem">;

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
