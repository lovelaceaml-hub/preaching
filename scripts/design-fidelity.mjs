#!/usr/bin/env node

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  access,
  copyFile,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium } from "@playwright/test";
import pixelmatch from "pixelmatch";
import pngjs from "pngjs";

const { PNG } = pngjs;
const MANIFEST_VERSION = 1;
const DEFAULT_MAX_DIFF_PIXEL_RATIO = 0.01;
const DEFAULT_PIXEL_THRESHOLD = 0.2;
const MASK_COLOR = "#ff00ff";
const PROTECTED_SELECTOR =
  "header, nav, h1, h2, [data-primary-action], [data-signature-design], [data-direction-signature]";
const execFileAsync = promisify(execFile);
const REQUIRED_ROLES = [
  "primary",
  "decisive-action",
  "empty",
  "loading",
  "error",
  "success",
];

function invariant(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeId(value, field) {
  invariant(
    typeof value === "string" && /^[a-z0-9][a-z0-9-]*$/.test(value),
    `${field} must use lowercase letters, numbers, and hyphens.`,
  );
  return value;
}

function safeRelativePath(value, field) {
  invariant(typeof value === "string" && value.trim(), `${field} is required.`);
  invariant(!path.isAbsolute(value), `${field} must stay inside the project.`);
  const normalized = path.normalize(value);
  invariant(
    normalized !== ".." && !normalized.startsWith(`..${path.sep}`),
    `${field} must stay inside the project.`,
  );
  return normalized;
}

function projectRoute(value, field) {
  invariant(
    typeof value === "string" &&
      value.startsWith("/") &&
      !value.startsWith("//") &&
      !value.includes("\\"),
    `${field} must be a same-project route beginning with one /.`,
  );
  return value;
}

function cleanBaseUrl(value, field) {
  const url = new URL(value);
  invariant(
    url.protocol === "http:" || url.protocol === "https:",
    `${field} must be an HTTP or HTTPS URL.`,
  );
  invariant(!url.username && !url.password, `${field} must not contain credentials.`);
  return url.toString();
}

function resolveProjectPath(config, relativePath) {
  return path.resolve(config.__configDir, safeRelativePath(relativePath, "Project path"));
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function cloneSerializable(value) {
  return JSON.parse(JSON.stringify(value));
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function normalizeConfig(input, configPath = path.resolve("design-fidelity.config.mjs")) {
  invariant(isObject(input), "The design-fidelity config must export an object.");
  const config = { ...input };
  config.__configPath = path.resolve(configPath);
  config.__configDir = path.dirname(config.__configPath);
  config.version ??= 1;
  invariant(config.version === 1, "Unsupported design-fidelity config version.");
  config.baseURL = cleanBaseUrl(config.baseURL, "baseURL");

  invariant(isObject(config.direction), "direction is required.");
  config.direction = { ...config.direction };
  config.direction.id = safeId(config.direction.id, "direction.id");
  invariant(
    ["pending", "approved"].includes(config.direction.status),
    "direction.status must be pending or approved.",
  );
  invariant(
    typeof config.direction.approvedBy === "string",
    "direction.approvedBy must be a string.",
  );
  invariant(
    typeof config.direction.approvedOn === "string",
    "direction.approvedOn must be a string.",
  );
  invariant(
    typeof config.direction.approvalNote === "string",
    "direction.approvalNote must be a string.",
  );
  config.direction.approvalRevision = Number(
    config.direction.approvalRevision ?? 0,
  );
  invariant(
    Number.isInteger(config.direction.approvalRevision) &&
      config.direction.approvalRevision >= 0,
    "direction.approvalRevision must be a non-negative integer.",
  );

  config.referenceDir = safeRelativePath(
    config.referenceDir ?? "tests/design-fidelity/approved",
    "referenceDir",
  );
  config.outputDir = safeRelativePath(
    config.outputDir ?? "test-results/design-fidelity",
    "outputDir",
  );
  config.maxDiffPixelRatio =
    config.maxDiffPixelRatio ?? DEFAULT_MAX_DIFF_PIXEL_RATIO;
  invariant(
    Number.isFinite(config.maxDiffPixelRatio) &&
      config.maxDiffPixelRatio > 0 &&
      config.maxDiffPixelRatio <= DEFAULT_MAX_DIFF_PIXEL_RATIO,
    "maxDiffPixelRatio must be greater than 0 and no more than the one-percent standard.",
  );
  config.pixelThreshold = config.pixelThreshold ?? DEFAULT_PIXEL_THRESHOLD;
  invariant(
    Number.isFinite(config.pixelThreshold) &&
      config.pixelThreshold >= 0 &&
      config.pixelThreshold <= DEFAULT_PIXEL_THRESHOLD,
    "pixelThreshold must be between 0 and the 0.2 color-difference standard.",
  );

  invariant(Array.isArray(config.cases), "cases must be an array.");
  config.cases = config.cases.map((entry, index) => normalizeCase(entry, index, config));
  invariant(
    new Set(config.cases.map((entry) => entry.id)).size === config.cases.length,
    "Every fidelity case must have a unique id.",
  );
  invariant(
    config.cases.some(
      (entry) =>
        entry.role === "primary" &&
        entry.viewport.width === 390 && entry.viewport.height === 844,
    ),
    "The primary journey requires a canonical 390 × 844 phone case.",
  );
  invariant(
    config.cases.some(
      (entry) =>
        entry.role === "primary" &&
        entry.viewport.width === 1440 && entry.viewport.height === 900,
    ),
    "The primary journey requires a canonical 1440 × 900 desktop case.",
  );
  for (const role of REQUIRED_ROLES) {
    invariant(
      config.cases.some((entry) => entry.role === role),
      `A ${role} fidelity case is required before approval.`,
    );
  }

  if (config.webServer !== undefined) {
    invariant(isObject(config.webServer), "webServer must be an object.");
    invariant(
      typeof config.webServer.command === "string" && config.webServer.command.trim(),
      "webServer.command is required.",
    );
    config.webServer = {
      command: config.webServer.command,
      url: cleanBaseUrl(config.webServer.url ?? config.baseURL, "webServer.url"),
      cwd: config.webServer.cwd
        ? resolveProjectPath(config, config.webServer.cwd)
        : config.__configDir,
      timeoutMs: config.webServer.timeoutMs ?? 60_000,
      quiet: Boolean(config.webServer.quiet),
    };
  }

  return config;
}

function normalizeCase(input, index, config) {
  invariant(isObject(input), `cases[${index}] must be an object.`);
  const entry = { ...input };
  entry.id = safeId(entry.id, `cases[${index}].id`);
  invariant(
    REQUIRED_ROLES.includes(entry.role),
    `${entry.id}: role must be one of ${REQUIRED_ROLES.join(", ")}.`,
  );
  invariant(isObject(entry.viewport), `${entry.id}: viewport is required.`);
  entry.viewport = {
    width: Number(entry.viewport.width),
    height: Number(entry.viewport.height),
  };
  invariant(
    Number.isInteger(entry.viewport.width) &&
      Number.isInteger(entry.viewport.height) &&
      entry.viewport.width >= 320 &&
      entry.viewport.height >= 480,
    `${entry.id}: viewport must use integer dimensions of at least 320 × 480.`,
  );
  entry.fullPage = Boolean(entry.fullPage);
  entry.readySelector = entry.readySelector ?? "body";
  invariant(
    typeof entry.readySelector === "string" && entry.readySelector.trim(),
    `${entry.id}: readySelector must be a non-empty selector.`,
  );

  invariant(isObject(entry.source), `${entry.id}: source is required.`);
  invariant(
    ["route", "file"].includes(entry.source.type),
    `${entry.id}: source.type must be route or file.`,
  );
  if (entry.source.type === "route") {
    entry.source = {
      type: "route",
      path: projectRoute(entry.source.path, `${entry.id}: source.path`),
    };
  } else {
    entry.source = {
      type: "file",
      path: safeRelativePath(entry.source.path, `${entry.id}: source.path`),
    };
  }

  invariant(isObject(entry.target), `${entry.id}: target is required.`);
  entry.target = {
    path: projectRoute(entry.target.path, `${entry.id}: target.path`),
  };

  entry.maxDiffPixelRatio =
    entry.maxDiffPixelRatio ?? config.maxDiffPixelRatio;
  invariant(
    Number.isFinite(entry.maxDiffPixelRatio) &&
      entry.maxDiffPixelRatio > 0 &&
      entry.maxDiffPixelRatio <= config.maxDiffPixelRatio,
    `${entry.id}: a case may not be more permissive than the project threshold.`,
  );

  entry.masks ??= [];
  invariant(Array.isArray(entry.masks), `${entry.id}: masks must be an array.`);
  entry.masks = entry.masks.map((mask, maskIndex) => {
    invariant(isObject(mask), `${entry.id}: mask ${maskIndex + 1} must be an object.`);
    invariant(
      typeof mask.selector === "string" && mask.selector.trim(),
      `${entry.id}: mask ${maskIndex + 1} needs a selector.`,
    );
    invariant(
      typeof mask.reason === "string" && mask.reason.trim().length >= 12,
      `${entry.id}: mask ${maskIndex + 1} needs a specific reason.`,
    );
    return { selector: mask.selector, reason: mask.reason.trim() };
  });
  invariant(
    entry.source.type !== "file" || entry.masks.length === 0,
    `${entry.id}: file references cannot use selector masks; export deterministic content instead.`,
  );

  if (entry.beforeNavigate !== undefined) {
    invariant(
      typeof entry.beforeNavigate === "function",
      `${entry.id}: beforeNavigate must be a function.`,
    );
  }
  return entry;
}

function validateOwnerApproval(config, { allowTestFixture = false } = {}) {
  invariant(
    config.direction.status === "approved",
    "The direction is still pending. Anthony must choose a direction before design:approve can run.",
  );
  const isOwnerApproval =
    config.direction.approvedBy === "Anthony" &&
    /^\d{4}-\d{2}-\d{2}$/.test(config.direction.approvedOn) &&
    config.direction.approvalRevision >= 1 &&
    config.direction.approvalNote.trim().length >= 12;
  const isTestFixture =
    allowTestFixture &&
    config.direction.approvedBy === "Automated test fixture" &&
    config.direction.approvedOn === "test-only" &&
    config.direction.approvalRevision >= 1 &&
    config.direction.approvalNote === "Automated test approval only";
  invariant(
    isOwnerApproval || isTestFixture,
    "Approval must record Anthony, an ISO date, a revision, and a specific note. Do not fabricate or infer approval.",
  );
  if (isOwnerApproval) {
    for (const entry of config.cases) {
      invariant(
        entry.source.type !== "route" ||
          entry.source.path !== entry.target.path,
        `${entry.id}: the implementation target cannot be the design-source route.`,
      );
    }
  }
}

async function pathExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function fetchReady(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 1_500);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function stopOwnedServer(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") {
      child.kill("SIGTERM");
    } else {
      process.kill(-child.pid, "SIGTERM");
    }
  } catch {
    child.kill("SIGTERM");
  }
}

async function withWebServer(config, baseURL, callback) {
  if (await fetchReady(baseURL)) {
    return callback();
  }
  invariant(
    config.webServer,
    `Nothing is responding at ${baseURL}. Start the app or configure webServer.`,
  );
  invariant(
    new URL(config.webServer.url).origin === new URL(baseURL).origin,
    `The configured web server does not provide ${baseURL}.`,
  );

  const child = spawn(config.webServer.command, {
    cwd: config.webServer.cwd,
    env: process.env,
    shell: true,
    detached: process.platform !== "win32",
    stdio: config.webServer.quiet ? "ignore" : "inherit",
  });
  const deadline = Date.now() + config.webServer.timeoutMs;
  try {
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`The configured web server exited with code ${child.exitCode}.`);
      }
      if (await fetchReady(config.webServer.url)) {
        return await callback();
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
    }
    throw new Error(`The configured web server did not become ready within ${config.webServer.timeoutMs}ms.`);
  } finally {
    await stopOwnedServer(child);
  }
}

