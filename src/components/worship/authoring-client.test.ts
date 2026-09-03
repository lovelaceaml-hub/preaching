import { describe, expect, it } from "vitest";

import { PartnerHttpError } from "@/lib/partner/client-http";

import {
  buildCancelServiceRequest,
  buildCreateServiceRequest,
  buildEditServiceRequest,
  buildGetServiceRequest,
  buildListServicesRequest,
  buildAuthorityStatusRequest,
  buildPublishServiceRequest,
  buildRollbackAuthorityRequest,
  buildRollbackServiceRequest,
  buildTransitionToVercelRequest,
  buildWorshipIdempotencyKey,
  createAttemptTracker,
  createRequestIdGuard,
  describeWorshipAuthoringError,
  evidenceAgeLabel,
  isWorshipAuthorityStatusResponse,
  isWorshipAuthoringUnavailableError,
  isWorshipServiceDetailResponse,
  isWorshipServicesListResponse,
  shortSha256,
  stableStringHash,
  validateChoirSong,
  validateDurationMinutes,
  validateLocalStartTime,
  validateReason,
  validateRollbackTarget,
  validateServiceDate,
  validateWorshipLabel,
  validateWorshipServiceForm,
  worshipAuthoringErrorCode,
  worshipAuthoringErrorMessage,
  worshipMutationReducer,
  WORSHIP_AUTHORING_NOT_ENABLED_MESSAGE,
  type WorshipServiceFormInput,
} from "./authoring-client";

function validForm(overrides: Partial<WorshipServiceFormInput> = {}): WorshipServiceFormInput {
  return {
    kind: "regular",
    regularSlot: "saturday_afternoon",
    serviceDate: "2026-09-05",
    name: "Sabbath service",
    localStartTime: "14:00",
    durationMinutes: "90",
    choirSong: "",
    reason: "",
    ...overrides,
  };
}

describe("field validators", () => {
  it("accepts a well-formed date and rejects a malformed or impossible one", () => {
    expect(validateServiceDate("2026-09-05")).toBeNull();
    expect(validateServiceDate("09/05/2026")).not.toBeNull();
    expect(validateServiceDate("2026-13-40")).not.toBeNull();
  });

  it("bounds the worship label between 2 and 120 characters", () => {
    expect(validateWorshipLabel("Sabbath service")).toBeNull();
    expect(validateWorshipLabel("A")).not.toBeNull();
    expect(validateWorshipLabel("x".repeat(121))).not.toBeNull();
  });

  it("requires a 24-hour HH:MM start time", () => {
    expect(validateLocalStartTime("09:00")).toBeNull();
    expect(validateLocalStartTime("9:00 AM")).not.toBeNull();
    expect(validateLocalStartTime("25:00")).not.toBeNull();
  });

  it("bounds duration between 15 and 480 whole minutes", () => {
    expect(validateDurationMinutes("90")).toBeNull();
    expect(validateDurationMinutes("10")).not.toBeNull();
    expect(validateDurationMinutes("500")).not.toBeNull();
    expect(validateDurationMinutes("ninety")).not.toBeNull();
  });

  it("treats the choir song as optional but bounds it at 128 characters", () => {
    expect(validateChoirSong("")).toBeNull();
    expect(validateChoirSong("Amazing Grace")).toBeNull();
    expect(validateChoirSong("x".repeat(129))).not.toBeNull();
  });

  it("requires a reason only when the caller asks for one", () => {
    expect(validateReason("", false)).toBeNull();
    expect(validateReason("", true)).not.toBeNull();
    expect(validateReason("Confirmed with the coordinator", true)).toBeNull();
    expect(validateReason("x".repeat(501), true)).not.toBeNull();
  });

  it("requires an earlier target revision for rollback", () => {
    expect(validateRollbackTarget(2, 5)).toBeNull();
    expect(validateRollbackTarget(5, 5)).not.toBeNull();
    expect(validateRollbackTarget(null, 5)).not.toBeNull();
  });
});

