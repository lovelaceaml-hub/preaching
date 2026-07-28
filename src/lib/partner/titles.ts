import { PartnerError } from "./types";

export const MEMBER_TITLES = [
  "pastor",
  "elder",
  "missionary",
  "deacon",
  "brother",
  "sister",
] as const;

export type MemberTitle = (typeof MEMBER_TITLES)[number];

export const MEMBER_TITLE_LABELS: Record<MemberTitle, string> = {
  pastor: "Pastor",
  elder: "Elder",
  missionary: "Missionary",
  deacon: "Deacon",
  brother: "Brother",
  sister: "Sister",
};

const TITLE_ORDER: Record<MemberTitle, number> = {
  pastor: 0,
  elder: 1,
  missionary: 2,
  deacon: 3,
  brother: 4,
  sister: 4,
};

export function cleanMemberTitle(value: unknown, required = true): MemberTitle | null {
  if (value === null || value === undefined || value === "") {
    if (required) throw new PartnerError("title_required", "Choose a member title.");
    return null;
  }
  if (!MEMBER_TITLES.includes(value as MemberTitle)) {
    throw new PartnerError("invalid_title", "Choose a valid member title.");
  }
  return value as MemberTitle;
}

export function normalizeLoginName(value: unknown): string {
  const displayName = typeof value === "string"
    ? value.trim().replace(/\s+/g, " ")
    : "";
  return displayName.toLocaleLowerCase("en-US");
}

export function titledName(title: MemberTitle | null | undefined, displayName: string): string {
  return title ? `${MEMBER_TITLE_LABELS[title]} ${displayName}` : displayName;
}

export function compareMemberNames(
  first: { title?: MemberTitle | null; name: string },
  second: { title?: MemberTitle | null; name: string },
): number {
  const firstRank = first.title ? TITLE_ORDER[first.title] : 99;
  const secondRank = second.title ? TITLE_ORDER[second.title] : 99;
  return firstRank - secondRank || first.name.localeCompare(second.name);
}
