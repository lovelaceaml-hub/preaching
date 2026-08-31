import { afterEach, describe, expect, it } from "vitest";

import { setPartnerDbForTests, type PartnerSql, type SqlRunResult } from "./db";
import {
  acquireCanonicalAuthorityLocks,
  acquireUserAuthorityLock,
  acquireUserAuthorityLocks,
  assertHeldLeadershipScopeLocks,
  assertLastAdminQuorum,
  leadershipScopeKeysFromInvitation,
  revalidateCurrentSession,
  revokeSession,
  transitionProfileAtomically,
  withPassedTransactionContext,
} from "./account-authority";
import { acceptInvitation, activateClaimedInvitation } from "./service";
import { activateClaimedWorshipInvitation } from "../worship/invitations";
import {
  completeEnrollmentWithPassword,
  prepareEnrollmentForPassword,
} from "./enrollment";

type Row = Record<string, unknown>;

class RecordingSql implements PartnerSql {
  readonly dialect = "postgres" as const;
  readonly calls: Array<{ method: string; query: string; params: unknown[] }> = [];
  transactionCalls = 0;
  quorumCount = 2;

  constructor(private readonly scenario: "default" | "partner_acceptance" = "default") {}

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    this.calls.push({ method: "all", query, params });
    if (this.scenario === "partner_acceptance") {
      if (query.includes("FROM partner_global_role_appointments")) {
        return [{
          id: "gra_accept_inviter",
          user_id: "usr_partner_inviter",
          role: "app_admin",
          started_at: "2026-01-01T00:00:00.000Z",
          ended_at: null,
          supervision_active: true,
        }] as unknown as T[];
      }
      return [];
    }
    return [];
  }

  async get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    this.calls.push({ method: "get", query, params });
    if (this.scenario === "partner_acceptance") {
      if (query.includes("FROM partner_invitations")) {
        return {
          id: "inv_accept_recording",
          inviter_user_id: "usr_partner_inviter",
          accepted_by_user_id: null,
          accepted_at: null,
          revoked_at: null,
          expires_at: "2099-01-01T00:00:00.000Z",
          role: "member",
          age_group_id: "age_accept_recording",
          group_id: "grp_accept_recording",
          unit_id: null,
          grant_app_admin: false,
          grant_group_leader: false,
          grant_unit_leader: false,
          replacement_appointment_id: null,
          group_replacement_appointment_id: null,
          unit_replacement_appointment_id: null,
          age_group_name: "Recording age group",
          group_name: "Recording group",
          unit_name: null,
          inviter_name: "Recording inviter",
          recipient_title: "brother",
        } as unknown as T;
      }
      if (query.includes("FROM partner_profiles")) {
        return {
          id: "usr_partner_inviter",
          display_name: "Recording inviter",
          member_title: "brother",
          username: "recording.inviter",
          active: 1,
          deleted_at: null,
          auth_locked_at: null,
          transfer_in_progress: false,
          lifecycle_state: "operational",
          lifecycle_version: 1,
          account_revision: 1,
          auth_generation: 1,
          absolute_expires_at: "2099-01-01T00:00:00.000Z",
          expires_at: "2099-01-01T00:00:00.000Z",
          created_at: "2026-01-01T00:00:00.000Z",
          last_seen_at: "2026-01-01T00:00:00.000Z",
          renewed_at: "2026-01-01T00:00:00.000Z",
        } as unknown as T;
      }
      if (query.includes("FROM partner_groups")) {
        return { id: "grp_accept_recording", age_group_id: "age_accept_recording" } as unknown as T;
      }
      if (query.includes("partner_internal.record_transition_authority_witness")) {
        return { recorded: true } as unknown as T;
      }
    }
    if (query.includes("COUNT(DISTINCT profile.id)")) return { count: this.quorumCount } as unknown as T;
    if (query.includes("SELECT 1 AS present")) return { present: 1 } as unknown as T;
    if (query.includes("s.id AS session_id")) {
      return {
        session_id: "ses_actor",
        user_id: "usr_actor",
        expires_at: "2099-01-01T00:00:00.000Z",
        auth_generation: 4,
        lifecycle_version: 7,
        is_app_admin: true,
      } as unknown as T;
    }
    if (query.includes("partner_internal.transition_profile")) {
      return {
        id: "usr_target",
        active: 0,
        lifecycle_state: "suspended",
        lifecycle_version: 2,
        account_revision: 2,
        auth_generation: 2,
      } as unknown as T;
    }
    return undefined;
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.calls.push({ method: "run", query, params });
    if (this.scenario === "partner_acceptance" && query.startsWith("UPDATE partner_invitations")) {
      return { changes: 1 };
    }
    return { changes: query.startsWith("UPDATE partner_sessions") ? 1 : 0 };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    this.transactionCalls += 1;
    const child = new RecordingSql(this.scenario);
    child.quorumCount = this.quorumCount;
    const result = await work(child);
    this.calls.push(...child.calls);
    return result;
  }
}

type EnrollmentPurpose = "invitation" | "worship_invitation" | "recovery" | "email_recovery" | "bootstrap";
type EnrollmentStaleField =
  | "invitation_id"
  | "invitation_issuer_user_id"
  | "invitation_role"
  | "invitation_age_group_id"
  | "invitation_group_id"
  | "invitation_unit_id"
  | "invitation_grant_app_admin"
  | "invitation_grant_group_leader"
  | "invitation_grant_unit_leader"
  | "invitation_replacement_appointment_id"
  | "invitation_group_replacement_appointment_id"
  | "invitation_unit_replacement_appointment_id"
  | "replacement_user_id"
  | "replacement_role"
  | "replacement_scope"
  | "replacement_ended"
  | "worship_invitation_id"
  | "worship_inviter_user_id"
  | "worship_department_id"
  | "worship_membership_role";

type EnrollmentRecordingOptions = Readonly<{
  partnerRole?: "member" | "group_leader" | "unit_leader";
  grantGroupLeader?: boolean;
  grantUnitLeader?: boolean;
  staleField?: EnrollmentStaleField;
  replacementGroupUserId?: string;
  replacementUnitUserId?: string;
  replacementGroupAppointmentId?: string;
  replacementUnitAppointmentId?: string;
}>;

class EnrollmentRecordingSql implements PartnerSql {
  readonly dialect = "postgres" as const;
  readonly calls: Array<{ method: string; query: string; params: unknown[] }> = [];
  readonly token = "enrollment-recording-token";
  canonicalCompleteAt = -1;
  firstRowLockAt = -1;
  firstMutationAt = -1;
  readonly mutationQueries: string[] = [];
  transactionCalls = 0;
  private profileActive: boolean;
  private readonly partnerRole: EnrollmentRecordingOptions["partnerRole"];
  private readonly grantGroupLeader: boolean;
  private readonly grantUnitLeader: boolean;
  private readonly staleField: EnrollmentStaleField | undefined;
  private readonly replacementGroupUserId: string | undefined;
  private readonly replacementUnitUserId: string | undefined;
  private readonly replacementGroupAppointmentId: string;
  private readonly replacementUnitAppointmentId: string;

  constructor(
    private readonly purpose: EnrollmentPurpose,
    options: EnrollmentRecordingOptions = {},
  ) {
    this.profileActive = purpose !== "invitation" && purpose !== "worship_invitation";
    this.partnerRole = options.partnerRole ?? "member";
    this.grantGroupLeader = options.grantGroupLeader ?? false;
    this.grantUnitLeader = options.grantUnitLeader ?? false;
    this.staleField = options.staleField;
    this.replacementGroupUserId = options.replacementGroupUserId;
    this.replacementUnitUserId = options.replacementUnitUserId;
    this.replacementGroupAppointmentId = options.replacementGroupAppointmentId ?? "apt_group_replacement";
    this.replacementUnitAppointmentId = options.replacementUnitAppointmentId ?? "apt_unit_replacement";
  }

