#!/usr/bin/env node

import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const FICTIONAL_DOMAIN_SUFFIXES = ["example.test", "example.com", "example.org", "example.net"];

export const DEFAULT_PREACHING_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// WORSHIP_DUTY_APP_ROOT points at another checkout (for example in GitHub Actions).
export const DEFAULT_WORSHIP_DUTY_ROOT = process.env.WORSHIP_DUTY_APP_ROOT || "/Users/anthony/Projects/worship-duty-app";

export const SCANNED_DIRECTORIES = Object.freeze(["src", "tests", "docs", "migrations", "scripts"]);

export const PROTECTED_PLAN_FILES = Object.freeze([
  "docs/PLAN-ENTRY-REPAIR-BACKUP-RECEIPTS.md",
  "docs/PLAN-WORSHIP-PARKING-OFFERING.md",
]);

export const EXCLUDED_SECRET_FILES = Object.freeze([
  "src/lib/partner/password-blocklist.meta.json",
]);

export const BINARY_EXTENSIONS = new Set([
  ".bin",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
]);

export function loadDenylist(denylistPath) {
  if (!existsSync(denylistPath)) return [];
  try {
    const raw = readFileSync(denylistPath, "utf8");
    return raw
      .split("\n")
      .map((line) => line.trim().toLowerCase())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
  } catch {
    return [];
  }
}

export function isTestVectorFile(content) {
  const lineComment = /(?:\/\/|#)[^\n]*\btest-only\b/i;
  const blockComment = /\/\*[\s\S]*?\btest-only\b[\s\S]*?\*\//i;
  return lineComment.test(content) || blockComment.test(content);
}

export function isBinaryFile(filePath, buffer) {
  const dotIndex = filePath.lastIndexOf(".");
  if (dotIndex !== -1) {
    const ext = filePath.slice(dotIndex).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) return true;
  }
  if (buffer && buffer.includes(0)) return true;
  return false;
}

