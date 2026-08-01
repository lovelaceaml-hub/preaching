import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";

import { TEMPORARY_WORSHIP_ADMIN_COOKIE } from "@/lib/worship/temporary-public-access";

import { DELETE } from "./route";

const savedWorshipEnabled = process.env.WORSHIP_ENABLED;

afterEach(() => {
  if (savedWorshipEnabled === undefined) delete process.env.WORSHIP_ENABLED;
  else process.env.WORSHIP_ENABLED = savedWorshipEnabled;
});

describe("temporary Worship admin lock", () => {
  it("expires the temporary admin cookie so later Worship requests fall back to normal access", async () => {
    delete process.env.WORSHIP_ENABLED;
    const response = await DELETE(new NextRequest(
      "https://lvzion.example/api/worship/temporary-admin-access",
      { method: "DELETE" },
    ));

    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`${TEMPORARY_WORSHIP_ADMIN_COOKIE}=`);
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("Expires=Thu, 01 Jan 1970");
  });
});
