import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

const routePath = path.join(
  process.cwd(),
  "src",
  "app",
  "api",
  "partner",
  "recovery",
  "[token]",
  "accept",
  "route.ts",
);
const pagePath = path.join(
  process.cwd(),
  "src",
  "app",
  "partner",
  "recover",
  "[token]",
  "page.tsx",
);

describe("retired path-token recovery surface", () => {
  it("terminates before request state, services, cookies, or database access", async () => {
    const route = await readFile(routePath, "utf8");
    expect(route).toContain("status: 410");
    expect(route).toContain("recovery_unavailable");
    expect(route).not.toMatch(/NextRequest|context|params|cookies|acceptRecoveryLink|bodyObject/);
    expect(route).not.toMatch(/getPartnerDb|partnerRoute|transaction|INSERT|UPDATE|DELETE|SELECT/);
    expect(route).not.toContain("setPartnerEnrollmentCookie");
  });

  it("renders only the generic terminal response without reading the path token", async () => {
    const page = await readFile(pagePath, "utf8");
    expect(page).toContain("This recovery link is no longer available");
    expect(page).not.toMatch(/params|cookies|acceptRecoveryLink|fetch\(|enrollment/i);
    expect(page).not.toMatch(/getPartnerDb|transaction|INSERT|UPDATE|DELETE|SELECT/);
  });
});