describe("validateWorshipServiceForm", () => {
  it("accepts a valid regular-service form and normalizes it", () => {
    const result = validateWorshipServiceForm(validForm());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.fields).toEqual({
        serviceDate: "2026-09-05",
        serviceSlot: "saturday_afternoon",
        name: "Sabbath service",
        localStartTime: "14:00",
        durationMinutes: 90,
        timezone: "America/Los_Angeles",
        choirSong: null,
      });
      expect(result.reason).toBeNull();
    }
  });

  it("uses the extra-service slot for a special-service form regardless of regularSlot", () => {
    const result = validateWorshipServiceForm(
      validForm({ kind: "special", regularSlot: "tuesday", name: "Trumpets service" }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.fields.serviceSlot).toBe("special");
  });

  it("collects every field error at once rather than stopping at the first", () => {
    const result = validateWorshipServiceForm(
      validForm({ serviceDate: "bad", name: "A", localStartTime: "99:99", durationMinutes: "1" }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual(
        ["durationMinutes", "localStartTime", "name", "serviceDate"].sort(),
      );
    }
  });

  it("requires a reason when the caller asks for one, such as cancel or rollback", () => {
    const result = validateWorshipServiceForm(validForm(), { requireReason: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.reason).toBeDefined();
  });

  it("trims and nulls an empty choir song, and keeps a provided one", () => {
    const withSong = validateWorshipServiceForm(validForm({ choirSong: "  Amazing Grace  " }));
    expect(withSong.ok).toBe(true);
    if (withSong.ok) expect(withSong.fields.choirSong).toBe("Amazing Grace");
  });
});

describe("stableStringHash and buildWorshipIdempotencyKey", () => {
  it("is deterministic for the same input", () => {
    expect(stableStringHash("same")).toBe(stableStringHash("same"));
  });

  it("differs for different input", () => {
    expect(stableStringHash("a")).not.toBe(stableStringHash("b"));
  });

  it("builds a key containing the operation, target, fingerprint, and attempt", () => {
    const key = buildWorshipIdempotencyKey("worship_service_create", "new", "abc123", 0);
    expect(key).toBe("wship-worship_service_create-new-abc123-0");
  });
});

describe("createAttemptTracker", () => {
  it("returns the same fingerprint and attempt for a retry of an unsettled attempt", () => {
    const tracker = createAttemptTracker();
    const first = tracker.next({ name: "Sabbath service" });
    const retry = tracker.next({ name: "Sabbath service" });
    expect(retry).toEqual(first);
  });

  it("advances the attempt only after the prior attempt with the same payload has settled", () => {
    const tracker = createAttemptTracker();
    const first = tracker.next({ name: "Sabbath service" });
    tracker.settle();
    const second = tracker.next({ name: "Sabbath service" });
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(second.attempt).toBe(first.attempt + 1);
  });

  it("resets the attempt to 0 for a new payload even after prior attempts settled", () => {
    const tracker = createAttemptTracker();
    tracker.next({ name: "Sabbath service" });
    tracker.settle();
    tracker.next({ name: "Sabbath service" });
    tracker.settle();
    const changed = tracker.next({ name: "Trumpets service" });
    expect(changed.attempt).toBe(0);
  });

  it("keeps the same attempt for an unsettled retry even if called many times", () => {
    const tracker = createAttemptTracker();
    const first = tracker.next({ reason: "duplicate roster entry" });
    tracker.next({ reason: "duplicate roster entry" });
    const third = tracker.next({ reason: "duplicate roster entry" });
    expect(third).toEqual(first);
  });
});

describe("request builders", () => {
  it("builds the create request with expectedRevision 0 and the Idempotency-Key header", () => {
    const request = buildCreateServiceRequest(
      {
        serviceDate: "2026-09-05",
        serviceSlot: "saturday_afternoon",
        name: "Sabbath service",
        localStartTime: "14:00",
        durationMinutes: 90,
        timezone: "America/Los_Angeles",
        choirSong: null,
      },
      null,
      "wship-worship_service_create-new-abc-0",
    );
    expect(request.path).toBe("/api/worship/services/manage");
    expect(request.method).toBe("POST");
    expect(request.headers["Idempotency-Key"]).toBe("wship-worship_service_create-new-abc-0");
    const body = JSON.parse(request.body ?? "{}");
    expect(body.expectedRevision).toBe(0);
    expect(body.serviceDate).toBe("2026-09-05");
  });

  it("builds the edit request carrying expectedRevision", () => {
    const request = buildEditServiceRequest(
      "wsvc_abc",
      3,
      {
        serviceDate: "2026-09-05",
        serviceSlot: "saturday_afternoon",
        name: "Sabbath service",
        localStartTime: "14:00",
        durationMinutes: 90,
        timezone: "America/Los_Angeles",
        choirSong: null,
      },
      "Fixed the start time",
      "wship-worship_service_edit-wsvc_abc-def-0",
    );
    expect(request.path).toBe("/api/worship/services/wsvc_abc/manage");
    expect(request.method).toBe("PATCH");
    const body = JSON.parse(request.body ?? "{}");
    expect(body.expectedRevision).toBe(3);
    expect(body.reason).toBe("Fixed the start time");
  });

  it("builds the publish, cancel, and rollback requests against the right paths and actions", () => {
    const publish = buildPublishServiceRequest("wsvc_abc", 2, null, "key-1");
    expect(publish.path).toBe("/api/worship/services/wsvc_abc/manage");
    expect(JSON.parse(publish.body ?? "{}").action).toBe("publish");

    const cancel = buildCancelServiceRequest("wsvc_abc", 2, "No longer needed", "key-2");
    expect(cancel.path).toBe("/api/worship/services/wsvc_abc/cancel");
    expect(JSON.parse(cancel.body ?? "{}").reason).toBe("No longer needed");

    const rollback = buildRollbackServiceRequest("wsvc_abc", 4, 2, "Reverting a mistake", "key-3");
    expect(rollback.path).toBe("/api/worship/services/wsvc_abc/manage");
    const rollbackBody = JSON.parse(rollback.body ?? "{}");
    expect(rollbackBody.action).toBe("rollback");
    expect(rollbackBody.targetRevision).toBe(2);
  });

  it("builds the authority transition and rollback requests", () => {
    const transition = buildTransitionToVercelRequest(
      {
        expectedAuthorityRevision: 0,
        expectedLastAdoptedSequence: 42,
        expectedFullSha256: "a".repeat(64),
        reason: "Final sync verified",
      },
      "key-4",
    );
    expect(transition.path).toBe("/api/worship/services/manage/authority");
    expect(JSON.parse(transition.body ?? "{}").action).toBe("transition_to_vercel");

    const rollback = buildRollbackAuthorityRequest(
      { expectedAuthorityRevision: 1, reason: "Reconciling a mismatch" },
      "key-5",
    );
    expect(JSON.parse(rollback.body ?? "{}").action).toBe("rollback_to_firebase");
  });

  it("builds every GET request with no body and no Idempotency-Key", () => {
    for (const request of [
      buildListServicesRequest(),
      buildGetServiceRequest("wsvc_abc"),
      buildAuthorityStatusRequest(),
    ]) {
      expect(request.method).toBe("GET");
      expect(request.body).toBeUndefined();
      expect(request.headers["Idempotency-Key"]).toBeUndefined();
    }
  });
});

describe("error mapping", () => {
  it("prefers a specific server message over the fallback table", () => {
    expect(describeWorshipAuthoringError("bridge_owned", "Firebase still owns this exact row.")).toBe(
      "Firebase still owns this exact row.",
    );
  });

  it("falls back to the table when the server message is missing", () => {
    expect(describeWorshipAuthoringError("service_slot_taken")).toContain("already has a service");
  });

  it("replaces the generic 404 body with the authoring-not-enabled explanation", () => {
    expect(describeWorshipAuthoringError("not_found", "Resource not found.")).toBe(
      WORSHIP_AUTHORING_NOT_ENABLED_MESSAGE,
    );
  });

  it("has a plain-language entry for every documented authoring error code", () => {
    const codes = [
      "idempotency_key_required",
      "invalid_request",
      "revision_mismatch",
      "idempotency_conflict",
      "bridge_owned",
      "service_cancelled",
      "service_slot_taken",
      "invalid_rollback_target",
      "revision_not_found",
      "authority_revision_mismatch",
      "authority_already_vercel",
      "staged_parts_open",
      "unresolved_names_open",
      "parity_evidence_mismatch",
      "parity_evidence_stale",
      "authority_frozen_reconcile_required",
      "not_found",
    ];
    for (const code of codes) {
      expect(describeWorshipAuthoringError(code)).not.toBe("The request could not be completed. Try again.");
    }
  });

  it("identifies exactly the flag-off 404 as unavailable, not other 404s or errors", () => {
    expect(isWorshipAuthoringUnavailableError(new PartnerHttpError("Resource not found.", "not_found", 404))).toBe(
      true,
    );
    expect(
      isWorshipAuthoringUnavailableError(new PartnerHttpError("Not found.", "service_not_found", 404)),
    ).toBe(false);
    expect(
      isWorshipAuthoringUnavailableError(new PartnerHttpError("Conflict.", "revision_mismatch", 409)),
    ).toBe(false);
    expect(isWorshipAuthoringUnavailableError(new Error("network down"))).toBe(false);
  });

  it("reads the code and a plain message off a PartnerHttpError, and degrades gracefully otherwise", () => {
    const error = new PartnerHttpError("This service is cancelled.", "service_cancelled", 409);
    expect(worshipAuthoringErrorCode(error)).toBe("service_cancelled");
    expect(worshipAuthoringErrorMessage(error)).toBe("This service is cancelled.");
    expect(worshipAuthoringErrorCode(new Error("boom"))).toBe("request_failed");
    expect(worshipAuthoringErrorMessage(new Error("boom"))).toBe(
      "The request could not be completed. Try again.",
    );
  });
});

describe("createRequestIdGuard", () => {
  it("treats only the most recently issued id as current", () => {
    const guard = createRequestIdGuard();
    const first = guard.next();
    const second = guard.next();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);
  });
});

