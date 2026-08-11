import type { ComponentProps } from "react";

import { WorshipTimelineApp } from "@/components/worship/WorshipTimelineApp";

export type SignedInWorshipDutyAppProps = Omit<
  ComponentProps<typeof WorshipTimelineApp>,
  "publicDemo"
>;

/** Signed-in boundary. Public `/demo/worship` must never import this component. */
export function SignedInWorshipDutyApp(props: SignedInWorshipDutyAppProps) {
  return <WorshipTimelineApp {...props} publicDemo={false} />;
}
