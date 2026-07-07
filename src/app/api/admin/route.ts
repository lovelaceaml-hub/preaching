import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { LOCATION_TYPES, REGIONS } from "@/lib/constants";

export const dynamic = "force-dynamic";

interface AdminBody {
  passcode?: string;
  action?: string;
  clusterId?: number;
  locationId?: number;
  active?: boolean;
  region?: string;
  clusterName?: string;
  crossStreets?: string;
  name?: string;
  chain?: string;
  type?: string;
  address?: string;
}

export async function POST(req: NextRequest) {
  let body: AdminBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const passcode = process.env.ADMIN_PASSCODE;
  if (!passcode || body.passcode !== passcode) {
    return NextResponse.json({ error: "Wrong passcode" }, { status: 403 });
  }

  const db = getDb();

  if (body.action === "check") {
    return NextResponse.json({ ok: true });
  }

  if (body.action === "toggle-location") {
    if (!body.locationId || typeof body.active !== "boolean") {
      return NextResponse.json({ error: "Missing locationId/active" }, { status: 400 });
    }
    const ok = await db.setLocationActive(body.locationId, body.active);
    return NextResponse.json(ok ? { ok: true } : { error: "Not found" }, { status: ok ? 200 : 404 });
  }

  if (body.action === "add-location") {
    const name = (body.name ?? "").trim();
    const address = (body.address ?? "").trim();
    const type = body.type ?? "grocery";
    if (!name || !address) {
      return NextResponse.json({ error: "Name and address are required" }, { status: 400 });
    }
    if (!LOCATION_TYPES.includes(type as (typeof LOCATION_TYPES)[number])) {
      return NextResponse.json({ error: "Invalid type" }, { status: 400 });
    }

    let clusterId = body.clusterId;
    if (!clusterId) {
      const region = body.region ?? "";
      const clusterName = (body.clusterName ?? "").trim();
      if (!REGIONS.includes(region as (typeof REGIONS)[number]) || !clusterName) {
        return NextResponse.json(
          { error: "Pick an existing cluster, or provide region + new cluster name" },
          { status: 400 }
        );
      }
      clusterId = await db.addCluster({ region, name: clusterName, crossStreets: body.crossStreets ?? "" });
    }
    const id = await db.addLocation({
      clusterId,
      name,
      chain: (body.chain ?? "").trim() || "Other",
      type,
      address,
    });
    return NextResponse.json({ ok: true, id, clusterId });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
