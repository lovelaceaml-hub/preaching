import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  type WorshipDirection,
  type WorshipPrototypeScreen,
  WorshipDirectionPrototype,
} from "@/components/worship/design/WorshipDirectionPrototype";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

const directions: WorshipDirection[] = [
  "command-board",
  "service-timeline",
  "department-desk",
];

const screens: WorshipPrototypeScreen[] = [
  "schedule",
  "assign",
  "review",
  "published",
  "empty",
  "loading",
  "error",
  "success",
];

export const metadata: Metadata = {
  title: "Worship Duty — Clickable Direction",
  description: "A fictional interactive model for reviewing Worship Duty design.",
  robots: { index: false, follow: false },
};

export default async function WorshipDirectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ direction: string }>;
  searchParams: Promise<{ screen?: string; role?: string }>;
}) {
  await assertPreviewRouteAvailable();
  const { direction } = await params;
  const { screen, role } = await searchParams;

  if (!directions.includes(direction as WorshipDirection)) notFound();

  return (
    <WorshipDirectionPrototype
      direction={direction as WorshipDirection}
      initialScreen={
        screens.includes(screen as WorshipPrototypeScreen)
          ? (screen as WorshipPrototypeScreen)
          : undefined
      }
      initialRole={role === "member" ? "member" : "coordinator"}
    />
  );
}
