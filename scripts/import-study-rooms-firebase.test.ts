import { describe, expect, it } from "vitest";
import {
  StudyRoomsImportError,
  localDateTimeToIso,
  normalizeDisplayName,
  normalizeSourceTimestamp,
  prepareImport,
  reconcileImport,
  summaryLines,
} from "./import-study-rooms-firebase.mjs";

const NOW = new Date("2029-12-01T00:00:00.000Z");

function approved(overrides: Record<string, unknown> = {}) {
  return {
    id: "firebase-approved-1",
    date: "2030-01-01",
    start: "10:00",
    end: "11:00",
    name: "  Grace   Sample  ",
    needs: { room: true, whiteboard: false, tv: false },
    assignments: { room: "room-1", whiteboard: null, tv: null },
    purpose: "contact",
    purposeOther: "",
    status: "approved",
    createdAt: { _seconds: 1_893_456_000, _nanoseconds: 123_456_789 },
    updatedAt: "2029-12-31T18:00:00.123456Z",
    decidedAt: { seconds: "1893456001", nanoseconds: 456_789_000 },
    ...overrides,
  };
}

function prepare(bookings: unknown, profiles: unknown[] = []) {
  return prepareImport({ bookings }, profiles, { now: NOW });
}

function errorCode(work: () => unknown) {
  try {
    work();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(StudyRoomsImportError);
    return (error as StudyRoomsImportError).code;
  }
}

