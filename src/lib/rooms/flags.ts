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
