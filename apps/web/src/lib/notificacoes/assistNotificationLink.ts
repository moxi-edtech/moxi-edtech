import { assistAssignmentTarget, contextualResolution, type AssistAssignmentTarget } from "../setupContextualResolution";

/**
 * Deep-link de apresentação para a notificação de encaminhamento do Assist.
 *
 * O servidor (dispatchAssistNotificacao) já grava, na própria notificação:
 *   modal_id          = "assist:<code>"
 *   agrupamento_chave = "assist:<escolaId>:<anoLetivoId|"">:<code>:<target>"
 *   action_url        = "/escola/<escolaId>/admin/configuracoes"
 *   tipo              = "A"
 * Isso chega ao cliente em useNotificacoes (modal_id, agrupamento_chave e
 * action_url estão no select). Não é preciso contrato novo para abrir o
 * host no contexto: basta validar estritamente e cruzar as três fontes.
 *
 * Nada aqui concede privilégios: o code é apenas um pedido. O host volta a
 * buscar o snapshot autorizado (fetchSetupState) e só abre o resolvedor se
 * authorizedContextualTarget confirmar a pendência para este actor/escola/
 * ano. Um valor inventado ou adulterado cai no comportamento anterior
 * (navegar para o action_url do servidor, sem parâmetro assist).
 */

export const ASSIST_DEEP_LINK_PARAM = "assist";
export const ACADEMIC_YEAR_DEEP_LINK_PARAM = "ano_letivo_id";

export type AssistNotificationLink = {
  code: string;
  escolaId: string;
  anoLetivoId: string | null;
  target: AssistAssignmentTarget;
  /** action_url validado do servidor (fallback honesto). */
  actionUrl: string;
};

type AssistNotificationFields = {
  tipo?: string | null;
  modal_id?: string | null;
  agrupamento_chave?: string | null;
  action_url?: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[A-Z][A-Z0-9_]*$/;

/** Parse estrito: qualquer divergência entre modal_id, agrupamento e
 * action_url rejeita o deep-link (null = usar o fluxo anterior). */
export function parseAssistNotification(notificacao: AssistNotificationFields): AssistNotificationLink | null {
  if (notificacao.tipo !== "A") return null;

  const modal = /^assist:([A-Z][A-Z0-9_]*)$/.exec(notificacao.modal_id ?? "");
  if (!modal) return null;
  const code = modal[1];
  // Só codes com resolvedor contextual podem abrir o host. Codes de mera
  // disposição (ex.: SCHOOL_STATUS_BLOCKED) ficam no Estado da escola.
  if (!contextualResolution(code)) return null;

  const parts = (notificacao.agrupamento_chave ?? "").split(":");
  if (parts.length !== 5 || parts[0] !== "assist") return null;
  const [, escolaId, anoLetivoIdRaw, agrupamentoCode, target] = parts;
  if (!UUID.test(escolaId) || agrupamentoCode !== code) return null;
  if (anoLetivoIdRaw !== "" && !UUID.test(anoLetivoIdRaw)) return null;
  // O target gravado tem de ser o que o code implica hoje; se a política de
  // encaminhamento mudou, não confiar no valor antigo para decidir destino.
  if (assistAssignmentTarget(code) !== target) return null;

  const actionUrl = notificacao.action_url ?? "";
  // Apenas o destino interno exacto que o servidor emite para esta escola.
  // URLs absolutas, protocol-relative ou de outra escola são rejeitadas.
  const action = /^\/escola\/([^/?#]+)\/admin\/configuracoes\/?$/.exec(actionUrl);
  if (!action || action[1].toLowerCase() !== escolaId.toLowerCase()) return null;

  return {
    code,
    escolaId: escolaId.toLowerCase(),
    anoLetivoId: anoLetivoIdRaw ? anoLetivoIdRaw.toLowerCase() : null,
    target: target as AssistAssignmentTarget,
    actionUrl,
  };
}

const HOST_PORTALS = new Set(["admin", "operacoes", "secretaria", "financeiro"]);

/**
 * Destino do clique em «Resolver».
 *
 * - Já estamos num portal com host, na mesma escola e (se a notificação traz
 *   ano) no mesmo ano: ficar no lugar — mesmo pathname e restantes query
 *   params (polo, filtros), só acrescentando assist=<code>. O host trata o
 *   parâmetro, abre o resolvedor e retira-o da URL; fechar devolve o foco
 *   ao sino e a página por baixo nunca foi desmontada (scroll/estado intactos).
 * - Caso contrário (outra escola, portal sem host, ou ano diferente do
 *   seleccionado): fallback para o action_url do servidor com assist/ano,
 *   para o host abrir à chegada se estiver activo nesse portal; sem host,
 *   aterra no Estado da escola como hoje. Nunca se troca o ano lectivo
 *   seleccionado em silêncio dentro da página actual.
 */
export function assistNotificationHref(
  link: AssistNotificationLink,
  current: { pathname: string | null; search: string; escolaId?: string | null },
): { href: string; inPlace: boolean } {
  const params = new URLSearchParams(current.search);
  const currentYear = params.get(ACADEMIC_YEAR_DEEP_LINK_PARAM)?.toLowerCase() ?? null;
  const sameYear = !link.anoLetivoId || !currentYear || currentYear === link.anoLetivoId;

  const segments = (current.pathname ?? "").split("/").filter(Boolean);
  const inSameSchool = current.escolaId?.toLowerCase() === link.escolaId ||
    (segments[0] === "escola" && segments[1]?.toLowerCase() === link.escolaId);
  const portal = segments[0] === "escola" ? segments[2] : segments[0];
  const inPlace = Boolean(current.pathname) && inSameSchool && sameYear && HOST_PORTALS.has(portal ?? "");

  if (inPlace) {
    params.set(ASSIST_DEEP_LINK_PARAM, link.code);
    if (link.anoLetivoId && !currentYear) params.set(ACADEMIC_YEAR_DEEP_LINK_PARAM, link.anoLetivoId);
    const query = params.toString();
    return { href: query ? `${current.pathname}?${query}` : current.pathname!, inPlace: true };
  }

  const fallback = new URLSearchParams();
  fallback.set(ASSIST_DEEP_LINK_PARAM, link.code);
  if (link.anoLetivoId) fallback.set(ACADEMIC_YEAR_DEEP_LINK_PARAM, link.anoLetivoId);
  return { href: `${link.actionUrl}?${fallback.toString()}`, inPlace: false };
}

/**
 * Lado do host: lê o pedido da query string. Validação estrita do code;
 * escola/ano continuam a ser os do host/sessão (nunca os da URL), e o
 * snapshot autorizado decide se a pendência existe para este actor.
 */
export function parseAssistDeepLink(search: string): { code: string } | null {
  const code = new URLSearchParams(search).get(ASSIST_DEEP_LINK_PARAM);
  if (!code || !CODE.test(code) || !contextualResolution(code)) return null;
  return { code };
}

/** Query string sem o parâmetro assist (preserva ano, polo e filtros). */
export function stripAssistDeepLink(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(ASSIST_DEEP_LINK_PARAM);
  const query = params.toString();
  return query ? `?${query}` : "";
}
