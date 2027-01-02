"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Settings2, Building2, MessageSquare, ReceiptText, GraduationCap, CreditCard, Sparkles, Globe2, Mail } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import AuditPageView from "@/components/audit/AuditPageView";
import { SettingsGuardContext } from "@/components/super-admin/workspace-navigation";
import { ConnectProvisioning } from "@/components/super-admin/ConnectProvisioning";
import { ConnectAutomationPolicy } from "@/components/super-admin/ConnectAutomationPolicy";
import { FiscalProviderAdminTab } from "@/components/super-admin/health/FiscalProviderAdminTab";
import { FiscalIssuerSettings } from "@/components/super-admin/health/FiscalIssuerSettings";
import { FiscalModuleTab } from "@/components/super-admin/health/FiscalModuleTab";
import { SchoolMetaSettings } from "@/components/super-admin/settings/SchoolMetaSettings";
import { SchoolPlanSettings, SchoolWhatsAppSettings, SchoolAiSettings, InstitutionalEmailSettings } from "@/components/super-admin/settings/SchoolServiceSettings";
import SchoolOperatingProfileSettings from "@/components/super-admin/SchoolOperatingProfileSettings";
import AcademicYearReleaseSettings from "@/components/super-admin/AcademicYearReleaseSettings";
import PlanosComerciaisClient from "@/components/super-admin/planos/PlanosComerciaisClient";
import CommercialSettingsPanel from "@/components/super-admin/settings/CommercialSettingsPanel";

const sections = [
  {id:"recursos",name:"Portal do aluno e plano",icon:Building2,scope:"school"},
  {id:"academico",name:"Perfil e ano lectivo",icon:GraduationCap,scope:"school"},
  {id:"sms",name:"SMS",icon:MessageSquare,scope:"both"},
  {id:"whatsapp",name:"WhatsApp",icon:MessageSquare,scope:"school"},
  {id:"email",name:"E-mail",icon:Mail,scope:"global"},
  {id:"fiscal",name:"Fiscal",icon:ReceiptText,scope:"school"},
  {id:"ia",name:"KLASSE AI",icon:Sparkles,scope:"school"},
  {id:"planos",name:"Planos e preços",icon:CreditCard,scope:"global"},
  {id:"comercial",name:"Comunicação e dados comerciais",icon:Globe2,scope:"global"},
] as const;
type Section = typeof sections[number]["id"];
type School = { id: string; nome: string | null };
const initialSection = (value:string|null):Section => sections.find(s=>s.id===value)?.id ?? "recursos";

type Guard = "busy" | "dirty";
type PanelKey = `global:${Section}` | `school:${Section}`;
type GuardEntry = [string, Guard];

function panelKey(section: Section, school: string): PanelKey {
  const scope = sections.find(item => item.id === section)!.scope;
  return scope === "global" || (scope === "both" && !school) ? `global:${section}` : `school:${section}`;
}

function guardPrefix(panel: PanelKey, school: string) {
  return panel.startsWith("school:") ? `school:${school}:${panel.slice(7)}:` : `${panel}:`;
}

// Retain once visited; the only identity boundary is changing school.
// A hidden panel stays mounted, including drafts, local selections and requests.
const RetainedSettingsPanel = memo(function RetainedSettingsPanel({ panel, school, visible, onGuard }: {
  panel: PanelKey; school: string; visible: boolean;
  onGuard: (key: string, state: Guard | null) => void;
}) {
  const section = panel.slice(7) as Section;
  const prefix = guardPrefix(panel, school);
  const setGuard = useCallback((key: string, state: Guard | null) => onGuard(prefix + key, state), [onGuard, prefix]);
  const [connectionRevision, setConnectionRevision] = useState(0);
  const connectionChanged = useCallback(() => setConnectionRevision(v => v + 1), []);
  return <div hidden={!visible} data-settings-panel={panel} className="space-y-4">
    <SettingsGuardContext.Provider value={setGuard}>
      {section === "recursos" && <SchoolPlanSettings school={school}/>}
      {section === "academico" && <><SchoolOperatingProfileSettings schoolId={school}/><AcademicYearReleaseSettings schoolId={school}/></>}
      {section === "sms" && <>{school && <ConnectProvisioning school={school}/>}<ConnectAutomationPolicy school={school}/></>}
      {section === "whatsapp" && <><SchoolWhatsAppSettings school={school}/><SchoolMetaSettings school={school}/></>}
      {section === "email" && <InstitutionalEmailSettings/>}
      {section === "fiscal" && <>{school && <FiscalIssuerSettings school={school} revision={connectionRevision}/>}<FiscalProviderAdminTab school={school} onChanged={connectionChanged}/><FiscalModuleTab school={school} connectionRevision={connectionRevision} onChanged={connectionChanged}/></>}
      {section === "ia" && <SchoolAiSettings school={school}/>}
      {section === "planos" && <PlanosComerciaisClient/>}
      {section === "comercial" && <CommercialSettingsPanel/>}
    </SettingsGuardContext.Provider>
  </div>;
});

