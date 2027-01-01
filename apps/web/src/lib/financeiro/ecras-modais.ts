export const ECRAS_FINANCEIROS = [
  "recebimentos", "historico", "recebido-no-mes", "saidas", "salarios", "fecho-diario", "cobrancas", "turmas-alunos", "conciliacao", "tabelas-mensalidade", "inicio-cobrancas",
  "relatorios", "relatorios/mensal-escolar",
  "relatorios/reconciliacao-mensalidades",
] as const;
export type EcraFinanceiro = (typeof ECRAS_FINANCEIROS)[number];

type Destino = { tipo: "ecra"; ecra: EcraFinanceiro; foco?: string } | { tipo: "aluno"; id: string } | { tipo: "painel" };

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
  // O pagamento de uma matrícula confere-se em «Validar comprovativos», já nesse pedido.
  const pedido = /^candidaturas(?:\/([^/]+))?$/.exec(path);
  const candidatura = pedido?.[1] ?? url.searchParams.get("candidatura") ?? undefined;
  if (pedido || (path === "recebimentos" && candidatura)) return { tipo: "ecra", ecra: "recebimentos", foco: candidatura ?? "matriculas" };
  if (path === "pagamentos" || (path === "recebimentos" && url.searchParams.get("vista") === "historico")) return { tipo: "ecra", ecra: "historico" };
  if (path === "relatorios/extratos-alunos") return { tipo: "ecra", ecra: "turmas-alunos" };
  const ecra = ECRAS_FINANCEIROS.find((item) => item === path);
  return ecra && ecra !== "historico" && ecra !== "recebido-no-mes" && ecra !== "saidas" && ecra !== "salarios" && ecra !== "inicio-cobrancas" ? { tipo: "ecra", ecra } : null;
}

const ALIAS_ANTIGOS: Record<string, string> = {
  radar: "cobrancas",
  "relatorios/pagamentos-status": "relatorios/mensal-escolar",
  "relatorios/fluxo-caixa": "relatorios/mensal-escolar",
  "relatorios/propinas": "relatorios/mensal-escolar",
};

/** Endereço do portal da escola para um endereço antigo `/financeiro/...`. */
export function destinoFinanceiroAntigo(escola: string, caminho: readonly string[], filtros: URLSearchParams): string {
  const pedido = caminho.map(encodeURIComponent).join("/");
  const path = ALIAS_ANTIGOS[pedido] ?? pedido;
  const query = new URLSearchParams(filtros);
  query.delete("_rsc");
  return `/escola/${encodeURIComponent(escola)}/financeiro${path ? `/${path}` : ""}${query.size ? `?${query}` : ""}`;
}
