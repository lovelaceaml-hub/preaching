import type { MemberTitle } from "./titles";

export const COMPACT_TITLE_LABELS: Record<MemberTitle, string> = {
  pastor: "P.",
  elder: "E.",
  missionary: "M.",
  deacon: "D.",
  brother: "B.",
  sister: "S.",
};

export interface CompactNameSource {
  id: string;
  displayName: string;
}

export function compactTitledName(
  title: MemberTitle | null | undefined,
  displayName: string,
): string {
  return title ? `${COMPACT_TITLE_LABELS[title]} ${displayName}` : displayName;
}

function nameParts(displayName: string): { first: string; last: string } {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  return {
    first: parts[0] ?? displayName.trim(),
    last: parts.length > 1 ? parts.at(-1) ?? "" : "",
  };
}

export function compactMemberNames(
  members: readonly CompactNameSource[],
): Map<string, string> {
  const parts = new Map(members.map((member) => [member.id, nameParts(member.displayName)]));
  const firstCounts = new Map<string, number>();
  const initialCounts = new Map<string, number>();

  for (const member of members) {
    const value = parts.get(member.id)!;
    const firstKey = value.first.toLocaleLowerCase();
    firstCounts.set(firstKey, (firstCounts.get(firstKey) ?? 0) + 1);
    const initialKey = `${firstKey}\u0000${value.last.slice(0, 1).toLocaleLowerCase()}`;
    initialCounts.set(initialKey, (initialCounts.get(initialKey) ?? 0) + 1);
  }

  return new Map(members.map((member) => {
    const value = parts.get(member.id)!;
    const firstKey = value.first.toLocaleLowerCase();
    if ((firstCounts.get(firstKey) ?? 0) === 1) return [member.id, value.first];
    const lastInitial = value.last.slice(0, 1).toLocaleUpperCase();
    const initialKey = `${firstKey}\u0000${lastInitial.toLocaleLowerCase()}`;
    if ((initialCounts.get(initialKey) ?? 0) === 1 && lastInitial) {
      return [member.id, `${value.first} ${lastInitial}.`];
    }
    return [member.id, value.last ? `${value.first} ${value.last}` : value.first];
  }));
}
