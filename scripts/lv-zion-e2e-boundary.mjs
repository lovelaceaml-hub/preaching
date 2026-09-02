import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INNER_READY_OUTPUT = "LV_ZION_E2E_SERVER_ATTESTED";
const INNER_EXIT_FILE = "inner-server-exit.nonce";
const ATTESTATION_PATH = "/__lv_zion_e2e_attestation";
const STATIC_CONFIG_GUARD_ARGUMENT = "--static-config-guard";
const APPROVED_TEMP_PARENTS = Object.freeze(["/private/tmp", "/tmp"]);
const RUN_ROOT_PATTERN = /^lv-zion-[a-z0-9-]+-e2e(?:-[a-z0-9-]+)?$/iu;
const RUN_OWNER_FILE = ".lv-zion-e2e-owner";

function failStaticConfigBypass() {
  console.error("LV Zion static Playwright configs must be launched through the attested LV Zion E2E launcher.");
  process.exitCode = 1;
}
const CHILD_ENVIRONMENT_KEYS = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "CI",
  "FORCE_COLOR",
  "TZ",
  "LV_ZION_TEST_MODE",
  "LV_ZION_TEST_TARGET_HOST",
  "LV_ZION_E2E_NONCE",
  "LV_ZION_E2E_TEMP_ROOT",
  "LV_ZION_E2E_READY_FILE",
  "LV_ZION_PUBLIC_DEMO",
  "STUDY_ROOMS_ENABLED",
  "PREACHING_COMPANION_ENABLED",
  "PREACHING_PRIVATE_PILOT_AUTO_ADMIN",
  "NEXT_TELEMETRY_DISABLED",
  "__NEXT_PROCESSED_ENV",
  "NODE_ENV",
  "npm_config_cache",
];

function argumentValue(argumentsList, key) {
  const index = argumentsList.indexOf(key);
  if (index === -1 || !argumentsList[index + 1]) throw new Error(`Boundary requires ${key}.`);
  return argumentsList[index + 1];
}

function assertPort(value, name) {
  const numeric = Number(value);
  if (!/^\d{2,5}$/u.test(value) || !Number.isInteger(numeric) || numeric < 1024 || numeric > 65535) {
    throw new Error(`Boundary requires a valid ${name}.`);
  }
  return numeric;
}

function lstatOrNull(candidate) {
  try {
    return fs.lstatSync(candidate);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

function fixedTemporaryParents() {
  return APPROVED_TEMP_PARENTS.filter((candidate) => {
    const stat = lstatOrNull(candidate);
    if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) return false;
    return fs.realpathSync(candidate) === path.resolve(candidate);
  });
}

function assertNoSymlinkSegments(candidate) {
  const resolved = path.resolve(candidate);
  const parsed = path.parse(resolved);
  let current = parsed.root;
  for (const segment of resolved.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) throw new Error("Boundary refuses symlinked temporary state.");
  }
  if (fs.realpathSync(resolved) !== resolved) {
    throw new Error("Boundary refuses redirected temporary state.");
  }
}

function assertTemporaryRoot(root, expectedNonce) {
  if (!path.isAbsolute(root)) {
    throw new Error("Boundary requires an absolute temporary run root.");
  }
  const resolvedRoot = path.resolve(root);
  const approvedParent = fixedTemporaryParents().find((candidate) =>
    resolvedRoot.startsWith(`${path.resolve(candidate)}${path.sep}`),
  );
  if (!approvedParent) {
    throw new Error("Boundary requires an isolated temporary run root.");
  }
  const rootStat = lstatOrNull(resolvedRoot);
  if (!rootStat) {
    throw new Error("Boundary requires an existing temporary run root.");
  }
  assertNoSymlinkSegments(resolvedRoot);
  const stat = rootStat;
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("Boundary requires an existing temporary run root.");
  }
  if ((stat.mode & 0o777) !== 0o700) {
    throw new Error("Boundary requires a private temporary run root.");
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error("Boundary requires a run root owned by the launcher.");
  }
  if (!RUN_ROOT_PATTERN.test(path.basename(resolvedRoot))) {
    throw new Error("Boundary requires a unique temporary run root.");
  }
  const ownerFile = path.join(resolvedRoot, RUN_OWNER_FILE);
  const ownerStat = lstatOrNull(ownerFile);
  if (!ownerStat || ownerStat.isSymbolicLink() || !ownerStat.isFile()
    || (ownerStat.mode & 0o777) !== 0o600
    || (typeof process.getuid === "function" && ownerStat.uid !== process.getuid())
    || fs.readFileSync(ownerFile, "utf8") !== `${expectedNonce}\n`) {
    throw new Error("Boundary requires a launcher-owned temporary run root.");
  }
}

