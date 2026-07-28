import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import { once } from "node:events";

const projectRoot = new URL("..", import.meta.url).pathname;
const npmCache = `/private/tmp/preaching-preview-npm-cache-${process.pid}`;

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? projectRoot,
      env: { ...process.env, npm_config_cache: npmCache },
      stdio: options.capture ? ["ignore", "pipe", "inherit"] : "inherit",
    });
    let output = "";
    child.stdout?.on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve(output.trim());
      else reject(new Error(`${command} ${args.join(" ")} exited with ${code}`));
    });
  });
}

const artifact = await run("node", ["scripts/prepare-preview-deploy.mjs"], { capture: true });
let server;
try {
  await new Promise((resolve, reject) => {
    const child = spawn("npm", ["ci", "--ignore-scripts"], {
      cwd: artifact,
      env: { ...process.env, npm_config_cache: npmCache },
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`npm ci exited with ${code}`)));
  });
  await new Promise((resolve, reject) => {
    const child = spawn("npm", ["run", "build"], {
      cwd: artifact,
      env: { ...process.env, npm_config_cache: npmCache },
      stdio: "inherit",
    });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`preview build exited with ${code}`)));
  });

  const port = "43219";
  server = spawn("npm", ["run", "start", "--", "--hostname", "127.0.0.1", "--port", port], {
    cwd: artifact,
    env: { ...process.env, npm_config_cache: npmCache },
    stdio: ["ignore", "pipe", "inherit"],
  });
  server.on("error", (error) => { throw error; });

  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(origin);
      if (response.status === 200) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!ready) throw new Error("Isolated preview server did not become ready.");

  for (const [path, expected] of [["/", 200], ["/api/partner", 404], ["/api/signups", 404], ["/partner", 404]]) {
    const response = await fetch(`${origin}${path}`);
    if (response.status !== expected) {
      throw new Error(`${path} returned ${response.status}; expected ${expected}.`);
    }
  }
  console.log("Isolated preview verified: root 200; production APIs and /partner 404.");
} finally {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([once(server, "exit"), new Promise((resolve) => setTimeout(resolve, 2_000))]);
  }
  await rm(artifact, { recursive: true, force: true });
  await rm(npmCache, { recursive: true, force: true });
}
