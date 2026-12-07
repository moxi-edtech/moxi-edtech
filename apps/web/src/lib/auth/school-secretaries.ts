/** The secretary creation surface is not a generic Operações capability. */
export function canManageSchoolSecretaries(papel: string | null | undefined): boolean {
  return papel === "admin_financeiro";
}
