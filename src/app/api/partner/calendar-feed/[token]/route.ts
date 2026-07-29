import type { NextRequest } from "next/server";
import { calendarFeedForToken } from "@/lib/partner/calendar-feed";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await context.params;
    const calendar = await calendarFeedForToken(token);
    return new Response(calendar, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  } catch {
    return new Response("Calendar feed not found.", { status: 404 });
  }
}
