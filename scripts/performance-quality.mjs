#!/usr/bin/env node

import { spawn } from "node:child_process";
import { access, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

export const DEFAULT_PERFORMANCE_BUDGETS = Object.freeze({
  lcpP75Ms: 2500,
  inpP75Ms: 200,
  clsP75: 0.1,
  cachedTtfbP75Ms: 300,
  dynamicTtfbP95Ms: 800,
  primaryDataP75Ms: 1500,
  initialJavaScriptWarningBytes: 300 * 1024,
  initialTransferWarningBytes: 2 * 1024 * 1024,
  maxDuplicateInitialPrivateRequests: 0,
  maxPrivateWaterfallDepth: 1,
  loadP95Ms: 1200,
  maxLoadSlowdownRatio: 2,
});

const NETWORK_PROFILES = Object.freeze({
  desktop: null,
  "mobile-fast-4g": {
    latency: 150,
    downloadThroughput: 1_600_000 / 8,
    uploadThroughput: 750_000 / 8,
    connectionType: "cellular4g",
  },
});

function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanBaseUrl(value, field) {
  const url = new URL(value);
  invariant(["http:", "https:"].includes(url.protocol), `${field} must use HTTP or HTTPS.`);
  invariant(!url.username && !url.password, `${field} must not contain credentials.`);
  return url.toString();
}

function safeRelativePath(value, field) {
  invariant(typeof value === "string" && value.trim(), `${field} is required.`);
  invariant(!path.isAbsolute(value), `${field} must stay inside the project.`);
  const normalized = path.normalize(value);
  invariant(normalized !== ".." && !normalized.startsWith(`..${path.sep}`), `${field} must stay inside the project.`);
  return normalized;
}

function projectRoute(value, field) {
  invariant(
    typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\"),
    `${field} must be a same-project route beginning with one /.`,
  );
  return value;
}

function percentile(values, fraction) {
  invariant(values.length > 0, "Cannot calculate a percentile without samples.");
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
  return sorted[index];
}

function finite(value, field) {
  const number = Number(value);
  invariant(Number.isFinite(number) && number >= 0, `${field} must be a non-negative number.`);
  return number;
}

export function isPrivateRequestUrl(urlString, baseOrigin) {
  try {
    const url = new URL(urlString);
    return url.origin === baseOrigin && /^\/api\/(partner|worship|rooms)\//.test(url.pathname);
  } catch {
    return false;
  }
}

export function countDuplicateInitialPrivateRequests(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  const counts = new Map();
  let duplicates = 0;
  for (const entry of entries) {
    const key = `${entry?.method ?? ""} ${entry?.pathname ?? ""}${entry?.search ?? ""}`;
    const nextCount = (counts.get(key) ?? 0) + 1;
    counts.set(key, nextCount);
    if (nextCount > 1) duplicates += 1;
  }
  return duplicates;
}

export function privateWaterfallDepth(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  const sorted = [...entries].sort((a, b) => a.startMs - b.startMs);
  const depths = new Array(sorted.length).fill(1);
  let maxDepth = 0;
  for (let index = 0; index < sorted.length; index += 1) {
    let finishedDepth = 0;
    for (let prior = 0; prior < sorted.length; prior += 1) {
      if (index === prior) continue;
      if (sorted[prior].responseEndMs <= sorted[index].startMs) {
        finishedDepth = Math.max(finishedDepth, depths[prior]);
      }
    }
    const depth = finishedDepth > 0 ? 1 + finishedDepth : 1;
    depths[index] = depth;
    maxDepth = Math.max(maxDepth, depth);
  }
  return maxDepth;
}

function metricException(config, routeId, metric) {
  return config.approvedExceptions.find(
    (entry) => entry.routeId === routeId && entry.metric === metric,
  );
}

export function normalizePerformanceConfig(input, configPath = "performance-quality.config.mjs") {
  invariant(isObject(input), "The performance config must export an object.");
  const config = { ...input };
  config.__configPath = path.resolve(configPath);
  config.__configDir = path.dirname(config.__configPath);
  config.version ??= 1;
  invariant(config.version === 1, "Unsupported performance config version.");
  config.baseURL = cleanBaseUrl(config.baseURL, "baseURL");
  config.outputDir = safeRelativePath(
    config.outputDir ?? "test-results/performance-quality",
    "outputDir",
  );
  config.samples ??= 4;
  invariant(Number.isInteger(config.samples) && config.samples >= 4, "samples must be at least 4 so p75 evidence is meaningful.");
  config.budgets = { ...DEFAULT_PERFORMANCE_BUDGETS, ...(config.budgets ?? {}) };
  for (const [field, value] of Object.entries(config.budgets)) finite(value, `budgets.${field}`);
  invariant(Array.isArray(config.routes) && config.routes.length > 0, "At least one performance route is required.");
  config.routes = config.routes.map((route, index) => {
    invariant(isObject(route), `routes[${index}] must be an object.`);
    invariant(
      typeof route.id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(route.id),
      `routes[${index}].id must use lowercase letters, numbers, and hyphens.`,
    );
    invariant(["public-cached", "dynamic"].includes(route.kind), `${route.id}: kind must be public-cached or dynamic.`);
    const normalized = {
      ...route,
      path: projectRoute(route.path, `${route.id}: path`),
      readySelector: route.readySelector ?? "body",
      primaryDataSelector: route.primaryDataSelector ?? route.readySelector ?? "body",
      viewport: route.viewport ?? { width: 390, height: 844 },
      measureINP: route.measureINP !== false,
      testRepeatVisit: route.testRepeatVisit !== false,
      networkProfile:
        route.networkProfile ??
        (route.viewport?.width <= 480 ? "mobile-fast-4g" : "desktop"),
    };
    invariant(
      Object.hasOwn(NETWORK_PROFILES, normalized.networkProfile),
      `${route.id}: networkProfile must be desktop or mobile-fast-4g.`,
    );
    invariant(
      normalized.testRepeatVisit === true,
      `${route.id}: repeat-visit testing is required.`,
    );
    invariant(
      Number.isInteger(normalized.viewport.width) &&
        Number.isInteger(normalized.viewport.height) &&
        normalized.viewport.width >= 320 &&
        normalized.viewport.height >= 480,
      `${route.id}: viewport must use integer dimensions of at least 320 × 480.`,
    );
    if (normalized.measureINP) {
      invariant(
        typeof normalized.primaryActionSelector === "string" &&
          normalized.primaryActionSelector.trim(),
        `${route.id}: primaryActionSelector is required when INP is measured.`,
      );
    }
    if (normalized.beforeNavigate !== undefined) {
      invariant(typeof normalized.beforeNavigate === "function", `${route.id}: beforeNavigate must be a function.`);
    }
    return normalized;
  });
  invariant(
    new Set(config.routes.map((route) => route.id)).size === config.routes.length,
    "Every performance route id must be unique.",
  );
  config.approvedExceptions ??= [];
  invariant(Array.isArray(config.approvedExceptions), "approvedExceptions must be an array.");
  config.approvedExceptions = config.approvedExceptions.map((entry, index) => {
    invariant(isObject(entry), `approvedExceptions[${index}] must be an object.`);
    invariant(
      ["initialJavaScriptBytes", "initialTransferBytes"].includes(entry.metric),
      "Only initial JavaScript and transfer-size warnings may use approved exceptions.",
    );
    invariant(config.routes.some((route) => route.id === entry.routeId), `${entry.routeId}: exception route is not configured.`);
    invariant(typeof entry.reason === "string" && entry.reason.trim().length >= 20, `${entry.routeId}: exception needs a specific reason.`);
    invariant(entry.approvedBy === "Anthony", `${entry.routeId}: a size exception must be approved by Anthony.`);
    return { ...entry, reason: entry.reason.trim() };
  });
  invariant(isObject(config.loadTest), "loadTest is required.");
  config.loadTest = {
    path: projectRoute(config.loadTest.path, "loadTest.path"),
    concurrentUsers: Number(config.loadTest.concurrentUsers ?? 50),
    timeoutMs: Number(config.loadTest.timeoutMs ?? 15_000),
    beforeRequest: config.loadTest.beforeRequest,
  };
  invariant(
    Number.isInteger(config.loadTest.concurrentUsers) && config.loadTest.concurrentUsers >= 50,
    "loadTest.concurrentUsers must be at least 50.",
  );
  if (config.loadTest.beforeRequest !== undefined) {
    invariant(typeof config.loadTest.beforeRequest === "function", "loadTest.beforeRequest must be a function.");
  }
  invariant(isObject(config.coldStart), "coldStart evidence is required.");
  invariant(
    ["measured-samples", "provider-monitoring", "not-applicable-static"].includes(config.coldStart.strategy),
    "coldStart.strategy must be measured-samples, provider-monitoring, or not-applicable-static.",
  );
  invariant(
    typeof config.coldStart.evidence === "string" && config.coldStart.evidence.trim().length >= 20,
    "coldStart.evidence must explain how cold-start behavior is checked.",
  );
  config.coldStart = {
    ...config.coldStart,
    maxMs: Number(config.coldStart.maxMs ?? 1500),
  };
  if (config.coldStart.strategy !== "not-applicable-static") {
    invariant(
      /^\d{4}-\d{2}-\d{2}$/.test(config.coldStart.measuredOn) &&
        !Number.isNaN(Date.parse(`${config.coldStart.measuredOn}T00:00:00Z`)),
      "coldStart.measuredOn must be a real YYYY-MM-DD measurement date.",
    );
    config.coldStart.evidenceFile = safeRelativePath(
      config.coldStart.evidenceFile,
      "coldStart.evidenceFile",
    );
    config.coldStart.__evidencePath = path.resolve(
      config.__configDir,
      config.coldStart.evidenceFile,
    );
    if (config.coldStart.strategy === "provider-monitoring") {
      config.coldStart.observedP95Ms = finite(
        config.coldStart.observedP95Ms,
        "coldStart.observedP95Ms",
      );
    }
  }
  if (config.webServer !== undefined) {
    invariant(isObject(config.webServer), "webServer must be an object.");
    invariant(typeof config.webServer.command === "string" && config.webServer.command.trim(), "webServer.command is required.");
    config.webServer = {
      buildCommand: config.webServer.buildCommand,
      command: config.webServer.command,
      url: cleanBaseUrl(config.webServer.url ?? config.baseURL, "webServer.url"),
      cwd: config.webServer.cwd
        ? path.resolve(config.__configDir, safeRelativePath(config.webServer.cwd, "webServer.cwd"))
        : config.__configDir,
      timeoutMs: Number(config.webServer.timeoutMs ?? 120_000),
      quiet: Boolean(config.webServer.quiet),
    };
    invariant(
      typeof config.webServer.buildCommand === "string" &&
        config.webServer.buildCommand.trim() &&
        !/\bdev\b/.test(config.webServer.buildCommand),
      "webServer.buildCommand is required and must build a production artifact.",
    );
    invariant(
      !/\bdev\b/.test(config.webServer.command),
      "webServer.command must serve the production build rather than a development server.",
    );
  }
  return config;
}

function checkResult(checks, routeId, metric, actual, limit, comparison = "<=", exception = null) {
  const meets = comparison === "<=" ? actual <= limit : actual >= limit;
  checks.push({
    routeId,
    metric,
    actual,
    limit,
    comparison,
    pass: meets || Boolean(exception),
    exception: exception?.reason ?? null,
  });
}

export function evaluatePerformance(rawMeasurements, rawConfig) {
  const config = rawConfig.__configDir
    ? rawConfig
    : normalizePerformanceConfig(rawConfig, rawConfig.__configPath);
  invariant(isObject(rawMeasurements), "Performance measurements must be an object.");
  invariant(Array.isArray(rawMeasurements.routes), "Performance route measurements are required.");
  const checks = [];
  const routeResults = [];
  for (const route of config.routes) {
    const measured = rawMeasurements.routes.find((entry) => entry.id === route.id);
    invariant(measured, `${route.id}: measurements are missing.`);
    invariant(
      Array.isArray(measured.samples) && measured.samples.length >= config.samples,
      `${route.id}: at least ${config.samples} samples are required.`,
    );
    invariant(
      Array.isArray(measured.repeatSamples) &&
        measured.repeatSamples.length >= config.samples,
      `${route.id}: at least ${config.samples} repeat-visit samples are required.`,
    );
    const summary = {
      id: route.id,
      kind: route.kind,
      networkProfile: route.networkProfile,
      lcpP75Ms: percentile(measured.samples.map((sample) => finite(sample.lcpMs, `${route.id}.lcpMs`)), 0.75),
      inpP75Ms: percentile(measured.samples.map((sample) => finite(sample.inpMs, `${route.id}.inpMs`)), 0.75),
      clsP75: percentile(measured.samples.map((sample) => finite(sample.cls, `${route.id}.cls`)), 0.75),
      ttfbMs: percentile(
        measured.samples.map((sample) => finite(sample.ttfbMs, `${route.id}.ttfbMs`)),
        route.kind === "public-cached" ? 0.75 : 0.95,
      ),
      primaryDataP75Ms: percentile(
        measured.samples.map((sample) => finite(sample.primaryDataMs, `${route.id}.primaryDataMs`)),
        0.75,
      ),
      initialJavaScriptBytes: Math.max(
        ...measured.samples.map((sample) => finite(sample.initialJavaScriptBytes, `${route.id}.initialJavaScriptBytes`)),
      ),
      initialTransferBytes: Math.max(
        ...measured.samples.map((sample) => finite(sample.initialTransferBytes, `${route.id}.initialTransferBytes`)),
      ),
      duplicateInitialPrivateRequests: Math.max(
        ...measured.samples.map((sample) => finite(sample.duplicateInitialPrivateRequests ?? 0, `${route.id}.duplicateInitialPrivateRequests`)),
      ),
      privateWaterfallDepth: Math.max(
        ...measured.samples.map((sample) => finite(sample.privateWaterfallDepth ?? 0, `${route.id}.privateWaterfallDepth`)),
      ),
      repeatVisit: {
        lcpP75Ms: percentile(
          measured.repeatSamples.map((sample) => finite(sample.lcpMs, `${route.id}.repeat.lcpMs`)),
          0.75,
        ),
        inpP75Ms: percentile(
          measured.repeatSamples.map((sample) => finite(sample.inpMs, `${route.id}.repeat.inpMs`)),
          0.75,
        ),
        clsP75: percentile(
          measured.repeatSamples.map((sample) => finite(sample.cls, `${route.id}.repeat.cls`)),
          0.75,
        ),
        ttfbMs: percentile(
          measured.repeatSamples.map((sample) => finite(sample.ttfbMs, `${route.id}.repeat.ttfbMs`)),
          route.kind === "public-cached" ? 0.75 : 0.95,
        ),
        primaryDataP75Ms: percentile(
          measured.repeatSamples.map((sample) => finite(sample.primaryDataMs, `${route.id}.repeat.primaryDataMs`)),
          0.75,
        ),
      },
    };
    checkResult(checks, route.id, "lcpP75Ms", summary.lcpP75Ms, config.budgets.lcpP75Ms);
    checkResult(checks, route.id, "inpP75Ms", summary.inpP75Ms, config.budgets.inpP75Ms);
    checkResult(checks, route.id, "clsP75", summary.clsP75, config.budgets.clsP75);
    checkResult(
      checks,
      route.id,
      route.kind === "public-cached" ? "cachedTtfbP75Ms" : "dynamicTtfbP95Ms",
      summary.ttfbMs,
      route.kind === "public-cached"
        ? config.budgets.cachedTtfbP75Ms
        : config.budgets.dynamicTtfbP95Ms,
    );
    checkResult(
      checks,
      route.id,
      "primaryDataP75Ms",
      summary.primaryDataP75Ms,
      config.budgets.primaryDataP75Ms,
    );
    checkResult(
      checks,
      route.id,
      "initialJavaScriptBytes",
      summary.initialJavaScriptBytes,
      config.budgets.initialJavaScriptWarningBytes,
      "<=",
      metricException(config, route.id, "initialJavaScriptBytes"),
    );
    checkResult(
      checks,
      route.id,
      "initialTransferBytes",
      summary.initialTransferBytes,
      config.budgets.initialTransferWarningBytes,
      "<=",
      metricException(config, route.id, "initialTransferBytes"),
    );
    checkResult(
      checks,
      route.id,
      "duplicateInitialPrivateRequests",
      summary.duplicateInitialPrivateRequests,
      config.budgets.maxDuplicateInitialPrivateRequests,
    );
    checkResult(
      checks,
      route.id,
      "privateWaterfallDepth",
      summary.privateWaterfallDepth,
      config.budgets.maxPrivateWaterfallDepth,
    );
    checkResult(checks, route.id, "repeatLcpP75Ms", summary.repeatVisit.lcpP75Ms, config.budgets.lcpP75Ms);
    checkResult(checks, route.id, "repeatInpP75Ms", summary.repeatVisit.inpP75Ms, config.budgets.inpP75Ms);
    checkResult(checks, route.id, "repeatClsP75", summary.repeatVisit.clsP75, config.budgets.clsP75);
    checkResult(
      checks,
      route.id,
      route.kind === "public-cached" ? "repeatCachedTtfbP75Ms" : "repeatDynamicTtfbP95Ms",
      summary.repeatVisit.ttfbMs,
      route.kind === "public-cached"
        ? config.budgets.cachedTtfbP75Ms
        : config.budgets.dynamicTtfbP95Ms,
    );
    checkResult(
      checks,
      route.id,
      "repeatPrimaryDataP75Ms",
      summary.repeatVisit.primaryDataP75Ms,
      config.budgets.primaryDataP75Ms,
    );
    routeResults.push(summary);
  }
  invariant(isObject(rawMeasurements.load), "Representative load measurements are required.");
  const load = {
    concurrentUsers: finite(rawMeasurements.load.concurrentUsers, "load.concurrentUsers"),
    errorCount: finite(rawMeasurements.load.errorCount, "load.errorCount"),
    p95Ms: finite(rawMeasurements.load.p95Ms, "load.p95Ms"),
    baselineP95Ms: finite(rawMeasurements.load.baselineP95Ms, "load.baselineP95Ms"),
  };
  invariant(
    load.concurrentUsers >= config.loadTest.concurrentUsers,
    `Load evidence must include at least ${config.loadTest.concurrentUsers} concurrent users.`,
  );
  const slowdownRatio = load.baselineP95Ms === 0 ? 1 : load.p95Ms / load.baselineP95Ms;
  checkResult(checks, "load", "errorCount", load.errorCount, 0);
  checkResult(checks, "load", "loadP95Ms", load.p95Ms, config.budgets.loadP95Ms);
  checkResult(checks, "load", "slowdownRatio", slowdownRatio, config.budgets.maxLoadSlowdownRatio);
  if (config.coldStart.strategy === "measured-samples") {
    invariant(
      Array.isArray(rawMeasurements.coldStartSamplesMs) &&
        rawMeasurements.coldStartSamplesMs.length >= 4,
      "Measured cold-start evidence requires at least four genuinely cold samples.",
    );
    const coldP95 = percentile(
      rawMeasurements.coldStartSamplesMs.map((value) => finite(value, "coldStartSamplesMs")),
      0.95,
    );
    checkResult(checks, "cold-start", "coldStartP95Ms", coldP95, config.coldStart.maxMs);
  } else if (config.coldStart.strategy === "provider-monitoring") {
    checkResult(
      checks,
      "cold-start",
      "coldStartP95Ms",
      config.coldStart.observedP95Ms,
      config.coldStart.maxMs,
    );
  }
  return {
    version: 1,
    measuredAt: rawMeasurements.measuredAt ?? new Date().toISOString(),
    pass: checks.every((check) => check.pass),
    routes: routeResults,
    load: { ...load, slowdownRatio },
    coldStart: {
      strategy: config.coldStart.strategy,
      evidence: config.coldStart.evidence,
      measuredOn: config.coldStart.measuredOn ?? null,
      evidenceFile: config.coldStart.evidenceFile ?? null,
      samplesMs: rawMeasurements.coldStartSamplesMs ?? [],
    },
    checks,
  };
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
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") child.kill("SIGTERM");
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}

async function runCheckedCommand(command, cwd, quiet) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, {
      cwd,
      env: process.env,
      shell: true,
      stdio: quiet ? "ignore" : "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(
        `Production build failed${signal ? ` with signal ${signal}` : ` with code ${code}`}.`,
      ));
    });
  });
}

