"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Building2, MessageSquare, ReceiptText, GraduationCap, CreditCard, Sparkles, Globe2, Mail } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import AuditPageView from "@/components/audit/AuditPageView";
import { SettingsGuardContext } from "@/components/super-admin/workspace-navigation";
import { SchoolPicker, type School } from "@/components/super-admin/settings/SchoolPicker";
import { ConnectProvisioning } from "@/components/super-admin/ConnectProvisioning";
import { SmsTransportSettings } from "@/components/super-admin/SmsTransportSettings";
import { ConnectAutomationPolicy } from "@/components/super-admin/ConnectAutomationPolicy";
import { FiscalProviderAdminTab } from "@/components/super-admin/health/FiscalProviderAdminTab";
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
      {section === "sms" && <>{school && <SmsTransportSettings school={school}/>}{school && <ConnectProvisioning school={school}/>}<ConnectAutomationPolicy school={school}/></>}
      {section === "whatsapp" && <><SchoolWhatsAppSettings school={school}/><SchoolMetaSettings school={school}/></>}
      {section === "email" && <InstitutionalEmailSettings/>}
      {section === "fiscal" && <><FiscalProviderAdminTab school={school} onChanged={connectionChanged}/><FiscalModuleTab school={school} connectionRevision={connectionRevision}/></>}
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

const LAST_SCHOOL = "klasse:configuracoes:escola";
const scopeOf = (section: Section) => sections.find(item => item.id === section)!.scope;

