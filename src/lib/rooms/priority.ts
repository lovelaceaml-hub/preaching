import { publicPurpose, publicRoomName } from "./policy";
import {
  RoomsDataError,
  type RoomFeatureTag,
  type RoomPriorityLevel,
  type RoomPurpose,
} from "./types";

/**
 * The locked priority ladder. Contact leads, then New Member, then Meeting,
 * then everything else. `blocked` is deliberately absent: a maintenance or
 * safety hold is not a member reservation and never enters the ladder, so it
 * can neither displace nor be displaced.
 */
const PRIORITY_BY_PURPOSE: Record<RoomPurpose, RoomPriorityLevel | null> = {
  contact: 1,
  "new-member": 2,
  meeting: 3,
  group: 4,
  "study-member": 4,
  other: 4,
  blocked: null,
};

export function roomPriorityLevel(purpose: RoomPurpose): RoomPriorityLevel | null {
  return PRIORITY_BY_PURPOSE[purpose] ?? null;
}

/** Server-derived level for a purpose a member may actually request. */
export function requireRoomPriorityLevel(purpose: RoomPurpose): RoomPriorityLevel {
  const level = roomPriorityLevel(purpose);
  if (level === null) {
    throw new RoomsDataError(
      "priority_ineligible",
      "That purpose cannot be used for a priority override request.",
    );
  }
  return level;
}

/**
 * A reservation is displaceable only when it is a confirmed member booking.
 * Services, closures, maintenance holds, inactive units, and imported rows
 * without an owner all fail this test.
 */
export function roomReservationIsDisplaceable(input: {
  status: string;
  purpose: RoomPurpose;
  ownerUserId: string | null;
}): boolean {
  return (
    input.status === "confirmed" &&
    input.ownerUserId !== null &&
    roomPriorityLevel(input.purpose) !== null
  );
}

/** Lower number wins. Returns true when `left` outranks `right`. */
export function roomPriorityOutranks(
  left: RoomPriorityLevel,
  right: RoomPriorityLevel,
): boolean {
  return left < right;
}

/** The safe label a displaced member is allowed to see. */
export function roomPriorityCategory(purpose: RoomPurpose): string {
  return publicPurpose(purpose);
}

/** The abbreviated requester name a displaced member is allowed to see. */
export function roomRequesterPublicName(displayName: unknown): string {
  return publicRoomName(displayName);
}

function featureSignature(features: readonly RoomFeatureTag[]): string[] {
  return features.map((feature) => `${feature.key}=${feature.value}`).sort();
}

/**
 * True equivalence: the candidate carries every feature the contested unit
 * carries. A Large whiteboard with a matching podium is never satisfied by a
 * Vertical one, but a unit with extra traits still qualifies.
 */
export function roomUnitIsEquivalent(
  contested: readonly RoomFeatureTag[],
  candidate: readonly RoomFeatureTag[],
): boolean {
  const candidateSignature = new Set(featureSignature(candidate));
  return featureSignature(contested).every((entry) => candidateSignature.has(entry));
}

/**
 * Reasons a coordinator reads are operational, not pastoral. This rejects the
 * two things that are mechanically detectable and genuinely harmful in a shared
 * queue — a phone number and an email address — plus the honorific-name form
 * the congregation actually writes ("Brother Anthony", "Sister Kim"), which is
 * how a contact's name would otherwise arrive. It is deliberately a coarse net
 * rather than a guess at what counts as a study detail; the length ceiling and
 * coordinator review carry the rest.
 */
const HONORIFIC = /\b(?:brother|sister|elder|missionary|deacon|deaconess|pastor)\s+(\S+)/gi;
const EMAIL_ADDRESS = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/**
 * An honorific only counts as a name when a capitalised word follows it, so
 * "Sister Grace" is caught while "sister church" is left alone. Several of
 * these words are also ordinary church vocabulary — an "Elder Meeting" or a
 * "Missionary Study" names an event, not a person — so the exempt list applies
 * here too.
 */
function hasHonorificName(value: string): boolean {
  for (const match of value.matchAll(HONORIFIC)) {
    const next = match[1] ?? "";
    if (!/^[A-Z][a-z]/.test(next)) continue;
    if (isExemptTerm(next)) continue;
    return true;
  }
  return false;
}

