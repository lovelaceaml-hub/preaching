import { PartnerError, type PartnerActor } from "./types";

const PILOT_AGE_GROUP_PATTERN = /^[a-z]+_[a-f0-9]{32}$/;

function companionEnabled(): boolean {
  return process.env.PREACHING_COMPANION_ENABLED === "true";
}

function configuredPilotAgeGroupId(): string {
  return process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID?.trim() ?? "";
}

/**
 * True while the Companion is confined to a single pilot age group.
 *
 * Leaving PREACHING_COMPANION_PILOT_AGE_GROUP_ID unset (with the Companion
 * flag on) opens the Companion to every age group; re-adding the variable
 * confines it again on the next deploy. A present-but-malformed value still
 * confines and matches nothing, so a typo can never open the Companion.
 */
export function isCompanionConfinedToPilot(): boolean {
  return companionEnabled() && configuredPilotAgeGroupId() !== "";
}

export function companionPilotAgeGroupId(): string | null {
  if (!companionEnabled()) return null;
  const value = configuredPilotAgeGroupId();
  return PILOT_AGE_GROUP_PATTERN.test(value) ? value : null;
}

export function isCompanionPilotAgeGroup(ageGroupId: string | null | undefined): boolean {
  if (!companionEnabled() || !ageGroupId) return false;
  if (!isCompanionConfinedToPilot()) return true;
  return ageGroupId === companionPilotAgeGroupId();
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
