import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { DEFAULT_PREACHING_ROOT } from "./repository-paths.mjs";

function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: options.capture ? ["ignore", "pipe", "inherit"] : "inherit",
    });
    let output = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code === 0) resolve(output.trim());
      else reject(new Error(`${command} ${args.join(" ")} exited with ${code ?? signal}`));
    });
  });
}

const npmCache = await mkdtemp(join(tmpdir(), "preaching-preview-npm-cache-"));
const env = { ...process.env, npm_config_cache: npmCache };
let artifact;
let server;
let serverClosed;

try {
  artifact = await run(process.execPath, ["scripts/prepare-preview-deploy.mjs"], {
    cwd: DEFAULT_PREACHING_ROOT,
    env,
    capture: true,
  });
  await run("npm", ["ci", "--ignore-scripts"], { cwd: artifact, env });
  await run("npm", ["run", "build"], { cwd: artifact, env });

  server = spawn(process.execPath, [
    "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "0",
  ], { cwd: artifact, env, stdio: ["ignore", "pipe", "inherit"] });
  serverClosed = new Promise((resolve) => { server.once("close", resolve); });
  const serverFailure = once(server, "exit").then(([code, signal]) => {
    throw new Error(`Isolated preview server exited with ${code ?? signal}`);
  });
  let output = "";
  server.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });

  const origin = await Promise.race([serverFailure, waitForReady()]);
  async function waitForReady() {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const origin = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (origin) {
        try {
          const response = await fetch(origin, { signal: AbortSignal.timeout(1_000) });
          await response.body?.cancel();
          if (response.ok) return origin;
        } catch {
          // Next has announced the port but may still be initializing.
        }
      }
      await delay(250);
    }
    throw new Error(`Isolated preview server did not become ready.\n${output}`);
  }

  for (const [path, expected] of [["/", 200], ["/api/partner", 404], ["/api/signups", 404], ["/partner", 404]]) {
    const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(5_000) });
    await response.body?.cancel();
    if (response.status !== expected) {
      throw new Error(`${path} returned ${response.status}; expected ${expected}.`);
    }
  }
  console.log("Isolated preview verified: root 200; production APIs and /partner 404.");
} finally {
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    server.kill("SIGTERM");
    const closed = await Promise.race([
      serverClosed.then(() => true),
      delay(2_000, false, { ref: false }),
    ]);
    if (!closed) server.kill("SIGKILL");
  }
  await serverClosed;
  await Promise.all([artifact && rm(artifact, { recursive: true, force: true }), rm(npmCache, { recursive: true, force: true })]);
}
