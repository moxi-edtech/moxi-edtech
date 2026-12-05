import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import Sidebar from "../src/components/layout/klasse/Sidebar";
import {PortalBottomNav, type PortalBottomNavItem} from "../src/components/layout/klasse/PortalBottomNav";
import {LayoutDashboard, Users, UsersRound, User, UserPlus, GraduationCap, Activity, CalendarDays, CalendarClock, FileText, Wallet, BarChart, BarChart3, Settings2, ClipboardList, Layers, BadgeDollarSign, type LucideIcon} from "lucide-react";
const mobileIcons: Record<string,LucideIcon>={LayoutDashboard,Users,UsersRound,User,UserPlus,GraduationCap,Activity,CalendarDays,CalendarClock,FileText,Wallet,BarChart,BarChart3,Settings2,ClipboardList,Layers,BadgeDollarSign};
import {InstitutionalMetricGrid} from "../src/components/institutional-access/InstitutionalMetricGrid";
import {institutionalPresets, type InstitutionalPreset} from "../src/lib/institutional-access/catalog";
import {candidateRouteTemplates} from "../src/lib/institutional-access/navigation";
import {composeInstitutionalWorkspace} from "../src/lib/institutional-access/workspace";
import "./fixture.css";
import "../src/app/globals.css";
import "../src/app/theme-print.css";

function Preview(){
 const [selected,setSelected]=useState<InstitutionalPreset>("pedagogico");
 const preset=institutionalPresets[selected];
 const scope={userId:"fixture-user",schoolId:"fixture-school",portal:preset.portal};
 const {navigation:nav,values}=composeInstitutionalWorkspace(scope,{...scope,capabilities:preset.requested,approvedRouteTemplates:candidateRouteTemplates(preset.requested)},{alunos:640,turmas:22,aproveitamento:"87%",receitas:"3,2 M Kz",propinas_atraso:71,docentes:43,pendencias:9,provas:4,planos:7,atribuicoes:2,notas:15,frequencia:"94%",admissoes:3,matriculas:8,documentos:6,carga:"24 tempos",assiduidade:"96%",comprovativos:5});
 const mobileItems: PortalBottomNavItem[] = [];
 const seen = new Set<string>();
 for(const group of nav){
  const destinations=group.children?.length?group.children:[group];
  for(const item of destinations){
   if(seen.has(item.href))continue;
   seen.add(item.href);
   mobileItems.push({href:item.href,label:item.label,icon:mobileIcons[group.icon]??FileText,prefetch:false});
  }
 }
 return <div className="min-h-screen bg-background text-foreground" onClick={e=>{if(e.target instanceof Element&&e.target.closest("a"))e.preventDefault();}}>
  <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
   <label className="flex flex-wrap items-center gap-2 text-sm font-medium">Perfil de demonstração
    <select className="max-w-full rounded-xl border border-border bg-background px-3 py-2" value={selected} onChange={e=>setSelected(e.target.value as InstitutionalPreset)}>
     {Object.entries(institutionalPresets).map(([key,p])=><option value={key} key={key}>{p.label}</option>)}
    </select>
   </label><span className="text-xs text-muted-foreground">Dados sintéticos · pré-visualização</span>
  </header>
  <div className="flex min-h-screen min-w-0">
   <div className="hidden md:block"><Sidebar key={selected} items={nav} escolaNome="Escola de demonstração" portalTitle={preset.label}/></div>
   <main className="min-w-0 flex-1 space-y-4 p-3 pb-24 sm:p-5 md:pb-5">
    <h1 className="text-xl font-semibold text-klasse-green">{preset.label}</h1>
    <InstitutionalMetricGrid capabilities={preset.requested} values={values}/>
   </main>
  </div>
  <div className="md:hidden"><PortalBottomNav key={selected} mainItems={mobileItems.slice(0,4)} drawerItems={mobileItems.slice(4)} activeHref={mobileItems[0]?.href??null} navigationLabel="Navegação mobile institucional" moreLabel="Mais áreas" hideOnDesktop/></div>
 </div>;
}
createRoot(document.getElementById("root")!).render(<Preview/>);
