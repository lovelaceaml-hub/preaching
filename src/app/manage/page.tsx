import type { Metadata } from "next";
import { ManagementApp } from "@/components/partner/manage/ManagementApp";

export const metadata: Metadata = {
  title: "Administrator",
  description: "Manage LV Zion account access and organization settings.",
  robots: { index: false, follow: false },
};

export default function ManagementPage() {
  return <ManagementApp basePath="/manage" />;
}
