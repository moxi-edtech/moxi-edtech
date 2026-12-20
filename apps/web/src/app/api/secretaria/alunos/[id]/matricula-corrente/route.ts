import { NextResponse } from "next/server";
import { z } from "zod";

import { requireRoleInSchool } from "@/lib/authz";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { K12_SECRETARIA_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { resolveRematriculaDebtGate } from "@/lib/rematricula/debt-gate";
import { recordAuditServer } from "@/lib/audit";
import { resolveAnoLetivoScope } from "@/lib/financeiro/resolveAnoLetivoScope";
import { normalizarEstadoMatricula } from "@/lib/matriculas/student-lifecycle";
import { carregarCicloVidaAluno } from "@/lib/matriculas/load-student-lifecycle";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const uuid = z.string().uuid();
const confirmationSchema = z.object({
  matricula_id: uuid,
  ano_letivo_id: uuid,
  turma_id: uuid,
  pedido_id: uuid,
  confirmar: z.literal(true),
  escola_id: uuid,
});

type CurrentEnrollment = {
  id: string;
  aluno_id: string;
  escola_id: string;
  turma_id: string | null;
  session_id: string | null;
  ano_letivo: number | null;
  status: string;
  ativo: boolean | null;
  origem_transicao_matricula_id: string | null;
};
type OrderRow = {
  id: string;
  status: string;
  matricula_id: string | null;
  valor_cobrado: number | string | null;
  contexto: Record<string, unknown> | null;
};

function canonicalEnrollmentStatus(value: string): "ativa" | "pendente" | "outro" {
  const text = value.toLowerCase().trim();
  const active = ["ativo", "ativa", "active"].includes(text);
  const estado = normalizarEstadoMatricula(value, active);
  return estado === "ativa" || estado === "pendente" ? estado : "outro";
}

function orderForEnrollment(order: OrderRow, row: CurrentEnrollment, yearId: string): boolean {
  const ctx = order.contexto ?? {};
  return order.matricula_id === row.origem_transicao_matricula_id &&
    (ctx.ano_letivo_id === yearId || ctx.matricula_destino_id === row.id) &&
    (ctx.destino_turma_id === row.turma_id || ctx.matricula_destino_id === row.id);
}

async function context(studentId: string, requestedEscolaId: string | null) {
  const db = await supabaseServerTyped<any>();
  const { data: { user }, error: sessionError } = await db.auth.getUser();
  if (!user || sessionError) {
    return { error: NextResponse.json({ ok: false, error: "Sessão expirada." }, { status: 401 }) };
  }
  const escolaId = await resolveEscolaIdForUser(db, user.id, requestedEscolaId);
  if (!escolaId) return { error: NextResponse.json({ ok: false, error: "Escola não identificada." }, { status: 403 }) };

  const authorization = await requireRoleInSchool({ supabase: db, escolaId, roles: [...K12_SECRETARIA_OPERACIONAL_ROLE_GROUP] });
  if (authorization.error) return { error: authorization.error };
  const { data: student, error: studentError } = await db.from("alunos")
    .select("id").eq("id", studentId).eq("escola_id", escolaId).maybeSingle();
  if (studentError) return { error: NextResponse.json({ ok: false, error: "Não foi possível verificar o aluno." }, { status: 500 }) };
  if (!student) return { error: NextResponse.json({ ok: false, error: "Aluno não pertence a esta escola." }, { status: 404 }) };

  const activeYear = await resolveAnoLetivoScope(db, escolaId);
  if (!activeYear) return { error: NextResponse.json({ ok: false, error: "Ano letivo ativo não configurado." }, { status: 409 }) };

  const { data: enrollmentRows, error: enrollmentError } = await db.from("matriculas")
    .select("id, aluno_id, escola_id, turma_id, session_id, ano_letivo, status, ativo, origem_transicao_matricula_id")
    .eq("escola_id", escolaId).eq("aluno_id", studentId)
    .eq("ano_letivo", activeYear.ano).in("status", ["ativo", "ativa", "active", "pendente"])
    .limit(20);
  if (enrollmentError) return { error: NextResponse.json({ ok: false, error: "Falha ao consultar a matrícula corrente." }, { status: 500 }) };
  const enrollments = (enrollmentRows ?? []) as CurrentEnrollment[];
  const current = enrollments.length === 1 ? enrollments[0] : null;
  const inconsistent = enrollments.length > 1
    || Boolean(current && (current.session_id !== activeYear.id || !current.turma_id
      || current.ativo !== (canonicalEnrollmentStatus(current.status) === "ativa")));
  const { error: adminPermissionError } = await requireRoleInSchool({
    supabase: db, escolaId, roles: ["secretaria", "admin_secretaria", "admin_secretario", "admin_financeiro", "admin", "admin_escola", "staff_admin", "diretor"],
  });
  const canRectifyClass = !adminPermissionError;
  return { db, user, escolaId, activeYear, current, inconsistent, canRectifyClass, count: enrollments.length };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: studentId } = await params;
  if (!uuid.safeParse(studentId).success) return NextResponse.json({ ok: false, error: "Aluno inválido." }, { status: 400 });
  try {
    const ctx = await context(studentId, new URL(request.url).searchParams.get("escolaId"));
    if (ctx.error) return ctx.error;
    const { db, escolaId, activeYear, current, inconsistent, canRectifyClass, count } = ctx;
    const result: Record<string, unknown> = {
      ok: true,
      anoLetivo: { id: activeYear!.id, ano: activeYear!.ano, label: activeYear!.ano + "/" + (activeYear!.ano + 1) },
      estado: inconsistent ? "reconciliacao" : !current ? "sem_matricula" : canonicalEnrollmentStatus(current.status),
      canRectifyClass: Boolean(canRectifyClass && !inconsistent && current && canonicalEnrollmentStatus(current.status) === "ativa"),
      canConfirm: false,
      reason: inconsistent
        ? "Existem matrículas duplicadas ou vínculos de ano/sessão inconsistentes. Requer reconciliação administrativa."
        : !current
          ? "O aluno não possui matrícula no ano letivo corrente. Inicie o processo de rematrícula no Balcão."
          : null,
      total: count,
      matricula: null,
    };
    if (current && !inconsistent) {
      const { data: turma, error: turmaError } = await db.from("turmas")
        .select("id, nome, classe_id, curso_id, session_id, ano_letivo, status_fecho")
        .eq("escola_id", escolaId).eq("id", current.turma_id).maybeSingle();
      if (turmaError || !turma || turma.session_id !== activeYear!.id || Number(turma.ano_letivo) !== activeYear!.ano) {
        result.estado = "reconciliacao";
        result.reason = "Turma de matrícula incompatível com o ano letivo corrente.";
        result.canRectifyClass = false;
      } else {
        const { data: classe } = turma.classe_id
          ? await db.from("classes").select("nome").eq("escola_id", escolaId).eq("id", turma.classe_id).maybeSingle()
          : { data: null };
        result.matricula = {
          id: current.id, status: current.status, turmaId: turma.id, turmaNome: turma.nome,
          classeNome: classe?.nome ?? null, ano: activeYear!.ano,
          anoLetivoId: activeYear!.id, origemId: current.origem_transicao_matricula_id,
        };
        if (canonicalEnrollmentStatus(current.status) === "pendente") {
          const { data: orders, error: ordersError } = await db.from("servico_pedidos")
            .select("id,status,matricula_id,valor_cobrado,contexto")
            .eq("escola_id", escolaId).eq("aluno_id", studentId)
            .eq("servico_codigo", "SERV_REMATRICULA")
            .in("status", ["pending_payment", "granted"])
            .order("created_at", { ascending: false }).limit(30);
          if (ordersError) {
            result.estado = "reconciliacao";
            result.reason = "Não foi possível verificar a confirmação financeira da matrícula.";
          } else {
            const matches = (orders ?? []).filter((order: OrderRow) => orderForEnrollment(order, current, activeYear!.id));
            const linkedOrder = matches.length === 1 ? matches[0] : null;
            const receiptId = linkedOrder?.contexto?.recibo_doc_id;
            // GET is only a hint, but must not offer confirmation for an
            // unpaid/no-receipt order. POST independently revalidates everything.
            const hasReceiptReference = typeof receiptId === "string" && uuid.safeParse(receiptId).success;
            result.canConfirm = Boolean(linkedOrder && hasReceiptReference
              && ["aberto", "open"].includes(String(turma.status_fecho).toLowerCase()));
            result.pedidoId = result.canConfirm && linkedOrder ? linkedOrder.id : null;
            if (!result.canConfirm) {
              result.reason = matches.length > 1
                ? "Existem vários pedidos para esta reserva. Consulte o pagamento existente no Balcão, sem cobrar novamente."
                : !linkedOrder
                  ? "A reserva já existe. Falta iniciar a taxa de rematrícula no Balcão; não crie outra matrícula."
                  : !hasReceiptReference
                    ? linkedOrder.status === "granted"
                      ? "A taxa foi registada, mas o recibo ainda precisa de verificação no Balcão."
                      : "A taxa de rematrícula ainda precisa de confirmação no Balcão."
                    : "A turma está fechada para confirmação. Contacte a direção escolar.";
            }
          }
        }
      }
    }

    if (!current && !inconsistent) {
      // A desistência não é "sem matrícula": o registo original persiste.
      const { data: withdrawn, error: withdrawnError } = await db.from("matriculas")
        .select("id,turma_id,session_id,motivo_fecho,data_fecho,ano_letivo")
        .eq("escola_id", escolaId).eq("aluno_id", studentId)
        .eq("session_id", activeYear!.id).eq("status", "desistente").eq("ativo", false)
        .limit(2);
      if (withdrawnError) return NextResponse.json(
        { ok: false, error: "Não foi possível verificar a desistência." }, { status: 503 },
      );
      if ((withdrawn ?? []).length > 1) {
        result.estado = "reconciliacao";
        result.reason = "Há registos de desistência duplicados; requer reconciliação administrativa.";
      } else if (withdrawn?.length === 1 && withdrawn[0].turma_id) {
        result.estado = "cancelada";
        result.reason = "Desistência registada neste ano. O histórico permanece preservado.";
        result.desistencia = {
          matriculaId: withdrawn[0].id,
          turmaId: withdrawn[0].turma_id,
          anoLetivoId: activeYear!.id,
          motivo: withdrawn[0].motivo_fecho,
          data: withdrawn[0].data_fecho,
        };
      }
    }

    const cicloVida = await carregarCicloVidaAluno(db, escolaId, studentId).catch(() => null);
    result.cicloVida = cicloVida;
    result.cicloVidaIndisponivel = cicloVida === null;
    // A ausência de matrícula ativa não significa que a matrícula não exista.
    // Fecho, cancelamento e estado legado do ano selecionado mantêm a identidade.
    const registroAno = cicloVida?.matriculas.find((item) => item.anoLetivo === activeYear!.ano);
    if (!current && !inconsistent && registroAno && !result.desistencia) {
      if (registroAno.estadoOperacional === "encerrada" || registroAno.estadoOperacional === "cancelada") {
        result.estado = registroAno.estadoOperacional;
        result.reason = registroAno.estadoOperacional === "encerrada"
          ? "A matrícula deste ano já está encerrada. Consulte o histórico oficial."
          : "A matrícula deste ano foi cancelada. Consulte o motivo e a auditoria.";
      } else if (registroAno.estadoOperacional === "revisao") {
        result.estado = "reconciliacao";
        result.reason = "O estado histórico desta matrícula exige revisão administrativa.";
      }
    }
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch (error) {
    console.error("[CURRENT-ENROLLMENT][GET]", { message: error instanceof Error ? error.message : "UNEXPECTED" });
    return NextResponse.json({ ok: false, error: "Não foi possível consultar o ano corrente." }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: studentId } = await params;
  if (!uuid.safeParse(studentId).success) return NextResponse.json({ ok: false, error: "Aluno inválido." }, { status: 400 });
  const parsed = confirmationSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Confirmação inválida." }, { status: 400 });

  try {
    const ctx = await context(studentId, parsed.data.escola_id);
    if (ctx.error) return ctx.error;
    const { db, escolaId, activeYear, current, inconsistent } = ctx;
    if (inconsistent || !current) {
      return NextResponse.json({ ok: false, code: "ENROLLMENT_RECONCILIATION_REQUIRED", error: "Não há uma reserva única e consistente para confirmar." }, { status: 409 });
    }
    const body = parsed.data;
    if (body.ano_letivo_id !== activeYear!.id || current.id !== body.matricula_id || current.turma_id !== body.turma_id) {
      return NextResponse.json({ ok: false, code: "ENROLLMENT_STALE", error: "A matrícula ou o ano letivo foram alterados. Atualize e reveja." }, { status: 409 });
    }
    if (canonicalEnrollmentStatus(current.status) === "ativa") {
      return NextResponse.json({ ok: true, idempotent: true, matricula_id: current.id });
    }
    if (canonicalEnrollmentStatus(current.status) !== "pendente" || current.ativo || !current.origem_transicao_matricula_id) {
      return NextResponse.json({ ok: false, code: "ENROLLMENT_INELIGIBLE", error: "A reserva não é elegível para confirmação direta. Utilize a reconciliação." }, { status: 409 });
    }
    const { data: origin, error: originError } = await db.from("matriculas")
      .select("id,ano_letivo,status")
      .eq("id", current.origem_transicao_matricula_id).eq("escola_id", escolaId).eq("aluno_id", studentId).maybeSingle();
    const { data: turma, error: turmaError } = await db.from("turmas")
      .select("id,session_id,ano_letivo,status_fecho").eq("id", current.turma_id).eq("escola_id", escolaId).maybeSingle();
    if (originError || turmaError || !origin || !turma || Number(origin.ano_letivo) >= activeYear!.ano ||
        turma.session_id !== activeYear!.id || Number(turma.ano_letivo) !== activeYear!.ano ||
        !["aberto", "open"].includes(String(turma.status_fecho).toLowerCase())) {
      return NextResponse.json({ ok: false, code: "ENROLLMENT_CONTEXT_INVALID", error: "Matrícula origem ou turma de destino incompatível." }, { status: 409 });
    }
    // Only a previously paid and issued enrollment may be resumed.
    // No payment, receipt, order, or fiscal document is created here.
    const { data: order, error: orderError } = await db.from("servico_pedidos")
      .select("id,status,matricula_id,valor_cobrado,contexto").eq("id", body.pedido_id)
      .eq("escola_id", escolaId).eq("aluno_id", studentId)
      .eq("servico_codigo", "SERV_REMATRICULA").maybeSingle();
    if (orderError || !order || !orderForEnrollment(order as OrderRow, current, activeYear!.id)) {
      return NextResponse.json({ ok: false, code: "ORDER_NOT_LINKED", error: "Pedido não pertence à reserva atual." }, { status: 409 });
    }
    const { data: intents, error: intentError } = await db.from("pagamento_intents")
      .select("id,amount,status").eq("escola_id", escolaId).eq("aluno_id", studentId)
      .eq("servico_pedido_id", order.id).eq("status", "settled").limit(30);
    const { data: payments, error: paymentsError } = await db.from("pagamentos")
      .select("id,valor_pago,status,meta")
      .eq("escola_id", escolaId).eq("aluno_id", studentId)
      .eq("status", "settled").limit(1000);
    if (intentError || paymentsError) return NextResponse.json({ ok: false, error: "Não foi possível validar os pagamentos." }, { status: 503 });
    const creditedIntents = (intents ?? []).reduce((sum: number, i: { amount: number | string }) => sum + Number(i.amount || 0), 0);
    const orderPayments = (payments ?? []).filter((p: { meta?: Record<string, unknown> }) =>
      p.meta?.pedido_id === order.id || p.meta?.servico_pedido_id === order.id,
    );
    const creditedPayments = orderPayments.reduce((sum: number, p: { valor_pago: number | string }) => sum + Number(p.valor_pago || 0), 0);
    // A payment may exist in both ledgers: use MAX rather than summing.
    const credited = Math.max(creditedIntents, creditedPayments);
    const expectedAmount = Number(order.valor_cobrado ?? 0);
    if (!Number.isFinite(expectedAmount) || expectedAmount < 0 ||
        (expectedAmount > 0 && credited + 0.00001 < expectedAmount) ||
        (expectedAmount === 0 && order.status !== "granted")) {
      return NextResponse.json({ ok: false, code: "ENROLLMENT_PAYMENT_REQUIRED", error: "A taxa de rematrícula não está comprovadamente liquidada." }, { status: 409 });
    }
    const receiptIds = (order.contexto ?? {}) as Record<string, unknown>;
    const receiptId = typeof receiptIds.recibo_doc_id === "string" ? receiptIds.recibo_doc_id : null;
    if (!receiptId || !uuid.safeParse(receiptId).success) {
      return NextResponse.json({ ok: false, code: "ENROLLMENT_RECEIPT_PENDING", error: "Taxa liquidada, mas ainda não há recibo identificado no pedido. Reconcilie o recibo antes de confirmar." }, { status: 409 });
    }
    const { data: receipt, error: receiptError } = await db.from("documentos_emitidos")
      .select("id,dados_snapshot").eq("id", receiptId).eq("escola_id", escolaId)
      .eq("aluno_id", studentId).eq("tipo", "recibo")
      .is("mensalidade_id", null).is("revoked_at", null).maybeSingle();
    if (receiptError || !receipt) return NextResponse.json({ ok: false, code: "ENROLLMENT_RECEIPT_INVALID", error: "Recibo da taxa não encontrado ou revogado." }, { status: 409 });
    // A receipt belonging to another operation on the same student is NOT
    // proof of this rematrícula's fee. Cross-reference its payment/intent.
    const snapshot = receipt.dados_snapshot && typeof receipt.dados_snapshot === "object"
      && !Array.isArray(receipt.dados_snapshot)
      ? receipt.dados_snapshot as Record<string, unknown> : {};
    const receiptPaymentId = snapshot.pagamento_id;
    const receiptIntentId = snapshot.pagamento_intent_id;
    const matchPayment = typeof receiptPaymentId === "string" &&
      orderPayments.some((p: { id: string }) => p.id === receiptPaymentId);
    const matchIntent = typeof receiptIntentId === "string" &&
      (intents ?? []).some((i: { id: string }) => i.id === receiptIntentId);
    if (!matchPayment && !matchIntent) {
      return NextResponse.json({
        ok: false, code: "ENROLLMENT_RECEIPT_MISMATCH",
        error: "O recibo identificado não comprova o pagamento deste pedido de rematrícula. É necessária reconciliação.",
      }, { status: 409 });
    }

    // Canonical overdue-debt definition: Luanda date, positive unpaid balance,
    // and due date strictly in the past. Future fees never block enrollment.
    const { data: originMonthly, error: debtError } = await db.from("mensalidades")
      .select("status,valor_previsto,valor_pago_total,data_vencimento").eq("escola_id", escolaId)
      .eq("matricula_id", origin.id);
    if (debtError) return NextResponse.json({ ok: false, error: "Não foi possível validar os saldos do ano anterior." }, { status: 503 });
    const overdue = await resolveRematriculaDebtGate(db, escolaId, originMonthly ?? []);
    if (overdue.total > 0) {
      return NextResponse.json({ ok: false, code: "REMATRICULA_DEBT_REQUIRED", error: "Existem mensalidades vencidas na matrícula de origem.", debt: { count: overdue.count, total: overdue.total } }, { status: 409 });
    }

    const { data: finished, error: finishError } = await db.rpc("finalizar_rematricula_balcao", {
      p_escola_id: escolaId,
      p_aluno_id: studentId,
      p_matricula_origem_id: origin.id,
      p_ano_letivo_id: activeYear!.id,
      p_destino_turma_id: current.turma_id,
      p_pedido_id: order.id,
    });
    if (finishError || !finished || finished.ok !== true || finished.matricula_id !== current.id) {
      console.warn("[CURRENT-ENROLLMENT][FINALIZE_GUARD]", { code: finishError?.code ?? null });
      return NextResponse.json({ ok: false, code: "ENROLLMENT_CANONICAL_REJECTED", error: "O RAA ou a validação canónica impediu a confirmação. Nenhuma nova cobrança foi criada." }, { status: 409 });
    }
    await recordAuditServer({
      escolaId, portal: "secretaria", acao: "MATRICULA_CORRENTE_CONFIRMADA",
      entity: "matriculas", entityId: current.id,
      details: { ano_letivo_id: activeYear!.id, pedido_id: order.id, origem_id: origin.id, confirma_sem_nova_cobranca: true },
    });
    return NextResponse.json({ ok: true, matricula_id: current.id, idempotent: false }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("[CURRENT-ENROLLMENT][POST]", { message: error instanceof Error ? error.message : "UNEXPECTED" });
    return NextResponse.json({ ok: false, error: "Falha ao confirmar a matrícula. Consulte o estado atualizado antes de tentar novamente." }, { status: 500 });
  }
}
