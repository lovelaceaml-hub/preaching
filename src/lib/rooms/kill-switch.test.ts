import type { NextRequest, NextResponse } from "next/server";
import { NextRequest as Request } from "next/server";
import { afterEach, describe, expect, it } from "vitest";

import type { PartnerActor } from "@/lib/partner/types";

import { isStudyRoomsEnabled } from "./flags";
import { requireRoomsModule, roomsRoute, withStudyRoomsEnabled } from "./http";

const original = process.env.STUDY_ROOMS_ENABLED;

afterEach(() => {
  if (original === undefined) delete process.env.STUDY_ROOMS_ENABLED;
  else process.env.STUDY_ROOMS_ENABLED = original;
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

  it("requires the shared LV Zion session on authenticated routes", async () => {
    process.env.STUDY_ROOMS_ENABLED = "true";
    const route = roomsRoute(async () => ({ status: 200 }) as unknown as NextResponse);
    const response = await route(new Request("https://lvzion.test/api/rooms/snapshot"));
    expect(response.status).toBe(401);
  });

  it("refuses a signed-in actor whose account has no Rooms module", () => {
    expect(() => requireRoomsModule({
      modules: { worship: false, rooms: false },
    } as PartnerActor)).toThrowError(/Study Rooms isn’t on your account yet/);
  });
});