function summarize(entries: GuardEntry[], prefix = ""): Guard | null {
  const values = entries.filter(([key]) => key.startsWith(prefix)).map(([, state]) => state);
  return values.includes("busy") ? "busy" : values.includes("dirty") ? "dirty" : null;
}

export default function SettingsPage() {
  const params = useSearchParams();
  const [section, setSection] = useState<Section>(() => initialSection(params?.get("section") ?? null));
  const [school, setSchool] = useState(() => params?.get("schoolId") ?? "");
  const [schools, setSchools] = useState<School[]>([]);
  const [selectedSchool, setSelectedSchool] = useState<School | null>(null);
  const [searchDraft, setSearchDraft] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [resolved, setResolved] = useState(false);
  const [schoolError, setSchoolError] = useState("");
  const [listing, setListing] = useState(false);
  const [listError, setListError] = useState("");
  const [listRevision, setListRevision] = useState(0);
  const [visited, setVisited] = useState<PanelKey[]>(() => [panelKey(section, school)]);
  const guards = useRef(new Map<string, Guard>());
  const [guardEntries, setGuardEntries] = useState<GuardEntry[]>([]);
  const setGuard = useCallback((key: string, state: Guard | null) => {
    const previous = guards.current.get(key) ?? null;
    if (previous === state) return;
    if (state) guards.current.set(key, state); else guards.current.delete(key);
    setGuardEntries([...guards.current.entries()]);
  }, []);
  const [nextSchool, setNextSchool] = useState<string | null>(null);
  const scope = sections.find(item => item.id === section)!.scope;
  const currentPanel = panelKey(section, school);
  const schoolGuard = summarize(guardEntries, `school:${school}:`);
  const guardState = summarize(guardEntries);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const value = searchDraft.trim();
      if (value !== query) { setQuery(value); setOffset(0); }
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [searchDraft, query]);

  useEffect(() => {
    const controller = new AbortController(); setListing(true); setListError("");
    if (offset === 0) setNextOffset(null);
    void (async () => { try {
      const params = new URLSearchParams({mode:"settings-target",q:query,offset:String(offset)});
      const res = await fetch(`/api/super-admin/escolas/list?${params}`, { cache: "no-store", signal: controller.signal });
      const result = await res.json();
      if (!res.ok || !result.ok || !Array.isArray(result.items)) throw new Error("Não foi possível carregar as escolas.");
      if (!controller.signal.aborted) {
        const incoming: School[] = result.items;
        setSchools(previous => offset === 0 ? incoming : [...new Map<string,School>([...previous,...incoming].map(item=>[item.id,item])).values()]);
        setNextOffset(typeof result.nextOffset === "number" && result.nextOffset > offset ? result.nextOffset : null);
      }
    } catch (e) { if (!controller.signal.aborted) setListError(e instanceof Error ? e.message : "Escolas indisponíveis."); }
    finally { if (!controller.signal.aborted) { setListing(false); setResolved(true); } } })();
    return () => controller.abort();
  }, [query, offset, listRevision]);

  // A deep link may refer to a school outside the current search result.
  // Keep the resolved school independent from the paginated options.
  const listedSchool = schools.find(item => item.id === school);
  const hasSelection = selectedSchool?.id === school || !!listedSchool;
  useEffect(() => {
    if (!school || hasSelection || !resolved) return;
    const controller = new AbortController();
    setSchoolError("");
    void (async () => {try {
      const params = new URLSearchParams({mode:"settings-target",schoolId:school});
      const res = await fetch(`/api/super-admin/escolas/list?${params}`,{cache:"no-store",signal:controller.signal});
      const result=await res.json();
      if(!res.ok||!result.ok||result.item?.id!==school)throw new Error("Escola indisponível.");
      if(!controller.signal.aborted)setSelectedSchool(result.item);
    } catch(e) {if(!controller.signal.aborted)setSchoolError(e instanceof Error?e.message:"Escola indisponível.");}})();
    return()=>controller.abort();
  }, [school, hasSelection, resolved, listRevision]);

  useEffect(() => {
    if (listedSchool && selectedSchool?.id !== listedSchool.id) setSelectedSchool(listedSchool);
  }, [listedSchool, selectedSchool?.id]);
  useEffect(() => {
    if (!guardState) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [guardState]);

  function writeLocation(targetSection: Section, targetSchool: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("section", targetSection);
    if (targetSchool) url.searchParams.set("schoolId", targetSchool); else url.searchParams.delete("schoolId");
    window.history.replaceState(window.history.state, "", url);
  }
  function visit(target: Section) {
    if (target === section) return;
    setNextSchool(null);
    setSection(target);
    const key = panelKey(target, school);
    setVisited(previous => previous.includes(key) ? previous : [...previous, key]);
    writeLocation(target, school);
  }
  function applySchool(target: string) {
    if (target === school) return;
    // An explicit school change replaces old school-scoped panels only.
    // Global settings remain mounted and never inherit another school's draft.
    setNextSchool(null);
    setSchool(target);setSchoolError("");setSelectedSchool(schools.find(item=>item.id===target)??(selectedSchool?.id===target?selectedSchool:null));
    setVisited(previous => [...new Set([...previous.filter(key => key.startsWith("global:")), panelKey(section, target)])]);
    writeLocation(section, target);
  }
  function chooseSchool(target: string) {
    if (target === school) return;
    const current = summarize([...guards.current.entries()], `school:${school}:`);
    if (current === "busy") return;
    if (current === "dirty") { setNextSchool(target); return; }
    applySchool(target);
  }
  const validSchool = !!school && hasSelection;
  const options = selectedSchool?.id === school && !listedSchool ? [selectedSchool,...schools] : schools;
  const needsSchool = currentPanel.startsWith("school:");
  return <div data-testid="super-admin-settings" className="min-w-0 space-y-5">
    <AuditPageView portal="super_admin" acao="PAGE_VIEW" entity="central_configuracoes" />
    <DashboardHeader title="Configurações" description="Gerir os serviços e recursos do KLASSE num só lugar." />
    <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Áreas de configuração" className="grid grid-cols-2 gap-1 self-start rounded-xl border border-border bg-card p-2 lg:grid-cols-1">
        {sections.map(({id,name,icon:Icon})=>{
          const state = summarize(guardEntries, guardPrefix(panelKey(id, school), school));
          return <button key={id} type="button" aria-label={name} aria-current={section===id?"page":undefined} onClick={()=>visit(id)} className={`flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm ${section===id?"bg-klasse-green/10 font-semibold text-klasse-green":"text-foreground hover:bg-muted"}`}><Icon className="size-4 shrink-0"/><span className="min-w-0">{name}{state&&<span className="block text-xs font-normal text-muted-foreground">{state==="busy"?"Operação pendente":"Por guardar"}</span>}</span></button>;
        })}
      </nav>
      <div className="min-w-0 space-y-4">
        <div className="rounded-xl border border-border bg-card p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-semibold"><Settings2 className="size-4 text-klasse-green"/>{sections.find(item=>item.id===section)?.name}</div>
          {scope==="global"?<p className="text-sm text-muted-foreground">Configuração global do KLASSE</p>:<>
            <label className="block text-sm font-medium" htmlFor="settings-school-search">Pesquisar escolas</label>
            <input id="settings-school-search" type="search" maxLength={120} value={searchDraft} onChange={e=>setSearchDraft(e.target.value)} placeholder="Nome da escola" className="w-full min-h-10 rounded-xl border border-input bg-background px-3 text-sm" />
            <label className="block text-sm font-medium" htmlFor="settings-school">Escola</label>
            <select id="settings-school" className="w-full min-h-11 rounded-xl border border-input bg-background px-3 text-sm" disabled={(!resolved&&listing)||schoolGuard==="busy"} value={validSchool?school:""} onChange={e=>chooseSchool(e.target.value)}>
              <option value="">{scope==="both"?"Padrão global":"Seleccionar escola"}</option>
              {options.map(item=><option key={item.id} value={item.id}>{item.nome || item.id}</option>)}
            </select>
            {listing&&<p role="status" className="text-sm text-muted-foreground">A carregar escolas…</p>}
            {nextOffset!==null&&!listing&&<Button variant="outline" size="sm" onClick={()=>setOffset(nextOffset)}>Mais escolas</Button>}
            {schoolError&&<p role="alert" className="text-sm text-destructive">{schoolError} <button type="button" className="underline" onClick={()=>setListRevision(v=>v+1)}>Tentar novamente</button></p>}
            {schoolGuard==="busy"&&<p role="status" className="text-sm text-muted-foreground">Conclua a operação pendente antes de mudar de escola.</p>}
            {listError&&<p role="alert" className="text-sm text-destructive">{listError} <button type="button" className="underline" onClick={()=>setListRevision(v=>v+1)}>Tentar novamente</button></p>}
          </>}
        </div>
        {nextSchool!==null&&<div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm" role="alert">
          Existem alterações por guardar.
          <Button variant="outline" onClick={()=>setNextSchool(null)}>Continuar a editar</Button>
          <Button disabled={schoolGuard==="busy"} onClick={()=>{if(summarize([...guards.current.entries()],`school:${school}:`)!=="busy")applySchool(nextSchool);}}>Descartar e continuar</Button>
        </div>}
        {needsSchool&&!validSchool&&!schoolError&&!listError&&!listing&&<p className="text-sm text-muted-foreground">Seleccione a escola para configurar este serviço.</p>}
        {visited.filter(key=>key.startsWith("global:")||validSchool).map(key=>{
          const panelSchool=key.startsWith("school:")?school:"";
          return <RetainedSettingsPanel key={guardPrefix(key,panelSchool)} panel={key} school={panelSchool} visible={key===currentPanel} onGuard={setGuard}/>;
        })}
      </div>
    </div>
  </div>;
}
