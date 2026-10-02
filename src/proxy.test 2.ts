import { afterEach, describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config, proxy } from "./proxy";

const previousEnabled = process.env.PREACHING_COMPANION_ENABLED;

afterEach(() => {
  if (previousEnabled === undefined) delete process.env.PREACHING_COMPANION_ENABLED;
  else process.env.PREACHING_COMPANION_ENABLED = previousEnabled;
});

describe("Preaching Companion route kill switch", () => {
  it("matches Companion feature screens without covering shared account screens", () => {
    for (const url of [
      "/partner",
      "/partner/schedule",
      "/partner/availability",
      "/partner/places",
      "/partner/contacts",
      "/partner/contacts/contact_123",
      "/partner/assignments/assignment_123/report",
    ]) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(true);
    }

    for (const url of [
      "/partner/access",
      "/partner/me",
      "/partner/manage",
      "/worship",
    ]) {
      expect(unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })).toBe(false);
    }
  });

  it("returns 404 when disabled and passes matched requests through when enabled", () => {
    process.env.PREACHING_COMPANION_ENABLED = "false";
    expect(proxy().status).toBe(404);

    process.env.PREACHING_COMPANION_ENABLED = "true";
    const enabledResponse = proxy();
    expect(enabledResponse.status).toBe(200);
    expect(enabledResponse.headers.get("x-middleware-next")).toBe("1");
  });
});
