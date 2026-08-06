import { afterEach, describe, expect, it, vi } from "vitest";

import {
  sendTransactionalEmail,
  transactionalEmailConfigured,
  transactionalEmailProvider,
} from "./email-delivery";

/**
 * Which provider sends the mail is a deployment choice, not a code change:
 * Resend needs a domain Anthony owns, Brevo needs a postal address on the
 * account. Whichever key is present wins, and the message is identical either
 * way — that is the whole point of keeping both.
 */
function capture() {
  const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    return { ok: true } as Response;
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.RESEND_API_KEY;
  delete process.env.BREVO_API_KEY;
  delete process.env.PARTNER_EMAIL_FROM;
  delete process.env.PARTNER_EMAIL_FROM_NAME;
});

describe("transactional email delivery", () => {
  it("reports itself unconfigured rather than pretending to send", async () => {
    expect(transactionalEmailConfigured()).toBe(false);
    expect(transactionalEmailProvider()).toBeNull();
    expect(
      await sendTransactionalEmail({ to: "a@example.com", subject: "s", text: "t" }),
    ).toBe("unconfigured");
  });

  it("needs a sender address, not only a key", async () => {
    process.env.RESEND_API_KEY = "re_test";
    expect(transactionalEmailConfigured()).toBe(false);
  });

  it("sends through Resend when its key is present", async () => {
    const calls = capture();
    process.env.RESEND_API_KEY = "re_test";
    process.env.PARTNER_EMAIL_FROM = "no-reply@lvzion.example";
    process.env.PARTNER_EMAIL_FROM_NAME = "LV Zion";
    expect(transactionalEmailProvider()).toBe("resend");
    expect(
      await sendTransactionalEmail({
        to: "member@example.com",
        subject: "Your LV Zion sign-in link",
        text: "open this",
      }),
    ).toBe("sent");
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].headers.authorization).toBe("Bearer re_test");
    expect(calls[0].body).toEqual({
      from: "LV Zion <no-reply@lvzion.example>",
      to: ["member@example.com"],
      subject: "Your LV Zion sign-in link",
      text: "open this",
    });
  });

  it("falls back to Brevo, with the same message", async () => {
    const calls = capture();
    process.env.BREVO_API_KEY = "brevo_test";
    process.env.PARTNER_EMAIL_FROM = "no-reply@lvzion.example";
    expect(transactionalEmailProvider()).toBe("brevo");
    expect(
      await sendTransactionalEmail({
        to: "member@example.com",
        subject: "Your LV Zion sign-in link",
        text: "open this",
      }),
    ).toBe("sent");
    expect(calls[0].url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(calls[0].headers["api-key"]).toBe("brevo_test");
    expect(calls[0].body).toMatchObject({
      to: [{ email: "member@example.com" }],
      textContent: "open this",
    });
  });

  it("prefers Resend when both keys are set, so a fallback key cannot linger", async () => {
    capture();
    process.env.RESEND_API_KEY = "re_test";
    process.env.BREVO_API_KEY = "brevo_test";
    process.env.PARTNER_EMAIL_FROM = "no-reply@lvzion.example";
    expect(transactionalEmailProvider()).toBe("resend");
  });

  it("reports a refusal from the provider as a failure, not a send", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false }) as Response));
    process.env.RESEND_API_KEY = "re_test";
    process.env.PARTNER_EMAIL_FROM = "no-reply@lvzion.example";
    expect(
      await sendTransactionalEmail({ to: "a@example.com", subject: "s", text: "t" }),
    ).toBe("failed");
  });
});
