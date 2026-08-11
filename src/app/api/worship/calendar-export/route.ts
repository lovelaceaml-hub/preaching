import { NextResponse } from "next/server";

import { worshipRoute } from "@/lib/worship/http";
import { worshipCalendarExportForActor } from "@/lib/worship/member-settings";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (_request, actor) => {
  const calendar = await worshipCalendarExportForActor(actor);
  return new NextResponse(calendar, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="lv-zion-worship-duty.ics"',
      "Cache-Control": "private, no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
    },
  });
});
