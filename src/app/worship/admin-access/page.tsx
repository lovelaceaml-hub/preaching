import { notFound } from "next/navigation";

import { TemporaryWorshipAdminAccessForm } from "@/components/worship/TemporaryWorshipAdminAccessForm";
import { isTemporaryPublicWorshipAccessEnabled } from "@/lib/worship/flags";
import { hasTemporaryAdminPin } from "@/lib/worship/temporary-public-access";

export const dynamic = "force-dynamic";

export const metadata = {
  robots: { index: false, follow: false },
};

/**
 * The temporary admin PIN form, gated on the server.
 *
 * It was a bare client component with no check of its own, which was invisible
 * while public demo mode redirected `/worship/**`. The Section 10 flip stops
 * that redirect, so without this gate an anonymous visitor would find a live PIN
 * box on a public page — and the PIN behind it clears every passkey step-up in
 * Worship. It now refuses unless the feature is switched on AND a PIN is
 * actually configured, so removing `WORSHIP_TEMPORARY_ADMIN_PIN` takes the form
 * away instead of leaving a box that can only answer 503.
 */
export default function TemporaryWorshipAdminAccessPage() {
  if (!isTemporaryPublicWorshipAccessEnabled() || !hasTemporaryAdminPin()) {
    notFound();
  }
  return <TemporaryWorshipAdminAccessForm />;
}
