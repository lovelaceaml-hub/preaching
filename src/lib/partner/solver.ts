/**
 * Pure, deterministic preaching-partner suggestion engine.
 *
 * The solver intentionally knows nothing about the database or UI. It consumes
 * normalized 30-minute availability atoms and returns review-only suggestions.
 * Callers must still revalidate the snapshot before applying suggestions.
 */

export const PARTNER_SOLVER_VERSION = "1.0.0";

export type SolverAvailabilityStatus =
  | "available"
  | "unsure"
  | "unknown"
  | "unavailable";

/**
 * Scheduling treats every member in the selected group as one normal matching
 * pool. Units remain useful for roster organization, but never change a
 * suggestion's priority, cost, or explanation.
 */
export type RelationshipPriority = "own_group" | "cross_group";
export type SolverTeamKind = "pair" | "triple";

export interface SolverMember {
  id: string;
  displayName: string;
  ageGroupId: string;
  groupId: string;
  unitId: string;
  active?: boolean;
  preferredLocationIds?: string[];
  recentAssignmentCount?: number;
  daysSinceLastAssignment?: number | null;
  recentPartnerIds?: string[];
  recentBridgeDutyCount?: number;
}

export interface SolverAvailabilityAtom {
  memberId: string;
  date: string;
  startTime: string;
  status: SolverAvailabilityStatus;
  locationIds: string[];
}

export interface SolverLockedAssignment {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  locationId: string;
  memberIds: string[];
}

export interface PartnerSolverInput {
  members: SolverMember[];
  availability: SolverAvailabilityAtom[];
  lockedAssignments?: SolverLockedAssignment[];
  includeCrossGroup?: boolean;
  /** Disabled for the pilot: never hand one member between adjacent teams. */
  allowBridgeHandoffs?: boolean;
  /** Launch requires suggestions to span at least one continuous hour. */
  minimumContinuousMinutes?: 30 | 60;
  /** Exactly one selected scheduling boundary is required for every run. */
  allowedAgeGroupIds: [string];
  runId?: string;
  snapshotVersion?: string;
  maxSearchNodes?: number;
}

export interface SolverExplanation {
  summary: string;
  reasons: string[];
  warnings: string[];
}

export interface SolverAssignment {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  locationId: string;
  memberIds: string[];
  ageGroupId: string;
  relationship: RelationshipPriority;
  kind: SolverTeamKind;
  source: "suggested" | "locked";
  bridgeBundleId: string | null;
  explanation: SolverExplanation;
}

export interface SolverBridgeBundle {
  id: string;
  date: string;
  bridgeMemberId: string;
  firstAssignmentId: string;
  secondAssignmentId: string;
  explanation: string;
}

export interface SolverGap {
  date: string;
  startTime: string;
  endTime: string;
  memberId: string;
  ageGroupId: string;
  reason:
    | "no_partner"
    | "cross_group_disabled"
    | "location_mismatch"
    | "locked_occupancy"
    | "reserved_for_bridge"
    | "search_limit";
  explanation: string;
}

export interface SolverAlternative {
  date: string;
  startTime: string;
  endTime: string;
  locationId: string;
  memberIds: string[];
  relationship: RelationshipPriority;
  warning: "unsure_availability";
  explanation: string;
}

export interface SolverConflict {
  code:
    | "invalid_time"
    | "unknown_member"
    | "mixed_age_group"
    | "locked_overlap"
    | "invalid_locked_team"
    | "outside_authority";
  message: string;
  recordId?: string;
}

export interface SolverRunMetadata {
  algorithmVersion: string;
  runId: string;
  snapshotVersion: string | null;
  includeCrossGroup: boolean;
  allowedAgeGroupIds: string[];
  searchNodes: number;
  maxSearchNodes: number;
  optimal: boolean;
  generatedAt: null;
  objective: {
    scheduledMemberAtoms: number;
    ownGroupTeams: number;
    crossGroupTeams: number;
    tripleTeams: number;
    bridgeBundles: number;
    fairnessCost: number;
    recentPartnerCost: number;
  };
}

export interface PartnerSolverResult {
  assignments: SolverAssignment[];
  bridgeBundles: SolverBridgeBundle[];
  unsureAlternatives: SolverAlternative[];
  gaps: SolverGap[];
  conflicts: SolverConflict[];
  metadata: SolverRunMetadata;
}

interface AtomAvailability {
  status: SolverAvailabilityStatus;
  locations: Set<string>;
}

interface AtomKeyParts {
  date: string;
  minutes: number;
}

interface TeamCandidate {
  memberIds: string[];
  locationId: string;
  relationship: RelationshipPriority;
  kind: SolverTeamKind;
  fairnessCost: number;
  recentPartnerCost: number;
  bridgeHistoryCost: number;
  recencyBenefit: number;
  locationCost: number;
  continuityCost: number;
  key: string;
}

interface AtomTeam extends TeamCandidate {
  date: string;
  minutes: number;
  source: "suggested" | "locked";
  lockedId?: string;
  bridgeFromPreviousMemberId?: string;
}

interface SearchScore {
  covered: number;
  teamCount: number;
  fairnessCost: number;
  recentPartnerCost: number;
  bridgeHistoryCost: number;
  recencyBenefit: number;
  locationCost: number;
  continuityCost: number;
  signature: string;
}

interface SearchContext {
  nodes: number;
  maxNodes: number;
  truncated: boolean;
}

const ATOM_MINUTES = 30;
const PRIORITIES: RelationshipPriority[] = ["own_group", "cross_group"];

function parseTime(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59 || minutes % ATOM_MINUTES !== 0) return null;
  return hours * 60 + minutes;
}

function formatTime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function atomKey(date: string, minutes: number): string {
  return `${date}|${String(minutes).padStart(4, "0")}`;
}

function splitAtomKey(key: string): AtomKeyParts {
  const separator = key.lastIndexOf("|");
  return { date: key.slice(0, separator), minutes: Number(key.slice(separator + 1)) };
}

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b));
}

function relationshipFor(members: SolverMember[]): RelationshipPriority | null {
  const ageGroups = new Set(members.map((member) => member.ageGroupId));
  if (ageGroups.size !== 1) return null;
  if (new Set(members.map((member) => member.groupId)).size === 1) return "own_group";
  return "cross_group";
}

