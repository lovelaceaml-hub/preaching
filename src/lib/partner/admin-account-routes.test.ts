import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET as getAccounts } from "../../app/api/partner/admin/accounts/route";
import { POST as searchAccounts } from "../../app/api/partner/admin/accounts/search/route";
import { POST as lifecycle } from "../../app/api/partner/admin/accounts/[accountId]/lifecycle/route";
import { PARTNER_SESSION_COOKIE } from "./http";

function request(pathname: string, method = "GET", body?: unknown, origin?: string): NextRequest {
  const headers = new Headers();
  if (body !== undefined) headers.set("content-type", "application/json");
  if (origin) headers.set("origin", origin);
  return new NextRequest(`https://lvzion.example${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("administrator account routes", () => {
  it("requires a current session for directory and search", async () => {
    const directoryResponse = await getAccounts(request("/api/partner/admin/accounts"));
    const directoryBody = await directoryResponse.json();
    expect(directoryResponse.status).toBe(401);
    expect(directoryBody.error.code).toBe("unauthenticated");

    const searchResponse = await searchAccounts(request(
      "/api/partner/admin/accounts/search",
      "POST",
      { displayName: "Fictional" },
    ));
    const searchBody = await searchResponse.json();
    expect(searchResponse.status).toBe(401);
    expect(searchBody.error.code).toBe("unauthenticated");
  });

  it("checks write origin before attempting account lifecycle work", async () => {
    const response = await lifecycle(request(
      "/api/partner/admin/accounts/usr_11111111111111111111111111111111/lifecycle",
      "POST",
      { action: "suspend", expectedAccountRevision: 1, reason: "Security review" },
      "https://attacker.example",
    ));
    const body = await response.json();
    expect(response.status).toBe(403);
    expect(body.error.code).toBe("cross_site_request");
  });

  it("does not accept the legacy session cookie at an admin route", async () => {
    const headers = new Headers({ cookie: "__Host-preaching_session=legacy-token" });
    const response = await getAccounts(new NextRequest("https://lvzion.example/api/partner/admin/accounts", { headers }));
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie") ?? "").not.toContain(PARTNER_SESSION_COOKIE);
  });
});
