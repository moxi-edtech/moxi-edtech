import Link from "next/link";
import GradeProgressCard from "../operacoes/GradeProgressCard";
import DailyExecutionCard from "../operacoes/DailyExecutionCard";
import { AlertCircle, ChevronRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { DashboardHeader } from "@/components/layout/DashboardHeader";
import { PortalCulturalSignature } from "@/components/portal/ui/PortalWelcomeCard";
import { EstadoVitalBanner } from "./EstadoVitalBanner";
import type { EstadoVital } from "./dashboard.types";

export type AcademicPending={key:string;count:number|null;label:string;description:string;href:string};
export type AcademicQuickLink={label:string;description:string;href:string;icon:LucideIcon};
export default function PedagogicalDashboardPresentation({description,estado,calendarHref,metrics,links,pending,dailySchoolId,gradeSchoolId}:{description:string;estado:EstadoVital|null;calendarHref?:string;metrics:ReactNode;links:AcademicQuickLink[];pending?:AcademicPending[];dailySchoolId?:string;gradeSchoolId?:string}){
 return <div className="min-w-0 space-y-6 pb-8" data-testid="pedagogical-dashboard">
  <DashboardHeader title="Visão académica" description={description} largeDesktopTitle/>
  {estado ? <EstadoVitalBanner estado={estado} compact showSignature calendarHref={calendarHref}/> : <section aria-label="Identidade institucional" className="klasse-welcome-card min-w-0 overflow-hidden rounded-xl"><div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm font-medium"><span>Acompanhamento académico</span>{calendarHref&&<Link href={calendarHref} className="inline-flex min-h-6 items-center gap-1 text-xs font-medium underline-offset-4 hover:underline">Calendário académico <ChevronRight size={14} aria-hidden="true"/></Link>}</div><PortalCulturalSignature/></section>}
  <section aria-labelledby="pedagogical-indicators" className="space-y-3">
    <h2 id="pedagogical-indicators" className="text-sm font-semibold text-foreground">Indicadores académicos</h2>
    {metrics}
  </section>
  {(dailySchoolId||gradeSchoolId)&&<div className="grid gap-3 sm:grid-cols-2">{dailySchoolId&&<DailyExecutionCard escolaId={dailySchoolId}/>}
  {gradeSchoolId&&<GradeProgressCard escolaId={gradeSchoolId}/>}</div>}
  {!!links.length&&<section aria-labelledby="pedagogical-workspaces" className="space-y-3">
    <h2 id="pedagogical-workspaces" className="text-sm font-semibold text-foreground">Acesso rápido</h2>
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
      {links.map(({label,description,href,icon:Icon})=><Link key={href} href={href} className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm transition hover:border-klasse-gold/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold/50">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-klasse-green"><Icon className="h-5 w-5" aria-hidden="true"/></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">{label}</span><span className="mt-0.5 block break-words text-xs text-muted-foreground">{description}</span></span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-klasse-gold" aria-hidden="true"/>
      </Link>)}
    </div>
  </section>}
  {pending?.some(item=>item.count===null||item.count>0)&&<section aria-labelledby="pedagogical-pending" className="space-y-3">
    <h2 id="pedagogical-pending" className="text-sm font-semibold text-foreground">Pendências</h2>
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
     {pending.filter(item=>item.count===null||item.count>0).map(item=><Link key={item.key} href={item.href} className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm transition hover:border-klasse-gold/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold/50">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-amber-700 dark:text-amber-300"><AlertCircle className="h-5 w-5" aria-hidden="true"/></span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">{item.label} · {item.count??"—"}</span><span className="mt-0.5 block text-xs text-muted-foreground">{item.count===null?"Dados indisponíveis":item.description}</span></span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-klasse-gold" aria-hidden="true"/>
     </Link>)}
    </div>
  </section>}
 </div>;
}
