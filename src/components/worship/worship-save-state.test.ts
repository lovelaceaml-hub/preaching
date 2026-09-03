import { describe, expect, it } from "vitest";
import {
  canRenderWorshipSuccess,
  formatWorshipSuccessMessage,
  getWorshipRecoveryBanner,
  INITIAL_WORSHIP_SAVE_STATE,
  worshipSaveReducer,
  type WorshipSaveState,
} from "./worship-save-state";

describe("worship-save-state", () => {
  it("starts in idle clean state with no banner and no success message", () => {
    expect(INITIAL_WORSHIP_SAVE_STATE).toEqual({
      phase: "idle",
      isOffline: false,
      hasLocalDraft: false,
      error: null,
      serverRevision: null,
      serverTimestamp: null,
    });
    expect(getWorshipRecoveryBanner(INITIAL_WORSHIP_SAVE_STATE)).toBeNull();
    expect(canRenderWorshipSuccess(INITIAL_WORSHIP_SAVE_STATE)).toBe(false);
    expect(formatWorshipSuccessMessage(INITIAL_WORSHIP_SAVE_STATE)).toBeNull();
  });

  it("transitions through save in progress to server confirmed success", () => {
    let state = worshipSaveReducer(INITIAL_WORSHIP_SAVE_STATE, {
      type: "START_SAVE",
    });
    expect(state.phase).toBe("saving");
    expect(getWorshipRecoveryBanner(state)).toBeNull();
    expect(canRenderWorshipSuccess(state)).toBe(false);

    state = worshipSaveReducer(state, {
      type: "SAVE_SUCCESS",
      serverRevision: "rev-8b-42",
      serverTimestamp: "2026-09-03T12:00:00.000Z",
    });

    expect(state.phase).toBe("saved");
    expect(state.hasLocalDraft).toBe(false);
    expect(state.serverRevision).toBe("rev-8b-42");
    expect(state.serverTimestamp).toBe("2026-09-03T12:00:00.000Z");
    expect(getWorshipRecoveryBanner(state)).toBeNull();
    expect(canRenderWorshipSuccess(state)).toBe(true);
    expect(formatWorshipSuccessMessage(state)).toBe("Server revision: rev-8b-42");
  });

  it("handles save failure with truthful recovery banner and no success wording", () => {
    let state = worshipSaveReducer(INITIAL_WORSHIP_SAVE_STATE, {
      type: "START_SAVE",
    });
    state = worshipSaveReducer(state, {
      type: "SAVE_FAILURE",
      error: "Network connection refused.",
      isOffline: false,
    });

    expect(state.phase).toBe("failed");
    expect(state.hasLocalDraft).toBe(true);
    expect(state.error).toBe("Network connection refused.");
    expect(canRenderWorshipSuccess(state)).toBe(false);
    expect(formatWorshipSuccessMessage(state)).toBeNull();

    const banner = getWorshipRecoveryBanner(state);
    expect(banner).not.toBeNull();
    expect(banner?.visible).toBe(true);
    expect(banner?.headline).toBe("Save could not be completed");
    expect(banner?.explanation).toBe(
      "Draft is kept locally and not saved to the server.",
    );
    expect(banner?.canRetry).toBe(true);
    expect(banner?.canDiscard).toBe(true);
  });

  it("handles offline save failure with truthful offline banner and retry control", () => {
    let state = worshipSaveReducer(INITIAL_WORSHIP_SAVE_STATE, {
      type: "START_SAVE",
    });
    state = worshipSaveReducer(state, {
      type: "SAVE_FAILURE",
      error: "The browser is offline.",
      isOffline: true,
    });

    expect(state.phase).toBe("offline");
    expect(state.isOffline).toBe(true);
    expect(state.hasLocalDraft).toBe(true);
    expect(canRenderWorshipSuccess(state)).toBe(false);
    expect(formatWorshipSuccessMessage(state)).toBeNull();

    const banner = getWorshipRecoveryBanner(state);
    expect(banner).not.toBeNull();
    expect(banner?.visible).toBe(true);
    expect(banner?.headline).toBe("Browser is offline");
    expect(banner?.explanation).toBe(
      "Draft is kept locally and not saved to the server.",
    );
    expect(banner?.canRetry).toBe(true);
    expect(banner?.canDiscard).toBe(true);
  });

  it("recovers to online state and saves successfully on retry", () => {
    let state: WorshipSaveState = {
      phase: "offline",
      isOffline: true,
      hasLocalDraft: true,
      error: "Browser offline",
      serverRevision: null,
      serverTimestamp: null,
    };

    // Back online
    state = worshipSaveReducer(state, { type: "SET_OFFLINE", isOffline: false });
    expect(state.isOffline).toBe(false);
    expect(state.phase).toBe("failed");

    // Retry save
    state = worshipSaveReducer(state, { type: "START_SAVE" });
    expect(state.phase).toBe("saving");

    // Server confirmed
    state = worshipSaveReducer(state, {
      type: "SAVE_SUCCESS",
      serverRevision: "rev-online-retry",
      serverTimestamp: "2026-09-03T12:05:00.000Z",
    });

    expect(state.phase).toBe("saved");
    expect(state.hasLocalDraft).toBe(false);
    expect(getWorshipRecoveryBanner(state)).toBeNull();
    expect(canRenderWorshipSuccess(state)).toBe(true);
    expect(formatWorshipSuccessMessage(state)).toBe(
      "Server revision: rev-online-retry",
    );
  });

  it("shows recovery banner for recovered local drafts from storage", () => {
    const state: WorshipSaveState = {
      ...INITIAL_WORSHIP_SAVE_STATE,
      hasLocalDraft: true,
    };
    const banner = getWorshipRecoveryBanner(state);
    expect(banner).not.toBeNull();
    expect(banner?.headline).toBe("Unsaved assignment choices recovered");
    expect(banner?.explanation).toBe(
      "Draft is kept locally and not saved to the server.",
    );
    expect(banner?.canRetry).toBe(true);
    expect(canRenderWorshipSuccess(state)).toBe(false);
  });

  it("clears local draft on discard", () => {
    const state: WorshipSaveState = {
      phase: "failed",
      isOffline: false,
      hasLocalDraft: true,
      error: "Previous failure",
      serverRevision: null,
      serverTimestamp: null,
    };

    const discarded = worshipSaveReducer(state, { type: "DISCARD_DRAFT" });
    expect(discarded.phase).toBe("idle");
    expect(discarded.hasLocalDraft).toBe(false);
    expect(discarded.error).toBeNull();
    expect(getWorshipRecoveryBanner(discarded)).toBeNull();
  });
});
