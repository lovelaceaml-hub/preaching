import { describe, it, expect } from "vitest";

import {
  isPrivateRequestUrl,
  countDuplicateInitialPrivateRequests,
  privateWaterfallDepth,
} from "./performance-quality.mjs";

describe("performance quality helpers", () => {
  it("classifies same-origin partner, worship, and rooms API urls as private and everything else as public", () => {
    const baseOrigin = "https://example-app.test";

    expect(isPrivateRequestUrl(`${baseOrigin}/api/partner/session`, baseOrigin)).toBe(true);
    expect(isPrivateRequestUrl(`${baseOrigin}/api/worship/schedule`, baseOrigin)).toBe(true);
    expect(isPrivateRequestUrl(`${baseOrigin}/api/rooms/agenda`, baseOrigin)).toBe(true);

    expect(isPrivateRequestUrl("https://analytics.example.com/api/partner/session", baseOrigin)).toBe(false);
    expect(isPrivateRequestUrl(`${baseOrigin}/assets/main.css`, baseOrigin)).toBe(false);
    expect(isPrivateRequestUrl("not a valid url", baseOrigin)).toBe(false);
  });

  it("counts extra occurrences of the same method, path, and query", () => {
    const duplicates = [
      { method: "GET", pathname: "/api/partner/rooms", search: "?a=1", startMs: 0, responseEndMs: 10 },
      { method: "GET", pathname: "/api/partner/rooms", search: "?a=1", startMs: 2, responseEndMs: 11 },
      { method: "GET", pathname: "/api/partner/rooms2", search: "?a=1", startMs: 4, responseEndMs: 12 },
    ];

    expect(countDuplicateInitialPrivateRequests([])).toBe(0);
    expect(countDuplicateInitialPrivateRequests(duplicates)).toBe(1);

    const differentPath = [
      ...duplicates,
      { method: "GET", pathname: "/api/partner/rooms-other", search: "?a=1", startMs: 6, responseEndMs: 13 },
    ];

    expect(countDuplicateInitialPrivateRequests(differentPath)).toBe(1);
  });

  it("reports depth 1 for concurrent private requests and 2 for a chain", () => {
    const chain = [
      { method: "GET", pathname: "/api/partner/a", search: "", startMs: 0, responseEndMs: 50 },
      { method: "GET", pathname: "/api/partner/b", search: "", startMs: 80, responseEndMs: 120 },
    ];
    const concurrent = [
      { method: "GET", pathname: "/api/partner/a", search: "", startMs: 10, responseEndMs: 30 },
      { method: "GET", pathname: "/api/partner/b", search: "", startMs: 10, responseEndMs: 40 },
    ];

    expect(privateWaterfallDepth(chain)).toBe(2);
    expect(privateWaterfallDepth(concurrent)).toBe(1);
    expect(privateWaterfallDepth([])).toBe(0);
  });
});