  private authorityUserId(): string | null {
    if (this.purpose === "invitation") return "usr_partner_inviter";
    if (this.purpose === "worship_invitation") return "usr_worship_inviter";
    if (this.purpose === "recovery") return "usr_recovery_issuer";
    return null;
  }

  private enrollmentRow(): Row {
    if (this.purpose === "worship_invitation") {
      return {
        id: "wen_setup",
        user_id: "usr_target",
        purpose: this.purpose,
        worship_invitation_id: "win_setup",
        worship_inviter_user_id: "usr_worship_inviter",
        invitation_id: null,
        recovery_token_id: null,
        recovery_issuer_user_id: null,
        worship_department_id: "wdep_setup",
        worship_membership_role: "member",
        worship_roster_entry_id: null,
      };
    }
    const invitation = this.partnerInvitationRow();
    return {
      id: "ens_setup",
      user_id: "usr_target",
      purpose: this.purpose,
      invitation_id: this.purpose === "invitation" ? "inv_setup" : null,
      invitation_issuer_user_id: this.purpose === "invitation"
        ? "usr_partner_inviter"
        : null,
      invitation_role: this.purpose === "invitation" ? invitation.role : null,
      invitation_age_group_id: this.purpose === "invitation" ? invitation.age_group_id : null,
      invitation_group_id: this.purpose === "invitation" ? invitation.group_id : null,
      invitation_unit_id: this.purpose === "invitation" ? invitation.unit_id : null,
      invitation_replacement_appointment_id: this.purpose === "invitation"
        ? invitation.replacement_appointment_id
        : null,
      invitation_grant_app_admin: this.purpose === "invitation" ? invitation.grant_app_admin : null,
      invitation_grant_group_leader: this.purpose === "invitation"
        ? invitation.grant_group_leader
        : null,
      invitation_grant_unit_leader: this.purpose === "invitation"
        ? invitation.grant_unit_leader
        : null,
      invitation_group_replacement_appointment_id: this.purpose === "invitation"
        ? invitation.group_replacement_appointment_id
        : null,
      invitation_unit_replacement_appointment_id: this.purpose === "invitation"
        ? invitation.unit_replacement_appointment_id
        : null,
      recovery_token_id: this.purpose === "recovery" ? "rcv_setup" : null,
      recovery_issuer_user_id: this.purpose === "recovery"
        ? "usr_recovery_issuer"
        : null,
      worship_inviter_user_id: null,
    };
  }

  private applyStaleField(row: Row): Row {
    if (this.canonicalCompleteAt < 0 || !this.staleField) return row;
    const next = { ...row };
    switch (this.staleField) {
      case "invitation_id":
        next.invitation_id = "inv_changed";
        next.id = "inv_changed";
        break;
      case "invitation_issuer_user_id":
        next.invitation_issuer_user_id = "usr_changed_issuer";
        next.inviter_user_id = "usr_changed_issuer";
        break;
      case "invitation_role":
        next.invitation_role = "group_leader";
        next.role = "group_leader";
        break;
      case "invitation_age_group_id":
        next.invitation_age_group_id = "age_changed";
        next.age_group_id = "age_changed";
        break;
      case "invitation_group_id":
        next.invitation_group_id = "grp_changed";
        next.group_id = "grp_changed";
        break;
      case "invitation_unit_id":
        next.invitation_unit_id = "unit_changed";
        next.unit_id = "unit_changed";
        break;
      case "invitation_grant_app_admin":
        next.invitation_grant_app_admin = !Boolean(next.invitation_grant_app_admin);
        next.grant_app_admin = !Boolean(next.grant_app_admin);
        break;
      case "invitation_grant_group_leader":
        next.invitation_grant_group_leader = !Boolean(next.invitation_grant_group_leader);
        next.grant_group_leader = !Boolean(next.grant_group_leader);
        break;
      case "invitation_grant_unit_leader":
        next.invitation_grant_unit_leader = !Boolean(next.invitation_grant_unit_leader);
        next.grant_unit_leader = !Boolean(next.grant_unit_leader);
        break;
      case "invitation_replacement_appointment_id":
        next.invitation_replacement_appointment_id = "apt_changed";
        next.replacement_appointment_id = "apt_changed";
        break;
      case "invitation_group_replacement_appointment_id":
        next.invitation_group_replacement_appointment_id = "apt_changed";
        next.group_replacement_appointment_id = "apt_changed";
        break;
      case "invitation_unit_replacement_appointment_id":
        next.invitation_unit_replacement_appointment_id = "apt_changed";
        next.unit_replacement_appointment_id = "apt_changed";
        break;
      case "worship_invitation_id":
        next.worship_invitation_id = "win_changed";
        next.id = "win_changed";
        break;
      case "worship_inviter_user_id":
        next.worship_inviter_user_id = "usr_changed_issuer";
        next.inviter_user_id = "usr_changed_issuer";
        break;
      case "worship_department_id":
        next.worship_department_id = "wdep_changed";
        next.department_id = "wdep_changed";
        break;
      case "worship_membership_role":
        next.worship_membership_role = "coordinator";
        next.membership_role = "coordinator";
        break;
    }
    return next;
  }

  private profileRow(userId: string): Row {
    const targetActive = this.profileActive ? 1 : 0;
    return {
      id: userId,
      display_name: userId === "usr_target" ? "Recording User" : "Recording Authority",
      member_title: "brother",
      username: userId === "usr_target" ? "recording.user" : "recording.authority",
      active: userId === "usr_target" ? targetActive : 1,
      deleted_at: null,
      auth_locked_at: null,
      transfer_in_progress: false,
      lifecycle_state: "operational",
      lifecycle_version: 1,
      account_revision: 1,
      auth_generation: 1,
      absolute_expires_at: "2099-01-01T00:00:00.000Z",
      expires_at: "2099-01-01T00:00:00.000Z",
      created_at: "2026-01-01T00:00:00.000Z",
      last_seen_at: "2026-01-01T00:00:00.000Z",
      renewed_at: "2026-01-01T00:00:00.000Z",
    };
  }

  private partnerInvitationRow(): Row {
    return {
      id: "inv_setup",
      inviter_user_id: "usr_partner_inviter",
      accepted_by_user_id: "usr_target",
      accepted_at: null,
      revoked_at: null,
      expires_at: "2099-01-01T00:00:00.000Z",
      role: this.partnerRole,
      age_group_id: "age_setup",
      group_id: "grp_setup",
      unit_id: this.partnerRole === "unit_leader" || this.grantUnitLeader ? "unit_setup" : null,
      grant_app_admin: false,
      grant_group_leader: this.grantGroupLeader,
      grant_unit_leader: this.grantUnitLeader,
      replacement_appointment_id: null,
      group_replacement_appointment_id: this.replacementGroupUserId
        ? this.replacementGroupAppointmentId
        : null,
      unit_replacement_appointment_id: this.replacementUnitUserId
        ? this.replacementUnitAppointmentId
        : null,
    };
  }

