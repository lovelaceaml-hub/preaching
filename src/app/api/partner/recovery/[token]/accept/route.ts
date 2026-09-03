import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function POST() {
  const response = NextResponse.json(
    {
      error: {
        code: "recovery_unavailable",
        message: "This recovery link is no longer available. Request a new link.",
      },
    },
    { status: 410 },
  );
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Pragma", "no-cache");
  return response;
}
