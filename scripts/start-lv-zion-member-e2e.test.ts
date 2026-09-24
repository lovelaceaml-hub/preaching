import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, afterEach } from "vitest";
import {
  childExitCode,
  allocateLoopbackPort,
  createMemberE2EChildEnvironment,
  E2E_BOUNDARY_PATH,
  runLVZionE2ELauncher,
  spawnOwnedProcess,
  terminateOwnedChild,
  validateMemberE2EChildEnvironment,
  validateMemberE2EEnvironment,
} from "./start-lv-zion-member-e2e.mjs";

const launcher = path.join(process.cwd(), "scripts", "start-lv-zion-member-e2e.mjs");

// Fixture pids spawned by the current test, whether directly or written to
// PID marker files by harness processes. afterEach drains this set via
// SIGKILL so a failing or timing-out test cannot leave orphans running.
const fixturePids = new Set<number>();

// Every fixture pid ever tracked across the whole file. Unlike fixturePids
// this is never cleared, so the leak-guard test at the end of the file can
// confirm nothing survived, not just whatever the most recent test spawned.
const everTrackedPids = new Set<number>();

function trackFixturePid(pid: number | undefined): void {
  if (typeof pid !== "number" || pid <= 0) return;
  fixturePids.add(pid);
  everTrackedPids.add(pid);
}

// Best-effort: read a pid (or a JSON object of pids) written by a fixture
// process into a marker file, and track whatever is found. Used as a safety
// sweep in `finally` blocks so a pid never gets missed because an assertion
// threw before the normal tracking point ran.
function trackPidsFromMarkerFile(filePath: string): void {
  if (!existsSync(filePath)) return;
  try {
    const raw = readFileSync(filePath, "utf8").trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed === "number") {
        trackFixturePid(parsed);
        return;
      }
      if (parsed && typeof parsed === "object") {
        for (const value of Object.values(parsed as Record<string, unknown>)) {
          if (typeof value === "number") trackFixturePid(value);
        }
        return;
      }
    } catch {
      // Not JSON: fall through to plain-number parsing below.
    }
    const pid = Number(raw);
    if (Number.isFinite(pid)) trackFixturePid(pid);
  } catch {
    // Marker file may have been removed concurrently; nothing to track.
  }
}

function isProcessAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function killFixturePid(pid: number): Promise<void> {
  if (!isProcessAlive(pid)) return;
  try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ }
  const deadline = Date.now() + 10_000;
  while (isProcessAlive(pid) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function drainFixturePids(): Promise<void> {
  const pids = [...fixturePids];
  fixturePids.clear();
  await Promise.all(pids.map(killFixturePid));
}

function validate(environment: NodeJS.ProcessEnv): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [launcher, "--validate-only"], {
      cwd: process.cwd(),
      env: environment as NodeJS.ProcessEnv,
      stdio: "pipe",
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code: number | null) => resolve({ code, output }));
  });
}

function safeEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    LV_ZION_TEST_MODE: "true",
    LV_ZION_TEST_PORT: "3218",
    LV_ZION_TEST_TARGET_HOST: "http://127.0.0.1:3218",
  };
}

function listenForeignResponder(port: string): Promise<import("node:http").Server> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("LV_ZION_E2E_BOUNDARY_ATTESTED pid=fictional-foreign nonce=fictional\n");
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(port), "127.0.0.1", () => resolve(server));
  });
}

function waitForOutput(
  child: import("node:child_process").ChildProcess,
  expected: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = "";
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("exit", onExit);
      callback();
    };
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes(expected)) finish(() => resolve());
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => finish(() => reject(
      new Error(`Fixture exited before ${expected}: ${signal ?? code ?? "unknown"}.`),
    ));
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", onExit);
  });
}

function waitForFile(filePath: string, timeoutMs = 5_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      if (existsSync(filePath)) {
        resolve();
        return;
      }
      if (Date.now() >= deadline) {
        reject(new Error(`Fixture did not create ${path.basename(filePath)}.`));
        return;
      }
      setImmediate(check);
    };
    check();
  });
}

function waitForMarkerCount(filePath: string, minimum: number, timeoutMs = 5_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      const count = Number(existsSync(filePath) ? readFileSync(filePath, "utf8") : "0");
      if (Number.isFinite(count) && count >= minimum) {
        resolve();
        return;
      }
      if (Date.now() >= deadline) {
        reject(new Error(`Fixture did not reach marker count ${minimum}: ${path.basename(filePath)}.`));
        return;
      }
      setImmediate(check);
    };
    check();
  });
}

