import { PartnerPageShell, StatePanel } from "@/components/partner/schedule/ui";

export default function PartnerLoading() {
  return <PartnerPageShell eyebrow="Prime Time" title="Loading partner scheduling" description="Preparing your next assignment."><StatePanel state="loading" title="Loading your schedule" description="This should only take a moment." /></PartnerPageShell>;
}