describe("Study Rooms Firebase importer", () => {
  it("normalizes names without stripping meaningful punctuation or guessing", () => {
    expect(normalizeDisplayName("  SISTER\u00a0  O’Neil  ")).toBe("sister o’neil");
    expect(normalizeDisplayName("Ａｎｔｈｏｎｙ")).toBe("anthony");
  });

  it("links exactly one active normalized display name and leaves ambiguous or unmatched owners unclaimed", () => {
    const profiles = [
      { id: "profile-grace", display_name: "Grace Sample", active: 1 },
      { id: "profile-jordan-a", display_name: "Jordan Sample", active: 1 },
      { id: "profile-jordan-b", display_name: "  JORDAN   SAMPLE ", active: 1 },
      { id: "profile-inactive", display_name: "Inactive Sample", active: 0 },
    ];
    const result = prepare([
      approved(),
      approved({ id: "firebase-ambiguous", name: "Jordan Sample", assignments: { room: "room-2" } }),
      approved({ id: "firebase-unmatched", name: "Nobody Sample", assignments: { room: "room-3" } }),
      approved({ id: "firebase-inactive", name: "Inactive Sample", assignments: { room: "room-4" } }),
    ], profiles);
    const byId = new Map(result.records.map((record) => [record.legacyFirestoreId, record]));
    expect(byId.get("firebase-approved-1")?.ownerUserId).toBe("profile-grace");
    expect(byId.get("firebase-ambiguous")?.ownerUserId).toBeNull();
    expect(byId.get("firebase-ambiguous")?.ownerMatch).toBe("ambiguous");
    expect(byId.get("firebase-unmatched")?.ownerUserId).toBeNull();
    expect(byId.get("firebase-inactive")?.ownerUserId).toBeNull();
  });

  it("preserves Firestore timestamps, exact local ranges, and early-ending history", () => {
    expect(normalizeSourceTimestamp({ seconds: "1893456000", nanoseconds: 123_456_789 }))
      .toBe("2030-01-01T00:00:00.123456789Z");
    expect(localDateTimeToIso("2030-01-01", "10:00")).toBe("2030-01-01T18:00:00.000Z");
    const result = prepare([approved({
      end: "10:30",
      endedEarlyFrom: "11:00",
      endedEarlyAt: { _seconds: 1_893_520_800, _nanoseconds: 987_654_321 },
      endedEarlyBy: "member",
    })], [{ id: "profile-grace", display_name: "Grace Sample", active: 1 }]);
    const record = result.records.at(0)!;
    expect(record.endsAt).toBe("2030-01-01T18:30:00.000Z");
    expect(record.originalEndsAt).toBe("2030-01-01T19:00:00.000Z");
    expect(record.sourceCreatedAt).toBe("2030-01-01T00:00:00.123456789Z");
    expect(record.endedEarlyAt).toBe("2030-01-01T18:00:00.987654321Z");
    expect(record.endedEarlyByUserId).toBe("profile-grace");
    expect(record.auditAfter.endedEarlyBy).toBe("member");
  });

  it("decodes Firestore REST JSON and preserves source document timestamps", () => {
    const raw = { documents: [{
      name: "projects/example/databases/(default)/documents/bookings/rest-doc",
      createTime: "2029-12-01T10:11:12.123456Z",
      updateTime: "2029-12-02T10:11:12.654321Z",
      fields: {
        date: { stringValue: "2030-01-01" },
        start: { stringValue: "12:00" },
        end: { stringValue: "12:30" },
        name: { stringValue: "REST Sample" },
        needs: { mapValue: { fields: { tv: { booleanValue: true } } } },
        assignments: { mapValue: { fields: { tv: { stringValue: "tv-1" } } } },
        purpose: { stringValue: "meeting" },
        status: { stringValue: "approved" },
      },
    }] };
    const record = prepareImport(raw, [], { now: NOW }).records.at(0)!;
    expect(record.legacyFirestoreId).toBe("rest-doc");
    expect(record.requestedResourceTypes).toEqual(["tv"]);
    expect(record.assignments).toEqual({ tv: "tv-1" });
    expect(record.sourceCreatedAt).toBe("2029-12-01T10:11:12.123456Z");
    expect(record.sourceUpdatedAt).toBe("2029-12-02T10:11:12.654321Z");
  });

  it("keeps active future pending requests unassigned and excludes inactive or finished records", () => {
    const result = prepare([
      approved({ id: "legacy-pending", date: "2030-01-05", status: "pending", assignments: {} }),
      approved({ id: "cancelled", status: "cancelled" }),
      approved({ id: "already-mapped", status: "confirmed" }),
      approved({ id: "already-pending", status: "pending_legacy" }),
      approved({ id: "past", date: "2029-01-02" }),
    ]);
    expect(result.records).toHaveLength(1);
    expect(result.records.at(0)!.status).toBe("pending_legacy");
    expect(result.records.at(0)!.assignments).toEqual({});
    expect(result.stats).toEqual({ input: 5, ignoredStatus: 3, ignoredPast: 1 });
  });

  it("preserves the exact Firestore ID, including valid whitespace and long IDs", () => {
    const exactId = `  ${"x".repeat(240)}  `;
    const result = prepare([approved({ id: exactId })]);
    expect(result.records.at(0)!.legacyFirestoreId).toBe(exactId);
  });

  it("keeps an active reservation through its ending and excludes it at the exact end boundary", () => {
    const raw = { bookings: [approved()] };
    expect(prepareImport(raw, [], { now: new Date("2030-01-01T18:30:00.000Z") }).records)
      .toHaveLength(1);
    expect(prepareImport(raw, [], { now: new Date("2030-01-01T19:00:00.000Z") }).records)
      .toHaveLength(0);
  });

  it("stops rather than silently dropping an assigned retired resource", () => {
    expect(errorCode(() => prepare([approved({
      assignments: { room: "room-1", podium: "pod-1" },
    })]))).toBe("unsupported_resource");
    expect(errorCode(() => prepare([approved({
      resourceType: "podium",
      assignment: "pod-1",
    })]))).toBe("unsupported_resource");
  });

  it("stops when mapped and singular assignment representations disagree", () => {
    expect(errorCode(() => prepare([approved({
      resourceType: "room",
      assignment: "room-2",
    })]))).toBe("invalid_assignment");
  });

  it("uses a valid singular assignment when the mapped representation is empty", () => {
    const result = prepare([approved({
      assignments: { room: "" },
      resourceType: "room",
      assignment: "room-1",
    })]);
    expect(result.records.at(0)!.assignments).toEqual({ room: "room-1" });
  });

  it("is deterministic and skips an unchanged re-run", () => {
    const first = prepare([approved()]);
    const second = prepare([approved()]);
    expect(first.records.at(0)!.legacySourceSha256).toBe(second.records.at(0)!.legacySourceSha256);
    const plan = reconcileImport(first, [{
      legacy_firestore_id: "firebase-approved-1",
      legacy_source_sha256: first.records.at(0)!.legacySourceSha256,
    }]);
    expect(plan.toInsert).toEqual([]);
    expect(plan.counts.unchanged).toBe(1);
  });

  it("stops on a changed duplicate or any repeated source ID", () => {
    const first = prepare([approved()]);
    expect(errorCode(() => reconcileImport(first, [{
      legacy_firestore_id: "firebase-approved-1",
      legacy_source_sha256: "0".repeat(64),
    }]))).toBe("changed_duplicate");
    expect(errorCode(() => prepare([approved(), approved({ purpose: "meeting" })])))
      .toBe("duplicate_source_id");
  });

  it("stops on existing and same-export allocation conflicts but permits adjacent ranges", () => {
    const first = prepare([approved()]);
    expect(errorCode(() => reconcileImport(first, [], [{
      resource_unit_id: "room-1",
      starts_at: "2030-01-01T18:30:00.000Z",
      ends_at: "2030-01-01T19:30:00.000Z",
      active: true,
    }]))).toBe("allocation_conflict");
    expect(reconcileImport(first, [], [{
      resource_unit_id: "room-1",
      starts_at: "2030-01-01T19:00:00.000Z",
      ends_at: "2030-01-01T19:30:00.000Z",
      active: true,
    }]).toInsert).toHaveLength(1);
    const collidingExport = prepare([
      approved(),
      approved({ id: "firebase-approved-2", start: "10:30", end: "11:30" }),
    ]);
    expect(errorCode(() => reconcileImport(collidingExport))).toBe("allocation_conflict");
  });

  it("prints counts only, never member names or reservation data", () => {
    const plan = reconcileImport(prepare([approved()]));
    const output = summaryLines(plan, false).join("\n");
    expect(output).not.toContain("Grace");
    expect(output).not.toContain("firebase-approved-1");
    expect(output).toContain("Would insert: 1");
  });
});
