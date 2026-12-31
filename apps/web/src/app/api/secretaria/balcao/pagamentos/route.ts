import { archivedStudentConflictResponse } from "@/lib/student-integrity/archived-conflict";
import { operationDiagnostics } from "@/lib/command-center/operation-failure";
import { NextResponse } from "next/server";
import { enrichOperationalReceiptSnapshot } from "@/lib/financeiro/enrichOperationalReceiptSnapshot";
import { z } from "zod";
import { fiscalCheckoutSchema, fiscalCheckoutRpc, fiscalCheckoutErrorStatus } from "@/lib/fiscal/providers/acquirer-checkout-schema";
import { checkoutNotWritten, isFiscalSelectionRejectedBeforePayment } from "@/lib/financeiro/checkout-recovery";
import { requireRoleInSchool } from "@/lib/authz";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";
import { recordAuditServer } from "@/lib/audit";
import { AcademicYearContextError, resolveAcademicYearContext } from "@/lib/academic-year/context";
import type { Database, Json } from "~types/supabase";
import { isBillingCompetencyAllowed, resolveTurmaBillingWindow } from "@/lib/financeiro/turma-billing-window";
import { resolveRegimeAcademico } from "@/lib/academico/regime-academico";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const optionalNonEmptyString = z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? null : value,
  z.string().trim().min(1).nullable().optional(),
);

const payloadSchema = z.object({
  aluno_id: z.string().uuid(),
  mensalidade_id: z.string().uuid().nullable().optional(),
  valor: z.number().positive(),
  metodo: z.enum(["cash", "tpa", "transfer", "mcx", "kiwk", "kwik"]),
  reference: optionalNonEmptyString,
  evidence_url: optionalNonEmptyString,
  gateway_ref: optionalNonEmptyString,
  ano_letivo_id: z.string().uuid().optional(),
  meta: z.record(z.unknown()).optional(),
  fiscal_checkout: fiscalCheckoutSchema.optional(),
});

type PagamentoRow = Database["public"]["Functions"]["financeiro_registrar_pagamento_secretaria"]["Returns"];
type BalcaoReciboResult =
  | { ok: true; doc_id: string | null; public_id: string | null; emitido_em: string | null; print_url?: string | null }
  | { ok: false; error: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function getStringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value : null;
}

type ReceiptItem = { descricao: string; valor: number };

function normalizeReceiptItems(meta: Record<string, unknown>, fallback: ReceiptItem): ReceiptItem[] {
  const rawItems = meta.itens_pagamento ?? meta.itens;
  if (!Array.isArray(rawItems)) return [fallback];

  const items = rawItems
    .filter((item) => item && typeof item === "object" && !Array.isArray(item))
    .map((item) => {
      const row = item as Record<string, unknown>;
      const nome = row.nome ?? row.descricao ?? row.referencia ?? row.label;
      const valor = Number(row.preco ?? row.valor ?? row.amount ?? 0);
      return {
        descricao: typeof nome === "string" && nome.trim() ? nome.trim() : "Item pago",
        valor,
      };
    })
    .filter((item) => Number.isFinite(item.valor) && item.valor >= 0);

  return items.length > 0 ? items : [fallback];
}

function normalizeReceiptType(meta: Record<string, unknown>): "pagamento" | "matricula" | "confirmacao" {
  const raw = String(meta.tipo_comprovativo ?? meta.tipo_operacao ?? meta.origem ?? "").toLowerCase();
  if (raw.includes("confirm") || raw.includes("rematric")) return "confirmacao";
  if (raw.includes("matric")) return "matricula";

  const items = Array.isArray(meta.itens) ? meta.itens : [];
  const hasConfirmation = items.some((item) => {
    const row = asRecord(item);
    return `${row.codigo ?? ""} ${row.nome ?? ""}`.toLowerCase().includes("rematric");
  });
  return hasConfirmation ? "confirmacao" : "pagamento";
}

