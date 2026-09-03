/**
 * Pure state model and reducer for Worship timeline saving and offline draft recovery.
 *
 * Requirements:
 * 1. When a save fails or the browser is offline, the recovery banner must say
 * the draft is kept locally and not saved to the server, with a retry control,
 * and must never render the success wording.
 * 2. When the server confirms, the success state shows the server revision or timestamp.
 */

export type WorshipSavePhase =
  | "idle"
  | "saving"
  | "saved"
  | "offline"
  | "failed";

export interface WorshipSaveState {
  phase: WorshipSavePhase;
  isOffline: boolean;
  hasLocalDraft: boolean;
  error: string | null;
  serverRevision: string | null;
  serverTimestamp: string | null;
}

export type WorshipSaveAction =
  | { type: "START_SAVE" }
  | {
      type: "SAVE_SUCCESS";
      serverRevision?: string | null;
      serverTimestamp?: string | null;
    }
  | { type: "SAVE_FAILURE"; error: string; isOffline?: boolean }
  | { type: "SET_OFFLINE"; isOffline: boolean }
  | { type: "DRAFT_CHANGED"; hasDraft: boolean }
  | { type: "DISCARD_DRAFT" }
  | { type: "CLEAR_ERROR" }
  | { type: "RESET" };

export const INITIAL_WORSHIP_SAVE_STATE: WorshipSaveState = Object.freeze({
  phase: "idle",
  isOffline: false,
  hasLocalDraft: false,
  error: null,
  serverRevision: null,
  serverTimestamp: null,
});

export function worshipSaveReducer(
  state: WorshipSaveState,
  action: WorshipSaveAction,
): WorshipSaveState {
  switch (action.type) {
    case "START_SAVE":
      return {
        ...state,
        phase: "saving",
        error: null,
      };

    case "SAVE_SUCCESS":
      return {
        ...state,
        phase: "saved",
        hasLocalDraft: false,
        error: null,
        serverRevision: action.serverRevision ?? null,
        serverTimestamp: action.serverTimestamp ?? null,
      };

    case "SAVE_FAILURE": {
      const isOffline = action.isOffline ?? state.isOffline;
      return {
        ...state,
        phase: isOffline ? "offline" : "failed",
        isOffline,
        hasLocalDraft: true,
        error: action.error,
        serverRevision: null,
        serverTimestamp: null,
      };
    }

    case "SET_OFFLINE": {
      if (action.isOffline) {
        return {
          ...state,
          isOffline: true,
          phase: state.hasLocalDraft ? "offline" : state.phase,
        };
      }
      return {
        ...state,
        isOffline: false,
        phase: state.phase === "offline" ? "failed" : state.phase,
      };
    }

    case "DRAFT_CHANGED":
      return {
        ...state,
        hasLocalDraft: action.hasDraft,
        phase: state.phase === "saved" && action.hasDraft ? "idle" : state.phase,
        serverRevision: action.hasDraft ? null : state.serverRevision,
        serverTimestamp: action.hasDraft ? null : state.serverTimestamp,
      };

    case "DISCARD_DRAFT":
      return {
        ...state,
        hasLocalDraft: false,
        phase: "idle",
        error: null,
      };

    case "CLEAR_ERROR":
      return {
        ...state,
        error: null,
      };

    case "RESET":
      return INITIAL_WORSHIP_SAVE_STATE;

    default:
      return state;
  }
}

export interface WorshipRecoveryBannerModel {
  visible: boolean;
  headline: string;
  explanation: string;
  canRetry: boolean;
  canDiscard: boolean;
  isOffline: boolean;
}

export function getWorshipRecoveryBanner(
  state: WorshipSaveState,
): WorshipRecoveryBannerModel | null {
  const isOfflineOrFailed =
    state.phase === "offline" ||
    state.phase === "failed" ||
    (state.hasLocalDraft && state.isOffline);

  if (isOfflineOrFailed) {
    return {
      visible: true,
      headline: state.isOffline
        ? "Browser is offline"
        : "Save could not be completed",
      explanation:
        "Draft is kept locally and not saved to the server.",
      canRetry: true,
      canDiscard: true,
      isOffline: state.isOffline,
    };
  }

  if (state.hasLocalDraft && state.phase === "idle") {
    return {
      visible: true,
      headline: "Unsaved assignment choices recovered",
      explanation:
        "Draft is kept locally and not saved to the server.",
      canRetry: true,
      canDiscard: true,
      isOffline: false,
    };
  }

  return null;
}

export function canRenderWorshipSuccess(state: WorshipSaveState): boolean {
  if (state.phase === "offline" || state.phase === "failed") {
    return false;
  }
  if (state.hasLocalDraft) {
    return false;
  }
  return (
    state.phase === "saved" &&
    (Boolean(state.serverRevision) || Boolean(state.serverTimestamp))
  );
}

export function formatWorshipSuccessMessage(state: WorshipSaveState): string | null {
  if (!canRenderWorshipSuccess(state)) {
    return null;
  }
  if (state.serverRevision) {
    return `Server revision: ${state.serverRevision}`;
  }
  if (state.serverTimestamp) {
    return `Server timestamp: ${state.serverTimestamp}`;
  }
  return null;
}
