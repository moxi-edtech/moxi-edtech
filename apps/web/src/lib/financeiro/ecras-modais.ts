export const ECRAS_FINANCEIROS = [
  "recebimentos", "historico", "fecho-diario", "cobrancas", "radar", "turmas-alunos", "conciliacao", "tabelas-mensalidade",
  "relatorios", "relatorios/mensal-escolar", "relatorios/propinas", "relatorios/fluxo-caixa", "relatorios/pagamentos-status",
  "relatorios/reconciliacao-mensalidades",
] as const;
export type EcraFinanceiro = (typeof ECRAS_FINANCEIROS)[number];

type Destino = { tipo: "ecra"; ecra: EcraFinanceiro } | { tipo: "aluno"; id: string } | { tipo: "painel" };

/** Converte um link do Financeiro no ecrã que o painel abre em modal; null deixa o link navegar. */
export function ecraDoLink(href: string): Destino | null {
  if (!href.startsWith("/") || href.startsWith("//")) return null;
  const url = new URL(href, "https://klasse.invalid");
  const caminho = /^(?:\/escola\/[^/]+)?(?:\/operacoes)?\/financeiro(?:\/(.*?))?\/?$/.exec(url.pathname);
  if (!caminho) return null;
  const path = caminho[1] ?? "";
  if (!path) {
    const id = url.searchParams.get("aluno");
    return id ? { tipo: "aluno", id } : { tipo: "painel" };
  }
  // Um comprovativo concreto precisa do contexto que só a página lê.
  if (url.searchParams.has("candidatura")) return null;
  if (path === "pagamentos" || (path === "recebimentos" && url.searchParams.get("vista") === "historico")) return { tipo: "ecra", ecra: "historico" };
  if (path === "relatorios/extratos-alunos") return { tipo: "ecra", ecra: "turmas-alunos" };
  const ecra = ECRAS_FINANCEIROS.find((item) => item === path);
  return ecra && ecra !== "historico" ? { tipo: "ecra", ecra } : null;
}
