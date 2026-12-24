import "server-only";
// Acesso confinado: service_role SO chama RPCs SECURITY DEFINER desta
// feature (execute revogado a anon/authenticated) e Auth Admin apos
// consumo atomico do token. Nenhuma leitura livre de tabelas.
import { supabaseServerRole } from "@/lib/supabaseServerRole";

export async function resolvePhone(phone: string) {
  const { data, error } = await (supabaseServerRole() as any).rpc("klasse_whatsapp_reset_resolve_v1", { p_phone: phone });
  if (error) throw new Error("WHATSAPP_RESET_RESOLVE_UNAVAILABLE");
  return data as { account_ids: string[]; guardian_contact: boolean; rate_limited: boolean };
}

export async function issueResetToken(accountId: string, phone: string, tokenHash: string) {
  const { data, error } = await (supabaseServerRole() as any).rpc("klasse_whatsapp_reset_issue_v1", {
    p_account: accountId, p_phone: phone, p_token_hash: tokenHash,
  });
  if (error) throw new Error("WHATSAPP_RESET_ISSUE_UNAVAILABLE");
  return data as { issued: boolean; email: string | null };
}

export async function consumeResetToken(tokenHash: string, ip: string) {
  const { data, error } = await (supabaseServerRole() as any).rpc("klasse_whatsapp_reset_consume_v1", {
    p_token_hash: tokenHash, p_ip: ip,
  });
  if (error) throw new Error("WHATSAPP_RESET_CONSUME_UNAVAILABLE");
  return data as { account_id: string | null; email: string | null };
}

export async function finishReset(accountId: string) {
  const { error } = await (supabaseServerRole() as any).rpc("klasse_whatsapp_reset_finish_v1", { p_account: accountId });
  if (error) throw new Error("WHATSAPP_RESET_FINISH_UNAVAILABLE");
}

export async function setAccountPassword(accountId: string, password: string) {
  const { error } = await supabaseServerRole().auth.admin.updateUserById(accountId, { password });
  if (error) throw new Error("WHATSAPP_RESET_PASSWORD_REJECTED");
}
