"use client";
import { Building2, ChartNoAxesColumn, Handshake, Megaphone, Settings, History } from "lucide-react";
import AcaoRapidaCard from "@/components/shared/AcaoRapidaCard";

const actions = [
  { href: "/super-admin/analise/rede", label: "Acompanhamento das escolas", icon: Building2 },
  { href: "/super-admin/analise/pagamentos", label: "Pagamentos das escolas", icon: ChartNoAxesColumn },
  { href: "/super-admin/analise/comercial", label: "Gestão comercial", icon: Handshake },
  { href: "/super-admin/analise/marketing", label: "Marketing e parceiros", icon: Megaphone },
  { href: "/super-admin/analise/actividade", label: "Actividade recente", icon: History },
  { href: "/super-admin/ferramentas", label: "Ferramentas", icon: Settings },
];

export default function CommandCenterDetails({ onOpen }: { onOpen: (href: string) => boolean }) {
  return <section aria-labelledby="super-admin-details-title" className="min-w-0 space-y-3">
    <h2 id="super-admin-details-title" className="text-base font-semibold text-foreground">Análise e ferramentas</h2>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {actions.map(({ href, label, icon: Icon }) => <AcaoRapidaCard key={href} dashboardCompact icon={<Icon />} label={label} onClick={() => onOpen(href)} dialogOpen={false} />)}
    </div>
  </section>;
}
