import { CONFIG_MODULES } from "./configModules";
import {
  KNOWN_SETUP_FINDING_CODES,
  contextualResolution,
  setupFindingDisposition,
  type KnownSetupFindingCode,
} from "../setupContextualResolution";

/**
 * Cobertura de configuração do KLASSE — registo auditável da passada completa.
 *
 * Classe de automatização:
 * - A: automático derivado de dados já autoritativos, visível e reversível.
 * - B: um clique com preview de impacto e confirmação explícita.
 * - C: decisão humana; nunca inventada, fricção reduzida no lugar.
 * - D: dependência backend/produto registada com dono.
 *
 * Este registo não é diagnóstico, autorização nem escritor: é a classificação
 * que o teste de guarda cruza com CONFIG_MODULES, com os finding codes
 * canónicos e com as rotas `configuracoes/**` existentes. Rota ou código novo
 * sem classificação faz o teste falhar — os 100% ficam protegidos, não só
 * declarados. Matriz legível em docs/product/KLASSE_CONFIGURATION_COVERAGE.md.
 */
export type AutomationClass = "A" | "B" | "C" | "D";

export type ConfigurationCoverageItem = {
  id: string;
  area: string;
  classe: AutomationClass;
  /** Obrigatório para a escola operar, opcional, ou depende do contexto. */
  obrigatorio: "sim" | "não" | "contexto";
  /** Cobertura do Assist hoje: resolvedor, ambiente, estado, ou nenhuma. */
  assist: string;
  /** Fricção conhecida e automatização aplicada ou registada. */
  friccao: string;
};

/** Módulos do manifesto canónico de configurações (CONFIG_MODULES). */
export const CONFIG_MODULE_COVERAGE: ReadonlyArray<ConfigurationCoverageItem> = [
  { id: "sistema", area: "estado", classe: "A", obrigatorio: "contexto", assist: "fila/host de resolução", friccao: "Deteção e revalidação canónicas; permissão em taxas opcionais não conta como pendência (#707)." },
  { id: "calendario", area: "academico", classe: "C", obrigatorio: "sim", assist: "resolvedor calendar (workspace)", friccao: "Datas são decisão da escola; perfil oficial MED sugere e valida períodos (B na sugestão)." },
  { id: "avaliacao", area: "academico", classe: "C", obrigatorio: "sim", assist: "resolvedores evaluation/assessment-realization", friccao: "Pesos têm de somar 100 — validação imediata A; modelo recomendado pré-seleccionado visível no onboarding." },
  { id: "turmas", area: "academico", classe: "B", obrigatorio: "sim", assist: "resolvedores curriculum/academic", friccao: "Gerar turmas do currículo com preview; capacidade default 70 em migration deve ser sugestão visível/editável, nunca presumida (D até ao preview mostrar)." },
  { id: "estrutura", area: "academico", classe: "B", obrigatorio: "sim", assist: "ambiente classes; disposição ACADEMIC_COURSES_MISSING", friccao: "Preset de cursos/classes/disciplinas com diff antes de aplicar; duplicado em admin/secretaria/operacoes/onboarding." },
  { id: "horarios", area: "academico", classe: "B", obrigatorio: "sim", assist: "resolvedor timetables (workspace)", friccao: "Slots e rascunho gerado com conflitos visíveis (B); publicação continua decisão humana (C)." },
  { id: "financeiro", area: "financeiro", classe: "C", obrigatorio: "contexto", assist: "ambiente finance; disposição FINANCE_CONFIG_MISSING", friccao: "Multa/juros/descontos são política da escola; preview antes→depois e confirmação ao restringir acesso ou aumentar encargos (esta passada)." },
  { id: "mensalidades", area: "financeiro", classe: "C", obrigatorio: "sim", assist: "resolvedor prices (modal) + preview populacional", friccao: "Preços/vencimento são decisão; herança visível, aplicar a várias classes e vencimento comum com impacto são B." },
  { id: "identidade", area: "conta", classe: "C", obrigatorio: "contexto", assist: "ambiente finance (IBAN); resolvedor banking", friccao: "Nome/NIF/logo/IBAN pré-preenchidos do já registado (A); alterar é decisão com validação." },
  { id: "assinatura", area: "conta", classe: "C", obrigatorio: "contexto", assist: "nenhuma (facturação KLASSE)", friccao: "Plano e comprovativos; limites do plano derivados automaticamente na identidade (A)." },
  { id: "comunicacao", area: "comunicacao", classe: "C", obrigatorio: "não", assist: "nenhuma", friccao: "WhatsApp/SMS dependem de plano e sessão externa; estado da sessão derivado (A), ligar canal é decisão." },
  { id: "fluxos", area: "operacao", classe: "C", obrigatorio: "contexto", assist: "ambiente secretaria", friccao: "Janelas de matrícula, prazos e catálogo de documentos; ano efectivo derivado do calendário (A)." },
  { id: "excecoes", area: "academico", classe: "C", obrigatorio: "não", assist: "nenhuma", friccao: "Derrogações de pauta por disciplina/turma são decisão pedagógica registada." },
  { id: "avancado", area: "avancado", classe: "D", obrigatorio: "não", assist: "nenhuma", friccao: "Sem definições reais: guardava commit vazio e anunciava sucesso. Agora honesto, sem gravação fingida (esta passada); logs/permissões são backend (D, David/ChatGPT)." },
  { id: "sandbox", area: "operacao", classe: "A", obrigatorio: "não", assist: "nenhuma", friccao: "Fabricava estatísticas/conflitos e «aplicava» sem gravar. Agora só mostra dados reais da API de preview ou indisponível (esta passada)." },
];

