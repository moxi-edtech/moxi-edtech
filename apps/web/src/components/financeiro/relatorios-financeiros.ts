import { BarChart3, FileSearch, FileText } from "lucide-react";

export const RELATORIOS_FINANCEIROS = [
  { path: "mensal-escolar", label: "Propinas por mês", detalhe: "Previsto, pago e em atraso, por turma", icon: BarChart3 },
  { path: "extratos-alunos", label: "Extractos de alunos", detalhe: "Consultar e imprimir", icon: FileText },
  { path: "reconciliacao-mensalidades", label: "Propinas a corrigir", detalhe: "Turma ou ano errado", icon: FileSearch },
] as const;