async function stablePage(page, entry) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.locator(entry.readySelector).first().waitFor({ state: "visible" });
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
  });
  await page.addStyleTag({
    content:
      "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;}",
  });
  await page.evaluate(() => new Promise((resolvePromise) => requestAnimationFrame(() => requestAnimationFrame(resolvePromise))));
}

async function maskLocators(page, entry) {
  const locators = [];
  let totalArea = 0;
  for (const mask of entry.masks) {
    const locator = page.locator(mask.selector);
    const count = await locator.count();
    invariant(count > 0, `${entry.id}: mask selector did not match: ${mask.selector}`);
    for (let index = 0; index < count; index += 1) {
      const item = locator.nth(index);
      invariant(await item.isVisible(), `${entry.id}: masked content must be visible: ${mask.selector}`);
      const protectedMatch = await item.evaluate(
        (element, selector) =>
          element.matches(selector) ||
          Boolean(element.closest(selector)) ||
          Boolean(element.querySelector(selector)),
        PROTECTED_SELECTOR,
      );
      invariant(
        !protectedMatch,
        `${entry.id}: masks cannot cover navigation, headings, primary actions, or signature design elements.`,
      );
      const box = await item.boundingBox();
      invariant(box, `${entry.id}: could not measure mask selector: ${mask.selector}`);
      totalArea += box.width * box.height;
      locators.push(item);
    }
  }
  const viewportArea = entry.viewport.width * entry.viewport.height;
  invariant(
    totalArea / viewportArea <= 0.05,
    `${entry.id}: masks may cover no more than 5% of the viewport.`,
  );
  return locators;
}

