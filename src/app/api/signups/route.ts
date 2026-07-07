import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { GROUP_KEYS, SLOT_KEYS } from "@/lib/constants";
import { addDays, isPreachingDay, isValidDate, todayLV } from "@/lib/dates";

export const dynamic = "force-dynamic";

function isAdmin(req: NextRequest): boolean {
  const passcode = process.env.ADMIN_PASSCODE;
  if (!passcode) return false;
  return req.headers.get("x-admin-passcode") === passcode;
}

export async function GET(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date");
  const token = req.nextUrl.searchParams.get("token");
  const db = getDb();
  if (token) {
    return NextResponse.json({ signups: await db.getSignupsByToken(token, todayLV()) });
  }
  if (date && isValidDate(date)) {
    return NextResponse.json({ signups: await db.getSignupsByDate(date) });
  }
  return NextResponse.json({ error: "Provide ?date=YYYY-MM-DD or ?token=..." }, { status: 400 });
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
  return NextResponse.json({ ok: true, ...result });
}

export async function DELETE(req: NextRequest) {
  const id = Number(req.nextUrl.searchParams.get("id"));
  const token = req.nextUrl.searchParams.get("token") ?? undefined;
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }
  const admin = isAdmin(req);
  if (!admin && !token) {
    return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  }
  const ok = await getDb().deleteSignup(id, { ownerToken: token, admin });
  if (!ok) {
    return NextResponse.json({ error: "Sign-up not found (or not yours)" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