export function scanLineForRealPerson(line, lineNumber, relativePath, denylist) {
  const findings = [];

  // 1. Email address check
  const emailRegex = /\b[a-zA-Z0-9._%+-]+@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\b/g;
  let emailMatch;
  while ((emailMatch = emailRegex.exec(line)) !== null) {
    const domain = emailMatch[1].toLowerCase();
    // RFC 2606 reserved names are fictional by definition.
    const isAllowedDomain =
      FICTIONAL_DOMAIN_SUFFIXES.some(
        (suffix) => domain === suffix || domain.endsWith(`.${suffix}`),
      ) ||
      domain.endsWith(".example") ||
      domain.endsWith(".invalid") ||
      domain.endsWith(".test");

    if (!isAllowedDomain) {
      findings.push({
        type: "email",
        path: relativePath,
        line: lineNumber,
      });
      break;
    }
  }

  // 2. North American phone numbers
  // The 555-01xx exchange is reserved for fiction and never routes to a real line.
  const phoneRegex = /(?:^|(?<=\s|[([{"':;,<]))(?:\+?1[-.\s]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[-.\s](?!555[-.\s]01\d{2}(?=\s|[)\]}"':;,.>]|$))[2-9]\d{2}[-.\s]\d{4}(?=\s|[)\]}"':;,.>]|$)/g;
  if (phoneRegex.test(line)) {
    findings.push({
      type: "phone",
      path: relativePath,
      line: lineNumber,
    });
  }

  // 3. Denylist names
  if (denylist.length > 0) {
    const lowerLine = line.toLowerCase();
    for (const name of denylist) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const nameRegex = new RegExp(`\\b${escaped}\\b`, "i");
      if (nameRegex.test(lowerLine)) {
        findings.push({
          type: "denylist-name",
          path: relativePath,
          line: lineNumber,
        });
        break;
      }
    }
  }

  return findings;
}

export function scanLineForSecrets(line, lineNumber, relativePath) {
  const findings = [];

  // AWS Access Key ID
  if (/\b(?:AKIA|ASIA|AROA)[0-9A-Z]{16}\b/.test(line)) {
    findings.push({ type: "aws-token", path: relativePath, line: lineNumber });
    return findings;
  }

  // Google API Key
  if (/\bAIza[0-9A-Za-z\-_]{35}\b/.test(line)) {
    findings.push({ type: "google-api-key", path: relativePath, line: lineNumber });
    return findings;
  }

  // Supabase service / secret keys
  if (/\bsbp_[a-zA-Z0-9]{40}\b/.test(line)) {
    findings.push({ type: "supabase-key", path: relativePath, line: lineNumber });
    return findings;
  }

  // JWT-looking strings
  if (/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.-]{10,}\b/.test(line)) {
    findings.push({ type: "jwt-token", path: relativePath, line: lineNumber });
    return findings;
  }

  // BEGIN PRIVATE KEY
  if (/-----BEGIN[ A-Z0-9_-]*PRIVATE KEY-----/.test(line)) {
    findings.push({ type: "private-key", path: relativePath, line: lineNumber });
    return findings;
  }

  // Long hex (32+) or base64 (40+) assigned to key, secret, token, password
  const secretAssignRegex = /(?:key|secret|token|password)[\w]*\s*[:=]\s*['"]([0-9a-fA-F]{32,}|[A-Za-z0-9+/=]{40,})['"]/i;
  if (secretAssignRegex.test(line)) {
    findings.push({ type: "secret-assignment", path: relativePath, line: lineNumber });
    return findings;
  }

  return findings;
}

export async function collectScannableFiles(projectRoot, directories = SCANNED_DIRECTORIES) {
  const files = [];

  async function walk(currentDir) {
    let entries = [];
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const fullPath = join(currentDir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (entry.isFile()) {
        const relative = fullPath.slice(projectRoot.length).replace(/^[/\\]+/, "");
        if (PROTECTED_PLAN_FILES.includes(relative)) continue;
        files.push({ fullPath, relativePath: relative });
      }
    }
  }

  for (const dirName of directories) {
    const dirPath = join(projectRoot, dirName);
    if (existsSync(dirPath)) {
      await walk(dirPath);
    }
  }

  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return files;
}

export async function runRealPersonScan(options = {}) {
  const projectRoot = resolve(options.projectRoot ?? DEFAULT_PREACHING_ROOT);
  const denylistPath = options.denylistPath ?? join(projectRoot, "scripts", "release-privacy-denylist.txt");
  const denylist = loadDenylist(denylistPath);
  const files = options.files ?? (await collectScannableFiles(projectRoot, options.directories));

  const findings = [];

  for (const file of files) {
    try {
      const buffer = await readFile(file.fullPath);
      if (isBinaryFile(file.relativePath, buffer)) continue;

      const content = buffer.toString("utf8");
      const lines = content.split("\n");

      for (let i = 0; i < lines.length; i++) {
        const lineFindings = scanLineForRealPerson(lines[i], i + 1, file.relativePath, denylist);
        for (const finding of lineFindings) {
          findings.push(finding);
        }
      }
    } catch {
      // Skip unreadable files
    }
  }

  return { findings, count: findings.length };
}

export async function runSecretScan(options = {}) {
  const projectRoot = resolve(options.projectRoot ?? DEFAULT_PREACHING_ROOT);
  const files = options.files ?? (await collectScannableFiles(projectRoot, options.directories));

  const findings = [];

  for (const file of files) {
    if (EXCLUDED_SECRET_FILES.includes(file.relativePath)) continue;

    try {
      const buffer = await readFile(file.fullPath);
      if (isBinaryFile(file.relativePath, buffer)) continue;

      const content = buffer.toString("utf8");
      if (isTestVectorFile(content)) continue;

      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const lineFindings = scanLineForSecrets(lines[i], i + 1, file.relativePath);
        for (const finding of lineFindings) {
          findings.push(finding);
        }
      }
    } catch {
      // Skip unreadable files
    }
  }

  return { findings, count: findings.length };
}

export function runDependencyAudit(directory) {
  if (!directory || !existsSync(directory) || !existsSync(join(directory, "package.json"))) {
    return { status: "not measured", counts: null };
  }

  try {
    let rawOutput;
    try {
      rawOutput = execSync("npm audit --omit=dev --json", {
        cwd: directory,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 15000,
      });
    } catch (execError) {
      if (execError.stdout) {
        rawOutput = execError.stdout;
      } else {
        return { status: "not measured", counts: null };
      }
    }

    const parsed = JSON.parse(rawOutput);
    if (parsed.error || !parsed.metadata?.vulnerabilities) {
      return { status: "not measured", counts: null };
    }

    const vulns = parsed.metadata.vulnerabilities;
    return {
      status: "completed",
      counts: {
        info: vulns.info ?? 0,
        low: vulns.low ?? 0,
        moderate: vulns.moderate ?? 0,
        high: vulns.high ?? 0,
        critical: vulns.critical ?? 0,
        total: vulns.total ?? 0,
      },
    };
  } catch {
    return { status: "not measured", counts: null };
  }
}

export async function runAllScans(options = {}) {
  const preachingRoot = resolve(options.preachingRoot ?? DEFAULT_PREACHING_ROOT);
  const worshipRoot = resolve(options.worshipDutyRoot ?? DEFAULT_WORSHIP_DUTY_ROOT);

  const realPersonResult = await runRealPersonScan({
    projectRoot: preachingRoot,
    denylistPath: options.denylistPath,
    directories: options.directories,
    files: options.files,
  });

  const secretResult = await runSecretScan({
    projectRoot: preachingRoot,
    directories: options.directories,
    files: options.files,
  });

  const preachingAudit = runDependencyAudit(preachingRoot);
  const worshipAudit = runDependencyAudit(join(worshipRoot, "functions"));

  const totalFindings = realPersonResult.count + secretResult.count;
  const exitCode = totalFindings > 0 ? 1 : 0;

  return {
    realPerson: realPersonResult,
    secrets: secretResult,
    dependencies: {
      preaching: preachingAudit,
      worshipDutyApp: worshipAudit,
    },
    totalFindings,
    exitCode,
  };
}

function formatDependencySummary(auditResult) {
  if (auditResult.status === "not measured" || !auditResult.counts) {
    return "not measured";
  }
  const c = auditResult.counts;
  return `total: ${c.total} (critical: ${c.critical}, high: ${c.high}, moderate: ${c.moderate}, low: ${c.low}, info: ${c.info})`;
}

export async function main() {
  const result = await runAllScans();

  if (result.realPerson.count > 0) {
    console.log(`Real-person scan findings (${result.realPerson.count}):`);
    for (const f of result.realPerson.findings) {
      console.log(`  ${f.path}:${f.line} [${f.type}]`);
    }
  }

  if (result.secrets.count > 0) {
    console.log(`Secret-pattern scan findings (${result.secrets.count}):`);
    for (const f of result.secrets.findings) {
      console.log(`  ${f.path}:${f.line} [${f.type}]`);
    }
  }

  const preachingSummary = formatDependencySummary(result.dependencies.preaching);
  const worshipSummary = formatDependencySummary(result.dependencies.worshipDutyApp);

  console.log(`Real-person scan: ${result.realPerson.count} findings`);
  console.log(`Secret-pattern scan: ${result.secrets.count} findings`);
  console.log(`Dependency audit: preaching (${preachingSummary}), worship-duty-app (${worshipSummary})`);

  process.exit(result.exitCode);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    console.error("Scan failed with error:", error);
    process.exit(2);
  });
}
