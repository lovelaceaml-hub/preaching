import { json } from "@/lib/partner/http";
import { requireWorshipAdmin } from "@/lib/worship/authorization";
import { runVerifiedCriticalBackupNow } from "@/lib/worship/backup";
import { getWorshipCapabilities } from "@/lib/worship/db";
import { worshipRoute } from "@/lib/worship/http";

export const dynamic = "force-dynamic";
// A verified backup is a whole-database snapshot followed by Google Drive work
// whose slowest legs are untimed, so this route needs more than the 60s the
// other routes take. See `BACKUP_TRANSACTION_DEADLINE_MS`.
export const maxDuration = 120;

export const POST = worshipRoute(async (_request, actor) => {
  requireWorshipAdmin(await getWorshipCapabilities(actor.user.id));
  return json(await runVerifiedCriticalBackupNow());
}, { write: true });
