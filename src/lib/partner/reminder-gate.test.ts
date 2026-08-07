import { afterEach, describe, expect, it } from "vitest";

import { reminderGate, remindersLive } from "./reminder-gate";
import {
  emailBodyFor,
  emailSubjectFor,
  processReminderJobs,
  resolveReminderChannel,
} from "./texting";

const demo = process.env.LV_ZION_PUBLIC_DEMO;
const enabled = process.env.PARTNER_REMINDERS_ENABLED;

function environment(publicDemo?: string, remindersEnabled?: string) {
  if (publicDemo === undefined) delete process.env.LV_ZION_PUBLIC_DEMO;
  else process.env.LV_ZION_PUBLIC_DEMO = publicDemo;
  if (remindersEnabled === undefined) delete process.env.PARTNER_REMINDERS_ENABLED;
  else process.env.PARTNER_REMINDERS_ENABLED = remindersEnabled;
}

afterEach(() => {
  environment(demo, enabled);
});

describe("the reminder gate fails closed", () => {
  it("stays shut while the site is in public-demo mode, even with reminders enabled", () => {
    for (const value of [undefined, "", "true", "0", "FALSE", "no"]) {
      environment(value, "true");
      expect(reminderGate()).toEqual({ live: false, reason: "public_demo_mode" });
      expect(remindersLive()).toBe(false);
    }
  });

  it("stays shut after the go-live flip until reminders are explicitly enabled", () => {
    for (const value of [undefined, "", "false", "1", "TRUE", "yes"]) {
      environment("false", value);
      expect(reminderGate()).toEqual({
        live: false,
        reason: "reminders_not_enabled",
      });
    }
  });

  it("opens only when both switches are set exactly", () => {
    environment("false", "true");
    expect(reminderGate()).toEqual({ live: true });
    expect(remindersLive()).toBe(true);
  });
});

describe("the processor while the gate is shut", () => {
  it("queues nothing and sends nothing — it does not even open the database", async () => {
    environment("true", "true");
    await expect(processReminderJobs("https://lvzion.vercel.app")).resolves.toEqual({
      processed: 0,
      sent: 0,
      suppressed: "public_demo_mode",
    });
    environment("false", undefined);
    await expect(processReminderJobs("https://lvzion.vercel.app")).resolves.toEqual({
      processed: 0,
      sent: 0,
      suppressed: "reminders_not_enabled",
    });
  });
});

describe("reminder channel resolution", () => {
  it("prefers a verified account email over SMS", () => {
    expect(
      resolveReminderChannel({
        emailVerifiedAt: "2026-08-07T00:00:00.000Z",
        email: "member@example.com",
        hasPhoneIdentity: true,
      }),
    ).toEqual({ kind: "email", address: "member@example.com" });
  });

  it("never treats an unverified or undecryptable address as a channel", () => {
    expect(
      resolveReminderChannel({
        emailVerifiedAt: null,
        email: "member@example.com",
        hasPhoneIdentity: true,
      }),
    ).toEqual({ kind: "sms" });
    expect(
      resolveReminderChannel({
        emailVerifiedAt: "2026-08-07T00:00:00.000Z",
        email: null,
        hasPhoneIdentity: true,
      }),
    ).toEqual({ kind: "sms" });
  });

  it("reports no channel rather than guessing when the member has neither", () => {
    expect(
      resolveReminderChannel({
        emailVerifiedAt: null,
        email: null,
        hasPhoneIdentity: false,
      }),
    ).toEqual({ kind: "none" });
  });
});

describe("what an emailed reminder may say", () => {
  const jobTypes = ["availability", "publication", "confirmation", "assignment_change"];

  it("names no partner, address, date or time — an inbox is not a locked screen", () => {
    for (const jobType of jobTypes) {
      const body = emailBodyFor(jobType, "https://lvzion.vercel.app/");
      expect(body).toContain("https://lvzion.vercel.app/partner");
      expect(body).not.toMatch(/\d{1,2}:\d{2}/);
      expect(body).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(body).not.toMatch(/\b\d{2,5}\s+[A-Z][a-z]+\s+(St|Ave|Rd|Blvd|Dr)\b/);
      expect(emailSubjectFor(jobType).length).toBeGreaterThan(0);
    }
  });

  it("always says why the reader is getting it and where to change it", () => {
    const body = emailBodyFor("publication", "https://lvzion.vercel.app");
    expect(body).toContain("LV Zion");
    expect(body).toContain("Reminder settings");
  });
});
