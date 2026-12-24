import "server-only";
// Acesso confinado: service_role SO chama RPCs SECURITY DEFINER desta
// feature (execute revogado a anon/authenticated) e Auth Admin apos
// claim atomico. Nenhuma leitura livre de tabelas, nenhum log de segredos.
import { supabaseServerRole } from "@/lib/supabaseServerRole";

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabaseServerRole() as any).rpc(name, args);
  if (error) throw new Error(`WHATSAPP_RESET_RPC_UNAVAILABLE:${name}`);
  return data as T;
}

export const resolvePhone = (phone: string) =>
  rpc<{ account_id: string | null; rate_limited: boolean }>(
    "klasse_whatsapp_reset_resolve_v1", { p_phone: phone });

export const claimMetaMessage = (messageId: string) =>
  rpc<boolean>("klasse_whatsapp_claim_message_v1", { p_message_id: messageId });

export const issueFlowSession = (accountId: string, phone: string, tokenHash: string) =>
  rpc<boolean>("klasse_whatsapp_flow_session_issue_v1",
    { p_account: accountId, p_phone: phone, p_token_hash: tokenHash });

export const issueResetToken = (flowTokenHash: string, tokenHash: string) =>
  rpc<{ issued: boolean; email: string | null; phone: string | null }>(
    "klasse_whatsapp_reset_issue_v1",
    { p_flow_token_hash: flowTokenHash, p_token_hash: tokenHash });

export const claimResetToken = (tokenHash: string, ip: string) =>
  rpc<{ account_id: string | null; email: string | null }>(
    "klasse_whatsapp_reset_claim_v1", { p_token_hash: tokenHash, p_ip: ip });

export const completeReset = (tokenHash: string, ok: boolean, detail: string) =>
  rpc<boolean>("klasse_whatsapp_reset_complete_v1",
    { p_token_hash: tokenHash, p_ok: ok, p_detail: detail });

// E04: mecanismo suportado Supabase Auth. updateUserById (admin) muda a
// senha e apaga auth.sessions + refresh tokens na MESMA transaccao GoTrue.
// Access JWT ja emitido NAO e revogavel: vive ate exp (default 1h);
// getUser() falha porque a sessao ja nao existe. Nao prometer mais.
export async function setAccountPassword(accountId: string, password: string) {
  const { error } = await supabaseServerRole().auth.admin.updateUserById(accountId, { password });
  if (error) throw new Error("WHATSAPP_RESET_PASSWORD_REJECTED");
}
