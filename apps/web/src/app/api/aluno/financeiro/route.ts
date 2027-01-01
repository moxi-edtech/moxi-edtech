// @kf2 allow-scan
import { totalPagoNoLivro } from "@/lib/aluno/total-pago-livro";
import { NextResponse } from "next/server";
import { loadLegacyCompetencies } from "@/lib/financeiro/legacy-competencies";
import { angolaDate } from "@/lib/financeiro/payment-priority";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { getAlunoContext } from "@/lib/alunoContext";
import { resolveSelectedStudentId } from "@/lib/portalAlunoAuth";
import type { Database, Json } from "~types/supabase";
import { loadIssuedMonthlyReceipts } from "@/lib/financeiro/issued-monthly-receipts";
import { extractServicosFromPagamentos, extractServicosFromPedidos } from "@/lib/financeiro/servicosPagamento";
import { resolveSchoolOperatingProfile } from "@/lib/school-profile/resolve-school-profile";
import { deriveSchoolFinanceCapabilities } from "@/lib/school-profile/finance-capabilities";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const MIN_ANO = 2000;
const MAX_SPAN = 10;

type FinanceiroLedgerMovimento = Database["public"]["Tables"]["financeiro_ledger"]["Row"];

function parseYear(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return null;
  if (parsed < MIN_ANO || parsed > new Date().getFullYear() + 1) return null;
  return parsed;
}