describe("worshipMutationReducer", () => {
  it("only reaches succeeded through an explicit resolve action", () => {
    const pending = worshipMutationReducer<{ ok: true }>({ status: "idle" }, { type: "start" });
    expect(pending).toEqual({ status: "pending" });

    const succeeded = worshipMutationReducer(pending, { type: "resolve", result: { ok: true } });
    expect(succeeded).toEqual({ status: "succeeded", result: { ok: true } });
  });

  it("moves to failed with the code and message from reject, and resets to idle", () => {
    const failed = worshipMutationReducer<never>(
      { status: "pending" },
      { type: "reject", code: "revision_mismatch", message: "Reload and try again." },
    );
    expect(failed).toEqual({ status: "failed", code: "revision_mismatch", message: "Reload and try again." });

    const reset = worshipMutationReducer(failed, { type: "reset" });
    expect(reset).toEqual({ status: "idle" });
  });
});

describe("display helpers", () => {
  it("shortens a sha256 to 12 characters and handles a missing hash", () => {
    expect(shortSha256("a".repeat(64))).toBe("a".repeat(12));
    expect(shortSha256(null)).toBe("not available");
  });

  it("describes evidence age against the freshness window", () => {
    expect(evidenceAgeLabel(null, 3_600_000)).toContain("No adopted snapshot");
    expect(evidenceAgeLabel(60_000, 3_600_000)).toContain("within");
    expect(evidenceAgeLabel(4_000_000, 3_600_000)).toContain("past");
  });
});