function waitForChildExit(
  child: import("node:child_process").ChildProcess,
  timeoutMs = 10_000,
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Fixture did not exit.")), timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

async function runExternalShutdownRebindScenario(
  scenario: "SIGINT" | "SIGTERM" | "runner-error" | "inner-error",
): Promise<void> {
  const temporaryRoot = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-"));
  const publicPort = await allocateLoopbackPort();
  const ownedReadyMarker = path.join(temporaryRoot, "owned-listener-ready.marker");
  const requesterStartedMarker = path.join(temporaryRoot, "requester-started.marker");
  const ownedRequestMarker = path.join(temporaryRoot, "owned-request.marker");
  const foreignReadyMarker = path.join(temporaryRoot, "foreign-rebind-ready.marker");
  const foreignWaitingMarker = path.join(temporaryRoot, "foreign-rebind-waiting.marker");
  const foreignBusyMarker = path.join(temporaryRoot, "foreign-rebind-busy.marker");
  const foreignRequestMarker = path.join(temporaryRoot, "foreign-rebind-request.marker");
  const triggerMarker = path.join(temporaryRoot, "trigger-shutdown.marker");
  const launcherScript = path.join(temporaryRoot, "shutdown-rebind-harness.mjs");
  const boundaryPidMarker = path.join(temporaryRoot, "boundary-pid.marker");
  const innerPidsMarker = path.join(temporaryRoot, "inner-pids.marker");
  let foreignChild: import("node:child_process").ChildProcess | null = null;
  let harnessChild: import("node:child_process").ChildProcess | null = null;
  try {
    const launcherModule = pathToFileURL(path.join(process.cwd(), "scripts", "start-lv-zion-member-e2e.mjs")).href;
    // Self-exit timer keeps the process alive for the event loop (not unref'd) but
    // guarantees it exits within 120 seconds even if never signalled.
    const selfExitLine = "setTimeout(() => { process.exitCode = 1; process.exit(1); }, 120000);";
    const boundarySource = [
      "const fs = require('node:fs');",
      "const http = require('node:http');",
      selfExitLine,
      `const innerErrorEnabled = ${JSON.stringify(scenario === "inner-error")};`,
      `const triggerMarkerPath = ${JSON.stringify(triggerMarker)};`,
      `const server = http.createServer((_request, response) => { response.end('owned'); if (innerErrorEnabled && fs.existsSync(triggerMarkerPath)) fs.writeFileSync(__INNER_EXIT_FILE__, process.env.LV_ZION_E2E_NONCE + '\\n'); });`,
      "const shutdown = () => server.close(() => process.exit(0));",
      "process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);",
      `server.listen(Number(process.env.LV_ZION_TEST_PORT), '127.0.0.1', () => { fs.writeFileSync(${JSON.stringify(boundaryPidMarker)}, String(process.pid)); fs.writeFileSync(${JSON.stringify(ownedReadyMarker)}, 'ready'); fs.writeFileSync(__READY_FILE__, __NONCE__); process.stdout.write('LV_ZION_E2E_BOUNDARY_ATTESTED pid=' + process.pid + ' nonce=' + process.env.LV_ZION_E2E_NONCE + '\\n'); });`,
    ].join("\n");
    // The requester ignores SIGTERM by design (simulates a stubborn playwright process).
    // The self-exit timer is the only way to guarantee it exits if the harness is killed.
    const requesterSource = [
      "const fs = require('node:fs');",
      "const http = require('node:http');",
      selfExitLine,
      "process.on('SIGTERM', () => {});",
      "let count = 0;",
      `const request = () => { const call = http.get({ hostname: '127.0.0.1', port: Number(process.env.LV_ZION_TEST_PORT), path: '/' }, (response) => { response.resume(); response.once('end', () => { count += 1; fs.writeFileSync(${JSON.stringify(ownedRequestMarker)}, String(count)); setImmediate(request); }); }); call.on('error', () => setImmediate(request)); };`,
      `fs.writeFileSync(${JSON.stringify(requesterStartedMarker)}, 'started');`,
      "request();",
    ].join("\n");
    const harness = [
      `import fs from "node:fs";`,
      `import { spawnOwnedProcess, runLVZionE2ELauncher } from ${JSON.stringify(launcherModule)};`,
      `const scenario = ${JSON.stringify(scenario)};`,
      `const root = ${JSON.stringify(temporaryRoot)};`,
      `const ownedReadyMarker = ${JSON.stringify(ownedReadyMarker)};`,
      `const requesterStartedMarker = ${JSON.stringify(requesterStartedMarker)};`,
      `const ownedRequestMarker = ${JSON.stringify(ownedRequestMarker)};`,
      `const innerPidsMarker = ${JSON.stringify(innerPidsMarker)};`,
      `const publicPort = ${JSON.stringify(publicPort)};`,
      `const triggerMarker = ${JSON.stringify(triggerMarker)};`,
      `const environment = { NODE_ENV: "test", LV_ZION_TEST_MODE: "true", LV_ZION_TEST_PORT: publicPort, LV_ZION_TEST_TARGET_HOST: "http://127.0.0.1:" + publicPort };`,
      `const waitForMarker = (filePath) => new Promise((resolve, reject) => { const deadline = Date.now() + 10000; const check = () => { if (fs.existsSync(filePath)) { resolve(); return; } if (Date.now() >= deadline) { reject(new Error("fixture marker timeout")); return; } setImmediate(check); }; check(); });`,
      `const boundaryScript = ${JSON.stringify(boundarySource)};`,
      `const requesterScript = ${JSON.stringify(requesterSource)};`,
      `const launcherPromise = runLVZionE2ELauncher({ environment, mode: "prototype-run", portAvailabilityChecker: async () => {}, innerPortAllocator: async () => "3219", boundaryAttestationChecker: async () => {}, playwrightTerminationOptions: { termTimeoutMs: 100, killTimeoutMs: 100 }, serverBoundaryRunner: ({ environment: childEnvironment, root, readyFile, nonce, onStart }) => { const serverScript = boundaryScript.replace("__READY_FILE__", JSON.stringify(readyFile)).replace("__NONCE__", JSON.stringify(nonce + "\\n")).replace("__INNER_EXIT_FILE__", JSON.stringify(root + "/inner-server-exit.nonce")); const child = spawnOwnedProcess(process.execPath, ["-e", serverScript], childEnvironment, { detached: true, stdio: ["ignore", "pipe", "pipe"] }); onStart(child); return child; }, playwrightRunner: async (_arguments, childEnvironment, onStart) => { const child = spawnOwnedProcess(process.execPath, ["-e", requesterScript], childEnvironment, { detached: true, stdio: "ignore" }); fs.writeFileSync(innerPidsMarker, JSON.stringify({ requester: child.pid })); onStart(child); if (scenario === "runner-error") { await waitForMarker(${JSON.stringify(ownedRequestMarker)}); await waitForMarker(triggerMarker); throw new Error("deterministic runner failure"); } return new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal }))); } });`,
      `try { const code = await launcherPromise; process.exitCode = code; } catch (error) { console.error(error instanceof Error ? error.message : "harness failed"); process.exitCode = 1; }`,
      "",
    ].join("\n");
    writeFileSync(launcherScript, harness, { encoding: "utf8", mode: 0o600 });
    harnessChild = spawn(process.execPath, [launcherScript], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        NODE_ENV: "test",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    trackFixturePid(harnessChild.pid);
    let harnessOutput = "";
    harnessChild.stdout?.on("data", (chunk: Buffer) => { harnessOutput += chunk.toString(); });
    harnessChild.stderr?.on("data", (chunk: Buffer) => { harnessOutput += chunk.toString(); });
    try {
      await waitForFile(ownedReadyMarker);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : "Fixture marker timeout"} ${harnessOutput}`);
    }
    // The boundary script writes its own pid before the readiness marker, so
    // it is already on disk by the time waitForFile above resolves.
    trackPidsFromMarkerFile(boundaryPidMarker);
    try {
      await waitForFile(requesterStartedMarker);
      await waitForMarkerCount(ownedRequestMarker, 2);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : "Fixture marker timeout"} ${harnessOutput}`);
    }
    // Track the requester pid once it has started.
    trackPidsFromMarkerFile(innerPidsMarker);
    const foreignScript = [
      "const fs = require('node:fs');",
      "const http = require('node:http');",
      selfExitLine,
      `const server = http.createServer((_request, response) => { fs.writeFileSync(${JSON.stringify(foreignRequestMarker)}, 'unexpected'); response.end('foreign'); });`,
      `const attempt = () => server.listen(${Number(publicPort)}, '127.0.0.1', () => { fs.writeFileSync(${JSON.stringify(foreignReadyMarker)}, 'ready'); });`,
      `server.on('error', (error) => { if (error.code === 'EADDRINUSE') { fs.writeFileSync(${JSON.stringify(foreignBusyMarker)}, String(Number(fs.existsSync(${JSON.stringify(foreignBusyMarker)}) ? fs.readFileSync(${JSON.stringify(foreignBusyMarker)}, 'utf8') : '0') + 1)); setImmediate(attempt); return; } process.exitCode = 1; });`,
      "process.once('SIGTERM', () => { if (!server.listening) { process.exit(0); return; } server.close(() => process.exit(0)); });",
      `fs.writeFileSync(${JSON.stringify(foreignWaitingMarker)}, 'waiting'); attempt();`,
    ].join("\n");
    foreignChild = spawn(process.execPath, ["-e", foreignScript], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        NODE_ENV: "test",
      },
      stdio: "ignore",
    });
    trackFixturePid(foreignChild.pid);
    await waitForFile(foreignWaitingMarker);
    await waitForMarkerCount(foreignBusyMarker, 2);
    if (scenario === "runner-error" || scenario === "inner-error") {
      writeFileSync(triggerMarker, "trigger", { encoding: "utf8", mode: 0o600 });
      await waitForChildExit(harnessChild);
    } else {
      harnessChild.kill(scenario);
      await waitForChildExit(harnessChild);
    }
    await waitForFile(foreignReadyMarker);
    expect(existsSync(foreignRequestMarker)).toBe(false);
  } finally {
    // Last-chance sweep: if an assertion above threw before the normal
    // tracking points ran, the boundary or requester pid could still be
    // sitting in its marker file. Track it now so afterEach can reap it.
    trackPidsFromMarkerFile(boundaryPidMarker);
    trackPidsFromMarkerFile(innerPidsMarker);
    if (harnessChild && harnessChild.exitCode === null && harnessChild.signalCode === null) {
      harnessChild.kill("SIGKILL");
      await waitForChildExit(harnessChild).catch(() => undefined);
    }
    if (foreignChild && foreignChild.exitCode === null && foreignChild.signalCode === null) {
      foreignChild.kill("SIGTERM");
      await waitForChildExit(foreignChild).catch(() => undefined);
    }
    if (existsSync(temporaryRoot)) rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

async function runCleanupFailureScenario(): Promise<void> {
  const temporaryRoot = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-"));
  const publicPort = await allocateLoopbackPort();
  const ownedReadyMarker = path.join(temporaryRoot, "owned-listener-ready.marker");
  const fakeStartedMarker = path.join(temporaryRoot, "fake-requester-started.marker");
  const boundaryPidMarker = path.join(temporaryRoot, "boundary-pid.marker");
  const rootPathMarker = path.join(temporaryRoot, "launcher-root.marker");
  const cleanupFailureMarker = path.join(temporaryRoot, "cleanup-failure.marker");
  const foreignReadyMarker = path.join(temporaryRoot, "foreign-rebind-ready.marker");
  const foreignWaitingMarker = path.join(temporaryRoot, "foreign-rebind-waiting.marker");
  const foreignBusyMarker = path.join(temporaryRoot, "foreign-rebind-busy.marker");
  const foreignRequestMarker = path.join(temporaryRoot, "foreign-rebind-request.marker");
  const launcherScript = path.join(temporaryRoot, "cleanup-failure-harness.mjs");
  let foreignChild: import("node:child_process").ChildProcess | null = null;
  let harnessChild: import("node:child_process").ChildProcess | null = null;
  try {
    const launcherModule = pathToFileURL(path.join(process.cwd(), "scripts", "start-lv-zion-member-e2e.mjs")).href;
    // Self-exit timer keeps the process alive for the event loop (not unref'd) but
    // guarantees it exits within 120 seconds even if never signalled.
    const selfExitLine = "setTimeout(() => { process.exitCode = 1; process.exit(1); }, 120000);";
    const boundarySource = [
      "const fs = require('node:fs');",
      "const http = require('node:http');",
      selfExitLine,
      "const server = http.createServer((_request, response) => response.end('owned'));",
      "const shutdown = () => server.close(() => process.exit(0));",
      "process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);",
      `server.listen(Number(process.env.LV_ZION_TEST_PORT), '127.0.0.1', () => { fs.writeFileSync(${JSON.stringify(ownedReadyMarker)}, 'ready'); fs.writeFileSync(${JSON.stringify(boundaryPidMarker)}, String(process.pid)); fs.writeFileSync(__READY_FILE__, __NONCE__); process.stdout.write('LV_ZION_E2E_BOUNDARY_ATTESTED pid=' + process.pid + ' nonce=' + process.env.LV_ZION_E2E_NONCE + '\\n'); });`,
    ].join("\n");
    const foreignScript = [
      "const fs = require('node:fs');",
      "const http = require('node:http');",
      selfExitLine,
      `const server = http.createServer((_request, response) => { fs.writeFileSync(${JSON.stringify(foreignRequestMarker)}, 'unexpected'); response.end('foreign'); });`,
      `const attempt = () => server.listen(${Number(publicPort)}, '127.0.0.1', () => { fs.writeFileSync(${JSON.stringify(foreignReadyMarker)}, 'ready'); });`,
      `server.on('error', (error) => { if (error.code === 'EADDRINUSE') { fs.writeFileSync(${JSON.stringify(foreignBusyMarker)}, String(Number(fs.existsSync(${JSON.stringify(foreignBusyMarker)}) ? fs.readFileSync(${JSON.stringify(foreignBusyMarker)}, 'utf8') : '0') + 1)); setImmediate(attempt); return; } process.exitCode = 1; });`,
      "process.once('SIGTERM', () => { if (!server.listening) { process.exit(0); return; } server.close(() => process.exit(0)); });",
      `fs.writeFileSync(${JSON.stringify(foreignWaitingMarker)}, 'waiting'); attempt();`,
    ].join("\n");
    const harness = [
      `import fs from "node:fs";`,
      `import { spawnOwnedProcess, runLVZionE2ELauncher } from ${JSON.stringify(launcherModule)};`,
      `const publicPort = ${JSON.stringify(publicPort)};`,
      `const ownedReadyMarker = ${JSON.stringify(ownedReadyMarker)};`,
      `const fakeStartedMarker = ${JSON.stringify(fakeStartedMarker)};`,
      `const boundaryPidMarker = ${JSON.stringify(boundaryPidMarker)};`,
      `const rootPathMarker = ${JSON.stringify(rootPathMarker)};`,
      `const cleanupFailureMarker = ${JSON.stringify(cleanupFailureMarker)};`,
      `const environment = { NODE_ENV: "test", LV_ZION_TEST_MODE: "true", LV_ZION_TEST_PORT: publicPort, LV_ZION_TEST_TARGET_HOST: "http://127.0.0.1:" + publicPort };`,
      `const boundaryScript = ${JSON.stringify(boundarySource)};`,
      `let boundaryChild = null;`,
      `const waitForExit = (child) => child && (child.exitCode !== null || child.signalCode !== null) ? Promise.resolve() : new Promise((resolve) => child?.once("exit", resolve));`,
      `const launcherPromise = runLVZionE2ELauncher({ environment, mode: "prototype-run", portAvailabilityChecker: async () => {}, innerPortAllocator: async () => "3219", boundaryAttestationChecker: async () => {}, playwrightTerminationOptions: { termTimeoutMs: 100, killTimeoutMs: 100 }, serverBoundaryRunner: ({ environment: childEnvironment, root, readyFile, nonce, onStart }) => { const serverScript = boundaryScript.replace("__READY_FILE__", JSON.stringify(readyFile)).replace("__NONCE__", JSON.stringify(nonce + "\\n")); boundaryChild = spawnOwnedProcess(process.execPath, ["-e", serverScript], childEnvironment, { detached: true, stdio: ["ignore", "pipe", "pipe"] }); fs.writeFileSync(rootPathMarker, root); onStart(boundaryChild); return boundaryChild; }, playwrightRunner: async (_arguments, _childEnvironment, onStart) => { const fakeChild = new (await import("node:events")).EventEmitter(); fakeChild.exitCode = null; fakeChild.signalCode = null; fakeChild.kill = () => true; onStart(fakeChild); fs.writeFileSync(fakeStartedMarker, "started"); return new Promise(() => {}); } });`,
      `try { await launcherPromise; process.exitCode = 0; } catch (error) { fs.writeFileSync(cleanupFailureMarker, error instanceof Error ? (error.stack ?? error.message) : String(error)); await new Promise((resolve) => process.once("SIGUSR2", resolve)); if (boundaryChild && boundaryChild.exitCode === null && boundaryChild.signalCode === null) boundaryChild.kill("SIGTERM"); await waitForExit(boundaryChild); process.exitCode = 1; }`,
    ].join("\n");
    writeFileSync(launcherScript, harness, { encoding: "utf8", mode: 0o600 });
    harnessChild = spawn(process.execPath, [launcherScript], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        NODE_ENV: "test",
      },
      stdio: "ignore",
    });
    trackFixturePid(harnessChild.pid);
    await waitForFile(ownedReadyMarker);
    // Track the boundary child pid written by the boundary script.
    trackPidsFromMarkerFile(boundaryPidMarker);
    await waitForFile(fakeStartedMarker);
    // Track it again in case it arrived after fakeStarted.
    trackPidsFromMarkerFile(boundaryPidMarker);
    foreignChild = spawn(process.execPath, ["-e", foreignScript], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        NODE_ENV: "test",
      },
      stdio: "ignore",
    });
    trackFixturePid(foreignChild.pid);
    await waitForFile(foreignWaitingMarker);
    await waitForMarkerCount(foreignBusyMarker, 2);
    harnessChild.kill("SIGTERM");
    await waitForFile(cleanupFailureMarker);
    // Re-read boundary pid in case it arrived after the harness was signalled.
    trackPidsFromMarkerFile(boundaryPidMarker);
    const failure = readFileSync(cleanupFailureMarker, "utf8");
    expect(failure).toContain("could not confirm playwright child cleanup");
    expect(failure).toContain("public boundary and temporary root remain owned");
    const retainedRoot = readFileSync(rootPathMarker, "utf8").trim();
    expect(retainedRoot).toMatch(/^\/private\/tmp\/lv-zion-member-e2e-/u);
    expect(existsSync(retainedRoot)).toBe(true);
    expect(existsSync(foreignReadyMarker)).toBe(false);
    const ownedResponse = await fetch(`http://127.0.0.1:${publicPort}/`, {
      signal: AbortSignal.timeout(2_000),
    });
    expect(ownedResponse.status).toBe(200);
    await expect(ownedResponse.text()).resolves.toBe("owned");
    expect(existsSync(foreignRequestMarker)).toBe(false);
    harnessChild.kill("SIGUSR2");
    await waitForChildExit(harnessChild);
    await waitForFile(foreignReadyMarker);
    expect(existsSync(foreignRequestMarker)).toBe(false);
    expect(existsSync(retainedRoot)).toBe(true);
    rmSync(retainedRoot, { recursive: true, force: true });
    expect(existsSync(retainedRoot)).toBe(false);
  } finally {
    // Last-chance sweep: if an assertion above threw before the normal
    // tracking points ran, the boundary pid could still be sitting in its
    // marker file. Track it now so afterEach can reap it.
    trackPidsFromMarkerFile(boundaryPidMarker);
    if (harnessChild && harnessChild.exitCode === null && harnessChild.signalCode === null) {
      harnessChild.kill("SIGKILL");
      await waitForChildExit(harnessChild).catch(() => undefined);
    }
    if (foreignChild && foreignChild.exitCode === null && foreignChild.signalCode === null) {
      foreignChild.kill("SIGTERM");
      await waitForChildExit(foreignChild).catch(() => undefined);
    }
    if (existsSync(temporaryRoot)) rmSync(temporaryRoot, { recursive: true, force: true });
  }
}