function teamCosts(members: SolverMember[], locationId: string) {
  return {
    fairnessCost: members.reduce((sum, member) => sum + (member.recentAssignmentCount ?? 0), 0),
    // Repeat partners are deliberately neutral for the Male Young Adults pilot.
    recentPartnerCost: 0,
    bridgeHistoryCost: members.reduce((sum, member) => sum + (member.recentBridgeDutyCount ?? 0), 0),
    recencyBenefit: members.reduce(
      (sum, member) => sum + Math.max(0, member.daysSinceLastAssignment ?? 0),
      0
    ),
    locationCost: members.reduce((sum, member) => {
      const preferences = member.preferredLocationIds ?? [];
      return sum + (preferences.length === 0 || preferences.includes(locationId) ? 0 : 1);
    }, 0),
    continuityCost: 0,
  };
}

function compareCandidate(left: TeamCandidate, right: TeamCandidate): number {
  const numeric =
    left.fairnessCost - right.fairnessCost ||
    left.recentPartnerCost - right.recentPartnerCost ||
    left.bridgeHistoryCost - right.bridgeHistoryCost ||
    right.recencyBenefit - left.recencyBenefit ||
    left.locationCost - right.locationCost ||
    left.continuityCost - right.continuityCost;
  return numeric || left.key.localeCompare(right.key);
}

function scoreSelection(teams: TeamCandidate[]): SearchScore {
  return {
    covered: teams.reduce((sum, team) => sum + team.memberIds.length, 0),
    teamCount: teams.length,
    fairnessCost: teams.reduce((sum, team) => sum + team.fairnessCost, 0),
    recentPartnerCost: teams.reduce((sum, team) => sum + team.recentPartnerCost, 0),
    bridgeHistoryCost: teams.reduce((sum, team) => sum + team.bridgeHistoryCost, 0),
    recencyBenefit: teams.reduce((sum, team) => sum + team.recencyBenefit, 0),
    locationCost: teams.reduce((sum, team) => sum + team.locationCost, 0),
    continuityCost: teams.reduce((sum, team) => sum + team.continuityCost, 0),
    signature: teams.map((team) => team.key).sort().join("~"),
  };
}

function isBetterScore(left: SearchScore, right: SearchScore | null): boolean {
  if (!right) return true;
  if (left.covered !== right.covered) return left.covered > right.covered;
  if (left.teamCount !== right.teamCount) return left.teamCount > right.teamCount;
  if (left.fairnessCost !== right.fairnessCost) return left.fairnessCost < right.fairnessCost;
  if (left.recentPartnerCost !== right.recentPartnerCost) {
    return left.recentPartnerCost < right.recentPartnerCost;
  }
  if (left.bridgeHistoryCost !== right.bridgeHistoryCost) {
    return left.bridgeHistoryCost < right.bridgeHistoryCost;
  }
  if (left.recencyBenefit !== right.recencyBenefit) return left.recencyBenefit > right.recencyBenefit;
  if (left.locationCost !== right.locationCost) return left.locationCost < right.locationCost;
  if (left.continuityCost !== right.continuityCost) {
    return left.continuityCost < right.continuityCost;
  }
  return left.signature < right.signature;
}

function selectDisjointTeams(candidates: TeamCandidate[], context: SearchContext): TeamCandidate[] {
  const ordered = [...candidates].sort(compareCandidate);
  let best: TeamCandidate[] = [];
  let bestScore: SearchScore = scoreSelection(best);

  function visit(index: number, used: Set<string>, selected: TeamCandidate[]) {
    context.nodes += 1;
    if (context.nodes > context.maxNodes) {
      context.truncated = true;
      return;
    }

    if (index >= ordered.length) {
      const score = scoreSelection(selected);
      if (isBetterScore(score, bestScore)) {
        best = [...selected];
        bestScore = score;
      }
      return;
    }

    const remainingMembers = new Set<string>();
    for (let candidateIndex = index; candidateIndex < ordered.length; candidateIndex += 1) {
      for (const memberId of ordered[candidateIndex].memberIds) {
        if (!used.has(memberId)) remainingMembers.add(memberId);
      }
    }
    if (selected.reduce((sum, team) => sum + team.memberIds.length, 0) + remainingMembers.size < bestScore.covered) {
      return;
    }

    const candidate = ordered[index];
    if (candidate.memberIds.every((memberId) => !used.has(memberId))) {
      const nextUsed = new Set(used);
      candidate.memberIds.forEach((memberId) => nextUsed.add(memberId));
      selected.push(candidate);
      visit(index + 1, nextUsed, selected);
      selected.pop();
    }
    visit(index + 1, used, selected);
  }

  visit(0, new Set(), []);
  return best.sort(compareCandidate);
}

function candidateKey(memberIds: string[], locationId: string, kind: SolverTeamKind): string {
  return `${kind}|${[...memberIds].sort().join("+")}|${locationId}`;
}

function commonLocations(entries: AtomAvailability[]): string[] {
  if (entries.length === 0) return [];
  const [first, ...rest] = entries;
  return [...first.locations]
    .filter((location) => rest.every((entry) => entry.locations.has(location)))
    .sort((a, b) => a.localeCompare(b));
}

function buildCandidate(
  members: SolverMember[],
  entries: AtomAvailability[],
  locationId: string,
  kind: SolverTeamKind
): TeamCandidate | null {
  if (!entries.every((entry) => entry.locations.has(locationId))) return null;
  const relationship = relationshipFor(members);
  if (!relationship) return null;
  const costs = teamCosts(members, locationId);
  const memberIds = members.map((member) => member.id).sort((a, b) => a.localeCompare(b));
  return {
    memberIds,
    locationId,
    relationship,
    kind,
    ...costs,
    key: candidateKey(memberIds, locationId, kind),
  };
}

