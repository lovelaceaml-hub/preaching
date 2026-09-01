import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * An active administrator attaches a verified recovery address to an active
 * account that needs a recovery path.
 *
 * The service layer requires an active app administrator and audits the change
 * by name.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  void request;
  void context;
  return NextResponse.json(
    { error: { code: "endpoint_retired", message: "This recovery email action is no longer available." } },
    { status: 410, headers: { "Cache-Control": "no-store" } },
  );
}
