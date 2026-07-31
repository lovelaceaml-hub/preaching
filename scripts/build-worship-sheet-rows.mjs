#!/usr/bin/env node
/**
 * Builds everything the Worship Sheet connection needs, from the live
 * "LV Zion Worship Duty Schedule" Sheet, so the laptop session is paste-only.
 *
 * Reads the two published tabs over the Sheet's existing "anyone with the link
 * can view" grant — no credentials, no writes. Emits, into data/sheet-connect/
 * (gitignored, so member names stay on this Mac):
 *
 *   schedule-rows.tsv        Row 1 headers + 134 service rows for columns A-H
 *   roster-<department>.csv  One display_name CSV per department
 *   REPORT.md                Counts, mappings, and anything that needs a human
 *
 * The A-H layout and every validation rule are enforced here against the same
 * constants the app uses, so a clean run means the import cannot fail its
 * first check. See docs/SHEET-CONNECT.md.
 *
 *   node scripts/build-worship-sheet-rows.mjs \
 *     --early-morning 05:00 --commemoration 20:00 --state published
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = join(ROOT, "data", "sheet-connect");

const SHEET_ID = "17YrNykmijnJ_LQPky512X47LZUDUot3KfiWJbeWnLuQ";
const YEAR = 2026;
const TIMEZONE = "America/Los_Angeles";

/** Matches WORSHIP_SHEET_SYSTEM_COLUMNS in src/lib/worship/sheet-contract.ts. */
const SYSTEM_HEADERS = [
  "Service ID",
  "Service Date",
  "Service Slot",
  "Service Name",
  "Local Start Time",
  "Timezone",
  "Service State",
  "Revision",
];

/** Matches ID_PATTERN in src/lib/worship/sheet-contract.ts. */
const ID_PATTERN = /^[a-z][a-z0-9_-]{1,127}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const SLOTS = new Set([
  "tuesday",
  "saturday_morning",
  "saturday_afternoon",
  "saturday_evening",
  "special",
]);
const STATES = new Set(["draft", "published", "changed", "cancelled"]);

/** Standard start times, read from the Sheet's own Raw Data tab. */
const STANDARD_TIMES = {
  Morning: "09:00",
  Afternoon: "15:00",
  Evening: "20:00",
};

/**
 * Department -> the Sheet duty columns that belong to it. Taken from the Raw
 * Data tab's Category/Duty pairs. Choir Song is deliberately absent: its cells
 * hold hymn titles, not people, and the app has its own song plans.
 */
const DEPARTMENTS = [
  { name: "Worship", slug: "worship", duties: ["Presider", "Sermon", "Prayer of Thanks", "Closing Prayer"] },
  { name: "Usher Sisters", slug: "usher-sisters", duties: ["Usher Door", "Usher Front", "Usher Back"] },
  { name: "Usher Brothers", slug: "usher-brothers", duties: ["Usher #1", "Usher #2", "Lobby Security"] },
  { name: "Lobby", slug: "lobby", duties: ["Lobby Desk #1", "Lobby Desk #2"] },
  { name: "Translation", slug: "translation", duties: ["Translation #1", "Translation #2"] },
  { name: "Media", slug: "media", duties: ["Media Booth #1", "Media Booth #2"] },
];

/**
 * Short forms the grid uses for people it also spells in full. Confirmed by
 * Anthony on July 31, 2026; nothing here is inferred.
 */
const NAME_MERGES = new Map([
  ["b. gio", "B. Giomar"],
  ["d. chris", "D. Chris Kane"],
]);

const MONTHS = {
  Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6,
  Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12,
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function options() {
  const args = process.argv.slice(2);
  const read = (flag, fallback) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : fallback;
  };
  return {
    earlyMorning: read("--early-morning", ""),
    commemoration: read("--commemoration", ""),
    state: read("--state", "draft"),
  };
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += character;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (character !== "\r") cell += character;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

async function fetchTab(title) {
  const url =
    `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq` +
    `?tqx=out:csv&sheet=${encodeURIComponent(title)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Reading "${title}" failed with ${response.status}.`);
  }
  return parseCsv(await response.text());
}

/**
 * The grid's row 1 is a merged category banner, so the published CSV folds the
 * banner and the real header into one line ("WORSHIP Presider "). Resolve each
 * duty column by the tail of that combined header instead of a fixed index.
 */
function columnIndex(header, label) {
  const wanted = label.toLowerCase();
  const cells = header.map((value) => String(value).trim().toLowerCase());
  // Most duty columns end with their own label. The Date column does not: its
  // banner cell also carries the month list, so fall back to a substring match.
  for (const test of [
    (cell) => cell === wanted,
    (cell) => cell.endsWith(wanted),
    (cell) => cell.includes(wanted),
  ]) {
    const found = cells.reduce(
      (all, cell, index) => (test(cell) ? [...all, index] : all),
      [],
    );
    if (found.length === 1) return found[0];
    if (found.length > 1) {
      throw new Error(`"${label}" matches ${found.length} Sheet columns.`);
    }
  }
  throw new Error(`The Sheet has no "${label}" column.`);
}

