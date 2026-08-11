import { json } from "@/lib/partner/http";
import { requireWorshipAdmin } from "@/lib/worship/authorization";
import { runVerifiedCriticalBackupNow } from "@/lib/worship/backup";
import { getWorshipCapabilities } from "@/lib/worship/db";
import { worshipRoute } from "@/lib/worship/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = worshipRoute(async (_request, actor) => {
  requireWorshipAdmin(await getWorshipCapabilities(actor.user.id));
  return json(await runVerifiedCriticalBackupNow());
}, { write: true });
