/**
 * One place that hands a message to Brevo, for the sign-in mail Section 3 adds.
 *
 * Delivery is a *credential channel* here, not a notification: if the mail
 * cannot leave, the member never receives the link, so the caller is told the
 * truth rather than being allowed to report success. What the caller must NOT
 * do is pass that truth back to an anonymous requester — see email-auth.ts,
 * where every public response is the same regardless of what happened.
 */

export type EmailDeliveryOutcome = "sent" | "unconfigured" | "failed";

export function transactionalEmailConfigured(): boolean {
  return Boolean(process.env.BREVO_API_KEY && process.env.PARTNER_EMAIL_FROM);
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
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.PARTNER_EMAIL_FROM;
  if (!apiKey || !senderEmail) return "unconfigured";
  try {
    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        sender: {
          email: senderEmail,
          name: process.env.PARTNER_EMAIL_FROM_NAME ?? "LV Zion",
        },
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: message.text,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    return response.ok ? "sent" : "failed";
  } catch {
    // The provider's error text can carry the destination address. Nothing from
    // it is logged or returned; the caller only learns that it did not send.
    return "failed";
  }
}
