import { NextRequest } from "next/server";
import { bodyObject, json, partnerAdminRoute } from "@/lib/partner/http";
import { searchAdminAccounts } from "@/lib/partner/admin-accounts";

export const dynamic = "force-dynamic";

export const POST = partnerAdminRoute(async (request: NextRequest) => {
  return json(await searchAdminAccounts(await bodyObject(request)));
}, { write: false });