export default function SettingsPage() {
  const params = useSearchParams();
  const [section, setSection] = useState<Section>(() => initialSection(params?.get("section") ?? null));
  const [school, setSchool] = useState(() => scopeOf(section) === "global" ? "" : params?.get("schoolId") ?? "");
  const [selectedSchool, setSelectedSchool] = useState<School | null>(null);
  const [schoolError, setSchoolError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [visited, setVisited] = useState<PanelKey[]>(() => [panelKey(section, school)]);
  const guards = useRef(new Map<string, Guard>());
  const [guardEntries, setGuardEntries] = useState<GuardEntry[]>([]);
  const setGuard = useCallback((key: string, state: Guard | null) => {
    const previous = guards.current.get(key) ?? null;
    if (previous === state) return;
    if (state) guards.current.set(key, state); else guards.current.delete(key);
    setGuardEntries([...guards.current.entries()]);
  }, []);
  const [nextSchool, setNextSchool] = useState<{ target: School | null } | null>(null);
  const currentPanel = panelKey(section, school);
  const general = currentPanel.startsWith("global:");
  const schoolGuard = school ? summarize(guardEntries, `school:${school}:`) : null;
  const globalGuard = summarize(guardEntries, "global:");
  const guardState = summarize(guardEntries);
  const validSchool = !!school && selectedSchool?.id === school;

  // Opened from the menu: continue with the school last configured in this tab.
  useEffect(() => {
    const last = window.sessionStorage.getItem(LAST_SCHOOL);
    if (last && !params?.get("section") && !params?.get("schoolId")) show("recursos", last);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on arrival
  }, []);

  // A link only carries the identifier; a school picked from the list is already known.
  useEffect(() => {
    if (!school || validSchool) return;
    const controller = new AbortController();
    setSchoolError("");
    void (async () => {try {
      const params = new URLSearchParams({mode:"settings-target",schoolId:school});
      const res = await fetch(`/api/super-admin/escolas/list?${params}`,{cache:"no-store",signal:controller.signal});
      const result=await res.json();
      if(!res.ok||!result.ok||result.item?.id!==school)throw new Error("Escola indisponível.");
      if(!controller.signal.aborted)setSelectedSchool(result.item);
    } catch {if(!controller.signal.aborted){window.sessionStorage.removeItem(LAST_SCHOOL);setSchoolError("Escola indisponível.");}}})();
    return()=>controller.abort();
  }, [school, validSchool, attempt]);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => { nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [section, general]);
  useEffect(() => { if (validSchool) window.sessionStorage.setItem(LAST_SCHOOL, school); }, [school, validSchool]);
  useEffect(() => {
    if (!guardState) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [guardState]);

  function show(targetSection: Section, targetSchool: string) {
    setNextSchool(null);
    setSection(targetSection);
    setSchool(targetSchool);
    const key = panelKey(targetSection, targetSchool);
    // An explicit school change replaces old school-scoped panels only.
    // Global settings remain mounted and never inherit another school's draft.
    if (targetSchool !== school) setVisited(previous => [...new Set([...previous.filter(item => item.startsWith("global:")), key])]);
    else setVisited(previous => previous.includes(key) ? previous : [...previous, key]);
    const url = new URL(window.location.href);
    url.searchParams.set("section", targetSection);
    if (targetSchool) url.searchParams.set("schoolId", targetSchool); else url.searchParams.delete("schoolId");
    window.history.replaceState(window.history.state, "", url);
  }
  function applySchool(target: School | null) {
    setSchoolError("");
    setSelectedSchool(target);
    const scope = scopeOf(section);
    // Keep the open area when it exists on the other side.
    show(target ? (scope === "global" ? "recursos" : section) : (scope === "school" ? "planos" : section), target?.id ?? "");
  }
  function chooseSchool(target: School | null) {
    if ((target?.id ?? "") === school && (target || general)) return;
    const current = school ? summarize([...guards.current.entries()], `school:${school}:`) : null;
    if (current === "busy") return;
    if (current === "dirty") { setNextSchool({ target }); return; }
    applySchool(target);
  }
  const areas = sections.filter(({ scope }) => scope === "both" || scope === (general ? "global" : "school"));
  const pickerLabel = general ? "Todo o KLASSE" : validSchool ? selectedSchool?.nome || school : school ? "A abrir escola…" : "Escolher escola";
  return <div data-testid="super-admin-settings" className="min-w-0 space-y-5">
    <AuditPageView portal="super_admin" acao="PAGE_VIEW" entity="central_configuracoes" />
    <DashboardHeader title="Configurações" actions={
      <SchoolPicker value={school} label={pickerLabel} platformLabel="Todo o KLASSE" platformNote={!general && globalGuard ? (globalGuard === "busy" ? "Operação pendente" : "Por guardar") : undefined}
        pending={!general && !school} disabled={schoolGuard === "busy"} autoOpen={ready && !general && !school} onSelect={chooseSchool} />} />
    <nav ref={nav} aria-label="Áreas de configuração" className="flex min-w-0 gap-1 overflow-x-auto border-b border-border">
      {areas.map(({id,name,icon:Icon})=>{
        const state = summarize(guardEntries, guardPrefix(panelKey(id, school), school));
        return <button key={id} type="button" aria-label={name} aria-current={section===id?"page":undefined} onClick={()=>{if(id!==section)show(id,school);}} className={`inline-flex min-h-12 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${section===id?"border-klasse-gold text-klasse-green":"border-transparent text-muted-foreground hover:text-foreground"}`}><Icon aria-hidden="true" className="size-4 shrink-0"/>{name}{state&&<span title={state==="busy"?"Operação pendente":"Por guardar"} className="size-2 rounded-full bg-klasse-gold"/>}</button>;
      })}
    </nav>
    {nextSchool&&<div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm" role="alert">
      Existem alterações por guardar.
      <Button variant="outline" onClick={()=>setNextSchool(null)}>Continuar a editar</Button>
      <Button tone="gold" disabled={schoolGuard==="busy"} onClick={()=>{if(summarize([...guards.current.entries()],`school:${school}:`)!=="busy")applySchool(nextSchool.target);}}>Descartar e continuar</Button>
    </div>}
    {schoolError&&<p role="alert" className="text-sm text-destructive">{schoolError} <button type="button" className="underline" onClick={()=>setAttempt(v=>v+1)}>Tentar novamente</button></p>}
    {!general&&!school&&<p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Escolha uma escola para configurar.</p>}
    {visited.filter(key=>key.startsWith("global:")||validSchool).map(key=>{
      const panelSchool=key.startsWith("school:")?school:"";
      return <RetainedSettingsPanel key={guardPrefix(key,panelSchool)} panel={key} school={panelSchool} visible={key===currentPanel} onGuard={setGuard}/>;
    })}
  </div>;
}
