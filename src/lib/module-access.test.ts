import { describe, expect, it } from "vitest";
import { deriveModuleAccess } from "./module-access";

describe("deriveModuleAccess", () => {
  it("applies the grant, Worship membership, and administrator rules", () => {
    expect(deriveModuleAccess({
      isAppAdmin: false,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: [],
    })).toEqual({ worship: false, rooms: false });

    expect(deriveModuleAccess({
      isAppAdmin: false,
      hasWorshipDepartmentMembership: true,
      activeGrantedModules: [],
    })).toEqual({ worship: true, rooms: false });

    expect(deriveModuleAccess({
      isAppAdmin: false,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: ["worship", "rooms"],
    })).toEqual({ worship: true, rooms: true });

    expect(deriveModuleAccess({
      isAppAdmin: true,
      hasWorshipDepartmentMembership: false,
      activeGrantedModules: [],
    })).toEqual({ worship: true, rooms: true });
  });
});
