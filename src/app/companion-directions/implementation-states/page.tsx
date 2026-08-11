import type { Metadata } from "next";
import { PartnerPageShell, StatePanel } from "@/components/partner/schedule/ui";
import { assertPreviewRouteAvailable } from "@/lib/preview-routes";

export const metadata: Metadata = {
  title: "Preaching Companion — Implementation State Fixture",
  robots: { index: false, follow: false },
};

const states = {
  loading: {
    state: "loading",
    title: "Loading your day",
    description: "Checking preparation, assignments, follow-ups, and studies.",
  },
  empty: {
    state: "empty",
    title: "No assignment today",
    description: "Your next published assignment will appear here.",
  },
  error: {
    state: "error",
    title: "We couldn’t load Today",
    description: "Nothing was changed. Try again when your connection is ready.",
  },
  success: {
    state: "success",
    title: "Shared report complete",
    description: "The result is saved and the follow-up is ready.",
  },
} as const;

export default async function ImplementationStatePage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  await assertPreviewRouteAvailable();
  const { state } = await searchParams;
  const selected = states[state as keyof typeof states] ?? states.loading;
  return (
    <PartnerPageShell
      eyebrow="Preaching Companion · deterministic fixture"
      title="Today"
      description="This privacy-safe route proves the real state components against the approved direction."
    >
      <StatePanel {...selected} />
    </PartnerPageShell>
  );
}