function assertFreshNonce(nonce) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(nonce)) {
    throw new Error("Boundary requires a fresh per-run nonce.");
  }
}

function assertLoopbackPortFree(port) {
  return new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.once("error", () => {
      probe.close();
      reject(new Error("Boundary loopback port is already occupied."));
    });
    probe.listen(port, "127.0.0.1", () => probe.close((error) => error ? reject(error) : resolve()));
  });
}

function childEnvironment({ innerPort, innerReadyFile, root, nonce }) {
  const environment = {};
  for (const key of CHILD_ENVIRONMENT_KEYS) {
    if (typeof process.env[key] === "string") environment[key] = process.env[key];
  }
  environment.LV_ZION_TEST_PORT = String(innerPort);
  environment.LV_ZION_TEST_TARGET_HOST = `http://127.0.0.1:${innerPort}`;
  environment.LV_ZION_E2E_READY_FILE = innerReadyFile;
  environment.LV_ZION_E2E_TEMP_ROOT = root;
  environment.LV_ZION_E2E_NONCE = nonce;
  environment.LV_ZION_TEST_MODE = "true";
  environment.npm_config_cache = "/tmp/npm-cache";
  return environment;
}

function waitForInnerAttestation(child, nonce, readyFile) {
  return new Promise((resolve, reject) => {
    let output = "";
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("exit", onExit);
      callback(value);
    };
    const onData = (chunk) => {
      const text = chunk.toString();
      output = `${output}${text}`.slice(-8_192);
      process.stdout.write(text);
      const expected = `${INNER_READY_OUTPUT} pid=${child.pid} nonce=${nonce}`;
      if (output.includes(expected) && fs.existsSync(readyFile)
        && fs.readFileSync(readyFile, "utf8") === `${nonce}\n`
        && child.exitCode === null) finish(resolve);
    };
    const onExit = (code, signal) => finish(reject, new Error(
      `Boundary inner server exited before attestation (${signal ?? code ?? "unknown"}).`,
    ));
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("exit", onExit);
  });
}

function waitForChildExit(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => child.once("exit", resolve));
}

function proxyRequest(innerPort, request, response) {
  const upstream = http.request({
    hostname: "127.0.0.1",
    port: innerPort,
    path: request.url,
    method: request.method,
    headers: request.headers,
  }, (upstreamResponse) => {
    response.writeHead(upstreamResponse.statusCode ?? 502, upstreamResponse.headers);
    upstreamResponse.pipe(response);
  });
  upstream.once("error", () => {
    if (!response.headersSent) response.writeHead(502);
    response.end("LV Zion E2E inner server unavailable.");
  });
  request.pipe(upstream);
}

function boundaryRequest(innerPort, nonce, request, response) {
  if (request.method === "GET" && request.url === ATTESTATION_PATH) {
    const body = JSON.stringify({ listenerPid: process.pid, nonce });
    response.writeHead(200, {
      "cache-control": "no-store",
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
    });
    response.end(body);
    return;
  }
  proxyRequest(innerPort, request, response);
}