async function withWebServer(config, targetBaseURL, callback) {
  if (await fetchReady(targetBaseURL)) {
    invariant(
      targetBaseURL !== config.baseURL || !config.webServer,
      "The configured local performance URL is already running. Stop it so performance:verify can build and start the production artifact itself.",
    );
    return callback();
  }
  invariant(
    targetBaseURL === config.baseURL && config.webServer,
    "The target is unavailable and no matching local web server is configured.",
  );
  await runCheckedCommand(
    config.webServer.buildCommand,
    config.webServer.cwd,
    config.webServer.quiet,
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
      if (child.exitCode !== null) throw new Error(`The performance web server exited with code ${child.exitCode}.`);
      if (await fetchReady(config.webServer.url)) return await callback();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("The performance web server did not become ready in time.");
  } finally {
    await stopServer(child);
  }
}

async function measureRoute(browser, baseURL, route, sampleIndex) {
  const context = await browser.newContext({
    viewport: route.viewport,
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "America/Los_Angeles",
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  try {
    const network = NETWORK_PROFILES[route.networkProfile];
    if (network) {
      const session = await context.newCDPSession(page);
      await session.send("Network.enable");
      await session.send("Network.emulateNetworkConditions", {
        offline: false,
        ...network,
      });
    }
    await page.addInitScript(() => {
      window.__performanceQuality = { lcp: 0, cls: 0, inp: 0 };
      try {
        new PerformanceObserver((list) => {
          const entries = list.getEntries();
          window.__performanceQuality.lcp = entries.at(-1)?.startTime ?? window.__performanceQuality.lcp;
        }).observe({ type: "largest-contentful-paint", buffered: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) window.__performanceQuality.cls += entry.value;
          }
        }).observe({ type: "layout-shift", buffered: true });
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            window.__performanceQuality.inp = Math.max(window.__performanceQuality.inp, entry.duration ?? 0);
          }
        }).observe({ type: "event", buffered: true, durationThreshold: 16 });
      } catch {
        // Missing observer support fails later through absent metrics rather than hiding the result.
      }
    });
    if (route.beforeNavigate) {
      await route.beforeNavigate({ page, sampleIndex, baseURL });
    }
    const captureVisit = async ({ collectPrivateMetrics = false } = {}) => {
      const url = new URL(route.path, baseURL);
      url.searchParams.set("__performance_sample", String(sampleIndex));
      await page.goto(url.toString(), { waitUntil: "networkidle" });
      await page.locator(route.readySelector).first().waitFor({ state: "visible" });
      await page.locator(route.primaryDataSelector).first().waitFor({ state: "visible" });
      const primaryDataMs = await page.evaluate(
        (selector) => {
          const element = document.querySelector(selector);
          if (!element) throw new Error(`Primary data selector not found: ${selector}`);
          return performance.now();
        },
        route.primaryDataSelector,
      );
      if (route.measureINP) {
        await page.locator(route.primaryActionSelector).first().click();
        await page.waitForTimeout(250);
      }
      const visit = await page.evaluate(
        ({ primaryDataMs: measuredPrimaryData, collectPrivateMetrics }) => {
          const isPrivateRequestUrl = (urlString, baseOrigin) => {
            try {
              const requestUrl = new URL(urlString);
              return requestUrl.origin === baseOrigin && /^\/api\/(partner|worship|rooms)\//.test(requestUrl.pathname);
            } catch {
              return false;
            }
          };
        const navigation = performance.getEntriesByType("navigation")[0];
        const resources = performance.getEntriesByType("resource");
        const transfer = [navigation, ...resources].reduce(
          (sum, entry) => sum + Number(entry?.transferSize ?? 0),
          0,
        );
        const privateResourceRequests = collectPrivateMetrics
          ? resources
              .filter((entry) => isPrivateRequestUrl(entry.name, location.origin))
              .map((entry) => {
                const requestUrl = new URL(entry.name);
                return {
                  method: "GET", // Resource Timing does not expose method, so record GET.
                  pathname: requestUrl.pathname,
                  search: requestUrl.search,
                  startMs: entry.startTime,
                  responseEndMs: entry.responseEnd,
                };
              })
          : [];
        const scripts = resources
          .filter((entry) => entry.initiatorType === "script")
          .reduce((sum, entry) => sum + Number(entry.transferSize ?? 0), 0);
        return {
          lcpMs: Number(window.__performanceQuality?.lcp ?? 0),
          inpMs: Number(window.__performanceQuality?.inp ?? 0),
          cls: Number(window.__performanceQuality?.cls ?? 0),
          ttfbMs: Number(navigation?.responseStart ?? 0) - Number(navigation?.requestStart ?? 0),
          primaryDataMs: measuredPrimaryData,
          initialJavaScriptBytes: scripts,
          initialTransferBytes: transfer,
          privateResourceRequests,
        };
      }, { primaryDataMs, collectPrivateMetrics });
      if (!collectPrivateMetrics) return visit;
      const { privateResourceRequests = [], ...sample } = visit;
      return {
        ...sample,
        duplicateInitialPrivateRequests: countDuplicateInitialPrivateRequests(privateResourceRequests),
        privateWaterfallDepth: privateWaterfallDepth(privateResourceRequests),
      };
    };
    const first = await captureVisit({ collectPrivateMetrics: true });
    const repeat = await captureVisit();
    return { first, repeat };
  } finally {
    await context.close();
  }
}

