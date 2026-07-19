"use client";

import { Icon, PartnerPageShell, StatePanel, primaryButton } from "@/components/partner/schedule/ui";

export default function PartnerError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <PartnerPageShell eyebrow="Prime Time" title="Partner scheduling" description="Your saved schedule has not changed."><StatePanel state="error" title="Something went wrong" description="We couldn’t open this screen. Try again, or return later if the problem continues." action={<button type="button" onClick={reset} className={primaryButton}><Icon name="refresh" />Try again</button>} /></PartnerPageShell>;
}