function buildPairCandidates(
  memberIds: string[],
  availability: Map<string, AtomAvailability>,
  membersById: Map<string, SolverMember>,
  includeCrossGroup: boolean
): TeamCandidate[] {
  const candidates: TeamCandidate[] = [];
  for (let left = 0; left < memberIds.length; left += 1) {
    for (let right = left + 1; right < memberIds.length; right += 1) {
      const leftMember = membersById.get(memberIds[left]);
      const rightMember = membersById.get(memberIds[right]);
      const leftAvailability = availability.get(memberIds[left]);
      const rightAvailability = availability.get(memberIds[right]);
      if (!leftMember || !rightMember || !leftAvailability || !rightAvailability) continue;
      const members = [leftMember, rightMember];
      const relationship = relationshipFor(members);
      if (!relationship || (relationship === "cross_group" && !includeCrossGroup)) continue;
      for (const locationId of commonLocations([leftAvailability, rightAvailability])) {
        const candidate = buildCandidate(
          members,
          [leftAvailability, rightAvailability],
          locationId,
          "pair"
        );
        if (candidate) candidates.push(candidate);
      }
    }
  }
  return candidates;
}

function applyContinuityTieBreak(
  candidates: TeamCandidate[],
  previousTeams: AtomTeam[]
): TeamCandidate[] {
  const previousByMember = new Map<string, AtomTeam>();
  for (const team of previousTeams) {
    for (const memberId of team.memberIds) previousByMember.set(memberId, team);
  }

  return candidates.map((candidate) => {
    const exactContinuation = previousTeams.some(
      (previous) =>
        previous.kind === candidate.kind &&
        previous.locationId === candidate.locationId &&
        previous.memberIds.length === candidate.memberIds.length &&
        previous.memberIds.every((memberId) => candidate.memberIds.includes(memberId))
    );
    if (exactContinuation) return { ...candidate, continuityCost: 0 };

    return {
      ...candidate,
      continuityCost: candidate.memberIds.reduce(
        (cost, memberId) => cost + (previousByMember.has(memberId) ? 1 : 0),
        0
      ),
    };
  });
}

function preservesAtomicBridge(
  candidate: TeamCandidate,
  previousTeams: AtomTeam[]
): boolean {
  for (const previous of previousTeams.filter((team) => team.bridgeFromPreviousMemberId)) {
    const touchesPrevious = candidate.memberIds.some((memberId) =>
      previous.memberIds.includes(memberId)
    );
    if (!touchesPrevious) continue;
    const exactContinuation =
      candidate.kind === previous.kind &&
      candidate.locationId === previous.locationId &&
      candidate.memberIds.length === previous.memberIds.length &&
      candidate.memberIds.every((memberId) => previous.memberIds.includes(memberId));
    if (!exactContinuation) return false;
  }
  return true;
}

function selectByPriority(
  candidates: TeamCandidate[],
  initiallyUsed: Set<string>,
  includeCrossGroup: boolean,
  context: SearchContext
): TeamCandidate[] {
  const selected: TeamCandidate[] = [];
  const used = new Set(initiallyUsed);
  for (const priority of PRIORITIES) {
    if (priority === "cross_group" && !includeCrossGroup) continue;
    const tier = candidates.filter(
      (candidate) =>
        candidate.relationship === priority &&
        candidate.memberIds.every((memberId) => !used.has(memberId))
    );
    const tierSelection = selectDisjointTeams(tier, context);
    for (const team of tierSelection) {
      selected.push(team);
      team.memberIds.forEach((memberId) => used.add(memberId));
    }
  }
  return selected;
}

function upgradeTriples(
  selected: TeamCandidate[],
  eligibleMemberIds: string[],
  availability: Map<string, AtomAvailability>,
  membersById: Map<string, SolverMember>,
  includeCrossGroup: boolean,
  protectedBridgeMemberIds: Set<string> = new Set(),
  candidateAllowed: (candidate: TeamCandidate) => boolean = () => true,
): TeamCandidate[] {
  const upgraded = [...selected];
  const used = new Set(selected.flatMap((team) => team.memberIds));
  const unmatched = eligibleMemberIds.filter((memberId) => !used.has(memberId));

  for (const memberId of unmatched) {
    const member = membersById.get(memberId);
    const memberAvailability = availability.get(memberId);
    if (!member || !memberAvailability) continue;

    const options: { index: number; candidate: TeamCandidate }[] = [];
    for (let index = 0; index < upgraded.length; index += 1) {
      const pair = upgraded[index];
      if (
        pair.kind !== "pair" ||
        pair.memberIds.some((id) => protectedBridgeMemberIds.has(id)) ||
        !memberAvailability.locations.has(pair.locationId)
      ) {
        continue;
      }
      const pairMembers = pair.memberIds
        .map((id) => membersById.get(id))
        .filter((value): value is SolverMember => Boolean(value));
      const candidate = buildCandidate(
        [...pairMembers, member],
        [
          ...pair.memberIds.map((id) => availability.get(id)),
          memberAvailability,
        ].filter((value): value is AtomAvailability => Boolean(value)),
        pair.locationId,
        "triple"
      );
      if (
        !candidate ||
        !candidateAllowed(candidate) ||
        (candidate.relationship === "cross_group" && !includeCrossGroup)
      ) continue;
      const pairPriority = PRIORITIES.indexOf(pair.relationship);
      const triplePriority = PRIORITIES.indexOf(candidate.relationship);
      if (triplePriority > pairPriority) continue;
      options.push({ index, candidate });
    }

    options.sort((left, right) => {
      const priority =
        PRIORITIES.indexOf(left.candidate.relationship) -
        PRIORITIES.indexOf(right.candidate.relationship);
      return priority || compareCandidate(left.candidate, right.candidate);
    });
    const chosen = options[0];
    if (chosen) {
      upgraded[chosen.index] = chosen.candidate;
      used.add(memberId);
    }
  }

  return upgraded.sort(compareCandidate);
}

function explanationForTeam(
  team: AtomTeam,
  membersById: Map<string, SolverMember>
): SolverExplanation {
  const names = team.memberIds.map((id) => membersById.get(id)?.displayName ?? id);
  const scopeReason =
    team.relationship === "own_group"
      ? "Matched within the same group."
      : "Matched across groups in this age group after other groups were included.";
  const warnings: string[] = [];
  if (team.kind === "triple") warnings.push("Three-person team; leader review required.");
  if (team.bridgeFromPreviousMemberId) {
    warnings.push("Bridge duty; one member serves in consecutive teams.");
  }
  const members = team.memberIds
    .map((id) => membersById.get(id))
    .filter((member): member is SolverMember => Boolean(member));
  if (members.some((member) => (member.recentAssignmentCount ?? 0) >= 2)) {
    warnings.push("Workload check: one or more members already have multiple recent assignments.");
  }
  if (members.some(
    (member) =>
      (member.preferredLocationIds?.length ?? 0) > 0 &&
      !member.preferredLocationIds?.includes(team.locationId),
  )) {
    warnings.push("Travel check: this is outside one or more members’ saved favorite places.");
  }
  return {
    summary: `${names.join(", ")} at ${team.locationId}`,
    reasons: [
      "All members share this availability window.",
      scopeReason,
      "Repeat partnerships are allowed.",
    ],
    warnings,
  };
}

