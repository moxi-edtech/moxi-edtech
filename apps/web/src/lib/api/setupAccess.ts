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
  | { ok: true; escolaId: string }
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
}: {
  supabase: unknown;
  user: User;
  requestedEscolaId: string;
  route: string;
}): Promise<SetupAccessResult> {
  const result = await assertEscolaAccessAndPermissions({
    client: supabase as any,
    userId: user.id,
    requestedEscolaId,
    allowedPapels: PAPEL_GROUP_ESCOLA_ADMIN_SETUP,
    route,
  });

  if (!result.ok) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: result.error, code: result.code },
        { status: result.status },
      ),
    };
  }

  return { ok: true, escolaId: result.escolaId };
}
