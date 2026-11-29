"use client";
import { ChartNoAxesColumn, Handshake, Megaphone, Settings, History, BarChart3, BookOpen, Database } from "lucide-react";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";

const actions = [
  { href: "/super-admin/analise/academico", label: "Rematrículas em reconciliação", icon: BookOpen },
  { href: "/super-admin/analise/infra", label: "Recursos da base de dados", icon: Database },
  { href: "/super-admin/analise/utilizacao", label: "Utilização do produto", icon: BarChart3 },
  { href: "/super-admin/analise/pagamentos", label: "Subscrições e receita SaaS", icon: ChartNoAxesColumn },
  { href: "/super-admin/analise/comercial", label: "Gestão comercial", icon: Handshake },
  { href: "/super-admin/analise/marketing", label: "Marketing e parceiros", icon: Megaphone },
  { href: "/super-admin/analise/actividade", label: "Actividade recente", icon: History },
  { href: "/super-admin/ferramentas", label: "Ferramentas", icon: Settings },
];

export default function CommandCenterDetails({ onOpen, currentPath }: { onOpen: (href: string) => boolean; currentPath?: string }) {
  return <section aria-labelledby="super-admin-details-title" className="min-w-0 space-y-3">
    <h2 id="super-admin-details-title" className="text-base font-semibold text-foreground">Análise e ferramentas</h2>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {actions.map(({ href, label, icon: Icon }) => <AcaoRapidaCard key={href} dashboardCompact icon={<Icon />} label={label} onClick={() => onOpen(href)} dialogOpen={currentPath === href} />)}
    </div>
  </section>;
}
