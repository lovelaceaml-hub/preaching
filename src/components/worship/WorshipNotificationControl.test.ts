// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import {
  buildWorshipOfflineDutiesKey,
  clearWorshipOfflineDuties,
  writeWorshipOfflineDuties,
} from "./WorshipNotificationControl";
import { resolveOfflineDutiesActorId } from "./WorshipOfflineDuties";
import { buildWorshipStorageKey, WORSHIP_OFFLINE_DUTIES_OWNER_KEY } from "@/lib/worship/preview-storage";

const sampleDuties = [
  {
    assignmentId: "assignment-1",
    serviceDate: "2026-09-06",
    localStartTime: "10:00:00",
    serviceName: "Sabbath service",
    roleName: "Choir",
  },
];

describe("buildWorshipOfflineDutiesKey", () => {
  it("scopes the offline duties key to the given actor so two members differ", () => {
    const memberOneKey = buildWorshipOfflineDutiesKey("member-1");
    const memberTwoKey = buildWorshipOfflineDutiesKey("member-2");

    expect(memberOneKey).not.toBe(memberTwoKey);
  });

  it("matches the same account-scoped storage builder the rest of Worship uses", () => {
    // This is the key WorshipNotificationControl writes offline duties under
    // (see savePreferences) and the key WorshipOfflineDuties reads back, so
    // proving it equals buildWorshipStorageKey's own output for the same
    // actor is what proves the write and the read land under that actor's
    // key rather than a shared "anonymous" one.
    expect(buildWorshipOfflineDutiesKey("member-1")).toBe(
      buildWorshipStorageKey({ actorId: "member-1", kind: "offline-own-duties" }),
    );
  });

  it("falls back the same way the component does when no actor is signed in", () => {
    expect(buildWorshipOfflineDutiesKey("anonymous")).toBe(
      buildWorshipStorageKey({ actorId: "anonymous", kind: "offline-own-duties" }),
    );
  });
});

describe("writeWorshipOfflineDuties and clearWorshipOfflineDuties", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("writes the device owner pointer alongside the duties", () => {
    writeWorshipOfflineDuties("member-1", sampleDuties);

    expect(window.localStorage.getItem(buildWorshipOfflineDutiesKey("member-1"))).toBe(
      JSON.stringify(sampleDuties),
    );
    expect(window.localStorage.getItem(WORSHIP_OFFLINE_DUTIES_OWNER_KEY)).toBe("member-1");
  });

  it("removes the owner pointer together with the duties", () => {
    writeWorshipOfflineDuties("member-1", sampleDuties);

    clearWorshipOfflineDuties("member-1");

    expect(window.localStorage.getItem(buildWorshipOfflineDutiesKey("member-1"))).toBeNull();
    expect(window.localStorage.getItem(WORSHIP_OFFLINE_DUTIES_OWNER_KEY)).toBeNull();
  });
});

describe("resolveOfflineDutiesActorId", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("uses a passed actor id directly, ignoring any stored pointer", () => {
    window.localStorage.setItem(WORSHIP_OFFLINE_DUTIES_OWNER_KEY, "member-2");

    expect(resolveOfflineDutiesActorId("member-1")).toBe("member-1");
  });

  it("resolves through the device owner pointer to the right actor's saved duties when no actor id is passed", () => {
    // This is the offline-fallback-route scenario the fix targets: no
    // session, so no actorId prop, but the pointer still points at whichever
    // member last enabled offline duties on this device.
    writeWorshipOfflineDuties("member-1", sampleDuties);

    const resolvedActorId = resolveOfflineDutiesActorId(undefined);
    const saved = window.localStorage.getItem(buildWorshipOfflineDutiesKey(resolvedActorId));

    expect(resolvedActorId).toBe("member-1");
    expect(saved).toBe(JSON.stringify(sampleDuties));
  });

  it("falls back to anonymous when no pointer was ever recorded", () => {
    expect(resolveOfflineDutiesActorId(undefined)).toBe("anonymous");
  });
});