async function captureRoute(browser, baseURL, routePath, entry, mode) {
  const context = await browser.newContext({
    viewport: entry.viewport,
    deviceScaleFactor: 1,
    colorScheme: "light",
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "America/Los_Angeles",
  });
  const page = await context.newPage();
  try {
    if (entry.beforeNavigate) {
      await entry.beforeNavigate({ page, mode });
    }
    await page.goto(new URL(routePath, baseURL).toString(), {
      waitUntil: "networkidle",
    });
    await stablePage(page, entry);
    const masks = await maskLocators(page, entry);
    return await page.screenshot({
      animations: "disabled",
      caret: "hide",
      fullPage: entry.fullPage,
      mask: masks,
      maskColor: MASK_COLOR,
      scale: "css",
    });
  } finally {
    await context.close();
  }
}

function inspectPng(buffer, entry, label) {
  let png;
  try {
    png = PNG.sync.read(buffer);
  } catch {
    throw new Error(`${entry.id}: ${label} is not a readable PNG image.`);
  }
  invariant(
    png.width === entry.viewport.width,
    `${entry.id}: ${label} width is ${png.width}; expected ${entry.viewport.width}.`,
  );
  if (entry.fullPage) {
    invariant(
      png.height >= entry.viewport.height,
      `${entry.id}: ${label} height must be at least ${entry.viewport.height}.`,
    );
  } else {
    invariant(
      png.height === entry.viewport.height,
      `${entry.id}: ${label} height is ${png.height}; expected ${entry.viewport.height}.`,
    );
  }
  return png;
}

