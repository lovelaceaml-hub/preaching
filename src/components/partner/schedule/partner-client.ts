import { partnerMockSnapshot } from "./mock-data";
import type { AvailabilityDay, ConfirmationStatus, NewPairInput, PartnerSnapshot, SaveResult } from "./types";

export interface PartnerSchedulingClient {
  loadSnapshot(): Promise<PartnerSnapshot>;
  saveAvailability(days: AvailabilityDay[]): Promise<SaveResult>;
  confirmAssignment(assignmentId: string, status: ConfirmationStatus): Promise<SaveResult>;
  saveDraftPair(input: NewPairInput): Promise<SaveResult>;
  publishWeek(weekStart: string): Promise<SaveResult>;
}

function wait(ms = 220) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function copySnapshot(): PartnerSnapshot {
  return structuredClone(partnerMockSnapshot);
}

export const mockPartnerSchedulingClient: PartnerSchedulingClient = {
  async loadSnapshot() {
    await wait();
    return copySnapshot();
  },
  async saveAvailability() {
    await wait(350);
    return { ok: true, message: "Your availability is saved for next week." };
  },
  async confirmAssignment(_assignmentId, status) {
    await wait(350);
    return {
      ok: true,
      message: status === "confirmed" ? "Your partner can now see that you are still going." : "Your leaders have been notified that plans changed.",
    };
  },
  async saveDraftPair(input) {
    void input;
    await wait(400);
    return { ok: true, message: "Draft pair saved. It will stay private until the week is published." };
  },
  async publishWeek() {
    await wait(450);
    return { ok: true, message: "Next week is published. Members can now see their assignments." };
  },
};

// Root integration can replace this export with an authenticated API client.
export const partnerSchedulingClient: PartnerSchedulingClient = mockPartnerSchedulingClient;
