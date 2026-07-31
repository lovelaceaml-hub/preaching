import { requireRecentPasskey } from "@/lib/partner/reauth";
import type { PartnerActor } from "@/lib/partner/types";
import { getWorshipCapabilities } from "@/lib/worship/db";

export async function requireWorshipPrivilegedStepUp(
  actor: PartnerActor,
  action: string,
): Promise<void> {
  const capabilities = await getWorshipCapabilities(actor.user.id);
  if (
    capabilities.accountRole === "admin" ||
    capabilities.accountRole === "coordinator"
  ) {
    await requireRecentPasskey(actor, action);
  }
}
