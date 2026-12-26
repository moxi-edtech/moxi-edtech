import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { assertEscolaAccessAndPermissions } from "@/lib/api/assertEscolaAccessAndPermissions";
import { PAPEL_GROUP_ESCOLA_ADMIN_SETUP } from "@/lib/permissions";
import { resolveVerifiedUser } from "@/lib/auth/verified-user";

type SetupAuthClient = {
  auth: {
    getUser: () => Promise<{
      data: { user: User | null };
      error: { message: string; status?: number } | null;
    }>;
    getSession?: () => Promise<{ data: { session: { access_token?: string } | null }; error: unknown }>;
  };
};

export type SetupAuthResult =
  | { ok: true; user: User }
  | { ok: false; response: NextResponse };

/**
 * The only authentication hop for setup routes. Callers must reuse the
 * returned user for authorization instead of calling getUser again.
 */
export async function authenticateSetupRequest(
  supabase: SetupAuthClient,
): Promise<SetupAuthResult> {
  try {
    const { user: verifiedUser, error } = await resolveVerifiedUser(supabase as never);
    const data = { user: verifiedUser as User | null };
    if (error) {
      const status = error.status;
      if (status === 400 || status === 401) {
        return { ok: false, response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
      }
      return { ok: false, response: NextResponse.json({ ok: false, error: error.message }, { status: 401 }) };
    }
    if (!data?.user) {
      return { ok: false, response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
    }
    return { ok: true, user: data.user };
  } catch {
    return { ok: false, response: NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 }) };
  }
}

export type SetupAccessResult =
  | { ok: true; escolaId: string; scope: "full" | "academic" }
  | { ok: false; response: NextResponse };

/**
 * One shared tenant/role resolution for every setup route. The user comes from
 * authenticateSetupRequest, so this never calls GoTrue again.
 */
export async function resolveSetupAccess({
  supabase,
  user,
  requestedEscolaId,
  route,
  allowAcademicScope = false,
  authorizeAcademic,
}: {
  supabase: unknown;
  user: User;
  requestedEscolaId: string;
  route: string;
  /** Só leitura do snapshot: DG/DP entram com projecção académica filtrada
   * server-side. Escritores (assign etc.) nunca ligam isto. */
  allowAcademicScope?: boolean;
  /** Autorizador injectado pela rota (grades.read). Não importar aqui
   * disciplinas/authority.server: setupAccess é importado por testes
   * node e essa cadeia puxa `server-only`. */
  authorizeAcademic?: (escolaId: string) => Promise<boolean>;
}): Promise<SetupAccessResult> {
  const result = await assertEscolaAccessAndPermissions({
    client: supabase as any,
    userId: user.id,
    requestedEscolaId,
    allowedPapels: PAPEL_GROUP_ESCOLA_ADMIN_SETUP,
    route,
  });

  if (!result.ok && allowAcademicScope) {
    const academic = await assertEscolaAccessAndPermissions({
      client: supabase as any, userId: user.id, requestedEscolaId,
      allowedPapels: ["diretor", "diretor_pedagogico"], route,
    });
    if (academic.ok && authorizeAcademic && await authorizeAcademic(academic.escolaId)) {
      return { ok: true, escolaId: academic.escolaId, scope: "academic" };
    }
  }
  if (!result.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: result.error, code: result.code },
        { status: result.status },
      ),
    };
  }

  return { ok: true, escolaId: result.escolaId, scope: "full" };
}
