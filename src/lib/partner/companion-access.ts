import { PartnerError, type PartnerActor } from "./types";

export function companionPilotAgeGroupId(): string | null {
  if (process.env.PREACHING_COMPANION_ENABLED !== "true") return null;
  const value = process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID?.trim() ?? "";
  return /^[a-z]+_[a-f0-9]{32}$/.test(value) ? value : null;
}

export function isCompanionPilotAgeGroup(ageGroupId: string | null | undefined): boolean {
  const pilotAgeGroupId = companionPilotAgeGroupId();
  return Boolean(pilotAgeGroupId && ageGroupId === pilotAgeGroupId);
}

export function requireCompanionPilotAgeGroup(
  ageGroupId: string | null | undefined,
): string {
  if (!isCompanionPilotAgeGroup(ageGroupId)) {
    throw new PartnerError("not_found", "Resource not found.", 404);
  }
  return ageGroupId as string;
}

export function companionPilotAgeGroupForActor(actor: PartnerActor): string | null {
  const rosterAgeGroupId = actor.capabilities.activeRosterPlacement?.ageGroupId;
  if (isCompanionPilotAgeGroup(rosterAgeGroupId)) return rosterAgeGroupId ?? null;
  const membershipAgeGroupId = actor.memberships.find(
    (membership) => membership.active && membership.ageGroupId,
  )?.ageGroupId;
  return isCompanionPilotAgeGroup(membershipAgeGroupId)
    ? membershipAgeGroupId ?? null
    : null;
}

export function requireCompanionPilotActor(actor: PartnerActor): string {
  return requireCompanionPilotAgeGroup(companionPilotAgeGroupForActor(actor));
}
