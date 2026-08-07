import type { NextRequest } from "next/server";

import { safeEqual } from "@/lib/partner/crypto";
import { json } from "@/lib/partner/http";
import {
  getSongIngestParity,
  ingestSignalSetlist,
} from "@/lib/worship/song-ingest";
import { WorshipDataError } from "@/lib/worship/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The Signal song robot's write target in LV Zion — Section 9.
 *
 * Three deliberate choices about where this lives and what gates it:
 *
 *   - IT IS UNDER `/api/internal`, which `proxy.ts` does not match and
 *     `isWorshipDisabled()` deliberately does not cover. Public demo mode hides
 *     member surfaces; it must not stop an unattended daemon on Anthony's Mac
 *     from recording Saturday's service, because a message it cannot deliver is
 *     a message it has to hold.
 *
 *   - IT DOES NOT READ `WORSHIP_SONG_PLANNER_ENABLED`. That switch decides
 *     whether presiders see the planner, and it is off. The dual-write has to
 *     run BEFORE it is turned on — the whole point is that LV Zion is already
 *     carrying the record when the switch flips. Gating this on the planner
 *     would make the flip the moment data starts arriving instead.
 *
 *   - ITS TOKEN IS ITS OWN. `SONG_INGEST_TOKEN`, not `CRON_SECRET`. The cron
 *     secret lives in Supabase Vault and reaches the backup and maintenance
 *     jobs; this one lives in a Keychain item on one laptop. Neither should be
 *     able to spend the other. With no token set the endpoint answers 503, so an
 *     unconfigured deployment refuses rather than accepting anonymous writes.
 */

/** A Signal message carries at most 60 songs plus a short name; 64 KB is generous. */
const MAX_BODY_BYTES = 64 * 1024;

function unauthorized() {
  return json({ error: { code: "unauthorized", message: "Unauthorized." } }, 401);
}

function notConfigured() {
  return json(
    {
      error: {
        code: "song_ingest_not_configured",
        message: "This site does not accept Signal song ingests.",
      },
    },
    503,
  );
}

/**
 * Whether the caller holds the ingest token.
 *
 * `safeEqual` is a constant-time comparison, and an absent token is treated as
 * "this deployment does not do this" rather than "everything matches" — the
 * failure mode `isPublicDemoMode()` was written to avoid, in the other
 * direction.
 *
 * A caller presenting nothing is refused BEFORE the configuration is consulted,
 * so an anonymous prober cannot learn whether this deployment has an ingest
 * token. The daemon always presents one, so it still gets the 503 that tells it
 * to hold the message rather than discard it.
 */
function authorize(request: NextRequest): "ok" | "unconfigured" | "denied" {
  const supplied =
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!supplied) return "denied";
  const configured = process.env.SONG_INGEST_TOKEN;
  if (!configured || configured.length < 32) return "unconfigured";
  return safeEqual(configured, supplied) ? "ok" : "denied";
}

function failure(error: unknown, event: string) {
  if (error instanceof WorshipDataError) {
    return json({ error: { code: error.code, message: error.message } }, error.status);
  }
  // The message is never echoed: it can quote a song list or a member's name
  // back at whoever called, and the daemon only needs to know this was a 500 it
  // should retry.
  console.error(event, {
    name: error instanceof Error ? error.name : "UnknownError",
  });
  return json(
    {
      error: {
        code: "song_ingest_failed",
        message: "The service could not be recorded.",
      },
    },
    500,
  );
}

export async function POST(request: NextRequest) {
  const auth = authorize(request);
  if (auth === "unconfigured") return notConfigured();
  if (auth === "denied") return unauthorized();

  // Refuse on the declared length before reading, the way `bodyObject` does, so
  // an oversized body is never buffered in the first place.
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return json(
      { error: { code: "payload_too_large", message: "That request is too large." } },
      413,
    );
  }

  let payload: unknown;
  try {
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) {
      return json(
        { error: { code: "payload_too_large", message: "That request is too large." } },
        413,
      );
    }
    payload = JSON.parse(body);
  } catch {
    return json(
      { error: { code: "invalid_json", message: "That request is not valid JSON." } },
      400,
    );
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json(
      { error: { code: "invalid_payload", message: "That request is not a setlist." } },
      400,
    );
  }

  try {
    return json(await ingestSignalSetlist(payload));
  } catch (error) {
    return failure(error, "song_ingest_failed");
  }
}

/** Counts only, for the daemon's parity log and for the Section 11 cutover check. */
export async function GET(request: NextRequest) {
  const auth = authorize(request);
  if (auth === "unconfigured") return notConfigured();
  if (auth === "denied") return unauthorized();
  try {
    return json(await getSongIngestParity());
  } catch (error) {
    return failure(error, "song_ingest_parity_failed");
  }
}
