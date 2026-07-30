import { notFound } from "next/navigation";

import WorshipJoinHashClient from "@/components/worship/WorshipJoinHashClient";
import { isWorshipDisabled } from "@/lib/worship/flags";

// Rendered per request so WORSHIP_ENABLED is read at request time. Prerendering
// this page would bake the kill switch in at build time and leave the invitation
// page serving after Worship was turned off.
export const dynamic = "force-dynamic";

// Server component so the Worship kill switch is read on the server; the
// invitation token stays in the URL hash and is read by the client child.
export default function WorshipJoinPage() {
  if (isWorshipDisabled()) notFound();
  return <WorshipJoinHashClient />;
}
