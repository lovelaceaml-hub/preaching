import { partnerFetch, PartnerHttpError } from "@/lib/partner/client-http";
import type { MemberActivityEntry, MemberActivityStatus } from "@/components/MemberActivityPanel";

export type SupportReasonCategory =
  | "account_access"
  | "module_access"
  | "member_journey"
  | "other";

export interface SupportSubjectSummary {
  readonly userId: string;
  readonly displayName: string;
  readonly memberTitle: string | null;
  readonly accountStatusLabel: string;
  readonly coordinatorCapabilityStripped?: boolean;
}

export interface SupportSessionDto {
  readonly id: string;
  readonly actorUserId: string;
  readonly subjectUserId: string;
  readonly reason: string;
  readonly reasonCategory: SupportReasonCategory;
  readonly scopeKey: string;
  readonly scope: readonly string[];
  readonly startedAt: string;
  readonly expiresAt: string;
  readonly lastUsedAt?: string | null;
  readonly terminatedAt?: string | null;
  readonly terminationReason?: string | null;
}

export interface SupportSessionContextDto {
  readonly session: SupportSessionDto;
  readonly subject: SupportSubjectSummary;
  readonly scope?: readonly string[];
  readonly allowlist?: readonly unknown[];
}

export interface SupportModuleAccessItem {
  readonly moduleKey: string;
  readonly displayName: string;
  readonly status: string;
  readonly available: boolean;
  readonly explanation: string;
}

export interface SupportMemberActivityItem {
  readonly id: string;
  readonly actorDisplayName: string;
  readonly reasonCategory: string;
  readonly reason: string;
  readonly startedAt: string;
  readonly expiresAt: string;
  readonly endedAt: string | null;
  readonly endedReason: string | null;
}

export function mapSupportSessionContextDto(dto: SupportSessionContextDto): SupportSessionContextDto {
  return {
    session: {
      ...dto.session,
      scope: Array.isArray(dto.session.scope) ? [...dto.session.scope] : [],
    },
    subject: {
      ...dto.subject,
    },
    ...(dto.scope ? { scope: [...dto.scope] } : {}),
    ...(dto.allowlist ? { allowlist: [...dto.allowlist] } : {}),
  };
}

export function calculateSupportTimeRemaining(
  expiresAtIso: string,
  nowMs: number = Date.now(),
): {
  secondsRemaining: number;
  minutesRemaining: number;
  isExpired: boolean;
  label: string;
} {
  const expiryMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(expiryMs)) {
    return { secondsRemaining: 0, minutesRemaining: 0, isExpired: true, label: "Session expired" };
  }
  const diffMs = expiryMs - nowMs;
  if (diffMs <= 0) {
    return { secondsRemaining: 0, minutesRemaining: 0, isExpired: true, label: "Session expired" };
  }
  const secondsRemaining = Math.floor(diffMs / 1000);
  const minutesRemaining = Math.ceil(secondsRemaining / 60);
  const label = minutesRemaining <= 1
    ? "Less than 1 minute remaining"
    : `${minutesRemaining} minutes remaining`;
  return { secondsRemaining, minutesRemaining, isExpired: false, label };
}

export function mapSupportMemberActivityItem(item: SupportMemberActivityItem): MemberActivityEntry {
  const isExpired = !item.endedAt && Boolean(item.expiresAt) && new Date(item.expiresAt).getTime() <= Date.now();
  const status: MemberActivityStatus = item.endedAt
    ? item.endedReason === "absolute_expiry"
      ? "expired"
      : item.endedReason?.includes("lost") || item.endedReason?.includes("revoked")
        ? "revoked"
        : "ended"
    : isExpired
      ? "expired"
      : "active";
  return {
    administratorDisplayName: item.actorDisplayName,
    reason: item.reason,
    startedAt: { iso: item.startedAt, timeZone: "America/Los_Angeles" },
    expiresAt: item.expiresAt ? { iso: item.expiresAt, timeZone: "America/Los_Angeles" } : null,
    endedAt: item.endedAt ? { iso: item.endedAt, timeZone: "America/Los_Angeles" } : null,
    status,
  };
}

export async function exitSupportModeSession(
  request: typeof partnerFetch = partnerFetch,
): Promise<void> {
  await request(
    "/api/partner/admin/support-sessions/exit",
    { method: "POST" },
    { fallbackMessage: "Support mode could not be closed." },
  );
}

export async function fetchSupportSessionContext(
  request: typeof partnerFetch = partnerFetch,
): Promise<SupportSessionContextDto | null> {
  try {
    const raw = await request<SupportSessionContextDto>(
      "/api/partner/admin/support-sessions/context",
      { method: "GET" },
      { fallbackMessage: "Support session could not be verified." },
    );
    if (!raw || !raw.session || !raw.subject) return null;
    return mapSupportSessionContextDto(raw);
  } catch (error) {
    if (error instanceof PartnerHttpError && (error.status === 401 || error.status === 403 || error.status === 404)) {
      return null;
    }
    return null;
  }
}

export async function fetchSupportMemberActivity(
  request: typeof partnerFetch = partnerFetch,
): Promise<readonly MemberActivityEntry[]> {
  const data = await request<{ activity: readonly SupportMemberActivityItem[] }>(
    "/api/partner/admin/support-sessions/activity",
    { method: "GET" },
    { fallbackMessage: "Support activity could not be loaded." },
  );
  return (data.activity ?? []).map(mapSupportMemberActivityItem);
}

export async function fetchSupportModuleAccess(
  request: typeof partnerFetch = partnerFetch,
): Promise<readonly SupportModuleAccessItem[]> {
  const data = await request<{ modules: readonly SupportModuleAccessItem[] }>(
    "/api/partner/admin/support-sessions/module-access",
    { method: "GET" },
    { fallbackMessage: "Module access explanation could not be loaded." },
  );
  return data.modules ?? [];
}