export async function POST(request: Request) {
  const diagnostic = operationDiagnostics("balcao.payment");
  let phase: "authorization" | "validation" | "payment" | "receipt" = "authorization";
  try {
    const idempotencyKey =
      request.headers.get("Idempotency-Key") ?? request.headers.get("idempotency-key");
    if (!idempotencyKey) {
      return NextResponse.json(
        { ok: false, error: "Idempotency-Key header é obrigatório" },
        { status: 400 }
      );
    }

    const supabase = await supabaseServerTyped<Database>();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ ok: false, error: "Não autenticado" }, { status: 401 });
    }

    const escolaId = await resolveEscolaIdForUser(supabase, user.id, new URL(request.url).searchParams.get("escola_id"));
    if (!escolaId) {
      return NextResponse.json({ ok: false, error: "Escola não identificada" }, { status: 403 });
    }
    const authz = await requireRoleInSchool({
      supabase,
      escolaId,
      roles: [
        "secretaria",
        "secretaria_financeiro",
      "financeiro",
        "admin_financeiro",
        "admin",
        "admin_escola",
        "staff_admin",
      ],
    });
    if (authz.error) {
      return authz.error;
    }

    diagnostic.authorized(escolaId);
    phase = "validation";
    const body = await request.json().catch(() => null);
    const parsed = payloadSchema.safeParse(body);
    if (!parsed.success) {
    return NextResponse.json(
        {
          ok: false,
          error: parsed.error.issues?.[0]?.message || "Payload inválido",
          field: parsed.error.issues?.[0]?.path?.join(".") || null,
        },
        { status: 400 }
      );
    }

    const payload = parsed.data;
    const meta = asRecord(payload.meta);
    const fiscal = payload.fiscal_checkout;
    const fiscalArgs = fiscal ? fiscalCheckoutRpc(fiscal) : null;
    if ("fiscal_acquirer_intent_id" in meta ||
        (fiscal && (!fiscalArgs || process.env.FISCAL_ACQUIRER_SANDBOX !== "1" ||
         ![fiscal.checkoutKey, fiscal.checkoutKey + ":0"].includes(idempotencyKey)))) {
      return NextResponse.json({ ok: false, error: "Selecção fiscal indisponível ou inválida.", ...(fiscal ? checkoutNotWritten(idempotencyKey, fiscal.checkoutKey) : {}) }, { status: 400 });
    }
    const isDocumentoIndividual = meta.origem === "documentos_emissao_individual";
    if (isDocumentoIndividual) {
      const pedidoId = getStringField(meta, "pedido_id");
      const intentId = getStringField(meta, "pagamento_intent_id");
      const codigo = getStringField(meta, "servico_codigo");
      if (!pedidoId || !intentId || !codigo || !payload.ano_letivo_id || payload.mensalidade_id) {
        return NextResponse.json({ ok: false, error: "Pedido e intenção documental obrigatórios." }, { status: 400 });
      }
      const { data: pedido, error: pedidoError } = await supabase.from("servico_pedidos")
        .select("id, aluno_id, escola_id, matricula_id, servico_codigo, valor_cobrado, status, contexto")
        .eq("id", pedidoId).eq("escola_id", escolaId).eq("aluno_id", payload.aluno_id).maybeSingle();
      const { data: intent, error: intentError } = await supabase.from("pagamento_intents")
        .select("id, escola_id, aluno_id, servico_pedido_id, amount, status")
        .eq("id", intentId).eq("escola_id", escolaId).eq("aluno_id", payload.aluno_id).maybeSingle();
      if (pedidoError || intentError) {
        return NextResponse.json({ ok: false, error: "Não foi possível validar a solicitação." }, { status: 503 });
      }
      const contextoPedido = asRecord(pedido?.contexto);
      if (!pedido || !intent || !pedido.matricula_id ||
          (contextoPedido.ano_letivo_id != null && contextoPedido.ano_letivo_id !== payload.ano_letivo_id) ||
          pedido.servico_codigo !== codigo || intent.servico_pedido_id !== pedido.id ||
          Number(pedido.valor_cobrado) <= 0 ||
          Number(pedido.valor_cobrado) !== payload.valor ||
          Number(intent.amount) !== payload.valor ||
          !["pending_payment", "granted"].includes(pedido.status) ||
          ["settled", "canceled", "failed", "pending"].includes(intent.status)) {
        return NextResponse.json({
          ok: false, code: "DOCUMENT_PAYMENT_CONTEXT_MISMATCH",
          error: "Esta cobrança não corresponde ao serviço solicitado. Atualize o estado do documento.",
        }, { status: 409 });
      }
      const { data: matriculaPagamento } = await supabase.from("matriculas")
        .select("session_id").eq("escola_id", escolaId).eq("aluno_id", payload.aluno_id).eq("id", pedido.matricula_id).maybeSingle();
      if (matriculaPagamento?.session_id !== payload.ano_letivo_id) {
        return NextResponse.json({ ok: false, error: "A cobrança pertence a outro ano letivo." }, { status: 409 });
      }
    }
    const { data: existingPagamento, error: existingPagamentoError } = await supabase
      .from("pagamentos")
      .select("id, status, meta, aluno_id, mensalidade_id, valor_pago, metodo")
      .eq("escola_id", escolaId)
      .contains("meta", { idempotency_key: idempotencyKey })
      .maybeSingle();
    const preWrite = fiscal && !existingPagamento && !existingPagamentoError ? checkoutNotWritten(idempotencyKey, fiscal.checkoutKey) : {};
    if (existingPagamento && !fiscal && asRecord(existingPagamento.meta).fiscal_acquirer_intent_id) {
      return NextResponse.json({ ok: false, code: "IDEMPOTENCY_KEY_CONFLICT", error: "Retome o checkout fiscal original." }, { status: 409 });
    }
    // Repetir a mesma chave deve retomar também a emissão do recibo, não apenas
    // devolver o pagamento antigo. Reutilização com payload diferente é conflito.
    if (existingPagamento && (
      existingPagamento.aluno_id !== payload.aluno_id ||
      (existingPagamento.mensalidade_id ?? null) !== (payload.mensalidade_id ?? null) ||
      Number(existingPagamento.valor_pago) !== payload.valor ||
      existingPagamento.metodo !== (payload.metodo === "kiwk" ? "kwik" : payload.metodo)
    )) {
      return NextResponse.json({
        ok: false, code: "IDEMPOTENCY_KEY_CONFLICT",
        error: "Esta chave pertence a outro pagamento.",
      }, { status: 409 });
    }
    if (isDocumentoIndividual && existingPagamento && (
      getStringField(asRecord(existingPagamento.meta), "pedido_id") !== getStringField(meta, "pedido_id") ||
      getStringField(asRecord(existingPagamento.meta), "pagamento_intent_id") !== getStringField(meta, "pagamento_intent_id")
    )) {
      return NextResponse.json({ ok: false, code: "IDEMPOTENCY_KEY_CONFLICT", error: "A chave pertence a outro serviço documental." }, { status: 409 });
    }
    if (isDocumentoIndividual && !existingPagamento) {
      const { data: previous } = await supabase.from("pagamentos")
        .select("id").eq("escola_id", escolaId)
        .eq("pagamento_intent_id", getStringField(meta, "pagamento_intent_id")!)
        .neq("status", "voided").limit(1).maybeSingle();
      if (previous) {
        return NextResponse.json({
          ok: false, code: "PAYMENT_ALREADY_RECORDED",
          error: "Esta cobrança já foi registada. Atualize o estado antes de tentar novamente.",
        }, { status: 409 });
      }
    }
    const mensalidadeItem = (meta.itens as unknown[] | undefined)?.find((item) => asRecord(item).tipo === "mensalidade");
    const receiptItems = normalizeReceiptItems(meta, {
      descricao: getStringField(meta, "descricao_item") || "Propina",
      valor: Number(asRecord(mensalidadeItem).preco ?? payload.valor),
    });
    const receiptType = normalizeReceiptType(meta);
    const isPosViradaPayment = meta.origem === "pos_virada";
    let academicContext;
    try {
      academicContext = await resolveAcademicYearContext(supabase as any, {
        userId: user.id,
      requestedEscolaId: escolaId,
        requestedAcademicYearId: payload.ano_letivo_id,
        operation: isDocumentoIndividual ? "READ" : "WRITE",
      });
    } catch (err) {
      if (err instanceof AcademicYearContextError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code, ...preWrite }, { status: err.status });
      }
      throw err;
    }
    let billingAcademicYearId = academicContext.anoLetivoId;

    if (payload.mensalidade_id) {
      const { data: mensalidade, error: mensalidadeError } = await supabase
        .from("mensalidades")
        .select("id, matricula_id, aluno_id, turma_id, ano_letivo, mes_referencia, ano_referencia")
        .eq("escola_id", escolaId)
        .eq("id", payload.mensalidade_id)
        .maybeSingle();
      if (mensalidadeError) throw mensalidadeError;
      if (!mensalidade?.matricula_id) {
        return NextResponse.json({ ok: false, error: "Mensalidade não encontrada.", code: "ACADEMIC_ENTITY_NOT_FOUND", ...preWrite }, { status: 404 });
      }
      const { data: matriculaContext, error: matriculaContextError } = await supabase
        .from("matriculas")
        .select("id, aluno_id, turma_id, session_id, ano_letivo")
        .eq("escola_id", escolaId)
        .eq("id", mensalidade.matricula_id)
        .maybeSingle();
      if (matriculaContextError) throw matriculaContextError;
      if (!matriculaContext) {
        return NextResponse.json({ ok: false, error: "A matrícula da mensalidade não foi encontrada.", code: "ACADEMIC_ENTITY_NOT_FOUND", ...preWrite }, { status: 409 });
      }
      const belongsToAluno = String(mensalidade.aluno_id ?? "") === String(payload.aluno_id)
        || String(matriculaContext.aluno_id ?? "") === String(payload.aluno_id);
      if (!belongsToAluno) {
        return NextResponse.json({ ok: false, error: "A mensalidade não pertence ao aluno selecionado.", code: "ACADEMIC_ENTITY_NOT_FOUND", ...preWrite }, { status: 409 });
      }

      // O ano de competência é o ano civil do mês (ex.: maio/2026), não o
      // ano letivo da matrícula. Em calendários atravessados, usar
      // ano_referencia aqui seleciona a janela errada e bloqueia cobranças.
      const billingTurmaId = mensalidade.turma_id ?? matriculaContext?.turma_id ?? null;
      // A mensalidade keeps the canonical civil/academic year even when an
      // old matrícula was removed or has a stale session_id.
      const billingYear = Number(mensalidade.ano_letivo ?? mensalidade.ano_referencia ?? matriculaContext?.ano_letivo);

      if (mensalidade.mes_referencia && mensalidade.ano_referencia) {
        // Regularização de dívida pode ocorrer no ano letivo seguinte.
        // A janela deve ser a do ano letivo da matrícula, não a do ano ativo.
        const yearQuery = supabase
          .from("anos_letivos")
          .select("id, ano, data_inicio, data_fim")
          .eq("escola_id", escolaId);
        const { data: anoConfig, error: anoConfigError } = await yearQuery
          .eq("ano", billingYear)
          .order("ativo", { ascending: false })
          .order("data_inicio", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (anoConfigError) throw anoConfigError;
        if (!anoConfig) {
          return NextResponse.json({
            ok: false,
            error: "O ano letivo da matrícula não foi encontrado.",
            code: "ACADEMIC_YEAR_NOT_FOUND", ...preWrite,
          }, { status: 409 });
        }
        billingAcademicYearId = anoConfig?.id ?? academicContext.anoLetivoId;
        if (anoConfig?.data_inicio && anoConfig.data_fim) {
          const { data: resolvedWindowRows, error: resolvedWindowError } = billingTurmaId && anoConfig.id
            ? await (supabase as any).rpc("resolve_turma_janela_cobranca", {
                p_turma_id: billingTurmaId,
                p_ano_letivo_id: anoConfig.id,
              })
            : { data: null, error: null };
          if (resolvedWindowError) {
            return NextResponse.json({ ok: false, error: "Não foi possível resolver a janela de cobrança da turma.", code: "BILLING_WINDOW_RESOLUTION_FAILED" }, { status: 500 });
          }
          const resolvedWindow = Array.isArray(resolvedWindowRows) ? resolvedWindowRows[0] : resolvedWindowRows;
          const regime = billingTurmaId
            ? await resolveRegimeAcademico(supabase, billingTurmaId)
            : null;
          const janela = resolveTurmaBillingWindow({
            academicStart: anoConfig.data_inicio,
            academicEnd: anoConfig.data_fim,
            customWindow: resolvedWindow,
            isClasseExame: Boolean(regime?.eh_classe_exame),
          });
          if (!isBillingCompetencyAllowed(janela, {
            ano: Number(mensalidade.ano_referencia),
            mes: Number(mensalidade.mes_referencia),
          })) {
            return NextResponse.json({
              ok: false,
              error: "Esta mensalidade está fora da janela de cobrança da turma e não pode ser liquidada.",
              code: "MONTH_OUTSIDE_ACADEMIC_YEAR", ...preWrite,
              context: {
                turma_id: billingTurmaId,
                ano_letivo_id: anoConfig.id,
                ano: anoConfig.ano,
                data_inicio_permitida: janela.dataInicio,
                data_fim_permitida: janela.dataFim,
                competencia: `${mensalidade.ano_referencia}-${String(mensalidade.mes_referencia).padStart(2, "0")}`,
              },
              next_action: { type: "contact_secretaria", label: "Rever o ano letivo, a turma e a competência", href: "/secretaria/operacoes-academicas" },
            }, { status: 409 });
          }
        }
      }
      if (isPosViradaPayment) {
        const matriculaOrigemId = getStringField(meta, "matricula_origem_id");
        if (!matriculaOrigemId || matriculaOrigemId !== mensalidade.matricula_id) {
          return NextResponse.json({ ok: false, error: "A mensalidade não pertence à matrícula de origem da pendência.", code: "POS_VIRADA_CONTEXT_MISMATCH", ...preWrite }, { status: 409 });
        }
      } else if (matriculaContext) {
        // Legacy records can have a correct numeric year but a missing/stale
        // session_id. Reject only a real cross-year conflict.
        const matriculaYear = Number(matriculaContext.ano_letivo);
        if (matriculaYear > 0 && matriculaYear !== billingYear) {
          return NextResponse.json({
            ok: false,
            error: "A entidade não pertence ao ano letivo da mensalidade.",
            code: "CROSS_YEAR_ENTITY_MISMATCH", ...preWrite,
          }, { status: 409 });
        }
      }
    }
    const metodo = payload.metodo === "kiwk" ? "kwik" : payload.metodo;
    
    // 1. Registro Financeiro
    phase = "payment";
    const paymentArgs = {
      p_escola_id: escolaId,
      p_aluno_id: payload.aluno_id,
      p_mensalidade_id: (payload.mensalidade_id ?? null) as any,
      p_valor: payload.valor,
      p_metodo: metodo,
      p_reference: payload.reference ?? undefined,
      p_evidence_url: payload.evidence_url ?? undefined,
      p_gateway_ref: payload.gateway_ref ?? undefined,
      // Serviço sem mensalidade: o ano selecionado foi validado pelo servidor.
      // Não confiar em meta.matricula_id do cliente (pode ser a origem da
      // rematrícula, e uma reconciliação pode ter atualizado essa origem).
      // O recibo seleciona a classe do mesmo ano letivo, nunca por updated_at.
      p_meta: {
        ...meta,
        ...(payload.mensalidade_id ? {} : { ano_letivo_id: academicContext.anoLetivoId }),
        idempotency_key: idempotencyKey,
      },
    };
    const { data: pagamento, error: pgError } = fiscalArgs
      ? await (supabase as any).rpc("financeiro_registrar_pagamento_fiscal_sandbox", {
          ...paymentArgs, ...fiscalArgs, p_key: idempotencyKey,
        })
      : existingPagamento
        ? { data: existingPagamento, error: null }
        : await supabase.rpc("financeiro_registrar_pagamento_secretaria", paymentArgs);

    if (pgError) {
      const fiscalStatus = fiscalCheckoutErrorStatus(pgError);
      if (fiscalStatus) {
        const rejected = Boolean(fiscal && !existingPagamento && !existingPagamentoError && isFiscalSelectionRejectedBeforePayment(pgError));
        return NextResponse.json({ ok: false, code: "FISCAL_CHECKOUT_CONFLICT",
          error: rejected ? "Revise a selecção fiscal e tente novamente." : "Não foi possível confirmar a selecção fiscal. Retome o checkout original.",
          ...(rejected && fiscal ? checkoutNotWritten(idempotencyKey, fiscal.checkoutKey) : {}) }, { status: fiscalStatus });
      }
      const conflict=archivedStudentConflictResponse(pgError,escolaId,"balcao.payment");
      if(conflict)return conflict;
      return diagnostic.failure(pgError, phase, 400, "Não foi possível registar o pagamento.");
    }
    phase = "receipt";

    // 2. Emissão Fiscal Síncrona (O Papel na Mão)
    const pagamentoRow = pagamento as PagamentoRow | null;
    let recibo: BalcaoReciboResult = { ok: false, error: "Recibo não aplicável" };
    if (payload.mensalidade_id && meta.emitir_recibo !== false) {
      try {
        const { data: reciboData, error: reciboError } = await supabase.rpc("emitir_recibo", {
          p_mensalidade_id: payload.mensalidade_id,
        });
        if (reciboError) {
          recibo = { ok: false, error: reciboError.message || "Falha ao emitir recibo" };
        } else {
          const rec = asRecord(reciboData);
          const recOk = rec.ok === true;
          recibo = recOk
            ? {
                ok: true,
                doc_id: getStringField(rec, "doc_id"),
                public_id: getStringField(rec, "public_id"),
                emitido_em: getStringField(rec, "emitido_em"),
                print_url: getStringField(rec, "doc_id")
                  ? `/secretaria/documentos/${getStringField(rec, "doc_id")}/recibo/print`
                  : null,
              }
            : { ok: false, error: getStringField(rec, "erro") || "Falha ao emitir recibo" };
        }
        if (recibo.ok && recibo.doc_id) {
          await enrichOperationalReceiptSnapshot({
            escolaId,
            docId: recibo.doc_id,
            alunoId: payload.aluno_id,
            extraSnapshot: {
              tipo_comprovativo: receiptType,
              itens_pagamento: receiptItems,
              referencia: receiptItems.map((item) => item.descricao).join(", "),
              valor_pago: receiptItems.reduce((total, item) => total + item.valor, 0),
              metodo: metodo,
              data_pagamento: new Date().toISOString(),
            },
          });
        }
      } catch (reciboErr: unknown) {
        const message = reciboErr instanceof Error ? reciboErr.message : String(reciboErr);
        recibo = { ok: false, error: message };
      }
    } else if (pagamentoRow?.id && pagamentoRow.status === "settled" && meta.emitir_recibo !== false) {
      try {
        const { data: reciboData, error: reciboError } = await (supabase as any).rpc("emitir_recibo_servicos", {
          p_pagamento_id: pagamentoRow.id,
        });
        const rec = asRecord(reciboData);
        if (reciboError) {
          recibo = { ok: false, error: reciboError.message || "Falha ao emitir recibo" };
        } else if (rec.ok === true) {
          const docId = getStringField(rec, "doc_id");
          recibo = {
            ok: true,
            doc_id: docId,
            public_id: getStringField(rec, "public_id"),
            emitido_em: getStringField(rec, "emitido_em"),
            print_url: docId ? `/secretaria/documentos/${docId}/recibo/print` : null,
          };
          if (docId) {
            await enrichOperationalReceiptSnapshot({
              escolaId,
              docId,
              alunoId: payload.aluno_id,
              extraSnapshot: {
                tipo_comprovativo: receiptType,
                itens_pagamento: receiptItems,
                referencia: receiptItems.map((item) => item.descricao).join(", "),
                valor_pago: receiptItems.reduce((total, item) => total + item.valor, 0),
                metodo,
                data_pagamento: new Date().toISOString(),
              },
            });
          }
        } else {
          recibo = { ok: false, error: getStringField(rec, "erro") || "Falha ao emitir recibo" };
        }
      } catch (reciboErr: unknown) {
        const message = reciboErr instanceof Error ? reciboErr.message : String(reciboErr);
        recibo = { ok: false, error: message };
      }
    }
    // A emissão fiscal permanece desligada até o motor fiscal estar ativo.
    const fiscalResult = { ok: false, error: "Emissão fiscal desativada" } as const;

    recordAuditServer({
      escolaId,
      portal: "secretaria",
      acao: "PAGAMENTO_REGISTRADO",
      entity: "pagamento",
      entityId: pagamentoRow?.id ?? null,
      details: { valor: payload.valor, metodo, fiscal_ok: fiscalResult.ok, ano_letivo_id: academicContext.anoLetivoId },
    }).catch(() => null);

    const intentId = getStringField(meta, "pagamento_intent_id");
    if (intentId && !isDocumentoIndividual) {
      await confirmPagamentoIntent({
        supabase,
        intentId: String(intentId),
        escolaId,
        metodo,
        reference: payload.reference ?? null,
        terminalId: payload.gateway_ref ?? null,
        evidenceUrl: payload.evidence_url ?? null,
        meta,
      });
    }

    return NextResponse.json({ 
      ok: true, 
      data: pagamento,
      idempotent: Boolean(existingPagamento),
      recibo,
      fiscal: fiscalResult
    });
  } catch (e) {
    return diagnostic.failure(e, phase, 500, "Não foi possível concluir o pagamento.");
  }
}


