"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Settings2, Building2, MessageSquare, ReceiptText, GraduationCap, CreditCard, Sparkles, Globe2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import AuditPageView from "@/components/audit/AuditPageView";
import { SettingsGuardContext } from "@/components/super-admin/workspace-navigation";
import { ConnectProvisioning } from "@/components/super-admin/ConnectProvisioning";
import { ConnectAutomationPolicy } from "@/components/super-admin/ConnectAutomationPolicy";
import { FiscalProviderAdminTab } from "@/components/super-admin/health/FiscalProviderAdminTab";
import { FiscalModuleTab } from "@/components/super-admin/health/FiscalModuleTab";
import { SchoolPlanSettings, SchoolWhatsAppSettings, SchoolAiSettings } from "@/components/super-admin/settings/SchoolServiceSettings";
import SchoolOperatingProfileSettings from "@/components/super-admin/SchoolOperatingProfileSettings";
import AcademicYearReleaseSettings from "@/components/super-admin/AcademicYearReleaseSettings";
import PlanosComerciaisClient from "@/components/super-admin/planos/PlanosComerciaisClient";
import CommercialSettingsPanel from "@/components/super-admin/settings/CommercialSettingsPanel";

const sections = [
  {id:"recursos",name:"Portal do aluno e plano",icon:Building2,scope:"school"},
  {id:"academico",name:"Perfil e ano lectivo",icon:GraduationCap,scope:"school"},
  {id:"sms",name:"SMS",icon:MessageSquare,scope:"both"},
  {id:"whatsapp",name:"WhatsApp",icon:MessageSquare,scope:"school"},
  {id:"fiscal",name:"Fiscal",icon:ReceiptText,scope:"school"},
  {id:"ia",name:"KLASSE AI",icon:Sparkles,scope:"school"},
  {id:"planos",name:"Planos e preços",icon:CreditCard,scope:"global"},
  {id:"comercial",name:"Comunicação e dados comerciais",icon:Globe2,scope:"global"},
] as const;
type Section = typeof sections[number]["id"];
type School = { id: string; nome: string | null };
const initialSection = (value:string|null):Section => sections.find(s=>s.id===value)?.id ?? "recursos";