function loadNextEnvironment(
  environment: Record<string, string | undefined>,
  projectRoot: string,
): Promise<{
  loadedEnvFiles: string[];
  parsedEnvKeys: string[];
  autoAdmin: string | null;
  companionEnabled: string | null;
  pilotAgeGroupId: string | null;
  sqlitePath: string | null;
}> {
  const probe = [
    'import nextEnv from "@next/env";',
    "const { loadEnvConfig } = nextEnv;",
    "const result = loadEnvConfig(process.argv[1], false);",
    "process.stdout.write(JSON.stringify({",
    "  loadedEnvFiles: result.loadedEnvFiles.map(({ path }) => path),",
    "  parsedEnvKeys: Object.keys(result.parsedEnv ?? {}),",
    "  autoAdmin: process.env.PREACHING_PRIVATE_PILOT_AUTO_ADMIN ?? null,",
    "  companionEnabled: process.env.PREACHING_COMPANION_ENABLED ?? null,",
    "  pilotAgeGroupId: process.env.PREACHING_COMPANION_PILOT_AGE_GROUP_ID ?? null,",
    "  sqlitePath: process.env.SQLITE_PATH ?? null,",
    "}));",
  ].join("\n");

  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", probe, projectRoot],
      {
      cwd: process.cwd(),
      env: environment as NodeJS.ProcessEnv,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.on("error", reject);
    child.on("exit", (code: number | null) => {
      if (code !== 0) {
        reject(new Error("Next environment probe failed."));
        return;
      }
      try {
        resolve(JSON.parse(output) as {
          loadedEnvFiles: string[];
          parsedEnvKeys: string[];
          autoAdmin: string | null;
          companionEnabled: string | null;
          pilotAgeGroupId: string | null;
          sqlitePath: string | null;
        });
      } catch {
        reject(new Error("Next environment probe returned invalid output."));
      }
    });
  });
}

