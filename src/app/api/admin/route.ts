import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { LOCATION_TYPES, REGIONS } from "@/lib/constants";
import {
  clearLegacyAdminCookie,
  createLegacyAdminSession,
  hasLegacyAdminSession,
  passcodeMatches,
  revokeLegacyAdminSession,
  setLegacyAdminCookie,
} from "@/lib/legacy-auth";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

interface AdminBody {
  passcode?: string;
  action?: string;
  clusterId?: number;
  locationId?: number | null;
  active?: boolean;
  region?: string;
  clusterName?: string;
  crossStreets?: string;
  name?: string;
  chain?: string;
  type?: string;
  address?: string;
  traffic?: number;
  signupId?: number;
}

export async function POST(req: NextRequest) {
  let body: AdminBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (body.action === "login") {
    try {
      await enforceAuthRateLimit(req, "legacy_admin");
    } catch (reason) {
      if (reason instanceof PartnerError) {
        return NextResponse.json({ error: reason.message }, { status: reason.status });
      }
      throw reason;
    }
    if (!passcodeMatches(body.passcode)) {
      return NextResponse.json({ error: "Wrong passcode" }, { status: 403 });
    }
    const session = await createLegacyAdminSession();
    const response = NextResponse.json({ ok: true, expiresAt: session.expiresAt });
    setLegacyAdminCookie(response, session.token, session.expiresAt);
    return response;
  }

  if (body.action === "logout") {
    await revokeLegacyAdminSession(req);
    const response = NextResponse.json({ ok: true });
    clearLegacyAdminCookie(response);
    return response;
  }

  if (!(await hasLegacyAdminSession(req))) {
    return NextResponse.json({ error: "Coordinator sign-in required" }, { status: 401 });
  }

  const db = getDb();

  if (body.action === "check") {
    return NextResponse.json({ ok: true });
  }

  if (body.action === "set-traffic") {
    if (!body.locationId || ![1, 2, 3, 4].includes(body.traffic as number)) {
      return NextResponse.json({ error: "Need locationId and traffic 1-4" }, { status: 400 });
    }
    const ok = await db.setLocationTraffic(body.locationId, body.traffic as number);
    return NextResponse.json(ok ? { ok: true } : { error: "Not found" }, { status: ok ? 200 : 404 });
  }

  if (body.action === "assign-signup") {
    if (!body.signupId) {
      return NextResponse.json({ error: "Need signupId" }, { status: 400 });
    }
    if (body.locationId !== null && body.locationId !== undefined) {
      const { clusters } = await db.getDirectory();
      const loc = clusters.flatMap((c) => c.locations).find((l) => l.id === body.locationId);
      if (!loc) return NextResponse.json({ error: "Unknown location" }, { status: 400 });
    }
    const ok = await db.assignSignup(body.signupId, body.locationId ?? null);
    return NextResponse.json(ok ? { ok: true } : { error: "Not found" }, { status: ok ? 200 : 404 });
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

    const clusterId = body.clusterId;
    if (!clusterId) {
      const region = body.region ?? "";
      const clusterName = (body.clusterName ?? "").trim();
      if (!REGIONS.includes(region as (typeof REGIONS)[number]) || !clusterName) {
        return NextResponse.json(
          { error: "Pick an existing cluster, or provide region + new cluster name" },
          { status: 400 }
        );
      }
      const created = await db.addLocationWithCluster({
        region,
        clusterName,
        crossStreets: body.crossStreets ?? "",
        name,
        chain: (body.chain ?? "").trim() || "Other",
        type,
        address,
        traffic: [1, 2, 3, 4].includes(body.traffic as number) ? body.traffic : 2,
      });
      return NextResponse.json({ ok: true, ...created });
    }
    const id = await db.addLocation({
      clusterId,
      name,
      chain: (body.chain ?? "").trim() || "Other",
      type,
      address,
      traffic: [1, 2, 3, 4].includes(body.traffic as number) ? body.traffic : 2,
    });
    return NextResponse.json({ ok: true, id, clusterId });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