function isoDate(label, rowNumber, problems) {
  const match = /^(\w{3}),\s*(\w{3})\s+(\d{1,2})$/.exec(label.trim());
  if (!match) {
    problems.push(`Row ${rowNumber}: cannot read the date "${label}".`);
    return null;
  }
  const [, weekday, monthName, day] = match;
  const month = MONTHS[monthName];
  if (!month) {
    problems.push(`Row ${rowNumber}: unknown month "${monthName}".`);
    return null;
  }
  const date = new Date(Date.UTC(YEAR, month - 1, Number(day)));
  const iso = date.toISOString().slice(0, 10);
  // The Sheet writes no year. Confirm the weekday it does write agrees with
  // 2026 rather than assuming it.
  if (WEEKDAYS[date.getUTCDay()] !== weekday) {
    problems.push(
      `Row ${rowNumber}: the Sheet says ${weekday} but ${iso} is a ${WEEKDAYS[date.getUTCDay()]}.`,
    );
    return null;
  }
  return { iso, weekday };
}

function slotFor(weekday, service) {
  // Early Morning and Commemoration are always extra services sitting beside a
  // day's normal one, so they can never claim a standard slot.
  if (service === "Early Morning" || service === "Commemoration") return "special";
  if (weekday === "Sat" && STANDARD_TIMES[service]) {
    return `saturday_${service.toLowerCase()}`;
  }
  if (weekday === "Tue" && service === "Evening") return "tuesday";
  return "special";
}

/**
 * The grid spells the same person both ways — "B. Anthony" and "B.Anthony".
 * The app matches roster names on trim + collapsed whitespace + lowercase, so
 * those two would become two members. Put the space back after the title.
 */
function canonicalName(value) {
  const spaced = value
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^([A-Za-z])\.\s*(?=\S)/, "$1. ");
  return NAME_MERGES.get(spaced.toLowerCase()) ?? spaced;
}

/**
 * Flags names that survive canonicalisation as separate entries but are very
 * likely one person ("B. Gio" beside "B. Giomar"). Never merged automatically:
 * only Anthony knows.
 */
function nearDuplicates(names) {
  const pairs = [];
  const sorted = [...names].sort((a, b) => a.localeCompare(b, "en-US"));
  for (let i = 0; i < sorted.length; i += 1) {
    for (let j = i + 1; j < sorted.length; j += 1) {
      const left = sorted[i].toLowerCase();
      const right = sorted[j].toLowerCase();
      if (left !== right && (right.startsWith(`${left} `) || right.startsWith(left))) {
        pairs.push(`${sorted[i]} / ${sorted[j]}`);
      }
    }
  }
  return pairs;
}

