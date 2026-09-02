import { PartnerAppShell } from "@/components/partner/AppShell";

export default function ManagementLayout({ children }: { children: React.ReactNode }) {
  return <PartnerAppShell>{children}</PartnerAppShell>;
}
