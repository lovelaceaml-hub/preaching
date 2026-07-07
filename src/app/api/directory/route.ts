import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { REGIONS } from "@/lib/constants";

export const dynamic = "force-dynamic";

export async function GET() {
  const { clusters } = await getDb().getDirectory();
  return NextResponse.json({ regions: REGIONS, clusters });
}