async function startBoundary() {
  const argumentsList = process.argv.slice(2);
  const launcherPath = argumentValue(argumentsList, "--launcher");
  const mode = argumentValue(argumentsList, "--mode");
  if (mode !== "prototype" && mode !== "next") throw new Error("Boundary requires a supported server mode.");
  const publicPort = assertPort(argumentValue(argumentsList, "--public-port"), "public port");
  const innerPort = assertPort(argumentValue(argumentsList, "--inner-port"), "inner port");
  const root = path.resolve(argumentValue(argumentsList, "--root"));
  const readyFile = path.resolve(argumentValue(argumentsList, "--ready-file"));
  const nonce = argumentValue(argumentsList, "--nonce");
  assertFreshNonce(nonce);
  assertTemporaryRoot(root, nonce);
  const resolvedLauncherPath = path.resolve(launcherPath);
  if (!resolvedLauncherPath.startsWith(`${PROJECT_ROOT}${path.sep}`)) {
    throw new Error("Boundary requires an in-project launcher.");
  }
  const innerReadyFile = path.join(root, "inner-server-ready.nonce");
  if (!readyFile.startsWith(`${root}${path.sep}`) || !innerReadyFile.startsWith(`${root}${path.sep}`)) {
    throw new Error("Boundary readiness files must stay inside the run root.");
  }
  if (publicPort === innerPort) throw new Error("Boundary requires distinct public and inner ports.");
  await assertLoopbackPortFree(innerPort);

  let innerChild;
  let boundary;
  let stopping = false;
  let releaseBoundary;
  const boundaryRelease = new Promise((resolve) => { releaseBoundary = resolve; });
  const stop = (signal) => {
    stopping = true;
    if (innerChild && innerChild.exitCode === null) innerChild.kill(signal);
    releaseBoundary?.();
  };
  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
  try {
    boundary = http.createServer((request, response) => boundaryRequest(innerPort, nonce, request, response));
    await new Promise((resolve, reject) => {
      boundary.once("error", reject);
      boundary.listen(publicPort, "127.0.0.1", resolve);
    });
    if (stopping) throw new Error("Boundary interrupted before inner server spawn.");

    const innerEnvironment = childEnvironment({ innerPort, innerReadyFile, root, nonce });
    innerChild = spawn(
      process.execPath,
      [launcherPath, mode === "prototype" ? "--prototype-server-only" : "--server-only"],
      {
        cwd: PROJECT_ROOT,
        env: innerEnvironment,
        stdio: ["ignore", "pipe", "pipe"],
        detached: false,
      },
    );
    await waitForInnerAttestation(innerChild, nonce, innerReadyFile);

    fs.writeFileSync(readyFile, `${nonce}\n`, { encoding: "utf8", mode: 0o600 });
    const attestation = `LV_ZION_E2E_BOUNDARY_ATTESTED pid=${process.pid} nonce=${nonce}`;
    fs.writeFileSync(path.join(root, "boundary-ready.identity"), `${attestation}\n`, { encoding: "utf8", mode: 0o600 });
    process.stdout.write(`${attestation}\n`);

    const result = await new Promise((resolve) => innerChild.once("exit", (code, signal) => {
      fs.writeFileSync(path.join(root, INNER_EXIT_FILE), `${nonce}\n`, { encoding: "utf8", mode: 0o600 });
      process.stdout.write(`LV_ZION_E2E_INNER_EXITED code=${code ?? "null"} signal=${signal ?? "null"}\n`);
      resolve({ code, signal });
    }));
    if (stopping || result.signal || result.code !== 0) process.exitCode = 1;
    await boundaryRelease;
  } finally {
    if (innerChild && innerChild.exitCode === null) {
      innerChild.kill(stopping ? "SIGTERM" : "SIGKILL");
      await waitForChildExit(innerChild);
    }
    if (boundary) {
      boundary.closeAllConnections?.();
      await new Promise((resolve) => boundary.close(() => resolve()));
    }
  }
}

if (process.argv.includes(STATIC_CONFIG_GUARD_ARGUMENT)) {
  failStaticConfigBypass();
} else {
  startBoundary().catch((error) => {
    console.error(error instanceof Error ? error.message : "LV Zion E2E boundary failed.");
    process.exitCode = 1;
  });
}
