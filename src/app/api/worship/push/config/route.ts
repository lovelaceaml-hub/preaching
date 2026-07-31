import { json } from "@/lib/partner/http";
import { worshipRoute } from "@/lib/worship/http";
import { publicWorshipPushKey } from "@/lib/worship/push";

export const dynamic = "force-dynamic";

export const GET = worshipRoute(async () =>
  json({ publicKey: publicWorshipPushKey() }));