function comparePngBuffers(referenceBuffer, actualBuffer, pixelThreshold = DEFAULT_PIXEL_THRESHOLD) {
  const reference = PNG.sync.read(referenceBuffer);
  const actual = PNG.sync.read(actualBuffer);
  if (reference.width !== actual.width || reference.height !== actual.height) {
    return {
      dimensionsMatch: false,
      width: actual.width,
      height: actual.height,
      referenceWidth: reference.width,
      referenceHeight: reference.height,
      mismatchPixels: reference.width * reference.height,
      totalPixels: reference.width * reference.height,
      mismatchRatio: 1,
      diffBuffer: null,
    };
  }
  const diff = new PNG({ width: reference.width, height: reference.height });
  const mismatchPixels = pixelmatch(
    reference.data,
    actual.data,
    diff.data,
    reference.width,
    reference.height,
    { threshold: pixelThreshold, includeAA: false },
  );
  const totalPixels = reference.width * reference.height;
  return {
    dimensionsMatch: true,
    width: actual.width,
    height: actual.height,
    referenceWidth: reference.width,
    referenceHeight: reference.height,
    mismatchPixels,
    totalPixels,
    mismatchRatio: mismatchPixels / totalPixels,
    diffBuffer: PNG.sync.write(diff),
  };
}

function manifestPath(config) {
  return path.join(resolveProjectPath(config, config.referenceDir), "manifest.json");
}

async function readManifest(config) {
  const filePath = manifestPath(config);
  invariant(await pathExists(filePath), "Approved design manifest is missing. Run design:approve after Anthony chooses a direction.");
  const manifestBuffer = await readFile(filePath);
  const manifest = JSON.parse(manifestBuffer.toString("utf8"));
  Object.defineProperty(manifest, "__sha256", {
    value: sha256(manifestBuffer),
    enumerable: false,
  });
  invariant(manifest.version === MANIFEST_VERSION, "Approved design manifest version is unsupported.");
  invariant(
    manifest.direction?.id === config.direction.id,
    "The configured direction does not match the approved reference manifest.",
  );
  invariant(
    stableStringify(manifest.direction) ===
      stableStringify(cloneSerializable(config.direction)),
    "The configured approval record does not match the approved reference manifest.",
  );
  invariant(
    manifest.direction?.status === "approved",
    "The approved reference manifest is not marked approved.",
  );
  return manifest;
}

async function verifyReferenceIntegrity(config, manifest) {
  const expectedIds = config.cases.map((entry) => entry.id).sort();
  const manifestIds = manifest.cases.map((entry) => entry.id).sort();
  invariant(
    JSON.stringify(expectedIds) === JSON.stringify(manifestIds),
    "The configured fidelity cases do not match the approved manifest.",
  );

  const references = new Map();
  for (const manifestCase of manifest.cases) {
    const entry = config.cases.find((candidate) => candidate.id === manifestCase.id);
    invariant(entry, `Approved case is no longer configured: ${manifestCase.id}`);
    invariant(
      manifestCase.viewport.width === entry.viewport.width &&
        manifestCase.viewport.height === entry.viewport.height &&
        manifestCase.fullPage === entry.fullPage,
      `${entry.id}: viewport or capture mode changed after approval.`,
    );
    const currentContract = caseContract(entry);
    invariant(
      manifestCase.contractSha256 === currentContract.sha256,
      `${entry.id}: the approved implementation route, fixture, readiness rule, masks, or capture hook changed.`,
    );
    const referencePath = path.join(
      resolveProjectPath(config, config.referenceDir),
      safeRelativePath(manifestCase.referenceFile, `${entry.id}: referenceFile`),
    );
    invariant(await pathExists(referencePath), `${entry.id}: approved reference is missing.`);
    const buffer = await readFile(referencePath);
    invariant(
      sha256(buffer) === manifestCase.sha256,
      `${entry.id}: approved reference hash changed. Restore it or obtain approval for a material design revision.`,
    );
    inspectPng(buffer, entry, "approved reference");
    references.set(entry.id, { buffer, referencePath, manifestCase });
  }
  return references;
}

