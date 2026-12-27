import "server-only";
// Acesso confinado da Central: service_role SO chama RPCs SECURITY DEFINER
// da feature (execute revogado a anon/authenticated). Nenhuma leitura livre
// de tabelas, nenhum log de telefone/token/descricao.
import { supabaseServerRole } from "@/lib/supabaseServerRole";

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabaseServerRole() as any).rpc(name, args);
  if (error) throw new Error(`WHATSAPP_CENTRAL_RPC_UNAVAILABLE:${name}`);
  return data as T;
}

export type CentralIdentity = {
  account_id: string | null; escola_id: string | null; rate_limited: boolean;
};
// Identidade centralizada da #923 (telefone verificado + elegibilidade),
// sem gastar o bucket de rate limit do reset.
export const resolveCentralIdentity = (phone: string) =>
  rpc<CentralIdentity>("klasse_central_identity_v1", { p_phone: phone });

export const issueCentralSession = (phone: string, tokenHash: string) =>
  rpc<boolean>("klasse_central_session_issue_v1", { p_phone: phone, p_token_hash: tokenHash });

export type CentralSession = {
  phone: string; account_id: string | null; escola_id: string | null;
  // Central e cobranca partilham Data API 4.0: o despacho no endpoint
  // unico e pelo kind da sessao, nunca so pela versao do payload.
  kind?: string;
} | null;
// Touch atomico: valida expiracao, conta exchanges (anti-loop) e devolve o
// telefone ligado no servidor. O cliente nunca fornece telefone/conta.
export const touchCentralSession = (tokenHash: string) =>
  rpc<CentralSession>("klasse_central_session_touch_v1", { p_token_hash: tokenHash });

export const closeCentralSession = (tokenHash: string) =>
  rpc<boolean>("klasse_central_session_close_v1", { p_token_hash: tokenHash });

// Hint de entrada no maximo 1/h/telefone (anti-loop de texto livre).
export const claimCentralHint = (phone: string) =>
  rpc<boolean>("klasse_central_hint_claim_v1", { p_phone: phone });

export type CentralWriteResult = {
  created: boolean; referencia: string | null; rate_limited?: boolean;
};

export const createCentralTicket = (input: {
  idempotencyKey: string; phone: string; categoria: string;
  descricao: string; nome: string; escola: string;
}) => rpc<CentralWriteResult>("klasse_central_ticket_create_v1", {
  p_idempotency_key: input.idempotencyKey, p_phone: input.phone,
  p_categoria: input.categoria, p_descricao: input.descricao,
  p_nome: input.nome, p_escola: input.escola,
});

export const createCentralDemo = (input: {
  idempotencyKey: string; phone: string; nome: string; escola: string;
  email: string; alunosFaixa: string; horario: string;
}) => rpc<CentralWriteResult & { existing?: boolean }>("klasse_central_demo_create_v1", {
  p_idempotency_key: input.idempotencyKey, p_phone: input.phone,
  p_nome: input.nome, p_escola: input.escola, p_email: input.email,
  p_alunos_faixa: input.alunosFaixa, p_horario: input.horario,
});

export const createCentralTraining = (input: {
  idempotencyKey: string; phone: string; tipo: string; escola: string;
  nome: string; participantes: string; horario: string;
}) => rpc<CentralWriteResult>("klasse_central_training_create_v1", {
  p_idempotency_key: input.idempotencyKey, p_phone: input.phone,
  p_tipo: input.tipo, p_escola: input.escola, p_nome: input.nome,
  p_participantes: input.participantes, p_horario: input.horario,
});

export const createCentralHandoff = (input: {
  idempotencyKey: string; phone: string; assunto: string;
  mensagem: string; nome: string; contexto: string;
}) => rpc<CentralWriteResult & { existing?: boolean }>("klasse_central_handoff_create_v1", {
  p_idempotency_key: input.idempotencyKey, p_phone: input.phone,
  p_assunto: input.assunto, p_mensagem: input.mensagem,
  p_nome: input.nome, p_contexto: input.contexto,
});

// Catalogo SSOT app_plan_limits (campos publicos apenas), lido em runtime.
export const readCentralPlans = () =>
  rpc<unknown>("klasse_central_plans_v1", {});

export const readCentralTicketStatus = (sessionHash: string, reference: string) =>
  rpc<{status: string; rated: boolean} | null>("klasse_central_ticket_status_v1",{p_session_hash:sessionHash,p_reference:reference});

export const rateCentralTicket = (sessionHash: string, reference: string, rating: number) =>
  rpc<boolean>("klasse_central_ticket_rate_v1",{p_session_hash:sessionHash,p_reference:reference,p_rating:rating});

export const readCentralOnboardingStatus = (sessionHash: string, code: string) =>
  rpc<{status:string;steps:unknown[]} | null>("klasse_central_onboarding_status_v1",{p_session_hash:sessionHash,p_code:code});

export const readCentralAgenda = (sessionHash:string,kind:"demonstracao"|"formacao") =>
 rpc<{id:string;starts_at:string}[]>("klasse_central_agenda_available_v1",{p_session_hash:sessionHash,p_kind:kind});
export const bookCentralAgenda = (sessionHash:string,kind:"demonstracao"|"formacao",slot:string,key:string,input:Record<string,unknown>) =>
 rpc<{confirmed:boolean;created?:boolean;starts_at?:string}>("klasse_central_agenda_book_v1",{p_session_hash:sessionHash,p_kind:kind,p_slot:slot,p_request_key:key,p_input:input});
