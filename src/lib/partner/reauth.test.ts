import { afterEach, describe, expect, it } from "vitest";

import { AUTH_POLICY } from "./auth-policy";
import {
  setPartnerDbForTests,
  type PartnerSql,
  type SqlRunResult,
} from "./db";
import {
  requireRecentAuthentication,
  requireRecentPasskey,
} from "./reauth";
import type { PartnerActor } from "./types";

const actor = {
  sessionId: "ses_test",
  user: { id: "usr_test" },
} as PartnerActor;

function sessionDb(
  authenticationMethod: "pin" | "passkey",
  lastAuthenticatedAt: string,
): PartnerSql {
  return {
    dialect: "postgres",
    async all<T extends Record<string, unknown>>(): Promise<T[]> {
      return [];
    },
    async get<T extends Record<string, unknown>>(): Promise<T | undefined> {
      return {
        authentication_method: authenticationMethod,
        last_authenticated_at: lastAuthenticatedAt,
      } as unknown as T;
    },
    async run(): Promise<SqlRunResult> {
      return { changes: 0 };
    },
    async transaction<T>(work: (tx: PartnerSql) => Promise<T>): Promise<T> {
      return work(this);
    },
  };
}

afterEach(() => {
  setPartnerDbForTests(null);
});

describe("recent authentication policy", () => {
  it("accepts a recent PIN for ordinary member account changes", async () => {
    setPartnerDbForTests(sessionDb("pin", new Date().toISOString()));
    await expect(
      requireRecentAuthentication(actor, "changing a PIN"),
    ).resolves.toBeUndefined();
  });

  it("requires an actual passkey for privileged actions", async () => {
    setPartnerDbForTests(sessionDb("pin", new Date().toISOString()));
    await expect(
      requireRecentPasskey(actor, "publishing a schedule"),
    ).rejects.toMatchObject({
      code: "passkey_step_up_required",
      status: 403,
    });
  });

  it("rejects an expired passkey confirmation", async () => {
    // Derive "expired" from the policy so this test follows the configured
    // window (owner-tuned to 60 minutes on July 31, 2026) instead of pinning
    // its own copy of the number.
    setPartnerDbForTests(
      sessionDb(
        "passkey",
        new Date(
          Date.now() - AUTH_POLICY.recentStepUpTtlMs - 5 * 60_000,
        ).toISOString(),
      ),
    );
    await expect(
      requireRecentPasskey(actor, "publishing a schedule"),
    ).rejects.toMatchObject({
      code: "passkey_step_up_required",
      status: 403,
    });
  });
});
