import type { NextRequest, NextResponse } from "next/server";
import { NextRequest as Request } from "next/server";
import { afterEach, describe, expect, it } from "vitest";

import type { PartnerActor } from "@/lib/partner/types";

import {
  isRoomsDayOfEnhancementsEnabled,
  isRoomsCoordinatorBoardEnabled,
  isRoomsMemberBookingEnabled,
  isRoomsPriorityWorkflowEnabled,
  isStudyRoomsEnabled,
} from "./flags";
import { requireRoomsModule, roomsRoute, withStudyRoomsEnabled } from "./http";

const original = {
  study: process.env.STUDY_ROOMS_ENABLED,
  booking: process.env.ROOMS_MEMBER_BOOKING_ENABLED,
  priority: process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED,
  dayOf: process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED,
};

afterEach(() => {
  for (const [name, value] of [
    ["STUDY_ROOMS_ENABLED", original.study],
    ["ROOMS_MEMBER_BOOKING_ENABLED", original.booking],
    ["ROOMS_PRIORITY_WORKFLOWS_ENABLED", original.priority],
    ["ROOMS_DAY_OF_ENHANCEMENTS_ENABLED", original.dayOf],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("Study Rooms route boundary", () => {
  it("fails closed unless the server variable is exactly true", () => {
    delete process.env.STUDY_ROOMS_ENABLED;
    expect(isStudyRoomsEnabled()).toBe(false);
    process.env.STUDY_ROOMS_ENABLED = "TRUE";
    expect(isStudyRoomsEnabled()).toBe(false);
    process.env.STUDY_ROOMS_ENABLED = "false";
    expect(isStudyRoomsEnabled()).toBe(false);
    process.env.STUDY_ROOMS_ENABLED = "true";
    expect(isStudyRoomsEnabled()).toBe(true);
  });

  it("returns 404 before an unavailable handler can run", async () => {
    delete process.env.STUDY_ROOMS_ENABLED;
    let called = false;
    const guarded = withStudyRoomsEnabled(async () => {
      called = true;
      return { status: 200 } as NextResponse;
    });
    const response = await guarded({} as NextRequest);
    expect(response.status).toBe(404);
    expect(called).toBe(false);
  });

  it("keeps the three Section 2 child flags disabled until explicitly enabled", () => {
    process.env.STUDY_ROOMS_ENABLED = "true";
    delete process.env.ROOMS_MEMBER_BOOKING_ENABLED;
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    expect(isRoomsMemberBookingEnabled()).toBe(false);
    expect(isRoomsPriorityWorkflowEnabled()).toBe(false);
    expect(isRoomsDayOfEnhancementsEnabled()).toBe(false);
    expect(isRoomsCoordinatorBoardEnabled()).toBe(false);

    process.env.ROOMS_BOOKING_ENABLED = "true";
    process.env.STUDY_ROOMS_MEMBER_BOOKING_ENABLED = "true";
    process.env.ROOMS_PRIORITY_WORKFLOW_ENABLED = "true";
    process.env.ROOMS_PRIORITY_ENABLED = "true";
    process.env.STUDY_ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    process.env.ROOMS_DAY_OF_ENHANCEMENT_ENABLED = "true";
    process.env.ROOMS_DAY_OF_ENABLED = "true";
    process.env.STUDY_ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    expect(isRoomsMemberBookingEnabled()).toBe(false);
    expect(isRoomsPriorityWorkflowEnabled()).toBe(false);
    expect(isRoomsDayOfEnhancementsEnabled()).toBe(false);

    process.env.ROOMS_MEMBER_BOOKING_ENABLED = "true";
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    expect(isRoomsMemberBookingEnabled()).toBe(true);
    expect(isRoomsPriorityWorkflowEnabled()).toBe(true);
    expect(isRoomsDayOfEnhancementsEnabled()).toBe(true);
    expect(isRoomsCoordinatorBoardEnabled()).toBe(true);

    delete process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED;
    expect(isRoomsCoordinatorBoardEnabled()).toBe(true);
    process.env.ROOMS_DAY_OF_ENHANCEMENTS_ENABLED = "true";
    delete process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED;
    expect(isRoomsCoordinatorBoardEnabled()).toBe(true);
    process.env.ROOMS_PRIORITY_WORKFLOWS_ENABLED = "true";

    process.env.STUDY_ROOMS_ENABLED = "false";
    expect(isRoomsMemberBookingEnabled()).toBe(false);
    expect(isRoomsPriorityWorkflowEnabled()).toBe(false);
    expect(isRoomsDayOfEnhancementsEnabled()).toBe(false);
    expect(isRoomsCoordinatorBoardEnabled()).toBe(false);
  });

  it("requires the shared LV Zion session on authenticated routes", async () => {
    process.env.STUDY_ROOMS_ENABLED = "true";
    const route = roomsRoute(async () => ({ status: 200 }) as unknown as NextResponse);
    const response = await route(new Request("https://lvzion.test/api/rooms/snapshot"));
    expect(response.status).toBe(401);
  });

  it("hides member booking before authentication while its child flag is off", async () => {
    process.env.STUDY_ROOMS_ENABLED = "true";
    delete process.env.ROOMS_MEMBER_BOOKING_ENABLED;
    const route = roomsRoute(async () => ({ status: 200 }) as unknown as NextResponse, {
      feature: "memberBooking",
    });
    const response = await route(new Request("https://lvzion.test/api/rooms/reservations"));
    expect(response.status).toBe(404);
  });

  it("refuses a signed-in actor whose account has no Rooms module", () => {
    expect(() => requireRoomsModule({
      modules: { worship: false, rooms: false },
    } as PartnerActor)).toThrowError(/Study Rooms isn’t on your account yet/);
  });
});
