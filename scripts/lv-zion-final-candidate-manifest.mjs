#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadPartnerMigrationManifest } from "./partner-migration-manifest.mjs";

import { DEFAULT_PREACHING_ROOT, DEFAULT_WORSHIP_DUTY_ROOT } from "./repository-paths.mjs";

export { DEFAULT_PREACHING_ROOT, DEFAULT_WORSHIP_DUTY_ROOT };

export const LV_ZION_FEATURE_FLAG_NAMES = Object.freeze([
  "LV_ZION_SUPPORT_MODE_ENABLED",
  "LV_ZION_ACCOUNT_TRANSFER_ENABLED",
  "LV_ZION_WORSHIP_AUTHORING_ENABLED",
  "LV_ZION_WORSHIP_SYNC_ENABLED",
  "LV_ZION_PUBLIC_DEMO",
  "LV_ZION_UI_PREVIEW",
  "WORSHIP_ENABLED",
  "WORSHIP_SONG_PLANNER_ENABLED",
  "STUDY_ROOMS_ENABLED",
  "ROOMS_MEMBER_BOOKING_ENABLED",
  "ROOMS_PRIORITY_WORKFLOWS_ENABLED",
  "ROOMS_DAY_OF_ENHANCEMENTS_ENABLED",
  "PREACHING_COMPANION_ENABLED",
  "LEGACY_PRIME_TIME_ENABLED",
]);

export class ManifestDriftError extends Error {
  constructor(message, driftDetails = []) {
    super(message);
    this.name = "ManifestDriftError";
    this.driftDetails = driftDetails;
  }
}

export function evaluateFeatureFlagState(raw) {
  if (raw === undefined || raw === null || raw === "") {
    return "not configured";
  }
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "on") {
    return "on";
  }
  if (normalized === "false" || normalized === "0" || normalized === "off") {
    return "off";
  }
  return "not configured";
}

export function collectFeatureFlags(env = process.env) {
  const flags = {};
  for (const name of LV_ZION_FEATURE_FLAG_NAMES) {
    flags[name] = evaluateFeatureFlagState(env[name]);
  }
  return flags;
}

export function getRepoCommitSha(repoDirectory) {
  try {
    const output = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoDirectory,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const sha = output.trim();
    if (/^[0-9a-f]{40}$/i.test(sha)) return sha;
  } catch {
    // Fall back to reading .git/HEAD directly if git command blocked
  }

  try {
    const headPath = join(repoDirectory, ".git", "HEAD");
    if (existsSync(headPath)) {
      const headContent = readFileSync(headPath, "utf8").trim();
      if (/^[0-9a-f]{40}$/i.test(headContent)) return headContent;
      if (headContent.startsWith("ref: ")) {
        const refRelative = headContent.slice(5).trim();
        const refPath = join(repoDirectory, ".git", refRelative);
        if (existsSync(refPath)) {
          return readFileSync(refPath, "utf8").trim();
        }
      }
    }
  } catch {
    // Return fallback if unreadable
  }

  return "unavailable";
}

export function parseFirebaseFunctionNames(sourceText) {
  const pattern = /(?:^|\n)\s*exports\.([a-zA-Z0-9_$]+)\s*=/g;
  const names = [];
  let match;
  while ((match = pattern.exec(sourceText)) !== null) {
    if (!names.includes(match[1])) {
      names.push(match[1]);
    }
  }
  return names;
}

export async function loadDeployableFirebaseFunctions(functionsIndexPath) {
  try {
    const content = await readFile(functionsIndexPath, "utf8");
    return parseFirebaseFunctionNames(content);
  } catch {
    return [
      "onScheduleWrite",
      "dutyReminders",
      "onRequestCreated",
      "onRequestResolved",
      "ics",
      "publicSchedule",
      "scheduledSheetSync",
      "onVercelScheduleWrite",
      "worshipVercelReconcile",
    ];
  }
}

