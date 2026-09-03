import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const recoverySource = readFileSync(
  fileURLToPath(new URL("./recovery.ts", import.meta.url)),
  "utf8",
);

function discoverySource(): string {
  const start = recoverySource.indexOf("async function recoveryIssueDiscovery");
  const end = recoverySource.indexOf("\n}\n\nfunction rowsMatch", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return recoverySource.slice(start, end);
}

function issuanceSource(): string {
  const start = recoverySource.indexOf("export async function issueRecoveryLink");
  const end = recoverySource.indexOf("\n\nexport async function acceptRecoveryLink", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return recoverySource.slice(start, end);
}

describe("recovery issuance discovery contract", () => {
  it("uses one ordered database read at a time with no concurrent fan-out", () => {
    const source = discoverySource();
    expect(source).not.toContain("Promise.all");
    expect(source.match(/await db\.(?:all|get)<Row>\(/g)).toHaveLength(4);

    const reads = [
      "const actorGlobal = await db.all<Row>(",
      "const actorScoped = await db.all<Row>(",
      "const actorPlacement = await db.get<Row>(",
      "const targetPlacement = await db.get<Row>(",
    ];
    let previous = -1;
    for (const read of reads) {
      const current = source.indexOf(read);
      expect(current).toBeGreaterThan(previous);
      previous = current;
    }
  });

  it("derives recovery expiry from the database clock and the frozen policy TTL", () => {
    const source = issuanceSource();
    expect(source).toContain("created_at, expires_at)");
    expect(source).toContain("CURRENT_TIMESTAMP + (?::BIGINT * INTERVAL '1 millisecond')");
    expect(source).toContain("AUTH_POLICY.recoveryTokenTtlMs");
    expect(source).toContain("SELECT created_at, expires_at FROM partner_recovery_tokens");
    expect(source).not.toContain("Date.now()");
    expect(source).not.toContain("new Date(");
    expect(recoverySource).toContain("expires_at > CURRENT_TIMESTAMP");
  });
});
