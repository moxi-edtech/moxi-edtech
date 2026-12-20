export type ConfigModuleArea =
  | "estado"
  | "academico"
  | "financeiro"
  | "operacao"
  | "comunicacao"
  | "conta"
  | "avancado";

export type ConfigModuleIcon =
  | "settings"
  | "calendar"
  | "graduation"
  | "users"
  | "layers"
  | "wallet"
  | "landmark"
  | "building"
  | "credit-card"
  | "message"
  | "workflow"
  | "shield"
  | "alert"
  | "play";

export type ConfigStatusKey = "calendario" | "avaliacao" | "turmas" | "financeiro";

export type ConfigModule = {
  id: string;
  label: string;
  description: string;
  /** Path relative to `/admin/configuracoes`. Mutually exclusive with `portalPath`. */
  slug?: string;
  /** Absolute portal path outside `/admin/configuracoes`. Mutually exclusive with `slug`. */
  portalPath?: string;
  area: ConfigModuleArea;
  icon: ConfigModuleIcon;
  /** Included in the settings side menu. */
  menu?: boolean;
  /** Included in the settings hub quick access cards. */
  quick?: boolean;
  /** Included in the school status module grid. */
  statusGrid?: boolean;
  statusKey?: ConfigStatusKey;
};

/**
 * Single source of truth for school settings navigation.
 * The hub, the settings side menu and the status grid all derive from this list.
 */
export const CONFIG_MODULES: ReadonlyArray<ConfigModule> = [
  {
    id: "sistema",
    label: "Estado da escola",
    description: "Veja o que está pronto e o que falta configurar.",
    slug: "sistema",
    area: "estado",
    icon: "settings",
    menu: true,
  },
  {
    id: "calendario",
    label: "Calendário e prazos",
    description: "Ano lectivo, trimestres e prazos de notas.",
    slug: "calendario",
    area: "academico",
    icon: "calendar",
    menu: true,
    statusGrid: true,
    statusKey: "calendario",
  },
  {
    id: "avaliacao",
    label: "Avaliação e frequência",
    description: "Modelos efectivos e preferências de frequência.",
    slug: "avaliacao",
    area: "academico",
    icon: "graduation",
    menu: true,
    statusGrid: true,
    statusKey: "avaliacao",
  },
  {
    id: "turmas",
    label: "Turmas e currículo",
    description: "Oferta, matriz curricular, turmas e salas.",
    slug: "turmas",
    area: "academico",
    icon: "users",
    menu: true,
    statusGrid: true,
    statusKey: "turmas",
  },
  {
    id: "estrutura",
    label: "Oferta formativa",
    description: "Cursos, classes e disciplinas.",
    slug: "estrutura",
    area: "academico",
    icon: "layers",
    quick: true,
  },
  {
    id: "horarios",
    label: "Horários",
    description: "Tempos de aula e horários das turmas.",
    portalPath: "/horarios/quadro",
    area: "academico",
    icon: "calendar",
    quick: true,
  },
  {
    id: "financeiro",
    label: "Regras financeiras",
    description: "Regras de cobrança e dados bancários.",
    slug: "financeiro",
    area: "financeiro",
    icon: "wallet",
    menu: true,
    statusGrid: true,
    statusKey: "financeiro",
  },
  {
    id: "mensalidades",
    label: "Taxas e propinas",
    description: "Preçário, isenções e propinas.",
    portalPath: "/financeiro/tabelas-mensalidade",
    area: "financeiro",
    icon: "landmark",
    menu: true,
  },
  {
    id: "identidade",
    label: "Identidade da escola",
    description: "Logo, dados da escola e IBAN.",
    slug: "identidade",
    area: "conta",
    icon: "building",
    quick: true,
  },
  {
    id: "assinatura",
    label: "Assinatura KLASSE",
    description: "Plano e facturação.",
    slug: "assinatura",
    area: "conta",
    icon: "credit-card",
    menu: true,
  },
  {
    id: "comunicacao",
    label: "Comunicação",
    description: "Canais e modelos de mensagem.",
    slug: "comunicacao",
    area: "comunicacao",
    icon: "message",
    menu: true,
  },
  {
    id: "fluxos",
    label: "Fluxos académicos",
    description: "Regras de matrículas e acesso aos fechos, notas e calendário.",
    slug: "fluxos",
    area: "academico",
    icon: "workflow",
    menu: true,
  },
  {
    id: "excecoes",
    label: "Exceções",
    description: "Regras especiais e derrogações.",
    slug: "excecoes",
    area: "academico",
    icon: "alert",
    menu: true,
  },
  {
    id: "avancado",
    label: "Avançado",
    description: "Reset e operações irreversíveis.",
    slug: "avancado",
    area: "avancado",
    icon: "shield",
    menu: true,
    statusGrid: true,
  },
  {
    id: "sandbox",
    label: "Testar fluxo",
    description: "Simular operações sem gravar dados.",
    slug: "sandbox",
    area: "operacao",
    icon: "play",
  },
];

export function configModulePath(module: ConfigModule): string {
  return module.slug ? `/admin/configuracoes/${module.slug}` : module.portalPath ?? "/admin/configuracoes";
}

export function getConfigModules(filter: Pick<ConfigModule, "menu" | "quick" | "statusGrid">): ConfigModule[] {
  return CONFIG_MODULES.filter((module) =>
    (filter.menu === undefined || Boolean(module.menu) === filter.menu) &&
    (filter.quick === undefined || Boolean(module.quick) === filter.quick) &&
    (filter.statusGrid === undefined || Boolean(module.statusGrid) === filter.statusGrid),
  );
}
