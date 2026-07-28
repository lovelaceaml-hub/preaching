import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { GROUP_KEYS, SLOT_KEYS } from "@/lib/constants";
import { addDays, isPreachingDay, isValidDate, todayLV } from "@/lib/dates";
import { hasLegacyAdminSession } from "@/lib/legacy-auth";
import { enforceAuthRateLimit } from "@/lib/partner/rate-limit";
import { PartnerError } from "@/lib/partner/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date");
  const token = req.headers.get("x-owner-token");
  const db = getDb();
  if (token) {
    return NextResponse.json({ signups: await db.getSignupsByToken(token, todayLV()) });
  }
  if (date && isValidDate(date)) {
    const signups = await db.getSignupsByDate(date);
    if (req.nextUrl.searchParams.get("view") === "roster") {
      if (!(await hasLegacyAdminSession(req))) {
        return NextResponse.json({ error: "Coordinator sign-in required" }, { status: 401 });
      }
      return NextResponse.json({ signups });
    }
    return NextResponse.json({
      signups: signups.map(({ slot, locationId }) => ({ slot, locationId })),
    });
  }
  return NextResponse.json({ error: "Provide a valid date or owner token." }, { status: 400 });
}

export async function POST(req: NextRequest) {
  let body: {
    date?: string;
    slots?: string[];
    locationId?: number | null;
    name?: string;
    group?: string;
    token?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const name = (body.name ?? "").trim().replace(/\s+/g, " ");
  const { date, slots, locationId, group, token } = body;

  if (!date || !isValidDate(date)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  const today = todayLV();
  if (date < today || date > addDays(today, 60)) {
    return NextResponse.json({ error: "Date must be today through the next 60 days" }, { status: 400 });
  }
  if (!isPreachingDay(date)) {
    return NextResponse.json(
      { error: "Preaching days are Monday through Thursday" },
      { status: 400 }
    );
  }
  if (!Array.isArray(slots) || slots.length === 0 || !slots.every((s) => SLOT_KEYS.includes(s))) {
    return NextResponse.json({ error: "Pick at least one valid time slot" }, { status: 400 });
  }
  if (!group || !GROUP_KEYS.includes(group as (typeof GROUP_KEYS)[number])) {
    return NextResponse.json({ error: "Invalid group" }, { status: 400 });
  }
  if (name.length < 2 || name.length > 40) {
    return NextResponse.json({ error: "Name must be 2-40 characters" }, { status: 400 });
  }
  if (!token || typeof token !== "string" || token.length < 8 || token.length > 64) {
    return NextResponse.json({ error: "Missing device token" }, { status: 400 });
  }
  try {
    await enforceAuthRateLimit(req, "legacy_signup", { subject: token });
  } catch (reason) {
    if (reason instanceof PartnerError) {
      return NextResponse.json({ error: reason.message }, { status: reason.status });
    }
    throw reason;
  }
  const db = getDb();
  // locationId is optional: null/undefined means "available — coordinators
  // will assign me somewhere" (the availability pool).
  let resolvedLocationId: number | null = null;
  if (locationId !== undefined && locationId !== null) {
    const { clusters } = await db.getDirectory();
    const location = clusters.flatMap((c) => c.locations).find((l) => l.id === locationId);
    if (!location || !location.active) {
      return NextResponse.json({ error: "Unknown location" }, { status: 400 });
    }
    resolvedLocationId = location.id;
  }

  const result = await db.createSignups({
    date,
    slots: [...new Set(slots)],
    locationId: resolvedLocationId,
    name,
    group,
    ownerToken: token,
  });
  if (result.created === 0) {
    return NextResponse.json({ error: "No sign-up was saved. Please try again." }, { status: 409 });
  }
  return NextResponse.json({ ok: true, ...result });
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  const token = req.headers.get("x-owner-token") ?? undefined;
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }
  const admin = await hasLegacyAdminSession(req);
  if (!admin && !token) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const ok = await getDb().deleteSignup(id, { ownerToken: token, admin });
  if (!ok) {
    return NextResponse.json({ error: "Sign-up not found (or not yours)" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
