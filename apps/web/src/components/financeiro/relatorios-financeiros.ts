import { BarChart3, FileSearch, FileText } from "lucide-react";

export const RELATORIOS_FINANCEIROS = [
  { path: "mensal-escolar", label: "Resumo do mês", detalhe: "Previsto, recebido e em atraso, por mês e turma", icon: BarChart3 },
  { path: "extratos-alunos", label: "Extractos de alunos", detalhe: "Consultar e imprimir", icon: FileText },
  { path: "reconciliacao-mensalidades", label: "Propinas a corrigir", detalhe: "Turma ou ano errado", icon: FileSearch },
] as const;
