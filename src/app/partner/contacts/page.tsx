import type { Metadata } from "next";
import { ContactsCompanion } from "@/components/partner/ministry/ContactsCompanion";

export const metadata: Metadata = {
  title: "Contacts | Preaching Companion",
};

export default function ContactsPage() {
  return <ContactsCompanion />;
}
