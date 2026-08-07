import { describe, expect, it } from "vitest";

import { toPublicWorshipServices } from "./db";
import { WORSHIP_SERVICE_SLOTS, worshipSlotLabel } from "./types";
import type { WorshipPublishedService } from "./types";

/**
 * The boundary between the coordinator's view of a published duty and what a
 * signed-out visitor is told about it.
 *
 * This matters more than it looks. `WorshipPublicSchedule` is a client
 * component, so whatever the server hands it is serialized into the page and
 * shipped to the browser — "the component only renders three fields" is not a
 * boundary, this projection is. Before Section 10 the page rendered
 * `roster.display_name` verbatim and carried the whole row alongside it.
 */
function publishedService(): WorshipPublishedService {
  return {
    id: "wsvc_1",
    serviceDate: "2026-08-08",
    localStartTime: "09:00",
    name: "Sabbath Morning Service",
    slot: "morning",
    state: "published",
    assignments: [
      {
        id: "wasg_1",
        roleName: "Presider",
        memberDisplayName: "Brother Anthony Lovelace",
        memberUserId: "usr_secret",
        rosterEntryId: "wros_secret",
        publishBatchId: "wpub_secret",
        acknowledgedAt: "2026-08-07T10:00:00.000Z",
        isOwnDuty: true,
        changeRequestedByMember: true,
        isPresider: true,
        departmentId: "wdep_1",
        departmentName: "Worship",
        serviceId: "wsvc_1",
        dutyRoleId: "wrol_1",
        position: 1,
        state: "published",
        source: "manual",
        createdAt: "2026-08-01T00:00:00.000Z",
        updatedAt: "2026-08-01T00:00:00.000Z",
      },
    ],
  } as unknown as WorshipPublishedService;
}

describe("the public Worship schedule projection", () => {
  it("shortens the member's name", () => {
    const [service] = toPublicWorshipServices([publishedService()]);
    expect(service.assignments[0].memberDisplayName).toBe("Anthony L.");
  });

  it("carries nothing but the three fields the public page needs", () => {
    const [service] = toPublicWorshipServices([publishedService()]);
    expect(Object.keys(service).sort()).toEqual([
      "assignments",
      "id",
      "localStartTime",
      "name",
      "serviceDate",
      "slot",
    ]);
    expect(Object.keys(service.assignments[0]).sort()).toEqual([
      "id",
      "memberDisplayName",
      "roleName",
    ]);
  });

  it("leaks no identifier and no full surname anywhere in the serialized payload", () => {
    // This is the assertion that would actually catch a regression: the page is
    // a client component, so the whole projection ends up in the page source.
    const payload = JSON.stringify(toPublicWorshipServices([publishedService()]));
    for (const secret of [
      "usr_secret",
      "wros_secret",
      "wpub_secret",
      "Lovelace",
    ]) {
      expect(payload, secret).not.toContain(secret);
    }
  });

  it("says Assigned rather than nothing when a duty has no name on it", () => {
    const service = publishedService();
    service.assignments[0].memberDisplayName = "";
    const [projected] = toPublicWorshipServices([service]);
    expect(projected.assignments[0].memberDisplayName).toBe("Assigned");
  });

  it("keeps a service with no assignments", () => {
    const service = publishedService();
    service.assignments = [];
    expect(toPublicWorshipServices([service])[0].assignments).toEqual([]);
  });
});

describe("service slot labels", () => {
  it("never shows a raw database value to the congregation", () => {
    expect(worshipSlotLabel("saturday_morning")).toBe("Morning");
    expect(worshipSlotLabel("saturday_afternoon")).toBe("Afternoon");
    expect(worshipSlotLabel("saturday_evening")).toBe("Evening");
    expect(worshipSlotLabel("tuesday")).toBe("Third Day");
    expect(worshipSlotLabel("special")).toBe("Special service");
    for (const slot of WORSHIP_SERVICE_SLOTS) {
      expect(worshipSlotLabel(slot), slot).not.toContain("_");
    }
  });

  it("shows an unknown slot as-is rather than blanking the chip", () => {
    expect(worshipSlotLabel("sunday_midnight")).toBe("sunday_midnight");
  });
});
