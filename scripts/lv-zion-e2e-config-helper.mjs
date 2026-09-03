import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const APPROVED_TEMP_PARENTS = Object.freeze(["/private/tmp", "/tmp"]);
const RUN_ROOT_PATTERN = /^lv-zion-[a-z0-9-]+-e2e(?:-[a-z0-9-]+)?$/iu;

function lstatOrNull(candidate) {
  try {
    return fs.lstatSync(candidate);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

function assertNoSymlinkSegments(candidate) {
  const resolved = path.resolve(candidate);
  const parsed = path.parse(resolved);
  let current = parsed.root;
  for (const segment of resolved.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error("LV Zion Playwright config refuses symlinked temporary state.");
  }
  if (fs.realpathSync(resolved) !== resolved) {
    throw new Error("LV Zion Playwright config refuses redirected temporary state.");
  }
}

function assertPrivateTemporaryRoot(temporaryRoot) {
  const resolvedRoot = path.resolve(temporaryRoot);
  const approvedParent = APPROVED_TEMP_PARENTS.find((candidate) => {
    const stat = lstatOrNull(candidate);
    return stat?.isDirectory() && !stat.isSymbolicLink() && fs.realpathSync(candidate) === path.resolve(candidate);
  });
  if (!approvedParent || !resolvedRoot.startsWith(`${path.resolve(approvedParent)}${path.sep}`)
    || !RUN_ROOT_PATTERN.test(path.basename(resolvedRoot))) {
    throw new Error("LV Zion Playwright config requires an isolated temporary run root.");
  }
  const rootStat = lstatOrNull(resolvedRoot);
  if (!rootStat) throw new Error("LV Zion Playwright config requires an existing temporary run root.");
  assertNoSymlinkSegments(resolvedRoot);
  const stat = rootStat;
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o777) !== 0o700) {
    throw new Error("LV Zion Playwright config requires a private temporary run root.");
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error("LV Zion Playwright config requires a run root owned by the launcher.");
  }
}

export function writeEphemeralPlaywrightConfig({
  temporaryRoot,
  staticConfigPath,
  baseURL,
}) {
  const resolvedRoot = path.resolve(temporaryRoot);
  assertPrivateTemporaryRoot(resolvedRoot);
  const configPath = path.join(resolvedRoot, "playwright.lv-zion-run.mjs");
  if (lstatOrNull(configPath)) {
    throw new Error("LV Zion Playwright config requires a newly created run entry.");
  }
  const outputDir = path.join(resolvedRoot, "playwright-output");
  if (lstatOrNull(outputDir)) {
    throw new Error("LV Zion Playwright config requires a newly created output directory.");
  }
  fs.mkdirSync(outputDir, { mode: 0o700 });
  fs.chmodSync(outputDir, 0o700);
  assertNoSymlinkSegments(outputDir);
  const resolvedStaticConfig = path.resolve(staticConfigPath);
  const staticConfigURL = pathToFileURL(resolvedStaticConfig).href;
  const staticConfigDirectory = path.dirname(resolvedStaticConfig);
  const source = [
    "import path from \"node:path\";",
    `import importedConfig from ${JSON.stringify(staticConfigURL)};`,
    "const staticConfig = importedConfig?.default ?? importedConfig;",
    "const { webServer, ...configWithoutWebServer } = staticConfig;",
    "void webServer;",
    `const rootDir = path.resolve(${JSON.stringify(staticConfigDirectory)}, configWithoutWebServer.rootDir ?? ".");`,
    `const testDir = configWithoutWebServer.testDir ? path.resolve(${JSON.stringify(staticConfigDirectory)}, configWithoutWebServer.testDir) : undefined;`,
    "const projects = Array.isArray(configWithoutWebServer.projects) ? configWithoutWebServer.projects.map((project) => ({ ...project, ...(testDir ? { testDir } : {}), ...(configWithoutWebServer.testMatch ? { testMatch: configWithoutWebServer.testMatch } : {}) })) : undefined;",
    `export default { ...configWithoutWebServer, rootDir, outputDir: ${JSON.stringify(outputDir)}, ...(testDir ? { testDir } : {}), ...(projects ? { projects } : {}), workers: 1, use: { ...(configWithoutWebServer.use ?? {}), baseURL: ${JSON.stringify(baseURL)} } };`,
    "",
  ].join("\n");
  fs.writeFileSync(configPath, source, { encoding: "utf8", mode: 0o600 });
  return configPath;
}
