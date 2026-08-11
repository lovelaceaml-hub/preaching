import type { ComponentProps } from "react";

import { WorshipTimelineApp } from "@/components/worship/WorshipTimelineApp";

type PublicScheduleProps = Pick<
  ComponentProps<typeof WorshipTimelineApp>,
  "snapshot" | "displayName" | "unavailable"
>;

/**
 * Frozen presentation boundary for the public Firebase schedule.
 *
 * The signed-in redesign must not alter `/demo/worship`. Keeping its exact
 * prop contract here makes that exception visible in imports and code review.
 */
export function PublicWorshipScheduleApp(props: PublicScheduleProps) {
  return (
    <WorshipTimelineApp
      {...props}
      sharedChrome
      preview
      publicDemo
      initialRole="member"
    />
  );
}