/**
 * Rotas de configuração fora do manifesto ou duplicadas por portal.
 * Chave: segmento após `configuracoes/` ("" = hub) ou rota portal completa.
 */
export const CONFIG_ROUTE_COVERAGE: ReadonlyArray<ConfigurationCoverageItem & { rota: string }> = [
  { rota: "", id: "hub", area: "estado", classe: "A", obrigatorio: "contexto", assist: "próximo passo do diagnóstico canónico", friccao: "Hub deriva do manifesto e do snapshot; cartão vs Estado aguarda decisão de produto (D)." },
  { rota: "avaliacao-frequencia", id: "avaliacao-frequencia", area: "academico", classe: "A", obrigatorio: "não", assist: "resolvedor evaluation", friccao: "Página stub órfã sem módulo no manifesto; redirecciona para Avaliação e notas (esta passada)." },
  { rota: "seguranca", id: "seguranca", area: "avancado", classe: "D", obrigatorio: "não", assist: "nenhuma", friccao: "Stub «em breve» órfão; redirecciona para Avançado honesto (esta passada). Políticas reais são backend (D)." },
  { rota: "mensalidades", id: "mensalidades-redirect", area: "financeiro", classe: "A", obrigatorio: "contexto", assist: "resolvedor prices", friccao: "Redirect compatível para Taxas e propinas, preservando query; módulo do manifesto aponta para a rota canónica." },
  { rota: "financeiro/configuracoes/precos", id: "precos-redirect", area: "financeiro", classe: "A", obrigatorio: "contexto", assist: "resolvedor prices", friccao: "Redirect compatível para Taxas e propinas; cliente morto removido na #708." },
  { rota: "financeiro/tabelas-mensalidade", id: "tabelas-mensalidade", area: "financeiro", classe: "C", obrigatorio: "sim", assist: "resolvedor prices + ambiente finance", friccao: "Preçário canónico; herança, bulk e preview populacional reduzem repetição por classe." },
  { rota: "financeiro/cobrancas", id: "cobrancas", area: "financeiro", classe: "B", obrigatorio: "contexto", assist: "ambiente finance", friccao: "Geração de cobranças a partir de preços/vencimento já definidos; mostrar vencimento antes de gerar é B por fechar." },
  { rota: "financeiro/fiscal", id: "fiscal", area: "financeiro", classe: "D", obrigatorio: "contexto", assist: "nenhuma", friccao: "Onboarding fiscal existe, mas Ativação da Escola não tem estado fiscal autoritativo (etapa fixa) — D, backend/produto." },
  { rota: "horarios/slots", id: "horarios-slots", area: "academico", classe: "B", obrigatorio: "sim", assist: "resolvedor timetables", friccao: "Tempos de aula reutilizáveis entre turmas; rascunho com conflitos antes de publicar." },
  { rota: "gestao-acessos", id: "gestao-acessos", area: "operacao", classe: "C", obrigatorio: "sim", assist: "disposição TEAM_ADMIN_MISSING", friccao: "Papéis/permissões são decisão; encaminhamento Assist deriva destinatários por papel no servidor (A)." },
  { rota: "documentos-oficiais", id: "documentos-oficiais", area: "operacao", classe: "B", obrigatorio: "contexto", assist: "nenhuma", friccao: "Emissão em lote a partir de dados já registados; modelos/POP devem apontar para superfícies canónicas." },
  { rota: "rematricula/janelas", id: "rematricula-janelas", area: "operacao", classe: "C", obrigatorio: "contexto", assist: "popover taxa geral de rematrícula", friccao: "Janela é decisão; taxa geral vs própria com âmbito visível e confirmação de gratuitidade (#707)." },
  { rota: "onboarding", id: "onboarding", area: "estado", classe: "C", obrigatorio: "sim", assist: "resolvedor academic; ONBOARDING_NOT_FINISHED", friccao: "5 passos campo a campo na matriz; vencimento por âmbito sem default na UI (#708), atomicidade/default servidor D (David)." },
  { rota: "configuracoes/onboarding", id: "onboarding-alias", area: "estado", classe: "A", obrigatorio: "contexto", assist: "resolvedor academic", friccao: "Alias do onboarding; uma só experiência, sem duplicar campos." },
  { rota: "direccao", id: "direccao", area: "estado", classe: "D", obrigatorio: "contexto", assist: "fora da distribuição actual", friccao: "Transição/perfil oficial; distribuição Assist e autoridade KLASSE ID são frente ChatGPT/David." },
  { rota: "aluno/perfil", id: "aluno-perfil", area: "conta", classe: "C", obrigatorio: "não", assist: "fora da fence", friccao: "Portal do aluno fora da fence do snapshot; Assist lá exige contrato/autorização novos (D)." },
  { rota: "professor/perfil", id: "professor-perfil", area: "conta", classe: "C", obrigatorio: "não", assist: "fora da fence", friccao: "Portal do professor fora da fence do snapshot; Assist lá exige contrato/autorização novos (D)." },
];