export async function GET(request: Request) {
  try {
    const { supabase, ctx } = await getAlunoContext();
    if (!ctx || !ctx.escolaId || !ctx.userId) return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });

    if (await resolveEscolaIdForUser(supabase, ctx.userId, ctx.escolaId) !== ctx.escolaId) return NextResponse.json({ ok: false, error: "Escola não autorizada" }, { status: 403 });
    const url = new URL(request.url);
    const fromAno = parseYear(url.searchParams.get("fromAno"));
    const toAno = parseYear(url.searchParams.get("toAno"));

    if (fromAno == null || toAno == null) {
      return NextResponse.json({ ok: false, error: "Parâmetros obrigatórios: fromAno e toAno." }, { status: 400 });
    }

    const authorizedIds = ctx.alunoIds;

    const selectedId = url.searchParams.get("studentId");
    if (selectedId && !authorizedIds.includes(selectedId)) return NextResponse.json({ ok: false, error: "Aluno não autorizado" }, { status: 403 });
    const alunoId = resolveSelectedStudentId({ selectedId, authorizedIds, fallbackId: ctx.alunoId });
    if (!alunoId) return NextResponse.json({ ok: true, mensalidades: [], movimentos: [] });

    // Capacidades por perfil operacional (fail closed sem perfil ativo).
    const capabilities = deriveSchoolFinanceCapabilities(
      await resolveSchoolOperatingProfile(supabase as any, ctx.escolaId),
    );
    if (!capabilities.studentFinancePortal) {
      return NextResponse.json({ ok: true, available: false, capabilities, mensalidades: [], servicos: [], movimentos: [] });
    }

    // 1. Buscar Mensalidades (Legado) — só existem no modelo tuition.
    const { data: mensalidades, error: mensError } = capabilities.recurringTuition
      ? await supabase
          .from("mensalidades")
          .select("id, ano_referencia, mes_referencia, valor_previsto, valor, valor_pago_total, data_vencimento, status, data_pagamento_efetiva, bolsa_isencao_integral")
          .eq("aluno_id", alunoId)
          .eq("escola_id", ctx.escolaId)
          .gte("ano_referencia", fromAno)
          .lte("ano_referencia", toAno)
          .order("ano_referencia", { ascending: true })
          .order("mes_referencia", { ascending: true }).order("id", { ascending: true })
      : { data: [], error: null };

    if (mensError) throw mensError;

    // O estado da bolsa é por matrícula/ano; nunca inferir bolsa a partir do saldo 0.
    const { data: matriculasBolsa, error: bolsaError } = await supabase
      .from("matriculas")
      .select("id, ano_letivo, bolsa_integral, bolsa_integral_inicio, bolsa_parcial_percentagem, bolsa_parcial_periodos")
      .eq("escola_id", ctx.escolaId)
      .eq("aluno_id", alunoId)
      .or("bolsa_integral.eq.true,bolsa_parcial_percentagem.gt.0")
      .gte("ano_letivo", fromAno)
      .lte("ano_letivo", toAno)
      .order("ano_letivo", { ascending: false });
    if (bolsaError) throw bolsaError;

    // A bolsa histórica nunca deve aparecer como uma concessão do ano vigente.
    const { data: anoAtivo, error: anoAtivoError } = await supabase.from("anos_letivos")
      .select("ano").eq("escola_id", ctx.escolaId).eq("ativo", true)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (anoAtivoError) throw anoAtivoError;

    const mensalidadeIds = (mensalidades ?? []).map((m) => m.id);
    const reciboByMensalidadeId = await loadIssuedMonthlyReceipts(supabase, {
      escolaId: ctx.escolaId, alunoId, mensalidadeIds,
    });

    // 2. Buscar Movimentos do Ledger (SSOT)
    // Num modelo sem propina, débitos históricos de mensalidade não aparecem como obrigação.
    let ledgerQuery = supabase
      .from("financeiro_ledger")
      .select("*")
      .eq("aluno_id", alunoId)
      .eq("escola_id", ctx.escolaId);
    if (!capabilities.recurringTuition) {
      ledgerQuery = ledgerQuery.neq("origem", "mensalidade");
    }
    const { data: movimentos, error: ledgerError } = await ledgerQuery
      .order("data_movimento", { ascending: false }).order("id", { ascending: false });

    if (ledgerError) throw ledgerError;

    const { data: pagamentosServicos, error: servicosError } = await supabase
      .from("pagamentos")
      .select("id, status, created_at, meta")
      .eq("aluno_id", alunoId)
      .eq("escola_id", ctx.escolaId)
      .gte("created_at", `${fromAno}-01-01T00:00:00.000Z`)
      .lte("created_at", `${toAno}-12-31T23:59:59.999Z`)
      .order("created_at", { ascending: false }).order("id", { ascending: false })
      .limit(50);
    if (servicosError) throw servicosError;
    const { data: pedidosServicos, error: pedidosError } = await supabase
      .from("servico_pedidos")
      .select("id, status, servico_codigo, servico_nome, valor_cobrado, created_at, pagamento_intents(id,status,created_at)")
      .eq("aluno_id", alunoId)
      .eq("escola_id", ctx.escolaId)
      .gte("created_at", `${fromAno}-01-01T00:00:00.000Z`)
      .lte("created_at", `${toAno}-12-31T23:59:59.999Z`)
      .order("created_at", { ascending: false }).order("id", { ascending: false })
      .limit(50);
    if (pedidosError) throw pedidosError;
    const servicosPagamentos = extractServicosFromPagamentos(pagamentosServicos ?? []);
    const pedidosRegistados = new Set(servicosPagamentos.map((servico) => servico.pedido_id).filter(Boolean));
    const servicos = [
      ...servicosPagamentos,
      ...extractServicosFromPedidos(pedidosServicos ?? []).filter((servico) => !servico.pedido_id || !pedidosRegistados.has(servico.pedido_id)),
    ];

    // 3. Dados de pagamento da escola
    let dados_pagamento: Json | null = null;
    const { data: escola } = await supabase.from('escolas').select('dados_pagamento').eq('id', ctx.escolaId).maybeSingle();
    if (escola?.dados_pagamento) {
      const raw = escola.dados_pagamento as Record<string, unknown>;
      dados_pagamento = {
        banco: typeof raw.banco === "string" ? raw.banco : null,
        iban: typeof raw.iban === "string" ? raw.iban : null,
        titular_conta: typeof raw.titular_conta === "string" ? raw.titular_conta : null,
        kwik_chave: typeof raw.kwik_chave === "string" ? raw.kwik_chave : null,
      } satisfies Record<string, string | null>;
    }

    // 4. Mapear status pendente real baseado no Ledger (opcional, ou manter o flag da tabela legada)
    const proofByMonthly = new Map<string, {status:string; reason:string|null; at:string|null; confirmadoEm:string|null}>();
    if(mensalidadeIds.length){
      const {data:proofs,error:proofError}=await supabase.from("pagamentos")
        .select("mensalidade_id,status,meta,updated_at,settled_at").eq("escola_id",ctx.escolaId).eq("aluno_id",alunoId)
        .in("mensalidade_id",mensalidadeIds).in("status",["pending","rejected","settled"]).not("evidence_url","is",null)
        .order("updated_at",{ascending:false});
      if(proofError)throw proofError;
      for(const p of proofs??[]){
        if(!p.mensalidade_id)continue;
        const previous=proofByMonthly.get(p.mensalidade_id);
        if(previous&&(previous.status==="pending"||p.status!=="pending"))continue;
        const meta=p.meta as {validacao?:{mensagem_secretaria?:string}}|null;
        proofByMonthly.set(p.mensalidade_id,{status:p.status,reason:meta?.validacao?.mensagem_secretaria??null,at:p.updated_at,confirmadoEm:p.status==="settled"?p.settled_at:null});
      }
    }
    const hoje = angolaDate();
    const rows = (mensalidades || []).map((m) => {
      const competencia = `${m.ano_referencia}-${String(m.mes_referencia).padStart(2, "0")}`;
      const vencimento = m.data_vencimento ?? "";
      let status = m.status;
      const proof=proofByMonthly.get(m.id);
      if(proof?.status==="pending" && !["pago","isento","cancelado"].includes(status??"")) status="em_verificacao";
      if (status === "pendente" && vencimento && vencimento < hoje) status = "atrasado";
      return { 
        id: m.id, 
        competencia, 
        valor: Math.max(Number(m.valor_previsto ?? m.valor ?? 0) - Number(m.valor_pago_total ?? 0), 0),
        vencimento, 
        status, 
        comprovativo_rejeitado: proof?.status==="rejected"&&!["pago","isento","cancelado"].includes(status??"")?proof.reason:null,
        comprovativo_confirmado: proof?.status==="settled",
        comprovativo_confirmado_em: proof?.confirmadoEm??null,
        pago_em: m.data_pagamento_efetiva,
        recibo_id: reciboByMensalidadeId.get(m.id) ?? null,
        bolsa_isencao_integral: Boolean(m.bolsa_isencao_integral),
      };
    });

    const competenciasLegadas = await loadLegacyCompetencies(supabase, { escolaId: ctx.escolaId, alunoId, fromYear: fromAno, toYear: toAno });

    // 5. Calcular Saldo Consolidado
    const ledgerMovimentos = (movimentos ?? []) as FinanceiroLedgerMovimento[];
    const totalDebitos = ledgerMovimentos.filter((m) => m.tipo === "debito").reduce((a, b) => a + Number(b.valor), 0) || 0;
    const totalCreditos = ledgerMovimentos.filter((m) => m.tipo === "credito").reduce((a, b) => a + Number(b.valor), 0) || 0;
    // Créditos de isenção não são dinheiro recebido. Apenas pagamentos
    // liquidados contam como "Total pago", descontados os que foram estornados.
    const totalPagoReal = totalPagoNoLivro(ledgerMovimentos);
    const saldoConsolidado = totalDebitos - totalCreditos;

    // Sandbox only. The function authorizes the student again and never returns the purchaser's identity.
    // null = could not be read; the rest of the finance page does not depend on it.
    let documentosFiscais: { documentos_fiscais?: Json | null } = {};
    if (process.env.FISCAL_PORTAL_SANDBOX === "1") {
      const { data, error } = await (supabase as any).rpc("fiscal_portal_documents_sandbox", { p_escola: ctx.escolaId, p_aluno: alunoId });
      documentosFiscais = { documentos_fiscais: error ? null : data };
    }

    return NextResponse.json({
      ok: true,
      mensalidades: rows,
      ...documentosFiscais,
      competencias_legadas: competenciasLegadas,
      ano_letivo_atual: anoAtivo?.ano ?? null,
      bolsas: (matriculasBolsa ?? []).map(m => ({
        ano_letivo: m.ano_letivo,
        vigencia_inicio: m.bolsa_integral ? m.bolsa_integral_inicio : (Array.isArray(m.bolsa_parcial_periodos) ? (m.bolsa_parcial_periodos[m.bolsa_parcial_periodos.length - 1] as { inicio?: string } | undefined)?.inicio ?? null : null),
        percentagem: m.bolsa_integral ? 100 : Number(m.bolsa_parcial_percentagem),
      })),
      servicos,
      movimentos: ledgerMovimentos,
      resumo: {
        saldo_consolidado: saldoConsolidado,
        total_pago: totalPagoReal,
        total_pendente: saldoConsolidado > 0 ? saldoConsolidado : 0,
        em_dia: saldoConsolidado <= 0
      },
      comprovativo_status: {pendentes: rows.filter(r=>r.status==="em_verificacao").length,ultimo_envio_em: [...proofByMonthly.values()].filter(p=>p.status==="pending"&&p.at).map(p=>p.at!).sort().reverse()[0]??null},
      dados_pagamento,
      fonte: "financeiro_ledger (SSOT)"
    }, { headers: { "Cache-Control": "no-store" } });

  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Erro inesperado";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
