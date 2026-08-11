import { describe, expect, it } from "vitest";

import { worshipPreviewSnapshot } from "./preview-fixture";
import { applyWorshipPreviewPersona } from "./preview-persona";

describe("authenticated Worship Test-mode personas", () => {
  it("lets an administrator review every lower-authority persona without granting it production authority", () => {
    const adminSnapshot = {
      ...worshipPreviewSnapshot,
      capabilities: {
        ...worshipPreviewSnapshot.capabilities,
        accountRole: "admin" as const,
        canManageOrganization: true,
      },
    };

    const member = applyWorshipPreviewPersona(adminSnapshot, "member");
    const presider = applyWorshipPreviewPersona(adminSnapshot, "presider");
    const coordinator = applyWorshipPreviewPersona(adminSnapshot, "coordinator");
    const administrator = applyWorshipPreviewPersona(adminSnapshot, "administrator");

    expect(member.snapshot.capabilities.canManageOrganization).toBe(false);
    expect(member.snapshot.capabilities.coordinatedDepartmentIds).toEqual([]);
    expect(member.songAccess).toEqual({ canView: true, canEdit: false, canAdminister: false });
    expect(presider.songAccess).toEqual({ canView: true, canEdit: true, canAdminister: false });
    expect(coordinator.snapshot.capabilities.coordinatedDepartmentIds).toEqual([
      "wdep_preview",
    ]);
    expect(coordinator.snapshot.capabilities.canManageOrganization).toBe(false);
    expect(administrator.snapshot.capabilities.canManageOrganization).toBe(true);
  });

  it("never elevates a member or coordinator through the persona query", () => {
    const memberSnapshot = {
      ...worshipPreviewSnapshot,
      capabilities: {
        ...worshipPreviewSnapshot.capabilities,
        accountRole: "member" as const,
        coordinatedDepartmentIds: [],
        canManageOrganization: false,
      },
    };
    const coordinatorSnapshot = {
      ...worshipPreviewSnapshot,
      capabilities: {
        ...worshipPreviewSnapshot.capabilities,
        canManageOrganization: false,
      },
    };

    expect(
      applyWorshipPreviewPersona(memberSnapshot, "administrator").persona,
    ).toBe("member");
    expect(
      applyWorshipPreviewPersona(coordinatorSnapshot, "administrator").persona,
    ).toBe("coordinator");
  });
});
