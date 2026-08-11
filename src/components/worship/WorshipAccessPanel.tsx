"use client";

import {
  ArrowLeft,
  CheckCircle2,
  Clipboard,
  Link2,
  LoaderCircle,
  Send,
  UserRoundPlus,
  UsersRound,
  X,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import type { WorshipDepartmentWorkspace } from "@/components/worship/WorshipTimelineApp";
import { partnerFetch } from "@/lib/partner/client-http";
import { SupportPanel } from "@/components/partner/manage/SupportPanel";
import styles from "@/components/worship/design/worship-directions.module.css";

type Invitation = {
  id: string;
  departmentId: string;
  rosterEntryId: string | null;
  rosterDisplayName: string | null;
  role: "coordinator" | "member";
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

type AccessRequest = {
  id: string;
  name: string;
  note: string;
  emailMasked: string;
  departmentId: string | null;
  departmentName: string | null;
  emailConfirmed: boolean;
  createdAt: string;
};

type ChangeRequest = {
  id: string;
  assignmentId: string;
  replacementAssignmentId: string | null;
  state: string;
  reason: string;
  memberDisplayName: string;
  serviceId: string;
  serviceDate: string;
  localStartTime: string;
  dutyRoleId: string;
  roleName: string;
  position: number;
  requestedAt: string;
  reviewedAt: string | null;
  workflowState: string;
  claimedByUserId: string | null;
  claimedAt: string | null;
  claimExpiresAt: string | null;
  claimExpired: boolean;
  replacementPreparedAt: string | null;
  privateNoteAvailable: boolean;
};

function shortDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Los_Angeles",
  }).format(new Date(value));
}

