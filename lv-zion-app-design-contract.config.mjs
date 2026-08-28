import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = path.dirname(fileURLToPath(import.meta.url));
const DIRECTION_ROOT = path.join(PROJECT_ROOT, "docs", "design", "lv-zion-app");
const MANIFEST_PATH = path.join(DIRECTION_ROOT, "DESIGN-CANDIDATES.json");

const EXPECTED_DIRECTIONS = new Map([
  ["service-ledger", {
    name: "Service Ledger",
    decision: "Rejected alternative",
    silhouette: "Linear service spine",
    experience: "Grounded, orderly, and reassuring",
    fixtureName: "Jordan Sample",
    screenIds: {
      phone: "5db8a8caf2ce413eafaf1fb3d9e46a28",
      desktop: "bab2d9016ae648b2b405ac449816ce8e"
    },
    dimensions: {
      phone: [780, 1996],
      desktop: [2560, 2048]
    }
  }],
  ["open-index", {
    name: "Open Index",
    decision: "Rejected alternative",
    silhouette: "Oversized numbered module directory with broad horizontal rules",
    experience: "Clear, spacious, and companionable",
    fixtureName: "Casey Sample",
    screenIds: {
      phone: "f2e6d6c6a0f648e096bf931dce7a521c",
      desktop: "4992c71d962a4a36a9d81ba9a57a6402"
    },
    dimensions: {
      phone: [780, 2088],
      desktop: [2560, 2048]
    }
  }],
  ["current-lv-zion", {
    name: "Current LV Zion",
    decision: "Selected direction",
    silhouette: "Current two-column member home with a bordered header, hero statement, and stacked service cards",
    experience: "Familiar, warm, and direct",
    fixtureName: "Avery Sample",
    dimensions: {
      phone: [390, 844],
      desktop: [1440, 900]
    },
    source: "Existing LV Zion production design language",
    repositoryBaseline: "d2b9a215c14622a01fca4907c738582d448a2cbc",
    sourceFiles: [
      "src/app/page.tsx",
      "src/components/LvZionModuleNav.tsx",
      "src/app/globals.css"
    ]
  }]
]);

const EXPECTED_CATEGORY_IDS = [
  "layout-templates",
  "components",
  "icons",
  "typography",
  "photography",
  "illustration",
  "motion"
];

const ALLOWED_FIXTURE_NAMES = new Set([
  "Jordan Sample",
  "Casey Sample",
  "Avery Sample"
]);

const REQUIRED_MODULE_CONTRACT = {
  worship: "Available",
  studyRooms: "Read-only schedule",
  preaching: "Coming soon",
  administrator: "Server-authority-gated future contract"
};

const REQUIRED_STATE_KEYS = ["loading", "empty", "recoverableError", "success"];
const REQUIRED_AXIS_KEYS = [
  "informationArchitecture",
  "navigationModel",
  "density",
  "emphasis",
  "adminContext",
  "responsiveTreatment"
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new Error(`Could not parse ${path.relative(PROJECT_ROOT, filePath)}: ${error.message}`);
  }
}

function assertDashFree(filePath, content) {
  assert(!/[\u2013\u2014]/u.test(content), `${path.relative(PROJECT_ROOT, filePath)} contains an en dash or em dash`);
}

function assertString(value, label) {
  assert(typeof value === "string" && value.trim().length > 0, `${label} must be a non-empty string`);
}

function assertExactKeys(actual, expected, label) {
  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = [...expected].sort();
  assert(JSON.stringify(actualKeys) === JSON.stringify(expectedKeys), `${label} keys must be exactly ${expectedKeys.join(", ")}`);
}

