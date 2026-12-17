import { createServiceRoleClient } from "@moxi/tenant-sdk";
import { NextResponse } from "next/server";
import { supabaseRouteClient } from "@/lib/supabaseServer";
import { PayloadLimitError, readJsonWithLimit } from "@/lib/http/readJsonWithLimit";
import { isSuperAdminRole } from "@/lib/auth/requireSuperAdminAccess";
import { isAuditSchoolId, membershipAllowsPortal, parseClientAudit } from "@/lib/audit/client-event";
import type { Database } from "~types/supabase";

const AUDIT_MAX_JSON_BYTES = 64 * 1024;
const deny = () => NextResponse.json({ ok: false, error: "Evento não autorizado." }, { status: 403 });

export async function POST(req: Request) {
  try {
    const event = parseClientAudit(await readJsonWithLimit(req, { maxBytes: AUDIT_MAX_JSON_BYTES }));
    if (!event) return NextResponse.json({ ok: false, error: "Evento inválido." }, { status: 400 });

    const s = await supabaseRouteClient();
    const { data: { user }, error: authError } = await s.auth.getUser();
    if (authError || !user) return NextResponse.json({ ok: false, error: "Não autenticado." }, { status: 401 });

    const { data: profile, error: profileError } = await s.from("profiles")
      .select("role, current_escola_id, escola_id").eq("user_id", user.id).is("deleted_at", null).maybeSingle();
    if (profileError || !profile) return deny();
    const global = isSuperAdminRole(profile.role);
    let escolaId: string | null = null;
    let actorRole: string = profile.role;

    if (event.action === "PAGE_VIEW") {
      if (event.portal === "super_admin" && !global) return deny();
      // Global navigation must not inherit the last selected school.
      escolaId = event.escolaId ?? (event.portal === "super_admin" ? null : profile.current_escola_id ?? profile.escola_id);
      if (escolaId !== null && !isAuditSchoolId(escolaId)) return deny();
      if (global) {
        if (event.portal !== "super_admin" && !escolaId) return deny();
        if (escolaId) {
          const { data: school, error } = await s.from("escolas").select("id").eq("id", escolaId).maybeSingle();
          if (error || !school) return deny();
        }
      } else {
        if (!escolaId) return deny();
        // No cached authorization or fallback to editable profile tenant fields.
        const { data: member, error } = await s.from("escola_users")
          .select("papel").eq("escola_id", escolaId).eq("user_id", user.id).maybeSingle();
        if (error || !member || !membershipAllowsPortal(event.portal, member.papel)) return deny();
        actorRole = member.papel;
      }
    }

    // Keep the existing stream. Browser reports cannot set actor, free text, target
    // IDs, IP, user agent or authoritative action. Only the validated navigation projection receives a provenance marker.
    const payload: Database["public"]["Tables"]["audit_logs"]["Insert"] = {
      escola_id: escolaId, portal: event.portal, acao: event.action, action: event.action,
      tabela: event.entity, entity: event.entity, entity_id: null,
      details: { source: "client_reported" }, user_id: user.id, actor_id: user.id, actor_role: actorRole,
    };
    if (event.action === "PAGE_VIEW") {
      const { data: inserted, error } = await createServiceRoleClient().rpc("klasse_record_portal_report_v1", {
        p_actor_id: user.id, p_escola_id: escolaId, p_portal: event.portal,
        p_entity: event.entity, p_actor_role: actorRole,
      });
      if (!error && typeof inserted === "boolean") {
        return NextResponse.json({ ok: true, skipped: !inserted });
      }
      console.warn("AUDIT_PORTAL_WRITE_FAILED");
      return NextResponse.json({ ok: false, skipped: true, error: "Evento indisponível." });
    }
    const { error } = await s.from("audit_logs").insert(payload);
    if (error) {
      console.warn("AUDIT_CLIENT_WRITE_FAILED");
      return NextResponse.json({ ok: false, skipped: true, error: "Evento indisponível." });
    }
    return NextResponse.json({ ok: true, skipped: false });
  } catch (err) {
    if (err instanceof PayloadLimitError) {
      return NextResponse.json({ ok: false, error: "Pedido de auditoria inválido." }, { status: err.status });
    }
    console.warn("AUDIT_CLIENT_REQUEST_FAILED");
    return NextResponse.json({ ok: false, skipped: true, error: "Evento indisponível." });
  }
}
