import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { NextResponse } from "next/server";
import { createSchoolRoleGuard } from "@/lib/authz";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { ACADEMIC_ACTION_ROLES, ACTION_PORTALS, isActionCount, type ActionPortal } from "@/lib/portal-actions/academic";
import { K12_DOCUMENTOS_ROLE_GROUP } from "@/lib/roles";
import { PROVA_REVIEW_ROLES } from "@/lib/provas/access";
import { APPROVE_ROLES } from "@/lib/secretaria/expediente";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const school = query.get("school");
  const actor = query.get("actor");
  const portal = query.get("portal") ?? "admin";
  if (!school || !actor || !ACTION_PORTALS.includes(portal as ActionPortal)) return json({ ok: false }, 400);
  const supabase = await supabaseServerTyped<any>();
  const guard = await createSchoolRoleGuard(supabase);
  if (!guard.user) return json({ ok: false }, 401);
  if (guard.user.id !== actor) return json({ ok: false }, 403);
  const escolaId = await resolveEscolaIdForUser(supabase, guard.user.id, school);
  if (!escolaId) return json({ ok: false }, 403);

  // Portal selects presentation only; it never grants authority.
  const academicPortal = portal === "admin" || portal === "operacoes";
  const cashPortal = portal === "financeiro" || portal === "operacoes";
  const [academicGuard, documentGuard, membership] = await Promise.all([
    academicPortal ? guard.requireRoleInSchool({ escolaId, roles: [...ACADEMIC_ACTION_ROLES] }) : Promise.resolve(null),
    portal === "secretaria" ? guard.requireRoleInSchool({ escolaId, roles: [...K12_DOCUMENTOS_ROLE_GROUP] }) : Promise.resolve(null),
    academicPortal || cashPortal ? supabase.from("escola_users").select("papel").eq("escola_id", escolaId).eq("user_id", actor).eq("tenant_type", "k12").limit(20).abortSignal(req.signal) : Promise.resolve(null),
  ]);
  const roles: string[] = membership && !membership.error ? (membership.data ?? []).map((row: { papel: string }) => row.papel) : [];
  const exactPedagogical = roles.includes("diretor_pedagogico");
  const pedagogical = academicPortal && exactPedagogical && process.env.KLASSE_INSTITUTIONAL_PORTAL === "true"
    ? await readInstitutionalAuthority(supabase, escolaId) : null;
  const pedagogicalReopen = pedagogical?.membershipRole === "diretor_pedagogico" && pedagogical.capabilities.includes("grades.reopen");
  const pedagogicalExams = pedagogical?.membershipRole === "diretor_pedagogico" && pedagogical.capabilities.includes("exams.review") && pedagogical.capabilities.includes("exams.approve");

  const canPlans = !exactPedagogical && Boolean(academicGuard && !academicGuard.error);
  const academicAuthorized = canPlans || pedagogicalReopen;
  const canDocuments = !exactPedagogical && Boolean(documentGuard && !documentGuard.error);
  const canExams = academicPortal && (exactPedagogical ? pedagogicalExams : roles.some(role => PROVA_REVIEW_ROLES.includes(role)));
  const canCash = !exactPedagogical && cashPortal && roles.some(role => APPROVE_ROLES.includes(role));

  if (!academicAuthorized && !canDocuments && !canExams && !canCash) return json({ ok: false }, membership?.error ? 503 : 403);
  type CountResult = { count: number | null; error: unknown };
  const skip = Promise.resolve<CountResult>({ count: null, error: null });
  const results = await Promise.allSettled([
    academicAuthorized ? supabase.from("excecoes_pauta").select("id", { count: "exact", head: true })
      .eq("escola_id", escolaId).eq("status", "PENDENTE").abortSignal(req.signal) : skip,
    canPlans ? supabase.from("planos_aula").select("id", { count: "exact", head: true })
      .eq("escola_id", escolaId).eq("status", "enviado").abortSignal(req.signal) : skip,
    canDocuments ? Promise.resolve(supabase.rpc("documentos_aprovacoes_pagina", { p_escola_id: escolaId, p_page: 1, p_query: "" }).abortSignal(req.signal))
      .then(r => ({ count: r.data?.ok === true ? r.data.total : null, error: r.error })) : skip,
    canExams ? supabase.from("provas_pedagogicas").select("id", { count: "exact", head: true })
      .eq("escola_id", escolaId).eq("estado", "em_revisao").abortSignal(req.signal) : skip,
    canCash ? supabase.from("fecho_caixa").select("id", { count: "exact", head: true })
      .eq("escola_id", escolaId).eq("status", "declared")
      .or(`declared_by.neq.${actor},and(declared_by.is.null,operador_id.neq.${actor})`).abortSignal(req.signal) : skip,
  ]);
  const count = (result: PromiseSettledResult<CountResult>) =>
    result.status === "fulfilled" && !result.value.error && isActionCount(result.value.count) ? result.value.count : null;
  const [reabertura, planos, documentos, provas, fechos] = results.map(count);
  if ([reabertura, planos, documentos, provas, fechos].every(value => value === null)) return json({ ok: false }, 503);
  return json({ ok: true, escolaId, userId: actor, academicAuthorized, examAuthorized: canExams, reabertura, planos, documentos, provas, fechos });
}