function validateAndExpandLocked(
  input: PartnerSolverInput,
  membersById: Map<string, SolverMember>,
  allowedAgeGroups: Set<string>,
  conflicts: SolverConflict[]
): Map<string, AtomTeam[]> {
  const result = new Map<string, AtomTeam[]>();
  const occupied = new Map<string, string>();

  for (const locked of [...(input.lockedAssignments ?? [])].sort((a, b) => a.id.localeCompare(b.id))) {
    const start = parseTime(locked.startTime);
    const end = parseTime(locked.endTime);
    if (start === null || end === null || end <= start || (end - start) % ATOM_MINUTES !== 0) {
      conflicts.push({ code: "invalid_time", message: `Locked assignment ${locked.id} has invalid times.`, recordId: locked.id });
      continue;
    }
    const memberIds = sortedUnique(locked.memberIds);
    if (memberIds.length < 2 || memberIds.length > 3) {
      conflicts.push({ code: "invalid_locked_team", message: `Locked assignment ${locked.id} must have two or three distinct members.`, recordId: locked.id });
      continue;
    }
    const members = memberIds.map((memberId) => membersById.get(memberId));
    if (members.some((member) => !member)) {
      conflicts.push({ code: "unknown_member", message: `Locked assignment ${locked.id} contains an unknown member.`, recordId: locked.id });
      continue;
    }
    const relationship = relationshipFor(members as SolverMember[]);
    if (!relationship) {
      conflicts.push({ code: "mixed_age_group", message: `Locked assignment ${locked.id} mixes age groups.`, recordId: locked.id });
      continue;
    }
    if ((members as SolverMember[]).some((member) => !allowedAgeGroups.has(member.ageGroupId))) {
      conflicts.push({ code: "outside_authority", message: `Locked assignment ${locked.id} is outside this run's authority.`, recordId: locked.id });
      continue;
    }

    let overlaps = false;
    for (let minutes = start; minutes < end; minutes += ATOM_MINUTES) {
      for (const memberId of memberIds) {
        const occupancyKey = `${atomKey(locked.date, minutes)}|${memberId}`;
        const existing = occupied.get(occupancyKey);
        if (existing) {
          conflicts.push({ code: "locked_overlap", message: `Locked assignments ${existing} and ${locked.id} overlap for member ${memberId}.`, recordId: locked.id });
          overlaps = true;
        }
      }
    }
    if (overlaps) continue;

    const costs = teamCosts(members as SolverMember[], locked.locationId);
    for (let minutes = start; minutes < end; minutes += ATOM_MINUTES) {
      const key = atomKey(locked.date, minutes);
      const atom: AtomTeam = {
        date: locked.date,
        minutes,
        memberIds,
        locationId: locked.locationId,
        relationship,
        kind: memberIds.length === 3 ? "triple" : "pair",
        source: "locked",
        lockedId: locked.id,
        ...costs,
        key: `locked|${locked.id}`,
      };
      const teams = result.get(key) ?? [];
      teams.push(atom);
      result.set(key, teams);
      memberIds.forEach((memberId) => occupied.set(`${key}|${memberId}`, locked.id));
    }
  }

  return result;
}

function mergeAtomTeams(atomTeams: AtomTeam[], membersById: Map<string, SolverMember>): SolverAssignment[] {
  const sorted = [...atomTeams].sort((left, right) =>
    left.date.localeCompare(right.date) ||
    left.minutes - right.minutes ||
    left.locationId.localeCompare(right.locationId) ||
    left.key.localeCompare(right.key)
  );
  const merged: SolverAssignment[] = [];
  const lastByIdentity = new Map<string, SolverAssignment>();

  for (const team of sorted) {
    const identity = `${team.source}|${team.lockedId ?? ""}|${team.kind}|${team.locationId}|${team.memberIds.join("+")}|${team.bridgeFromPreviousMemberId ?? ""}`;
    const previous = lastByIdentity.get(identity);
    if (
      previous &&
      previous.date === team.date &&
      parseTime(previous.endTime) === team.minutes
    ) {
      previous.endTime = formatTime(team.minutes + ATOM_MINUTES);
      continue;
    }

    const id =
      team.source === "locked"
        ? `locked-${team.lockedId}`
        : `suggested-${team.date}-${formatTime(team.minutes).replace(":", "")}-${team.key.replace(/[^a-zA-Z0-9]+/g, "-")}`;
    merged.push({
      id,
      date: team.date,
      startTime: formatTime(team.minutes),
      endTime: formatTime(team.minutes + ATOM_MINUTES),
      locationId: team.locationId,
      memberIds: [...team.memberIds],
      ageGroupId: membersById.get(team.memberIds[0])?.ageGroupId ?? "",
      relationship: team.relationship,
      kind: team.kind,
      source: team.source,
      bridgeBundleId: null,
      explanation: explanationForTeam(team, membersById),
    });
    lastByIdentity.set(identity, merged.at(-1)!);
  }

  return merged;
}