async function confirmPagamentoIntent({
  supabase,
  intentId,
  escolaId,
  metodo,
  reference,
  terminalId,
  evidenceUrl,
  meta,
}: {
  supabase: Awaited<ReturnType<typeof supabaseServerTyped<Database>>>;
  intentId: string;
  escolaId: string;
  metodo: string;
  reference: string | null;
  terminalId: string | null;
  evidenceUrl: string | null;
  meta: Record<string, unknown>;
}) {
  const { data: intent, error } = await supabase
    .from("pagamento_intents")
    .select("id, escola_id, status, servico_pedido_id")
    .eq("id", intentId)
    .maybeSingle();

  if (error || !intent || intent.escola_id !== escolaId) {
    return;
  }

  if (intent.status === "settled" || intent.status === "canceled") {
    return;
  }

  const normalizedMetodo = metodo === "kwik" ? "kiwk" : metodo;
  // A origem fornecida pelo cliente NUNCA pode liquidar TPA/transferência.
  // Só cash confirmado no balcão ou conciliação financeira posterior liquida.
  const newStatus = normalizedMetodo === "cash" ? "settled" : "pending";

  await supabase
    .from("pagamento_intents")
    .update({
      method: normalizedMetodo,
      status: newStatus,
      reference: reference ?? undefined,
      terminal_id: terminalId ?? undefined,
      evidence_url: evidenceUrl ?? undefined,
      meta: { ...meta, confirmed_via: "balcao_pagamentos" } as Json,
      settled_at: newStatus === "settled" ? new Date().toISOString() : null,
    })
    .eq("id", intentId);

  if (newStatus === "settled" && intent.servico_pedido_id) {
    await supabase
      .from("servico_pedidos")
      .update({ status: "granted" })
      .eq("id", intent.servico_pedido_id)
      .eq("escola_id", escolaId)
      .eq("status", "pending_payment");
  }
}
