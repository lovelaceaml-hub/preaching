import type { Metadata } from "next";
import { ContactDetail } from "@/components/partner/ministry/ContactDetail";

export const metadata: Metadata = {
  title: "Contact | Preaching Companion",
};

export default async function ContactPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ContactDetail contactId={id} />;
}