async function committedReferenceCommit(config, manifest) {
  let repositoryRoot;
  try {
    const result = await execFileAsync("git", [
      "-C",
      config.__configDir,
      "rev-parse",
      "--show-toplevel",
    ]);
    repositoryRoot = result.stdout.trim();
  } catch {
    throw new Error(
      "Design fidelity requires a Git repository so approved references are versioned.",
    );
  }
  const canonicalRepositoryRoot = await realpath(repositoryRoot);
  const canonicalConfigDirectory = await realpath(config.__configDir);
  invariant(
    canonicalRepositoryRoot === canonicalConfigDirectory,
    "design-fidelity.config.mjs must be stored at the project Git root.",
  );
  const trackedFiles = [
    manifestPath(config),
    ...manifest.cases.map((entry) =>
      path.join(
        resolveProjectPath(config, config.referenceDir),
        entry.referenceFile,
      ),
    ),
  ];
  const trackedPaths = await Promise.all(
    trackedFiles.map(async (filePath) =>
      path.relative(canonicalRepositoryRoot, await realpath(filePath)),
    ),
  );
  try {
    await execFileAsync("git", [
      "-C",
      repositoryRoot,
      "ls-files",
      "--error-unmatch",
      "--",
      ...trackedPaths,
    ]);
  } catch {
    throw new Error(
      "Approved references must be committed to Git before design:verify.",
    );
  }
  try {
    await execFileAsync("git", [
      "-C",
      repositoryRoot,
      "diff",
      "--quiet",
      "--",
      ...trackedPaths,
    ]);
    await execFileAsync("git", [
      "-C",
      repositoryRoot,
      "diff",
      "--cached",
      "--quiet",
      "--",
      ...trackedPaths,
    ]);
  } catch {
    throw new Error(
      "Approved references have uncommitted changes. Restore them or complete an explicitly approved reference revision.",
    );
  }
  const result = await execFileAsync("git", [
    "-C",
    repositoryRoot,
    "rev-parse",
    "HEAD",
  ]);
  return result.stdout.trim();
}

function caseContract(entry) {
  const value = {
    role: entry.role,
    target: cloneSerializable(entry.target),
    readySelector: entry.readySelector,
    masks: cloneSerializable(entry.masks),
    maxDiffPixelRatio: entry.maxDiffPixelRatio,
    beforeNavigate:
      typeof entry.beforeNavigate === "function"
        ? sha256(Buffer.from(entry.beforeNavigate.toString()))
        : null,
  };
  return {
    value,
    sha256: sha256(Buffer.from(stableStringify(value))),
  };
}

function outputDirectoryFor(config, targetBaseURL) {
  const configured = new URL(config.baseURL);
  const target = new URL(targetBaseURL);
  const key =
    configured.toString() === target.toString()
      ? "local"
      : `live-${`${target.hostname}${target.port ? `-${target.port}` : ""}`
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, "-")
          .replace(/^-+|-+$/g, "")}`;
  return path.join(resolveProjectPath(config, config.outputDir), key);
}

async function invalidatePriorResults(config, targetBaseURL) {
  const outputDirectory = outputDirectoryFor(config, targetBaseURL);
  await mkdir(outputDirectory, { recursive: true });
  await rm(path.join(outputDirectory, "results.json"), { force: true });
  await rm(path.join(outputDirectory, "report.html"), { force: true });
}