async function timedFetch(url, timeoutMs, init) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = performance.now();
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    await response.arrayBuffer();
    return { ok: response.ok, status: response.status, durationMs: performance.now() - started };
  } catch {
    return { ok: false, status: 0, durationMs: performance.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

async function measureLoad(config, baseURL) {
  const target = new URL(config.loadTest.path, baseURL).toString();
  const init = config.loadTest.beforeRequest
    ? await config.loadTest.beforeRequest()
    : undefined;
  const baselineSamples = [];
  for (let index = 0; index < 5; index += 1) {
    baselineSamples.push(await timedFetch(target, config.loadTest.timeoutMs, init));
  }
  const requests = Array.from({ length: config.loadTest.concurrentUsers }, () =>
    timedFetch(target, config.loadTest.timeoutMs, init),
  );
  const results = await Promise.all(requests);
  return {
    concurrentUsers: config.loadTest.concurrentUsers,
    errorCount: results.filter((result) => !result.ok || result.status >= 500).length,
    p95Ms: percentile(results.map((result) => result.durationMs), 0.95),
    baselineP95Ms: percentile(baselineSamples.map((result) => result.durationMs), 0.95),
  };
}

async function collectMeasurements(config, targetBaseURL) {
  const browser = await chromium.launch();
  try {
    const routes = [];
    for (const route of config.routes) {
      const samples = [];
      const repeatSamples = [];
      for (let index = 0; index < config.samples; index += 1) {
        const measurement = await measureRoute(browser, targetBaseURL, route, index + 1);
        samples.push(measurement.first);
        repeatSamples.push(measurement.repeat);
      }
      routes.push({ id: route.id, samples, repeatSamples });
    }
    return {
      measuredAt: new Date().toISOString(),
      routes,
      load: await measureLoad(config, targetBaseURL),
      coldStartSamplesMs: [],
    };
  } finally {
    await browser.close();
  }
}

function renderReport(record, targetBaseURL) {
  const rows = record.checks
    .map((check) => `| ${check.routeId} | ${check.metric} | ${Number(check.actual).toFixed(2)} | ${check.comparison} ${Number(check.limit).toFixed(2)} | ${check.pass ? "Pass" : "Fail"}${check.exception ? ` — approved: ${check.exception}` : ""} |`)
    .join("\n");
  return `# Performance Quality Report

- **Result:** ${record.pass ? "Pass" : "Fix before completion"}
- **Measured:** ${record.measuredAt}
- **Target:** ${targetBaseURL}
- **Cold-start strategy:** ${record.coldStart.strategy}
- **Cold-start evidence:** ${record.coldStart.evidence}
- **Cold-start measured on:** ${record.coldStart.measuredOn ?? "Not applicable"}
- **Cold-start evidence file:** ${record.coldStart.evidenceFile ?? "Not applicable"}

| Route | Metric | Actual | Limit | Result |
| --- | --- | ---: | ---: | --- |
${rows}

## Representative load

- **Concurrent users:** ${record.load.concurrentUsers}
- **Errors / 5xx:** ${record.load.errorCount}
- **p95 response:** ${record.load.p95Ms.toFixed(2)} ms
- **Baseline p95:** ${record.load.baselineP95Ms.toFixed(2)} ms
- **Slowdown ratio:** ${record.load.slowdownRatio.toFixed(2)}

This development measurement supports, but does not replace, field Core Web Vitals and provider monitoring from real production use.
`;
}

async function loadConfig(configPath) {
  const absolute = path.resolve(configPath);
  invariant(await pathExists(absolute), `Config file not found: ${absolute}`);
  const imported = await import(`${pathToFileURL(absolute).href}?t=${Date.now()}`);
  return normalizePerformanceConfig(imported.default, absolute);
}

function parseCli(argv) {
  const options = {
    configPath: "performance-quality.config.mjs",
    targetBaseURL: undefined,
    measurementsPath: undefined,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--config") options.configPath = argv[++index];
    else if (value === "--target-base-url") options.targetBaseURL = argv[++index];
    else if (value === "--measurements") options.measurementsPath = argv[++index];
    else throw new Error(`Unknown option: ${value}`);
  }
  return options;
}

async function main() {
  const options = parseCli(process.argv.slice(2));
  const config = await loadConfig(options.configPath);
  const targetBaseURL = cleanBaseUrl(
    options.targetBaseURL ?? process.env.PERFORMANCE_QUALITY_TARGET_BASE_URL ?? config.baseURL,
    "target base URL",
  );
  const run = async () => {
    if (config.coldStart.__evidencePath) {
      invariant(
        await pathExists(config.coldStart.__evidencePath),
        `Cold-start evidence file not found: ${config.coldStart.__evidencePath}`,
      );
    }
    const measurements = options.measurementsPath
      ? JSON.parse(await readFile(options.measurementsPath, "utf8"))
      : await collectMeasurements(config, targetBaseURL);
    const record = evaluatePerformance(measurements, config);
    const outputDirectory = path.resolve(config.__configDir, config.outputDir);
    await mkdir(outputDirectory, { recursive: true });
    await rm(path.join(outputDirectory, "results.json"), { force: true });
    await rm(path.join(outputDirectory, "report.md"), { force: true });
    await writeFile(
      path.join(outputDirectory, "results.json"),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    await writeFile(
      path.join(outputDirectory, "report.md"),
      renderReport(record, targetBaseURL),
    );
    process.stdout.write(`${record.pass ? "PASS" : "FAIL"}: ${path.join(outputDirectory, "report.md")}\n`);
    if (!record.pass) process.exitCode = 1;
  };
  if (options.measurementsPath) await run();
  else await withWebServer(config, targetBaseURL, run);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