export function WorshipAccessPanel({
  workspace,
  canManageOrganization,
  onClose,
  onWorkspaceChanged,
  initialRosterEntryId,
}: {
  workspace: WorshipDepartmentWorkspace;
  canManageOrganization: boolean;
  onClose: () => void;
  onWorkspaceChanged: () => Promise<void>;
  initialRosterEntryId?: string | null;
}) {
  const eligibleRoster = useMemo(
    () => workspace.roster.filter((entry) => entry.active && !entry.userId),
    [workspace.roster],
  );
  const [role, setRole] = useState<"coordinator" | "member">("member");
  const [rosterEntryId, setRosterEntryId] = useState(
    initialRosterEntryId && eligibleRoster.some((entry) => entry.id === initialRosterEntryId)
      ? initialRosterEntryId
      : eligibleRoster[0]?.id ?? "",
  );
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [requests, setRequests] = useState<ChangeRequest[]>([]);
  const [accessRequests, setAccessRequests] = useState<AccessRequest[]>([]);
  const [rosterByAccessRequest, setRosterByAccessRequest] = useState<
    Record<string, string>
  >({});
  const [replacementByRequest, setReplacementByRequest] = useState<
    Record<string, string>
  >({});
  const [declineNoteByRequest, setDeclineNoteByRequest] = useState<
    Record<string, string>
  >({});
  const [declineReasonByRequest, setDeclineReasonByRequest] = useState<Record<string, string>>({});
  const [privateNoteByRequest, setPrivateNoteByRequest] = useState<Record<string, string>>({});
  const [newInviteUrl, setNewInviteUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const departmentId = workspace.department.id;

  const fetchAll = useCallback(async () => {
    const [invitationResult, requestResult, accessResult] = await Promise.all([
      partnerFetch<{ invitations: Invitation[] }>(
        `/api/worship/invitations?departmentId=${encodeURIComponent(departmentId)}`,
      ),
      partnerFetch<ChangeRequest[]>(
        `/api/worship/departments/${encodeURIComponent(departmentId)}/change-requests`,
      ),
      // The front door's queue. Caught on its own so a deployment that has not
      // run migration 028 yet still shows invitations and duty changes rather
      // than an empty panel with one error across the top.
      partnerFetch<{ requests: AccessRequest[] }>(
        `/api/worship/access-requests?departmentId=${encodeURIComponent(departmentId)}`,
      ).catch(() => ({ requests: [] as AccessRequest[] })),
    ]);
    // A 200 with an unexpected body is treated the same as an empty list. The
    // render calls .length and .map straight away, so anything that is not an
    // array here would white-screen the whole panel.
    return {
      invitations: Array.isArray(invitationResult?.invitations)
        ? invitationResult.invitations
        : [],
      changeRequests: Array.isArray(requestResult) ? requestResult : [],
      accessRequests: Array.isArray(accessResult?.requests)
        ? accessResult.requests
        : [],
    };
  }, [departmentId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { invitations, changeRequests, accessRequests } = await fetchAll();
      setInvitations(invitations);
      setRequests(changeRequests);
      setAccessRequests(accessRequests);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Invitations and requests could not be loaded.",
      );
    } finally {
      setLoading(false);
    }
  }, [fetchAll]);

  useEffect(() => {
    let active = true;
    fetchAll()
      .then(({ invitations, changeRequests, accessRequests }) => {
        if (active) {
          setInvitations(invitations);
          setRequests(changeRequests);
          setAccessRequests(accessRequests);
        }
      })
      .catch((reason) => {
        if (active) {
          setError(
            reason instanceof Error
              ? reason.message
              : "Invitations and requests could not be loaded.",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAll]);

  /**
   * Approving mails the invitation straight to the address the person already
   * proved they can read, so nothing has to be copied, pasted, or handed over.
   */
  async function reviewAccessRequest(
    request: AccessRequest,
    decision: "approved" | "declined",
  ) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await partnerFetch(
        `/api/worship/access-requests/${encodeURIComponent(request.id)}/review`,
        {
          method: "POST",
          body: JSON.stringify(
            decision === "approved"
              ? {
                  decision,
                  departmentId,
                  role: "member",
                  rosterEntryId: rosterByAccessRequest[request.id] || null,
                }
              : { decision },
          ),
        },
      );
      await load();
      await onWorkspaceChanged();
      setMessage(
        decision === "approved"
          ? `Approved. ${request.name || "They"} will get a sign-in link by email.`
          : "Request declined. They were told to speak to their coordinator.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The request could not be reviewed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setError("");
    setNewInviteUrl("");
    try {
      const result = await partnerFetch<{
        invitation: {
          id: string;
          path: string;
          expiresAt: string;
          role: "coordinator" | "member";
        };
      }>("/api/worship/invitations", {
        method: "POST",
        body: JSON.stringify({
          departmentId: workspace.department.id,
          role,
          rosterEntryId: rosterEntryId || null,
        }),
      });
      const inviteUrl = `${window.location.origin}${result.invitation.path}`;
      setNewInviteUrl(inviteUrl);
      await load();
      setMessage(
        `${role === "coordinator" ? "Coordinator" : "Member"} invitation created. It expires in seven days.`,
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The invitation could not be created.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(newInviteUrl);
      setMessage("Invitation link copied.");
    } catch {
      setMessage("Select and copy the invitation link below.");
    }
  }

  async function revokeInvite(invitationId: string) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await partnerFetch(
        `/api/worship/invitations/${encodeURIComponent(invitationId)}/revoke`,
        { method: "POST" },
      );
      await load();
      setMessage("Invitation revoked.");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The invitation could not be revoked.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function decline(requestId: string) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await partnerFetch(
        `/api/worship/change-requests/${encodeURIComponent(requestId)}/decline`,
        {
          method: "POST",
          body: JSON.stringify({
            memberVisibleReason: declineReasonByRequest[requestId] ?? "request_not_approved",
            memberVisibleNote: declineNoteByRequest[requestId] || null,
          }),
        },
      );
      await load();
      await onWorkspaceChanged();
      setMessage("Change request declined. The original duty remains published.");
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The request could not be declined.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function claim(requestId: string) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await partnerFetch(`/api/worship/change-requests/${encodeURIComponent(requestId)}/claim`, {
        method: "POST",
      });
      await load();
      setMessage("Request claimed for 24 hours. Another coordinator can still take over.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The request could not be claimed.");
    } finally {
      setBusy(false);
    }
  }

  async function revealPrivateNote(requestId: string) {
    setBusy(true);
    setError("");
    try {
      const result = await partnerFetch<{ payload: { privateNote?: string } }>(
        `/api/worship/sensitive-details/change_request/${encodeURIComponent(requestId)}`,
        {
          method: "POST",
          body: JSON.stringify({ purpose: "Review a member change request" }),
        },
      );
      setPrivateNoteByRequest((current) => ({
        ...current,
        [requestId]: result.payload.privateNote ?? "No private note was saved.",
      }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The private note could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  async function replaceAndApprove(request: ChangeRequest) {
    const replacementRosterEntryId = replacementByRequest[request.id];
    if (!replacementRosterEntryId) return;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const draft = await partnerFetch<{ assignmentIds: string[] }>(
        "/api/worship/assignments/draft",
        {
          method: "POST",
          body: JSON.stringify({
            departmentId: workspace.department.id,
            mode: "manual",
            assignments: [
              {
                serviceId: request.serviceId,
                dutyRoleId: request.dutyRoleId,
                rosterEntryId: replacementRosterEntryId,
                position: request.position,
                replacesAssignmentId: request.assignmentId,
              },
            ],
          }),
        },
      );
      const replacementAssignmentId = draft.assignmentIds[0];
      if (!replacementAssignmentId) {
        throw new Error("The replacement assignment was not saved.");
      }
      await partnerFetch(
        `/api/worship/change-requests/${encodeURIComponent(request.id)}/approve`,
        {
          method: "POST",
          body: JSON.stringify({
            replacementAssignmentId,
            expectedRosterEntryId: replacementRosterEntryId,
          }),
        },
      );
      await load();
      await onWorkspaceChanged();
      setMessage(
        "Replacement saved and approved as a draft. Republish the department schedule to make it live.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "The replacement could not be approved.",
      );
    } finally {
      setBusy(false);
    }
  }

  const pendingRequests = requests.filter((request) =>
    !["resolved", "declined", "cancelled"].includes(request.workflowState),
  );

  return (
    <div className={styles.toolWorkspace}>
      <header className={styles.toolHeader}>
        <button type="button" onClick={onClose}>
          <ArrowLeft aria-hidden="true" />
          Services
        </button>
        <div>
          <p>{workspace.department.name} · access and responses</p>
          <h2>Invite the roster, then close every request.</h2>
          <span>
            Invitation links expire after seven days. A duty change is approved
            only after its replacement is saved and queued for republishing.
          </span>
        </div>
        <UsersRound aria-hidden="true" />
      </header>

      {error ? (
        <p role="alert" className={styles.toolError}>
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className={styles.toolSuccess}>
          <CheckCircle2 aria-hidden="true" />
          {message}
        </p>
      ) : null}

      <div className={styles.toolColumns}>
        <section className={styles.toolCard}>
          <p>New invitation</p>
          <h3>Connect one account to the department</h3>
          <form className={styles.toolForm} onSubmit={createInvite}>
            {canManageOrganization ? (
              <label>
                Account access
                <select
                  value={role}
                  onChange={(event) => {
                    const next = event.target.value as "coordinator" | "member";
                    setRole(next);
                    setRosterEntryId(
                      next === "member" ? eligibleRoster[0]?.id ?? "" : "",
                    );
                  }}
                >
                  <option value="member">Department member</option>
                  <option value="coordinator">Department coordinator</option>
                </select>
              </label>
            ) : null}
            <label>
              {role === "member" ? "Roster member" : "Roster member (optional)"}
              <select
                required={role === "member"}
                value={rosterEntryId}
                onChange={(event) => setRosterEntryId(event.target.value)}
              >
                <option value="">
                  {role === "member" ? "Select a roster member" : "No roster link"}
                </option>
                {eligibleRoster.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.displayName}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={busy || (role === "member" && !rosterEntryId)}
            >
              {busy ? (
                <LoaderCircle className={styles.spinner} aria-hidden="true" />
              ) : (
                <UserRoundPlus aria-hidden="true" />
              )}
              Create invitation
            </button>
            {newInviteUrl ? (
              <label>
                Private invitation link
                <input readOnly value={newInviteUrl} onFocus={(event) => event.currentTarget.select()} />
              </label>
            ) : null}
            {newInviteUrl ? (
              <button type="button" onClick={() => void copyInvite()}>
                <Clipboard aria-hidden="true" />
                Copy link
              </button>
            ) : null}
          </form>
        </section>

        <section className={styles.toolCard}>
          <p>Invitation status</p>
          <h3>{invitations.length ? `${invitations.length} recent links` : "No invitations yet"}</h3>
          {loading ? (
            <p className={styles.securityNote}>
              <LoaderCircle className={styles.spinner} aria-hidden="true" />
              Loading invitations
            </p>
          ) : (
            <div className={styles.rosterEditorList}>
              {invitations.map((invitation) => {
                const state = invitation.acceptedAt
                  ? "Accepted"
                  : invitation.revokedAt
                    ? "Revoked"
                    : new Date(invitation.expiresAt) <= new Date()
                      ? "Expired"
                      : "Ready";
                return (
                  <article key={invitation.id}>
                    <span>
                      <Link2 aria-hidden="true" />
                    </span>
                    <div>
                      <strong>
                        {invitation.rosterDisplayName ??
                          (invitation.role === "coordinator"
                            ? "Coordinator"
                            : "Department member")}
                      </strong>
                      <small>
                        {state} · expires {shortDate(invitation.expiresAt)}
                      </small>
                    </div>
                    {state === "Ready" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revokeInvite(invitation.id)}
                      >
                        <X aria-hidden="true" />
                        Revoke
                      </button>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Access requests</p>
          <h3>
            {accessRequests.length
              ? `${accessRequests.length} asking to join`
              : "Nobody waiting"}
          </h3>
          <span className={styles.securityNote}>
            These came in through the public request page. Link each person to
            their roster row so their own duties show up when they sign in. You
            never see the full address — approving emails them directly.
          </span>
          <div className={styles.rosterEditorList}>
            {accessRequests.map((request) => (
              <article key={request.id}>
                <span>
                  <UserRoundPlus aria-hidden="true" />
                </span>
                <div>
                  <strong>
                    {request.name || "Unnamed request"} · {request.emailMasked}
                  </strong>
                  <small>
                    {request.emailConfirmed
                      ? "Address confirmed"
                      : "Waiting for them to confirm their address"}
                    {" · asked "}
                    {shortDate(request.createdAt)}
                    {request.departmentName ? ` · said ${request.departmentName}` : ""}
                    {request.note ? ` · “${request.note}”` : ""}
                  </small>
                  <label>
                    Roster member
                    <select
                      value={rosterByAccessRequest[request.id] ?? ""}
                      onChange={(event) =>
                        setRosterByAccessRequest((current) => ({
                          ...current,
                          [request.id]: event.target.value,
                        }))
                      }
                    >
                      <option value="">Not on the roster yet</option>
                      {eligibleRoster.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  disabled={busy || !request.emailConfirmed}
                  title={
                    request.emailConfirmed
                      ? undefined
                      : "They have not opened the confirmation email yet."
                  }
                  onClick={() => void reviewAccessRequest(request, "approved")}
                >
                  Approve + email
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void reviewAccessRequest(request, "declined")}
                >
                  Decline
                </button>
              </article>
            ))}
          </div>
        </section>

        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <p>Pending duty changes</p>
          <h3>
            {pendingRequests.length
              ? `${pendingRequests.length} need a decision`
              : "No pending requests"}
          </h3>
          <div className={styles.rosterEditorList}>
            {pendingRequests.map((request) => (
              <article key={request.id}>
                <span>
                  <Send aria-hidden="true" />
                </span>
                <div>
                  <strong>
                    {request.memberDisplayName} · {request.roleName}
                  </strong>
                  <small>
                    {request.serviceDate} · {request.reason}
                  </small>
                  <small>
                    {request.workflowState === "claimed" && !request.claimExpired
                      ? `Claimed until ${shortDate(request.claimExpiresAt!)}`
                      : request.replacementPreparedAt
                        ? "Replacement prepared · republish to resolve"
                        : "Waiting for a coordinator"}
                  </small>
                  {request.privateNoteAvailable ? (
                    privateNoteByRequest[request.id] ? (
                      <p>{privateNoteByRequest[request.id]}</p>
                    ) : (
                      <button type="button" disabled={busy} onClick={() => void revealPrivateNote(request.id)}>
                        Reveal private note (audited)
                      </button>
                    )
                  ) : null}
                  {request.workflowState !== "replacement_prepared" ? (
                    <>
                      <label>
                        Replacement
                        <select
                          value={replacementByRequest[request.id] ?? ""}
                          onChange={(event) =>
                            setReplacementByRequest((current) => ({
                              ...current,
                              [request.id]: event.target.value,
                            }))
                          }
                        >
                          <option value="">Select a roster member</option>
                          {workspace.roster
                            .filter((entry) => entry.active)
                            .map((entry) => (
                              <option key={entry.id} value={entry.id}>
                                {entry.displayName}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Decline reason shown to member
                        <select
                          value={declineReasonByRequest[request.id] ?? "request_not_approved"}
                          onChange={(event) => setDeclineReasonByRequest((current) => ({
                            ...current,
                            [request.id]: event.target.value,
                          }))}
                        >
                          <option value="request_not_approved">Request not approved</option>
                          <option value="please_contact_coordinator">Please contact a coordinator</option>
                        </select>
                      </label>
                      <label>
                        Optional note shown to member
                        <input
                          value={declineNoteByRequest[request.id] ?? ""}
                          maxLength={500}
                          onChange={(event) =>
                            setDeclineNoteByRequest((current) => ({
                              ...current,
                              [request.id]: event.target.value,
                            }))
                          }
                        />
                      </label>
                    </>
                  ) : <p>The original assignment remains active until the replacement is verified and republished.</p>}
                </div>
                {request.workflowState !== "replacement_prepared" ? (
                  <>
                    <button type="button" disabled={busy} onClick={() => void claim(request.id)}>
                      {request.workflowState === "claimed" && !request.claimExpired ? "Take over claim" : "Claim 24h"}
                    </button>
                    <button
                      type="button"
                      disabled={busy || !replacementByRequest[request.id]}
                      onClick={() => void replaceAndApprove(request)}
                    >
                      Prepare replacement
                    </button>
                    <button type="button" disabled={busy} onClick={() => void decline(request.id)}>
                      Decline
                    </button>
                  </>
                ) : null}
              </article>
            ))}
          </div>
        </section>
        <section className={`${styles.toolCard} ${styles.fullWidthCard}`}>
          <SupportPanel administrator={canManageOrganization} />
        </section>
      </div>
    </div>
  );
}
