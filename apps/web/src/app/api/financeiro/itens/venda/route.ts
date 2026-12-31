import { NextResponse } from "next/server";
import { z } from "zod";
import { recordAuditServer } from "@/lib/audit";
import { checkoutNotWritten } from "@/lib/financeiro/checkout-recovery";
import { requireRoleInSchool } from "@/lib/authz";
import { K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP } from "@/lib/roles";
import { supabaseServerTyped } from "@/lib/supabaseServer";
import { resolveEscolaIdForUser } from "@/lib/tenant/resolveEscolaIdForUser";

export const dynamic = "force-dynamic";
export const revalidate = 0;
const headers = { "Cache-Control": "private, no-store" };

const money = z.number().min(0).max(99_999_999).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, "Use no máximo duas casas decimais.");
const text = z.string().trim().max(2000).nullish();
const schema = z.object({
  aluno_id: z.string().uuid("Escolha o aluno."),
  item_id: z.string().uuid("Escolha o item."),
  quantidade: z.number().int().positive().max(10_000),
  desconto: money.default(0),
  /** What the operator saw. The price itself is always read from the catalogue. */
  total_esperado: money,
  /** null = entregue agora, por pagar. */
  metodo: z.enum(["cash", "tpa", "transfer"]).nullable(),
  reference: text,
  evidence_url: text,
  descricao: text,
}).strict();

const errors: Record<string, [number, string]> = {
  SALE_FORBIDDEN: [403, "Sem permissão."],
  SALE_INVALID: [400, "Dados da venda inválidos."],
  SALE_STUDENT_NOT_FOUND: [404, "Aluno não encontrado nesta escola."],
  SALE_ITEM_NOT_FOUND: [404, "Item não encontrado nesta escola."],
  SALE_ITEM_INACTIVE: [409, "Este item está desactivado."],
  SALE_OUT_OF_STOCK: [409, "Stock insuficiente."],
  SALE_PRICE_CHANGED: [409, "O preço do item mudou. Actualize e confirme o novo total."],
  SALE_REPLAY_CONFLICT: [409, "Esta chave pertence a outra venda."],
  "DATA: reference_required_for_tpa": [400, "Indique a referência do TPA."],
  "DATA: evidence_required_for_transfer": [400, "Indique o comprovativo da transferência ou depósito."],
};
const fail = (status: number, error: string, fields: Record<string, unknown> = {}) =>
  NextResponse.json({ ok: false, error, ...fields }, { status, headers });
const unavailable = (key: string) => fail(503, "Venda de artigos indisponível. Se já tentou, confirme o estado antes de iniciar outra venda.", {
  code: "SALE_CONTRACT_NOT_READY", ...checkoutNotWritten(key),
});

/**
 * The database does the whole sale in one transaction: stock, charge and payment, the payment
 * through the same writer as the counter. Anything that follows a payment (cash closing, ledger,
 * fiscal request) follows from it; this route issues nothing itself.
 */
export async function POST(request: Request) {
  const key = request.headers.get("Idempotency-Key")?.trim();
  if (!key || key.length < 8 || key.length > 200) return fail(400, "Idempotency-Key header é obrigatório");
  const supabase = await supabaseServerTyped<any>();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail(401, "Não autenticado");
  const escolaId = await resolveEscolaIdForUser(supabase, user.id);
  if (!escolaId) return fail(403, "Escola não identificada");
  const authz = await requireRoleInSchool({ supabase, escolaId, roles: [...K12_FINANCEIRO_OPERACIONAL_ROLE_GROUP] });
  if (authz.error) return authz.error;

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(400, parsed.error.issues[0]?.message ?? "Dados da venda inválidos.", checkoutNotWritten(key));
  const sale = parsed.data;
  // The new writer and these three columns enter atomically in the candidate.
  // A bounded, tenant-scoped HEAD checks the installed contract without reading
  // any records. Never fall back to the old writer (it records paid stock with
  // no canonical payment). A normal migrated DB has no such columns.
  const { error: contractError } = await supabase.from("financeiro_lancamentos")
    .select("item_id,quantidade,idempotency_key", { head: true })
    .eq("escola_id", escolaId).limit(0);
  if (contractError) return unavailable(key);
  const { data, error } = await supabase.rpc("registrar_venda_avulsa", {
    p_escola_id: escolaId, p_aluno_id: sale.aluno_id, p_item_id: sale.item_id, p_quantidade: sale.quantidade,
    p_desconto: sale.desconto, p_total_esperado: sale.total_esperado, p_metodo: sale.metodo, p_idempotency_key: key,
    p_reference: sale.reference ?? null, p_evidence_url: sale.evidence_url ?? null, p_descricao: sale.descricao ?? null,
  });
  if (error) {
    // PGRST202 is a schema-cache/dispatch failure; no writer ran. Never try
    // the obsolete signature, even if the schema changed since the HEAD.
    if (error.code === "PGRST202") return unavailable(key);
    const known = errors[error.message];
    if (!known) console.error("[ITENS-VENDA]", { code: error.code ?? null });
    return known ? fail(known[0], known[1], {
      code: error.message,
      ...(error.message === "SALE_REPLAY_CONFLICT" ? {} : checkoutNotWritten(key)),
    }) : fail(500, "Não foi possível confirmar a venda. Repita para recuperar o resultado.");
  }
  if (!data || typeof data.lancamento_id !== "string") return fail(500, "Não foi possível confirmar a venda. Repita para recuperar o resultado.");
  if (!data.replayed) {
    recordAuditServer({
      escolaId, portal: "financeiro", acao: "VENDA_ITEM_REGISTADA", entity: "financeiro_lancamentos", entityId: data.lancamento_id,
      details: { item_id: sale.item_id, quantidade: sale.quantidade, total: data.total, pagamento_id: data.pagamento_id },
    }).catch(() => null);
  }
  return NextResponse.json({ ok: true, result: data }, { headers });
}