  private replacementRows(): Row[] {
    const rows: Row[] = [];
    if (this.replacementGroupUserId) {
      rows.push({
        id: this.replacementGroupAppointmentId,
        membership_id: "mem_former_group",
        user_id: this.staleField === "replacement_user_id" && this.canonicalCompleteAt >= 0
          ? "usr_reassigned_group"
          : this.replacementGroupUserId,
        role: "group_leader",
        age_group_id: "age_setup",
        group_id: "grp_setup",
        unit_id: null,
        ended_at: this.staleField === "replacement_ended" && this.canonicalCompleteAt >= 0
          ? "2099-01-01T00:00:00.000Z"
          : null,
      });
    }
    if (this.replacementUnitUserId) {
      rows.push({
        id: this.replacementUnitAppointmentId,
        membership_id: "mem_former_unit",
        user_id: this.staleField === "replacement_user_id" && this.canonicalCompleteAt >= 0
          ? "usr_reassigned_unit"
          : this.replacementUnitUserId,
        role: this.staleField === "replacement_role" && this.canonicalCompleteAt >= 0
          ? "group_leader"
          : "unit_leader",
        age_group_id: "age_setup",
        group_id: this.staleField === "replacement_scope" && this.canonicalCompleteAt >= 0
          ? "grp_changed"
          : "grp_setup",
        unit_id: this.staleField === "replacement_scope" && this.canonicalCompleteAt >= 0
          ? "unit_changed"
          : "unit_setup",
        ended_at: null,
      });
    }
    return rows.sort((left, right) => String(left.id).localeCompare(String(right.id)));
  }

  private worshipInvitationRow(): Row {
    return {
      id: "win_setup",
      inviter_user_id: "usr_worship_inviter",
      accepted_by_user_id: "usr_target",
      accepted_at: null,
      revoked_at: null,
      expires_at: "2099-01-01T00:00:00.000Z",
      department_id: "wdep_setup",
      roster_entry_id: null,
      membership_role: "member",
    };
  }

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    this.calls.push({ method: "all", query, params });
    if (query.includes("FROM partner_leader_appointments")) {
      return this.replacementRows() as unknown as T[];
    }
    if (query.includes("FROM partner_global_role_appointments appointment")) {
      return [{
        id: "gra_inviter",
        user_id: String(params[0] ?? this.authorityUserId() ?? "usr_target"),
        role: "app_admin",
        started_at: "2026-01-01T00:00:00.000Z",
        ended_at: null,
        supervision_active: true,
      }] as unknown as T[];
    }
    return [];
  }

  async get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    this.calls.push({ method: "get", query, params });
    if (query.includes("partner_internal.transition_profile")) {
      this.profileActive = true;
      return {
        id: "usr_target",
        active: 1,
        lifecycle_state: "operational",
        lifecycle_version: 2,
        account_revision: 2,
        auth_generation: 2,
      } as unknown as T;
    }
    if (query.includes("FROM partner_restricted_enrollment_sessions enrollment")) {
      return this.purpose === "worship_invitation"
        ? undefined
        : this.applyStaleField(this.enrollmentRow()) as T;
    }
    if (query.includes("FROM worship_enrollment_sessions enrollment")) {
      return this.purpose === "worship_invitation"
        ? this.applyStaleField(this.enrollmentRow()) as T
        : undefined;
    }
    if (query.includes("FROM partner_invitations")) {
      return this.purpose === "invitation"
        ? this.applyStaleField(this.partnerInvitationRow()) as T
        : undefined;
    }
    if (query.includes("FROM worship_invitations")) {
      return this.purpose === "worship_invitation"
        ? this.applyStaleField(this.worshipInvitationRow()) as T
        : undefined;
    }
    if (query.includes("FROM partner_profiles")) {
      const userId = String(params.find((param) => typeof param === "string" && param.startsWith("usr_")) ?? "usr_target");
      return this.profileRow(userId) as T;
    }
    if (query.includes("FROM partner_memberships")) {
      return {
        id: "mem_setup",
        user_id: "usr_target",
        role: "member",
        age_group_id: "age_setup",
        group_id: "grp_setup",
        unit_id: null,
        active: 0,
      } as unknown as T;
    }
    if (query.includes("FROM partner_leader_appointments")) {
      const replacement = this.replacementRows().find((row) =>
        String(row.role) === String(params[1] ?? "")
        || String(row.id) === String(params[0] ?? ""),
      );
      return replacement as unknown as T | undefined;
    }
    if (query.includes("FROM partner_groups")) {
      return { id: "grp_setup", age_group_id: "age_setup" } as unknown as T;
    }
    if (query.includes("FROM partner_units")) {
      return { id: "unit_setup", group_id: "grp_setup", age_group_id: "age_setup" } as unknown as T;
    }
    if (query.includes("FROM partner_recovery_tokens")) {
      if (this.purpose !== "recovery") return undefined;
      return {
        id: "rcv_setup",
        target_user_id: "usr_target",
        issued_by_user_id: "usr_recovery_issuer",
        issued_under_global_appointment_id: "gra_issuer",
        issued_under_scoped_appointment_id: null,
      } as unknown as T;
    }
    if (query.includes("SELECT (")) return { protected: false } as unknown as T;
    if (query.includes("FROM partner_global_role_appointments")) return {
      id: "gra_issuer",
      user_id: this.authorityUserId() ?? "usr_target",
      role: "app_admin",
      ended_at: null,
    } as unknown as T;
    if (query.includes("FROM partner_roster_placements")) return { group_id: "grp_setup" } as unknown as T;
    if (query.includes("FROM worship_department_memberships")) return undefined;
    if (query.includes("SELECT 1 AS present")) return { present: 1 } as unknown as T;
    if (query.includes("to_regclass")) return undefined;
    if (query.includes("partner_pin_credentials")) return undefined;
    if (query.includes("partner_password_credentials")) return undefined;
    return undefined;
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    const index = this.calls.push({ method: "run", query, params }) - 1;
    if (query.includes("FROM partner_account_lifecycle_events")) this.canonicalCompleteAt = index;
    if (query.includes("FOR UPDATE") && this.firstRowLockAt === -1) {
      this.firstRowLockAt = index;
    }
    if (/^(UPDATE|INSERT|DELETE)\b/i.test(query.trim())) {
      if (this.firstMutationAt === -1) this.firstMutationAt = index;
      this.mutationQueries.push(query);
      if (query.includes("UPDATE partner_profiles") && query.includes("SET active = 1")) {
        this.profileActive = true;
      }
    }
    return { changes: 1 };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    this.transactionCalls += 1;
    return work(this);
  }
}

afterEach(() => {
  setPartnerDbForTests(null);
});

