import type { SupabaseClient } from "@supabase/supabase-js";
import { hasPermission, hasSomePapel, type Papel, type Permission } from "@/lib/permissions";
import { readK12SchoolAuthority } from "@/lib/auth/k12-school-authority";
import type { Database } from "~types/supabase";

type Client = SupabaseClient<Database>;

type AccessOk = {
  ok: true;
  escolaId: string;
  profileRole: string | null;
  escolaPapel: string | null;
};

type AccessFail = {
  ok: false;
  status: 401 | 403;
  error: string;
  code: string;
};

export type EscolaAccessResult = AccessOk | AccessFail;

type Options = {
  client: Client;
  userId: string;
  requestedEscolaId: string;
  requiredPermissions?: Permission[];
  allowedPapels?: ReadonlyArray<Papel>;
  route?: string;
};

const logAccessDecision = (payload: {
  route?: string;
  userId: string;
  requestedEscolaId: string;
  resolvedEscolaId?: string | null;
  decision: "allow" | "deny";
  code: string;
}) => {
  console.info(
    JSON.stringify({
      event: "escola_access_decision",
      timestamp: new Date().toISOString(),
      route: payload.route ?? null,
      user_id: payload.userId,
      requested_escola: payload.requestedEscolaId,
      resolved_escola: payload.resolvedEscolaId ?? null,
      decision: payload.decision,
      code: payload.code,
    })
  );
};

export async function assertEscolaAccessAndPermissions({
  client,
  userId,
  requestedEscolaId,
  requiredPermissions = [],
  allowedPapels = [],
  route,
}: Options): Promise<EscolaAccessResult> {
  const authority = await readK12SchoolAuthority(client, userId, requestedEscolaId);
  if (!authority) {
    logAccessDecision({ route, userId, requestedEscolaId, decision: "deny", code: "ESCOLA_ACCESS_DENIED" });
    return { ok: false, status: 403, error: "Sem permissão", code: "ESCOLA_ACCESS_DENIED" };
  }
  const { escolaId, papel: escolaPapel, profileRole, globalActor: isGlobalAdmin } = authority;
  // Preserve the existing exact setup allowlist and all-of permission contract;
  // only the live school membership may satisfy either. No global profile,
  // role column, cached context or legacy administrator link can widen it.
  if (!isGlobalAdmin && requiredPermissions.some(perm => !hasPermission(escolaPapel, perm))) {
    return { ok: false, status: 403, error: "Sem permissão", code: "PERMISSION_DENIED" };
  }
  if (!isGlobalAdmin && allowedPapels.length > 0 && !hasSomePapel(escolaPapel, allowedPapels)) {
    logAccessDecision({ route, userId, requestedEscolaId, resolvedEscolaId: escolaId, decision: "deny", code: "ROLE_NOT_ALLOWED" });
    return { ok: false, status: 403, error: "Sem permissão", code: "ROLE_NOT_ALLOWED" };
  }

  logAccessDecision({
    route,
    userId,
    requestedEscolaId,
    resolvedEscolaId: escolaId,
    decision: "allow",
    code: "ACCESS_GRANTED",
  });

  return {
    ok: true,
    escolaId,
    profileRole,
    escolaPapel: escolaPapel ? String(escolaPapel) : null,
  };
}
