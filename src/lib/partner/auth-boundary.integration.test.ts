import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { PASSWORD_SETTER_ROUTE_PATHS } from "../../../scripts/check-password-policy-bundle.mjs";

describe("Section 4A authentication boundaries", () => {
  it("keeps password policy tracing on exactly the three setter routes", () => {
    expect(PASSWORD_SETTER_ROUTE_PATHS).toEqual([
      "/api/partner/auth/signup",
      "/api/partner/auth/password",
      "/api/partner/auth/enroll",
    ]);
  });

  it("does not place a password setter in reset acceptance", async () => {
    const source = await readFile("src/app/api/partner/auth/email/consume/route.ts", "utf8");
    expect(source).not.toContain("setAccountPassword");
    expect(source).not.toContain("password-blocklist");
  });
});
