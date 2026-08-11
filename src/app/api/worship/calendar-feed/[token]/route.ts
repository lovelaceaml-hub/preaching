import type { NextRequest } from "next/server";

import { worshipCalendarForToken } from "@/lib/worship/member-settings";
import { isWorshipDisabled } from "@/lib/worship/flags";

export const dynamic = "force-dynamic";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  try {
    if (isWorshipDisabled()) throw new Error("Worship disabled");
    const { token } = await context.params;
    const calendar = await worshipCalendarForToken(token);
    return new Response(calendar, {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="lv-zion-worship-duty.ics"',
        "Cache-Control": "private, no-store, max-age=0",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow, noarchive",
      },
    });
  } catch {
    return new Response("Calendar feed not found.", {
      status: 404,
      headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
    });
  }
}
