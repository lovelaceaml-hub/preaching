import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  type RoomsDirection,
  type RoomsPrototypeScreen,
  RoomsDirectionPrototype,
} from "@/components/rooms/design/RoomsDirectionPrototype";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

const directions: RoomsDirection[] = [
  "open-span",
  "quiet-ledger",
  "service-day",
];

const screens: RoomsPrototypeScreen[] = [
  "availability",
  "end-time",
  "details",
  "success",
  "mine",
  "manage",
  "empty",
  "loading",
  "error",
];

export const metadata: Metadata = {
  title: "Study Rooms — Clickable Direction",
  description: "A fictional interactive model for reviewing Study Rooms design.",
  robots: { index: false, follow: false },
};

export default async function RoomsDirectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ direction: string }>;
  searchParams: Promise<{ screen?: string; role?: string; capture?: string }>;
}) {
  await assertPreviewRouteAvailable();
  const { direction } = await params;
  const { screen, role, capture } = await searchParams;

  if (!directions.includes(direction as RoomsDirection)) notFound();

  return (
    <RoomsDirectionPrototype
      direction={direction as RoomsDirection}
      initialScreen={
        screens.includes(screen as RoomsPrototypeScreen)
          ? (screen as RoomsPrototypeScreen)
          : undefined
      }
      initialRole={role === "coordinator" ? "coordinator" : "member"}
      captureMode={capture === "1"}
    />
  );
}
