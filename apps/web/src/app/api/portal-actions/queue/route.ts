import { readInstitutionalAuthority } from "@/lib/institutional-access/authority.server";
import { NextResponse } from "next/server";
import { createSchoolRoleGuard } from "@/lib/authz";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { ACADEMIC_ACTION_ROLES, ACTION_PORTALS, isActionCount, type ActionPortal } from "@/lib/portal-actions/academic";
import { K12_DOCUMENTOS_ROLE_GROUP, K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { PROVA_REVIEW_ROLES } from "@/lib/provas/access";
import { APPROVE_ROLES } from "@/lib/secretaria/expediente";
import { APPROVAL_KINDS, APPROVAL_PAGE_SIZE, isApprovalKind, type ApprovalKind, type ApprovalItem, type ApprovalPage } from "@/lib/portal-actions/queue";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const label = (value: unknown, fallback: string) => typeof value === "string" && value.trim() ? value.trim().slice(0, 250) : fallback;
const timestamp = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : "";
const join = (...values: unknown[]) => values.filter(v => typeof v === "string" && v.trim()).join(" · ").slice(0, 300);

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const school = params.get("school"), actor = params.get("actor");
  const portal = params.get("portal") as ActionPortal | null;
  const kind = params.get("kind"), page = Number(params.get("page") ?? 1);
  if (!school || !actor || !portal || !ACTION_PORTALS.includes(portal) || (kind !== null && !isApprovalKind(kind)) ||
      !Number.isSafeInteger(page) || page < 1 || page > 10000 || (!kind && page !== 1)) return json({ ok: false }, 400);
  const db = await supabaseServerTyped<any>();
  const guard = await createSchoolRoleGuard(db);
  if (!guard.user) return json({ ok: false }, 401);
  if (guard.user.id !== actor) return json({ ok: false }, 403);
  const escolaId = await resolveEscolaIdForUser(db, guard.user.id, school);
  if (!escolaId) return json({ ok: false }, 403);

  // Reuse the domain authorities. Portal only narrows presentation.
  const academicPortal = portal === "admin" || portal === "operacoes";
  const financePortal = portal === "financeiro" || portal === "operacoes";
  const documentPortal = portal === "secretaria";
  const receivingPortal = financePortal || documentPortal;
  const [academic, documents, receipts, membership] = await Promise.all([
    academicPortal ? guard.requireRoleInSchool({ escolaId, roles: [...ACADEMIC_ACTION_ROLES] }) : Promise.resolve(null),
    documentPortal ? guard.requireRoleInSchool({ escolaId, roles: [...K12_DOCUMENTOS_ROLE_GROUP] }) : Promise.resolve(null),
    receivingPortal ? guard.requireRoleInSchool({ escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP] }) : Promise.resolve(null),
    academicPortal || financePortal ? db.from("escola_users").select("papel").eq("escola_id", escolaId).eq("user_id", actor).eq("tenant_type", "k12").limit(20).abortSignal(req.signal) : Promise.resolve(null),
  ]);
  const roles: string[] = membership && !membership.error ? (membership.data ?? []).map((row: { papel: string }) => row.papel) : [];
  const exactPedagogical = roles.includes("diretor_pedagogico");
  const pedagogical = academicPortal && exactPedagogical && process.env.KLASSE_INSTITUTIONAL_PORTAL === "true"
    ? await readInstitutionalAuthority(db, escolaId) : null;
  const pedagogicalReopen = pedagogical?.membershipRole === "diretor_pedagogico" && pedagogical.capabilities.includes("grades.reopen");
  const pedagogicalExams = pedagogical?.membershipRole === "diretor_pedagogico" && pedagogical.capabilities.includes("exams.review") && pedagogical.capabilities.includes("exams.approve");

  const allowed: Record<ApprovalKind, boolean> = {
    reabertura: exactPedagogical ? pedagogicalReopen : Boolean(academic && !academic.error),
    planos: !exactPedagogical && Boolean(academic && !academic.error),
    documentos: !exactPedagogical && Boolean(documents && !documents.error),
    recebimentos: !exactPedagogical && Boolean(receipts && !receipts.error),
    provas: academicPortal && (exactPedagogical ? pedagogicalExams : roles.some(role => PROVA_REVIEW_ROLES.includes(role))),
    fechos: !exactPedagogical && financePortal && roles.some(role => APPROVE_ROLES.includes(role)),
  };
  const requested = APPROVAL_KINDS.filter(k => allowed[k] && (!kind || kind === k));
  if (!requested.length) return json({ ok: false }, membership?.error ? 503 : 403);
  const offset = (page - 1) * APPROVAL_PAGE_SIZE;
  type Row = Record<string, any>;
  type Result = { data: any; error: unknown; count?: number | null };
  async function read(k: ApprovalKind): Promise<ApprovalPage> {
    // All sources are read with the authenticated client, no generic writer.
    let result: Result;
    let project: (row: Row) => ApprovalItem;
    switch (k) {
      case "recebimentos":
        result = await db.from("vw_recebimentos_manuais_datas").select("pagamento_id,aluno_nome,servico_nome,turma_codigo,created_at,comprovativo_enviado_em", { count: "exact" })
          .eq("escola_id", escolaId).eq("estado_operacional", "comprovativo_enviado").order("comprovativo_enviado_em", { ascending: true, nullsFirst: false }).order("pagamento_id").range(offset, offset + APPROVAL_PAGE_SIZE - 1).abortSignal(req.signal);
        project = r => ({ kind: k, id: String(r.pagamento_id), title: label(r.aluno_nome, "Comprovativo recebido"), subtitle: join(r.servico_nome || "Propina", r.turma_codigo), requestedAt: timestamp(r.comprovativo_enviado_em || r.created_at) });
        break;
      case "documentos": {
        const response = await db.rpc("documentos_aprovacoes_pagina", { p_escola_id: escolaId, p_page: page, p_query: "" }).abortSignal(req.signal);
        result = { data: response.data?.items, count: response.data?.total, error: response.error || (response.data?.ok !== true ? "UNAVAILABLE" : null) };
        project = r => ({ kind: k, id: String(r.id), title: label(r.servico_nome, "Pedido de documento"), subtitle: label(r.aluno?.nome_completo || r.aluno?.nome, "Aluno"), requestedAt: timestamp(r.created_at), page });
        break;
      }
      case "reabertura":
        result = await db.from("excecoes_pauta").select("id,motivo,trimestre,created_at", { count: "exact" })
          .eq("escola_id", escolaId).eq("status", "PENDENTE").order("created_at").order("id").range(offset, offset + APPROVAL_PAGE_SIZE - 1).abortSignal(req.signal);
        project = r => ({ kind: k, id: String(r.id), title: "Pedido de reabertura de notas", subtitle: join(r.trimestre ? r.trimestre + ".º trimestre" : "", r.motivo), requestedAt: timestamp(r.created_at) });
        break;
      case "planos":
        result = await db.from("planos_aula").select("id,tema,data,updated_at", { count: "exact" })
          .eq("escola_id", escolaId).eq("status", "enviado").order("updated_at").order("id").range(offset, offset + APPROVAL_PAGE_SIZE - 1).abortSignal(req.signal);
        project = r => ({ kind: k, id: String(r.id), title: label(r.tema, "Plano de aula"), subtitle: label(r.data, "Plano submetido"), requestedAt: timestamp(r.updated_at) });
        break;
      case "provas":
        result = await db.from("provas_pedagogicas").select("id,titulo,disciplina,classe,atualizado_em", { count: "exact" })
          .eq("escola_id", escolaId).eq("estado", "em_revisao").order("atualizado_em").order("id").range(offset, offset + APPROVAL_PAGE_SIZE - 1).abortSignal(req.signal);
        project = r => ({ kind: k, id: String(r.id), title: label(r.titulo, "Prova por rever"), subtitle: join(r.disciplina, r.classe), requestedAt: timestamp(r.atualizado_em) });
        break;
      case "fechos":
        result = await db.from("fecho_caixa").select("id,day_key,declared_at", { count: "exact" })
          .eq("escola_id", escolaId).eq("status", "declared").or(`declared_by.neq.${actor},and(declared_by.is.null,operador_id.neq.${actor})`)
          .order("declared_at", { ascending: true, nullsFirst: false }).order("id").range(offset, offset + APPROVAL_PAGE_SIZE - 1).abortSignal(req.signal);
        project = r => ({ kind: k, id: String(r.id), title: "Fecho de caixa", subtitle: label(r.day_key, "Declaração por conferir"), date: r.day_key, requestedAt: timestamp(r.declared_at) });
        break;
      default: throw new Error("UNAVAILABLE");
    }
    if (result.error || !Array.isArray(result.data) || !isActionCount(result.count)) throw new Error("UNAVAILABLE");
    return { kind: k, page, total: result.count, items: result.data.map(project) };
  }
  const settled = await Promise.allSettled(requested.map(read));
  const pages = settled.flatMap(r => r.status === "fulfilled" ? [r.value] : []);
  const unavailable = requested.filter((_,i) => settled[i]?.status === "rejected");
  if (!pages.length) return json({ ok: false }, 503);
  return json({ ok: true, escolaId, userId: actor, pages, unavailable });
}
