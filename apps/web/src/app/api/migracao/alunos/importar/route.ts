import { identityConflictResponse, isIdentityConflict } from "@/lib/student-integrity/conflict-response";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createRouteClient } from "@/lib/supabase/route-client";
import { importBelongsToEscola, userHasAccessToEscola } from "../../auth-helpers";
import { buildPlanLimitError, checkAlunoPlanLimit } from "@/lib/plan/limits";
import { dispatchSecretariaNotificacao } from "@/lib/notificacoes/dispatchSecretariaNotificacao";
import { recordAuditServer } from "@/lib/audit";

import type { Database } from "~types/supabase";
import type { ImportResult } from "~types/migracao";

export const dynamic = "force-dynamic";

type FinancePendenciaMotivo =
  | "turma_nao_encontrada"
  | "turma_inativa"
  | "matricula_pendente"
  | "pricing_ausente";

type FinancePendenciaItem = {
  codigo: FinancePendenciaMotivo;
  motivo: string;
  mensagem: string;
  aluno_id: string | null;
  aluno_nome: string | null;
  matricula_id: string | null;
  turma_id: string | null;
  turma_codigo: string | null;
};

type FinanceContextResult = {
  activeMatriculas: number;
  pendencias: FinancePendenciaItem[];
};

interface ImportBody {
  importId: string;
  escolaId: string;
  skipMatricula?: boolean;
  stagingRevision?: string;
  reconcileFinance?: boolean;
  adoptHistoricalFinance?: boolean;
  modo?: 'migracao' | 'onboarding';
  dataInicioFinanceiro?: string;
}

