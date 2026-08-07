import { isPublicDemoMode } from "@/lib/public-demo";

/**
 * The one place that decides whether a reminder may leave the building.
 *
 * Reminders are the first thing this app does that reaches a real person
 * without them opening it first, so the gate is deliberately the opposite
 * shape of `isPublicDemoMode()`, which fails OPEN: this one fails CLOSED.
 * Two independent conditions must BOTH hold, and either one being unset,
 * blank, or misspelled keeps the app silent:
 *
 *   LV_ZION_PUBLIC_DEMO === "false"        the site is actually live
 *   PARTNER_REMINDERS_ENABLED === "true"   the owner turned reminders on
 *
 * The second is not redundant. The go-live flip (Section 10 of the launch
 * plan) opens the doors for people who choose to visit; it must not, on the
 * same afternoon and by accident, also start mailing everyone. Reminders get
 * their own switch that Anthony throws when he means to.
 *
 * While the gate is shut the processor still runs on its schedule — it purges
 * expired invitation contacts and re-queues stalled rows — but it queues no new
 * reminders and sends nothing. Queueing is suppressed on purpose: a dark run
 * that kept filling the table would deliver weeks of backdated reminders in one
 * burst the moment the gate opened.
 */
export type ReminderGate =
  | { live: true }
  | { live: false; reason: "public_demo_mode" | "reminders_not_enabled" };

export function reminderGate(): ReminderGate {
  if (isPublicDemoMode()) return { live: false, reason: "public_demo_mode" };
  if (process.env.PARTNER_REMINDERS_ENABLED !== "true") {
    return { live: false, reason: "reminders_not_enabled" };
  }
  return { live: true };
}

export function remindersLive(): boolean {
  return reminderGate().live;
}
