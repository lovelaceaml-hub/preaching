import { NextResponse } from "next/server";
import {
  partnerRoute,
  requireRouteActor,
} from "@/lib/partner/http";
import { calendarExportForActor } from "@/lib/partner/calendar-feed";

export const dynamic = "force-dynamic";

export const GET = partnerRoute(async (_req, nullableActor) => {
  const calendar = await calendarExportForActor(requireRouteActor(nullableActor));
  return new NextResponse(calendar, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="preaching-companion.ics"',
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}, { auth: true });
