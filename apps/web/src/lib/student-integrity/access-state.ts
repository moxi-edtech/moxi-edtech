/** A provisioned identity and an observed sign-in are independent facts. */
export function studentAccessState(row: {
  acesso_liberado: boolean | null;
  usuario_auth_id: string | null;
  profile_id: string | null;
}, login: { last_login: string | null } | undefined) {
  const account = Boolean(row.acesso_liberado && row.usuario_auth_id && row.usuario_auth_id === row.profile_id);
  return {
    conta_provisionada: account,
    first_login_state: !account || !login ? "unknown" as const : login.last_login ? "signed_in" as const : "not_signed_in" as const,
    last_login: account ? login?.last_login ?? null : null,
  };
}
