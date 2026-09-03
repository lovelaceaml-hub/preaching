/**
 * The Section 7 receiver's only HTTP surface.
 *
 * This route is machine-to-machine. It is not linked from any page, it is not
 * in the sitemap, and `X-Robots-Tag: noindex, nofollow` plus `Cache-Control:
 * no-store` go out on every response including the failures, so nothing about a
 * run is cached, indexed, or crawled.
 *
 * Two things are deliberate about the order of work below.
 *
 * First, the raw body is read as bytes with `arrayBuffer()` BEFORE anything
 * parses it. The HMAC covers those exact bytes, so reading `request.json()`
 * first and re-encoding the result would authenticate a body the sender never
 * signed.
 *
 * Second, a request that carries ANY LV Zion session cookie is refused with 401
 * before the signature is even considered. An ordinary member's browser session
 * is not an authentication factor here and must never become a confused deputy
 * for the Firebase sender, so the cookie's presence alone ends the request.
 */
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import {
  LEGACY_PREACHING_SESSION_COOKIE,
  LV_ZION_SUPPORT_SESSION_COOKIE_POLICY,
  PARTNER_SESSION_COOKIE_POLICY,
} from "@/lib/partner/auth-policy";
import {
  WORSHIP_SYNC_MAX_BODY_BYTES,
  receiveWorshipFirebaseSync,
  type WorshipSyncReceipt,
} from "@/lib/worship/firebase-sync";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SESSION_COOKIES = [
  PARTNER_SESSION_COOKIE_POLICY.name,
  LEGACY_PREACHING_SESSION_COOKIE,
  LV_ZION_SUPPORT_SESSION_COOKIE_POLICY.name,
];

function respond(status: number, code: string): NextResponse {
  // The body is the status code and a fixed machine token. Nothing about the
  // payload, the member labels it carried, or the signature is echoed back.
  const response = NextResponse.json({ ok: status < 400, code }, { status });
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

/** Counts, hashes, identifiers, a key id, a status, and timing. Never a name. */
function logReceipt(receipt: WorshipSyncReceipt): void {
  console.info("worship_firebase_sync_run", {
    status: receipt.status,
    code: receipt.code,
    keyId: receipt.keyId,
    source: receipt.source,
    sourceSequence: receipt.sourceSequence,
    mode: receipt.mode,
    snapshotId: receipt.snapshotId,
    partIndex: receipt.partIndex,
    partCount: receipt.partCount,
    serviceCount: receipt.serviceCount,
    assignmentCount: receipt.assignmentCount,
    unresolvedCount: receipt.unresolvedCount,
    bodySha256: receipt.bodySha256,
    partSha256: receipt.partSha256,
    fullSha256: receipt.fullSha256,
    repeated: receipt.repeated,
    adopted: receipt.adopted,
    durationMs: receipt.durationMs,
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  for (const cookie of SESSION_COOKIES) {
    if (request.cookies.get(cookie)) return respond(401, "unauthenticated");
  }

  const declared = request.headers.get("content-length");
  // Refuse an oversized declaration without buffering it. The receiver repeats
  // this check on the actual bytes, because a declaration is only a claim.
  if (declared !== null && /^[0-9]{1,19}$/.test(declared)) {
    if (Number(declared) > WORSHIP_SYNC_MAX_BODY_BYTES) {
      return respond(413, "body_too_large");
    }
  }

  let rawBody: Uint8Array;
  try {
    rawBody = new Uint8Array(await request.arrayBuffer());
  } catch {
    return respond(400, "invalid_body");
  }

  try {
    const result = await receiveWorshipFirebaseSync({
      rawBody,
      contentLength: declared,
      timestamp: request.headers.get("x-lv-zion-sync-timestamp"),
      keyId: request.headers.get("x-lv-zion-sync-key-id"),
      signature: request.headers.get("x-lv-zion-sync-signature"),
    });
    logReceipt(result.receipt);
    return respond(result.status, result.code);
  } catch (error) {
    // A configuration fault or a database failure. The name of the error class
    // is the most that is safe to record; its message may quote a body.
    console.error("worship_firebase_sync_failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return respond(500, "internal_error");
  }
}