export default function SettingsPage() {
  const params = useSearchParams();
  const [section, setSection] = useState<Section>(()=>initialSection(params?.get("section") ?? null));
  const [school, setSchool] = useState(()=>params?.get("schoolId") ?? "");
  const [schools, setSchools] = useState<School[]>([]);
  const [listing, setListing] = useState(false);
  const [listError, setListError] = useState("");
  const [listRevision, setListRevision] = useState(0);
  const [panelRevision, setPanelRevision] = useState(0);
  const [connectionRevision, setConnectionRevision] = useState(0);
  const guards = useRef(new Map<string,"busy"|"dirty">());
  const [guardState,setGuardState]=useState<"busy"|"dirty"|null>(null);
  const setGuard=useCallback((key:string,state:"busy"|"dirty"|null)=>{
    if(state) guards.current.set(key,state); else guards.current.delete(key);
    const values=[...guards.current.values()];
    setGuardState(values.includes("busy")?"busy":values.length?"dirty":null);
  },[]);
  const [next,setNext]=useState<{section:Section;school:string}|null>(null);
  const scope=sections.find(s=>s.id===section)!.scope;
  useEffect(()=>{
    const controller=new AbortController();setListing(true);setListError("");
    void(async()=>{try {
      const res=await fetch("/api/super-admin/escolas/list",{cache:"no-store",signal:controller.signal});
      const result=await res.json();
      if(!res.ok||!result.ok||!Array.isArray(result.items))throw new Error("Não foi possível carregar as escolas.");
      if(!controller.signal.aborted)setSchools(result.items);
    } catch(e){if(!controller.signal.aborted)setListError(e instanceof Error?e.message:"Escolas indisponíveis.");}
    finally{if(!controller.signal.aborted)setListing(false);}})();
    return()=>controller.abort();
  },[listRevision]);
  useEffect(()=>{
    if(!guardState)return;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue="";};
    window.addEventListener("beforeunload",warn);
    return()=>window.removeEventListener("beforeunload",warn);
  },[guardState]);
  function switchTo(target:{section:Section;school:string}) {
    if(guardState==="busy")return;
    if(guardState==="dirty"){setNext(target);return;}
    apply(target);
  }
  function apply(target:{section:Section;school:string}) {
    setNext(null);setSection(target.section);setSchool(target.school);
    const url=new URL(window.location.href);
    url.searchParams.set("section",target.section);
    if(target.school)url.searchParams.set("schoolId",target.school);else url.searchParams.delete("schoolId");
    window.history.replaceState(window.history.state,"",url);
    setPanelRevision(v=>v+1);setConnectionRevision(0);
  }
  const validSchool=schools.some(s=>s.id===school);
  const needsSchool=scope==="school"||(scope==="both"&&!!school);
  const showPanel=!needsSchool||validSchool;
  return <div data-testid="super-admin-settings" className="min-w-0 space-y-5">
    <AuditPageView portal="super_admin" acao="PAGE_VIEW" entity="central_configuracoes" />
    <DashboardHeader title="Configurações" description="Gerir os serviços e recursos do KLASSE num só lugar." />
    <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Áreas de configuração" className="grid grid-cols-2 gap-1 self-start rounded-xl border border-border bg-card p-2 lg:grid-cols-1">
        {sections.map(({id,name,icon:Icon})=><button key={id} type="button" disabled={guardState==="busy"} aria-current={section===id?"page":undefined} onClick={()=>{if(section!==id)switchTo({section:id,school});}} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${section===id?"bg-klasse-green/10 font-semibold text-klasse-green":"text-foreground hover:bg-muted"} disabled:opacity-50`}><Icon className="size-4 shrink-0"/>{name}</button>)}
      </nav>
      <div className="min-w-0 space-y-4">
        <div className="rounded-xl border border-border bg-card p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold"><Settings2 className="size-4 text-klasse-green"/>{sections.find(s=>s.id===section)?.name}</div>
          {scope==="global"?<p className="text-sm text-muted-foreground">Configuração global do KLASSE</p>:<>
            <label className="block text-sm font-medium" htmlFor="settings-school">Escola</label>
            <select id="settings-school" className="w-full min-h-11 rounded-xl border border-input bg-background px-3 text-sm" disabled={listing||guardState==="busy"} value={validSchool?school:""} onChange={e=>switchTo({section,school:e.target.value})}>
              <option value="">{scope==="both"?"Padrão global":"Seleccionar escola"}</option>
              {schools.map(s=><option key={s.id} value={s.id}>{s.nome || s.id}</option>)}
            </select>
            {listing&&<p role="status" className="text-sm text-muted-foreground">A carregar escolas…</p>}
            {listError&&<p role="alert" className="text-sm text-destructive">{listError} <button type="button" className="underline" onClick={()=>setListRevision(v=>v+1)}>Tentar novamente</button></p>}
          </>}
        </div>
        {next&&<div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm" role="alert">
          Existem alterações por guardar.
          <Button variant="outline" onClick={()=>setNext(null)}>Continuar a editar</Button>
          <Button disabled={guardState==="busy"} onClick={()=>apply(next)}>Descartar e continuar</Button>
        </div>}
        {!showPanel&&!listError&&!listing&&<p className="text-sm text-muted-foreground">Seleccione a escola para configurar este serviço.</p>}
        <SettingsGuardContext.Provider value={setGuard}>
          {showPanel&&<div key={section+":"+school+":"+panelRevision} className="space-y-4">
            {section==="recursos"&&<SchoolPlanSettings school={school}/>}
            {section==="academico"&&<><SchoolOperatingProfileSettings schoolId={school}/><AcademicYearReleaseSettings schoolId={school}/></>}
            {section==="sms"&&<>{school&&<ConnectProvisioning school={school}/>}<ConnectAutomationPolicy school={school}/></>}
            {section==="whatsapp"&&<SchoolWhatsAppSettings school={school}/>}
            {section==="fiscal"&&<><FiscalProviderAdminTab school={school} onChanged={()=>setConnectionRevision(v=>v+1)}/><FiscalModuleTab school={school} connectionRevision={connectionRevision}/></>}
            {section==="ia"&&<SchoolAiSettings school={school}/>}
            {section==="planos"&&<PlanosComerciaisClient/>}
            {section==="comercial"&&<CommercialSettingsPanel/>}
          </div>}
        </SettingsGuardContext.Provider>
      </div>
    </div>
  </div>;
}
