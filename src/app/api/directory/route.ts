import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { REGIONS } from "@/lib/constants";
import { isDatabaseUnavailable } from "@/lib/db/connection";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { clusters } = await getDb().getDirectory();
    return NextResponse.json({ regions: REGIONS, clusters });
  } catch (error) {
    if (isDatabaseUnavailable(error)) {
      return NextResponse.json(
        {
          error: {
            code: "database_unavailable",
            message: "Places are temporarily unavailable. Try again in a moment.",
          },
        },
        { status: 503 },
      );
    }
    throw error;
  }
}
