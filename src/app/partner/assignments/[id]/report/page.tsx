import type { Metadata } from "next";
import { AssignmentReportCompanion } from "@/components/partner/ministry/AssignmentReportCompanion";

export const metadata: Metadata = {
  title: "Record Results | Preaching Companion",
};

export default async function AssignmentReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <AssignmentReportCompanion assignmentId={id} />;
}