export async function POST(request: Request) {
  // Autentica usuário
  const routeClient = await createRouteClient();
  const { data: userRes } = await routeClient.auth.getUser();
  const authUser = userRes?.user;
  if (!authUser) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  let body: ImportBody;
  try {
    body = await request.json();
  } catch (error) {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const { importId, escolaId } = body;
  if (!importId || !escolaId) {
    return NextResponse.json({ error: "importId e escolaId são obrigatórios" }, { status: 400 });
  }

  const skipMatricula = Boolean(body.skipMatricula);

  const supabase = routeClient as SupabaseClient<Database>;

  // Verifica acesso e pertencimento do importId
  const hasAccess = await userHasAccessToEscola(supabase, escolaId, authUser.id);
  if (!hasAccess) return NextResponse.json({ error: "Sem vínculo com a escola" }, { status: 403 });
  const sameEscola = await importBelongsToEscola(supabase, importId, escolaId);
  if (!sameEscola) return NextResponse.json({ error: "Importação não pertence à escola" }, { status: 403 });

  const { data: ledger, error: ledgerError } = await (supabase as any).from("import_migrations")
    .select("staging_revision,status").eq("id", importId).eq("escola_id", escolaId).single();
  if (ledgerError || !ledger?.staging_revision || (body.reconcileFinance !== true && ledger.status !== "validado")) {
    return NextResponse.json({ error: "Valide novamente a planilha antes de importar." }, { status: 409 });
  }
  if (body.stagingRevision !== ledger.staging_revision) {
    return NextResponse.json({ error: "O lote foi alterado. Revise a pré-visualização novamente." }, { status: 409 });
  }

  if (body.adoptHistoricalFinance === true && body.reconcileFinance !== true) return NextResponse.json({ok:false,error:"Confirme a reconciliação do relatório histórico."},{status:400});
  if (body.reconcileFinance === true) {
    const {error:reconcileError}=await (supabase as any).rpc("execute_student_staging",{
      p_import_id:importId,p_escola_id:escolaId,p_expected_revision:ledger.staging_revision,p_modo:body.adoptHistoricalFinance===true?"adopt_finance":"reconcile_finance",p_data_inicio_financeiro:null,
    });
    if(reconcileError)return NextResponse.json({ok:false,error:"Não foi possível actualizar o relatório financeiro deste lote."},
      {status:reconcileError.code==="42501"?403:reconcileError.code==="40001"||reconcileError.code==="40P01"?409:503});
    try{
      const verified=await readFinanceReport({supabase,escolaId,importId,revision:ledger.staging_revision});
      return NextResponse.json({ok:true,ok_financeiro:verified.pendencias.length===0,estado_diagnostico_financeiro:"verified",
        resumo:{financeiro_ativo:verified.activeMatriculas,pendencias_financeiras:verified.pendencias.length},
        pendencias_financeiras:{total:verified.pendencias.length,itens:verified.pendencias}},
        {headers:{"Cache-Control":"private, no-store"}});
    }catch{return NextResponse.json({ok:false,ok_financeiro:false,estado_diagnostico_financeiro:"unavailable",error:"Não foi possível confirmar o relatório actualizado."},{status:503});}
  }

  // The preflight returns only batch metadata. Student staging rows can be private.
  const { data: preflight, error: preflightError } = await (supabase as any)
    .rpc("student_import_preflight", {
      p_import_id: importId,
      p_escola_id: escolaId,
      p_revision: ledger.staging_revision,
    })
    .single();
  if (preflightError || !preflight?.total) {
    return NextResponse.json({ error: "Não foi possível confirmar os registos da importação." }, {
      status: preflightError?.code === "42501" ? 403 : 409,
    });
  }
  const incoming = preflight.total as number;

  const limitCheck = await checkAlunoPlanLimit(supabase, escolaId, incoming);
  if (!limitCheck.ok) {
    await supabase.from("notifications").insert({
      escola_id: escolaId,
      target_role: "super_admin",
      tipo: "plan_limit_alunos",
      titulo: "Limite de alunos atingido",
      mensagem: `Importação bloqueada: limite do plano atingido (${limitCheck.current}/${limitCheck.max}).`,
      link_acao: `/super-admin/escolas/${escolaId}`,
    });

    recordAuditServer({
      escolaId,
      portal: "secretaria",
      acao: "PLAN_LIMIT_ALUNOS",
      entity: "alunos",
      details: limitCheck,
    }).catch(() => null);

    return NextResponse.json(
      buildPlanLimitError(body.escolaId, limitCheck),
      { status: 403 }
    );
  }

  type ImportModo = "migracao" | "onboarding";
  const modoFinal: ImportModo = skipMatricula || body.modo === "onboarding" ? "onboarding" : "migracao";

  const dataInicioFinal = body.dataInicioFinanceiro || null;
  if (dataInicioFinal !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(dataInicioFinal) || !Number.isFinite(Date.parse(dataInicioFinal)) || new Date(dataInicioFinal).toISOString().slice(0,10) !== dataInicioFinal)) return NextResponse.json({error:"Data de início inválida."},{status:400});

  const params = {
    p_import_id: importId,
    p_escola_id: escolaId,
    p_expected_revision: ledger.staging_revision,
    p_modo: modoFinal,
    p_data_inicio_financeiro: dataInicioFinal, // sem mês: seguem o início das cobranças da escola
  };

  // Usa o RPC com `as any` para contornar a incompatibilidade de tipos entre o esquema local e o remoto
  const { data, error } = await (supabase as any).rpc("execute_student_staging", params);

  if (error) {
    if (isIdentityConflict(error.message)) return identityConflictResponse(supabase as any, escolaId, "import", importId);
    if (error.message === "ACADEMIC_STRUCTURE_REVIEW_REQUIRED") return NextResponse.json({ ok: false, error: "Configure as turmas e os currículos antes de matricular, ou seleccione apenas cadastro." }, { status: 409 });
    if (error.message === "FINANCIAL_START_REQUIRED") return NextResponse.json({ ok: false, error: "Abra primeiro o ano lectivo destes alunos." }, { status: 409 });
    if (error.message === "FINANCIAL_START_OUTSIDE_ACADEMIC_YEAR") return NextResponse.json({ ok: false, error: "Escolha um mês do ano lectivo." }, { status: 409 });
    if (error.message === "PLAN_LIMIT") return NextResponse.json({ ok: false, error: "O limite de alunos do plano foi atingido." }, { status: 403 });
    if (error.code === "42501") return NextResponse.json({ ok: false, error: "Sem permissão para importar nesta escola." }, { status: 403 });
    if (error.code === "40001" || error.code === "40P01") return NextResponse.json({ ok: false, code: "IMPORT_RETRY", error: "Outra operação alterou as identidades. Tente novamente." }, { status: 409 });
    console.error("[importar_alunos_v4] rpc error", error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  // Define o tipo de resultado esperado da RPC
  type RpcResult = {
    ok: boolean;
    imported: number;
    turmas_created: number;
    matriculas_pendentes: number;
    errors: number;
  };

  const row = Array.isArray(data) ? data[0] : data;
  const result = row as unknown as RpcResult;
  const isNum = (v: any) => typeof v === "number" && Number.isFinite(v);

  // Valida o shape da resposta da RPC, incluindo números
  if (!result || typeof result.ok !== "boolean" || !isNum(result.imported) || !isNum(result.errors)) {
    console.error("[importar_alunos_v4] resposta inesperada", { importId, data });
    return NextResponse.json({ ok: false, error: "Resposta inesperada da importação" }, { status: 500 });
  }

  // The RPC commits the final ledger state with the imported records.

  const { data: importErrors, error: importErrorsErr } = await supabase
    .from("import_errors")
    .select("id, row_number, column_name, message, raw_value")
    .eq("import_id", importId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (importErrorsErr) {
    console.error("[import_errors] read error", { importId, error: importErrorsErr });
  }

  const bloqueiosImportacao = (importErrors ?? []).map((item) => ({
    id: item.id,
    mensagem: item.message,
    row_number: item.row_number,
    column_name: item.column_name,
    raw_value: item.raw_value,
  }));

  const okImportacao = result.ok && (result.errors ?? 0) === 0;

  let financeResult: FinanceContextResult = { activeMatriculas: 0, pendencias: [] };
  let financeErrorMessage: string | null = null;
  try {
    // This function only reads pricing/enrollment context; financial writes are atomic in SQL.
    if (result.ok && result.imported > 0 && modoFinal === "migracao") financeResult = await readFinanceReport({
      supabase,
      escolaId,
      importId,
      revision: ledger.staging_revision,
      expectedImported: result.imported,
    });
  } catch (financeError) {
    console.error("[migracao/importar] Falha ao aplicar contexto financeiro:", financeError);
    financeErrorMessage = "Não foi possível confirmar o contexto financeiro. Os registos importados foram preservados.";
  }

  const pendenciasFinanceiras = financeResult.pendencias ?? [];
  // Preserve stable domain codes in the result; do not infer routing from translated labels.
  const pendenciasVisiveis = pendenciasFinanceiras;
  const pendenciasPorMotivo = pendenciasFinanceiras.reduce<Record<string, number>>((acc, item) => {
    acc[item.motivo] = (acc[item.motivo] ?? 0) + 1;
    return acc;
  }, {});

  const pendenciasTotal = pendenciasFinanceiras.length;
  const financeApplicable = result.ok && result.imported > 0 && modoFinal === "migracao";
  // The canonical RPC commits identities and finance report together. No HTTP write.
  const financeState = !financeApplicable ? "not_applicable" : financeErrorMessage ? "unavailable" : "verified";
  const okFinanceiro = financeState === "verified" && pendenciasTotal === 0;

  const mensagemResumo = result.errors > 0
    ? `Importação concluída com bloqueios: ${result.imported} importados, ${result.errors} com erros.`
    : financeErrorMessage
      ? `Importação concluída: ${result.imported} importados. Estado financeiro por verificar.`
      : !financeApplicable
      ? `Importação concluída: ${result.imported} importados. Financeiro não avaliado nesta operação.`
      : pendenciasTotal > 0
      ? `Importação concluída: ${result.imported} importados, ${pendenciasTotal} com pendências financeiras.`
      : `Importação concluída: ${result.imported} importados sem pendências de contexto financeiro detectadas.`;

  try {
    await notificarRascunhosESucesso({
      supabase,
      escolaId,
      importId,
      result,
      activeMatriculas: financeState === "verified" ? financeResult.activeMatriculas : 0,
      pendenciasFinanceiras: financeState === "verified" ? pendenciasTotal : 0,
    });
  } catch (notifyError) {
    console.error("[migracao/importar] Falha ao notificar:", notifyError);
  }

  return NextResponse.json({
    ok: result.ok,
    ok_importacao: okImportacao,
    parcial: result.ok && result.imported > 0 && result.errors > 0,
    ok_financeiro: okFinanceiro,
    estado_diagnostico_financeiro: financeState,
    mensagem_resumo: mensagemResumo,
    resumo: {
      importados: result.imported,
      erros: result.errors,
      turmas_criadas: result.turmas_created ?? 0,
      matriculas_pendentes: result.matriculas_pendentes ?? 0,
      financeiro_ativo: financeState === "verified" ? financeResult.activeMatriculas : null,
      pendencias_financeiras: financeState === "verified" ? pendenciasTotal : null,
    },
    bloqueios_importacao: {
      total: result.errors ?? 0,
      itens: bloqueiosImportacao,
      relatorio_url: `/api/migracao/${importId}/erros?format=csv&escola_id=${escolaId}`,
    },
    pendencias_financeiras: {
      total: financeState === "verified" ? pendenciasTotal : null,
      por_motivo: financeState === "verified" ? pendenciasPorMotivo : {},
      itens: financeState === "verified" ? pendenciasVisiveis : [],
    },
    alertas: [
      ...(financeErrorMessage ? [financeErrorMessage] : []),
      ...(bloqueiosImportacao.map((item) => item.mensagem).filter(Boolean) as string[]),
    ],
    result,
  });
}

type SupabaseAdmin = SupabaseClient<Database>;

async function readFinanceReport(params:{supabase: SupabaseAdmin;escolaId:string;importId:string;revision:string;expectedImported?:number}):Promise<FinanceContextResult>{
  const {supabase,escolaId,importId,revision,expectedImported}=params;
  const getMarker=async()=>{
    const {data,error}=await (supabase as any).from("import_migrations").select("finance_report,imported_rows,staging_revision,processed_at")
      .eq("id",importId).eq("escola_id",escolaId).single();
    const r=data?.finance_report;
    if(error||!data?.processed_at||data.staging_revision!==revision||!r||r.revision!==revision||typeof r.version!=="string"||
      !Number.isSafeInteger(r.imported)||r.imported<1||r.imported!==data.imported_rows||
      (expectedImported!==undefined&&r.imported!==expectedImported)||!Number.isSafeInteger(r.active)||r.active<0||
      !Number.isSafeInteger(r.pending)||r.pending<0||r.active+r.pending!==r.imported)throw new Error("IMPORT_FINANCE_REPORT_UNAVAILABLE");
    return r as {version:string;active:number;pending:number;imported:number};
  };
  const marker=await getMarker();
  const pendencias:FinancePendenciaItem[]=[];
  const ids=new Set<string>();
  const alunos=new Map<string,string|null>();
  for(let offset=0;offset<Math.max(1,marker.pending);offset+=200){
    const {data,error,count}=await supabase.from("import_financeiro_pendencias")
      .select("id,aluno_id,matricula_id,turma_id,motivo,mensagem,detalhes",{count:"exact"})
      .eq("escola_id",escolaId).eq("import_id",importId).eq("resolvido",false).order("id").range(offset,offset+199);
    if(error||count!==marker.pending||!data)throw new Error("IMPORT_FINANCE_REPORT_INCOMPLETE");
    for(const row of data){
      const details=row.detalhes as {codigo?:FinancePendenciaMotivo;turma_codigo?:string|null}|null;
      if(ids.has(row.id)||!row.aluno_id||!details?.codigo||
        !["turma_nao_encontrada","turma_inativa","matricula_pendente","pricing_ausente"].includes(details.codigo))throw new Error("IMPORT_FINANCE_REPORT_INCOMPLETE");
      ids.add(row.id);alunos.set(row.aluno_id,null);
      pendencias.push({codigo:details.codigo,motivo:row.motivo,mensagem:row.mensagem,aluno_id:row.aluno_id,aluno_nome:null,
        matricula_id:row.matricula_id,turma_id:row.turma_id,turma_codigo:details.turma_codigo??null});
    }
  }
  const alunoIds=[...alunos.keys()];
  if(pendencias.length!==marker.pending||alunoIds.length!==marker.pending)throw new Error("IMPORT_FINANCE_REPORT_INCOMPLETE");
  for(let i=0;i<alunoIds.length;i+=100){
    const chunk=alunoIds.slice(i,i+100);
    const {data,error}=await supabase.from("alunos").select("id,nome,nome_completo").eq("escola_id",escolaId).in("id",chunk);
    if(error||data?.length!==chunk.length)throw new Error("IMPORT_FINANCE_REPORT_INCOMPLETE");
    for(const aluno of data)alunos.set(aluno.id,aluno.nome_completo??aluno.nome);
  }
  for(const item of pendencias)item.aluno_nome=alunos.get(item.aluno_id!)??null;
  if((await getMarker()).version!==marker.version)throw new Error("IMPORT_FINANCE_REPORT_CHANGED");
  return {activeMatriculas:marker.active,pendencias};
}

async function notificarRascunhosESucesso(params: {
  supabase: SupabaseAdmin;
  escolaId: string;
  importId: string;
  result: ImportResult;
  activeMatriculas: number;
  pendenciasFinanceiras: number;
}) {
  const { supabase, escolaId, importId, result, activeMatriculas, pendenciasFinanceiras } = params;

  const { data: escolaRow } = await supabase
    .from("escolas")
    .select("slug")
    .eq("id", escolaId)
    .maybeSingle();
  const escolaParam = escolaRow?.slug ? String(escolaRow.slug) : escolaId;

  // Notificação para Admin/Pedagógico sobre rascunhos criados
  const { data: turmasRascunho } = await supabase
    .from("turmas")
    .select("id")
    .eq("escola_id", escolaId)
    .eq("import_id", importId)
    .eq("status_validacao", "rascunho");

  const totalRascunho = turmasRascunho?.length || 0;
  if (totalRascunho > 0) {
    await dispatchSecretariaNotificacao({
      escolaId,
      key: "IMPORTACAO_ALUNOS_CONCLUIDA",
      params: {
        total: result.imported,
        actionUrl: `/escola/${escolaParam}/secretaria/matriculas?import=${importId}`,
      },
      roles: ["secretaria", "secretaria_financeiro", "admin_financeiro", "admin", "admin_escola", "staff_admin"],
      actorRole: "secretaria",
      agrupamentoTTLHoras: 12,
    });
  }

  // Notificação para Financeiro apenas se houve alunos importados em turmas ativas (aplicada em contexto financeiro)
  if (activeMatriculas > 0) {
    await supabase.from("notifications").insert({
      escola_id: escolaId,
      target_role: "financeiro",
      tipo: "importacao_turmas_ativas",
      titulo: `Importação concluída: ${activeMatriculas} alunos em turmas ativas`,
      mensagem: "Clique para auditar cobranças e isenções.",
      link_acao: `/escola/${escolaId}/financeiro`,
    });
  }

  if (pendenciasFinanceiras > 0) {
    await supabase.from("notifications").insert({
      escola_id: escolaId,
      target_role: "admin",
      tipo: "importacao_pendencias_financeiras",
      titulo: `Importação com ${pendenciasFinanceiras} pendências financeiras`,
      mensagem: "Há alunos sem contexto financeiro. Revise preços e turmas ativas.",
      link_acao: `/escola/${escolaId}/financeiro/tabelas-mensalidade`,
    });
  }
}
