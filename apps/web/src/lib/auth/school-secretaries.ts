/** Exact membership gate for the Director-General's staff area. */
export function canManageDirectorGeneralStaff(papel: string | null | undefined): boolean {
  return papel === "admin_financeiro";
}

/** Compatibility alias for the existing sidebar capability. */
export const canManageSchoolSecretaries = canManageDirectorGeneralStaff;
