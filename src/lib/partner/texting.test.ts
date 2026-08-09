import { describe, expect, it } from "vitest";

import type { PartnerActor } from "./types";
import { startPhoneVerification } from "./texting";

describe("phone verification module boundary", () => {
  it("does not spend Twilio verification on an account without Worship", async () => {
    const actor = {
      modules: { worship: false, rooms: true },
    } as PartnerActor;

    await expect(startPhoneVerification(actor, "+17025550123"))
      .rejects.toMatchObject({
        code: "account_not_included",
        status: 403,
      });
  });
});
