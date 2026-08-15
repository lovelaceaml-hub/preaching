/**
 * Fail-closed Study Rooms release switch.
 *
 * Member and public routes exist only when the server-only variable is exactly
 * `true`. Missing, empty, or misspelled values keep the unreleased module at a
 * 404 so a partial deployment cannot expose it accidentally.
 */
export function isStudyRoomsEnabled(): boolean {
  return process.env.STUDY_ROOMS_ENABLED === "true";
}

function exactTrue(name: string): boolean {
  return process.env[name] === "true";
}

/**
 * Section 2 keeps all new Rooms write surfaces fail-closed. The release switch
 * remains independent: even an accidentally enabled child flag cannot expose
 * a route while STUDY_ROOMS_ENABLED is off.
 */
export function isRoomsMemberBookingEnabled(): boolean {
  return isStudyRoomsEnabled() && exactTrue("ROOMS_MEMBER_BOOKING_ENABLED");
}

export function isRoomsPriorityWorkflowEnabled(): boolean {
  return isStudyRoomsEnabled() && exactTrue("ROOMS_PRIORITY_WORKFLOWS_ENABLED");
}

export function isRoomsDayOfEnhancementsEnabled(): boolean {
  return isStudyRoomsEnabled() && exactTrue("ROOMS_DAY_OF_ENHANCEMENTS_ENABLED");
}

/** Section 6 read-only coordinator freshness follows either released child. */
export function isRoomsCoordinatorBoardEnabled(): boolean {
  return isRoomsPriorityWorkflowEnabled() || isRoomsDayOfEnhancementsEnabled();
}

export function roomsFeatureFlags() {
  return {
    memberBooking: isRoomsMemberBookingEnabled(),
    priorityWorkflows: isRoomsPriorityWorkflowEnabled(),
    dayOfEnhancements: isRoomsDayOfEnhancementsEnabled(),
  } as const;
}
