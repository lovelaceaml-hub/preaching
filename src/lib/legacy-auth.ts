import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const LEGACY_ADMIN_COOKIE = "__Host-preaching_admin_session";
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function passcodeMatches(candidate: unknown): boolean {
  const configured = process.env.ADMIN_PASSCODE;
  if (!configured || configured.length < 12 || typeof candidate !== "string") return false;
  const expected = Buffer.from(configured, "utf8");
  const received = Buffer.from(candidate, "utf8");
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export async function createLegacyAdminSession(): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await getDb().createAdminSession({
    id: randomUUID(),
    tokenHash: digest(token),
    expiresAt,
  });
  return { token, expiresAt };
}

export async function hasLegacyAdminSession(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get(LEGACY_ADMIN_COOKIE)?.value;
  if (!token) return false;
  return Boolean(await getDb().getAdminSession(digest(token), new Date().toISOString()));
}

export async function revokeLegacyAdminSession(request: NextRequest): Promise<void> {
  const token = request.cookies.get(LEGACY_ADMIN_COOKIE)?.value;
  if (token) await getDb().revokeAdminSession(digest(token), new Date().toISOString());
}

export function setLegacyAdminCookie(
  response: NextResponse,
  token: string,
  expiresAt: string,
): void {
  response.cookies.set({
    name: LEGACY_ADMIN_COOKIE,
    value: token,
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/",
    expires: new Date(expiresAt),
    priority: "high",
  });
}

export function clearLegacyAdminCookie(response: NextResponse): void {
  response.cookies.set({
    name: LEGACY_ADMIN_COOKIE,
    value: "",
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/",
    expires: new Date(0),
  });
}