async function approveDesign(rawConfig, options = {}) {
  const config = normalizeConfig(rawConfig, options.configPath);
  validateOwnerApproval(config, options);
  const referenceDirectory = resolveProjectPath(config, config.referenceDir);
  const currentManifest = manifestPath(config);
  const existingManifest = (await pathExists(currentManifest))
    ? JSON.parse(await readFile(currentManifest, "utf8"))
    : null;
  invariant(
    options.replaceApprovedReference || !existingManifest,
    "Approved references already exist. Do not replace them to hide a mismatch. A material revision needs Anthony's approval and --replace-approved-reference.",
  );
  if (existingManifest && options.replaceApprovedReference) {
    invariant(
      config.direction.approvalRevision >
        Number(existingManifest.direction?.approvalRevision ?? 0),
      "Replacing approved references requires a higher approvalRevision after Anthony approves the material revision.",
    );
    invariant(
      config.direction.approvalNote.trim() !==
        String(existingManifest.direction?.approvalNote ?? "").trim(),
      "Replacing approved references requires a new approvalNote that records the material revision Anthony approved.",
    );
  }

  const routeCases = config.cases.filter((entry) => entry.source.type === "route");
  const captures = new Map();
  const captureRoutes = async () => {
    if (routeCases.length === 0) return;
    const browser = await chromium.launch();
    try {
      for (const entry of routeCases) {
        captures.set(
          entry.id,
          await captureRoute(browser, config.baseURL, entry.source.path, entry, "approve"),
        );
      }
    } finally {
      await browser.close();
    }
  };
  if (routeCases.length > 0) {
    await withWebServer(config, config.baseURL, captureRoutes);
  }

  for (const entry of config.cases.filter((candidate) => candidate.source.type === "file")) {
    const sourcePath = resolveProjectPath(config, entry.source.path);
    invariant(await pathExists(sourcePath), `${entry.id}: source file is missing.`);
    captures.set(entry.id, await readFile(sourcePath));
  }

  const stagedDirectory = path.join(
    resolveProjectPath(config, config.outputDir),
    `.approval-${Date.now()}`,
  );
  await mkdir(stagedDirectory, { recursive: true });
  const manifestCases = [];
  try {
    for (const entry of config.cases) {
      const buffer = captures.get(entry.id);
      inspectPng(buffer, entry, "approved capture");
      const referenceFile = `${entry.id}.png`;
      await writeFile(path.join(stagedDirectory, referenceFile), buffer);
      manifestCases.push({
        id: entry.id,
        role: entry.role,
        viewport: entry.viewport,
        fullPage: entry.fullPage,
        referenceFile,
        sha256: sha256(buffer),
        source: cloneSerializable(entry.source),
        maxDiffPixelRatio: entry.maxDiffPixelRatio,
        masks: cloneSerializable(entry.masks),
        contract: caseContract(entry).value,
        contractSha256: caseContract(entry).sha256,
      });
    }
    const manifest = {
      version: MANIFEST_VERSION,
      direction: cloneSerializable(config.direction),
      approvedAt: new Date().toISOString(),
      maxDiffPixelRatio: config.maxDiffPixelRatio,
      pixelThreshold: config.pixelThreshold,
      cases: manifestCases,
    };
    await writeFile(
      path.join(stagedDirectory, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    await mkdir(referenceDirectory, { recursive: true });
    for (const entry of manifestCases) {
      await copyFile(
        path.join(stagedDirectory, entry.referenceFile),
        path.join(referenceDirectory, entry.referenceFile),
      );
    }
    const temporaryManifest = `${currentManifest}.new`;
    await copyFile(path.join(stagedDirectory, "manifest.json"), temporaryManifest);
    await rename(temporaryManifest, currentManifest);
    await invalidatePriorResults(config, config.baseURL);
    return manifest;
  } finally {
    await rm(stagedDirectory, { recursive: true, force: true });
  }
}

async function verifyDesign(rawConfig, options = {}) {
  const config = normalizeConfig(rawConfig, options.configPath);
  const targetBaseURL = cleanBaseUrl(
    options.targetBaseURL ?? process.env.DESIGN_FIDELITY_TARGET_BASE_URL ?? config.baseURL,
    "target base URL",
  );
  await invalidatePriorResults(config, targetBaseURL);
  const manifest = await readManifest(config);
  const references = await verifyReferenceIntegrity(config, manifest);
  const referenceCommit = await committedReferenceCommit(config, manifest);
  const outputDirectory = outputDirectoryFor(config, targetBaseURL);
  await mkdir(outputDirectory, { recursive: true });

  const runCapture = async () => {
    const browser = await chromium.launch();
    const results = [];
    try {
      for (const entry of config.cases) {
        const reference = references.get(entry.id);
        const actualBuffer = await captureRoute(
          browser,
          targetBaseURL,
          entry.target.path,
          entry,
          "verify",
        );
        inspectPng(actualBuffer, entry, "implementation capture");
        const comparison = comparePngBuffers(
          reference.buffer,
          actualBuffer,
          config.pixelThreshold,
        );
        const actualFile = `${entry.id}-actual.png`;
        const diffFile = `${entry.id}-diff.png`;
        await writeFile(path.join(outputDirectory, actualFile), actualBuffer);
        if (comparison.diffBuffer) {
          await writeFile(path.join(outputDirectory, diffFile), comparison.diffBuffer);
        }
        results.push({
          id: entry.id,
          viewport: entry.viewport,
          referenceFile: reference.manifestCase.referenceFile,
          referencePath: reference.referencePath,
          actualFile,
          diffFile: comparison.diffBuffer ? diffFile : null,
          dimensionsMatch: comparison.dimensionsMatch,
          mismatchPixels: comparison.mismatchPixels,
          totalPixels: comparison.totalPixels,
          mismatchRatio: comparison.mismatchRatio,
          maxDiffPixelRatio: entry.maxDiffPixelRatio,
          pass:
            comparison.dimensionsMatch &&
            comparison.mismatchRatio <= entry.maxDiffPixelRatio,
          masks: cloneSerializable(entry.masks),
        });
      }
    } finally {
      await browser.close();
    }
    return results;
  };

  const results = await withWebServer(config, targetBaseURL, runCapture);
  const record = {
    version: 1,
    direction: cloneSerializable(config.direction),
    manifestSha256: manifest.__sha256,
    referenceCommit,
    verifiedAt: new Date().toISOString(),
    targetBaseURL,
    pass: results.every((entry) => entry.pass),
    cases: results,
  };
  const resultsPath = path.join(outputDirectory, "results.json");
  await writeFile(resultsPath, `${JSON.stringify(record, null, 2)}\n`);
  const reportPath = await writeReviewReport(config, manifest, record);
  return { ...record, resultsPath, reportPath };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function relativeImagePath(outputDirectory, filePath) {
  return path.relative(outputDirectory, filePath).split(path.sep).map(encodeURIComponent).join("/");
}

async function writeReviewReport(config, manifest, record) {
  const outputDirectory = outputDirectoryFor(config, record.targetBaseURL);
  const cards = record.cases
    .map((entry) => {
      const referenceUrl = relativeImagePath(outputDirectory, entry.referencePath);
      const actualUrl = encodeURIComponent(entry.actualFile);
      const diffUrl = entry.diffFile ? encodeURIComponent(entry.diffFile) : "";
      const percent = (entry.mismatchRatio * 100).toFixed(3);
      return `
        <article class="case ${entry.pass ? "pass" : "fail"}">
          <header>
            <div>
              <p class="eyebrow">${escapeHtml(entry.viewport.width)} × ${escapeHtml(entry.viewport.height)}</p>
              <h2>${escapeHtml(entry.id)}</h2>
            </div>
            <strong>${entry.pass ? "Pass" : "Fix before release"} · ${percent}% different</strong>
          </header>
          <div class="images">
            <figure><figcaption>Approved design</figcaption><img src="${referenceUrl}" alt="Approved design for ${escapeHtml(entry.id)}"></figure>
            <figure><figcaption>Real implementation</figcaption><img src="${actualUrl}" alt="Implementation capture for ${escapeHtml(entry.id)}"></figure>
            ${diffUrl ? `<figure><figcaption>Difference map</figcaption><img src="${diffUrl}" alt="Difference map for ${escapeHtml(entry.id)}"></figure>` : ""}
          </div>
          <p class="detail">Allowed: ${(entry.maxDiffPixelRatio * 100).toFixed(2)}%. Changed pixels: ${entry.mismatchPixels.toLocaleString()} of ${entry.totalPixels.toLocaleString()}.</p>
        </article>`;
    })
    .join("\n");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Design fidelity review · ${escapeHtml(manifest.direction.id)}</title>
  <style>
    :root { color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, sans-serif; color: #20242a; background: #f3f1ec; }
    * { box-sizing: border-box; }
    body { max-width: 1500px; padding: 32px 20px 80px; margin: auto; }
    h1, h2, p { margin-top: 0; }
    .summary { max-width: 760px; margin-bottom: 36px; }
    .summary strong { color: ${record.pass ? "#21623b" : "#9c2f24"}; }
    .case { padding: 22px; margin-top: 24px; background: white; border: 2px solid #d6d2c9; border-radius: 18px; }
    .case.pass { border-color: #8bb79b; }
    .case.fail { border-color: #d58b80; }
    .case > header { display: flex; align-items: start; justify-content: space-between; gap: 20px; }
    .case > header strong { color: #30363d; }
    .eyebrow { margin-bottom: 4px; color: #68717d; font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
    .images { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 18px; }
    figure { min-width: 0; margin: 0; }
    figcaption { margin-bottom: 8px; font-size: 13px; font-weight: 750; }
    img { display: block; width: 100%; height: auto; border: 1px solid #d8d8d5; background: #f8f8f6; }
    .detail { margin: 14px 0 0; color: #68717d; font-size: 13px; }
    @media (max-width: 760px) {
      .case > header { display: grid; }
      .images { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <main>
    <section class="summary">
      <p class="eyebrow">Permanent design-to-build fidelity gate</p>
      <h1>${escapeHtml(manifest.direction.id)}</h1>
      <p><strong>${record.pass ? "Every case passed." : "The implementation still differs from the approved design."}</strong> This report compares privacy-safe reference screens with the real rendered app at the same viewports.</p>
      <p>Verified ${escapeHtml(record.verifiedAt)} against ${escapeHtml(record.targetBaseURL)}.</p>
    </section>
    ${cards}
  </main>
</body>
</html>`;
  const reportPath = path.join(outputDirectory, "report.html");
  await writeFile(reportPath, html);
  return reportPath;
}

async function reviewDesign(rawConfig, options = {}) {
  const config = normalizeConfig(rawConfig, options.configPath);
  const manifest = await readManifest(config);
  await verifyReferenceIntegrity(config, manifest);
  const referenceCommit = await committedReferenceCommit(config, manifest);
  const targetBaseURL = cleanBaseUrl(
    options.targetBaseURL ?? process.env.DESIGN_FIDELITY_TARGET_BASE_URL ?? config.baseURL,
    "target base URL",
  );
  const outputDirectory = outputDirectoryFor(config, targetBaseURL);
  const resultsPath = path.join(outputDirectory, "results.json");
  invariant(
    await pathExists(resultsPath),
    "No fidelity results exist yet. Run design:verify before design:review.",
  );
  const record = JSON.parse(await readFile(resultsPath, "utf8"));
  invariant(
    record.direction?.id === manifest.direction.id,
    "The latest results belong to a different design direction.",
  );
  invariant(
    record.manifestSha256 === manifest.__sha256,
    "The latest results are stale because the approved manifest changed. Run design:verify again.",
  );
  invariant(
    record.referenceCommit === referenceCommit,
    "The latest results are stale because the approved reference commit changed. Run design:verify again.",
  );
  const reportPath = await writeReviewReport(config, manifest, record);
  return { record, reportPath };
}

async function loadConfig(configPath) {
  const absolutePath = path.resolve(configPath);
  invariant(await pathExists(absolutePath), `Config file not found: ${absolutePath}`);
  const imported = await import(`${pathToFileURL(absolutePath).href}?t=${Date.now()}`);
  return { config: imported.default, configPath: absolutePath };
}

function parseCli(argv) {
  const [mode, ...rest] = argv;
  const options = {
    mode,
    configPath: "design-fidelity.config.mjs",
    targetBaseURL: undefined,
    replaceApprovedReference: false,
  };
  for (let index = 0; index < rest.length; index += 1) {
    const value = rest[index];
    if (value === "--config") {
      options.configPath = rest[++index];
    } else if (value === "--target-base-url") {
      options.targetBaseURL = rest[++index];
    } else if (value === "--replace-approved-reference") {
      options.replaceApprovedReference = true;
    } else {
      throw new Error(`Unknown option: ${value}`);
    }
  }
  return options;
}

async function main() {
  const options = parseCli(process.argv.slice(2));
  invariant(
    ["approve", "verify", "review"].includes(options.mode),
    "Use: design-fidelity.mjs approve|verify|review [--config path] [--target-base-url URL]",
  );
  const loaded = await loadConfig(options.configPath);
  if (options.mode === "approve") {
    const manifest = await approveDesign(loaded.config, {
      configPath: loaded.configPath,
      replaceApprovedReference: options.replaceApprovedReference,
    });
    console.log(`Approved ${manifest.cases.length} design references for ${manifest.direction.id}.`);
  } else if (options.mode === "verify") {
    const result = await verifyDesign(loaded.config, {
      configPath: loaded.configPath,
      targetBaseURL: options.targetBaseURL,
    });
    for (const entry of result.cases) {
      console.log(
        `${entry.pass ? "PASS" : "FAIL"} ${entry.id}: ${(entry.mismatchRatio * 100).toFixed(3)}% different`,
      );
    }
    console.log(`Review report: ${result.reportPath}`);
    if (!result.pass) process.exitCode = 1;
  } else {
    const result = await reviewDesign(loaded.config, {
      configPath: loaded.configPath,
      targetBaseURL: options.targetBaseURL,
    });
    console.log(`Review report: ${result.reportPath}`);
  }
}

const invokedDirectly =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  main().catch((error) => {
    console.error(`Design fidelity failed: ${error.message}`);
    process.exitCode = 1;
  });
}

export {
  approveDesign,
  comparePngBuffers,
  normalizeConfig,
  reviewDesign,
  sha256,
  verifyDesign,
  verifyReferenceIntegrity,
};
