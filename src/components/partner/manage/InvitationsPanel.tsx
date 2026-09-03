"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  LoaderCircle,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { partnerFetch, PartnerHttpError } from "@/lib/partner/client-http";
import { validatedInvitationStatus } from "@/lib/partner/navigation";
import {
  buttonPrimary,
  buttonSecondary,
  EmptyState,
  Feedback,
  fieldClass,
  Modal,
  StatusBadge,
} from "./ui";
import type {
  AdminInvitationDeliveryState,
  AdminInvitationDirectoryResponse,
  AdminInvitationDto,
  AdminInvitationRole,
  AdminInvitationStatus,
  AgeGroupRecord,
  ManagementSnapshot,
  MemberTitle,
} from "./types";

export type InvitationRequest = <T>(
  path: string,
  init?: RequestInit,
  options?: { fallbackMessage?: string },
) => Promise<T>;

export const ROLE_LABELS: Record<AdminInvitationRole, string> = {
  member: "Member",
  unit_leader: "Unit leader",
  group_leader: "Group leader",
};

export const TITLE_LABELS: Record<MemberTitle, string> = {
  pastor: "P.",
  elder: "E.",
  missionary: "M.",
  deacon: "D.",
  brother: "B.",
  sister: "S.",
};

export const TITLE_OPTIONS: readonly { value: MemberTitle; label: string }[] = [
  { value: "pastor", label: "Pastor" },
  { value: "elder", label: "Elder" },
  { value: "missionary", label: "Missionary" },
  { value: "deacon", label: "Deacon" },
  { value: "brother", label: "Brother" },
  { value: "sister", label: "Sister" },
];

export const STATUS_OPTIONS: readonly { value: AdminInvitationStatus | "all"; label: string }[] = [
  { value: "all", label: "All invitation statuses" },
  { value: "pending", label: "Pending" },
  { value: "setting_up", label: "Setting up" },
  { value: "accepted", label: "Accepted" },
  { value: "expired", label: "Expired" },
  { value: "revoked", label: "Revoked" },
];

export const DELIVERY_LABELS: Record<AdminInvitationDeliveryState, string> = {
  not_requested: "Shareable link only",
  pending: "Delivery pending",
  sent: "Delivered",
  partially_sent: "Partially delivered",
  unavailable: "Delivery unavailable",
  failed: "Delivery failed",
  purged: "Contact purged",
};

export function isStaleInvitationResponse(responseRequestId: number, latestRequestId: number): boolean {
  return responseRequestId < latestRequestId;
}

export function adminInvitationsPath({
  status,
  cursor,
  limit = 25,
}: {
  status?: string | null;
  cursor?: string | null;
  limit?: number;
} = {}): string {
  const params = new URLSearchParams({ limit: String(limit) });
  const validStatus = validatedInvitationStatus(status ?? null);
  if (validStatus) params.set("status", validStatus);
  if (cursor) params.set("cursor", cursor);
  return `/api/partner/admin/invitations?${params.toString()}`;
}

export function adminInvitationDetailPath(invitationId: string): string {
  return `/api/partner/admin/invitations/${encodeURIComponent(invitationId)}`;
}

export function adminInvitationReplacePath(invitationId: string): string {
  return `/api/partner/admin/invitations/${encodeURIComponent(invitationId)}/replace`;
}

export function adminInvitationCancelPath(invitationId: string): string {
  return `/api/partner/admin/invitations/${encodeURIComponent(invitationId)}/cancel`;
}

export function invitationsTabHref(
  basePath: string,
  filters: { status?: string | null } = {},
): string {
  const params = new URLSearchParams({ tab: "invitations" });
  const validStatus = validatedInvitationStatus(filters.status ?? null);
  if (validStatus) {
    params.set("status", validStatus);
  }
  return `${basePath}?${params.toString()}`;
}

export function mergeAdminInvitationPages(
  ...pages: readonly AdminInvitationDirectoryResponse[]
): AdminInvitationDirectoryResponse {
  const invitations = new Map<string, AdminInvitationDto>();
  let latest: AdminInvitationDirectoryResponse = pages[0] ?? { invitations: [], nextCursor: null, limit: 25 };
  for (const page of pages) {
    latest = page;
    for (const item of page.invitations) invitations.set(item.id, item);
  }
  return { ...latest, invitations: Array.from(invitations.values()) };
}

export type AdminInvitationCreateInput = {
  role: AdminInvitationRole;
  ageGroupId: string;
  groupId: string;
  unitId?: string | null;
  recipientLabel?: string | null;
  recipientTitle?: string | null;
  grantAppAdmin?: boolean;
  grantGroupLeader?: boolean;
  grantUnitLeader?: boolean;
  email?: string | null;
  phone?: string | null;
  expiresInHours?: number;
  reason: string;
  replacementForAppointmentId?: string | null;
  groupReplacementForAppointmentId?: string | null;
  unitReplacementForAppointmentId?: string | null;
  targetAccountId?: string | null;
  expectedAccountRevision?: number;
};

export type InvitationPreset = Partial<{
  role: AdminInvitationRole;
  ageGroupId: string;
  groupId: string;
  unitId: string;
  replacementForAppointmentId?: string | null;
  currentLeaderName?: string;
}>;

export function invitationPresetToCreateInput(
  preset: InvitationPreset,
  reason: string,
  extra?: Partial<AdminInvitationCreateInput>,
): AdminInvitationCreateInput {
  return {
    role: preset.role ?? "member",
    ageGroupId: preset.ageGroupId ?? "",
    groupId: preset.groupId ?? "",
    unitId: preset.unitId || undefined,
    replacementForAppointmentId: preset.replacementForAppointmentId || undefined,
    grantGroupLeader: preset.role === "group_leader" ? true : undefined,
    grantUnitLeader: preset.role === "unit_leader" ? true : undefined,
    reason,
    ...extra,
  };
}

