import { describe, expect, it } from "vitest";

import { publicPersonName } from "./public-name";
import { publicRoomName } from "./rooms/policy";

describe("publicPersonName", () => {
  it("shortens a full name to a first name and a last initial", () => {
    expect(publicPersonName("Anthony Lovelace", "Assigned")).toBe("Anthony L.");
  });

  it("drops honorifics, spelled out or abbreviated", () => {
    expect(publicPersonName("Brother Anthony Lovelace", "Assigned")).toBe("Anthony L.");
    expect(publicPersonName("Sister Martha Bautista", "Assigned")).toBe("Martha B.");
    expect(publicPersonName("B. Anthony L.", "Assigned")).toBe("Anthony L.");
    expect(publicPersonName("Deaconess Chloe Daniels", "Assigned")).toBe("Chloe D.");
  });

  it("keeps a bare leading letter, because the Sheet writes names that way", () => {
    // "D Chloe Daniels" is a name as typed, not "Deaconess Chloe Daniels" —
    // there is no full stop, so it is not treated as an honorific.
    expect(publicPersonName("D Chloe Daniels", "Assigned")).toBe("D Chloe D.");
  });

  it("leaves a single name alone", () => {
    expect(publicPersonName("Anthony", "Assigned")).toBe("Anthony");
  });

  it("uses the caller's fallback when there is no name left", () => {
    expect(publicPersonName("", "Assigned")).toBe("Assigned");
    expect(publicPersonName("   ", "Reserved")).toBe("Reserved");
    expect(publicPersonName(null, "Reserved")).toBe("Reserved");
    expect(publicPersonName(undefined, "Assigned")).toBe("Assigned");
    expect(publicPersonName("Brother", "Reserved")).toBe("Reserved");
  });

  it("never returns a surname in full", () => {
    for (const name of [
      "Anthony Lovelace",
      "Brother Anthony Lovelace",
      "Maria del Carmen Rodriguez",
      "S. Grace Kim",
    ]) {
      expect(publicPersonName(name, "Assigned"), name).not.toContain("Lovelace");
      expect(publicPersonName(name, "Assigned"), name).not.toContain("Rodriguez");
      expect(publicPersonName(name, "Assigned"), name).not.toContain("Kim");
    }
  });
});

describe("Study Rooms and Worship shorten names identically", () => {
  // There is one definition on purpose. A second copy is how two public
  // surfaces start disagreeing about what "public" means.
  it("publicRoomName is publicPersonName with the rooms fallback", () => {
    for (const name of [
      "Brother Anthony Lovelace",
      "B. Anthony L.",
      "D Chloe Daniels",
      "Anthony",
      "",
    ]) {
      expect(publicRoomName(name), name).toBe(publicPersonName(name, "Reserved"));
    }
  });
});
