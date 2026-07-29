"use client";

import { partnerFetch } from "@/lib/partner/client-http";
import type {
  AssignmentReport,
  MinistryContact,
  MinistryEventType,
  PreachingCountCategory,
  PreachingCountSegment,
} from "@/lib/partner/types";

async function mutation<T>(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: Record<string, unknown>,
): Promise<T> {
  return partnerFetch<T>(
    path,
    {
      method,
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    { fallbackMessage: "Your ministry update could not be saved." },
  );
}

export const ministryClient = {
  list(view: "follow_up" | "all" | "studies") {
    return partnerFetch<{ contacts: MinistryContact[] }>(
      `/api/partner/contacts?view=${encodeURIComponent(view)}`,
      undefined,
      { fallbackMessage: "Your private contacts could not be loaded." },
    );
  },

  get(contactId: string) {
    return partnerFetch<{ contact: MinistryContact }>(
      `/api/partner/contacts/${encodeURIComponent(contactId)}`,
      undefined,
      { fallbackMessage: "This private contact could not be loaded." },
    );
  },

  create(input: Record<string, unknown>) {
    return mutation<{ contact: MinistryContact }>("/api/partner/contacts", "POST", input);
  },

  update(contactId: string, input: Record<string, unknown>) {
    return mutation<{ contact: MinistryContact }>(
      `/api/partner/contacts/${encodeURIComponent(contactId)}`,
      "PATCH",
      input,
    );
  },

  addEvent(
    contactId: string,
    input: Record<string, unknown> & { type: MinistryEventType },
  ) {
    return mutation<{ contact: MinistryContact; eventId: string }>(
      `/api/partner/contacts/${encodeURIComponent(contactId)}/events`,
      "POST",
      input,
    );
  },

  addCollaborator(
    contactId: string,
    userId: string,
    role: "partner" | "bible_teacher" = "partner",
  ) {
    return mutation<{ contact: MinistryContact }>(
      `/api/partner/contacts/${encodeURIComponent(contactId)}/collaborators`,
      "POST",
      { userId, role },
    );
  },

  removeCollaborator(contactId: string, userId: string) {
    return mutation<{ removed: true; contact?: MinistryContact }>(
      `/api/partner/contacts/${encodeURIComponent(contactId)}/collaborators/${encodeURIComponent(userId)}`,
      "DELETE",
    );
  },

  getReport(assignmentId: string) {
    return partnerFetch<{
      report: AssignmentReport | null;
      assignment: Pick<
        AssignmentReport,
        | "assignmentId"
        | "ageGroupId"
        | "locationId"
        | "assignmentDate"
        | "assignmentStartTime"
        | "assignmentEndTime"
        | "locationName"
        | "memberIds"
      >;
    }>(
      `/api/partner/assignments/${encodeURIComponent(assignmentId)}/report`,
      undefined,
      { fallbackMessage: "The shared report could not be loaded." },
    );
  },

  openReport(assignmentId: string) {
    return mutation<{ report: AssignmentReport }>(
      `/api/partner/assignments/${encodeURIComponent(assignmentId)}/report`,
      "POST",
    );
  },

  completeReport(
    assignmentId: string,
    version: number,
    outcome: "no_new_contact" | "contact_activity",
  ) {
    return mutation<{ report: AssignmentReport }>(
      `/api/partner/assignments/${encodeURIComponent(assignmentId)}/report`,
      "PATCH",
      { version, outcome },
    );
  },

  adjustPreachingCount(
    assignmentId: string,
    category: PreachingCountCategory,
    segment: PreachingCountSegment,
    delta: 1 | -1,
  ) {
    return mutation<{ report: AssignmentReport }>(
      `/api/partner/assignments/${encodeURIComponent(assignmentId)}/report/counts`,
      "PATCH",
      { category, segment, delta },
    );
  },
};
