// Preserve the data-plane authorization result; never fall back to another tenant.
export function academicReadError(error: unknown): { status: number; code: string; message: string } | null {
  const e = error as { code?: string; message?: string; status?: number } | null;
  if (e?.message === "SESSION_REVOKED" || e?.code === "PGRST301" || e?.status === 401) {
    return { status: 401, code: "SESSION_REVOKED", message: "A sessão expirou. Entre novamente." };
  }
  if (e?.message === "PASSWORD_ROTATION_REQUIRED") {
    return { status: 403, code: "PASSWORD_ROTATION_REQUIRED", message: "Actualize a sua palavra-passe para continuar." };
  }
  if (e?.code === "42501" || e?.status === 403) {
    return { status: 403, code: "FORBIDDEN", message: "Sem permissão para consultar estes dados." };
  }
  return null;
}
