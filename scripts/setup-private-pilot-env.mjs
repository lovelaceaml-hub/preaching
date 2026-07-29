import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const environmentPath = process.env.PREACHING_PRIVATE_PILOT_ENV_PATH?.trim()
  ? path.resolve(process.env.PREACHING_PRIVATE_PILOT_ENV_PATH)
  : path.join(process.cwd(), ".env.local");
const original = existsSync(environmentPath)
  ? readFileSync(environmentPath, "utf8")
  : "";
const lines = original
  .split(/\r?\n/)
  .filter((line) =>
    line.trim() &&
    !line.startsWith("PREACHING_PRIVATE_PILOT_AUTO_ADMIN=")
  );
const keyName = "PARTNER_MINISTRY_ENCRYPTION_KEY_V1";
const keyIndex = lines.findIndex((line) => line.startsWith(`${keyName}=`));
if (keyIndex < 0) {
  lines.push(`${keyName}=${randomBytes(32).toString("base64")}`);
} else if (!lines[keyIndex].slice(keyName.length + 1).trim()) {
  lines[keyIndex] = `${keyName}=${randomBytes(32).toString("base64")}`;
}
writeFileSync(environmentPath, `${lines.join("\n")}\n`, {
  encoding: "utf8",
  mode: 0o600,
});
chmodSync(environmentPath, 0o600);
console.log("Private-pilot encryption is configured locally.");
