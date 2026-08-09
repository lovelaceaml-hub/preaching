export const PARTNER_MODULES = ["worship", "rooms"] as const;
export type PartnerModule = (typeof PARTNER_MODULES)[number];

export interface ModuleAccess {
  worship: boolean;
  rooms: boolean;
}

export function deriveModuleAccess(input: {
  isAppAdmin: boolean;
  hasWorshipDepartmentMembership: boolean;
  activeGrantedModules: readonly PartnerModule[];
}): ModuleAccess {
  return {
    worship:
      input.isAppAdmin ||
      input.hasWorshipDepartmentMembership ||
      input.activeGrantedModules.includes("worship"),
    rooms: input.isAppAdmin || input.activeGrantedModules.includes("rooms"),
  };
}
