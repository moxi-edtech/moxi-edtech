// apps/web/src/lib/sidebarNav.ts
import { type UserRole } from "@/hooks/useUserRole";

export type IconName = string;

export type SubNavItem = {
  href: string;
  label: string;
  badge?: string;
  whenAcademicYearRollover?: boolean;
  whenPreviousAcademicYear?: boolean;
  requiresClassPlanning?: boolean;
};

export type NavItem = {
  href: string;
  label: string;
  icon: IconName;
  badge?: string;
  section?: string;
  whenAcademicYearRollover?: boolean;
  whenPreviousAcademicYear?: boolean;
  children?: SubNavItem[];
  /** Rotas equivalentes que devem manter a secção activa e expandida. */
  activePrefixes?: string[];
};

export type SidebarRole = UserRole | "operacoes";

/** Only a complete /operacoes path segment selects the Operations shell.
 * /secretaria/operacoes-academicas is a Secretaria route, never Operations.
 */
export function isOperationsPortalPath(pathname: string): boolean {
  return /^\/(?:escola\/[^/]+\/)?operacoes(?:\/|$)/.test(pathname);
}

type SidebarConfig = {
  [key in SidebarRole]?: NavItem[];
};

export const sidebarConfig: SidebarConfig = {
  superadmin: [
    { href: "/super-admin", label: "Dashboard", icon: "LayoutDashboard" },
    { href: "/super-admin/health", label: "Saúde", icon: "HeartPulse" },
    { href: "/super-admin/diagnostics", label: "Diagnostics", icon: "Activity" },
    { href: "/super-admin/klasse-connect", label: "KLASSE Connect", icon: "RadioTower" },
    { href: "/super-admin/escolas", label: "Escolas", icon: "Building2" },
    { href: "/super-admin/centros-formacao", label: "Centros Formação", icon: "GraduationCap" },
    { href: "/super-admin/onboarding", label: "Activação de escolas", icon: "UserPlus", badge: "Novo" },
    { href: "/super-admin/crm", label: "CRM", icon: "UsersRound" },
    { href: "/super-admin/marketing", label: "Marketing", icon: "Megaphone" },
    { href: "/super-admin/planos", label: "Planos e Preços", icon: "Settings2" },
    { href: "/super-admin/cobrancas", label: "Cobranças", icon: "BadgeDollarSign" },
    { href: "/super-admin/subscricoes", label: "Subscrições", icon: "CreditCard", badge: "Novo" },
    { href: "/super-admin/usuarios", label: "Usuários", icon: "Users" },
    { href: "/super-admin/comunicacao", label: "Comunicação", icon: "Mail", badge: "Novo" },
  ],
  operacoes: [
    { href: "/escola/[escolaId]/operacoes/dashboard", label: "Dashboard", icon: "LayoutDashboard" },
    { section: "Gestão escolar", href: "/escola/[escolaId]/operacoes/alunos", label: "Alunos", icon: "Users" },
    {
      section: "Gestão escolar",
      href: "/escola/[escolaId]/operacoes/admissoes",
      label: "Matrículas",
      activePrefixes: ["/escola/[escolaId]/operacoes/matriculas", "/escola/[escolaId]/secretaria/admissoes", "/escola/[escolaId]/secretaria/matriculas"],
      icon: "UserPlus",
      children: [
        { href: "/escola/[escolaId]/operacoes/admissoes", label: "Lista de matrículas" },
        { href: "/escola/[escolaId]/operacoes/admissoes/nova", label: "Nova matrícula" },
        { href: "/escola/[escolaId]/operacoes/rematricula", label: "Rematrículas" },
        { href: "/escola/[escolaId]/operacoes/rematricula/janelas", label: "Janelas de rematrícula" },
        { href: "/escola/[escolaId]/operacoes/rematricula/reconciliacao", label: "Pendências de reconciliação", badge: "Resolver" },
      ],
    },
    {
      section: "Gestão escolar",
      href: "/escola/[escolaId]/operacoes/turmas",
      label: "Turmas & Classes",
      icon: "GraduationCap",
      children: [
        { href: "/escola/[escolaId]/operacoes/turmas", label: "Lista de turmas" },
        { href: "/escola/[escolaId]/operacoes/turmas/preparar", label: "Preparar turmas", requiresClassPlanning: true },
        { href: "/escola/[escolaId]/operacoes/turmas?status=pendente", label: "Pendentes" },
        { href: "/escola/[escolaId]/operacoes/turmas/ocupacao", label: "Ocupação" },
        { href: "/escola/[escolaId]/operacoes/classes", label: "Classes" },
      ],
    },
    { section: "Gestão escolar", href: "/escola/[escolaId]/operacoes/professores", label: "Professores", icon: "User" },
    { section: "Gestão escolar", href: "/escola/[escolaId]/operacoes/funcionarios", label: "Funcionários", icon: "Users" },
    {
      section: "Gestão escolar",
      href: "/escola/[escolaId]/operacoes/acesso-alunos",
      label: "Acessos ao Portal",
      icon: "KeyRound",
      activePrefixes: ["/escola/[escolaId]/operacoes/acessos"],
    },
    {
      section: "Académico",
      href: "/escola/[escolaId]/operacoes/academico",
      label: "Operações Académicas",
      icon: "Activity",
      activePrefixes: [
        "/escola/[escolaId]/operacoes/operacoes-academicas",
        "/escola/[escolaId]/admin/operacoes-academicas",
      ],
      children: [
        { href: "/escola/[escolaId]/operacoes/academico", label: "Visão geral" },
        { href: "/escola/[escolaId]/operacoes/academico/arquivo", label: "Arquivo Académico" },
        { href: "/escola/[escolaId]/operacoes/academico/calendario-avaliacoes", label: "Calendário de avaliações" },
        { href: "/escola/[escolaId]/operacoes/academico/pendencias-pos-virada", label: "Pendências pós-virada", whenPreviousAcademicYear: true, badge: "Resolver" },
        { href: "/escola/[escolaId]/operacoes/academico/reconciliacao-historica", label: "Reconciliação Histórica" },
        { href: "/escola/[escolaId]/operacoes/academico/reclassificacao-finalistas", label: "Reclassificação de Finalistas", whenPreviousAcademicYear: true },
        { href: "/escola/[escolaId]/admin/operacoes-academicas/wizard", label: "Virada do ano letivo", whenAcademicYearRollover: true },
        { href: "/escola/[escolaId]/operacoes/academico/fechamento-academico", label: "Fechamento Trimestral" },
        { href: "/escola/[escolaId]/operacoes/academico/fechamento-academico/cockpit", label: "Cockpit de Prontidão" },
        { href: "/escola/[escolaId]/operacoes/academico/sanidade", label: "Sanidade Académica" },
      ],
    },
    {
      section: "Académico",
      href: "/escola/[escolaId]/operacoes/calendario",
      label: "Horários & Calendário",
      icon: "CalendarDays",
      children: [
        { href: "/escola/[escolaId]/operacoes/horarios/quadro", label: "Quadro de horários" },
        { href: "/escola/[escolaId]/operacoes/calendario", label: "Calendário escolar" },
      ],
    },
    {
      section: "Académico",
      href: "/escola/[escolaId]/operacoes/documentos",
      label: "Documentos",
      icon: "FileText",
      children: [
        { href: "/escola/[escolaId]/operacoes/documentos", label: "Emissão de Declarações" },
        { href: "/escola/[escolaId]/operacoes/documentos-oficiais", label: "Documentos Oficiais (MED)" },
        { href: "/escola/[escolaId]/operacoes/provas", label: "Central de provas" },
      ],
    },
    { section: "Financeiro", href: "/escola/[escolaId]/operacoes/fecho-diario", label: "Fecho diário", icon: "CalendarDays" },
    {
      section: "Financeiro",
      href: "/escola/[escolaId]/operacoes/financeiro",
      label: "Financeiro",
      icon: "Wallet",
      children: [
        { href: "/escola/[escolaId]/operacoes/financeiro", label: "Visão geral" },
        { href: "/escola/[escolaId]/operacoes/radar", label: "Radar de inadimplência" },
        { href: "/escola/[escolaId]/operacoes/financeiro/recebimentos", label: "Recebimentos" },
        { href: "/escola/[escolaId]/operacoes/financeiro/conciliacao", label: "Conciliação bancária" },
        { href: "/escola/[escolaId]/operacoes/financeiro/cobrancas", label: "Cobranças" },
        { href: "/escola/[escolaId]/operacoes/financeiro/tabelas-mensalidade", label: "Taxas e propinas" },
        { href: "/escola/[escolaId]/operacoes/financeiro/fiscal", label: "Fiscal" },
        { href: "/escola/[escolaId]/operacoes/financeiro/relatorios", label: "Relatórios" },
      ],
    },
    { section: "Comunicação", href: "/escola/[escolaId]/operacoes/comunicacao/sms", label: "KLASSE Connect", icon: "RadioTower" },
    {
      section: "Comunicação",
      href: "/escola/[escolaId]/operacoes/avisos",
      label: "Avisos",
      icon: "Megaphone",
      children: [
        { href: "/escola/[escolaId]/operacoes/avisos", label: "Fila de avisos" },
        { href: "/escola/[escolaId]/operacoes/alertas", label: "Alertas operacionais" },
        { href: "/escola/[escolaId]/operacoes/avisos/novo", label: "Novo aviso" },
      ],
    },
    {
      section: "Comunicação",
      href: "/escola/[escolaId]/operacoes/comunicacao",
      label: "Comunicações",
      icon: "MessageSquare",
      children: [
        { href: "/escola/[escolaId]/operacoes/comunicacao", label: "Visão geral" },
        { href: "/escola/[escolaId]/operacoes/comunicacao/whatsapp", label: "Central WhatsApp" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/comunicacao", label: "Configurar sessão" },
      ],
    },
    {
      section: "Gestão",
      href: "/escola/[escolaId]/operacoes/relatorios",
      label: "Relatórios",
      icon: "BarChart3",
      children: [
        { href: "/escola/[escolaId]/operacoes/relatorios", label: "Auditoria" },
        { href: "/escola/[escolaId]/operacoes/relatorios/mapa-aproveitamento", label: "Mapa de Aproveitamento" },
        { href: "/escola/[escolaId]/operacoes/relatorios/mensal-escolar", label: "Mensal Escolar" },
        { href: "/escola/[escolaId]/operacoes/relatorios/propinas", label: "Propinas" },
      ],
    },
    {
      section: "Gestão",
      href: "/escola/[escolaId]/operacoes/importacoes",
      label: "Integração de Dados",
      icon: "History",
      children: [
        { href: "/escola/[escolaId]/operacoes/importacoes", label: "Histórico de importações" },
        { href: "/escola/[escolaId]/operacoes/migracao/alunos", label: "Migrar alunos" },
        { href: "/escola/[escolaId]/operacoes/migracao/historico", label: "Histórico transitado" },
        { href: "/escola/[escolaId]/operacoes/migracao/pautas", label: "Migrar pautas" },
        { href: "/escola/[escolaId]/operacoes/exportacoes", label: "Exportações" },
      ],
    },
    {
      section: "Gestão",
      href: "/escola/[escolaId]/operacoes/configuracoes",
      label: "Configurações",
      icon: "Settings2",
      children: [
        { href: "/escola/[escolaId]/operacoes/configuracoes", label: "Visão geral" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/estrutura", label: "Oferta formativa" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/identidade", label: "Identidade" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/calendario", label: "Calendário escolar" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/avaliacao", label: "Sistema de avaliação" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/turmas", label: "Turmas e currículo" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/financeiro", label: "Políticas financeiras" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/assinatura", label: "Assinatura Klasse" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/comunicacao", label: "Comunicação" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/fluxos", label: "Matrículas e notas" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/excecoes", label: "Exceções" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/sistema", label: "Sistema" },
        { href: "/escola/[escolaId]/operacoes/configuracoes/avancado", label: "Avançado" },
      ],
    },
  ],
  admin: [
    { href: "/escola/[escolaId]/admin/dashboard", label: "Dashboard", icon: "LayoutDashboard" },
    { href: "/escola/[escolaId]/admin/alunos", label: "Alunos", icon: "Users", section: "Gestão escolar" },
    {
      href: "/escola/[escolaId]/secretaria/admissoes",
      label: "Matrículas",
      icon: "UserPlus",
      section: "Gestão escolar",
      children: [
        { href: "/escola/[escolaId]/secretaria/admissoes", label: "Lista de matrículas" },
        { href: "/escola/[escolaId]/secretaria/admissoes/nova", label: "Nova matrícula" },
        { href: "/escola/[escolaId]/secretaria/rematricula/reconciliacao", label: "Pendências de reconciliação", badge: "Resolver" },
      ],
    },
    { href: "/escola/[escolaId]/admin/turmas", label: "Turmas", icon: "GraduationCap", section: "Gestão escolar", children: [
      { href: "/escola/[escolaId]/admin/turmas", label: "Lista de turmas" },
      { href: "/escola/[escolaId]/admin/turmas/preparar", label: "Preparar turmas", requiresClassPlanning: true },
      { href: "/escola/[escolaId]/admin/turmas?status=pendente", label: "Pendentes" },
    ] },
    { href: "/escola/[escolaId]/admin/professores", label: "Professores", icon: "User", section: "Gestão escolar" },
    {
      href: "/escola/[escolaId]/admin/operacoes-academicas",
      label: "Académico",
      icon: "Activity",
      section: "Académico",
      children: [
        { href: "/escola/[escolaId]/admin/operacoes-academicas", label: "Visão geral" },
        { href: "/escola/[escolaId]/admin/operacoes-academicas/calendario-avaliacoes", label: "Calendário de avaliações" },
        { href: "/escola/[escolaId]/admin/operacoes-academicas/reconciliacao-historica", label: "Reconciliação histórica" },
      ],
    },
    { href: "/escola/[escolaId]/horarios/quadro", label: "Horários", icon: "CalendarClock", section: "Académico" },
    { href: "/escola/[escolaId]/admin/operacoes-academicas/wizard", label: "Virada do ano letivo", icon: "RefreshCw", section: "Académico", whenAcademicYearRollover: true },
    { href: "/escola/[escolaId]/admin/documentos-oficiais", label: "Documentos Oficiais", icon: "FileText", section: "Académico" },
    { href: "/escola/[escolaId]/admin/fecho-diario", label: "Fecho diário", icon: "CalendarDays", section: "Financeiro" },
    { href: "/escola/[escolaId]/financeiro/tabelas-mensalidade", label: "Taxas e propinas", icon: "Layers", section: "Financeiro" },
    { href: "/escola/[escolaId]/admin/configuracoes/financeiro", label: "Políticas financeiras", icon: "Wallet", section: "Financeiro" },
    { href: "/escola/[escolaId]/admin/comunicacao/sms", label: "KLASSE Connect", icon: "RadioTower", section: "Comunicação" },
    { href: "/escola/[escolaId]/admin/avisos", label: "Avisos", icon: "Megaphone", section: "Comunicação" },
    { href: "/escola/[escolaId]/admin/comunicacao", label: "Comunicações", icon: "MessageSquare", section: "Comunicação", children: [
      { href: "/escola/[escolaId]/admin/comunicacao", label: "Visão geral" },
      { href: "/escola/[escolaId]/admin/comunicacao/whatsapp", label: "Central WhatsApp" },
    ] },
    {
      href: "/escola/[escolaId]/admin/relatorios",
      label: "Relatórios",
      icon: "BarChart",
      section: "Gestão",
      children: [
        { href: "/escola/[escolaId]/admin/relatorios", label: "Visão geral" },
        { href: "/escola/[escolaId]/financeiro/relatorios/mensal-escolar", label: "Mensal Escolar" },
      ],
    },
    { href: "/escola/[escolaId]/admin/ai/actions", label: "Central IA", icon: "ClipboardList", section: "Gestão" },
    {
      href: "/escola/[escolaId]/admin/configuracoes",
      label: "Configurações",
      icon: "Settings2",
      section: "Gestão",
      children: [
        { href: "/escola/[escolaId]/admin/configuracoes", label: "Visão geral" },
        { href: "/escola/[escolaId]/admin/configuracoes/calendario", label: "Calendário" },
        { href: "/escola/[escolaId]/admin/configuracoes/avaliacao", label: "Avaliações" },
        { href: "/escola/[escolaId]/admin/configuracoes/turmas", label: "Turmas e currículo" },
        { href: "/escola/[escolaId]/horarios/quadro", label: "Horários" },
        { href: "/escola/[escolaId]/admin/configuracoes/assinatura", label: "Assinatura Klasse" },
        { href: "/escola/[escolaId]/admin/configuracoes/fluxos", label: "Matrículas e notas" },
        { href: "/escola/[escolaId]/admin/configuracoes/excecoes", label: "Exceções" },
        { href: "/escola/[escolaId]/admin/configuracoes/avancado", label: "Avançado" },
      ],
    },
  ],
  secretaria: [
    { href: "/escola/[escolaId]/secretaria", label: "Dashboard", icon: "LayoutDashboard" },
    {
      section: "Gestão escolar",
      href: "/escola/[escolaId]/secretaria/alunos",
      label: "Alunos",
      icon: "Users",
      children: [
        { href: "/escola/[escolaId]/secretaria/alunos", label: "Lista de alunos" },
        { href: "/escola/[escolaId]/secretaria/rematricula", label: "Rematrícula" },
        { href: "/escola/[escolaId]/secretaria/rematricula/janelas", label: "Janelas de rematrícula" },
        { href: "/escola/[escolaId]/secretaria/rematricula/reconciliacao", label: "Pendências de reconciliação", badge: "Resolver" },
      ],
    },
    {
      section: "Gestão escolar",
      href: "/escola/[escolaId]/secretaria/admissoes",
      label: "Matrículas",
      icon: "GraduationCap",
      activePrefixes: ["/escola/[escolaId]/secretaria/matriculas"],
      children: [
        { href: "/escola/[escolaId]/secretaria/admissoes", label: "Lista de matrículas" },
        { href: "/escola/[escolaId]/secretaria/admissoes/nova", label: "Nova matrícula" },
      ],
    },
    {
      section: "Gestão escolar",
      href: "/escola/[escolaId]/secretaria/turmas",
      label: "Turmas",
      icon: "BookOpen",
      children: [
        { href: "/escola/[escolaId]/secretaria/turmas", label: "Lista de turmas" },
        { href: "/escola/[escolaId]/secretaria/classes", label: "Classes" },
      ],
    },
    { section: "Gestão escolar", href: "/escola/[escolaId]/secretaria/acesso", label: "Acesso ao Portal", icon: "KeyRound" },
    {
      section: "Académico",
      href: "/escola/[escolaId]/secretaria/operacoes-academicas",
      label: "Operações Acadêmicas",
      icon: "Activity",
      children: [
        { href: "/escola/[escolaId]/secretaria/operacoes-academicas", label: "Visão geral" },
        { href: "/escola/[escolaId]/secretaria/operacoes-academicas/arquivo", label: "Arquivo Académico" },
        { href: "/escola/[escolaId]/secretaria/operacoes-academicas/calendario-avaliacoes", label: "Calendário de avaliações" },
        { href: "/escola/[escolaId]/operacoes/academico/pendencias-pos-virada", label: "Pendências pós-virada", whenPreviousAcademicYear: true, badge: "Resolver" },
        { href: "/escola/[escolaId]/secretaria/operacoes-academicas/reconciliacao-historica", label: "Reconciliação Histórica" },
        { href: "/escola/[escolaId]/secretaria/operacoes-academicas/reclassificacao-finalistas", label: "Reclassificação de Finalistas", whenPreviousAcademicYear: true },
      ],
    },
    {
      section: "Académico",
      href: "/escola/[escolaId]/horarios/quadro",
      label: "Horários",
      icon: "CalendarClock",
      children: [
        { href: "/escola/[escolaId]/horarios/quadro", label: "Quadro de horários" },
      ],
    },
    { section: "Académico", href: "/escola/[escolaId]/secretaria/calendario", label: "Calendário", icon: "CalendarDays" },
    { section: "Financeiro", href: "/escola/[escolaId]/secretaria/recebimentos", label: "Recebimentos", icon: "Wallet" },
    { section: "Financeiro", href: "/escola/[escolaId]/secretaria/fecho-diario", label: "Fecho diário", icon: "CalendarDays" },
    { section: "Documentação", href: "/escola/[escolaId]/secretaria/documentos-oficiais", label: "Documentos Oficiais", icon: "FileText" },
    { section: "Comunicação", href: "/escola/[escolaId]/operacoes/comunicacao", label: "Comunicações", icon: "MessageSquare", children: [
      { href: "/escola/[escolaId]/operacoes/comunicacao", label: "Visão geral" },
      { href: "/escola/[escolaId]/admin/comunicacao/whatsapp", label: "Central WhatsApp" },
    ] },
    {
      section: "Gestão",
      href: "/escola/[escolaId]/secretaria/relatorios",
      label: "Relatórios",
      icon: "BarChart3",
      children: [
        { href: "/escola/[escolaId]/secretaria/relatorios", label: "Auditoria" },
        { href: "/escola/[escolaId]/secretaria/relatorios/mensal-escolar", label: "Mensal Escolar" },
        { href: "/escola/[escolaId]/secretaria/relatorios/propinas", label: "Propinas" },
        { href: "/escola/[escolaId]/secretaria/relatorios/mapa-aproveitamento", label: "Mapa de Aproveitamento" },
      ],
    },
    { section: "Gestão", href: "/escola/[escolaId]/secretaria/importacoes", label: "Histórico de Importações", icon: "History" },
    { section: "Gestão", href: "/escola/[escolaId]/secretaria/exportacoes", label: "Exportações", icon: "Archive" },
  ],
  financeiro: [
    { href: "/escola/[escolaId]/financeiro", label: "Dashboard", icon: "LayoutDashboard" },
    {
      section: "Operações",
      href: "/escola/[escolaId]/financeiro/pagamentos",
      label: "Pagamentos",
      icon: "Wallet",
      children: [
        { href: "/escola/[escolaId]/financeiro/recebimentos", label: "Recebimentos" },
        { href: "/escola/[escolaId]/financeiro/pagamentos", label: "Histórico de pagamentos" },
        { href: "/escola/[escolaId]/financeiro/cobrancas", label: "Cobranças" },
        { href: "/escola/[escolaId]/financeiro/fecho-diario", label: "Fecho diário" },
        { href: "/escola/[escolaId]/financeiro/conciliacao", label: "Conciliação" },
        { href: "/escola/[escolaId]/secretaria/rematricula/reconciliacao", label: "Pendências de reconciliação", badge: "Resolver" },
      ],
    },
    {
      section: "Gestão financeira",
      href: "/escola/[escolaId]/financeiro/tabelas-mensalidade",
      label: "Tabelas",
      icon: "Layers",
      children: [
        { href: "/escola/[escolaId]/financeiro/tabelas-mensalidade", label: "Taxas e propinas" },
      ],
    },
    {
      section: "Gestão financeira",
      href: "/escola/[escolaId]/financeiro/relatorios",
      label: "Relatórios",
      icon: "BarChart",
      children: [
        { href: "/escola/[escolaId]/financeiro/relatorios", label: "Visão geral" },
        { href: "/escola/[escolaId]/financeiro/relatorios/mensal-escolar", label: "Mensal Escolar" },
        { href: "/escola/[escolaId]/financeiro/relatorios/propinas", label: "Propinas" },
        { href: "/escola/[escolaId]/financeiro/relatorios/fluxo-caixa", label: "Fluxo de Caixa" },
        { href: "/escola/[escolaId]/financeiro/relatorios/pagamentos-status", label: "Pagamentos Status" },
        { href: "/escola/[escolaId]/financeiro/relatorios/detalhados", label: "Detalhados" },
      ],
    },
    { section: "Gestão financeira", href: "/escola/[escolaId]/financeiro/fiscal", label: "Fiscal & Compliance", icon: "BadgeDollarSign" },
    { section: "Gestão escolar", href: "/escola/[escolaId]/financeiro/turmas-alunos", label: "Turmas & Alunos", icon: "UsersRound" },
    { section: "Académico", href: "/escola/[escolaId]/operacoes/calendario", label: "Calendário escolar", icon: "CalendarDays" },
    { section: "Académico", href: "/escola/[escolaId]/operacoes/academico/reclassificacao-finalistas", label: "Reclassificação de Finalistas", whenPreviousAcademicYear: true, icon: "GraduationCap", badge: "Académico" },
    { section: "Académico", href: "/escola/[escolaId]/operacoes/academico/pendencias-pos-virada", label: "Pendências pós-virada", whenPreviousAcademicYear: true, icon: "AlertTriangle", badge: "Resolver" },
    { section: "Comunicação", href: "/escola/[escolaId]/admin/comunicacao/whatsapp", label: "WhatsApp KLASSE", icon: "MessageSquare" },
  ],
  aluno: [
    { href: "/escola/[escolaId]/aluno/dashboard", label: "Dashboard", icon: "LayoutDashboard" },
    { href: "/escola/[escolaId]/aluno/academico", label: "Académico", icon: "BookOpen" },
    { href: "/escola/[escolaId]/aluno/documentos", label: "Documentos", icon: "FileText" },
    { href: "/escola/[escolaId]/aluno/financeiro", label: "Financeiro", icon: "Wallet" },
  ],
  professor: [
    { href: "/escola/[escolaId]/professor", label: "Dashboard", icon: "LayoutDashboard" },
    { href: "/escola/[escolaId]/professor/frequencias", label: "Frequências", icon: "BookOpen" },
    { href: "/escola/[escolaId]/professor/notas", label: "Lançar Notas", icon: "FileText" },
    { href: "/escola/[escolaId]/professor/provas", label: "Provas", icon: "FileText" },
    { href: "/escola/[escolaId]/professor/calendario", label: "Calendário", icon: "CalendarDays" },
    { href: "/escola/[escolaId]/professor/perfil", label: "Perfil", icon: "User" },
  ],
  gestor: [
    { href: "/gestor/dashboard", label: "Dashboard", icon: "LayoutDashboard" },
    { href: "/gestor/escolas", label: "Gerenciar Escolas", icon: "Building2" },
    { href: "/gestor/usuarios", label: "Gerenciar Usuários", icon: "Users" },
  ],
};

/** Presentation-only gates, shared by parent and child items. */
export function isAcademicSidebarItemVisible(item: Pick<SubNavItem, "whenAcademicYearRollover" | "whenPreviousAcademicYear">, showRollover: boolean, showPreviousYear: boolean): boolean {
  return (!item.whenAcademicYearRollover || showRollover) && (!item.whenPreviousAcademicYear || showPreviousYear);
}
