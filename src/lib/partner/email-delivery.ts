/**
 * One place that hands a message to an email provider, for the sign-in mail
 * Section 3 adds.
 *
 * Two providers are supported, chosen by whichever key is present, because the
 * choice turns on something outside the code: Resend sends only from a domain
 * you own, while Brevo will send from a single verified address (a Gmail) but
 * wants a postal address on the account. Anthony gets to pick without waiting
 * for a code change, and can move between them by swapping one variable.
 *
 * Delivery is a *credential channel* here, not a notification: if the mail
 * cannot leave, the member never receives the link, so the caller is told the
 * truth rather than being allowed to report success. What the caller must NOT
 * do is pass that truth back to an anonymous requester — see email-auth.ts,
 * where every public response is the same regardless of what happened.
 */

export type EmailDeliveryOutcome = "sent" | "unconfigured" | "failed";
export type EmailDeliveryDetailedOutcome =
  | "sent"
  | "unconfigured"
  | "failed"
  | "timeout"
  | "network_error";

export interface EmailDeliveryResult {
  outcome: EmailDeliveryDetailedOutcome;
  status: number | null;
}

type Provider =
  | { name: "resend"; apiKey: string; from: string }
  | { name: "brevo"; apiKey: string; from: string; fromName: string };

function senderName(): string {
  return process.env.PARTNER_EMAIL_FROM_NAME ?? "LV Zion";
}

function provider(): Provider | null {
  const from = process.env.PARTNER_EMAIL_FROM;
  if (!from) return null;
  const resendKey = process.env.RESEND_API_KEY;
  if (resendKey) return { name: "resend", apiKey: resendKey, from };
  const brevoKey = process.env.BREVO_API_KEY;
  if (brevoKey) {
    return { name: "brevo", apiKey: brevoKey, from, fromName: senderName() };
  }
  return null;
}

export function transactionalEmailConfigured(): boolean {
  return provider() !== null;
}

/** Which provider is live, for a status page. Never the key itself. */
export function transactionalEmailProvider(): "resend" | "brevo" | null {
  return provider()?.name ?? null;
}

export function publicOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "");
  if (configured) return configured;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : "http://localhost:3000";
}

export async function sendTransactionalEmail(message: {
  to: string;
  subject: string;
  text: string;
}): Promise<EmailDeliveryOutcome> {
  const result = await sendTransactionalEmailDetailed(message);
  return result.outcome === "sent" ? "sent" : result.outcome === "unconfigured" ? "unconfigured" : "failed";
}

/**
 * Provider status is retained only long enough for the outbox state machine to
 * choose retry, failed, or unknown. The response body is never read or logged.
 */
export async function sendTransactionalEmailDetailed(message: {
  to: string;
  subject: string;
  text: string;
}): Promise<EmailDeliveryResult> {
  const target = provider();
  if (!target) return { outcome: "unconfigured", status: null };
  const request: { url: string; headers: Record<string, string>; body: unknown } =
    target.name === "resend"
    ? {
      url: "https://api.resend.com/emails",
      headers: {
        authorization: `Bearer ${target.apiKey}`,
        "content-type": "application/json",
      },
      body: {
        from: `${senderName()} <${target.from}>`,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      },
    }
    : {
      url: "https://api.brevo.com/v3/smtp/email",
      headers: { "api-key": target.apiKey, "content-type": "application/json" },
      body: {
        sender: { email: target.from, name: target.fromName },
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: message.text,
      },
    };
  try {
    const response = await fetch(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      // The status alone, never the body — a provider's error text routinely
      // quotes the recipient back at you. The status is what distinguishes a
      // bad key (401) from an unverified sender (400) from an account the
      // provider has not activated for sending yet (403), which is the
      // difference between three completely different fixes.
      console.warn("partner_email_provider_rejected", {
        provider: target.name,
        status: response.status,
      });
      return { outcome: "failed", status: response.status };
    }
    return { outcome: "sent", status: response.status };
  } catch (error) {
    const timeout = error instanceof Error && error.name === "TimeoutError";
    console.warn("partner_email_provider_unreachable", {
      provider: target.name,
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return { outcome: timeout ? "timeout" : "network_error", status: null };
  }
}