export async function getChangedTrackedFiles(projectRoot) {
  let changedList = [];
  try {
    const output = execFileSync("git", ["diff", "--name-only", "origin/main"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    changedList = output
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    changedList = [];
  }

  const results = [];
  for (const relativePath of changedList) {
    const fullPath = join(projectRoot, relativePath);
    if (existsSync(fullPath)) {
      try {
        const stat = await lstat(fullPath);
        if (stat.isFile()) {
          const bytes = await readFile(fullPath);
          const sha256 = createHash("sha256").update(bytes).digest("hex");
          results.push({ path: relativePath, sha256 });
        }
      } catch {
        // Skip unreadable files
      }
    } else {
      results.push({ path: relativePath, sha256: null, status: "deleted" });
    }
  }

  results.sort((a, b) => a.path.localeCompare(b.path));
  return results;
}

export function isFixtureExporter(relativePath, fileContent) {
  if (/fixture/i.test(relativePath)) return true;
  const exportPattern = /export\s+(?:const|function|let|var|type|interface)\s+[a-zA-Z0-9_$]*fixture/i;
  const exportGroupPattern = /export\s*\{[^}]*\bfixture/i;
  const defaultExportPattern = /export\s+default\s+.*fixture/i;
  return (
    exportPattern.test(fileContent) ||
    exportGroupPattern.test(fileContent) ||
    defaultExportPattern.test(fileContent)
  );
}

export function hasProvenanceComment(fileContent) {
  const lineComment = /\/\/[^\n]*\bprovenance\b/i;
  const blockComment = /\/\*[\s\S]*?\bprovenance\b[\s\S]*?\*\//i;
  const hashComment = /#[^\n]*\bprovenance\b/i;
  return lineComment.test(fileContent) || blockComment.test(fileContent) || hashComment.test(fileContent);
}

export async function scanFixtureProvenance(srcDirectory) {
  const filesLackingProvenance = [];
  const compliantFiles = [];

  async function walk(dir) {
    let entries = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile() && /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
        try {
          const content = await readFile(fullPath, "utf8");
          const relativeFromSrc = fullPath.slice(srcDirectory.length).replace(/^[/\\]+/, "");
          const relativePath = join("src", relativeFromSrc);

          if (isFixtureExporter(relativePath, content)) {
            if (hasProvenanceComment(content)) {
              compliantFiles.push(relativePath);
            } else {
              filesLackingProvenance.push(relativePath);
            }
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  if (existsSync(srcDirectory)) {
    await walk(srcDirectory);
  }

  filesLackingProvenance.sort();
  compliantFiles.sort();
  return { filesLackingProvenance, compliantFiles };
}

export async function assembleFinalCandidateManifest(options = {}) {
  const preachingRoot = resolve(options.preachingRoot ?? DEFAULT_PREACHING_ROOT);
  const worshipRoot = resolve(options.worshipDutyRoot ?? DEFAULT_WORSHIP_DUTY_ROOT);
  const runRoot = options.runRoot ? resolve(options.runRoot) : preachingRoot;
  const env = options.env ?? process.env;

  const preachingSha = getRepoCommitSha(preachingRoot);
  const worshipSha = getRepoCommitSha(worshipRoot);

  const migrationManifest = await loadPartnerMigrationManifest({
    directory: join(preachingRoot, "migrations", "partner"),
  });

  const functionsIndexPath = join(worshipRoot, "functions", "index.js");
  const deployableFirebaseFunctions = await loadDeployableFirebaseFunctions(functionsIndexPath);

  const featureFlags = collectFeatureFlags(env);

  const changedTrackedFiles = await getChangedTrackedFiles(preachingRoot);

  const fixtureProvenance = await scanFixtureProvenance(join(preachingRoot, "src"));

  const manifest = {
    repositories: [
      { name: "preaching", commitSha: preachingSha },
      { name: "worship-duty-app", commitSha: worshipSha },
    ],
    migrations: {
      digest: migrationManifest.digest,
      entries: migrationManifest.migrations.map((m) => ({
        ordinal: m.ordinal,
        filename: m.filename,
        checksum: m.checksum,
        declaredSchemaVersion: m.declaredSchemaVersion,
      })),
    },
    deployableFirebaseFunctions,
    featureFlags,
    changedTrackedFiles,
    fixtureProvenance,
    artifactDirectory: runRoot,
  };

  return manifest;
}

export function serializeManifest(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

export function computeManifestSha256(manifestOrString) {
  const content = typeof manifestOrString === "string" ? manifestOrString : serializeManifest(manifestOrString);
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export async function writeFinalCandidateManifest(options = {}) {
  const runRoot = resolve(options.runRoot ?? process.cwd());
  await mkdir(runRoot, { recursive: true });

  const manifest = await assembleFinalCandidateManifest({ ...options, runRoot });
  const serialized = serializeManifest(manifest);
  const manifestDigest = computeManifestSha256(serialized);

  const targetPath = join(runRoot, "final-candidate-manifest.json");
  await writeFile(targetPath, serialized, "utf8");

  return { manifest, targetPath, manifestDigest };
}

export async function verifyFinalCandidateManifest(manifestPath, options = {}) {
  const resolvedPath = resolve(manifestPath);
  const fileContent = await readFile(resolvedPath, "utf8");
  const existingManifest = JSON.parse(fileContent);

  const currentManifest = await assembleFinalCandidateManifest({
    preachingRoot: options.preachingRoot ?? DEFAULT_PREACHING_ROOT,
    worshipDutyRoot: options.worshipDutyRoot ?? DEFAULT_WORSHIP_DUTY_ROOT,
    runRoot: existingManifest.artifactDirectory,
    env: options.env ?? process.env,
  });

  const drifts = [];

  // Compare repositories
  for (const expectedRepo of existingManifest.repositories ?? []) {
    const currentRepo = (currentManifest.repositories ?? []).find((r) => r.name === expectedRepo.name);
    if (!currentRepo || currentRepo.commitSha !== expectedRepo.commitSha) {
      drifts.push(
        `Repository ${expectedRepo.name} commit SHA drift: expected ${expectedRepo.commitSha}, current ${currentRepo?.commitSha}`,
      );
    }
  }

  // Compare migrations
  if (existingManifest.migrations?.digest !== currentManifest.migrations?.digest) {
    drifts.push(
      `Migration digest drift: expected ${existingManifest.migrations?.digest}, current ${currentManifest.migrations?.digest}`,
    );
  }

  // Compare deployable functions
  const existingFunctions = JSON.stringify(existingManifest.deployableFirebaseFunctions ?? []);
  const currentFunctions = JSON.stringify(currentManifest.deployableFirebaseFunctions ?? []);
  if (existingFunctions !== currentFunctions) {
    drifts.push(`Deployable Firebase functions drift: expected ${existingFunctions}, current ${currentFunctions}`);
  }

  // Compare feature flags
  for (const flag of LV_ZION_FEATURE_FLAG_NAMES) {
    const expectedState = existingManifest.featureFlags?.[flag];
    const currentState = currentManifest.featureFlags?.[flag];
    if (expectedState !== currentState) {
      drifts.push(`Feature flag ${flag} state drift: expected ${expectedState}, current ${currentState}`);
    }
  }

  // Compare changed tracked files
  const existingFilesMap = new Map((existingManifest.changedTrackedFiles ?? []).map((f) => [f.path, f.sha256]));
  const currentFilesMap = new Map((currentManifest.changedTrackedFiles ?? []).map((f) => [f.path, f.sha256]));

  for (const [path, expectedHash] of existingFilesMap) {
    const currentHash = currentFilesMap.get(path);
    if (currentHash !== expectedHash) {
      drifts.push(`Changed file ${path} SHA-256 drift: expected ${expectedHash}, current ${currentHash}`);
    }
  }
  for (const path of currentFilesMap.keys()) {
    if (!existingFilesMap.has(path)) {
      drifts.push(`New changed file discovered: ${path}`);
    }
  }

  // Compare fixture provenance
  const existingLacking = JSON.stringify(existingManifest.fixtureProvenance?.filesLackingProvenance ?? []);
  const currentLacking = JSON.stringify(currentManifest.fixtureProvenance?.filesLackingProvenance ?? []);
  if (existingLacking !== currentLacking) {
    drifts.push(`Fixture provenance lacking list drift: expected ${existingLacking}, current ${currentLacking}`);
  }

  if (drifts.length > 0) {
    throw new ManifestDriftError(
      `Final candidate manifest drift detected (${drifts.length} items):\n  ${drifts.join("\n  ")}`,
      drifts,
    );
  }

  const manifestDigest = computeManifestSha256(fileContent);
  return { verified: true, manifest: existingManifest, manifestDigest };
}

export async function runSelfTest(options = {}) {
  const tempDir = await mkdtemp(join(tmpdir(), "lv-zion-manifest-selftest-"));
  try {
    const { targetPath, manifestDigest } = await writeFinalCandidateManifest({
      ...options,
      runRoot: tempDir,
    });
    const verifyResult = await verifyFinalCandidateManifest(targetPath, {
      ...options,
      runRoot: tempDir,
    });
    return {
      success: true,
      tempDir,
      targetPath,
      manifestDigest: verifyResult.manifestDigest ?? manifestDigest,
    };
  } finally {
    try {
      await rm(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

function parseCliArgs(argv) {
  const args = {
    write: false,
    runRoot: null,
    verify: null,
    selfTest: false,
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--write") {
      args.write = true;
    } else if (arg === "--run-root") {
      args.runRoot = argv[++i] ?? null;
    } else if (arg === "--verify") {
      args.verify = argv[++i] ?? null;
    } else if (arg === "--self-test") {
      args.selfTest = true;
    }
  }

  return args;
}

export async function main() {
  const args = parseCliArgs(process.argv);

  if (args.selfTest) {
    try {
      const result = await runSelfTest();
      console.log("Self-test: assembled and verified final-candidate manifest in temporary run-root.");
      console.log(`Manifest SHA-256: ${result.manifestDigest}`);
      process.exit(0);
    } catch (error) {
      console.error("Self-test failed:", error instanceof Error ? error.message : error);
      process.exit(2);
    }
  }

  if (args.verify) {
    try {
      const result = await verifyFinalCandidateManifest(args.verify);
      console.log(`Manifest verified: ${resolve(args.verify)}`);
      console.log(`Manifest SHA-256: ${result.manifestDigest}`);
      process.exit(0);
    } catch (error) {
      console.error("Verification failed:", error instanceof Error ? error.message : error);
      process.exit(2);
    }
  }

  if (args.write) {
    if (!args.runRoot) {
      console.error("Usage: node scripts/lv-zion-final-candidate-manifest.mjs --write --run-root <dir>");
      process.exit(2);
    }
    try {
      const result = await writeFinalCandidateManifest({ runRoot: args.runRoot });
      console.log(`Wrote final candidate manifest to: ${result.targetPath}`);
      console.log(`Manifest SHA-256: ${result.manifestDigest}`);
      process.exit(0);
    } catch (error) {
      console.error("Write failed:", error instanceof Error ? error.message : error);
      process.exit(2);
    }
  }

  console.error(
    "Usage: node scripts/lv-zion-final-candidate-manifest.mjs --write --run-root <dir>\n" +
      "       node scripts/lv-zion-final-candidate-manifest.mjs --verify <manifest.json>\n" +
      "       node scripts/lv-zion-final-candidate-manifest.mjs --self-test",
  );
  process.exit(2);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error("Fatal error:", error);
    process.exit(2);
  });
}