function buildBridgeBundles(
  assignments: SolverAssignment[],
  atomTeams: AtomTeam[]
): SolverBridgeBundle[] {
  const bundles: SolverBridgeBundle[] = [];
  const usedAssignmentIds = new Set<string>();
  const bridgeAtoms = atomTeams
    .filter(
      (team) =>
        team.source === "suggested" &&
        team.kind === "pair" &&
        Boolean(team.bridgeFromPreviousMemberId)
    )
    .sort(
      (left, right) =>
        left.date.localeCompare(right.date) ||
        left.minutes - right.minutes ||
        left.key.localeCompare(right.key)
    );

  for (const secondAtom of bridgeAtoms) {
    const bridgeMemberId = secondAtom.bridgeFromPreviousMemberId!;
    const firstAtom = atomTeams.find(
      (candidate) =>
        candidate.source === "suggested" &&
        candidate.kind === "pair" &&
        !candidate.bridgeFromPreviousMemberId &&
        candidate.date === secondAtom.date &&
        candidate.minutes + ATOM_MINUTES === secondAtom.minutes &&
        candidate.locationId === secondAtom.locationId &&
        candidate.memberIds.includes(bridgeMemberId) &&
        candidate.memberIds.some((memberId) => !secondAtom.memberIds.includes(memberId))
    );
    if (!firstAtom) continue;

    const first = assignments.find(
      (assignment) =>
        assignment.source === "suggested" &&
        assignment.kind === "pair" &&
        assignment.date === firstAtom.date &&
        assignment.endTime === formatTime(secondAtom.minutes) &&
        assignment.locationId === firstAtom.locationId &&
        assignment.memberIds.length === firstAtom.memberIds.length &&
        assignment.memberIds.every((memberId) => firstAtom.memberIds.includes(memberId))
    );
    const second = assignments.find(
      (assignment) =>
        assignment.source === "suggested" &&
        assignment.kind === "pair" &&
        assignment.date === secondAtom.date &&
        assignment.startTime === formatTime(secondAtom.minutes) &&
        assignment.locationId === secondAtom.locationId &&
        assignment.memberIds.length === secondAtom.memberIds.length &&
        assignment.memberIds.every((memberId) => secondAtom.memberIds.includes(memberId))
    );
    if (
      !first ||
      !second ||
      usedAssignmentIds.has(first.id) ||
      usedAssignmentIds.has(second.id)
    ) {
      continue;
    }

    const id = `bridge-${first.id}-${second.id}`;
    first.bridgeBundleId = id;
    second.bridgeBundleId = id;
    usedAssignmentIds.add(first.id);
    usedAssignmentIds.add(second.id);
    for (const assignment of [first, second]) {
      if (
        !assignment.explanation.warnings.includes(
          "Bridge duty; one member serves in consecutive teams."
        )
      ) {
        assignment.explanation.warnings.push(
          "Bridge duty; one member serves in consecutive teams."
        );
      }
    }
    bundles.push({
      id,
      date: first.date,
      bridgeMemberId,
      firstAssignmentId: first.id,
      secondAssignmentId: second.id,
      explanation:
        "Suggested only after ordinary pairs and triple upgrades left an adjacent gap.",
    });
  }

  return bundles;
}

