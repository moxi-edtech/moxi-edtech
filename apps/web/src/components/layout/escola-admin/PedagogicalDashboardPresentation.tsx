import Link from "next/link";
import GradeProgressCard from "../operacoes/GradeProgressCard";
import QuickActionsSection from "./QuickActionsSection";
import type { DirectorArea } from "@/lib/institutional-access/director-routes";
import { AlertCircle, ChevronRight, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { OperationsDashboardHeading, OperationsDashboardAcademicSections } from "./OperationsDashboardSections";
import { PortalCulturalSignature } from "@/components/portal/ui/PortalWelcomeCard";
import { EstadoVitalBanner } from "./EstadoVitalBanner";
import type { EstadoVital } from "./dashboard.types";

export type AcademicPending={key:string;count:number|null;label:string;description:string;href:string};
export type AcademicQuickLink={area?:DirectorArea;label:string;description:string;href:string;icon:LucideIcon;action?:{kind:"provas"|"nota";schoolId:string}};
export default function PedagogicalDashboardPresentation({description,estado,calendarHref,metrics,links,pending,activity,schoolId,scopedTimetable,canManageTimetable,gradeSchoolId}:{gradeSchoolId?:string;schoolId?:string;scopedTimetable?:boolean;canManageTimetable?:boolean;description:string;estado:EstadoVital|null;calendarHref?:string;metrics:ReactNode;links:AcademicQuickLink[];pending?:AcademicPending[];activity?:ReactNode}){
 return <div className="operations-dashboard-flow min-w-0 pb-10" style={{containerType:"inline-size"}} data-testid="pedagogical-dashboard">
  <OperationsDashboardHeading title="Direção Pedagógica" description={description}/>
  {estado ? <EstadoVitalBanner estado={estado} compact showSignature calendarHref={calendarHref}/> : <section aria-label="Identidade institucional" className="klasse-welcome-card min-w-0 overflow-hidden rounded-xl"><div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm font-medium"><span>Acompanhamento académico</span>{calendarHref&&<Link href={calendarHref} className="inline-flex min-h-6 items-center gap-1 text-xs font-medium underline-offset-4 hover:underline">Calendário académico <ChevronRight size={14} aria-hidden="true"/></Link>}</div><PortalCulturalSignature/></section>}
  {activity}
  <OperationsDashboardAcademicSections
    progress={gradeSchoolId&&<GradeProgressCard escolaId={gradeSchoolId}/>}
    quickActions={!!links.length&&<QuickActionsSection key={(schoolId??estado?.escola_id??"")+":"+links.map(link=>link.area??link.href).join(",")+":"+Boolean(canManageTimetable)} escolaId={schoolId??estado?.escola_id??""} portalBase="operacoes" academicActions={links.map(({area,label,description,href,icon:Icon,action})=>({
    key:area??href,label,description,href,icon:<Icon className="h-5 w-5" aria-hidden="true"/>,
    kind:action?.kind??(area==="horarios"&&(!scopedTimetable||canManageTimetable)?"horarios":undefined),
  }))} scopedTimetable={scopedTimetable}/>}
    metrics={metrics}/>
  {pending?.some(item=>item.count===null||item.count>0)&&<section aria-labelledby="pedagogical-pending" className="space-y-3">
    <h2 id="pedagogical-pending" className="text-sm font-semibold text-foreground">Pendências</h2>
    <div className="operations-actions-grid grid">
     {pending.filter(item=>item.count===null||item.count>0).map(item=><Link key={item.key} href={item.href} className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm transition hover:border-klasse-gold/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-klasse-gold/50">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-amber-700 dark:text-amber-300"><AlertCircle className="h-5 w-5" aria-hidden="true"/></span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground">{item.label} · {item.count??"—"}</span><span className="mt-0.5 block text-xs text-muted-foreground">{item.count===null?"Dados indisponíveis":item.description}</span></span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-klasse-gold" aria-hidden="true"/>
     </Link>)}
    </div>
  </section>}
 </div>;
}