function slug(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function tsv(rows) {
  return rows.map((row) => row.join("\t")).join("\n") + "\n";
}

function csvCell(value) {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

async function main() {
  const opts = options();
  const problems = [];
  const notes = [];

  if (!STATES.has(opts.state)) {
    throw new Error(`--state must be one of ${[...STATES].join(", ")}.`);
  }
  for (const [flag, value] of [
    ["--early-morning", opts.earlyMorning],
    ["--commemoration", opts.commemoration],
  ]) {
    if (value && !TIME_PATTERN.test(value)) {
      throw new Error(`${flag} must be a 24-hour HH:MM time.`);
    }
  }

  const entry = await fetchTab("2026 Entry");
  const header = entry[0] ?? [];
  const dateIndex = columnIndex(header, "date");
  const serviceIndex = columnIndex(header, "service");
  const worshipIndex = columnIndex(header, "worship");
  const dutyIndex = new Map();
  for (const department of DEPARTMENTS) {
    for (const duty of department.duties) {
      dutyIndex.set(duty, columnIndex(header, duty));
    }
  }

  const dataRows = entry
    .slice(1)
    .map((row, index) => ({ row, rowNumber: index + 2 }))
    .filter(({ row }) => row.slice(1).some((cell) => cell.trim()));

  const services = [];
  const seenIds = new Set();
  const seenStandardSlots = new Set();
  const rosters = new Map(DEPARTMENTS.map((d) => [d.slug, new Map()]));
  const missingTime = [];

  for (const { row, rowNumber } of dataRows) {
    const service = row[serviceIndex]?.trim() ?? "";
    const worship = row[worshipIndex]?.trim() ?? "";
    const parsed = isoDate(row[dateIndex] ?? "", rowNumber, problems);
    if (!parsed) continue;

    const slot = slotFor(parsed.weekday, service);
    const serviceId = `svc_${parsed.iso.replace(/-/g, "")}_${slug(service)}`;
    if (!ID_PATTERN.test(serviceId)) {
      problems.push(`Row ${rowNumber}: generated service ID "${serviceId}" is invalid.`);
      continue;
    }
    if (seenIds.has(serviceId)) {
      problems.push(`Row ${rowNumber}: duplicate service ID "${serviceId}".`);
      continue;
    }
    seenIds.add(serviceId);
    if (!SLOTS.has(slot)) {
      problems.push(`Row ${rowNumber}: unmapped slot for ${parsed.weekday} ${service}.`);
      continue;
    }
    // A non-special slot is unique per date in the database.
    if (slot !== "special") {
      const key = `${parsed.iso}:${slot}`;
      if (seenStandardSlots.has(key)) {
        problems.push(`Row ${rowNumber}: a second "${slot}" service on ${parsed.iso}.`);
        continue;
      }
      seenStandardSlots.add(key);
    }

    let time = STANDARD_TIMES[service] ?? "";
    if (service === "Early Morning") time = opts.earlyMorning;
    if (service === "Commemoration") time = opts.commemoration;
    if (!time) {
      missingTime.push(`${parsed.iso} ${service} (${worship})`);
    }

    // A standard slot already says which service of the day this is; a special
    // one does not, so carry the Sheet's own label into the name.
    const name = slot === "special" && service ? `${worship} (${service})` : worship;
    if (name.trim().length < 2 || name.trim().length > 120) {
      problems.push(`Row ${rowNumber}: service name "${name}" is not 2 to 120 characters.`);
      continue;
    }

    services.push([
      serviceId,
      parsed.iso,
      slot,
      name,
      time,
      TIMEZONE,
      opts.state,
      "1",
    ]);

    for (const department of DEPARTMENTS) {
      for (const duty of department.duties) {
        const cell = row[dutyIndex.get(duty)]?.trim() ?? "";
        if (!cell) continue;
        const people = cell
          .split(/\s+\/\s+/)
          .map(canonicalName)
          .filter(Boolean);
        for (const person of people) {
          const roster = rosters.get(department.slug);
          const key = person.toLowerCase();
          roster.set(key, {
            name: roster.get(key)?.name ?? person,
            count: (roster.get(key)?.count ?? 0) + 1,
          });
        }
      }
    }
  }

  if (missingTime.length) {
    problems.push(
      `${missingTime.length} rows have no Local Start Time. Re-run with ` +
        `--early-morning HH:MM and --commemoration HH:MM.`,
    );
  }

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "schedule-rows.tsv"), tsv([SYSTEM_HEADERS, ...services]), "utf8");

  const rosterSummary = [];
  for (const department of DEPARTMENTS) {
    const entries = [...rosters.get(department.slug).values()].sort((a, b) =>
      a.name.localeCompare(b.name, "en-US"),
    );
    const csv = ["display_name", ...entries.map((entry) => csvCell(entry.name))].join("\n") + "\n";
    writeFileSync(join(OUT_DIR, `roster-${department.slug}.csv`), csv, "utf8");
    rosterSummary.push({ department, entries });
    for (const pair of nearDuplicates(entries.map((entry) => entry.name))) {
      notes.push(`${department.name}: \`${pair}\` may be one person — merge before importing.`);
    }
  }

  const everyone = new Set();
  for (const { entries } of rosterSummary) entries.forEach((entry) => everyone.add(entry.name));

  const report = [
    "# Worship Sheet connection — generated inputs",
    "",
    `Generated from the live Sheet. Service state: \`${opts.state}\`.`,
    "",
    `- **${services.length} service rows** ready in \`schedule-rows.tsv\``,
    `- **${everyone.size} distinct names** across ${DEPARTMENTS.length} departments`,
    `- Early Morning start time: ${opts.earlyMorning || "**not supplied**"}`,
    `- Commemoration start time: ${opts.commemoration || "**not supplied**"}`,
    "",
    "## Services by slot",
    "",
    "| Slot | Rows |",
    "|---|---|",
    ...[...SLOTS].map((slot) => `| \`${slot}\` | ${services.filter((s) => s[2] === slot).length} |`),
    "",
    "## Roster per department",
    "",
    "| Department | Duty roles | Names | File |",
    "|---|---|---|---|",
    ...rosterSummary.map(
      ({ department, entries }) =>
        `| ${department.name} | ${department.duties.join(", ")} | ${entries.length} | \`roster-${department.slug}.csv\` |`,
    ),
    "",
    problems.length ? "## Needs attention\n" : "## Nothing needs attention\n",
    ...problems.map((problem) => `- ${problem}`),
    ...notes.map((note) => `- ${note}`),
    "",
  ].join("\n");
  writeFileSync(join(OUT_DIR, "REPORT.md"), report, "utf8");

  console.log(`${services.length} service rows -> data/sheet-connect/schedule-rows.tsv`);
  for (const { department, entries } of rosterSummary) {
    console.log(`  ${department.name}: ${entries.length} names`);
  }
  if (problems.length) {
    console.log("\nNeeds attention:");
    problems.forEach((problem) => console.log(`  - ${problem}`));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
