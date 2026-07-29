import { spawn } from "node:child_process";
import path from "node:path";

const requestedPort = process.env.PREACHING_PRIVATE_PILOT_PORT?.trim() || "3012";
if (!/^\d{2,5}$/.test(requestedPort)) {
  throw new Error("PREACHING_PRIVATE_PILOT_PORT must be a valid local port.");
}

const nextBinary = path.join(
  process.cwd(),
  "node_modules",
  "next",
  "dist",
  "bin",
  "next",
);
const child = spawn(
  process.execPath,
  [nextBinary, "start", "--hostname", "127.0.0.1", "--port", requestedPort],
  {
    env: process.env,
    stdio: ["inherit", "pipe", "pipe"],
  },
);

let warmupStarted = false;
let childExited = false;

const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

async function warmPrivatePilot() {
  if (warmupStarted) return;
  warmupStarted = true;
  const origin = `http://127.0.0.1:${requestedPort}`;
  let lastError = "the local server did not respond";
  for (let attempt = 0; attempt < 60 && !childExited; attempt += 1) {
    try {
      const shell = await fetch(`${origin}/partner`, {
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      if (!shell.ok) throw new Error(`page returned ${shell.status}`);
      const identity = await fetch(`${origin}/api/partner/me`, {
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      if (!identity.ok) throw new Error(`identity returned ${identity.status}`);
      console.log(`Private pilot is warmed and ready at ${origin}/partner`);
      return;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      await wait(500);
    }
  }
  if (!childExited) {
    console.error(
      "Private pilot started, but automatic warmup did not finish:",
      lastError,
    );
  }
}

child.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
});
child.stderr.on("data", (chunk) => {
  process.stderr.write(chunk);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on("exit", (code, signal) => {
  childExited = true;
  process.exitCode = code ?? (signal ? 0 : 1);
});

void warmPrivatePilot();
