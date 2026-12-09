"use client";

import { Users, UsersRound, BookOpen, Wallet, UserCheck, ClipboardCheck, CalendarCheck, FileText, Clock, type LucideIcon } from "lucide-react";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { PortalEmptyState } from "@/components/portal/ui/PortalEmptyState";
import { institutionalMetrics, selectInstitutionalMetrics, type InstitutionalMetricValues } from "@/lib/institutional-access/dashboard";
const icons: Record<string, LucideIcon> = {Users,UsersRound,BookOpen,Wallet,UserCheck,ClipboardCheck,CalendarCheck,FileText,Clock};
/** Pure presentation; receive only server-projected values in a live integration. */
export function InstitutionalMetricGrid({capabilities,values}: {capabilities: readonly unknown[]; values: InstitutionalMetricValues}) {
  const ids = selectInstitutionalMetrics(capabilities).filter(id=>values[id]!==undefined);
  if (!ids.length) return <PortalEmptyState title="Nenhum indicador disponível"/>;
  return <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
    {ids.map(id=>{
      const definition=institutionalMetrics[id];
      return <KpiCard key={id} label={definition.label} value={values[id]} icon={icons[definition.icon] ?? ClipboardCheck} responsiveDensity/>;
    })}
  </div>;
}
