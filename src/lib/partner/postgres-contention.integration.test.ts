import postgres from "postgres";
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { createConnection, createServer } from "node:net";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { promisify } from "node:util";
import type { PartnerSql, SqlRunResult } from "./db";
import {
  acquireCanonicalAuthorityLocks,
  transitionProfileAtomically,
  withPassedTransactionContext,
} from "./account-authority";
import { discoverAllClaimedTransitionAuthority } from "./service";

type QueryClient = Pick<postgres.Sql, "unsafe"> | postgres.TransactionSql;
type Row = Record<string, unknown>;
type PostgresParameter = postgres.ParameterOrJSON<never>;
const execFileAsync = promisify(execFile);

// pg_ctl and the postmaster it starts need a valid locale in their environment,
// or PostgreSQL on macOS aborts with "postmaster became multithreaded during
// startup". The clusters are created with --no-locale, so C matches them.
const POSTGRES_CHILD_ENVIRONMENT: NodeJS.ProcessEnv = { ...process.env, LC_ALL: "C", LANG: "C" };

const POSTGRES_BINARIES = {
  createdb: "/opt/homebrew/bin/createdb",
  dropdb: "/opt/homebrew/bin/dropdb",
  initdb: "/opt/homebrew/bin/initdb",
  pgCtl: "/opt/homebrew/bin/pg_ctl",
  pgIsReady: "/opt/homebrew/bin/pg_isready",
  postgres: "/opt/homebrew/bin/postgres",
} as const;

type DisposablePostgres = Readonly<{
  marker: string;
  databaseName: string;
  clusterRoot: string;
  socketRoot: string;
  port: number;
  url: string;
}>;

type DisposableCleanupTarget = Readonly<{
  marker: string;
  databaseName: string;
  clusterRoot: string;
  socketRoot: string;
  port?: number;
  url?: string;
  startAttempted?: boolean;
  launchProcess?: ProcessIdentity;
}>;

type CommandResult = Readonly<{ stdout: string; stderr: string }>;

type ProcessIdentity = Readonly<{
  pid: number;
  ppid: number;
  pgid: number;
  uid: number;
  executable: string;
  command: string;
  startIdentity: string;
}>;

type LaunchResult = Readonly<{
  result?: CommandResult;
  process?: ProcessIdentity;
  error?: Error;
}>;

type DisposableProcessRuntime = Readonly<{
  exec: (file: string, args: string[]) => Promise<CommandResult>;
  launch: (file: string, args: string[]) => Promise<LaunchResult>;
  readText: (file: string) => Promise<string>;
  removeRoot: (root: string) => Promise<void>;
  rootExists: (root: string) => Promise<boolean>;
  processSnapshot: () => Promise<ProcessIdentity[]>;
  currentProcessGroupId: () => Promise<number | undefined>;
  currentUid: () => number | undefined;
  kernelExecutable: (pid: number) => Promise<string | undefined>;
  resolveExecutable: (file: string) => Promise<string>;
  signalProcess: (pid: number, signal: "SIGTERM" | "SIGKILL") => Promise<void>;
  portIsOpen: (port: number) => Promise<boolean>;
  wait: (milliseconds: number) => Promise<void>;
}>;

function parseProcessSnapshot(output: string): ProcessIdentity[] {
  const processes: ProcessIdentity[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    processes.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      pgid: Number(match[3]),
      uid: Number(match[4]),
      startIdentity: match[5],
      executable: match[6],
      command: match[7],
    });
  }
  return processes;
}

async function readProcessSnapshot(): Promise<ProcessIdentity[]> {
  const result = await execFileAsync("/bin/ps", [
    "-axo", "pid=,ppid=,pgid=,uid=,lstart=,comm=,command=",
  ]);
  return parseProcessSnapshot(String(result.stdout));
}

async function readProcessIdentity(pid: number): Promise<ProcessIdentity | undefined> {
  return (await readProcessSnapshot()).find((entry) => entry.pid === pid);
}

async function readKernelExecutable(pid: number): Promise<string | undefined> {
  try {
    const result = await execFileAsync("/usr/sbin/lsof", [
      "-a", "-p", String(pid), "-d", "txt", "-Fn",
    ]);
    return String(result.stdout)
      .split(/\r?\n/)
      .find((line) => line.startsWith("n"))
      ?.slice(1);
  } catch {
    return undefined;
  }
}

function launchCommand(file: string, args: string[]): Promise<LaunchResult> {
  const child = spawn(file, args, { env: POSTGRES_CHILD_ENVIRONMENT, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  let settled = false;
  let resolveResult: (result: LaunchResult) => void = () => undefined;
  const completion = new Promise<LaunchResult>((resolve) => {
    resolveResult = resolve;
  });
  let processIdentityPromise: Promise<ProcessIdentity | undefined> = Promise.resolve(undefined);
  const settle = (result: Omit<LaunchResult, "process">) => {
    if (settled) return;
    settled = true;
    void processIdentityPromise.then((process) => resolveResult({ ...result, process }));
  };

  // Attach both terminal listeners immediately after spawn. Identity capture
  // runs concurrently and cannot cause an immediate child event to be missed.
  child.once("error", (error) => settle({
    error: error instanceof Error ? error : new Error(String(error)),
  }));
  child.once("close", (code, signal) => {
    if (code === 0) {
      settle({ result: { stdout, stderr } });
      return;
    }
    settle({
      error: new Error(`${file} exited with ${signal ?? `status ${code}`}: ${stderr.trim()}`),
    });
  });
  child.stdout?.on("data", (chunk: Buffer | string) => { stdout += chunk.toString(); });
  child.stderr?.on("data", (chunk: Buffer | string) => { stderr += chunk.toString(); });
  processIdentityPromise = child.pid === undefined
    ? Promise.resolve(undefined)
    : readProcessIdentity(child.pid).catch(() => undefined);
  return completion;
}

async function loopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a loopback port for PostgreSQL."));
        return;
      }
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

async function postgres16Version(): Promise<void> {
  const result = await execFileAsync(POSTGRES_BINARIES.postgres, ["--version"]);
  if (!/PostgreSQL.*\b16\./.test(result.stdout)) {
    throw new Error(`The local disposable PostgreSQL test requires PostgreSQL 16, got ${result.stdout.trim()}.`);
  }
}

async function waitForPostgres(port: number, socketRoot: string): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      await execFileAsync(POSTGRES_BINARIES.pgIsReady, [
        "-h", "127.0.0.1", "-p", String(port), "-d", "postgres",
      ]);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw new Error(`Disposable PostgreSQL did not become ready at 127.0.0.1:${port} (${socketRoot}).`);
}

async function portIsOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const client = createConnection({ host: "127.0.0.1", port });
    const finish = (open: boolean) => {
      client.destroy();
      resolve(open);
    };
    client.once("connect", () => finish(true));
    client.once("error", () => finish(false));
    client.setTimeout(500, () => finish(false));
  });
}

async function pathExists(candidate: string): Promise<boolean> {
  try {
    await access(candidate);
    return true;
  } catch {
    return false;
  }
}