function readPngDimensions(filePath) {
  const bytes = fs.readFileSync(filePath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert(bytes.subarray(0, 8).equals(signature), `${path.basename(filePath)} is not a PNG`);
  assert(bytes.toString("ascii", 12, 16) === "IHDR", `${path.basename(filePath)} has no PNG IHDR`);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

function validateManifest() {
  assert(fs.existsSync(MANIFEST_PATH), "LV Zion candidate manifest is missing");
  const manifestText = fs.readFileSync(MANIFEST_PATH, "utf8");
  assertDashFree(MANIFEST_PATH, manifestText);
  const manifest = readJson(MANIFEST_PATH);
  assert(manifest.version === 1, "LV Zion candidate manifest version must be 1");
  assert(manifest.project === "LV Zion App", "LV Zion candidate manifest project is incorrect");
  assert(manifest.section === "Section 1A", "LV Zion candidate manifest section is incorrect");
  assert(Array.isArray(manifest.categories), "LV Zion candidate manifest categories must be an array");
  assert(manifest.categories.length === EXPECTED_CATEGORY_IDS.length, "LV Zion candidate manifest must contain seven categories");
  const ids = manifest.categories.map((category) => category.id);
  assert(new Set(ids).size === ids.length, "LV Zion candidate category ids must be unique");
  assert(JSON.stringify([...ids].sort()) === JSON.stringify([...EXPECTED_CATEGORY_IDS].sort()), "LV Zion candidate category ids are incomplete or unexpected");
  for (const category of manifest.categories) {
    assert(category.relevant === false, `${category.id} must be marked not relevant`);
    assertString(category.reason, `${category.id} reason`);
    assert(category.reason.toLowerCase().includes("needed job"), `${category.id} reason must explain that no asset performs a needed job`);
    assert(Array.isArray(category.referenceCandidates), `${category.id} referenceCandidates must be an array`);
    assert(category.referenceCandidates.length === 0, `${category.id} must not add an external candidate in Section 1A`);
  }
}

function validateDirection(directionId, expected) {
  const directionPath = path.join(DIRECTION_ROOT, directionId);
  assert(fs.existsSync(directionPath), `Missing direction directory ${directionId}`);
  const entries = fs.readdirSync(directionPath, { withFileTypes: true });
  const actualFiles = entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
  const expectedFiles = ["desktop.html", "desktop.png", "direction.json", "phone.html", "phone.png"];
  assert(JSON.stringify(actualFiles) === JSON.stringify(expectedFiles), `${directionId} must contain exactly phone and desktop HTML, phone and desktop PNG, and direction.json`);
  assert(entries.filter((entry) => entry.isDirectory()).length === 0, `${directionId} must not contain nested directories`);

  const metadataPath = path.join(directionPath, "direction.json");
  const metadataText = fs.readFileSync(metadataPath, "utf8");
  assertDashFree(metadataPath, metadataText);
  const metadata = readJson(metadataPath);
  assert(metadata.contractVersion === "1A", `${directionId} contractVersion must be 1A`);
  assert(metadata.section === "LV Zion App Section 1A", `${directionId} section is incorrect`);
  assert(metadata.id === directionId, `${directionId} metadata id is incorrect`);
  assert(metadata.name === expected.name, `${directionId} metadata name is incorrect`);
  assert(metadata.decision === expected.decision, `${directionId} decision status is incorrect`);
  if (directionId === "current-lv-zion") {
    assert(metadata.approvalDate === "2026-08-28", `${directionId} approval date is incorrect`);
  }
  assert(metadata.silhouette === expected.silhouette, `${directionId} silhouette does not match the contract`);
  assert(metadata.experience === expected.experience, `${directionId} experience does not match the contract`);
  assertString(metadata.memberPriority, `${directionId} memberPriority`);

  assert(metadata.fixture && typeof metadata.fixture === "object", `${directionId} fixture is missing`);
  assert(ALLOWED_FIXTURE_NAMES.has(metadata.fixture.name), `${directionId} fixture name is not an allowed fictional name`);
  assert(metadata.fixture.name === expected.fixtureName, `${directionId} fixture name does not match the direction contract`);
  assert(metadata.fixture.month === "September 2026", `${directionId} fixture month must be September 2026`);
  assert(/September\s+(?:2026|\d{1,2})/u.test(metadata.fixture.schedule), `${directionId} fixture schedule must be in September`);
  for (const key of ["assignment", "location"]) assertString(metadata.fixture[key], `${directionId} fixture.${key}`);

  assert(metadata.dataPolicy && typeof metadata.dataPolicy === "object", `${directionId} dataPolicy is missing`);
  assert(metadata.dataPolicy.fictionalOnly === true, `${directionId} must declare fictionalOnly true`);
  assert(metadata.dataPolicy.realDataProhibited === true, `${directionId} must declare realDataProhibited true`);
  assert(metadata.dataPolicy.scheduleData === "Fictional September 2026 schedule data only", `${directionId} schedule data boundary is incorrect`);
  assert(metadata.dataPolicy.administratorAuthority === "Server-authority-gated future contract", `${directionId} administrator authority boundary is incorrect`);

  assert(JSON.stringify(metadata.moduleContract) === JSON.stringify(REQUIRED_MODULE_CONTRACT), `${directionId} module contract is incomplete or changed`);
  assert(metadata.axes && typeof metadata.axes === "object", `${directionId} axes are missing`);
  assertExactKeys(metadata.axes, REQUIRED_AXIS_KEYS, `${directionId} axes`);
  for (const key of REQUIRED_AXIS_KEYS) assertString(metadata.axes[key], `${directionId} axes.${key}`);
  assert(Array.isArray(metadata.antiGoals) && metadata.antiGoals.length >= 2, `${directionId} antiGoals must declare the privacy and visual boundaries`);
  assert(metadata.antiGoals.some((goal) => /church|cross/u.test(goal)), `${directionId} antiGoals must prohibit church or cross imagery`);

  assert(metadata.states && typeof metadata.states === "object", `${directionId} states are missing`);
  assertExactKeys(metadata.states, REQUIRED_STATE_KEYS, `${directionId} states`);
  for (const key of REQUIRED_STATE_KEYS) assertString(metadata.states[key], `${directionId} states.${key}`);
  assert(metadata.accessibility?.standard === "WCAG 2.2 AA", `${directionId} accessibility standard must be WCAG 2.2 AA`);
  assertString(metadata.accessibility.touchTarget, `${directionId} accessibility.touchTarget`);
  assertString(metadata.accessibility.focus, `${directionId} accessibility.focus`);
  assertString(metadata.accessibility.motion, `${directionId} accessibility.motion`);

  if (expected.source) {
    assert(metadata.evidence?.source === expected.source, `${directionId} evidence source is incorrect`);
    assert(metadata.evidence?.repositoryBaseline === expected.repositoryBaseline, `${directionId} repository baseline is incorrect`);
    assert(JSON.stringify(metadata.evidence?.sourceFiles) === JSON.stringify(expected.sourceFiles), `${directionId} source files are incorrect`);
    assert(!metadata.evidence?.stitchProjectId && !metadata.evidence?.stitchDesignSystemId && !metadata.evidence?.stitchScreenIds, `${directionId} repository evidence must not claim Stitch ownership`);
  } else {
    assert(metadata.evidence?.stitchProjectId === "6171600301694180482", `${directionId} Stitch project id is incorrect`);
    assert(metadata.evidence?.stitchDesignSystemId === "assets/11942062911601571949", `${directionId} Stitch design system id is incorrect`);
    assert(JSON.stringify(metadata.evidence.stitchScreenIds) === JSON.stringify(expected.screenIds), `${directionId} Stitch screen ids are incorrect`);
  }
  assert(JSON.stringify(metadata.evidence.localFiles) === JSON.stringify({
    phonePng: `${directionId}/phone.png`,
    desktopPng: `${directionId}/desktop.png`,
    phoneHtml: `${directionId}/phone.html`,
    desktopHtml: `${directionId}/desktop.html`
  }), `${directionId} local evidence paths are incorrect`);

  const htmlByDevice = {};
  for (const device of ["phone", "desktop"]) {
    const pngPath = path.join(directionPath, `${device}.png`);
    const htmlPath = path.join(directionPath, `${device}.html`);
    const dimensions = readPngDimensions(pngPath);
    assert(JSON.stringify(dimensions) === JSON.stringify(expected.dimensions[device]), `${directionId} ${device}.png dimensions must be ${expected.dimensions[device].join("x")}`);
    const htmlText = fs.readFileSync(htmlPath, "utf8");
    assertDashFree(htmlPath, htmlText);
    assert(/<!doctype html>/iu.test(htmlText) && /<html[\s>]/iu.test(htmlText), `${directionId} ${device}.html is not an HTML export`);
    assert(!/<img\b/iu.test(htmlText), `${directionId} ${device}.html must not contain a photo or image element`);
    assert(!/(aida-public|googleusercontent\.com\/aida-public)/iu.test(htmlText), `${directionId} ${device}.html contains a remote image asset`);
    assert(!/\b(church|cross|temple|religious)\b/iu.test(htmlText), `${directionId} ${device}.html contains forbidden religious imagery wording`);
    assert(!/\b20(?:2[0-5]|2[7-9])\b/u.test(htmlText), `${directionId} ${device}.html contains a non-September 2026 year`);
    assert(htmlText.includes(expected.fixtureName), `${directionId} ${device}.html does not contain its fictional fixture name`);
    assert(htmlText.includes("Read-only schedule"), `${directionId} ${device}.html is missing the Study Rooms read-only contract`);
    assert(htmlText.includes("Coming soon"), `${directionId} ${device}.html is missing the Preaching Coming soon contract`);
    htmlByDevice[device] = htmlText;
  }

  const combinedText = `${metadataText}\n${htmlByDevice.phone}\n${htmlByDevice.desktop}`;
  assert(!/\b(?:[A-Z][a-z]+\s+){1,3}(?:Street|Avenue|Road|Drive)\b/u.test(combinedText), `${directionId} evidence contains a possible real address`);
  assert(!/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/u.test(combinedText), `${directionId} evidence contains an email address`);
}

function validateDirections() {
  assert(fs.existsSync(DIRECTION_ROOT), "LV Zion design direction root is missing");
  const directories = fs.readdirSync(DIRECTION_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
  const expectedDirectoryNames = [...EXPECTED_DIRECTIONS.keys()].sort();
  assert(JSON.stringify(directories) === JSON.stringify(expectedDirectoryNames), `Expected exactly three direction directories: ${expectedDirectoryNames.join(", ")}`);

  const contracts = [];
  for (const [directionId, expected] of EXPECTED_DIRECTIONS) {
    validateDirection(directionId, expected);
    contracts.push(readJson(path.join(DIRECTION_ROOT, directionId, "direction.json")));
  }

  assert(new Set(contracts.map((contract) => contract.silhouette)).size === 3, "Direction silhouettes must be unique");
  for (const axis of REQUIRED_AXIS_KEYS) {
    assert(new Set(contracts.map((contract) => contract.axes[axis])).size === 3, `Direction axis ${axis} must differ across all three directions`);
  }
  validateManifest();
  console.log("LV Zion Section 1A design contract passed: exactly 3 directions, 6 PNG screens, 6 HTML exports, fictional fixtures, privacy declarations, unique silhouettes, 6 differing axes, and 7 candidate categories.");
}

try {
  validateDirections();
} catch (error) {
  console.error(`LV Zion Section 1A design contract failed: ${error.message}`);
  process.exitCode = 1;
}