describe("account authority primitives", () => {
  it("sorts and deduplicates user IDs, then follows the canonical phases", async () => {
    const db = new RecordingSql();
    await withPassedTransactionContext(db, async (tx) => {
      await acquireCanonicalAuthorityLocks(tx, {
        userIds: ["usr_b", "usr_a", "usr_b", "usr_a"],
        needsAppAdminQuorum: true,
        includeLifecycleEvent: true,
      });
    });
    expect(db.transactionCalls).toBe(1);
    const sql = db.calls.filter((call) => call.method === "run").map((call) => call.query);
    expect(sql[0]).toContain("pg_advisory_xact_lock(?)");
    expect(db.calls.filter((call) => call.method === "run").slice(1, 3).every((call) =>
      String(call.params[0]).startsWith("partner-user-authority:"))).toBe(true);
    expect(db.calls.filter((call) => call.method === "run")[1].params).toEqual(["partner-user-authority:usr_a"]);
    expect(db.calls.filter((call) => call.method === "run")[2].params).toEqual(["partner-user-authority:usr_b"]);
    const phases = sql.map((query) =>
      query.includes("partner_profiles") ? "profiles" :
        query.includes("webauthn_challenges") || query.includes("recovery_tokens") ||
        query.includes("restricted_enrollment") || query.includes("credentials") ||
        query.includes("auth_tokens") || query.includes("email_change") ||
        query.includes("partner_identities") || query.includes("partner_phone_identities") ||
        query.includes("phone_verification_attempts") || query.includes("partner_calendar_feeds") ||
        query.includes("worship_calendar_feeds") ? "credentials" :
          query.includes("partner_sessions") ? "sessions" :
              query.includes("role_appointments") || query.includes("roster_placements") ||
              query.includes("leader_appointments") ? "roles" :
              query.includes("module_") ? "grants" :
                query.includes("partner_invitations") || query.includes("worship_invitations") ? "invitations" :
                  query.includes("lifecycle_reviews") || query.includes("partner_outbox") ||
                query.includes("worship_enrollment_sessions") || query.includes("worship_department_memberships") ||
                query.includes("partner_group_join_links") ? "workflow" :
                  query.includes("lifecycle_events") ? "events" : "advisory",
    );
    expect(phases).toEqual([
      "advisory", "advisory", "advisory", "advisory", "advisory",
      "invitations", "invitations", "invitations", "invitations",
      "profiles", "profiles",
      "sessions", "sessions",
      ...Array.from({ length: 26 }, () => "credentials"),
      "roles", "roles", "roles", "roles", "roles", "roles", "roles", "roles",
      "grants", "grants", "grants", "grants",
      ...Array.from({ length: 10 }, () => "workflow"),
      "events", "events",
    ]);
    const phaseRank: Record<string, number> = {
      advisory: 0,
      invitations: 1,
      profiles: 2,
      sessions: 3,
      credentials: 4,
      roles: 5,
      grants: 6,
      workflow: 7,
      events: 8,
    };
    expect(phases.every((phase, index) => index === 0 || phaseRank[phase] >= phaseRank[phases[index - 1]])).toBe(true);

    const orderedTables: Array<[string, string]> = [
      ["partner_profiles", "id"],
      ["partner_sessions", "id"],
      ["partner_pin_credentials", "user_id"],
      ["partner_password_credentials", "user_id"],
      ["partner_email_auth_tokens", "id"],
      ["partner_email_change_requests", "id"],
      ["partner_webauthn_credentials", "id"],
      ["partner_webauthn_challenges", "id"],
      ["partner_recovery_tokens", "id"],
      ["partner_restricted_enrollment_sessions", "id"],
      ["partner_identities", "recipient_hash"],
      ["partner_phone_identities", "id"],
      ["partner_phone_verification_attempts", "id"],
      ["partner_calendar_feeds", "id"],
      ["worship_calendar_feeds", "id"],
      ["partner_global_role_appointments", "id"],
      ["partner_scoped_role_appointments", "id"],
      ["partner_module_grants", "id"],
      ["partner_module_denials", "id"],
      ["partner_invitations", "id"],
      ["worship_invitations", "id"],
      ["worship_enrollment_sessions", "id"],
      ["worship_department_memberships", "id"],
      ["partner_group_join_links", "id"],
      ["partner_account_lifecycle_reviews", "id"],
      ["partner_outbox", "id"],
      ["partner_account_lifecycle_events", "id"],
    ];
    for (const [table, primaryKey] of orderedTables) {
      const tableCalls = db.calls.filter((call) =>
        call.method === "run" && (table === "partner_sessions"
          ? call.query.startsWith("SELECT id FROM partner_sessions WHERE")
          : call.query.includes(`FROM ${table} `)));
      expect(tableCalls).toHaveLength(2);
      const expectedParams = table === "partner_webauthn_challenges" || table === "partner_recovery_tokens"
        ? [["usr_a", "usr_a"], ["usr_b", "usr_b"]]
        : [["usr_a"], ["usr_b"]];
      expect(tableCalls.map((call) => call.params)).toEqual(expectedParams);
      expect(tableCalls.every((call) => call.query.includes(`ORDER BY ${primaryKey} FOR UPDATE`))).toBe(true);
    }
  });

  it("locks sorted leadership scopes after quorum and user advisories", async () => {
    const db = new RecordingSql();
    const invitation = {
      role: "member",
      group_id: "grp_scope",
      unit_id: "unit_scope",
      grant_group_leader: true,
      grant_unit_leader: true,
    };
    const expectedScopes = leadershipScopeKeysFromInvitation(invitation);
    expect(expectedScopes).toEqual([
      "partner-leadership-scope:group_leader:grp_scope",
      "partner-leadership-scope:unit_leader:unit_scope",
    ]);
    await withPassedTransactionContext(db, async (tx) => {
      await acquireCanonicalAuthorityLocks(tx, {
        userIds: ["usr_b", "usr_a", "usr_a"],
        needsAppAdminQuorum: true,
        leadershipScopeKeys: [expectedScopes[1]!, expectedScopes[0]!, expectedScopes[0]!],
      });
      expect(assertHeldLeadershipScopeLocks(tx, expectedScopes)).toEqual(expectedScopes);
    });
    const advisoryCalls = db.calls.filter((call) =>
      call.method === "run" && call.query.includes("pg_advisory_xact_lock"));
    expect(advisoryCalls.map((call) => call.params)).toEqual([
      [728014520191],
      ["partner-user-authority:usr_a"],
      ["partner-user-authority:usr_b"],
      ...expectedScopes.map((scope) => [scope]),
    ]);
    const firstRowLock = db.calls.findIndex((call) =>
      call.method === "run" && call.query.includes("FROM partner_profiles"));
    expect(advisoryCalls.every((call) => db.calls.indexOf(call) < firstRowLock)).toBe(true);
  });

  it("locks exact sorted Partner and Worship invitations before lifecycle events", async () => {
    const db = new RecordingSql();
    await withPassedTransactionContext(db, async (tx) => {
      await acquireCanonicalAuthorityLocks(tx, {
        userIds: ["usr_target"],
        partnerInvitationIds: ["inv_b", "inv_a", "inv_b"],
        worshipInvitationIds: ["win_b", "win_a"],
        includeLifecycleEvent: true,
      });
    });
    const partnerLock = db.calls.find((call) =>
      call.method === "run"
      && call.query.includes("FROM partner_invitations")
      && call.query.includes("IN (?, ?)")
      && call.query.includes("FOR UPDATE"),
    );
    const worshipLock = db.calls.find((call) =>
      call.method === "run"
      && call.query.includes("FROM worship_invitations")
      && call.query.includes("IN (?, ?)")
      && call.query.includes("FOR UPDATE"),
    );
    const lifecycleLock = db.calls.find((call) =>
      call.method === "run"
      && call.query.includes("FROM partner_account_lifecycle_events")
      && call.query.includes("FOR UPDATE"),
    );
    expect(partnerLock?.params).toEqual(["inv_a", "inv_b"]);
    expect(worshipLock?.params).toEqual(["win_a", "win_b"]);
    expect(partnerLock).toBeDefined();
    expect(worshipLock).toBeDefined();
    expect(lifecycleLock).toBeDefined();
    expect(db.calls.indexOf(partnerLock!)).toBeLessThan(db.calls.indexOf(lifecycleLock!));
    expect(db.calls.indexOf(worshipLock!)).toBeLessThan(db.calls.indexOf(lifecycleLock!));
    const advisories = db.calls.filter((call) =>
      call.method === "run" && call.query.includes("pg_advisory_xact_lock"),
    );
    const firstRowLock = db.calls.findIndex((call) =>
      call.method === "run" && call.query.includes("FOR UPDATE"),
    );
    expect(firstRowLock).toBeGreaterThan(-1);
    expect(advisories.every((call) => db.calls.indexOf(call) < firstRowLock)).toBe(true);
  });

  it("rejects an unbranded pool or client before SQL", async () => {
    const db = new RecordingSql();
    const calls = [
      acquireUserAuthorityLock(db as never, "usr_a"),
      acquireUserAuthorityLocks(db as never, ["usr_a"]),
      acquireCanonicalAuthorityLocks(db as never, { userIds: ["usr_a"] }),
      revalidateCurrentSession(db as never, { sessionId: "ses_a", actorUserId: "usr_a" }),
      assertLastAdminQuorum(db as never, { removingUserId: "usr_a" }),
      revokeSession(db as never, { sessionId: "ses_a", reasonCode: "admin_revoked" }),
      transitionProfileAtomically(db as never, {
        userId: "usr_a",
        fromState: "operational",
        toState: "suspended",
        expectedLifecycleVersion: 1,
        expectedAccountRevision: 1,
        expectedAuthGeneration: 1,
        active: false,
        actorUserId: "usr_actor",
        sessionId: "ses_actor",
        eventType: "suspended",
        reasonCode: "account_suspended",
        reason: "Test suspension",
        canonicalAuthority: {
          userIds: ["usr_actor", "usr_a"],
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
        },
      }),
      activateClaimedInvitation(db as never, "usr_a", "inv_a"),
      activateClaimedWorshipInvitation(db as never, "usr_a", "win_a"),
    ];
    for (const call of calls) {
      await expect(call).rejects.toThrow(/transaction callback client/);
    }
    expect(db.calls).toHaveLength(0);
  });

  it("routes a lifecycle mutation through one private atomic database call", async () => {
    const db = new RecordingSql();
    const result = await withPassedTransactionContext(db, async (tx) => {
      await acquireCanonicalAuthorityLocks(tx, {
        userIds: ["usr_target", "usr_actor"],
        needsAppAdminQuorum: true,
        includeLifecycleEvent: true,
        transitionWitness: { targetUserId: "usr_target", actorUserId: "usr_actor" },
      });
      return transitionProfileAtomically(tx, {
        userId: "usr_target",
        fromState: "operational",
        toState: "suspended",
        expectedLifecycleVersion: 1,
      expectedAccountRevision: 1,
      expectedAuthGeneration: 1,
      active: false,
      actorUserId: "usr_actor",
      sessionId: "ses_actor",
      eventType: "suspended",
      reasonCode: "account_suspended",
      reason: "Test suspension",
        canonicalAuthority: {
          userIds: ["usr_target", "usr_actor"],
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
          transitionWitness: { targetUserId: "usr_target", actorUserId: "usr_actor" },
        },
      });
    });
    expect(result).toMatchObject({
      id: "usr_target",
      lifecycle_state: "suspended",
      lifecycle_version: 2,
      account_revision: 2,
      auth_generation: 2,
    });
    const transitionCalls = db.calls.filter((call) => call.query.includes("partner_internal.transition_profile"));
    expect(transitionCalls).toHaveLength(1);
    expect(transitionCalls[0]?.params).toEqual([
      "usr_target", "operational", "suspended", 1, 1, 1, 0,
      "usr_actor", "ses_actor", "suspended", "account_suspended", "Test suspension",
    ]);
    const canonicalRuns = db.calls.filter((call) => call.method === "run");
    expect(canonicalRuns.length).toBeGreaterThan(0);
    expect(canonicalRuns.findIndex((call) => call.query.includes("partner_internal.transition_profile"))).toBe(-1);
    expect(canonicalRuns.every((call) => call.query.includes("pg_advisory_xact_lock") || call.query.includes("FOR UPDATE"))).toBe(true);
  });

  it("binds production Partner acceptance to app-admin quorum ownership", async () => {
    const db = new RecordingSql("partner_acceptance");
    setPartnerDbForTests(db);
    await acceptInvitation("recording-invitation-token-that-is-long-enough", {
      displayName: "Acceptance recording member",
      memberTitle: "brother",
    });
    const quorumIndex = db.calls.findIndex((call) =>
      call.method === "run"
      && call.query.includes("pg_advisory_xact_lock(?)")
      && call.params[0] === 728014520191,
    );
    const invitationLockIndex = db.calls.findIndex((call) =>
      call.query.includes("FROM partner_invitations") && call.query.includes("FOR UPDATE"),
    );
    const firstRowLockIndex = db.calls.findIndex((call) => call.query.includes("FOR UPDATE"));
    expect(quorumIndex).toBeGreaterThanOrEqual(0);
    expect(invitationLockIndex).toBeGreaterThan(quorumIndex);
    expect(firstRowLockIndex).toBeGreaterThan(quorumIndex);
    expect(db.calls[quorumIndex]?.params).toEqual([728014520191]);
  });

  it("rejects a branded transition without its exact canonical state before SQL", async () => {
    const db = new RecordingSql();
    await expect(withPassedTransactionContext(db, (tx) =>
      transitionProfileAtomically(tx, {
        userId: "usr_target",
        fromState: "operational",
        toState: "operational",
        expectedLifecycleVersion: 1,
        expectedAccountRevision: 1,
        expectedAuthGeneration: 1,
        active: true,
        actorUserId: "usr_target",
        sessionId: null,
        eventType: "reactivated",
        reasonCode: "lifecycle_transition",
        reason: "Missing invitation locks",
        canonicalAuthority: {
          userIds: ["usr_target"],
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
        },
      }),
    )).rejects.toMatchObject({ code: "authority_lock_order_violation" });
    expect(db.calls).toHaveLength(0);
  });

  it("rejects extra canonical state before invoking transition SQL", async () => {
    const db = new RecordingSql();
    await expect(withPassedTransactionContext(db, async (tx) => {
      await acquireCanonicalAuthorityLocks(tx, {
        userIds: ["usr_target", "usr_actor"],
        needsAppAdminQuorum: true,
        includeLifecycleEvent: true,
        transitionWitness: { targetUserId: "usr_target", actorUserId: "usr_actor" },
      });
      return transitionProfileAtomically(tx, {
        userId: "usr_target",
        fromState: "operational",
        toState: "suspended",
        expectedLifecycleVersion: 1,
        expectedAccountRevision: 1,
        expectedAuthGeneration: 1,
        active: false,
        actorUserId: "usr_actor",
        sessionId: "ses_actor",
        eventType: "suspended",
        reasonCode: "account_suspended",
        reason: "Extra canonical domain state",
        canonicalAuthority: {
          userIds: ["usr_target", "usr_actor"],
          domainAdvisoryKeys: ["partner-organization:extra"],
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
          transitionWitness: { targetUserId: "usr_target", actorUserId: "usr_actor" },
        },
      });
    })).rejects.toMatchObject({ code: "authority_lock_order_violation" });
    expect(db.calls.filter((call) => call.query.includes("partner_internal.transition_profile"))).toHaveLength(0);
  });

  it("rejects a mismatched transition witness before invoking transition SQL", async () => {
    const db = new RecordingSql();
    await expect(withPassedTransactionContext(db, async (tx) => {
      await acquireCanonicalAuthorityLocks(tx, {
        userIds: ["usr_target", "usr_actor"],
        needsAppAdminQuorum: true,
        includeLifecycleEvent: true,
        transitionWitness: {
          targetUserId: "usr_target",
          actorUserId: "usr_actor",
          userIds: ["usr_target", "usr_actor"],
        },
      });
      return transitionProfileAtomically(tx, {
        userId: "usr_target",
        fromState: "operational",
        toState: "suspended",
        expectedLifecycleVersion: 1,
        expectedAccountRevision: 1,
        expectedAuthGeneration: 1,
        active: false,
        actorUserId: "usr_actor",
        sessionId: "ses_actor",
        eventType: "suspended",
        reasonCode: "account_suspended",
        reason: "Mismatched transition witness",
        canonicalAuthority: {
          userIds: ["usr_target", "usr_actor"],
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
          transitionWitness: {
            targetUserId: "usr_target",
            actorUserId: "usr_actor",
            userIds: ["usr_actor", "usr_target", "usr_extra"],
          },
        },
      });
    })).rejects.toMatchObject({ code: "authority_lock_order_violation" });
    expect(db.calls.filter((call) => call.query.includes("partner_internal.transition_profile"))).toHaveLength(0);
  });

  it("revalidates the exact current session after profile state checks", async () => {
    const db = new RecordingSql();
    const snapshot = await withPassedTransactionContext(db, async (tx) =>
      revalidateCurrentSession(tx, {
        sessionId: "ses_actor",
        actorUserId: "usr_actor",
        expectedAuthGeneration: 4,
        expectedLifecycleVersion: 7,
        requireAppAdmin: true,
      }),
    );
    expect(snapshot).toMatchObject({
      sessionId: "ses_actor",
      actorUserId: "usr_actor",
      authGeneration: 4,
      lifecycleVersion: 7,
      isAppAdmin: true,
    });
    const sessionQuery = db.calls.find((call) => call.query.includes("s.id AS session_id"))?.query ?? "";
    for (const required of [
      "s.revoked_at IS NULL",
      "s.expires_at::TIMESTAMPTZ",
      "s.absolute_expires_at::TIMESTAMPTZ",
      "s.auth_generation = p.auth_generation",
      "s.profile_lifecycle_version = p.lifecycle_version",
      "p.lifecycle_state = 'operational'",
      "p.deleted_at IS NULL",
      "p.auth_locked_at IS NULL",
      "p.transfer_in_progress = FALSE",
      "admin.role = 'app_admin'",
    ]) expect(sessionQuery).toContain(required);
  });

  it("uses only a usable password for the remaining-admin quorum", async () => {
    const passwordBackedBackup = new RecordingSql();
    await withPassedTransactionContext(passwordBackedBackup, async (tx) => {
      await expect(assertLastAdminQuorum(tx, { removingUserId: "usr_actor" })).resolves.toBe(2);
    });
    const countQuery = passwordBackedBackup.calls.find((call) => call.query.includes("COUNT(DISTINCT profile.id)"))?.query ?? "";
    expect(countQuery).toContain("partner_password_credentials");
    expect(countQuery).toContain("password.algorithm = 'scrypt-v1'");
    expect(countQuery).not.toContain("partner_pin_credentials");
    expect(countQuery).not.toContain("partner_webauthn_credentials");
    const targetQuery = passwordBackedBackup.calls.find((call) => call.query.includes("SELECT 1 AS present"))?.query ?? "";
    expect(targetQuery).toContain("partner_password_credentials");
    expect(targetQuery).not.toContain("partner_pin_credentials");
    expect(targetQuery).not.toContain("partner_webauthn_credentials");

    const pinOrPasskeyOnlyBackup = new RecordingSql();
    pinOrPasskeyOnlyBackup.quorumCount = 1;
    await expect(withPassedTransactionContext(pinOrPasskeyOnlyBackup, (tx) =>
      assertLastAdminQuorum(tx, { removingUserId: "usr_actor" }))).rejects.toMatchObject({
      code: "last_admin_protected",
      status: 409,
    });
  });

  it("counts a capable signed-out backup admin in the last-admin quorum", async () => {
    const db = new RecordingSql();
    const count = await withPassedTransactionContext(db, async (tx) =>
      assertLastAdminQuorum(tx, { removingUserId: "usr_target" }),
    );
    expect(count).toBe(2);
    expect(db.calls.some((call) => call.query.includes("partner_sessions"))).toBe(false);
    expect(db.calls.find((call) => call.query.includes("COUNT(DISTINCT profile.id)"))?.query)
      .toContain("partner_password_credentials");
  });

  it("revokes one session with a bounded reason through the passed client", async () => {
    const db = new RecordingSql();
    await withPassedTransactionContext(db, async (tx) => {
      await revokeSession(tx, {
        sessionId: "ses_actor",
        userId: "usr_actor",
        reasonCode: "account_suspended",
        at: "2099-01-01T00:00:00.000Z",
      });
    });
    const call = db.calls.find((entry) => entry.query.startsWith("UPDATE partner_sessions"));
    expect(call?.params).toEqual(["2099-01-01T00:00:00.000Z", "account_suspended", "ses_actor", "usr_actor"]);
  });

  it("fails stale expected authority state before a mutation can proceed", async () => {
    const db = new RecordingSql();
    await expect(withPassedTransactionContext(db, async (tx) =>
      revalidateCurrentSession(tx, {
        sessionId: "ses_actor",
        actorUserId: "usr_actor",
        expectedAuthGeneration: 3,
      }),
    )).rejects.toMatchObject({ code: "session_revalidation_failed", status: 409 });
  });

  it("locks and revalidates every enrollment purpose before its first mutation", async () => {
    const executions: Array<{
      purpose: EnrollmentPurpose;
      options?: EnrollmentRecordingOptions;
    }> = [
      { purpose: "invitation" },
      { purpose: "invitation", options: { partnerRole: "group_leader" } },
      { purpose: "invitation", options: { grantGroupLeader: true } },
      { purpose: "worship_invitation" },
      { purpose: "recovery" },
      { purpose: "email_recovery" },
      { purpose: "bootstrap" },
    ];
    for (const execution of executions) {
      const { purpose, options } = execution;
      const db = new EnrollmentRecordingSql(purpose, options);
      setPartnerDbForTests(db);
      const completed = await completeEnrollmentWithPassword(
        {
          username: "recording.user",
          password: "enrollment recording phrase",
          confirmPassword: "enrollment recording phrase",
        },
        db.token,
      );
      const recovering = purpose === "recovery" || purpose === "email_recovery";
      if (recovering) {
        expect(completed).toEqual({
          purpose,
          session: null,
          authenticated: false,
          signInRequired: true,
        });
      } else {
        expect(completed).toMatchObject({
          purpose,
          session: { token: expect.any(String), expiresAt: expect.any(String) },
          authenticated: true,
          signInRequired: false,
        });
      }
      expect(db.transactionCalls).toBe(1);
      expect(db.canonicalCompleteAt).toBeGreaterThan(-1);
      expect(db.firstRowLockAt).toBeGreaterThan(-1);
      expect(db.firstMutationAt).toBeGreaterThan(db.canonicalCompleteAt);
      const expectedAuthorityUsers = purpose === "invitation"
        ? ["usr_partner_inviter", "usr_target"]
        : purpose === "worship_invitation"
          ? ["usr_target", "usr_worship_inviter"].sort()
          : purpose === "recovery"
            ? ["usr_recovery_issuer", "usr_target"].sort()
            : ["usr_target"];
      const expectedScopeKeys = purpose === "invitation"
        ? leadershipScopeKeysFromInvitation({
          role: options?.partnerRole ?? "member",
          group_id: "grp_setup",
          unit_id: options?.partnerRole === "unit_leader" || options?.grantUnitLeader
            ? "unit_setup"
            : null,
          grant_group_leader: options?.grantGroupLeader ?? false,
          grant_unit_leader: options?.grantUnitLeader ?? false,
        })
        : [];
      const expectedDomainKeys = purpose === "invitation"
        ? [
          "partner-organization:age-group:age_setup",
          "partner-organization:group:grp_setup",
          ...(options?.partnerRole === "unit_leader" || options?.grantUnitLeader
            ? ["partner-organization:unit:unit_setup"]
            : []),
        ]
        : purpose === "worship_invitation"
          ? ["worship-department:wdep_setup"]
          : [];
      const advisoryCalls = db.calls.filter((call) =>
        call.method === "run" && call.query.includes("pg_advisory_xact_lock"),
      );
      expect(advisoryCalls.map((call) => call.params)).toEqual([
        [728014520191],
        ...expectedAuthorityUsers.map((userId) => [`partner-user-authority:${userId}`]),
        ...[...expectedDomainKeys, ...expectedScopeKeys].sort().map((key) => [key]),
        ...expectedAuthorityUsers.map((userId) => [`partner-lifecycle-event:${userId}`]),
      ]);
      const authorityLockCalls = db.calls.filter((call) =>
        call.method === "run"
        && call.query.includes("pg_advisory_xact_lock(hashtext(?))")
        && String(call.params[0]).startsWith("partner-user-authority:"),
      );
      expect(authorityLockCalls.map((call) => String(call.params[0]).split(":").at(-1)))
        .toEqual(expectedAuthorityUsers);
      expect(authorityLockCalls.every((call) => {
        const index = db.calls.indexOf(call);
        return index < db.firstRowLockAt && index < db.firstMutationAt;
      })).toBe(true);
      expect(advisoryCalls.every((call) => {
        const index = db.calls.indexOf(call);
        return index < db.firstRowLockAt && index < db.firstMutationAt;
      })).toBe(true);
      const revalidationIndex = db.calls.findIndex((call, index) =>
        index > db.canonicalCompleteAt
        && call.method === "get"
        && (
          call.query.includes("FROM partner_restricted_enrollment_sessions enrollment")
          || call.query.includes("FROM worship_enrollment_sessions enrollment")
        ));
      expect(revalidationIndex).toBeGreaterThan(db.canonicalCompleteAt);
      expect(revalidationIndex).toBeLessThan(db.firstMutationAt);
      const authorityUserId = purpose === "invitation"
        ? "usr_partner_inviter"
        : purpose === "worship_invitation"
          ? "usr_worship_inviter"
          : purpose === "recovery"
            ? "usr_recovery_issuer"
            : null;
      if (authorityUserId) {
        const authorityRevalidationIndex = db.calls.findIndex((call, index) =>
          index > db.canonicalCompleteAt
          && call.method === "get"
          && call.query.includes("FROM partner_profiles")
          && call.params.includes(authorityUserId),
        );
        expect(authorityRevalidationIndex).toBeGreaterThan(db.canonicalCompleteAt);
        expect(authorityRevalidationIndex).toBeLessThan(db.firstMutationAt);
      } else {
        expect(db.calls.some((call) =>
          call.method === "get" && call.query.includes("FROM partner_recovery_tokens"))).toBe(false);
      }
      expect(db.mutationQueries.some((query) => query.includes("INSERT INTO partner_password_credentials"))).toBe(true);
      expect(db.mutationQueries.some((query) => query.includes("INSERT INTO partner_sessions"))).toBe(!recovering);
      expect(db.mutationQueries.some((query) => query.includes("SET consumed_at"))).toBe(true);
      if (purpose === "invitation") {
        expect(db.mutationQueries.some((query) => query.includes("UPDATE partner_invitations SET accepted_at"))).toBe(true);
      }
      if (purpose === "worship_invitation") {
        expect(db.mutationQueries.some((query) => query.includes("INSERT INTO worship_department_memberships"))).toBe(true);
        expect(db.mutationQueries.some((query) => query.includes("UPDATE worship_invitations"))).toBe(true);
      }
      if (recovering) {
        expect(db.calls.some((call) => call.query.includes("partner_internal.advance_authority"))).toBe(true);
        expect(db.mutationQueries.some((query) => query.includes("UPDATE partner_sessions SET revoked_at"))).toBe(false);
      }
    }
  });

  it("discovers distinct replacement principals before row work and deduplicates repeated leaders", async () => {
    const db = new EnrollmentRecordingSql("invitation", {
      grantGroupLeader: true,
      grantUnitLeader: true,
      replacementGroupUserId: "usr_former_group",
      replacementUnitUserId: "usr_former_unit",
    });
    await withPassedTransactionContext(db, (tx) =>
      activateClaimedInvitation(tx, "usr_target", "inv_setup"),
    );
    const advisoryCalls = db.calls.filter((call) =>
      call.method === "run" && call.query.includes("pg_advisory_xact_lock"),
    );
    expect(advisoryCalls.map((call) => call.params)).toEqual([
      [728014520191],
      ["partner-user-authority:usr_former_group"],
      ["partner-user-authority:usr_former_unit"],
      ["partner-user-authority:usr_partner_inviter"],
      ["partner-user-authority:usr_target"],
      ["partner-leadership-scope:group_leader:grp_setup"],
      ["partner-leadership-scope:unit_leader:unit_setup"],
      ["partner-organization:age-group:age_setup"],
      ["partner-organization:group:grp_setup"],
      ["partner-organization:unit:unit_setup"],
      ["partner-lifecycle-event:usr_former_group"],
      ["partner-lifecycle-event:usr_former_unit"],
      ["partner-lifecycle-event:usr_partner_inviter"],
      ["partner-lifecycle-event:usr_target"],
    ]);
    expect(advisoryCalls.every((call) => {
      const index = db.calls.indexOf(call);
      return index < db.firstRowLockAt && index < db.firstMutationAt;
    })).toBe(true);
    expect(db.calls.some((call) =>
      call.method === "all"
      && call.query.includes("partner_leader_appointments")
      && call.query.includes("FOR UPDATE"),
    )).toBe(true);
    expect(db.calls.filter((call) => call.query.includes("partner_internal.transition_profile"))).toHaveLength(1);
    expect(db.mutationQueries.some((query) => query.includes("UPDATE partner_profiles"))).toBe(false);
  });

  it("advances one former leader once when group and unit replacements share a user", async () => {
    const db = new EnrollmentRecordingSql("invitation", {
      grantGroupLeader: true,
      grantUnitLeader: true,
      replacementGroupUserId: "usr_former_same",
      replacementUnitUserId: "usr_former_same",
    });
    await withPassedTransactionContext(db, (tx) =>
      activateClaimedInvitation(tx, "usr_target", "inv_setup"),
    );
    const advisoryCalls = db.calls.filter((call) =>
      call.method === "run" && call.query.includes("pg_advisory_xact_lock"),
    );
    expect(advisoryCalls.map((call) => call.params)).toEqual([
      [728014520191],
      ["partner-user-authority:usr_former_same"],
      ["partner-user-authority:usr_partner_inviter"],
      ["partner-user-authority:usr_target"],
      ["partner-leadership-scope:group_leader:grp_setup"],
      ["partner-leadership-scope:unit_leader:unit_setup"],
      ["partner-organization:age-group:age_setup"],
      ["partner-organization:group:grp_setup"],
      ["partner-organization:unit:unit_setup"],
      ["partner-lifecycle-event:usr_former_same"],
      ["partner-lifecycle-event:usr_partner_inviter"],
      ["partner-lifecycle-event:usr_target"],
    ]);
    expect(db.calls.filter((call) => call.query.includes("partner_internal.transition_profile"))).toHaveLength(1);
    expect(db.mutationQueries.some((query) => query.includes("UPDATE partner_profiles"))).toBe(false);
  });

  it("fails closed for stale replacement references, mappings, scopes, roles, and ended appointments", async () => {
    const cases: EnrollmentStaleField[] = [
      "invitation_replacement_appointment_id",
      "invitation_group_replacement_appointment_id",
      "invitation_unit_replacement_appointment_id",
      "replacement_user_id",
      "replacement_role",
      "replacement_scope",
      "replacement_ended",
    ];
    for (const staleField of cases) {
      const db = new EnrollmentRecordingSql("invitation", {
        grantGroupLeader: true,
        grantUnitLeader: true,
        replacementGroupUserId: "usr_former_group",
        replacementUnitUserId: "usr_former_unit",
        staleField,
      });
      await expect(withPassedTransactionContext(db, (tx) =>
        activateClaimedInvitation(tx, "usr_target", "inv_setup"),
      )).rejects.toMatchObject({ code: "enrollment_unavailable" });
      expect(db.mutationQueries).toHaveLength(0);
      expect(db.firstMutationAt).toBe(-1);
      const advisoryCalls = db.calls.filter((call) =>
        call.method === "run" && call.query.includes("pg_advisory_xact_lock"),
      );
      expect(advisoryCalls.map((call) => call.params)).toEqual([
        [728014520191],
        ["partner-user-authority:usr_former_group"],
        ["partner-user-authority:usr_former_unit"],
        ["partner-user-authority:usr_partner_inviter"],
        ["partner-user-authority:usr_target"],
        ["partner-leadership-scope:group_leader:grp_setup"],
        ["partner-leadership-scope:unit_leader:unit_setup"],
        ["partner-organization:age-group:age_setup"],
        ["partner-organization:group:grp_setup"],
        ["partner-organization:unit:unit_setup"],
        ["partner-lifecycle-event:usr_former_group"],
        ["partner-lifecycle-event:usr_former_unit"],
        ["partner-lifecycle-event:usr_partner_inviter"],
        ["partner-lifecycle-event:usr_target"],
      ]);
      expect(advisoryCalls.every((call) => db.calls.indexOf(call) < db.firstRowLockAt)).toBe(true);
    }
  });

  it("fails closed when an invitation or Worship reference changes after locking", async () => {
    const partnerCases: Array<{
      staleField: EnrollmentStaleField;
      options?: EnrollmentRecordingOptions;
    }> = [
      { staleField: "invitation_id" },
      { staleField: "invitation_issuer_user_id" },
      { staleField: "invitation_role" },
      { staleField: "invitation_age_group_id" },
      { staleField: "invitation_group_id" },
      { staleField: "invitation_unit_id", options: { partnerRole: "unit_leader" } },
      { staleField: "invitation_grant_app_admin" },
      {
        staleField: "invitation_grant_group_leader",
        options: { grantGroupLeader: true },
      },
      {
        staleField: "invitation_grant_unit_leader",
        options: { grantUnitLeader: true },
      },
    ];
    for (const testCase of partnerCases) {
      const db = new EnrollmentRecordingSql("invitation", {
        ...testCase.options,
        staleField: testCase.staleField,
      });
      setPartnerDbForTests(db);
      await expect(completeEnrollmentWithPassword(
        {
          username: "recording.user",
          password: "enrollment recording phrase",
          confirmPassword: "enrollment recording phrase",
        },
        db.token,
      )).rejects.toMatchObject({ code: "enrollment_unavailable" });
      expect(db.mutationQueries).toHaveLength(0);
      expect(db.firstMutationAt).toBe(-1);
      expect(db.calls.filter((call) => call.method === "run" && call.query.includes("pg_advisory_xact_lock"))
        .every((call) => db.calls.indexOf(call) < db.firstRowLockAt)).toBe(true);
    }

    for (const staleField of [
      "worship_invitation_id",
      "worship_inviter_user_id",
      "worship_department_id",
      "worship_membership_role",
    ] as const) {
      const db = new EnrollmentRecordingSql("worship_invitation", { staleField });
      setPartnerDbForTests(db);
      await expect(completeEnrollmentWithPassword(
        {
          username: "recording.user",
          password: "enrollment recording phrase",
          confirmPassword: "enrollment recording phrase",
        },
        db.token,
      )).rejects.toMatchObject({ code: "enrollment_unavailable" });
      expect(db.mutationQueries).toHaveLength(0);
      expect(db.firstMutationAt).toBe(-1);
      expect(db.calls.filter((call) => call.method === "run" && call.query.includes("pg_advisory_xact_lock"))
        .every((call) => db.calls.indexOf(call) < db.firstRowLockAt)).toBe(true);
    }
  });

  it("standalone leadership activation locks its exact scope before row work", async () => {
    const db = new EnrollmentRecordingSql("invitation", { partnerRole: "group_leader" });
    await withPassedTransactionContext(db, (tx) =>
      activateClaimedInvitation(tx, "usr_target", "inv_setup"),
    );
    const advisoryCalls = db.calls.filter((call) =>
      call.method === "run" && call.query.includes("pg_advisory_xact_lock"),
    );
    expect(advisoryCalls.map((call) => call.params)).toEqual([
      [728014520191],
      ["partner-user-authority:usr_partner_inviter"],
      ["partner-user-authority:usr_target"],
      ["partner-leadership-scope:group_leader:grp_setup"],
      ["partner-organization:age-group:age_setup"],
      ["partner-organization:group:grp_setup"],
      ["partner-lifecycle-event:usr_partner_inviter"],
      ["partner-lifecycle-event:usr_target"],
    ]);
    expect(advisoryCalls.every((call) => db.calls.indexOf(call) < db.firstRowLockAt)).toBe(true);
    expect(db.firstMutationAt).toBeGreaterThan(db.firstRowLockAt);
  });

  it("rejects stale standalone Partner invitation references before mutation", async () => {
    const cases: Array<{
      staleField: EnrollmentStaleField;
      options?: EnrollmentRecordingOptions;
    }> = [
      { staleField: "invitation_id" },
      { staleField: "invitation_issuer_user_id" },
      { staleField: "invitation_role" },
      { staleField: "invitation_age_group_id" },
      { staleField: "invitation_group_id", options: { partnerRole: "group_leader" } },
      { staleField: "invitation_unit_id", options: { partnerRole: "unit_leader" } },
      { staleField: "invitation_grant_group_leader", options: { grantGroupLeader: true } },
    ];
    for (const testCase of cases) {
      const db = new EnrollmentRecordingSql("invitation", {
        ...testCase.options,
        staleField: testCase.staleField,
      });
      await expect(withPassedTransactionContext(db, (tx) =>
        activateClaimedInvitation(tx, "usr_target", "inv_setup"),
      )).rejects.toMatchObject({ code: "enrollment_unavailable" });
      expect(db.mutationQueries).toHaveLength(0);
      expect(db.calls.filter((call) => call.method === "run" && call.query.includes("pg_advisory_xact_lock"))
        .every((call) => db.calls.indexOf(call) < db.firstRowLockAt)).toBe(true);
    }
  });

  it("rejects stale standalone Worship invitation references before mutation", async () => {
    for (const staleField of [
      "worship_invitation_id",
      "worship_inviter_user_id",
      "worship_department_id",
      "worship_membership_role",
    ] as const) {
      const db = new EnrollmentRecordingSql("worship_invitation", { staleField });
      await expect(withPassedTransactionContext(db, (tx) =>
        activateClaimedWorshipInvitation(tx, "usr_target", "win_setup"),
      )).rejects.toMatchObject({ code: "enrollment_unavailable" });
      expect(db.mutationQueries).toHaveLength(0);
      expect(db.calls.filter((call) => call.method === "run" && call.query.includes("pg_advisory_xact_lock"))
        .every((call) => db.calls.indexOf(call) < db.firstRowLockAt)).toBe(true);
    }
  });

  it("rejects an unbranded enrollment context before its token lookup", async () => {
    const db = new EnrollmentRecordingSql("bootstrap");
    await expect(prepareEnrollmentForPassword(db as never, db.token)).rejects.toThrow(/transaction callback client/);
    expect(db.calls).toHaveLength(0);
  });
});