const disposableProcessRuntime: DisposableProcessRuntime = {
  exec: async (file, args) => {
    const result = await execFileAsync(file, args);
    return { stdout: String(result.stdout), stderr: String(result.stderr) };
  },
  launch: launchCommand,
  readText: async (file) => String(await readFile(file, "utf8")),
  removeRoot: (root) => rm(root, { recursive: true, force: true }),
  rootExists: pathExists,
  processSnapshot: readProcessSnapshot,
  currentProcessGroupId: async () => (await readProcessSnapshot())
    .find((entry) => entry.pid === process.pid)?.pgid,
  currentUid: () => (typeof process.getuid === "function" ? process.getuid() : undefined),
  kernelExecutable: readKernelExecutable,
  resolveExecutable: async (file) => realpath(file).catch(() => file),
  signalProcess: async (pid, signal) => {
    process.kill(pid, signal);
  },
  portIsOpen,
  wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

type PostmasterState = Readonly<{
  exists: boolean;
  valid: boolean;
  pid?: number;
  startIdentity?: string;
}>;

async function readPostmasterState(
  clusterRoot: string,
  runtime: DisposableProcessRuntime,
): Promise<PostmasterState> {
  let contents: string;
  try {
    contents = await runtime.readText(path.join(clusterRoot, "postmaster.pid"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { exists: false, valid: true };
    }
    return { exists: true, valid: false };
  }
  const lines = contents.split(/\r?\n/);
  const pid = Number(lines[0]);
  const dataDirectory = lines[1] ? path.resolve(lines[1]) : "";
  const startIdentity = lines[2]?.trim();
  const valid = Number.isSafeInteger(pid) && pid > 0
    && dataDirectory === path.resolve(clusterRoot)
    && Boolean(startIdentity);
  return valid ? { exists: true, valid: true, pid, startIdentity } : { exists: true, valid: false };
}

type DisposablePostgresObservation = Readonly<{
  statusAlive: boolean;
  portOpen: boolean;
  ready: boolean;
  liveOwnedPids: number[];
  currentPostmasterVerified: boolean;
  ownershipUnproven: boolean;
  identityConflict: boolean;
  startupUnresolved: boolean;
}>;

type OwnedProcessTracker = {
  processes: Map<number, ProcessIdentity>;
  launchProcess?: ProcessIdentity;
  postmasterPid?: number;
  postmasterStartIdentity?: string;
  everPostmasterOwned: boolean;
  startupPollsExhausted: boolean;
};

function commandTokens(command: string): string[] {
  return command.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
}

function hasDataDirectoryArgument(command: string, clusterRoot: string): boolean {
  const tokens = commandTokens(command);
  return tokens.some((token, index) => token === "-D" && tokens[index + 1] === clusterRoot);
}

function normalizeStartIdentity(startIdentity: string): string {
  const compact = startIdentity.trim().replace(/\s+/g, " ");
  if (/^\d+$/.test(compact)) {
    const numeric = Number(compact);
    if (Number.isSafeInteger(numeric)) return String(numeric < 1_000_000_000_000 ? numeric * 1000 : numeric);
  }
  const timestamp = Date.parse(compact);
  return Number.isNaN(timestamp) ? compact : String(timestamp);
}

function sameStartIdentity(expected: string, current: string): boolean {
  const normalizedExpected = normalizeStartIdentity(expected);
  const normalizedCurrent = normalizeStartIdentity(current);
  return normalizedExpected === normalizedCurrent;
}

function sameProcessIdentity(expected: ProcessIdentity, current: ProcessIdentity): boolean {
  return sameStartIdentity(expected.startIdentity, current.startIdentity)
    && expected.pgid === current.pgid
    && expected.uid === current.uid
    && expected.executable === current.executable
    && expected.command === current.command;
}

async function canonicalProcessExecutable(
  identity: ProcessIdentity,
  runtime: DisposableProcessRuntime,
): Promise<string> {
  const kernelExecutable = await runtime.kernelExecutable(identity.pid);
  return kernelExecutable ? runtime.resolveExecutable(kernelExecutable) : "";
}

async function isExactPostmaster(
  identity: ProcessIdentity,
  target: DisposableCleanupTarget,
  runtime: DisposableProcessRuntime,
  expectedExecutable: string,
  currentUid: number | undefined,
  currentProcessGroupId: number | undefined,
): Promise<boolean> {
  return currentUid !== undefined
    && identity.uid === currentUid
    && currentProcessGroupId !== undefined
    && identity.pgid !== currentProcessGroupId
    && (await canonicalProcessExecutable(identity, runtime)) === expectedExecutable
    && hasDataDirectoryArgument(identity.command, target.clusterRoot);
}

async function isPostgresDescendant(
  identity: ProcessIdentity,
  runtime: DisposableProcessRuntime,
  expectedExecutable: string,
  currentUid: number | undefined,
): Promise<boolean> {
  return currentUid !== undefined
    && identity.uid === currentUid
    && (await canonicalProcessExecutable(identity, runtime)) === expectedExecutable;
}

async function isExactPgCtlLaunch(
  identity: ProcessIdentity,
  target: DisposableCleanupTarget,
  runtime: DisposableProcessRuntime,
  expectedExecutable: string,
  currentUid: number | undefined,
  currentProcessGroupId: number | undefined,
): Promise<boolean> {
  return currentUid !== undefined
    && identity.uid === currentUid
    && currentProcessGroupId !== undefined
    && identity.pgid !== currentProcessGroupId
    && (await canonicalProcessExecutable(identity, runtime)) === expectedExecutable
    && hasDataDirectoryArgument(identity.command, target.clusterRoot);
}

async function observeDisposablePostgres(
  target: DisposableCleanupTarget,
  runtime: DisposableProcessRuntime,
  tracker: OwnedProcessTracker,
): Promise<DisposablePostgresObservation> {
  let statusAlive = false;
  try {
    await runtime.exec(POSTGRES_BINARIES.pgCtl, ["-D", target.clusterRoot, "status"]);
    statusAlive = true;
  } catch {
    statusAlive = false;
  }
  let ownershipUnproven = false;
  let identityConflict = false;
  let processSnapshot: ProcessIdentity[];
  try {
    processSnapshot = await runtime.processSnapshot();
  } catch {
    processSnapshot = [];
    ownershipUnproven = true;
  }
  const currentUid = runtime.currentUid();
  const currentProcessGroupId = await runtime.currentProcessGroupId().catch(() => undefined);
  const postmaster = await readPostmasterState(target.clusterRoot, runtime);
  if (!postmaster.valid && postmaster.exists && tracker.processes.size === 0) {
    ownershipUnproven = true;
  }
  if (postmaster.valid && postmaster.startIdentity) {
    if (tracker.postmasterStartIdentity
      && normalizeStartIdentity(tracker.postmasterStartIdentity)
        !== normalizeStartIdentity(postmaster.startIdentity)) {
      identityConflict = true;
    }
    tracker.postmasterStartIdentity ??= normalizeStartIdentity(postmaster.startIdentity);
  }
  const expectedPostgres = await runtime.resolveExecutable(POSTGRES_BINARIES.postgres);
  const expectedPgCtl = await runtime.resolveExecutable(POSTGRES_BINARIES.pgCtl);
  const processByPid = new Map(processSnapshot.map((entry) => [entry.pid, entry]));
  const liveOwnedPids: number[] = [];
  let currentPostmasterVerified = false;

  if (postmaster.valid && postmaster.pid !== undefined) {
    const master = processByPid.get(postmaster.pid);
    if (master) {
      if (!(await isExactPostmaster(
        master,
        target,
        runtime,
        expectedPostgres,
        currentUid,
        currentProcessGroupId,
      ))) {
        identityConflict = true;
      } else if (!postmaster.startIdentity
        || !sameStartIdentity(postmaster.startIdentity, master.startIdentity)) {
        identityConflict = true;
      } else {
        const retained = tracker.processes.get(master.pid);
        if (retained && !sameProcessIdentity(retained, master)) identityConflict = true;
        tracker.processes.set(master.pid, retained ?? master);
        tracker.postmasterPid = master.pid;
        tracker.everPostmasterOwned = true;
        currentPostmasterVerified = true;
      }
    } else if (tracker.processes.size === 0) {
      ownershipUnproven = true;
    }
  }

  const master = postmaster.valid && postmaster.pid !== undefined
    ? processByPid.get(postmaster.pid)
    : undefined;
  if (master && !identityConflict) {
    const descendants = new Set<number>();
    const pending = [master.pid];
    while (pending.length > 0) {
      const parentPid = pending.shift();
      if (parentPid === undefined) continue;
      for (const candidate of processSnapshot) {
        if (candidate.ppid !== parentPid || descendants.has(candidate.pid)) continue;
        descendants.add(candidate.pid);
        pending.push(candidate.pid);
      }
    }
    for (const descendantPid of descendants) {
      const descendant = processByPid.get(descendantPid);
      if (!descendant) continue;
      if (!(await isPostgresDescendant(
        descendant,
        runtime,
        expectedPostgres,
        currentUid,
      ))) {
        identityConflict = true;
        continue;
      }
      const retained = tracker.processes.get(descendant.pid);
      if (retained && !sameProcessIdentity(retained, descendant)) identityConflict = true;
      tracker.processes.set(descendant.pid, retained ?? descendant);
      tracker.everPostmasterOwned = true;
    }
    const allowedGroupMembers = new Set([master.pid, ...descendants, ...tracker.processes.keys()]);
    for (const member of processSnapshot.filter((entry) => entry.pgid === master.pgid)) {
      if (member.pgid === currentProcessGroupId || !allowedGroupMembers.has(member.pid)) {
        identityConflict = true;
      }
    }
  }

  if (tracker.launchProcess) {
    const currentLaunch = processByPid.get(tracker.launchProcess.pid);
    if (currentLaunch) {
      if (!sameProcessIdentity(tracker.launchProcess, currentLaunch)
        || !(await isExactPgCtlLaunch(
          currentLaunch,
          target,
          runtime,
          expectedPgCtl,
          currentUid,
          currentProcessGroupId,
        ))) {
        identityConflict = true;
      } else {
        liveOwnedPids.push(currentLaunch.pid);
      }
    }
  }

  for (const [pid, retained] of tracker.processes) {
    const current = processByPid.get(pid);
    if (!current) continue;
    if (!sameProcessIdentity(retained, current)) {
      identityConflict = true;
      continue;
    }
    if ((await canonicalProcessExecutable(current, runtime)) !== expectedPostgres) {
      identityConflict = true;
      continue;
    }
    liveOwnedPids.push(pid);
  }

  let portOpen = false;
  let ready = false;
  if (target.port !== undefined) {
    portOpen = await runtime.portIsOpen(target.port);
    try {
      await runtime.exec(POSTGRES_BINARIES.pgIsReady, [
        "-h", "127.0.0.1", "-p", String(target.port), "-d", target.databaseName,
      ]);
      ready = true;
    } catch {
      ready = false;
    }
  }
  const startupUnresolved = Boolean(
    target.startAttempted && tracker.startupPollsExhausted && !tracker.everPostmasterOwned,
  );
  return {
    statusAlive,
    portOpen,
    ready,
    liveOwnedPids: [...new Set(liveOwnedPids)],
    currentPostmasterVerified,
    ownershipUnproven,
    identityConflict,
    startupUnresolved,
  };
}

function observationRequiresStop(observation: DisposablePostgresObservation): boolean {
  return observation.statusAlive
    || observation.portOpen
    || observation.ready
    || observation.liveOwnedPids.length > 0
    || observation.ownershipUnproven
    || observation.identityConflict
    || observation.startupUnresolved;
}

function isTrackedDescendant(pid: number, tracker: OwnedProcessTracker): boolean {
  if (tracker.postmasterPid === undefined || pid === tracker.postmasterPid) return false;
  const visited = new Set<number>();
  let current = tracker.processes.get(pid);
  while (current && !visited.has(current.pid)) {
    if (current.ppid === tracker.postmasterPid) return true;
    visited.add(current.pid);
    current = tracker.processes.get(current.ppid);
  }
  return false;
}

async function refreshSignalTarget(
  target: DisposableCleanupTarget,
  runtime: DisposableProcessRuntime,
  tracker: OwnedProcessTracker,
  pid: number,
): Promise<{ observation: DisposablePostgresObservation; allowed: boolean }> {
  const observation = await observeDisposablePostgres(target, runtime, tracker);
  const allowed = !observation.ownershipUnproven
    && !observation.identityConflict
    && observation.liveOwnedPids.includes(pid)
    && (observation.currentPostmasterVerified || isTrackedDescendant(pid, tracker));
  return { observation, allowed };
}

async function waitForDisposablePostgresStopped(
  target: DisposableCleanupTarget,
  runtime: DisposableProcessRuntime,
  tracker: OwnedProcessTracker,
): Promise<DisposablePostgresObservation> {
  let observation = await observeDisposablePostgres(target, runtime, tracker);
  for (let attempt = 0; attempt < 40 && observationRequiresStop(observation); attempt += 1) {
    await runtime.wait(50);
    observation = await observeDisposablePostgres(target, runtime, tracker);
  }
  return observation;
}

async function waitForDisposablePostgresStartToSettle(
  target: DisposableCleanupTarget,
  runtime: DisposableProcessRuntime,
  tracker: OwnedProcessTracker,
  observation: DisposablePostgresObservation,
): Promise<DisposablePostgresObservation> {
  for (let attempt = 0; attempt < 120 && !observationRequiresStop(observation); attempt += 1) {
    await runtime.wait(50);
    observation = await observeDisposablePostgres(target, runtime, tracker);
  }
  if (!tracker.everPostmasterOwned) tracker.startupPollsExhausted = true;
  observation = await observeDisposablePostgres(target, runtime, tracker);
  return observation;
}

async function waitForQuorumWaiter(observer: postgres.Sql): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const waiting = await observer.unsafe<Row[]>(
      `SELECT EXISTS (
         SELECT 1
           FROM pg_locks
          WHERE locktype = 'advisory'
            AND granted = FALSE
            AND classid::BIGINT = (728014520191 >> 32)
            AND objid::BIGINT = (728014520191 & 4294967295)
       ) AS waiting`,
    );
    if (waiting[0]?.waiting === true) return;
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error("Connection one did not reach the held app-admin quorum lock.");
}

async function startDisposablePostgres(): Promise<DisposablePostgres> {
  await postgres16Version();
  const marker = `lv_zion_${randomBytes(16).toString("hex")}`;
  const clusterRoot = await mkdtemp(path.join("/private/tmp", `${marker}-cluster-`));
  const socketRoot = path.join(clusterRoot, "socket");
  const logPath = path.join(clusterRoot, "postgres.log");
  const databaseName = marker;
  let port: number | undefined;
  let startAttempted = false;
  let launchProcess: ProcessIdentity | undefined;
  try {
    port = await loopbackPort();
    await execFileAsync(POSTGRES_BINARIES.initdb, [
      "--no-locale", "--encoding=UTF8", "--auth=trust", "-D", clusterRoot,
    ]);
    await mkdir(socketRoot);
    startAttempted = true;
    const launch = await disposableProcessRuntime.launch(POSTGRES_BINARIES.pgCtl, [
      "-D", clusterRoot,
      "-o", `-h 127.0.0.1 -k ${socketRoot} -p ${port}`,
      "-l", logPath,
      "start",
    ]);
    launchProcess = launch.process;
    if (launch.error) throw launch.error;
    await waitForPostgres(port, socketRoot);
    await execFileAsync(POSTGRES_BINARIES.createdb, [
      "-h", "127.0.0.1", "-p", String(port), databaseName,
    ]);
    const url = `postgresql://127.0.0.1:${port}/${databaseName}`;
    const parsed = new URL(url);
    if (parsed.hostname !== "127.0.0.1" || parsed.pathname.slice(1) !== databaseName
      || !databaseName.startsWith("lv_zion_")) {
      throw new Error("Disposable PostgreSQL URL failed the loopback and marker checks.");
    }
    return { marker, databaseName, clusterRoot, socketRoot, port, url };
  } catch (error) {
    const cleanupTarget: DisposableCleanupTarget = {
      marker,
      databaseName,
      clusterRoot,
      socketRoot,
      port,
      startAttempted,
      launchProcess,
    };
    try {
      await cleanupDisposablePostgres(cleanupTarget, disposableProcessRuntime);
    } catch (cleanupError) {
      const attemptLabel = startAttempted ? "after the PostgreSQL start attempt" : "before the PostgreSQL start attempt";
      throw new AggregateError(
        [error, cleanupError],
        `Disposable PostgreSQL cleanup failed ${attemptLabel}; the exact root was preserved.`,
      );
    }
    throw error;
  }
}

async function cleanupDisposablePostgres(
  target: DisposableCleanupTarget,
  runtime: DisposableProcessRuntime,
): Promise<void> {
  if (target.url) {
    const parsed = new URL(target.url);
    if (parsed.hostname !== "127.0.0.1"
      || parsed.pathname.slice(1) !== target.databaseName
      || (target.port !== undefined && Number(parsed.port) !== target.port)) {
      throw new Error("Refusing cleanup for a disposable PostgreSQL URL outside loopback.");
    }
  }
  if (target.databaseName !== target.marker
    || !target.databaseName.startsWith("lv_zion_")
    || path.dirname(path.resolve(target.clusterRoot)) !== "/private/tmp"
    || !path.basename(target.clusterRoot).startsWith(target.marker)
    || !path.resolve(target.socketRoot).startsWith(`${path.resolve(target.clusterRoot)}${path.sep}`)) {
    throw new Error("Refusing cleanup for an unverified disposable PostgreSQL target.");
  }
  const tracker: OwnedProcessTracker = {
    processes: new Map(),
    launchProcess: target.launchProcess,
    everPostmasterOwned: false,
    startupPollsExhausted: false,
  };
  const cleanupErrors: unknown[] = [];
  let observation = await observeDisposablePostgres(target, runtime, tracker);
  if (target.startAttempted && !observationRequiresStop(observation)) {
    observation = await waitForDisposablePostgresStartToSettle(target, runtime, tracker, observation);
  }

  const exactPostgresOwnership = observation.currentPostmasterVerified
    && !observation.ownershipUnproven
    && !observation.identityConflict;
  if (observationRequiresStop(observation) && exactPostgresOwnership) {
    if (target.port !== undefined) {
      await runtime.exec(POSTGRES_BINARIES.dropdb, [
        "-h", "127.0.0.1", "-p", String(target.port), target.databaseName,
      ]).catch(() => undefined);
    }
    observation = await observeDisposablePostgres(target, runtime, tracker);
    if (observation.currentPostmasterVerified && observation.ownershipUnproven === false
      && observation.identityConflict === false) {
      await runtime.exec(POSTGRES_BINARIES.pgCtl, [
        "-D", target.clusterRoot, "-m", "fast", "stop",
      ]).catch(() => undefined);
      observation = await waitForDisposablePostgresStopped(target, runtime, tracker);
    }
  }

  if (observationRequiresStop(observation) && observation.currentPostmasterVerified
    && observation.ownershipUnproven === false && observation.identityConflict === false) {
    observation = await observeDisposablePostgres(target, runtime, tracker);
    if (observation.currentPostmasterVerified && observation.ownershipUnproven === false
      && observation.identityConflict === false) {
      await runtime.exec(POSTGRES_BINARIES.pgCtl, [
        "-D", target.clusterRoot, "-m", "immediate", "stop",
      ]).catch(() => undefined);
      observation = await waitForDisposablePostgresStopped(target, runtime, tracker);
    }
  }

  if (observationRequiresStop(observation) && observation.ownershipUnproven === false
    && observation.identityConflict === false && tracker.everPostmasterOwned) {
    for (const pid of [...observation.liveOwnedPids]) {
      const refreshed = await refreshSignalTarget(target, runtime, tracker, pid);
      observation = refreshed.observation;
      if (!refreshed.allowed) break;
      await runtime.signalProcess(pid, "SIGTERM").catch(() => undefined);
    }
    observation = await waitForDisposablePostgresStopped(target, runtime, tracker);
  }

  if (observationRequiresStop(observation) && observation.ownershipUnproven === false
    && observation.identityConflict === false && tracker.everPostmasterOwned) {
    for (const pid of [...observation.liveOwnedPids]) {
      const refreshed = await refreshSignalTarget(target, runtime, tracker, pid);
      observation = refreshed.observation;
      if (!refreshed.allowed) break;
      await runtime.signalProcess(pid, "SIGKILL").catch(() => undefined);
    }
    observation = await waitForDisposablePostgresStopped(target, runtime, tracker);
  }

  if (observationRequiresStop(observation)) {
    cleanupErrors.push(new Error(
      `Disposable PostgreSQL is still alive or could not be proven stopped; preserved ${target.clusterRoot}.`,
    ));
  } else {
    await runtime.removeRoot(target.clusterRoot).catch((error) => cleanupErrors.push(error));
    if (await runtime.rootExists(target.clusterRoot)) {
      cleanupErrors.push(new Error(`Disposable PostgreSQL root was not removed: ${target.clusterRoot}.`));
    }
  }
  if (cleanupErrors.length > 0) {
    throw new AggregateError(
      cleanupErrors,
      `Disposable PostgreSQL cleanup failed; preserved ${target.clusterRoot}.`,
    );
  }
}

async function stopDisposablePostgres(target: DisposablePostgres): Promise<void> {
  await cleanupDisposablePostgres(target, disposableProcessRuntime);
}

describe("launchCommand terminal events", () => {
  it("captures an immediate close without waiting for identity lookup", async () => {
    const launch = await launchCommand("/bin/sh", ["-c", "exit 0"]);
    expect(launch.error).toBeUndefined();
    expect(launch.result).toEqual({ stdout: "", stderr: "" });
  });

  it("captures an immediate spawn error without missing the error event", async () => {
    const launch = await launchCommand("/private/tmp/lv_zion_missing-launch-command", []);
    expect(launch.result).toBeUndefined();
    expect(launch.error).toBeInstanceOf(Error);
  });
});

describe("disposable PostgreSQL cleanup", () => {
  const fixtureUid = 501;
  const fixtureRunnerGroup = 9999;

  type FixtureRuntimeOptions = Readonly<{
    target: DisposableCleanupTarget;
    processSnapshot: () => ProcessIdentity[];
    postmaster: () => string | undefined;
    kernelExecutable?: (pid: number) => string | undefined;
    launch?: () => LaunchResult;
    fast?: () => CommandResult;
    immediate?: () => CommandResult;
    signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => Promise<void>;
    wait?: () => Promise<void>;
  }>;

  function fixtureRuntime(options: FixtureRuntimeOptions): {
    runtime: DisposableProcessRuntime;
    calls: string[];
    events: string[];
    wasRemoved: () => boolean;
  } {
    const calls: string[] = [];
    const events: string[] = [];
    let lastSnapshot: ProcessIdentity[] = [];
    let removed = false;
    const runtime: DisposableProcessRuntime = {
      exec: async (file, args) => {
        calls.push(`${file}:${args.join(" ")}`);
        events.push(`exec:${file}:${args.join(" ")}`);
        if (file === POSTGRES_BINARIES.pgCtl && args.at(-1) === "status") {
          if (lastSnapshot.length > 0) {
            return { stdout: "pg_ctl: server is running (PID: 4242)\n", stderr: "" };
          }
          throw new Error("pg_ctl: no server running");
        }
        if (file === POSTGRES_BINARIES.pgCtl && args.includes("fast")) {
          return options.fast?.() ?? { stdout: "", stderr: "" };
        }
        if (file === POSTGRES_BINARIES.pgCtl && args.includes("immediate")) {
          return options.immediate?.() ?? { stdout: "", stderr: "" };
        }
        if (file === POSTGRES_BINARIES.pgIsReady) {
          if (lastSnapshot.length > 0) return { stdout: "accepting connections\n", stderr: "" };
          throw new Error("no response");
        }
        return { stdout: "", stderr: "" };
      },
      launch: async () => options.launch?.() ?? { result: { stdout: "", stderr: "" } },
      readText: async () => {
        const contents = options.postmaster();
        if (contents !== undefined) return contents;
        const error = new Error("postmaster.pid is absent") as NodeJS.ErrnoException;
        error.code = "ENOENT";
        throw error;
      },
      removeRoot: async () => {
        expect(options.processSnapshot()).toEqual([]);
        removed = true;
        calls.push("removeRoot");
      },
      rootExists: async () => !removed,
      processSnapshot: async () => {
        events.push("processSnapshot");
        lastSnapshot = options.processSnapshot();
        return lastSnapshot;
      },
      currentProcessGroupId: async () => fixtureRunnerGroup,
      currentUid: () => fixtureUid,
      kernelExecutable: async (pid) => options.kernelExecutable?.(pid)
        ?? lastSnapshot.find((entry) => entry.pid === pid)?.executable,
      resolveExecutable: async (file) => file,
      signalProcess: async (pid, signal) => {
        events.push(`signal:${pid}:${signal}`);
        await options.signal(pid, signal);
      },
      portIsOpen: async () => lastSnapshot.length > 0,
      wait: async () => {
        events.push("wait");
        await options.wait?.();
      },
    };
    return { runtime, calls, events, wasRemoved: () => removed };
  }

  function fixtureProcess(
    pid: number,
    ppid: number,
    pgid: number,
    executable: string,
    command: string,
    startIdentity: string,
  ): ProcessIdentity {
    return { pid, ppid, pgid, uid: fixtureUid, executable, command, startIdentity };
  }

  it("tracks an invisible timed-out start until owned processes emerge, then kills every retained PID", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_emerge",
      databaseName: "lv_zion_cleanup_emerge",
      clusterRoot: "/private/tmp/lv_zion_cleanup_emerge-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_emerge-cluster/socket",
      port: 65432,
      url: "postgresql://127.0.0.1:65432/lv_zion_cleanup_emerge",
      startAttempted: true,
      launchProcess: fixtureProcess(
        4200,
        fixtureRunnerGroup,
        4200,
        "/opt/homebrew/bin/pg_ctl",
        " /opt/homebrew/bin/pg_ctl -D /private/tmp/lv_zion_cleanup_emerge-cluster start",
        "launch-start",
      ),
    };
    const master = fixtureProcess(
      4242,
      1,
      4242,
      "/opt/homebrew/bin/postgres",
      `/opt/homebrew/bin/postgres -D ${target.clusterRoot}`,
      "master-start",
    );
    const child = fixtureProcess(
      4243,
      4242,
      4242,
      "/opt/homebrew/bin/postgres",
      "postgres: writer process",
      "child-start",
    );
    const launch = target.launchProcess;
    let settleWaits = 0;
    let masterAlive = true;
    let childAlive = true;
    const visibleProcesses = () => {
      if (settleWaits < 3) return [];
      return [
        ...(masterAlive ? [master] : []),
        ...(childAlive ? [child] : []),
      ];
    };
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => visibleProcesses(),
      postmaster: () => settleWaits >= 3
        ? `4242\n${target.clusterRoot}\nmaster-start\n`
        : undefined,
      launch: () => ({ process: launch, error: new Error("pg_ctl start timed out") }),
      fast: () => { throw new Error("fast stop timed out"); },
      immediate: () => { throw new Error("immediate stop timed out"); },
      signal: async (pid, signal) => {
        if (signal === "SIGTERM" && pid === master.pid) masterAlive = false;
        if (signal === "SIGKILL" && pid === child.pid) childAlive = false;
      },
      wait: async () => { settleWaits += 1; },
    });

    const launchResult = await fixture.runtime.launch(POSTGRES_BINARIES.pgCtl, ["-D", target.clusterRoot, "start"]);
    expect(launchResult.error).toBeInstanceOf(Error);
    await cleanupDisposablePostgres(target, fixture.runtime);
    expect(fixture.wasRemoved()).toBe(true);
    expect(fixture.calls.some((call) => call.includes("-m fast stop"))).toBe(true);
    expect(fixture.calls.some((call) => call.includes("-m immediate stop"))).toBe(true);
    expect(settleWaits).toBeGreaterThanOrEqual(3);
    expect(fixture.events.indexOf("wait")).toBeLessThan(
      fixture.events.findIndex((event) => event.includes(`${POSTGRES_BINARIES.dropdb}:`)),
    );
    expect(fixture.events.filter((event) => event.startsWith("signal:"))).toEqual([
      `signal:${master.pid}:SIGTERM`,
      `signal:${child.pid}:SIGTERM`,
      `signal:${child.pid}:SIGKILL`,
    ]);
  });

  it("deletes an owned root only after normal stop and all stopped checks", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_normal",
      databaseName: "lv_zion_cleanup_normal",
      clusterRoot: "/private/tmp/lv_zion_cleanup_normal-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_normal-cluster/socket",
      port: 65433,
      url: "postgresql://127.0.0.1:65433/lv_zion_cleanup_normal",
    };
    const master = fixtureProcess(
      4244,
      1,
      4244,
      "/opt/homebrew/bin/postgres",
      `/opt/homebrew/bin/postgres -D ${target.clusterRoot}`,
      "normal-start",
    );
    let alive = true;
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => alive ? [master] : [],
      postmaster: () => alive ? `4244\n${target.clusterRoot}\nnormal-start\n` : undefined,
      fast: () => { alive = false; return { stdout: "stopped\n", stderr: "" }; },
      signal: async () => { throw new Error("normal cleanup must not signal"); },
    });
    await cleanupDisposablePostgres(target, fixture.runtime);
    expect(fixture.wasRemoved()).toBe(true);
    expect(fixture.calls.findIndex((call) => call.startsWith(`${POSTGRES_BINARIES.dropdb}:`))).toBeLessThan(
      fixture.calls.findIndex((call) => call.includes("-m fast stop")),
    );
    expect(fixture.events.indexOf("processSnapshot")).toBeLessThan(
      fixture.events.findIndex((event) => event.startsWith(`exec:${POSTGRES_BINARIES.dropdb}:`)),
    );
    expect(fixture.events.some((event) => event.startsWith("signal:"))).toBe(false);
    expect(fixture.calls.some((call) => call.includes("-m immediate stop"))).toBe(false);
  });

  it("rejects a master whose kernel executable is not PostgreSQL", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_wrong_master",
      databaseName: "lv_zion_cleanup_wrong_master",
      clusterRoot: "/private/tmp/lv_zion_cleanup_wrong_master-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_wrong_master-cluster/socket",
      port: 65438,
      url: "postgresql://127.0.0.1:65438/lv_zion_cleanup_wrong_master",
    };
    const master = fixtureProcess(
      4250,
      1,
      4250,
      "/opt/homebrew/bin/postgres",
      `/opt/homebrew/bin/postgres -D ${target.clusterRoot}`,
      "wrong-master-start",
    );
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => [master],
      postmaster: () => `4250\n${target.clusterRoot}\nwrong-master-start\n`,
      kernelExecutable: () => "/usr/bin/other",
      signal: async () => { throw new Error("wrong master must not be signaled"); },
    });
    await expect(cleanupDisposablePostgres(target, fixture.runtime)).rejects.toThrow(/preserved/);
    expect(fixture.wasRemoved()).toBe(false);
    expect(fixture.events.some((event) => event.startsWith("signal:"))).toBe(false);
    expect(fixture.events.some((event) => event.includes(`${POSTGRES_BINARIES.dropdb}:`))).toBe(false);
    expect(fixture.events.some((event) => event.includes("-m fast stop"))).toBe(false);
    expect(fixture.events.some((event) => event.includes("-m immediate stop"))).toBe(false);
  });

  it("rejects a descendant whose kernel executable is not PostgreSQL", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_wrong_descendant",
      databaseName: "lv_zion_cleanup_wrong_descendant",
      clusterRoot: "/private/tmp/lv_zion_cleanup_wrong_descendant-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_wrong_descendant-cluster/socket",
      port: 65439,
      url: "postgresql://127.0.0.1:65439/lv_zion_cleanup_wrong_descendant",
    };
    const master = fixtureProcess(
      4251,
      1,
      4251,
      "/opt/homebrew/bin/postgres",
      `/opt/homebrew/bin/postgres -D ${target.clusterRoot}`,
      "wrong-descendant-master",
    );
    const child = fixtureProcess(
      4252,
      master.pid,
      master.pgid,
      "/opt/homebrew/bin/postgres",
      "postgres: writer process",
      "wrong-descendant-child",
    );
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => [master, child],
      postmaster: () => `4251\n${target.clusterRoot}\nwrong-descendant-master\n`,
      kernelExecutable: (pid) => pid === child.pid ? "/usr/bin/other" : master.executable,
      signal: async () => { throw new Error("wrong descendant must not be signaled"); },
    });
    await expect(cleanupDisposablePostgres(target, fixture.runtime)).rejects.toThrow(/preserved/);
    expect(fixture.wasRemoved()).toBe(false);
    expect(fixture.events.some((event) => event.startsWith("signal:"))).toBe(false);
    expect(fixture.events.some((event) => event.includes(`${POSTGRES_BINARIES.dropdb}:`))).toBe(false);
    expect(fixture.events.some((event) => event.includes("-m fast stop"))).toBe(false);
    expect(fixture.events.some((event) => event.includes("-m immediate stop"))).toBe(false);
  });

  it("does not use pg_ctl after the master disappears and signals only a fresh descendant", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_master_disappears",
      databaseName: "lv_zion_cleanup_master_disappears",
      clusterRoot: "/private/tmp/lv_zion_cleanup_master_disappears-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_master_disappears-cluster/socket",
      port: 65440,
      url: "postgresql://127.0.0.1:65440/lv_zion_cleanup_master_disappears",
    };
    const master = fixtureProcess(
      4253,
      1,
      4253,
      "/opt/homebrew/bin/postgres",
      `/opt/homebrew/bin/postgres -D ${target.clusterRoot}`,
      "master-disappears-start",
    );
    const child = fixtureProcess(
      4254,
      master.pid,
      master.pgid,
      "/opt/homebrew/bin/postgres",
      "postgres: writer process",
      "master-disappears-child",
    );
    let masterAlive = true;
    let childAlive = true;
    const signals: string[] = [];
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => [
        ...(masterAlive ? [master] : []),
        ...(childAlive ? [child] : []),
      ],
      postmaster: () => masterAlive
        ? `4253\n${target.clusterRoot}\nmaster-disappears-start\n`
        : undefined,
      fast: () => {
        masterAlive = false;
        return { stdout: "stopped\n", stderr: "" };
      },
      immediate: () => { throw new Error("stale master must not reach immediate pg_ctl"); },
      signal: async (pid, signal) => {
        signals.push(`${pid}:${signal}`);
        if (pid === master.pid) throw new Error("disappeared master must not be signaled");
        if (pid === child.pid && signal === "SIGTERM") childAlive = false;
      },
    });
    await cleanupDisposablePostgres(target, fixture.runtime);
    expect(fixture.wasRemoved()).toBe(true);
    expect(fixture.calls.some((call) => call.includes("-m fast stop"))).toBe(true);
    expect(fixture.calls.some((call) => call.includes("-m immediate stop"))).toBe(false);
    expect(signals).toEqual([`${child.pid}:SIGTERM`]);
  });

  it("rejects a stale reused PID without signaling or deleting the root", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_stale",
      databaseName: "lv_zion_cleanup_stale",
      clusterRoot: "/private/tmp/lv_zion_cleanup_stale-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_stale-cluster/socket",
      port: 65434,
      url: "postgresql://127.0.0.1:65434/lv_zion_cleanup_stale",
    };
    const first = fixtureProcess(
      4245,
      1,
      4245,
      "/opt/homebrew/bin/postgres",
      `/opt/homebrew/bin/postgres -D ${target.clusterRoot}`,
      "start-one",
    );
    const reused = { ...first, startIdentity: "start-two" };
    let polls = 0;
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => { polls += 1; return [polls === 1 ? first : reused]; },
      postmaster: () => `4245\n${target.clusterRoot}\nstart-one\n`,
      fast: () => { throw new Error("fast stop failed"); },
      immediate: () => { throw new Error("immediate stop failed"); },
      signal: async () => { throw new Error("stale PID must not be signaled"); },
    });
    await expect(cleanupDisposablePostgres(target, fixture.runtime)).rejects.toThrow(/preserved/);
    expect(fixture.wasRemoved()).toBe(false);
    expect(fixture.events.some((event) => event.startsWith("signal:"))).toBe(false);
  });

  it("rejects the current process group without signaling inferred members", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_mixed",
      databaseName: "lv_zion_cleanup_mixed",
      clusterRoot: "/private/tmp/lv_zion_cleanup_mixed-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_mixed-cluster/socket",
      port: 65435,
      url: "postgresql://127.0.0.1:65435/lv_zion_cleanup_mixed",
    };
    const master = fixtureProcess(
      4246,
      1,
      fixtureRunnerGroup,
      "/opt/homebrew/bin/postgres",
      `/opt/homebrew/bin/postgres -D ${target.clusterRoot}`,
      "mixed-start",
    );
    const unrelated = fixtureProcess(
      4247,
      1,
      fixtureRunnerGroup,
      "/usr/bin/other",
      "/usr/bin/other",
      "other-start",
    );
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => [master, unrelated],
      postmaster: () => `4246\n${target.clusterRoot}\nmixed-start\n`,
      signal: async () => { throw new Error("mixed process group must not be signaled"); },
    });
    await expect(cleanupDisposablePostgres(target, fixture.runtime)).rejects.toThrow(/preserved/);
    expect(fixture.wasRemoved()).toBe(false);
    expect(fixture.events.some((event) => event.startsWith("signal:"))).toBe(false);
    expect(fixture.events.some((event) => event.includes(`${POSTGRES_BINARIES.dropdb}:`))).toBe(false);
    expect(fixture.events.some((event) => event.includes("-m fast stop"))).toBe(false);
  });

  it("rejects a mixed process group without signaling unrelated members", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_mixed_group",
      databaseName: "lv_zion_cleanup_mixed_group",
      clusterRoot: "/private/tmp/lv_zion_cleanup_mixed_group-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_mixed_group-cluster/socket",
      port: 65437,
      url: "postgresql://127.0.0.1:65437/lv_zion_cleanup_mixed_group",
    };
    const master = fixtureProcess(
      4248,
      1,
      4248,
      "/opt/homebrew/bin/postgres",
      `/opt/homebrew/bin/postgres -D ${target.clusterRoot}`,
      "mixed-group-start",
    );
    const unrelated = fixtureProcess(
      4249,
      1,
      4248,
      "/usr/bin/other",
      "/usr/bin/other",
      "unrelated-start",
    );
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => [master, unrelated],
      postmaster: () => `4248\n${target.clusterRoot}\nmixed-group-start\n`,
      signal: async () => { throw new Error("mixed process group must not be signaled"); },
    });
    await expect(cleanupDisposablePostgres(target, fixture.runtime)).rejects.toThrow(/preserved/);
    expect(fixture.wasRemoved()).toBe(false);
    expect(fixture.events.some((event) => event.startsWith("signal:"))).toBe(false);
    expect(fixture.events.some((event) => event.includes(`${POSTGRES_BINARIES.dropdb}:`))).toBe(false);
    expect(fixture.events.some((event) => event.includes("-m fast stop"))).toBe(false);
  });

  it("preserves an unresolved attempted-start root after bounded invisible polling", async () => {
    const target: DisposableCleanupTarget = {
      marker: "lv_zion_cleanup_unresolved",
      databaseName: "lv_zion_cleanup_unresolved",
      clusterRoot: "/private/tmp/lv_zion_cleanup_unresolved-cluster",
      socketRoot: "/private/tmp/lv_zion_cleanup_unresolved-cluster/socket",
      port: 65436,
      url: "postgresql://127.0.0.1:65436/lv_zion_cleanup_unresolved",
      startAttempted: true,
    };
    let fixtureTeardown = false;
    const fixture = fixtureRuntime({
      target,
      processSnapshot: () => [],
      postmaster: () => undefined,
      fast: () => { throw new Error("fast stop unavailable"); },
      immediate: () => { throw new Error("immediate stop unavailable"); },
      signal: async () => { throw new Error("unresolved start must not be signaled"); },
    });
    try {
      await expect(cleanupDisposablePostgres(target, fixture.runtime)).rejects.toThrow(/preserved/);
    } finally {
      fixtureTeardown = true;
    }
    expect(fixture.wasRemoved()).toBe(false);
    expect(fixtureTeardown).toBe(true);
    expect(fixture.events.some((event) => event.startsWith("signal:"))).toBe(false);
    expect(fixture.events.some((event) => event.includes(`${POSTGRES_BINARIES.dropdb}:`))).toBe(false);
    expect(fixture.events.some((event) => event.includes("-m fast stop"))).toBe(false);
  });
});