export function adminInvitationCreatePayload(input: AdminInvitationCreateInput): Record<string, unknown> {
  const reason = input.reason.trim();
  if (reason.length < 2 || reason.length > 500) {
    throw new Error("A reason between 2 and 500 characters is required.");
  }
  if (!input.ageGroupId || !input.groupId) {
    throw new Error("An age group and group are required.");
  }
  if (input.role === "unit_leader" && !input.unitId) {
    throw new Error("A unit leader invitation requires a unit.");
  }
  const payload: Record<string, unknown> = {
    role: input.role,
    ageGroupId: input.ageGroupId,
    groupId: input.groupId,
    reason,
  };
  if (input.unitId) payload.unitId = input.unitId;
  if (input.recipientLabel?.trim()) payload.recipientLabel = input.recipientLabel.trim();
  if (input.recipientTitle) payload.recipientTitle = input.recipientTitle;
  if (input.grantAppAdmin) payload.grantAppAdmin = true;
  if (input.grantGroupLeader) payload.grantGroupLeader = true;
  if (input.grantUnitLeader) payload.grantUnitLeader = true;
  if (input.email?.trim()) payload.email = input.email.trim();
  if (input.phone?.trim()) payload.phone = input.phone.trim();
  if (input.expiresInHours && input.expiresInHours >= 1 && input.expiresInHours <= 72) {
    payload.expiresInHours = input.expiresInHours;
  }
  if (input.replacementForAppointmentId) payload.replacementForAppointmentId = input.replacementForAppointmentId;
  if (input.groupReplacementForAppointmentId) payload.groupReplacementForAppointmentId = input.groupReplacementForAppointmentId;
  if (input.unitReplacementForAppointmentId) payload.unitReplacementForAppointmentId = input.unitReplacementForAppointmentId;
  if (input.targetAccountId) {
    payload.targetAccountId = input.targetAccountId;
    if (input.expectedAccountRevision !== undefined) {
      payload.expectedAccountRevision = input.expectedAccountRevision;
    }
  }
  return payload;
}

export function adminInvitationReplacePayload(
  expectedStatus: AdminInvitationStatus,
  reason: string,
  options: { recipientTitle?: string | null; email?: string | null; phone?: string | null } = {},
): Record<string, unknown> {
  const normalizedReason = reason.trim();
  if (normalizedReason.length < 2 || normalizedReason.length > 500) {
    throw new Error("A reason between 2 and 500 characters is required.");
  }
  const payload: Record<string, unknown> = {
    expectedStatus,
    reason: normalizedReason,
  };
  if (options.recipientTitle) payload.recipientTitle = options.recipientTitle;
  if (options.email?.trim()) payload.email = options.email.trim();
  if (options.phone?.trim()) payload.phone = options.phone.trim();
  return payload;
}

export function adminInvitationCancelPayload(
  expectedStatus: AdminInvitationStatus,
  reason: string,
): Record<string, unknown> {
  const normalizedReason = reason.trim();
  if (normalizedReason.length < 2 || normalizedReason.length > 500) {
    throw new Error("A reason between 2 and 500 characters is required.");
  }
  return {
    expectedStatus,
    reason: normalizedReason,
  };
}

export type AdminInvitationViewModel = {
  id: string;
  status: AdminInvitationStatus;
  statusLabel: string;
  role: AdminInvitationRole;
  roleLabel: string;
  displayRecipient: string;
  recipientLabel: string | null;
  recipientTitle: string | null;
  recipientVerificationRequired: boolean;
  grants: { appAdmin: boolean; groupLeader: boolean; unitLeader: boolean };
  grantedModules: string[];
  grantsSummary: string;
  maskedEmail: string | null;
  maskedPhone: string | null;
  placementLabel: string;
  ageGroupId: string;
  ageGroupName: string;
  groupId: string;
  groupName: string;
  unitId: string | null;
  unitName: string | null;
  deliveryStatus: AdminInvitationDeliveryState;
  deliveryStatusLabel: string;
  deliveryErrorCode: string | null;
  deliverySummary: string;
  createdAt: string;
  expiresAt: string;
  allowedActions: { replace: boolean; cancel: boolean };
  rawDto: AdminInvitationDto;
};

function formatIsoDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function mapAdminInvitationDto(dto: AdminInvitationDto): AdminInvitationViewModel {
  const titlePrefix = dto.recipientTitle && dto.recipientTitle in TITLE_LABELS
    ? `${TITLE_LABELS[dto.recipientTitle as MemberTitle]} `
    : "";
  const displayRecipient = dto.recipientLabel
    ? `${titlePrefix}${dto.recipientLabel}`
    : dto.maskedEmail ?? dto.maskedPhone ?? "Shareable invite link";

  const placementParts = [
    dto.placement.ageGroup.name ?? "Age group",
    dto.placement.group.name ?? "Group",
  ];
  if (dto.placement.unit?.name) {
    placementParts.push(dto.placement.unit.name);
  } else {
    placementParts.push("No unit");
  }

  const deliveryStatusLabel = DELIVERY_LABELS[dto.delivery.status] ?? dto.delivery.status;
  const deliverySummary = dto.delivery.errorCode
    ? `${deliveryStatusLabel} (${dto.delivery.errorCode})`
    : deliveryStatusLabel;

  const grantedModules: string[] = [];
  if (dto.grants?.appAdmin) grantedModules.push("App administrator");
  if (dto.grants?.groupLeader) grantedModules.push("Group leader");
  if (dto.grants?.unitLeader) grantedModules.push("Unit leader");
  const grantsSummary = grantedModules.length > 0 ? grantedModules.join(", ") : "No elevated grants";

  return {
    id: dto.id,
    status: dto.status,
    statusLabel: dto.status.replaceAll("_", " "),
    role: dto.role,
    roleLabel: ROLE_LABELS[dto.role] ?? dto.role,
    displayRecipient,
    recipientLabel: dto.recipientLabel,
    recipientTitle: dto.recipientTitle,
    recipientVerificationRequired: dto.recipientVerificationRequired,
    grants: dto.grants,
    grantedModules,
    grantsSummary,
    maskedEmail: dto.maskedEmail,
    maskedPhone: dto.maskedPhone,
    placementLabel: placementParts.join(" · "),
    ageGroupId: dto.placement.ageGroup.id,
    ageGroupName: dto.placement.ageGroup.name ?? "",
    groupId: dto.placement.group.id,
    groupName: dto.placement.group.name ?? "",
    unitId: dto.placement.unit?.id ?? null,
    unitName: dto.placement.unit?.name ?? null,
    deliveryStatus: dto.delivery.status,
    deliveryStatusLabel,
    deliveryErrorCode: dto.delivery.errorCode,
    deliverySummary,
    createdAt: formatIsoDate(dto.createdAt),
    expiresAt: formatIsoDate(dto.expiresAt),
    allowedActions: dto.allowedActions,
    rawDto: dto,
  };
}