describe("LV Zion member-home E2E launcher guard", () => {
  afterEach(async () => {
    await drainFixturePids();
  });

  it("passes the fast validation path for a local fixture environment", async () => {
    const result = await validate(safeEnvironment());
    expect(result.code).toBe(0);
    expect(result.output).toContain("environment is safe");
  });

  it("rejects inherited database configuration before startup", async () => {
    const result = await validate({
      ...safeEnvironment(),
      DATABASE_URL: "postgres://fixture-user:fixture-secret@example.invalid/db",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("database configuration");
    expect(result.output).not.toContain("fixture-secret");
  });

  it("rejects inherited SQLite configuration before temp state is created", async () => {
    const result = await validate({
      ...safeEnvironment(),
      SQLITE_PATH: "/private/tmp/existing-member-home.sqlite",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("database configuration");
    expect(result.output).not.toContain("existing-member-home.sqlite");
  });

  it("rejects database configuration in a project env file before build", () => {
    const temporaryProject = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-env-"));
    const fictionalSecret = "fictional-env-file-secret";
    try {
      writeFileSync(
        path.join(temporaryProject, ".env.local"),
        `DATABASE_URL=postgres://fictional-user:${fictionalSecret}@example.invalid/db\n`,
        "utf8",
      );
      let failure: unknown;
      try {
        validateMemberE2EEnvironment(safeEnvironment() as NodeJS.ProcessEnv, temporaryProject);
      } catch (error) {
        failure = error;
      }
      expect(String(failure)).toContain("database configuration");
      expect(String(failure)).not.toContain(fictionalSecret);
    } finally {
      rmSync(temporaryProject, { recursive: true, force: true });
    }
  });

  it("neutralizes project SQLite and private-pilot values in the exact child environment", async () => {
    const temporaryProject = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-env-"));
    const sqlitePath = path.join(temporaryProject, "launcher-created.sqlite");
    try {
      writeFileSync(
        path.join(temporaryProject, ".env.local"),
        [
          "SQLITE_PATH=/private/tmp/project-existing.sqlite",
          "PREACHING_PRIVATE_PILOT_AUTO_ADMIN=true",
          "PREACHING_COMPANION_ENABLED=true",
          "PREACHING_COMPANION_PILOT_AGE_GROUP_ID=age_project-fiction",
          "",
        ].join("\n"),
        "utf8",
      );
      validateMemberE2EEnvironment(safeEnvironment() as NodeJS.ProcessEnv, temporaryProject);
      const childEnvironment = createMemberE2EChildEnvironment({
        ...safeEnvironment(),
        PREACHING_PRIVATE_PILOT_AUTO_ADMIN: "true",
        PREACHING_COMPANION_ENABLED: "true",
        PREACHING_COMPANION_PILOT_AGE_GROUP_ID: "age_inherited-fiction",
      }, sqlitePath);
      const loaded = await loadNextEnvironment(childEnvironment, temporaryProject);

      expect(loaded.loadedEnvFiles).toContain(".env.local");
      expect(loaded.parsedEnvKeys).toEqual([]);
      expect(loaded.autoAdmin).toBe("false");
      expect(loaded.companionEnabled).toBe("false");
      expect(loaded.pilotAgeGroupId).toBe("");
      expect(loaded.sqlitePath).toBe(sqlitePath);
      expect(childEnvironment.__NEXT_PROCESSED_ENV).toBe("true");
    } finally {
      rmSync(temporaryProject, { recursive: true, force: true });
    }
  });

  it("uses an explicit child allowlist and a fresh temporary database", () => {
    const temporaryDirectory = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-"));
    const sqlitePath = path.join(temporaryDirectory, "fresh.sqlite");
    try {
      const childEnvironment = createMemberE2EChildEnvironment({
        ...safeEnvironment(),
        ADMIN_PASSCODE: "inherited-value-must-not-cross-boundary",
        UNRELATED_SECRET: "fictional-secret-must-not-cross-boundary",
      }, sqlitePath);
      expect(childEnvironment.SQLITE_PATH).toBe(sqlitePath);
      expect(childEnvironment.LV_ZION_TEST_MODE).toBe("true");
      expect(childEnvironment.npm_config_cache).toBe("/tmp/npm-cache");
      expect(childEnvironment.ADMIN_PASSCODE).toBe("lv-zion-e2e-fictional-passcode");
      expect(childEnvironment.UNRELATED_SECRET).toBeUndefined();
      expect(childEnvironment.DATABASE_URL).toBeUndefined();
      expect(childEnvironment.SQLITE_PATH).not.toBe("/private/tmp/existing.sqlite");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("rejects a child environment with a network alias or an out-of-root database", () => {
    const temporaryDirectory = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-"));
    const sqlitePath = path.join(temporaryDirectory, "fresh.sqlite");
    try {
      expect(() => validateMemberE2EChildEnvironment({
        SQLITE_PATH: sqlitePath,
        POSTGRES_URL: "postgres://fictional.invalid/db",
      }, temporaryDirectory)).toThrow("exactly one temporary SQLite");
      expect(() => validateMemberE2EChildEnvironment({
        SQLITE_PATH: "/private/tmp/not-this-run.sqlite",
      }, temporaryDirectory)).toThrow("inside its run root");
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("rejects inherited temporary-directory configuration before startup", async () => {
    await expect(runLVZionE2ELauncher({
      environment: {
        ...safeEnvironment(),
        TMPDIR: process.cwd(),
      },
      mode: "prototype-list",
      playwrightRunner: async () => {
        throw new Error("hostile TMPDIR must be rejected before Playwright");
      },
    })).rejects.toThrow("inherited temporary directory configuration");
  });

  it("uses the fixed approved temporary parent when no inherited temporary directory is supplied", async () => {
    let observedRoot: string | undefined;
    const result = await runLVZionE2ELauncher({
      environment: {
        ...safeEnvironment(),
      },
      mode: "prototype-list",
      playwrightRunner: async (_argumentsList, environment) => {
        observedRoot = environment.LV_ZION_E2E_TEMP_ROOT;
        expect(environment.TMPDIR).toBeUndefined();
        expect(environment.TEMP).toBeUndefined();
        expect(environment.TMP).toBeUndefined();
        return { code: 0, signal: null };
      },
    });
    expect(result).toBe(0);
    expect(observedRoot).toMatch(/^\/private\/tmp\/lv-zion-member-e2e-/u);
    expect(observedRoot).not.toContain(process.cwd());
  });

  it("rejects a persistent workspace run root before starting a child", async () => {
    let childStarts = 0;
    await expect(runLVZionE2ELauncher({
      environment: {
        ...safeEnvironment(),
        LV_ZION_E2E_NONCE: randomUUID(),
        // A fixed persistent path: the checkout itself may live under /private/tmp.
        LV_ZION_E2E_TEMP_ROOT: "/var/lv-zion-member-e2e-persistent",
      },
      mode: "server-only",
      portAvailabilityChecker: async () => {},
      serverBoundaryRunner: () => {
        childStarts += 1;
        throw new Error("persistent root must be rejected before child startup");
      },
    })).rejects.toThrow("isolated temporary run root");
    expect(childStarts).toBe(0);
  });

  it("rejects a symlinked temporary run root before starting a child", async () => {
    const realRoot = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-"));
    const symlinkRoot = path.join("/private/tmp", `lv-zion-member-e2e-link-${randomUUID()}`);
    try {
      symlinkSync(realRoot, symlinkRoot, "dir");
      await expect(runLVZionE2ELauncher({
        environment: {
          ...safeEnvironment(),
          LV_ZION_E2E_TEMP_ROOT: symlinkRoot,
          LV_ZION_E2E_NONCE: randomUUID(),
        },
        mode: "server-only",
        portAvailabilityChecker: async () => {},
        serverBoundaryRunner: () => {
          throw new Error("symlinked root must be rejected before child startup");
        },
      })).rejects.toThrow("symlinked temporary state");
    } finally {
      rmSync(symlinkRoot, { recursive: true, force: true });
      rmSync(realRoot, { recursive: true, force: true });
    }
  });

  it("maps every signal exit to a nonzero result", () => {
    expect(childExitCode({ code: null, signal: "SIGTERM" })).toBe(1);
    expect(childExitCode({ code: 0, signal: null })).toBe(0);
    expect(childExitCode({ code: null, signal: null })).toBe(1);
  });

  it("treats an actual signalled child as unsuccessful", async () => {
    const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      const child = spawn(process.execPath, ["-e", "process.kill(process.pid, 'SIGTERM')"], {
        stdio: "ignore",
      });
      child.on("error", reject);
      child.on("exit", (code, signal) => resolve({ code, signal }));
    });
    expect(result.signal).toBe("SIGTERM");
    expect(childExitCode(result)).toBe(1);
  });

  it("does not invoke Playwright when the requested loopback port is occupied", async () => {
    let playwrightInvocations = 0;
    await expect(runLVZionE2ELauncher({
      environment: safeEnvironment(),
      mode: "run",
      portAvailabilityChecker: async () => {
        throw new Error("LV Zion E2E loopback port is already occupied.");
      },
      playwrightRunner: async () => {
        playwrightInvocations += 1;
        return { code: 0, signal: null };
      },
    })).rejects.toThrow("already occupied");
    expect(playwrightInvocations).toBe(0);
  });

  it("rejects a real fictional foreign listener before Playwright can run", async () => {
    const foreignPort = await new Promise<string>((resolve, reject) => {
      const server = createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") {
          server.close();
          reject(new Error("Foreign fixture listener did not receive a loopback port."));
          return;
        }
        server.close((error) => error ? reject(error) : resolve(String(address.port)));
      });
    });
    const foreign = await listenForeignResponder(foreignPort);
    let playwrightInvocations = 0;
    try {
      await expect(runLVZionE2ELauncher({
        environment: {
          ...safeEnvironment(),
          LV_ZION_TEST_PORT: foreignPort,
          LV_ZION_TEST_TARGET_HOST: `http://127.0.0.1:${foreignPort}`,
        },
        mode: "prototype-run",
        playwrightRunner: async () => {
          playwrightInvocations += 1;
          return { code: 0, signal: null };
        },
      })).rejects.toThrow("already occupied");
      expect(playwrightInvocations).toBe(0);
    } finally {
      await new Promise<void>((resolve) => foreign.close(() => resolve()));
    }
  });

  it("does not invoke Playwright when a fictional foreign responder has no exact-child attestation", async () => {
    let playwrightInvocations = 0;
    let boundaryInvocations = 0;
    await expect(runLVZionE2ELauncher({
      environment: safeEnvironment(),
      mode: "prototype-run",
      portAvailabilityChecker: async () => {},
      serverBoundaryRunner: ({ environment, onStart }) => {
        boundaryInvocations += 1;
        const child = spawnOwnedProcess(
          process.execPath,
          ["-e", "setTimeout(() => process.exit(0), 20)"],
          environment,
        );
        onStart(child);
        return child;
      },
      playwrightRunner: async () => {
        playwrightInvocations += 1;
        return { code: 0, signal: null };
      },
    })).rejects.toThrow("exact child attestation");
    expect(boundaryInvocations).toBe(1);
    expect(playwrightInvocations).toBe(0);
  });

  it("stops later spawns after either parent signal at a phase boundary", async () => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      const signalState: { signal: "SIGINT" | "SIGTERM" | null } = { signal: null };
      let boundaryInvocations = 0;
      let playwrightInvocations = 0;
      await expect(runLVZionE2ELauncher({
        environment: safeEnvironment(),
        mode: "run",
        portAvailabilityChecker: async () => {},
        buildRunner: async () => ({ code: 0, signal: null }),
        signalState,
        phaseHook: async (phase) => {
          if (phase === "after-build") signalState.signal = signal;
        },
        serverBoundaryRunner: () => {
          boundaryInvocations += 1;
          throw new Error("server boundary must not start after signal");
        },
        playwrightRunner: async () => {
          playwrightInvocations += 1;
          return { code: 0, signal: null };
        },
      })).rejects.toThrow(signal);
      expect(boundaryInvocations).toBe(0);
      expect(playwrightInvocations).toBe(0);
    }
  });

  it("terminates an active request runner before an attested boundary can rebind", async () => {
    const temporaryRoot = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-"));
    const publicPort = await allocateLoopbackPort();
    const foreignRequestMarker = path.join(temporaryRoot, "foreign-rebind-request.marker");
    const foreignReadyMarker = path.join(temporaryRoot, "foreign-rebind-ready.marker");
    const ownedReadyMarker = path.join(temporaryRoot, "owned-listener-ready.marker");
    const triggerMarker = path.join(temporaryRoot, "trigger-inner-exit.marker");
    const ownedRequestMarker = path.join(temporaryRoot, "owned-request.marker");
    let foreignChild: import("node:child_process").ChildProcess | null = null;
    let observedPlaywrightSignal: NodeJS.Signals | null = null;
    try {
      const foreignScript = [
        "const fs = require('node:fs');",
        "const http = require('node:http');",
        `const server = http.createServer((_request, response) => { fs.writeFileSync(${JSON.stringify(foreignRequestMarker)}, 'unexpected'); response.end('foreign'); });`,
        `const attempt = () => server.listen(${Number(publicPort)}, '127.0.0.1', () => { fs.writeFileSync(${JSON.stringify(foreignReadyMarker)}, 'ready'); process.stdout.write('FOREIGN_LISTENER_READY\\n'); });`,
        "server.on('error', (error) => { if (error.code === 'EADDRINUSE') { setImmediate(attempt); return; } process.exitCode = 1; });",
        "process.on('SIGTERM', () => { if (!server.listening) { process.exit(0); return; } server.close(() => process.exit(0)); });",
        "process.stdout.write('FOREIGN_LISTENER_WAITING\\n'); attempt();",
      ].join("\n");
      const launcherOptions = {
        environment: {
          ...safeEnvironment(),
          LV_ZION_TEST_PORT: publicPort,
          LV_ZION_TEST_TARGET_HOST: `http://127.0.0.1:${publicPort}`,
        },
        mode: "prototype-run",
        portAvailabilityChecker: async () => {},
        innerPortAllocator: async () => "3219",
        boundaryAttestationChecker: async () => {},
        playwrightTerminationOptions: { termTimeoutMs: 100, killTimeoutMs: 100 },
        serverBoundaryRunner: ({ environment, root, readyFile, nonce, publicPort, onStart }) => {
          const script = [
            "const fs = require('node:fs');",
            "const http = require('node:http');",
            "let markerWritten = false;",
            "let requestCount = 0;",
            `const server = http.createServer((_request, response) => { requestCount += 1; fs.writeFileSync(${JSON.stringify(ownedRequestMarker)}, String(requestCount)); if (!markerWritten && fs.existsSync(${JSON.stringify(triggerMarker)})) { markerWritten = true; fs.writeFileSync(${JSON.stringify(path.join(root, "inner-server-exit.nonce"))}, ${JSON.stringify(`${nonce}\n`)}); } response.end('owned'); });`,
            `const shutdown = () => server.close(() => process.exit(0));`,
            "process.once('SIGTERM', shutdown); process.once('SIGINT', shutdown);",
            `server.listen(${Number(publicPort)}, '127.0.0.1', () => { fs.writeFileSync(${JSON.stringify(readyFile)}, ${JSON.stringify(`${nonce}\n`)}); fs.writeFileSync(${JSON.stringify(ownedReadyMarker)}, 'ready'); process.stdout.write(${JSON.stringify(`LV_ZION_E2E_BOUNDARY_ATTESTED pid=`)} + process.pid + ${JSON.stringify(` nonce=${nonce}\n`)}); });`,
          ].join("\n");
          const child = spawnOwnedProcess(process.execPath, ["-e", script], environment, {
            detached: true,
            stdio: ["ignore", "pipe", "pipe"],
          });
          const registerPlaywrightChild = onStart as unknown as (
            ownedChild: import("node:child_process").ChildProcess
          ) => void;
          registerPlaywrightChild(child);
          return child;
        },
        playwrightRunner: async (_arguments, environment, onStart) => {
          const script = [
            "const http = require('node:http');",
            "process.on('SIGTERM', () => {});",
            "const request = () => { const call = http.get({ hostname: '127.0.0.1', port: Number(process.env.LV_ZION_TEST_PORT), path: '/' }, (response) => { response.resume(); response.once('end', () => setImmediate(request)); }); call.on('error', () => setImmediate(request)); };",
            "request();",
          ].join("\n");
          const child = spawnOwnedProcess(process.execPath, ["-e", script], environment, {
            detached: true,
            stdio: "ignore",
          });
          const registerPlaywrightChild = onStart as unknown as (
            ownedChild: import("node:child_process").ChildProcess
          ) => void;
          registerPlaywrightChild(child);
          return new Promise((resolve) => child.once("exit", (code, signal) => {
            observedPlaywrightSignal = signal;
            resolve({ code, signal });
          }));
        },
      } satisfies Parameters<typeof runLVZionE2ELauncher>[0] & {
        playwrightTerminationOptions?: { termTimeoutMs?: number; killTimeoutMs?: number };
      };
      const launcherPromise = runLVZionE2ELauncher(launcherOptions);
      await waitForFile(ownedReadyMarker);
      foreignChild = spawn(process.execPath, ["-e", foreignScript], {
        cwd: process.cwd(),
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: process.env.HOME ?? "/tmp",
          NODE_ENV: "test",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const foreignWaiting = waitForOutput(foreignChild, "FOREIGN_LISTENER_WAITING");
      await foreignWaiting;
      writeFileSync(triggerMarker, "trigger", { encoding: "utf8", mode: 0o600 });
      const foreignReady = waitForFile(foreignReadyMarker);
      await expect(launcherPromise).rejects.toThrow("boundary exited during Playwright");
      await foreignReady;
      expect(observedPlaywrightSignal).toBe("SIGKILL");
      expect(Number(readFileSync(ownedRequestMarker, "utf8"))).toBeGreaterThan(1);
      expect(existsSync(foreignReadyMarker)).toBe(true);
      expect(existsSync(foreignRequestMarker)).toBe(false);
    } finally {
      if (foreignChild && foreignChild.exitCode === null && foreignChild.signalCode === null) {
        foreignChild.kill("SIGTERM");
        await new Promise<void>((resolve) => foreignChild?.once("exit", () => resolve()));
      }
      if (existsSync(temporaryRoot)) rmSync(temporaryRoot, { recursive: true, force: true });
    }
  }, 60_000);

  it.each(["SIGINT", "SIGTERM"] as const)(
    "terminates active traffic before a foreign listener can rebind on parent %s",
    async (signal) => {
      await runExternalShutdownRebindScenario(signal);
    },
    60_000,
  );

  it.each(["runner-error", "inner-error"] as const)(
    "terminates active traffic before a foreign listener can rebind after %s",
    async (scenario) => {
      await runExternalShutdownRebindScenario(scenario);
    },
    60_000,
  );

  it("retains the listener and run root when request cleanup cannot be confirmed", async () => {
    await runCleanupFailureScenario();
  }, 60_000);

  it("lists the prototype package journey without starting a server or browser", async () => {
    const result = await new Promise<{ code: number | null; output: string }>((resolve, reject) => {
      const child = spawn("npm", ["run", "test:e2e:lv-zion", "--", "--list"], {
        cwd: process.cwd(),
        env: {
          ...safeEnvironment(),
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: process.env.HOME ?? "/tmp",
          npm_config_cache: "/tmp/npm-cache",
          FICTIONAL_SENTINEL_SECRET: "must-not-reach-a-child",
        },
        stdio: "pipe",
      });
      let output = "";
      child.stdout.on("data", (chunk: Buffer) => { output += chunk.toString(); });
      child.stderr.on("data", (chunk: Buffer) => { output += chunk.toString(); });
      child.on("error", reject);
      child.on("exit", (code) => resolve({ code, output }));
    });
    expect(result.code).toBe(0);
    expect(result.output).toContain("member journey reaches a visible success");
    expect(result.output).toContain("Total: 20 tests in 1 file");
    expect(result.output).not.toContain("Serving HTTP");
    expect(result.output).not.toContain("next start");
    expect(result.output).not.toContain("must-not-reach-a-child");
  }, 60_000);

  it("attests the boundary listener PID and nonce before proxying its inner fixture", async () => {
    const temporaryRoot = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-"));
    const publicPort = await allocateLoopbackPort();
    const innerPort = await allocateLoopbackPort();
    const nonce = randomUUID();
    writeFileSync(path.join(temporaryRoot, ".lv-zion-e2e-owner"), `${nonce}\n`, { encoding: "utf8", mode: 0o600 });
    const readyFile = path.join(temporaryRoot, "server-ready.nonce");
    const child = spawnOwnedProcess(
      process.execPath,
      [
        E2E_BOUNDARY_PATH,
        "--launcher", launcher,
        "--mode", "prototype",
        "--public-port", publicPort,
        "--inner-port", innerPort,
        "--root", temporaryRoot,
        "--ready-file", readyFile,
        "--nonce", nonce,
      ],
      {
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        HOME: process.env.HOME ?? "/tmp",
        NODE_ENV: "test",
        LV_ZION_TEST_MODE: "true",
        LV_ZION_TEST_PORT: publicPort,
        LV_ZION_TEST_TARGET_HOST: `http://127.0.0.1:${publicPort}`,
        LV_ZION_E2E_NONCE: nonce,
        LV_ZION_E2E_TEMP_ROOT: temporaryRoot,
        LV_ZION_E2E_READY_FILE: readyFile,
        npm_config_cache: "/tmp/npm-cache",
      },
      { detached: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr?.on("data", (chunk: Buffer) => { output += chunk.toString(); });
    try {
      const deadline = Date.now() + 30_000;
      const expected = `LV_ZION_E2E_BOUNDARY_ATTESTED pid=${child.pid} nonce=${nonce}`;
      while (!output.includes(expected) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(output).toContain(expected);
      const response = await fetch(`http://127.0.0.1:${publicPort}/__lv_zion_e2e_attestation`, {
        signal: AbortSignal.timeout(2_000),
      });
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ listenerPid: child.pid, nonce });
      const proxied = await fetch(`http://127.0.0.1:${publicPort}/docs/design/lv-zion-app/prototype/index.html`, {
        signal: AbortSignal.timeout(2_000),
      });
      expect(proxied.status).toBe(200);
      expect(await proxied.text()).toContain("LV Zion");
    } finally {
      await terminateOwnedChild(child, { termTimeoutMs: 1_000, killTimeoutMs: 1_000 });
      if (existsSync(temporaryRoot)) rmSync(temporaryRoot, { recursive: true, force: true });
    }
    expect(existsSync(temporaryRoot)).toBe(false);
  }, 15_000);

  it("escalates a stubborn owned process group before removing its run root", async () => {
    const temporaryDirectory = mkdtempSync(path.join("/private/tmp", "lv-zion-member-e2e-"));
    const descendantPidFile = path.join(temporaryDirectory, "descendant.pid");
    const childEnvironment = {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: process.env.HOME ?? "/tmp",
    };
    const stubbornScript = [
      "const { spawn } = require('node:child_process');",
      "const fs = require('node:fs');",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
      `fs.writeFileSync(${JSON.stringify(descendantPidFile)}, String(child.pid));`,
      "process.on('SIGTERM', () => {});",
      "setInterval(() => {}, 1000);",
    ].join("\n");
    const child = spawnOwnedProcess(
      process.execPath,
      ["-e", stubbornScript],
      childEnvironment,
      { detached: true, stdio: "ignore" },
    );
    try {
      const deadline = Date.now() + 2_000;
      while (!existsSync(descendantPidFile) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(existsSync(descendantPidFile)).toBe(true);
      const descendantPid = Number(readFileSync(descendantPidFile, "utf8"));
      const cleanup = await terminateOwnedChild(child, { termTimeoutMs: 100, killTimeoutMs: 1_000 });
      expect(cleanup.exited).toBe(true);
      expect(cleanup.escalated).toBe(true);
      expect(child.exitCode === null && child.signalCode === null).toBe(false);
      const descendantDeadline = Date.now() + 2_000;
      while (Date.now() < descendantDeadline) {
        try {
          process.kill(descendantPid, 0);
          await new Promise((resolve) => setTimeout(resolve, 20));
        } catch (error) {
          const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
          if (code === "ESRCH") break;
          throw error;
        }
      }
      expect(() => process.kill(descendantPid, 0)).toThrow();
      rmSync(temporaryDirectory, { recursive: true, force: true });
      expect(existsSync(temporaryDirectory)).toBe(false);
    } finally {
      if (!child.exitCode && child.signalCode === null) await terminateOwnedChild(child);
      if (existsSync(temporaryDirectory)) rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it("rejects the known production host before startup", async () => {
    const result = await validate({
      ...safeEnvironment(),
      LV_ZION_TEST_TARGET_HOST: "https://lvzion.vercel.app/member-home",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("production host");
    expect(result.output).not.toContain("lvzion.vercel.app/member-home");
  });

  it("rejects Vercel production markers before startup", async () => {
    const result = await validate({
      ...safeEnvironment(),
      VERCEL_ENV: "production",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("Vercel production");
  });

  it("rejects the Vercel and Node production combination", async () => {
    const result = await validate({
      ...safeEnvironment(),
      VERCEL: "1",
      NODE_ENV: "production",
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("Vercel production");
  });
});

describe("shared LV Zion browser and launcher guard", () => {
  const PROJECT_ROOT = process.cwd();

  it("keeps every LV Zion browser spec and config free of networkidle", () => {
    const specDirectory = path.join(PROJECT_ROOT, "tests", "e2e");
    const specs = readdirSync(specDirectory)
      .filter((name) => /^lv-zion-.*\.spec\.ts$/u.test(name))
      .map((name) => path.join(specDirectory, name));
    const configs = readdirSync(PROJECT_ROOT)
      .filter((name) => /^playwright\.lv-zion-.*\.config\.ts$/u.test(name))
      .map((name) => path.join(PROJECT_ROOT, name));
    const files = [...specs, ...configs];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toContain("networkidle");
    }
  });

  it("builds the child environment from a fixed key list, never a process.env or caller spread", () => {
    const source = readFileSync(launcher, "utf8");
    expect(source).toContain("SAFE_CHILD_ENVIRONMENT_KEYS");
    expect(source).not.toMatch(/\.\.\.\s*(?:process\.env|environment)\b/u);
  });
});

// Final guard: after every test in this file has run and afterEach has
// drained fixturePids after each one, no fixture process spawned anywhere in
// this file should remain alive. This checks everTrackedPids, not
// fixturePids: fixturePids is cleared after every test by afterEach, so by
// this point it is always empty and would make the assertion meaningless. A
// non-zero count here means a self-exit timer or an afterEach SIGKILL failed
// to clean up an orphan.
describe("fixture process leak guard", () => {
  it("leaves zero fixture pids alive after the full file run", () => {
    const alive = [...everTrackedPids].filter(isProcessAlive);
    expect(alive, `fixture pids still alive: ${alive.join(", ")}`).toHaveLength(0);
  });
});