function numbered(query: string): string {
  let index = 0;
  return query.replace(/\?/g, () => `$${++index}`);
}

class LocalPostgresPartnerSql implements PartnerSql {
  readonly dialect = "postgres" as const;

  constructor(
    private readonly client: QueryClient,
    private readonly root?: postgres.Sql,
    private readonly calls: string[] = [],
    private readonly onQuery?: (query: string, params: unknown[]) => void,
  ) {}

  async all<T extends Row>(query: string, params: unknown[] = []): Promise<T[]> {
    this.calls.push(query);
    this.onQuery?.(query, params);
    return (await this.client.unsafe<T[]>(numbered(query), params as PostgresParameter[])) as T[];
  }

  async get<T extends Row>(query: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.all<T>(query, params))[0];
  }

  async run(query: string, params: unknown[] = []): Promise<SqlRunResult> {
    this.calls.push(query);
    this.onQuery?.(query, params);
    const result = await this.client.unsafe(numbered(query), params as PostgresParameter[]);
    return { changes: Number(result.count ?? 0) };
  }

  async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
    if (!this.root) throw new Error("Nested local PostgreSQL transactions are unsupported.");
    return (await this.root.begin(async (connection) => work(
      new LocalPostgresPartnerSql(connection, undefined, this.calls, this.onQuery),
    ))) as T;
  }
}

