import { json } from "@/lib/partner/http";
import { requireWorshipAdmin } from "@/lib/worship/authorization";
import { getLatestWorshipBackupReceiptStatus } from "@/lib/worship/backup-receipts";
import { getWorshipCapabilities } from "@/lib/worship/db";
import { worshipRoute } from "@/lib/worship/http";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async (_request, actor) => {
  requireWorshipAdmin(await getWorshipCapabilities(actor.user.id));
  return json(await getLatestWorshipBackupReceiptStatus());
});
