import { PartnerAppShell } from "@/components/partner/AppShell";

export default function PartnerLayout({ children }: { children: React.ReactNode }) {
  return <PartnerAppShell>{children}</PartnerAppShell>;
}