const target = "usr_contention_target000000000000000";
const inviter = "usr_contention_inviter000000000000000";
const ageGroup = "age_contention000000000000000000000";
const group = "grp_contention000000000000000000000";
const invitation = "inv_contention000000000000000000000";
const enrollment = "ens_contention000000000000000000000";
const session = "ses_contention000000000000000000000";
const targetAppointment = "gra_contention_target000000000000000";
const inviterAppointment = "gra_contention_inviter000000000000000";

describe.sequential("Section 4A local PostgreSQL contention", () => {
  let connectionOne: postgres.Sql;
  let connectionTwo: postgres.Sql;
  let observer: postgres.Sql;
  let disposable: DisposablePostgres;

  beforeAll(async () => {
    disposable = await startDisposablePostgres();
    connectionOne = postgres(disposable.url, { max: 1, prepare: false });
    connectionTwo = postgres(disposable.url, { max: 1, prepare: false });
    observer = postgres(disposable.url, { max: 1, prepare: false });
    const migrationDirectory = path.join(process.cwd(), "migrations", "partner");
    const migrationFiles = (await readdir(migrationDirectory))
      .filter((file) => /^\d{3}_[a-z0-9_]+\.sql$/.test(file))
      .sort()
      .filter((file) => Number(file.slice(0, 3)) <= 44);
    await connectionOne.unsafe(`
      DO $$
      BEGIN
        CREATE ROLE service_role;
      EXCEPTION WHEN duplicate_object THEN
        NULL;
      END
      $$;
    `);
    await connectionOne.unsafe(`
      CREATE TABLE clusters (
        id INTEGER PRIMARY KEY,
        region TEXT NOT NULL,
        name TEXT NOT NULL,
        cross_streets TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        sort INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE locations (
        id INTEGER PRIMARY KEY,
        cluster_id INTEGER NOT NULL REFERENCES clusters(id),
        name TEXT NOT NULL,
        chain TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL DEFAULT 'grocery',
        address TEXT NOT NULL DEFAULT '',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        traffic INTEGER NOT NULL DEFAULT 2
      );
      INSERT INTO clusters(id, region, name) VALUES (1, 'West', 'Fictional test cluster');
      INSERT INTO locations(id, cluster_id, name, address)
        VALUES (1, 1, 'Fictional test location', '1 Test Street');
    `);
    for (const file of migrationFiles) {
      await connectionOne.unsafe(await readFile(path.join(migrationDirectory, file), "utf8"));
    }
    await connectionOne.unsafe(`
      INSERT INTO partner_profiles(id, display_name, active, created_at, updated_at)
      VALUES
        ('${target}', 'Contention target', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT),
        ('${inviter}', 'Contention inviter', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_password_credentials(user_id, password_salt, password_hash)
      VALUES
        ('${target}', decode(repeat('73', 16), 'hex'), decode(repeat('74', 64), 'hex')),
        ('${inviter}', decode(repeat('75', 16), 'hex'), decode(repeat('76', 64), 'hex'));
      INSERT INTO partner_global_role_appointments(
        id, user_id, role, started_at, appointed_by_user_id, appointment_reason
      ) VALUES
        ('${targetAppointment}', '${target}', 'app_admin', CURRENT_TIMESTAMP, '${target}', 'Contention target administrator'),
        ('${inviterAppointment}', '${inviter}', 'app_admin', CURRENT_TIMESTAMP, '${target}', 'Contention backup administrator');
      INSERT INTO partner_sessions(
        id, token_hash, user_id, expires_at, created_at, last_seen_at,
        profile_lifecycle_version, auth_generation, authentication_method,
        idle_expires_at, absolute_expires_at, last_authenticated_at
      ) VALUES (
        '${session}', decode(repeat('72', 32), 'hex'), '${target}',
        '2099-01-01T00:00:00Z', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
        1, 2, 'password', '2099-01-01T00:00:00Z',
        '2099-01-02T00:00:00Z', CURRENT_TIMESTAMP
      );
      INSERT INTO partner_age_groups(id, name, sort_order, created_at, updated_at)
      VALUES ('${ageGroup}', 'Contention age group', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_groups(id, age_group_id, name, sort_order, created_at, updated_at)
      VALUES ('${group}', '${ageGroup}', 'Contention group', 1, CURRENT_TIMESTAMP::TEXT, CURRENT_TIMESTAMP::TEXT);
      INSERT INTO partner_invitations(
        id, token_hash, inviter_user_id, role, age_group_id, group_id,
        expires_at, accepted_by_user_id, created_at
      ) VALUES (
        '${invitation}', 'contention-invitation-token', '${inviter}', 'member',
        '${ageGroup}', '${group}', '2099-01-01T00:00:00Z', NULL, CURRENT_TIMESTAMP::TEXT
      );
    `);
  }, 30_000);

  afterAll(async () => {
    const cleanupErrors: unknown[] = [];
    for (const connection of [connectionOne, connectionTwo, observer]) {
      try {
        await connection?.end({ timeout: 0 });
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    if (disposable) {
      try {
        await stopDisposablePostgres(disposable);
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError(cleanupErrors, "Contention test cleanup failed.");
    }
  });

  it("rejects a stale application witness after a concurrent invitation claim, then retries with invitation-first locks", async () => {
    const calls: string[] = [];
    let releaseClaim: (() => void) | undefined;
    let signalQuorumHeld: (() => void) | undefined;
    const quorumHeld = new Promise<void>((resolve) => {
      signalQuorumHeld = resolve;
    });
    let signalTransitionStarted: (() => void) | undefined;
    const transitionStarted = new Promise<void>((resolve) => {
      signalTransitionStarted = resolve;
    });
    let signalQuorumAttempted: (() => void) | undefined;
    const quorumAttempted = new Promise<void>((resolve) => {
      signalQuorumAttempted = resolve;
    });

    const claimingTransaction = connectionTwo.begin(async (tx) => {
      await tx.unsafe("SELECT pg_advisory_xact_lock(728014520191)");
      signalQuorumHeld?.();
      await new Promise<void>((resolve) => {
        releaseClaim = resolve;
      });
      await tx.unsafe(
        `UPDATE partner_invitations
            SET accepted_by_user_id = $1
          WHERE id = $2`,
        [target, invitation],
      );
      await tx.unsafe(
        `INSERT INTO partner_restricted_enrollment_sessions
          (id, token_hash, user_id, purpose, invitation_id, created_at, expires_at)
         VALUES ($1, decode(repeat('71', 32), 'hex'), $2, 'invitation', $3,
                 CURRENT_TIMESTAMP, '2099-01-01T00:00:00Z')`,
        [enrollment, target, invitation],
      );
    });

    await quorumHeld;
    const staleTransition = withPassedTransactionContext(
      new LocalPostgresPartnerSql(connectionOne, connectionOne, calls, (query, params) => {
        if (query.includes("pg_advisory_xact_lock(?)") && params[0] === 728014520191) {
          signalQuorumAttempted?.();
        }
      }),
      async (adapter) => {
        const isolation = await adapter.get<Row>("SHOW transaction_isolation");
        if (String(isolation?.transaction_isolation ?? "").toLowerCase() !== "read committed") {
          throw new Error("Contention proof requires READ COMMITTED isolation.");
        }
        const staleAuthority = await discoverAllClaimedTransitionAuthority(adapter, target);
      signalTransitionStarted?.();
      await acquireCanonicalAuthorityLocks(adapter, {
        userIds: [target, ...staleAuthority.userIds],
        leadershipScopeKeys: staleAuthority.leadershipScopeKeys,
        domainAdvisoryKeys: staleAuthority.domainAdvisoryKeys,
        partnerInvitationIds: staleAuthority.partnerInvitationIds,
        worshipInvitationIds: staleAuthority.worshipInvitationIds,
        needsAppAdminQuorum: true,
        includeLifecycleEvent: true,
        transitionWitness: {
          targetUserId: target,
          actorUserId: target,
          userIds: [target, ...staleAuthority.userIds],
          domainAdvisoryKeys: staleAuthority.domainAdvisoryKeys,
          leadershipScopeKeys: staleAuthority.leadershipScopeKeys,
          partnerInvitationIds: staleAuthority.partnerInvitationIds,
          worshipInvitationIds: staleAuthority.worshipInvitationIds,
        },
      });
      return transitionProfileAtomically(adapter, {
        userId: target,
        fromState: "operational",
        toState: "suspended",
        expectedLifecycleVersion: 1,
        expectedAccountRevision: 2,
        expectedAuthGeneration: 2,
        active: false,
        actorUserId: target,
        sessionId: session,
        eventType: "suspended",
        reasonCode: "account_suspended",
        reason: "Contention witness race",
        canonicalAuthority: {
          userIds: [target, ...staleAuthority.userIds],
          leadershipScopeKeys: staleAuthority.leadershipScopeKeys,
          domainAdvisoryKeys: staleAuthority.domainAdvisoryKeys,
          partnerInvitationIds: staleAuthority.partnerInvitationIds,
          worshipInvitationIds: staleAuthority.worshipInvitationIds,
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
          transitionWitness: {
            targetUserId: target,
            actorUserId: target,
            userIds: [target, ...staleAuthority.userIds],
            domainAdvisoryKeys: staleAuthority.domainAdvisoryKeys,
            leadershipScopeKeys: staleAuthority.leadershipScopeKeys,
            partnerInvitationIds: staleAuthority.partnerInvitationIds,
            worshipInvitationIds: staleAuthority.worshipInvitationIds,
          },
        },
      });
      },
    );

    await transitionStarted;
    await quorumAttempted;
    await waitForQuorumWaiter(observer);
    releaseClaim?.();
    await claimingTransaction;
    await expect(staleTransition).rejects.toThrow(/exact discovered authority set/);

    const afterRace = await connectionOne.unsafe<Row[]>(
      `SELECT active, lifecycle_version, account_revision, auth_generation
         FROM partner_profiles WHERE id = $1`,
      [target],
    );
    expect(afterRace[0]).toMatchObject({
      active: 1,
      lifecycle_version: "1",
      account_revision: "2",
      auth_generation: "2",
    });
    expect((await connectionOne.unsafe<Row[]>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_account_lifecycle_events WHERE user_id = $1",
      [target],
    ))[0]?.count).toBe(0);
    expect((await connectionOne.unsafe<Row[]>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_sessions WHERE user_id = $1 AND revoked_at IS NOT NULL",
      [target],
    ))[0]?.count).toBe(0);
    expect((await connectionOne.unsafe<Row[]>(
      "SELECT COUNT(*)::INTEGER AS count FROM partner_sessions WHERE user_id = $1",
      [target],
    ))[0]?.count).toBe(1);

    const retryCalls: string[] = [];
    const retry = await withPassedTransactionContext(
      new LocalPostgresPartnerSql(connectionOne, connectionOne, retryCalls) as PartnerSql,
      async (tx) => {
        const authority = await discoverAllClaimedTransitionAuthority(tx, target);
        await acquireCanonicalAuthorityLocks(tx, {
          userIds: [target, ...authority.userIds],
          leadershipScopeKeys: authority.leadershipScopeKeys,
          domainAdvisoryKeys: authority.domainAdvisoryKeys,
          partnerInvitationIds: authority.partnerInvitationIds,
          worshipInvitationIds: authority.worshipInvitationIds,
          needsAppAdminQuorum: true,
          includeLifecycleEvent: true,
          transitionWitness: {
            targetUserId: target,
            actorUserId: target,
            userIds: [target, ...authority.userIds],
            domainAdvisoryKeys: authority.domainAdvisoryKeys,
            leadershipScopeKeys: authority.leadershipScopeKeys,
            partnerInvitationIds: authority.partnerInvitationIds,
            worshipInvitationIds: authority.worshipInvitationIds,
          },
        });
        const profile = await tx.get<Row>(
          "SELECT lifecycle_state, lifecycle_version, account_revision, auth_generation FROM partner_profiles WHERE id = ?",
          [target],
        );
        return transitionProfileAtomically(tx, {
          userId: target,
          fromState: String(profile?.lifecycle_state),
          toState: "suspended",
          expectedLifecycleVersion: Number(profile?.lifecycle_version),
          expectedAccountRevision: Number(profile?.account_revision),
          expectedAuthGeneration: Number(profile?.auth_generation),
          active: false,
          actorUserId: target,
          sessionId: session,
          eventType: "suspended",
          reasonCode: "account_suspended",
          reason: "Contention retry",
          canonicalAuthority: {
            userIds: [target, ...authority.userIds],
            leadershipScopeKeys: authority.leadershipScopeKeys,
            domainAdvisoryKeys: authority.domainAdvisoryKeys,
            partnerInvitationIds: authority.partnerInvitationIds,
            worshipInvitationIds: authority.worshipInvitationIds,
            needsAppAdminQuorum: true,
            includeLifecycleEvent: true,
            transitionWitness: {
              targetUserId: target,
              actorUserId: target,
              userIds: [target, ...authority.userIds],
              domainAdvisoryKeys: authority.domainAdvisoryKeys,
              leadershipScopeKeys: authority.leadershipScopeKeys,
              partnerInvitationIds: authority.partnerInvitationIds,
              worshipInvitationIds: authority.worshipInvitationIds,
            },
          },
        });
      },
    );
    expect(retry).toMatchObject({ lifecycle_state: "suspended", lifecycle_version: "2" });
    const invitationLock = retryCalls.findIndex((query) =>
      query.includes("FROM partner_invitations") && query.includes("FOR UPDATE"));
    const profileLock = retryCalls.findIndex((query) =>
      query.includes("FROM partner_profiles") && query.includes("FOR UPDATE"));
    expect(invitationLock).toBeGreaterThanOrEqual(0);
    expect(profileLock).toBeGreaterThanOrEqual(0);
    expect(invitationLock).toBeLessThan(profileLock);
  }, 30_000);
});
