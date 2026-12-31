import { BarChart3, CalendarDays, FileSearch, FileText, PieChart, TrendingUp } from "lucide-react";

export const RELATORIOS_FINANCEIROS = [
  { path: "mensal-escolar", label: "Resumo do mês", detalhe: "Previsto, recebido e em atraso", icon: BarChart3 },
  { path: "propinas", label: "Propinas", detalhe: "Por mês e por turma", icon: TrendingUp },
  { path: "fluxo-caixa", label: "Propinas por dia", detalhe: "Pagas em cada dia", icon: CalendarDays },
  { path: "pagamentos-status", label: "Situação das propinas", detalhe: "Pagas, por pagar e em atraso", icon: PieChart },
  { path: "extratos-alunos", label: "Extractos de alunos", detalhe: "Consultar e imprimir", icon: FileText },
  { path: "reconciliacao-mensalidades", label: "Propinas a corrigir", detalhe: "Turma ou ano errado", icon: FileSearch },
] as const;
