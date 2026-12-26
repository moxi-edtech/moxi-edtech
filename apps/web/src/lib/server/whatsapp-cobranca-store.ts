import "server-only";
// Acesso confinado da cobranca: service_role SO chama RPCs SECURITY DEFINER
// da feature. Identidade, charge e referencia sao resolvidos na BD a partir
// do telefone da sessao; o cliente nunca fornece escola/charge/valor.
import { supabaseServerRole } from "@/lib/supabaseServerRole";

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabaseServerRole() as any).rpc(name, args);
  if (error) throw new Error(`WHATSAPP_COBRANCA_RPC_UNAVAILABLE:${name}`);
  return data as T;
}

export const issueCobrancaSession = (phone: string, tokenHash: string) =>
  rpc<boolean>("klasse_cobranca_session_issue_v1", {
    p_phone: phone, p_token_hash: tokenHash,
  });

export type CobrancaIdentity = {
  account_id: string | null; escola_id: string | null;
  escola_nome: string | null; rate_limited: boolean;
};
export const resolveCobrancaIdentity = (phone: string) =>
  rpc<CobrancaIdentity>("klasse_cobranca_identity_v1", { p_phone: phone });

export type CobrancaChargeResult = {
  found: boolean; escola_nome?: string; due_on?: string; period_end?: string;
  amount_kz?: number; estado?: string;
};
// Mensalidade em aberto mais antiga da escola do telefone verificado.
export const readCobrancaCharge = (phone: string) =>
  rpc<CobrancaChargeResult>("klasse_cobranca_charge_v1", { p_phone: phone });

export type CobrancaClaim = {
  outcome: "claimed" | "existing" | "pending" | "generating" | "no_charge" | "generic";
  claim_id?: string; entidade?: string; referencia?: string;
  amount_kz?: number; expires_at?: string;
};
// Reserva atomica: uma referencia activa por charge. "existing" devolve a
// referencia ja gerada (replay/segunda sessao nao gera outra).
export const claimCobrancaReference = (phone: string, idempotencyKey: string) =>
  rpc<CobrancaClaim>("klasse_cobranca_reference_claim_v1", {
    p_phone: phone, p_idempotency_key: idempotencyKey,
  });

export const attachCobrancaReference = (input: {
  claimId: string; entidade: string; referencia: string;
  expiresAt: string; providerRef: string | null;
}) => rpc<boolean>("klasse_cobranca_reference_attach_v1", {
  p_claim_id: input.claimId, p_entidade: input.entidade,
  p_referencia: input.referencia, p_expires_at: input.expiresAt,
  p_provider_ref: input.providerRef,
});

export const failCobrancaReference = (claimId: string) =>
  rpc<boolean>("klasse_cobranca_reference_fail_v1", { p_claim_id: claimId });

export type CobrancaWebhookResult = {
  outcome: "paid" | "already_paid" | "rejected";
  reason?: string;
};
// Confirmacao SO aqui, chamada pelo webhook assinado do banco/gateway.
export const confirmCobrancaWebhook = (input: {
  entidade: string; referencia: string; amountKz: number;
  paidOn: string; eventId: string;
}) => rpc<CobrancaWebhookResult>("klasse_cobranca_webhook_confirm_v1", {
  p_entidade: input.entidade, p_referencia: input.referencia,
  p_amount_kz: input.amountKz, p_paid_on: input.paidOn,
  p_event_id: input.eventId,
});
