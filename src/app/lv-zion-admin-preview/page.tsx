import type { Metadata } from "next";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { PreviewManagementApp } from "./PreviewManagementApp";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

export const metadata: Metadata = {
  title: "LV Zion App Administrator preview",
  description: "A fictional preview of the LV Zion App Administrator workspace for protected preview environments.",
  robots: { index: false, follow: false },
};

export default async function LvZionAdminPreviewPage() {
  await connection();
  const previewAllowed = process.env.VERCEL_ENV !== "production" && process.env.LV_ZION_UI_PREVIEW === "true";
  if (!previewAllowed) notFound();
  await assertPreviewRouteAvailable();
  return <PreviewManagementApp />;
}
