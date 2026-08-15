import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { DirectionPrototype } from "@/components/partner/design/DirectionPrototype";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

const directions = ["companion-path", "field-notes", "ready-board"] as const;
type Direction = (typeof directions)[number];

export const metadata: Metadata = {
  title: "Preaching Companion — Clickable Direction",
  description: "A fictional interactive model for reviewing the Preaching Companion design.",
  robots: { index: false, follow: false },
};

export default async function DirectionPrototypePage({
  params,
  searchParams,
}: {
  params: Promise<{ direction: string }>;
  searchParams: Promise<{ screen?: string }>;
}) {
  await assertPreviewRouteAvailable();
  const { direction } = await params;
  const { screen } = await searchParams;
  if (!directions.includes(direction as Direction)) notFound();
  const validScreens = [
    "today",
    "report",
    "contact",
    "follow-up",
    "empty",
    "loading",
    "error",
    "success",
  ];
  return (
    <DirectionPrototype
      direction={direction as Direction}
      initialScreen={
        validScreens.includes(screen ?? "")
          ? screen as "today" | "report" | "contact" | "follow-up" | "empty" | "loading" | "error" | "success"
          : undefined
      }
    />
  );
}
