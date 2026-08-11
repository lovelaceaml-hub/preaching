import type { ComponentProps } from "react";

import { WorshipTimelineApp } from "@/components/worship/WorshipTimelineApp";
import { MemberWorshipDutyApp } from "@/components/worship/MemberWorshipDutyApp";
import { WorshipUsageOpen } from "@/components/worship/WorshipUsageOpen";

export type SignedInWorshipDutyAppProps = Omit<
  ComponentProps<typeof WorshipTimelineApp>,
  "publicDemo"
> & { connected?: boolean; manage?: boolean };

/** Signed-in boundary. Public `/demo/worship` must never import this component. */
export function SignedInWorshipDutyApp(props: SignedInWorshipDutyAppProps) {
  const canCoordinate =
    props.snapshot.capabilities.canManageOrganization ||
    props.snapshot.capabilities.coordinatedDepartmentIds.length > 0;
  if (!props.manage || !canCoordinate) {
    return (
      <>
      <WorshipUsageOpen disabled={props.testMode} />
      <MemberWorshipDutyApp
        snapshot={props.snapshot}
        displayName={props.displayName}
        unavailable={props.unavailable}
        sharedChrome={props.sharedChrome}
        testMode={props.testMode}
        testPersona={props.testPersona}
        connected={props.connected}
        canManage={canCoordinate}
        songPlannerAvailable={props.songPlannerAvailable}
        songAccess={props.songAccess}
        songLocalOnly={props.songLocalOnly || props.testMode || props.preview}
      />
      </>
    );
  }
  return (
    <>
    <WorshipUsageOpen disabled={props.testMode} />
    <WorshipTimelineApp
      {...props}
      publicDemo={false}
      initialRole="coordinator"
      lockCoordinatorMode
    />
    </>
  );
}
