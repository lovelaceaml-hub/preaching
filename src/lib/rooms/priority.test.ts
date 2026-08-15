import { describe, expect, it } from "vitest";

import {
  assertSafeOverrideReason,
  requireRoomPriorityLevel,
  roomPriorityCategory,
  roomPriorityLevel,
  roomPriorityOutranks,
  roomRequesterPublicName,
  roomReservationIsDisplaceable,
  roomUnitIsEquivalent,
  roomsDecisionIsLastMinute,
  roomsRestorationExpiry,
  roomsSensitiveContentCode,
} from "./priority";
import { ROOM_PURPOSES } from "./types";

describe("Study Rooms priority ladder", () => {
  it("maps every purpose exactly as the plan locks it", () => {
    expect(roomPriorityLevel("contact")).toBe(1);
    expect(roomPriorityLevel("new-member")).toBe(2);
    expect(roomPriorityLevel("meeting")).toBe(3);
    expect(roomPriorityLevel("group")).toBe(4);
    expect(roomPriorityLevel("study-member")).toBe(4);
    expect(roomPriorityLevel("other")).toBe(4);
    // A maintenance or safety hold is not on the ladder at all.
    expect(roomPriorityLevel("blocked")).toBeNull();
    // Every purpose the app knows about is accounted for.
    for (const purpose of ROOM_PURPOSES) {
      const level = roomPriorityLevel(purpose);
      expect(level === null || [1, 2, 3, 4].includes(level)).toBe(true);
    }
  });

  it("refuses to derive a level for a hold", () => {
    expect(() => requireRoomPriorityLevel("blocked")).toThrowError(/cannot be used/i);
    expect(requireRoomPriorityLevel("contact")).toBe(1);
  });

  it("treats a lower number as the stronger claim", () => {
    expect(roomPriorityOutranks(1, 3)).toBe(true);
    expect(roomPriorityOutranks(3, 1)).toBe(false);
    expect(roomPriorityOutranks(3, 3)).toBe(false);
  });

  it("only ever displaces a confirmed member reservation", () => {
    expect(roomReservationIsDisplaceable({
      status: "confirmed", purpose: "group", ownerUserId: "usr_1",
    })).toBe(true);
    expect(roomReservationIsDisplaceable({
      status: "confirmed", purpose: "blocked", ownerUserId: "usr_1",
    })).toBe(false);
    expect(roomReservationIsDisplaceable({
      status: "cancelled", purpose: "group", ownerUserId: "usr_1",
    })).toBe(false);
    // An imported row with no owner is history, not a member's booking.
    expect(roomReservationIsDisplaceable({
      status: "confirmed", purpose: "group", ownerUserId: null,
    })).toBe(false);
    expect(roomReservationIsDisplaceable({
      status: "pending_legacy", purpose: "group", ownerUserId: "usr_1",
    })).toBe(false);
  });

  it("calls a unit equivalent only when it carries every contested trait", () => {
    const large = [
      { key: "whiteboard_size", value: "large", label: "Large" },
      { key: "podium", value: "matching", label: "Matching podium" },
    ];
    const vertical = [
      { key: "whiteboard_size", value: "vertical", label: "Vertical" },
      { key: "podium", value: "matching", label: "Matching podium" },
    ];
    expect(roomUnitIsEquivalent(large, large)).toBe(true);
    expect(roomUnitIsEquivalent(large, vertical)).toBe(false);
    // Extra traits are fine; missing ones are not.
    expect(roomUnitIsEquivalent([large[0]], large)).toBe(true);
    expect(roomUnitIsEquivalent(large, [large[0]])).toBe(false);
    expect(roomUnitIsEquivalent([], vertical)).toBe(true);
  });

  it("shows a displaced member the category and an abbreviated name only", () => {
    expect(roomPriorityCategory("contact")).toBe("Contact study");
    expect(roomPriorityCategory("new-member")).toBe("New member");
    expect(roomRequesterPublicName("Brother Anthony Lovelace")).toBe("Anthony L.");
  });

  it("catches the sensitive content a coordinator queue must never carry", () => {
    expect(roomsSensitiveContentCode("Call 702-555-0134 first.")).toBe("phone_number");
    expect(roomsSensitiveContentCode("(702) 555 0134")).toBe("phone_number");
    expect(roomsSensitiveContentCode("email me at a.person@example.com")).toBe("email_address");
    expect(roomsSensitiveContentCode("Sister Grace asked for it")).toBe("contact_name");
    expect(roomsSensitiveContentCode("The study runs from 10:00 to 11:30.")).toBeNull();
    expect(roomsSensitiveContentCode("Room 4 is needed for the 2 leaders.")).toBeNull();
  });

  it("also catches a full name typed mid-sentence, without flagging ordinary words", () => {
    expect(roomsSensitiveContentCode("The study with Grace Nakamura needs this room."))
      .toBe("contact_name");
    expect(roomsSensitiveContentCode("Please keep it free for Daniel Park."))
      .toBe("contact_name");
    // A sentence start is not evidence of a name.
    expect(roomsSensitiveContentCode("Study Room 2 is too small for this group."))
      .toBeNull();
    expect(roomsSensitiveContentCode("We need the Large whiteboard on Saturday Evening."))
      .toBeNull();
    expect(roomsSensitiveContentCode("The New Member class runs long that week."))
      .toBeNull();
    expect(roomsSensitiveContentCode("Las Vegas visitors are joining the Bible study."))
      .toBeNull();
    // Residual limits are documented and deliberate: a lowercase name, or a
    // single first name, still gets through to coordinator review.
    expect(roomsSensitiveContentCode("meeting with grace about the schedule")).toBeNull();
  });

  it("leaves the congregation's own vocabulary alone", () => {
    for (const phrase of [
      "The Las Vegas Work Mission team needs this slot.",
      "We need the Matching Podium for this session.",
      "A Large Podium works, or the Vertical Podium instead.",
      "Set up in the Main Hall right after the service.",
      "The Water Baptism runs straight after this.",
      "This is for the Passover Exhibition Tour rehearsal.",
      "A Maintenance Closure is already booked that evening.",
      "Filed under Other Purpose because nothing else fits.",
      "The Los Angeles group is visiting that week.",
      "Elder Meeting on Saturday needs the projector.",
      "Deaconess Meeting follows the evening service.",
      "Missionary Study is scheduled in the same hour.",
      // A date is not a phone number, whichever way it is written.
      "The reservation on 2026-08-15 has to move.",
      "Rescheduled from 08/15/2026 to the following week.",
    ]) {
      expect(roomsSensitiveContentCode(phrase)).toBeNull();
    }
  });

  it("still catches the things that matter after the vocabulary exemptions", () => {
    expect(roomsSensitiveContentCode("Sister Grace asked for it")).toBe("contact_name");
    expect(roomsSensitiveContentCode("Elder Grace will lead the study")).toBe("contact_name");
    expect(roomsSensitiveContentCode("Reach the contact on 7025550134.")).toBe("phone_number");
    expect(roomsSensitiveContentCode("Call 702-555-0134 before the study.")).toBe("phone_number");
    expect(roomsSensitiveContentCode("Write to a.person@example.com first."))
      .toBe("email_address");
  });

  it("explains a rejected reason without repeating it", () => {
    expect(() => assertSafeOverrideReason("Call 702-555-0134", "Operational reason"))
      .toThrowError(/cannot include a phone number/i);
    expect(assertSafeOverrideReason("A quiet room is required.", "Operational reason"))
      .toBe("A quiet room is required.");
  });

  it("treats a decision inside two hours of the start as last-minute", () => {
    const start = new Date("2026-08-04T18:00:00.000Z");
    expect(roomsDecisionIsLastMinute(start, new Date("2026-08-04T16:30:00.000Z"))).toBe(true);
    expect(roomsDecisionIsLastMinute(start, new Date("2026-08-04T15:00:00.000Z"))).toBe(false);
    expect(roomsDecisionIsLastMinute(start, new Date("2026-08-04T18:30:00.000Z"))).toBe(true);
  });

  it("ends a restoration hold at fifteen minutes or the slot start", () => {
    const start = new Date("2026-08-04T18:00:00.000Z");
    expect(roomsRestorationExpiry(start, new Date("2026-08-04T12:00:00.000Z")).toISOString())
      .toBe("2026-08-04T12:15:00.000Z");
    // Close to the start, the slot itself is the deadline.
    expect(roomsRestorationExpiry(start, new Date("2026-08-04T17:50:00.000Z")).toISOString())
      .toBe("2026-08-04T18:00:00.000Z");
  });
});