export async function mutateAdminInvitationAndRefresh<T>({
  path,
  body,
  request,
  refresh,
  fallbackMessage,
}: {
  path: string;
  body: Record<string, unknown>;
  request: InvitationRequest;
  refresh: () => Promise<unknown>;
  fallbackMessage: string;
}): Promise<
  | { kind: "refreshed"; result: T; data: unknown }
  | { kind: "saved_refresh_failed"; result: T; message: string }
> {
  const result = await request<T>(
    path,
    { method: "POST", body: JSON.stringify(body) },
    { fallbackMessage },
  );
  try {
    const data = await refresh();
    return { kind: "refreshed", result, data };
  } catch (reasonValue) {
    return {
      kind: "saved_refresh_failed",
      result,
      message:
        reasonValue instanceof Error
          ? reasonValue.message
          : "The invitation was saved, but the updated list could not be refreshed.",
    };
  }
}

const PREVIEW_INVITATIONS: readonly AdminInvitationDto[] = [
  {
    id: "inv_11111111111111111111111111111111",
    status: "pending",
    role: "member",
    placement: {
      ageGroup: { id: "age_preview_1", name: "Young Adults" },
      group: { id: "group_preview_1", name: "North Circle" },
      unit: { id: "unit_preview_1", name: "Unit A" },
    },
    grants: { appAdmin: false, groupLeader: false, unitLeader: false },
    recipientLabel: "Casey Vale",
    recipientTitle: "sister",
    recipientVerificationRequired: true,
    maskedEmail: "c••••y@example.test",
    maskedPhone: null,
    delivery: {
      status: "sent",
      errorCode: null,
      attemptedAt: "2026-08-30T10:00:00.000Z",
      deliveredAt: "2026-08-30T10:01:00.000Z",
    },
    inviterAccountId: "usr_11111111111111111111111111111111",
    claimedByAccountId: null,
    createdAt: "2026-08-30T10:00:00.000Z",
    expiresAt: "2026-09-02T10:00:00.000Z",
    acceptedAt: null,
    revokedAt: null,
    allowedActions: { replace: true, cancel: true },
  },
  {
    id: "inv_22222222222222222222222222222222",
    status: "setting_up",
    role: "unit_leader",
    placement: {
      ageGroup: { id: "age_preview_1", name: "Young Adults" },
      group: { id: "group_preview_1", name: "North Circle" },
      unit: { id: "unit_preview_2", name: "Unit B" },
    },
    grants: { appAdmin: false, groupLeader: false, unitLeader: true },
    recipientLabel: "Morgan Reed",
    recipientTitle: "brother",
    recipientVerificationRequired: true,
    maskedEmail: "m••••n@example.test",
    maskedPhone: null,
    delivery: {
      status: "sent",
      errorCode: null,
      attemptedAt: "2026-08-29T08:00:00.000Z",
      deliveredAt: "2026-08-29T08:02:00.000Z",
    },
    inviterAccountId: "usr_11111111111111111111111111111111",
    claimedByAccountId: "usr_22222222222222222222222222222222",
    createdAt: "2026-08-29T08:00:00.000Z",
    expiresAt: "2026-09-01T08:00:00.000Z",
    acceptedAt: null,
    revokedAt: null,
    allowedActions: { replace: false, cancel: true },
  },
  {
    id: "inv_33333333333333333333333333333333",
    status: "expired",
    role: "member",
    placement: {
      ageGroup: { id: "age_preview_1", name: "Young Adults" },
      group: { id: "group_preview_2", name: "South Circle" },
      unit: null,
    },
    grants: { appAdmin: false, groupLeader: false, unitLeader: false },
    recipientLabel: "Taylor Park",
    recipientTitle: null,
    recipientVerificationRequired: false,
    maskedEmail: null,
    maskedPhone: null,
    delivery: {
      status: "not_requested",
      errorCode: null,
      attemptedAt: null,
      deliveredAt: null,
    },
    inviterAccountId: "usr_11111111111111111111111111111111",
    claimedByAccountId: null,
    createdAt: "2026-08-20T12:00:00.000Z",
    expiresAt: "2026-08-23T12:00:00.000Z",
    acceptedAt: null,
    revokedAt: null,
    allowedActions: { replace: true, cancel: false },
  },
];

const PREVIEW_DIRECTORY: AdminInvitationDirectoryResponse = {
  invitations: PREVIEW_INVITATIONS,
  nextCursor: null,
  limit: 25,
};

