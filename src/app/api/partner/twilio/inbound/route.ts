import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  recordTwilioWebhook,
  validateTwilioWebhook,
} from "@/lib/partner/texting";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const parameters = Object.fromEntries(
    [...form.entries()].map(([key, value]) => [key, String(value)]),
  );
  if (!validateTwilioWebhook(
    request.headers.get("x-twilio-signature"),
    request.url,
    parameters,
  )) {
    return new NextResponse("Invalid signature", { status: 403 });
  }
  await recordTwilioWebhook(parameters);
  const command = (parameters.Body ?? "").trim().toUpperCase();
  const responseBody = command === "HELP"
    ? "<Response><Message>Preaching Companion reminders. Reply STOP to opt out. Manage preferences in your Preaching Companion profile.</Message></Response>"
    : "<Response></Response>";
  return new NextResponse(responseBody, {
    status: 200,
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}