function stableRunId(input: PartnerSolverInput): string {
  if (input.allowedAgeGroupIds?.length !== 1 || !input.allowedAgeGroupIds[0]) {
    throw new Error("Partner scheduling requires exactly one selected age group.");
  }
  const effectiveAgeGroups = [input.allowedAgeGroupIds[0]];
  const canonical = JSON.stringify({
    algorithmVersion: PARTNER_SOLVER_VERSION,
    runNamespace: input.runId ?? null,
    snapshotVersion: input.snapshotVersion ?? null,
    includeCrossGroup: input.includeCrossGroup === true,
    allowBridgeHandoffs: input.allowBridgeHandoffs === true,
    minimumContinuousMinutes: input.minimumContinuousMinutes ?? 30,
    allowedAgeGroupIds: effectiveAgeGroups,
    maxSearchNodes: Math.max(1, input.maxSearchNodes ?? 100_000),
    members: input.members
      .map((member) => ({
        id: member.id,
        displayName: member.displayName,
        ageGroupId: member.ageGroupId,
        groupId: member.groupId,
        unitId: member.unitId,
        active: member.active !== false,
        preferredLocationIds: sortedUnique(member.preferredLocationIds ?? []),
        recentAssignmentCount: member.recentAssignmentCount ?? 0,
        daysSinceLastAssignment: member.daysSinceLastAssignment ?? null,
        recentPartnerIds: sortedUnique(member.recentPartnerIds ?? []),
        recentBridgeDutyCount: member.recentBridgeDutyCount ?? 0,
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    availability: input.availability
      .map((atom) => ({
        memberId: atom.memberId,
        date: atom.date,
        startTime: atom.startTime,
        status: atom.status,
        locationIds: sortedUnique(atom.locationIds),
      }))
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
    lockedAssignments: (input.lockedAssignments ?? [])
      .map((locked) => ({
        id: locked.id,
        date: locked.date,
        startTime: locked.startTime,
        endTime: locked.endTime,
        locationId: locked.locationId,
        memberIds: sortedUnique(locked.memberIds),
      }))
      .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
  });

  let firstHash = 2_166_136_261;
  let secondHash = 2_166_136_261 ^ 0x9e37_79b9;
  for (const character of canonical) {
    const code = character.charCodeAt(0);
    firstHash = Math.imul(firstHash ^ code, 16_777_619);
    secondHash = Math.imul(secondHash ^ code, 2_246_822_519);
  }
  const first = (firstHash >>> 0).toString(16).padStart(8, "0");
  const second = (secondHash >>> 0).toString(16).padStart(8, "0");
  return `solver-${first}${second}`;
}

export function solvePartnerSchedule(input: PartnerSolverInput): PartnerSolverResult {
  if (input.allowedAgeGroupIds?.length !== 1 || !input.allowedAgeGroupIds[0]) {
    throw new Error("Partner scheduling requires exactly one selected age group.");
  }
  const conflicts: SolverConflict[] = [];
  const activeMembers = input.members.filter((member) => member.active !== false);
  const membersById = new Map(activeMembers.map((member) => [member.id, member]));
  const allowedAgeGroups = new Set(input.allowedAgeGroupIds);
  const includeCrossGroup = input.includeCrossGroup === true;
  const allowBridgeHandoffs = input.allowBridgeHandoffs === true;
  const minimumContinuousMinutes = input.minimumContinuousMinutes ?? 30;
  const context: SearchContext = {
    nodes: 0,
    maxNodes: Math.max(1, input.maxSearchNodes ?? 100_000),
    truncated: false,
  };

  const availabilityByAtom = new Map<string, Map<string, AtomAvailability>>();
  for (const atom of input.availability) {
    const member = membersById.get(atom.memberId);
    if (!member) {
      conflicts.push({ code: "unknown_member", message: `Availability references unknown member ${atom.memberId}.` });
      continue;
    }
    if (!allowedAgeGroups.has(member.ageGroupId)) continue;
    const minutes = parseTime(atom.startTime);
    if (minutes === null) {
      conflicts.push({ code: "invalid_time", message: `Availability for ${atom.memberId} has invalid time ${atom.startTime}.` });
      continue;
    }
    const key = atomKey(atom.date, minutes);
    const byMember = availabilityByAtom.get(key) ?? new Map<string, AtomAvailability>();
    const existing = byMember.get(atom.memberId);
    if (existing && existing.status !== atom.status) {
      conflicts.push({ code: "invalid_time", message: `Availability for ${atom.memberId} has conflicting statuses at ${atom.date} ${atom.startTime}.` });
      continue;
    }
    byMember.set(atom.memberId, {
      status: atom.status,
      locations: new Set([...(existing?.locations ?? []), ...atom.locationIds]),
    });
    availabilityByAtom.set(key, byMember);
  }

  const lockedByAtom = validateAndExpandLocked(input, membersById, allowedAgeGroups, conflicts);
  const allAtomKeys = sortedUnique([...availabilityByAtom.keys(), ...lockedByAtom.keys()]);
  const atomTeams: AtomTeam[] = [];
  const gaps: SolverGap[] = [];
  const unsureAlternatives: SolverAlternative[] = [];
  let previousSuggestedTeams: AtomTeam[] = [];

  const hasAdjacentSharedHalfHour = (
    candidate: TeamCandidate,
    date: string,
    minutes: number,
  ) => [minutes - ATOM_MINUTES, minutes + ATOM_MINUTES].some((adjacentMinutes) => {
    const adjacentKey = atomKey(date, adjacentMinutes);
    const adjacentAvailability = availabilityByAtom.get(adjacentKey);
    if (!adjacentAvailability) return false;
    const occupied = new Set(
      (lockedByAtom.get(adjacentKey) ?? []).flatMap((team) => team.memberIds),
    );
    return candidate.memberIds.every((memberId) => {
      const entry = adjacentAvailability.get(memberId);
      return (
        !occupied.has(memberId) &&
        entry?.status === "available" &&
        entry.locations.has(candidate.locationId)
      );
    });
  });

  for (const key of allAtomKeys) {
    const { date, minutes } = splitAtomKey(key);
    const byMember = availabilityByAtom.get(key) ?? new Map<string, AtomAvailability>();
    const locked = lockedByAtom.get(key) ?? [];
    atomTeams.push(...locked);
    const lockedMemberIds = new Set(locked.flatMap((team) => team.memberIds));

    const availableIds = [...byMember.entries()]
      .filter(
        ([memberId, entry]) =>
          entry.status === "available" &&
          entry.locations.size > 0 &&
          !lockedMemberIds.has(memberId)
      )
      .map(([memberId]) => memberId)
      .sort((a, b) => a.localeCompare(b));

    const adjacentPrevious = previousSuggestedTeams.filter(
      (team) => team.date === date && team.minutes + ATOM_MINUTES === minutes
    );
    const protectedBridgeMemberIds = new Set(
      adjacentPrevious
        .filter((team) => team.bridgeFromPreviousMemberId)
        .flatMap((team) => team.memberIds)
    );
    const reservedPreviousIds = new Set<string>();
    for (const previous of allowBridgeHandoffs ? adjacentPrevious : []) {
      // A team that already completed a bridge bundle cannot become either
      // half of another bundle. This prevents A-X, X-B, B-Y chains where the
      // middle assignment would belong to two atomic review decisions.
      if (previous.kind !== "pair" || previous.bridgeFromPreviousMemberId) continue;
      const [leftId, rightId] = previous.memberIds;
      for (const [memberId, partnerId] of [
        [leftId, rightId],
        [rightId, leftId],
      ] as const) {
        const memberEntry = byMember.get(memberId);
        const partnerEntry = byMember.get(partnerId);
        const memberCanServe =
          memberEntry?.status === "available" && !lockedMemberIds.has(memberId);
        const oldTeamCanContinue =
          partnerEntry?.status === "available" &&
          memberEntry?.locations.has(previous.locationId) === true &&
          partnerEntry.locations.has(previous.locationId) &&
          !lockedMemberIds.has(partnerId);
        if (memberCanServe && !oldTeamCanContinue) reservedPreviousIds.add(memberId);
      }
    }

    const ordinaryIds = availableIds.filter((memberId) => !reservedPreviousIds.has(memberId));
    const availableMap = new Map(
      [...byMember.entries()].filter(([, entry]) => entry.status === "available")
    );
    const ordinaryCandidates = applyContinuityTieBreak(
      buildPairCandidates(ordinaryIds, availableMap, membersById, includeCrossGroup).filter(
        (candidate) =>
          preservesAtomicBridge(candidate, adjacentPrevious) &&
          (
            minimumContinuousMinutes === 30 ||
            hasAdjacentSharedHalfHour(candidate, date, minutes)
          )
      ),
      adjacentPrevious
    );
    const continuing = (minimumContinuousMinutes === 60 ? adjacentPrevious : [])
      .map((previous) => ordinaryCandidates.find(
        (candidate) =>
          candidate.kind === previous.kind &&
          candidate.locationId === previous.locationId &&
          candidate.memberIds.length === previous.memberIds.length &&
          candidate.memberIds.every((memberId) => previous.memberIds.includes(memberId)),
      ))
      .filter((candidate): candidate is TeamCandidate => Boolean(candidate));
    const continuingMemberIds = new Set(continuing.flatMap((team) => team.memberIds));
    let selected = [...continuing, ...selectByPriority(
      ordinaryCandidates,
      new Set([...lockedMemberIds, ...continuingMemberIds]),
      includeCrossGroup,
      context
    )];
    selected = upgradeTriples(
      selected,
      ordinaryIds,
      availableMap,
      membersById,
      includeCrossGroup,
      new Set([...protectedBridgeMemberIds, ...continuingMemberIds]),
      (candidate) =>
        minimumContinuousMinutes === 30 ||
        hasAdjacentSharedHalfHour(candidate, date, minutes),
    );

    const selectedIds = new Set(selected.flatMap((team) => team.memberIds));
    const unmatchedBeforeBridge = availableIds.filter(
      (memberId) => !selectedIds.has(memberId) && !reservedPreviousIds.has(memberId)
    );
    const bridgeCandidates = allowBridgeHandoffs ? applyContinuityTieBreak(
      buildPairCandidates(
        [...unmatchedBeforeBridge, ...reservedPreviousIds].filter((memberId) =>
          availableIds.includes(memberId)
        ),
        availableMap,
        membersById,
        includeCrossGroup
      ).filter((candidate) => {
        const reservedCount = candidate.memberIds.filter((memberId) =>
          reservedPreviousIds.has(memberId)
        ).length;
        const unmatchedCount = candidate.memberIds.filter((memberId) =>
          unmatchedBeforeBridge.includes(memberId)
        ).length;
        return (
          reservedCount === 1 &&
          unmatchedCount === 1 &&
          preservesAtomicBridge(candidate, adjacentPrevious)
        );
      }),
      adjacentPrevious
    ) : [];
    const bridges = selectByPriority(
      bridgeCandidates,
      new Set([...lockedMemberIds, ...selectedIds]),
      includeCrossGroup,
      context
    ).map((candidate) => ({
      ...candidate,
      bridgeFromPreviousMemberId: candidate.memberIds.find((memberId) => reservedPreviousIds.has(memberId)),
    }));
    selected = [...selected, ...bridges];

    const currentSuggestedTeams: AtomTeam[] = [];
    for (const team of selected) {
      const atomTeam: AtomTeam = {
        ...team,
        date,
        minutes,
        source: "suggested",
      };
      atomTeams.push(atomTeam);
      currentSuggestedTeams.push(atomTeam);
    }
    previousSuggestedTeams = currentSuggestedTeams;

    const finallySelectedIds = new Set(selected.flatMap((team) => team.memberIds));
    for (const memberId of availableIds.filter((id) => !finallySelectedIds.has(id))) {
      const member = membersById.get(memberId);
      if (!member) continue;
      const entry = byMember.get(memberId);
      const otherAvailable = availableIds.filter((id) => id !== memberId);
      const hasLocationPeer = otherAvailable.some((otherId) => {
        const other = byMember.get(otherId);
        return entry && other && commonLocations([entry, other]).length > 0;
      });
      const hasCrossGroupPeer = otherAvailable.some((otherId) => {
        const other = membersById.get(otherId);
        return other?.ageGroupId === member.ageGroupId && other.groupId !== member.groupId;
      });
      const reason: SolverGap["reason"] = context.truncated
        ? "search_limit"
        : reservedPreviousIds.has(memberId)
          ? "reserved_for_bridge"
          : !hasLocationPeer
            ? "location_mismatch"
            : !includeCrossGroup && hasCrossGroupPeer
              ? "cross_group_disabled"
              : "no_partner";
      gaps.push({
        date,
        startTime: formatTime(minutes),
        endTime: formatTime(minutes + ATOM_MINUTES),
        memberId,
        ageGroupId: member.ageGroupId,
        reason,
        explanation:
          reason === "cross_group_disabled"
            ? "A same-age candidate exists in another group, but cross-group matching is off."
            : reason === "location_mismatch"
              ? "No available same-age candidate shares an approved location."
              : reason === "reserved_for_bridge"
                ? "The member just completed a different team; no eligible bridge match remained."
                : reason === "search_limit"
                  ? "The bounded search stopped before optimality was proven."
                  : "No eligible partner remained after higher-priority matches.",
      });
    }

    const unfilledIds = availableIds.filter((id) => !finallySelectedIds.has(id));
    const unsureIds = [...byMember.entries()]
      .filter(([, entry]) => entry.status === "unsure" && entry.locations.size > 0)
      .map(([memberId]) => memberId);
    const fallbackIds = sortedUnique([...unfilledIds, ...unsureIds]);
    const fallbackMap = new Map(
      [...byMember.entries()].filter(([, entry]) => entry.status === "available" || entry.status === "unsure")
    );
    const fallbackCandidates = buildPairCandidates(
      fallbackIds,
      fallbackMap,
      membersById,
      includeCrossGroup
    ).filter((candidate) => candidate.memberIds.some((id) => unsureIds.includes(id)));
    const fallbackSelected = selectByPriority(
      fallbackCandidates,
      new Set([...lockedMemberIds, ...finallySelectedIds]),
      includeCrossGroup,
      context
    );
    for (const alternative of fallbackSelected) {
      unsureAlternatives.push({
        date,
        startTime: formatTime(minutes),
        endTime: formatTime(minutes + ATOM_MINUTES),
        locationId: alternative.locationId,
        memberIds: alternative.memberIds,
        relationship: alternative.relationship,
        warning: "unsure_availability",
        explanation: "Fallback only: at least one member marked this block unsure. Confirm before applying.",
      });
    }
  }

  if (minimumContinuousMinutes === 60) {
    const initiallyMerged = mergeAtomTeams(atomTeams, membersById);
    const validSuggested = initiallyMerged.filter(
      (assignment) =>
        assignment.source === "suggested" &&
        (parseTime(assignment.endTime) ?? 0) - (parseTime(assignment.startTime) ?? 0) >= 60,
    );
    const retainedAtoms = atomTeams.filter((team) => {
      if (team.source === "locked") return true;
      return validSuggested.some((assignment) => {
        const start = parseTime(assignment.startTime);
        const end = parseTime(assignment.endTime);
        return (
          start !== null &&
          end !== null &&
          assignment.date === team.date &&
          assignment.locationId === team.locationId &&
          assignment.kind === team.kind &&
          assignment.memberIds.length === team.memberIds.length &&
          assignment.memberIds.every((memberId) => team.memberIds.includes(memberId)) &&
          team.minutes >= start &&
          team.minutes < end
        );
      });
    });
    atomTeams.splice(0, atomTeams.length, ...retainedAtoms);

    type ContinuousCandidate = {
      team: TeamCandidate;
      date: string;
      start: number;
      end: number;
    };
    const continuousCandidates: ContinuousCandidate[] = [];
    const dates = sortedUnique(
      [...availabilityByAtom.keys()].map((key) => splitAtomKey(key).date),
    );
    const memberIds = [...membersById.keys()].sort((left, right) => left.localeCompare(right));
    for (const date of dates) {
      for (let left = 0; left < memberIds.length; left += 1) {
        for (let right = left + 1; right < memberIds.length; right += 1) {
          const leftMember = membersById.get(memberIds[left]);
          const rightMember = membersById.get(memberIds[right]);
          if (!leftMember || !rightMember) continue;
          const relationship = relationshipFor([leftMember, rightMember]);
          if (!relationship || (relationship === "cross_group" && !includeCrossGroup)) continue;
          const locations = new Set<string>();
          for (const [key, byMember] of availabilityByAtom) {
            const parts = splitAtomKey(key);
            if (parts.date !== date) continue;
            const leftEntry = byMember.get(leftMember.id);
            const rightEntry = byMember.get(rightMember.id);
            if (leftEntry?.status !== "available" || rightEntry?.status !== "available") continue;
            for (const locationId of commonLocations([leftEntry, rightEntry])) {
              locations.add(locationId);
            }
          }
          for (const locationId of [...locations].sort((a, b) => a.localeCompare(b))) {
            const availableMinutes = [...availabilityByAtom.entries()]
              .map(([key, byMember]) => ({ ...splitAtomKey(key), byMember }))
              .filter(({ date: atomDate, minutes, byMember }) => {
                if (atomDate !== date) return false;
                const occupied = new Set(
                  (lockedByAtom.get(atomKey(date, minutes)) ?? []).flatMap((team) => team.memberIds),
                );
                const leftEntry = byMember.get(leftMember.id);
                const rightEntry = byMember.get(rightMember.id);
                return (
                  !occupied.has(leftMember.id) &&
                  !occupied.has(rightMember.id) &&
                  leftEntry?.status === "available" &&
                  rightEntry?.status === "available" &&
                  leftEntry.locations.has(locationId) &&
                  rightEntry.locations.has(locationId)
                );
              })
              .map(({ minutes }) => minutes)
              .sort((a, b) => a - b);
            let runStart: number | null = null;
            let previous: number | null = null;
            const finishRun = () => {
              if (
                runStart !== null &&
                previous !== null &&
                previous + ATOM_MINUTES - runStart >= 60
              ) {
                const team = buildCandidate(
                  [leftMember, rightMember],
                  [
                    { status: "available", locations: new Set([locationId]) },
                    { status: "available", locations: new Set([locationId]) },
                  ],
                  locationId,
                  "pair",
                );
                if (team) {
                  continuousCandidates.push({
                    team,
                    date,
                    start: runStart,
                    end: previous + ATOM_MINUTES,
                  });
                }
              }
            };
            for (const minutes of availableMinutes) {
              if (previous === null || minutes !== previous + ATOM_MINUTES) {
                finishRun();
                runStart = minutes;
              }
              previous = minutes;
            }
            finishRun();
          }
        }
      }
    }

    const occupiedRanges = new Map<string, Array<{ date: string; start: number; end: number }>>();
    for (const assignment of mergeAtomTeams(atomTeams, membersById)) {
      const start = parseTime(assignment.startTime);
      const end = parseTime(assignment.endTime);
      if (start === null || end === null) continue;
      for (const memberId of assignment.memberIds) {
        const ranges = occupiedRanges.get(memberId) ?? [];
        ranges.push({ date: assignment.date, start, end });
        occupiedRanges.set(memberId, ranges);
      }
    }
    continuousCandidates.sort((left, right) => {
      const priority =
        PRIORITIES.indexOf(left.team.relationship) -
        PRIORITIES.indexOf(right.team.relationship);
      const duration = (right.end - right.start) - (left.end - left.start);
      return (
        priority ||
        duration ||
        compareCandidate(left.team, right.team) ||
        left.date.localeCompare(right.date) ||
        left.start - right.start
      );
    });
    for (const candidate of continuousCandidates) {
      const overlaps = candidate.team.memberIds.some((memberId) =>
        (occupiedRanges.get(memberId) ?? []).some((range) =>
          range.date === candidate.date &&
          range.start < candidate.end &&
          range.end > candidate.start
        )
      );
      if (overlaps) continue;
      for (let minutes = candidate.start; minutes < candidate.end; minutes += ATOM_MINUTES) {
        atomTeams.push({
          ...candidate.team,
          date: candidate.date,
          minutes,
          source: "suggested",
        });
      }
      for (const memberId of candidate.team.memberIds) {
        const ranges = occupiedRanges.get(memberId) ?? [];
        ranges.push({ date: candidate.date, start: candidate.start, end: candidate.end });
        occupiedRanges.set(memberId, ranges);
      }
    }
  }

  const assignments = mergeAtomTeams(atomTeams, membersById);
  const bridgeBundles = buildBridgeBundles(assignments, atomTeams);
  const suggested = assignments.filter((assignment) => assignment.source === "suggested");
  const objective = {
    scheduledMemberAtoms: atomTeams
      .filter((team) => team.source === "suggested")
      .reduce((sum, team) => sum + team.memberIds.length, 0),
    ownGroupTeams: suggested.filter((team) => team.relationship === "own_group").length,
    crossGroupTeams: suggested.filter((team) => team.relationship === "cross_group").length,
    tripleTeams: suggested.filter((team) => team.kind === "triple").length,
    bridgeBundles: bridgeBundles.length,
    fairnessCost: atomTeams
      .filter((team) => team.source === "suggested")
      .reduce((sum, team) => sum + team.fairnessCost, 0),
    recentPartnerCost: atomTeams
      .filter((team) => team.source === "suggested")
      .reduce((sum, team) => sum + team.recentPartnerCost, 0),
  };

  const finalGaps = gaps.filter((gap) => !suggested.some((assignment) => {
    const start = parseTime(assignment.startTime);
    const end = parseTime(assignment.endTime);
    const gapStart = parseTime(gap.startTime);
    return (
      start !== null &&
      end !== null &&
      gapStart !== null &&
      assignment.date === gap.date &&
      assignment.memberIds.includes(gap.memberId) &&
      gapStart >= start &&
      gapStart < end
    );
  }));

  return {
    assignments,
    bridgeBundles,
    unsureAlternatives,
    gaps: finalGaps,
    conflicts,
    metadata: {
      algorithmVersion: PARTNER_SOLVER_VERSION,
      runId: stableRunId(input),
      snapshotVersion: input.snapshotVersion ?? null,
      includeCrossGroup,
      allowedAgeGroupIds: [...allowedAgeGroups].sort((a, b) => a.localeCompare(b)),
      searchNodes: Math.min(context.nodes, context.maxNodes),
      maxSearchNodes: context.maxNodes,
      optimal: !context.truncated && conflicts.length === 0,
      generatedAt: null,
      objective,
    },
  };
}