export function InvitationsPanel({
  basePath = "/manage",
  viewerRole = "app_admin",
  ageGroups = [],
  preview = false,
  initialPreset = null,
  onClearPreset,
}: {
  basePath?: string;
  viewerRole?: ManagementSnapshot["viewer"]["role"];
  ageGroups?: readonly AgeGroupRecord[];
  preview?: boolean;
  initialPreset?: InvitationPreset | null;
  onClearPreset?: () => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const statusParam = searchParams.get("status");
  const activeStatus = useMemo(() => validatedInvitationStatus(statusParam), [statusParam]);

  const [data, setData] = useState<AdminInvitationDirectoryResponse | null>(() => preview ? PREVIEW_DIRECTORY : null);
  const [loading, setLoading] = useState(!preview);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshFailure, setRefreshFailure] = useState<string | null>(null);

  // Dialog states
  const [createOpen, setCreateOpen] = useState(Boolean(initialPreset));
  const [replaceTarget, setReplaceTarget] = useState<AdminInvitationViewModel | null>(null);
  const [cancelTarget, setCancelTarget] = useState<AdminInvitationViewModel | null>(null);
  const [dialogReason, setDialogReason] = useState("");
  const [dialogBusy, setDialogBusy] = useState(false);

  const effectiveAgeGroups = useMemo(() => {
    if (ageGroups && ageGroups.length > 0) return ageGroups;
    return [
      {
        id: "age_1",
        name: "Young Adults",
        memberCount: 0,
        archived: false,
        groups: [
          {
            id: "group_1",
            name: "North Circle",
            memberCount: 0,
            archived: false,
            units: [{ id: "unit_1", name: "Unit A", memberCount: 0, archived: false }],
          },
        ],
      },
    ];
  }, [ageGroups]);

  // Create form state
  const [newTitle, setNewTitle] = useState<MemberTitle | "">(
    (initialPreset as { title?: MemberTitle })?.title ?? "",
  );
  const [newRecipient, setNewRecipient] = useState("");
  const defaultAgeGroup = effectiveAgeGroups.find((ag) => (initialPreset?.ageGroupId ? ag.id === initialPreset.ageGroupId : !ag.archived));
  const defaultGroup = defaultAgeGroup?.groups.find((g) => (initialPreset?.groupId ? g.id === initialPreset.groupId : !g.archived));
  const [newRole, setNewRole] = useState<AdminInvitationRole>(initialPreset?.role ?? "member");
  const [newAgeGroupId, setNewAgeGroupId] = useState(
    initialPreset?.ageGroupId ?? defaultAgeGroup?.id ?? "",
  );
  const [newGroupId, setNewGroupId] = useState(
    initialPreset?.groupId ?? defaultGroup?.id ?? "",
  );
  const [newUnitId, setNewUnitId] = useState(initialPreset?.unitId ?? "");
  const [newAppAdmin, setNewAppAdmin] = useState(false);
  const [newGroupLeader, setNewGroupLeader] = useState(false);
  const [newUnitLeader, setNewUnitLeader] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newExpiresHours, setNewExpiresHours] = useState(72);
  const [newReason, setNewReason] = useState("");
  const [newReplacementForAppointmentId, setNewReplacementForAppointmentId] = useState<string | null>(
    initialPreset?.replacementForAppointmentId ?? null,
  );
  const [newCurrentLeaderName, setNewCurrentLeaderName] = useState<string | null>(
    initialPreset?.currentLeaderName ?? null,
  );

  const availableGroups = useMemo(() => {
    const ageGroup = effectiveAgeGroups.find((ag) => ag.id === newAgeGroupId);
    return (ageGroup?.groups ?? []).filter((g) => !g.archived);
  }, [effectiveAgeGroups, newAgeGroupId]);

  const availableUnits = useMemo(() => {
    const group = availableGroups.find((g) => g.id === newGroupId);
    return (group?.units ?? []).filter((u) => !u.archived);
  }, [availableGroups, newGroupId]);

  const requestIdRef = useRef(0);

  const fetchDirectory = useCallback(
    async (status: string | null, cursor?: string | null): Promise<AdminInvitationDirectoryResponse> => {
      return partnerFetch<AdminInvitationDirectoryResponse>(
        adminInvitationsPath({ status, cursor, limit: 25 }),
        {},
        { fallbackMessage: "Invitations could not be loaded." },
      );
    },
    [],
  );

  const refreshDirectory = useCallback(
    async (cursor?: string | null) => {
      const requestId = ++requestIdRef.current;
      const next = await fetchDirectory(activeStatus, cursor);
      if (isStaleInvitationResponse(requestId, requestIdRef.current)) return next;
      setData((current) => (cursor && current ? mergeAdminInvitationPages(current, next) : next));
      return next;
    },
    [activeStatus, fetchDirectory],
  );

  const loadInitial = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError("");
    try {
      const next = await fetchDirectory(activeStatus);
      if (isStaleInvitationResponse(requestId, requestIdRef.current)) return;
      setData(next);
    } catch (reason) {
      if (isStaleInvitationResponse(requestId, requestIdRef.current)) return;
      setError(reason instanceof Error ? reason.message : "Invitations could not be loaded.");
    } finally {
      if (!isStaleInvitationResponse(requestId, requestIdRef.current)) {
        setLoading(false);
      }
    }
  }, [activeStatus, fetchDirectory]);

  useEffect(() => {
    if (preview) return;
    const timer = window.setTimeout(() => void loadInitial(), 0);
    return () => window.clearTimeout(timer);
  }, [loadInitial, preview]);

  const handleStatusFilterChange = (nextStatus: AdminInvitationStatus | "all") => {
    setError("");
    setNotice("");
    const param = nextStatus === "all" ? null : nextStatus;
    router.replace(invitationsTabHref(basePath, { status: param }));
  };

  const loadMore = async () => {
    if (!data?.nextCursor || busy || preview) return;
    setBusy(true);
    setError("");
    try {
      await refreshDirectory(data.nextCursor);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "More invitations could not be loaded.");
    } finally {
      setBusy(false);
    }
  };

  const retryRefresh = async () => {
    setError("");
    try {
      await refreshDirectory();
      setRefreshFailure(null);
      setNotice("Invitations refreshed from the server.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The saved invitation state could not be refreshed.");
    }
  };

  const viewModels = useMemo(
    () => (data?.invitations ?? []).map(mapAdminInvitationDto),
    [data?.invitations],
  );

  const filtered = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return viewModels;
    return viewModels.filter(
      (item) =>
        item.displayRecipient.toLowerCase().includes(trimmed) ||
        item.placementLabel.toLowerCase().includes(trimmed) ||
        item.roleLabel.toLowerCase().includes(trimmed) ||
        (item.maskedEmail && item.maskedEmail.toLowerCase().includes(trimmed)) ||
        (item.maskedPhone && item.maskedPhone.toLowerCase().includes(trimmed)),
    );
  }, [query, viewModels]);

  const openCreate = () => {
    const ag = effectiveAgeGroups.find((item) => !item.archived);
    const grp = ag?.groups.find((item) => !item.archived);
    setNewAgeGroupId(ag?.id ?? "");
    setNewGroupId(grp?.id ?? "");
    setNewUnitId("");
    setNewRecipient("");
    setNewEmail("");
    setNewPhone("");
    setNewReason("");
    setNewRole("member");
    setNewTitle("");
    setNewAppAdmin(false);
    setNewGroupLeader(false);
    setNewUnitLeader(false);
    setNewReplacementForAppointmentId(null);
    setNewCurrentLeaderName(null);
    setCreateOpen(true);
    setError("");
    setNotice("");
  };

  const closeCreate = () => {
    setCreateOpen(false);
    setNewReason("");
    setNewReplacementForAppointmentId(null);
    setNewCurrentLeaderName(null);
    if (onClearPreset) onClearPreset();
  };

  const saveCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (preview) {
      setNotice("Preview only: invitation creation completed.");
      closeCreate();
      return;
    }
    setDialogBusy(true);
    setError("");
    setNotice("");
    try {
      const payload = adminInvitationCreatePayload({
        role: newRole,
        ageGroupId: newAgeGroupId,
        groupId: newGroupId,
        unitId: newUnitId || undefined,
        recipientLabel: newRecipient || undefined,
        recipientTitle: newTitle || undefined,
        grantAppAdmin: newAppAdmin,
        grantGroupLeader: newGroupLeader || newRole === "group_leader",
        grantUnitLeader: newUnitLeader || newRole === "unit_leader",
        email: newEmail || undefined,
        phone: newPhone || undefined,
        expiresInHours: newExpiresHours,
        reason: newReason,
        replacementForAppointmentId: newReplacementForAppointmentId || undefined,
      });
      const outcome = await mutateAdminInvitationAndRefresh<AdminInvitationDto>({
        path: "/api/partner/admin/invitations",
        body: payload,
        request: partnerFetch,
        refresh: () => refreshDirectory(),
        fallbackMessage: "The invitation could not be created.",
      });
      if (outcome.kind === "refreshed") {
        setNotice(`Invitation created for ${newRecipient.trim() || "the recipient"}.`);
      } else {
        setRefreshFailure(outcome.message);
        setError("Saved, but refresh failed. Retry refresh to confirm the current invitations.");
      }
      closeCreate();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The invitation could not be created.");
    } finally {
      setDialogBusy(false);
    }
  };

  const saveReplace = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!replaceTarget) return;
    if (preview) {
      setNotice(`Preview only: replacement invitation issued for ${replaceTarget.displayRecipient}.`);
      setReplaceTarget(null);
      setDialogReason("");
      return;
    }
    setDialogBusy(true);
    setError("");
    setNotice("");
    const target = replaceTarget;
    try {
      const payload = adminInvitationReplacePayload(target.status, dialogReason);
      const outcome = await mutateAdminInvitationAndRefresh<{
        supersededInvitationId: string;
        invitation: AdminInvitationDto;
      }>({
        path: adminInvitationReplacePath(target.id),
        body: payload,
        request: partnerFetch,
        refresh: () => refreshDirectory(),
        fallbackMessage: "The invitation link could not be replaced.",
      });
      if (outcome.kind === "refreshed") {
        setNotice(`A replacement invitation link was created for ${target.displayRecipient}.`);
      } else {
        setRefreshFailure(outcome.message);
        setError("Saved, but refresh failed. Retry refresh to confirm the current invitations.");
      }
      setReplaceTarget(null);
      setDialogReason("");
    } catch (reason) {
      if (
        (reason instanceof PartnerHttpError && reason.status === 409) ||
        (reason instanceof Error && reason.message.includes("The invitation changed"))
      ) {
        setError("The invitation changed on the server. Refreshing to show the latest status.");
        void refreshDirectory();
      } else {
        setError(reason instanceof Error ? reason.message : "The invitation link could not be replaced.");
      }
      setReplaceTarget(null);
      setDialogReason("");
    } finally {
      setDialogBusy(false);
    }
  };

  const saveCancel = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cancelTarget) return;
    if (preview) {
      setNotice(`Preview only: invitation to ${cancelTarget.displayRecipient} was cancelled.`);
      setCancelTarget(null);
      setDialogReason("");
      return;
    }
    setDialogBusy(true);
    setError("");
    setNotice("");
    const target = cancelTarget;
    try {
      const payload = adminInvitationCancelPayload(target.status, dialogReason);
      const outcome = await mutateAdminInvitationAndRefresh<AdminInvitationDto>({
        path: adminInvitationCancelPath(target.id),
        body: payload,
        request: partnerFetch,
        refresh: () => refreshDirectory(),
        fallbackMessage: "The invitation could not be cancelled.",
      });
      if (outcome.kind === "refreshed") {
        setNotice(`Invitation to ${target.displayRecipient} was cancelled.`);
      } else {
        setRefreshFailure(outcome.message);
        setError("Saved, but refresh failed. Retry refresh to confirm the current invitations.");
      }
      setCancelTarget(null);
      setDialogReason("");
    } catch (reason) {
      if (
        (reason instanceof PartnerHttpError && reason.status === 409) ||
        (reason instanceof Error && reason.message.includes("The invitation changed"))
      ) {
        setError("The invitation changed on the server. Refreshing to show the latest status.");
        void refreshDirectory();
      } else {
        setError(reason instanceof Error ? reason.message : "The invitation could not be cancelled.");
      }
      setCancelTarget(null);
      setDialogReason("");
    } finally {
      setDialogBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="admin-hero">
        <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
          <div>
            <p className="admin-eyebrow">Administrator</p>
            <h2 className="mt-2 text-3xl font-bold tracking-[-0.04em] text-[#27343d]">Invitations</h2>
            <p className="mt-3 max-w-2xl text-base leading-7 text-[#606861]">
              Review active and past invitations, track delivery status, and issue or replace private invitation links.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] px-4 py-3 text-sm font-semibold text-[#27343d]">
              <ShieldCheck className="size-5" aria-hidden="true" />
              <span>Scope: {viewerRole === "app_admin" ? "all age groups" : "assigned area"}</span>
            </div>
            <button
              type="button"
              onClick={openCreate}
              className={buttonPrimary}
            >
              <Plus className="size-4" aria-hidden="true" />
              Create invitation
            </button>
          </div>
        </div>
      </section>

      {error && (
        <Feedback kind="error" onDismiss={() => setError("")}>
          {error}
          {!data && (
            <button
              type="button"
              onClick={() => void loadInitial()}
              className="ml-3 inline-flex min-h-9 items-center rounded-xl border border-current px-3 text-xs font-bold"
            >
              Retry
            </button>
          )}
          {refreshFailure && (
            <button
              type="button"
              onClick={() => void retryRefresh()}
              className="ml-3 inline-flex min-h-9 items-center rounded-xl border border-current px-3 text-xs font-bold"
            >
              Retry refresh
            </button>
          )}
        </Feedback>
      )}

      {notice && !error && (
        <Feedback kind="success" onDismiss={() => setNotice("")}>
          {notice}
        </Feedback>
      )}

      <section className="admin-card">
        <div className="grid gap-3 sm:grid-cols-[minmax(240px,1fr)_220px_auto]">
          <label className="relative">
            <span className="sr-only">Search invitations</span>
            <Search
              className="pointer-events-none absolute left-3.5 top-3.5 size-5 text-[#5e6872]"
              aria-hidden="true"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search recipient or placement"
              className={`${fieldClass} min-h-12 pl-11 text-base`}
            />
          </label>
          <label>
            <span className="sr-only">Filter invitations by status</span>
            <select
              value={activeStatus ?? "all"}
              onChange={(event) => handleStatusFilterChange(event.target.value as AdminInvitationStatus | "all")}
              className={`${fieldClass} min-h-12 text-base`}
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            {(query || activeStatus !== null) && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  handleStatusFilterChange("all");
                }}
                className={buttonSecondary}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#e6ebf0] pb-3">
          <p className="text-sm font-semibold text-[#536173]" aria-live="polite">
            {data ? `${filtered.length} ${filtered.length === 1 ? "invitation" : "invitations"} shown` : "Invitations"}
          </p>
          <p className="text-sm text-[#606861]">
            Private links reveal no roster details when expired, revoked, or claimed.
          </p>
        </div>

        {loading ? (
          <p role="status" className="flex items-center gap-2 p-5 text-sm font-semibold">
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            Loading invitations…
          </p>
        ) : filtered.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              title={viewModels.length === 0 ? "No invitations are available" : "No invitations match this status"}
              body={
                viewModels.length === 0
                  ? "The authorized invitation directory returned no records."
                  : "Try another status filter. No invitation state was changed."
              }
              action={
                viewModels.length === 0 ? (
                  <button
                    type="button"
                    onClick={openCreate}
                    className={buttonPrimary}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    Create first invitation
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="mt-2 divide-y divide-[#e9edf1]">
            {filtered.map((invitation) => (
              <article
                key={invitation.id}
                className="grid gap-4 py-5 lg:grid-cols-[minmax(220px,1.2fr)_minmax(220px,1.2fr)_140px_140px_auto] lg:items-center"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate text-base font-bold text-[#293240]">
                      {invitation.displayRecipient}
                    </h3>
                    {invitation.recipientVerificationRequired && (
                      <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-900">
                        Verification required
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-[#667486]">{invitation.roleLabel}</p>
                  <p className="mt-0.5 text-xs text-[#536173]">
                    <span className="font-semibold text-[#606861]">Grants:</span> {invitation.grantsSummary}
                  </p>
                  {invitation.maskedEmail && (
                    <p className="mt-0.5 text-xs text-[#606861]">{invitation.maskedEmail}</p>
                  )}
                </div>

                <div>
                  <p className="text-sm font-semibold text-[#27343d]">{invitation.placementLabel}</p>
                  <p className="mt-1 text-xs text-[#606861]">
                    Created {invitation.createdAt} · Expires {invitation.expiresAt}
                  </p>
                </div>

                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">Status</p>
                  <div className="mt-1">
                    <StatusBadge status={invitation.status} />
                  </div>
                </div>

                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.08em] text-[#606861]">Delivery</p>
                  <p className="mt-1 text-xs font-semibold text-[#536173]">
                    {invitation.deliverySummary}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 lg:justify-end">
                  {invitation.allowedActions.replace && (
                    <button
                      type="button"
                      onClick={() => {
                        setReplaceTarget(invitation);
                        setDialogReason("");
                        setError("");
                      }}
                      className={buttonSecondary}
                    >
                      <RefreshCw className="size-4" aria-hidden="true" />
                      Replace link
                    </button>
                  )}
                  {invitation.allowedActions.cancel && (
                    <button
                      type="button"
                      onClick={() => {
                        setCancelTarget(invitation);
                        setDialogReason("");
                        setError("");
                      }}
                      className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl border border-[#e2bcb0] bg-[#fff1ed] px-4 py-2.5 text-sm font-bold text-[#8f3526] transition hover:bg-[#ffe5de] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f3526] focus-visible:ring-offset-2"
                    >
                      <XCircle className="size-4" aria-hidden="true" />
                      Cancel
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}

        {data?.nextCursor && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              disabled={busy}
              onClick={() => void loadMore()}
              className={buttonSecondary}
            >
              {busy ? "Loading…" : "Load more invitations"}
            </button>
          </div>
        )}
      </section>

      <section className="flex items-start gap-3 rounded-[20px] border border-[#d7d0c5] bg-[#f4f1eb] p-4">
        <Lock className="mt-0.5 size-5 shrink-0 text-[#606861]" aria-hidden="true" />
        <div>
          <h3 className="text-sm font-bold text-[#27343d]">Private by placement</h3>
          <p className="mt-1 text-sm leading-6 text-[#606861]">
            Invitation links must reveal no roster information when expired, revoked, already used, or opened by the
            wrong recipient. Cancelling a pending invitation revokes it immediately and purges contact details.
          </p>
        </div>
      </section>

      {/* Create Invitation Modal */}
      <Modal
        open={createOpen}
        busy={dialogBusy}
        title="Create invitation"
        description="Each one-use invitation carries the recipient's role and exact placement."
        onClose={closeCreate}
      >
        <form className="space-y-4" onSubmit={saveCreate}>
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
            <p className="font-bold">Impact before issuing link</p>
            <p className="mt-1">
              Creates a private, one-use invitation link carrying this exact placement and authority. The invitation link
              expires in {newExpiresHours} hours.
            </p>
          </div>

          {newCurrentLeaderName && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-950">
              <p className="font-bold">Leader replacement</p>
              <p className="mt-1">
                {newCurrentLeaderName} stays active until the replacement is accepted.
              </p>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
            <label className="block text-sm font-bold" htmlFor="create-invite-title">
              Title (optional)
              <select
                id="create-invite-title"
                value={newTitle}
                onChange={(event) => setNewTitle(event.target.value as MemberTitle)}
                className={`${fieldClass} mt-2 font-normal`}
              >
                <option value="">No title</option>
                {TITLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-sm font-bold" htmlFor="create-invite-recipient">
              Recipient name (optional)
              <input
                id="create-invite-recipient"
                value={newRecipient}
                onChange={(event) => setNewRecipient(event.target.value)}
                placeholder="Example: Casey Vale"
                maxLength={80}
                className={`${fieldClass} mt-2 font-normal`}
              />
            </label>
          </div>

          <label className="block text-sm font-bold" htmlFor="create-invite-role">
            Role
            <select
              id="create-invite-role"
              value={newRole}
              onChange={(event) => {
                const next = event.target.value as AdminInvitationRole;
                setNewRole(next);
                if (next === "group_leader") setNewUnitId("");
              }}
              className={`${fieldClass} mt-2 font-normal`}
            >
              <option value="member">Member</option>
              <option value="unit_leader" disabled={viewerRole === "unit_leader"}>
                Unit leader
              </option>
              <option value="group_leader" disabled={viewerRole !== "app_admin"}>
                Group leader
              </option>
            </select>
          </label>

          {viewerRole === "app_admin" && (
            <fieldset className="space-y-2 rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] p-4">
              <legend className="px-1 text-sm font-bold">Additional authority</legend>
              <label className="flex min-h-11 items-center gap-3 text-sm font-bold">
                <input
                  type="checkbox"
                  checked={newAppAdmin}
                  onChange={(event) => setNewAppAdmin(event.target.checked)}
                  className="size-4 accent-[#7f3929]"
                />
                App administrator
              </label>
              <label className="flex min-h-11 items-center gap-3 text-sm font-bold">
                <input
                  type="checkbox"
                  checked={newGroupLeader || newRole === "group_leader"}
                  disabled={newRole === "group_leader"}
                  onChange={(event) => setNewGroupLeader(event.target.checked)}
                  className="size-4 accent-[#7f3929]"
                />
                Group leader
              </label>
              <label className="flex min-h-11 items-center gap-3 text-sm font-bold">
                <input
                  type="checkbox"
                  checked={newUnitLeader || newRole === "unit_leader"}
                  disabled={newRole === "unit_leader"}
                  onChange={(event) => setNewUnitLeader(event.target.checked)}
                  className="size-4 accent-[#7f3929]"
                />
                Unit leader
              </label>
            </fieldset>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold" htmlFor="create-invite-age-group">
              Age group
              <select
                id="create-invite-age-group"
                value={newAgeGroupId}
                onChange={(event) => {
                  const agId = event.target.value;
                  setNewAgeGroupId(agId);
                  const ag = effectiveAgeGroups.find((item) => item.id === agId);
                  const firstGroup = ag?.groups.find((item) => !item.archived);
                  setNewGroupId(firstGroup?.id ?? "");
                  setNewUnitId("");
                }}
                className={`${fieldClass} mt-2 font-normal`}
              >
                <option value="">Choose age group</option>
                {effectiveAgeGroups
                  .filter((item) => !item.archived)
                  .map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      {ag.name}
                    </option>
                  ))}
              </select>
            </label>

            <label className="block text-sm font-bold" htmlFor="create-invite-group">
              Group
              <select
                id="create-invite-group"
                value={newGroupId}
                onChange={(event) => {
                  setNewGroupId(event.target.value);
                  setNewUnitId("");
                }}
                className={`${fieldClass} mt-2 font-normal`}
              >
                <option value="">Choose group</option>
                {availableGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block text-sm font-bold" htmlFor="create-invite-unit">
            Unit {newRole === "unit_leader" || newUnitLeader ? "(required)" : "(optional)"}
            <select
              id="create-invite-unit"
              value={newUnitId}
              onChange={(event) => setNewUnitId(event.target.value)}
              disabled={newRole === "group_leader" && !newUnitLeader}
              className={`${fieldClass} mt-2 font-normal`}
            >
              <option value="">No unit</option>
              {availableUnits.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-bold" htmlFor="create-invite-email">
              Email (optional)
              <input
                id="create-invite-email"
                type="email"
                value={newEmail}
                onChange={(event) => setNewEmail(event.target.value)}
                placeholder="casey@example.test"
                className={`${fieldClass} mt-2 font-normal`}
              />
            </label>

            <label className="block text-sm font-bold" htmlFor="create-invite-phone">
              Phone (optional)
              <input
                id="create-invite-phone"
                type="tel"
                value={newPhone}
                onChange={(event) => setNewPhone(event.target.value)}
                placeholder="555-0100"
                className={`${fieldClass} mt-2 font-normal`}
              />
            </label>
          </div>

          <label className="block text-sm font-bold" htmlFor="create-invite-expiry">
            Expiry (hours)
            <select
              id="create-invite-expiry"
              value={newExpiresHours}
              onChange={(event) => setNewExpiresHours(Number(event.target.value))}
              className={`${fieldClass} mt-2 font-normal`}
            >
              <option value={24}>24 hours (1 day)</option>
              <option value={48}>48 hours (2 days)</option>
              <option value={72}>72 hours (3 days)</option>
            </select>
          </label>

          <label className="block text-sm font-bold" htmlFor="create-invite-reason">
            Reason
            <textarea
              id="create-invite-reason"
              required
              minLength={2}
              maxLength={500}
              value={newReason}
              onChange={(event) => setNewReason(event.target.value)}
              placeholder="Describe why this invitation is being created"
              className={`${fieldClass} mt-2 min-h-24 py-3`}
            />
          </label>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" disabled={dialogBusy} onClick={closeCreate} className={buttonSecondary}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                dialogBusy ||
                !newAgeGroupId ||
                !newGroupId ||
                (newRole === "unit_leader" && !newUnitId) ||
                newReason.trim().length < 2
              }
              className={buttonPrimary}
            >
              {dialogBusy ? "Creating…" : "Create invitation"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Replace Invitation Modal */}
      <Modal
        open={Boolean(replaceTarget)}
        busy={dialogBusy}
        title="Replace invitation link"
        description="The existing link will stop working immediately."
        onClose={() => {
          if (!dialogBusy) {
            setReplaceTarget(null);
            setDialogReason("");
          }
        }}
      >
        {replaceTarget && (
          <form className="space-y-4" onSubmit={saveReplace}>
            <div className="rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] p-4">
              <p className="text-base font-bold">{replaceTarget.displayRecipient}</p>
              <p className="mt-1 text-sm text-[#606861]">
                Role: {replaceTarget.roleLabel} · {replaceTarget.placementLabel}
              </p>
              <p className="mt-1 text-sm text-[#606861]">Current status: {replaceTarget.statusLabel}</p>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
              <p className="font-bold">Plain-language impact</p>
              <p className="mt-1">
                {replaceTarget.status === "setting_up"
                  ? "This recipient has started account setup. Replacing the link cancels that setup in progress, and they must begin again with the new link."
                  : "A replacement invitation link will be created with the same placement. The prior link will be revoked immediately."}
              </p>
            </div>

            <label className="block text-sm font-bold" htmlFor="replace-invite-reason">
              Reason
              <textarea
                id="replace-invite-reason"
                required
                minLength={2}
                maxLength={500}
                autoFocus
                value={dialogReason}
                onChange={(event) => setDialogReason(event.target.value)}
                placeholder="Describe why this link is being replaced"
                className={`${fieldClass} mt-2 min-h-24 py-3`}
              />
            </label>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={dialogBusy}
                onClick={() => {
                  setReplaceTarget(null);
                  setDialogReason("");
                }}
                className={buttonSecondary}
              >
                Keep existing link
              </button>
              <button
                type="submit"
                disabled={dialogBusy || dialogReason.trim().length < 2}
                className={buttonPrimary}
              >
                {dialogBusy ? "Replacing…" : "Replace invitation"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Cancel Invitation Modal */}
      <Modal
        open={Boolean(cancelTarget)}
        busy={dialogBusy}
        title="Cancel invitation"
        description="The existing invitation link will stop working immediately."
        onClose={() => {
          if (!dialogBusy) {
            setCancelTarget(null);
            setDialogReason("");
          }
        }}
      >
        {cancelTarget && (
          <form className="space-y-4" onSubmit={saveCancel}>
            <div className="rounded-2xl border border-[#d7d0c5] bg-[#f4f1eb] p-4">
              <p className="text-base font-bold">{cancelTarget.displayRecipient}</p>
              <p className="mt-1 text-sm text-[#606861]">
                Role: {cancelTarget.roleLabel} · {cancelTarget.placementLabel}
              </p>
              <p className="mt-1 text-sm text-[#606861]">Current status: {cancelTarget.statusLabel}</p>
            </div>

            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm leading-6 text-rose-950">
              <p className="font-bold">Plain-language impact</p>
              <p className="mt-1">
                The invitation will be revoked immediately and can no longer be accepted. Any contact details will be
                purged from the delivery ledger.
              </p>
            </div>

            <label className="block text-sm font-bold" htmlFor="cancel-invite-reason">
              Reason
              <textarea
                id="cancel-invite-reason"
                required
                minLength={2}
                maxLength={500}
                autoFocus
                value={dialogReason}
                onChange={(event) => setDialogReason(event.target.value)}
                placeholder="Describe why this invitation is being cancelled"
                className={`${fieldClass} mt-2 min-h-24 py-3`}
              />
            </label>

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={dialogBusy}
                onClick={() => {
                  setCancelTarget(null);
                  setDialogReason("");
                }}
                className={buttonSecondary}
              >
                Keep invitation
              </button>
              <button
                type="submit"
                disabled={dialogBusy || dialogReason.trim().length < 2}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-[#8f3526] px-4 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#722a1e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8f3526] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {dialogBusy ? "Cancelling…" : "Cancel invitation"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