/**
 * Classe por finding code canónico. Derivada da disposição/resolvedor
 * existentes para não criar segundo diagnóstico: código com resolvedor é
 * decisão humana assistida no lugar (C, com B onde há sugestão/preview);
 * disposição information/dependency é D ou A conforme o dono.
 */
const FINDING_CLASS_OVERRIDES: Partial<Record<KnownSetupFindingCode, AutomationClass>> = {
  // Sugestão/preview calculável a partir do já configurado.
  FINANCE_PRICING_MISSING: "B",
  FINANCE_ZERO_PRICE_REVIEW: "B",
  NO_CURRICULO_DRAFT: "B",
  ACADEMIC_OFFER_CURRICULUM_MISSING: "B",
  NO_TURMAS: "B",
  TURMAS_MISSING_DISCIPLINAS: "B",
  HORARIOS_SLOTS_MISSING: "B",
  TEACHER_ASSIGNMENTS_MISSING: "B",
  // Responsabilidade KLASSE / contrato em falta.
  SCHOOL_STATUS_BLOCKED: "D",
  PORTAL_ALUNO_DISABLED: "D",
  PORTAL_PROFESSOR_BLOCKED: "D",
  ONBOARDING_NOT_FINISHED: "C",
};

export function findingAutomationClass(code: KnownSetupFindingCode): AutomationClass {
  const override = FINDING_CLASS_OVERRIDES[code];
  if (override) return override;
  const disposition = setupFindingDisposition(code);
  if (disposition.mode === "information" && disposition.owner === "klasse") return "D";
  if (disposition.mode === "dependency") return "D";
  // Resolvedor contextual ou workspace: decisão da escola, resolvida no lugar.
  return contextualResolution(code) || disposition.mode === "workspace" ? "C" : "D";
}

export const FINDING_COVERAGE: ReadonlyArray<{ code: KnownSetupFindingCode; classe: AutomationClass }> =
  KNOWN_SETUP_FINDING_CODES.map((code) => ({ code, classe: findingAutomationClass(code) }));

/** Contagens para a matriz e para o reporte; sem denominadores inventados. */
export function coverageCounts() {
  const count = (items: ReadonlyArray<{ classe: AutomationClass }>) => ({
    A: items.filter((i) => i.classe === "A").length,
    B: items.filter((i) => i.classe === "B").length,
    C: items.filter((i) => i.classe === "C").length,
    D: items.filter((i) => i.classe === "D").length,
    total: items.length,
  });
  return {
    modules: count(CONFIG_MODULE_COVERAGE),
    routes: count(CONFIG_ROUTE_COVERAGE),
    findings: count(FINDING_COVERAGE),
    manifestModules: CONFIG_MODULES.length,
    knownCodes: KNOWN_SETUP_FINDING_CODES.length,
  };
}
