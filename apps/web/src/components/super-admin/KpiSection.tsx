"use client";
import { Building2, GraduationCap, TrendingUp, Users } from "lucide-react";
import { WidgetError, WidgetSkeleton } from "@/components/super-admin/WidgetStates";

interface KpiData { escolas?: number; usuarios?: number; matriculas?: number; financeiro?: number; }
export default function KpiSection({ data, isLoading = false }: { data?: KpiData; isLoading?: boolean }) {
  if (isLoading) return <WidgetSkeleton lines={4} />;
  if (!data) return <WidgetError title="Indicadores indisponíveis" message="Não foi possível carregar os indicadores." nextStep="Actualize e tente novamente." />;
  const format = (n?: number) => n == null || !Number.isFinite(n) ? "—" : n.toLocaleString("pt-AO");
  const cards = [
    { title: "Escolas activas", value: format(data.escolas), icon: Building2 },
    { title: "Utilizadores", value: format(data.usuarios), icon: Users },
    { title: "Alunos matriculados", value: format(data.matriculas), icon: GraduationCap },
    { title: "Eficiência", value: data.financeiro == null ? "—" : format(data.financeiro) + "%", icon: TrendingUp },
  ];
  return <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
    {cards.map(({ title, value, icon: Icon }) => <article key={title} className="min-w-0 rounded-xl border border-border bg-card p-4"><span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald/10 text-klasse-green dark:text-emerald-300"><Icon className="h-4 w-4" aria-hidden /></span><p className="mt-3 text-xs text-muted-foreground">{title}</p><p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{value}</p></article>)}
  </section>;
}