/**
 * Words that legitimately appear capitalised in an operational reason. Without
 * this list, "Study Room 2" and "Saturday Evening" would read as names.
 */
const CAPITALISED_TERMS = new Set([
  // Resources and the feature labels migration 039 actually seeds.
  "study", "room", "rooms", "whiteboard", "whiteboards", "tv", "board",
  "large", "vertical", "matching", "podium", "monitor", "hall", "main",
  // Days and months.
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december",
  // Congregation vocabulary and the purpose labels the app itself prints.
  "bible", "passover", "sabbath", "zion", "new", "morning", "evening",
  "afternoon", "service", "worship", "meeting", "group", "member", "members",
  "contact", "fellowship", "baptism", "water", "preaching", "mission",
  "exhibition", "tour", "class", "team", "church", "work",
  "maintenance", "closure", "reserved", "other", "purpose",
  // Places and languages.
  "english", "spanish", "korean", "las", "vegas", "los", "angeles",
  "north", "south", "east", "west",
  "i", "we", "the", "a", "an",
]);

function isExemptTerm(word: string): boolean {
  return CAPITALISED_TERMS.has(word.replace(/[^A-Za-z'-]/g, "").toLowerCase());
}

/**
 * Two capitalised words in a row usually means somebody typed a full name.
 *
 * This is a coarse net on purpose. It ignores the first PAIR of each sentence,
 * because a sentence legitimately opens with a capital, and it ignores the
 * vocabulary above; it will never catch a lowercase-typed name or a first name
 * alone. Form guidance in the override UI and the coordinator's own review
 * remain the real controls — this only keeps the obvious cases out of a shared
 * queue, and it errs toward letting text through.
 */
function hasLikelyFullName(value: string): boolean {
  for (const sentence of value.split(/(?<=[.!?])\s+|\n+/)) {
    const words = sentence.trim().split(/\s+/).filter(Boolean);
    for (let index = 1; index < words.length - 1; index += 1) {
      const first = words[index].replace(/[^A-Za-z'-]/g, "");
      const second = words[index + 1].replace(/[^A-Za-z'-]/g, "");
      if (!/^[A-Z][a-z]+$/.test(first) || !/^[A-Z][a-z]+$/.test(second)) continue;
      if (isExemptTerm(first) || isExemptTerm(second)) continue;
      return true;
    }
  }
  return false;
}

// Dates are written with the same separators a phone number uses. Take them out
// of the running before the digits are squashed together, or "2026-08-15" reads
// as an eight-digit number.
const DATE_FORMS = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b|\b\d{1,2}-\d{1,2}-\d{2,4}\b/g;

export function roomsSensitiveContentCode(value: string): string | null {
  const compact = value.replace(DATE_FORMS, " ").replace(/[\s().+-]/g, "");
  if (/\d{7,}/.test(compact)) return "phone_number";
  if (EMAIL_ADDRESS.test(value)) return "email_address";
  if (hasHonorificName(value)) return "contact_name";
  if (hasLikelyFullName(value)) return "contact_name";
  return null;
}

export function assertSafeOverrideReason(value: string, label: string): string {
  const code = roomsSensitiveContentCode(value);
  if (code) {
    throw new RoomsDataError(
      "sensitive_content",
      `${label} cannot include a phone number, an email address, or a person’s name. Describe the need instead.`,
      400,
      { field: label, sensitive: code },
    );
  }
  return value;
}

/**
 * A decision made within two hours of the slot start is "last-minute": it gets
 * a strong warning in the console and both push and in-app alerts.
 */
export const ROOMS_LAST_MINUTE_WINDOW_MS = 2 * 60 * 60 * 1000;

export function roomsDecisionIsLastMinute(startsAt: Date, now: Date): boolean {
  return startsAt.getTime() - now.getTime() <= ROOMS_LAST_MINUTE_WINDOW_MS;
}

/** A restoration hold lasts 15 minutes, or until the slot starts. */
export const ROOMS_RESTORATION_WINDOW_MS = 15 * 60 * 1000;

export function roomsRestorationExpiry(startsAt: Date, now: Date): Date {
  const window = new Date(now.getTime() + ROOMS_RESTORATION_WINDOW_MS);
  return window.getTime() < startsAt.getTime() ? window : startsAt;
}