describe("response shape guards", () => {
  // A route this UI does not know about, or a test's catch-all mock, can
  // answer 200 with `{}`. These guards are what stands between that and a
  // crash reading `.map` off `undefined` deep in the render tree.
  it("accepts a well-formed services listing and rejects an empty or partial body", () => {
    expect(
      isWorshipServicesListResponse({ authority: {}, services: [], bridgeServices: [] }),
    ).toBe(true);
    expect(isWorshipServicesListResponse({})).toBe(false);
    expect(isWorshipServicesListResponse({ authority: {}, services: [] })).toBe(false);
    expect(isWorshipServicesListResponse(null)).toBe(false);
    expect(isWorshipServicesListResponse("not an object")).toBe(false);
  });

  it("accepts a well-formed authority status and rejects an empty or partial body", () => {
    expect(
      isWorshipAuthorityStatusResponse({ authority: {}, sync: {}, transitions: [] }),
    ).toBe(true);
    expect(isWorshipAuthorityStatusResponse({})).toBe(false);
    expect(isWorshipAuthorityStatusResponse({ authority: {}, sync: {} })).toBe(false);
    expect(isWorshipAuthorityStatusResponse(null)).toBe(false);
  });

  it("accepts a well-formed service detail and rejects an empty or partial body", () => {
    expect(
      isWorshipServiceDetailResponse({ service: {}, history: [], auditEvents: [] }),
    ).toBe(true);
    expect(isWorshipServiceDetailResponse({})).toBe(false);
    expect(isWorshipServiceDetailResponse({ service: {} })).toBe(false);
    expect(isWorshipServiceDetailResponse(undefined)).toBe(false);
  });
});
