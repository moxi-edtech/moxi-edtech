import React, { useState } from "react";
import { StudentSmsDialog } from "../src/components/klasse-connect/StudentSmsDialog";
import { ManualSmsComposer } from "../src/components/klasse-connect/ManualSmsComposer";
import ConnectSuperPage from "../src/app/super-admin/klasse-connect/page";
import ConnectSchoolPage from "../src/app/escola/[id]/(portal)/admin/comunicacao/sms/page";
import { TabFinanceiro } from "../src/components/aluno/tabs/TabFinanceiro";
import { TabFaltas } from "../src/components/aluno/tabs/TabFaltas";
import { EstadoVitalBanner } from "../src/components/layout/escola-admin/EstadoVitalBanner";
import { PortalDrawerNavigator, usePortalDrawerNavigation } from "../src/components/portal/ui/PortalDrawerNavigator";
import { PortalPullToRefresh } from "../src/components/portal/ui/PortalPullToRefresh";
import { AcademicoWorkspace } from "../src/components/aluno/academico/AcademicoWorkspace";
import { RematriculaBanner } from "../src/components/aluno/home/RematriculaBanner";
import { ProfessorExamList } from "../src/components/professor/ProfessorExamList";
import { ProfessorStudentGrades } from "../src/components/professor/ProfessorStudentGrades";
import { ProfessorGradesWorkspace } from "../src/components/professor/ProfessorGradesWorkspace";
import { StudentAppyPayButton } from "../src/components/financeiro/AppyPayReferenceButton";
import { ProfessorFrequenciasWorkspace } from "../src/components/professor/ProfessorFrequenciasWorkspace";
import { PortalSheet } from "../src/components/portal/ui/PortalSheet";
import { ModalShell } from "../src/components/ui/ModalShell";
import { FilaAtendimentoModal } from "../src/components/secretaria/FilaAtendimentoModal";
import ProfessorCalendarioPage from "../src/app/professor/calendario/page";
import { PaymentDrawer } from "../src/components/aluno/financeiro-portal/PaymentDrawer";
import { emitFixtureAuth } from "./auth-fixture";
import CommandCenterVisualFixture, { installCommandCenterVisualMocks } from "./CommandCenterVisualFixture";
import { canUseOperationalCopilot } from "../src/lib/roles/ai-roles";
import TransferForm from "../src/components/secretaria/TransferForm";
import AiChatWidget from "../src/components/ai/AiChatWidget";
import { createRoot } from "react-dom/client";
import { BalcaoWorkspace } from "../src/components/secretaria/BalcaoWorkspace";
import { RetainedActionPanels } from "../src/components/secretaria/command-center/RetainedActionPanels";
import { usePerguntaDeSaida } from "../src/components/secretaria/command-center/usePerguntaDeSaida";
import { CommandCenterActionBar } from "../src/components/secretaria/command-center/CommandCenterActionBar";
import { CommandCenterStudentDossier } from "../src/components/secretaria/command-center/CommandCenterStudentDossier";
import { useBalcaoKeyboardShortcuts } from "../src/components/secretaria/command-center/useBalcaoKeyboardShortcuts";
import type { BalcaoDraftSummary } from "../src/components/secretaria/command-center/BalcaoDraftState";
import { useBalcaoDraftForm } from "../src/components/secretaria/command-center/BalcaoDraftState";
import type { BalcaoActionId } from "../src/lib/balcao/action-registry";
import { readBalcaoStudentId, setBalcaoLocationContext } from "../src/lib/balcao/return-context";
import { FeedbackProvider } from "../src/components/feedback/FeedbackSystem";
import ThemeSwitcherVisualFixture from "./ThemeSwitcherVisualFixture";
import RosterExportVisualFixture from "./RosterExportVisualFixture";
import "./fixture.css";
import "../src/app/globals.css";
import "../src/app/theme-print.css";
import {
  AcademicoAcessivel, DocumentosPendentes, DocumentosRejeitados, NotasPagas, ProfessorComTurmas, DashboardClean, DashboardPending, DashboardRejected, DashboardRematricula, DashboardOverdue, DashboardEmpty, DashboardApproved, GradePaid, GradeUnpaid, GradePending, GradeRejected, GradeEmpty, GradeNoFee, GradeAwaitingProof, NoticeInformativo, NoticeAtencao, NoticeCritico, NoticeSucesso, NoticeRematricula, NoticeFinanceiro,
} from "../src/components/aluno/PortalVisualFixtures.stories";

const stories: Record<string, { render?: (...args: unknown[]) => React.ReactNode }> = {
  "academic-tabs": AcademicoAcessivel,
  "documentos-pendentes": DocumentosPendentes,
  "documentos-rejeitados": DocumentosRejeitados,
  "notas-pagas": NotasPagas,
  "professor-com-turmas": ProfessorComTurmas,
  "dashboard-clean": DashboardClean,
  "dashboard-pending": DashboardPending,
  "dashboard-rejected": DashboardRejected,
  "dashboard-rematricula": DashboardRematricula,
  "dashboard-overdue": DashboardOverdue,
  "dashboard-empty": DashboardEmpty,
  "dashboard-approved": DashboardApproved,
  "grade-paid": GradePaid,
  "grade-unpaid": GradeUnpaid,
  "grade-pending": GradePending,
  "grade-rejected": GradeRejected,
  "grade-empty": GradeEmpty,
  "grade-no-fee": GradeNoFee,
  "grade-awaiting-proof": GradeAwaitingProof,
  "notice-info": NoticeInformativo,
  "notice-attention": NoticeAtencao,
  "notice-critical": NoticeCritico,
  "notice-success": NoticeSucesso,
  "notice-rematricula": NoticeRematricula,
  "notice-finance": NoticeFinanceiro,
};
const name = new URLSearchParams(window.location.search).get("story") || "documentos-pendentes";
// Fixture identity and mode are set before React mounts. No global mutation during render.
const fixtureModes: Record<string, NonNullable<Window["__klasseVisualFixture"]>> = {
  "academic-tabs": "academic-tabs",
  "documentos-pendentes": "pending", "documentos-rejeitados": "rejected",
  "notas-pagas": "paid", "professor-com-turmas": "professor",
  "dashboard-clean": "dashboard-clean", "dashboard-pending": "dashboard-pending",
  "dashboard-rejected": "dashboard-rejected", "dashboard-rematricula": "dashboard-rematricula",
  "dashboard-overdue": "dashboard-overdue", "dashboard-empty": "dashboard-empty",
  "dashboard-approved": "dashboard-approved",
  "grade-paid": "grade-paid",
  "grade-unpaid": "grade-unpaid",
  "grade-pending": "grade-pending",
  "grade-rejected": "grade-rejected",
  "grade-empty": "grade-empty",
  "grade-no-fee": "grade-no-fee",
  "grade-awaiting-proof": "grade-awaiting-proof",
  "notice-info": "notice-info",
  "notice-attention": "notice-attention",
  "notice-critical": "notice-critical",
  "notice-success": "notice-success",
  "notice-rematricula": "notice-rematricula",
  "notice-finance": "notice-finance",
};
window.__klasseVisualFixture = fixtureModes[name] ?? "pending";
if (name === "command-center-explorer") installCommandCenterVisualMocks();
if (name === "class-transfer") {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/api/secretaria/turmas-simples")) return new Response(JSON.stringify({ok:true,items:[
      {id:"00000000-0000-4000-8000-000000000011",nome:"Turma A",ano_letivo:2026,classe_id:"c",curso_id:"x"},
      {id:"00000000-0000-4000-8000-000000000012",nome:"Turma B",ano_letivo:2026,classe_id:"c",curso_id:"x"}
    ]}),{status:200,headers:{"Content-Type":"application/json"}});
    if (url.includes("/check-transfer")) return new Response(JSON.stringify({allow:true,lotada:false,vagas_restantes:4,mudanca_turno:false,financeiro:{altera_valor:false,valor_antigo:0,valor_novo:0,diferenca:0,mensagem:"Sem alteração financeira"}}),{status:200,headers:{"Content-Type":"application/json"}});
    if (url.includes("/transfer") && init?.method==="PUT") return new Response(JSON.stringify({ok:true,matricula_id:"00000000-0000-4000-8000-000000000021"}),{status:200,headers:{"Content-Type":"application/json"}});
    return originalFetch(input,init);
  };
}
// Test the *same* draft-state contract as the real forms. No private values are
// ever written to global state, navigation history or telemetry.
function SyntheticDraftFields({ action, student }: { action: BalcaoActionId; student: string }) {
  const [value, setValue] = React.useState("");
  const [attached, setAttached] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState({ value: "", attached: null as string | null });
  const [submitting, setSubmitting] = React.useState(false);
  useBalcaoDraftForm(action, { value, attached }, saved, { submitting });
  return <div className="min-w-0 max-w-full rounded-xl border p-3">
    <p data-testid={`target-${action}`}>{action === "enrollment" ? "Nova matrícula: aluno-alvo não selecionado" : "Aluno atual: "+student}</p>
    <label>Rascunho <input value={value} onChange={e=>setValue(e.target.value)} data-testid={`draft-${action}`} /></label>
    <label className="block min-w-0 max-w-full">Comprovativo <input className="block w-full min-w-0 max-w-full" type="file" data-testid={`file-${action}`} onChange={e=>setAttached(e.target.files?.[0]?.name ?? null)} /></label>
    <button type="button" data-testid={`programmatic-${action}`} onClick={()=>setValue("Gerado via React state")}>Programático</button>
    <button type="button" data-testid={`clear-${action}`} onClick={()=>{setValue("");setAttached(null)}}>Reverter</button>
    <button type="button" data-testid={`save-${action}`} onClick={()=>setSaved({value,attached})}>Guardar confirmado</button>
    <button type="button" data-testid={`submitting-${action}`} onClick={()=>setSubmitting(true)}>Iniciar submissão</button>
    <button type="button" data-testid={`failure-${action}`} onClick={()=>setSubmitting(false)}>Falha de submissão</button>
    <button type="button" data-testid={`finish-${action}`} onClick={()=>{setSaved({value,attached});setSubmitting(false)}}>Submissão confirmada</button>
  </div>;
}

function BalcaoRetentionFixture() {
  const [action, setAction] = React.useState<BalcaoActionId>("payment");
  const [actor, setActor] = React.useState("user-a");
  const [school, setSchool] = React.useState("school-a");
  const [polo, setPolo] = React.useState("polo-a");
  const [student, setStudent] = React.useState("student-a");
  const [revision, setRevision] = React.useState(0);
  const [unsaved, setUnsaved] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const { podeSair, pergunta } = usePerguntaDeSaida(submitting);
  const scope = [actor, school, polo, student].join(":");
  const switchContext = async (update: () => void) => {
    if (submitting) return;
    if (unsaved && !await podeSair("Trocar sem guardar")) return;
    update(); setAction("payment");
  };
  return <main className="mx-auto max-w-2xl space-y-4 p-6">
    <h1>Balcão · contratos sintéticos</h1>
    <p data-testid="actor-context">{scope}</p>
    <p data-testid="has-unsaved">{String(unsaved)}</p>
    <p data-testid="is-submitting">{String(submitting)}</p>
    <div className="flex flex-wrap gap-2">
      {(["payment", "document", "enrollment", "profile", "grade"] as const).map(tab => (
        <button type="button" key={tab} data-testid={`go-${tab}`} onClick={() => setAction(tab)}>{tab}</button>
      ))}
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" data-testid="switch-user" onClick={() => switchContext(()=>setActor("user-b"))}>Novo utilizador</button>
      <button type="button" data-testid="switch-school" onClick={() => switchContext(()=>setSchool("school-b"))}>Outra escola</button>
      <button type="button" data-testid="switch-polo" onClick={() => switchContext(()=>setPolo("polo-b"))}>Outro polo</button>
      <button type="button" data-testid="switch-student" onClick={() => switchContext(()=>setStudent("student-b"))}>Outro aluno</button>
      <button type="button" data-testid="server-confirmed-save" onClick={() => document.querySelector<HTMLButtonElement>(`[data-testid="save-${action}"]`)?.click()}>Guardar no servidor</button>
      <button type="button" data-testid="server-confirmed-mutation" onClick={() => setRevision(v=>v+1)}>Revalidar sem guardar</button>
    </div>
    {pergunta}
    <RetainedActionPanels key={scope} podeSair={podeSair} activeAction={action} contextSignature={scope+":"+revision}
      onUnsavedChange={setUnsaved} onSubmittingChange={setSubmitting}
      renderAction={panel => <SyntheticDraftFields action={panel} student={student} />}
    />
  </main>;
}

// Synthetic role-scoped integration of the *real* URL return-context helpers,
// React retained panel and generation race guard. It does not claim to exercise
// a Supabase-authenticated Next.js route or RLS; that remains a separate M2/M3
// gate requiring an intact disposable full migration replay.
function BalcaoRouteFixture() {
  const read = () => new URLSearchParams(window.location.search);
  const [currentAction, setCurrentAction] = React.useState<BalcaoActionId>("desk");
  const [studentId, setStudentId] = React.useState<string | null>("student-a");
  const [studentLabel, setStudentLabel] = React.useState("Aluno A · fictício");
  const [dirty, setDirty] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [statusByTab,setStatusByTab] = React.useState<Readonly<Partial<Record<BalcaoActionId,BalcaoDraftSummary>>>>({});
  const [searchOpened,setSearchOpened] = React.useState(0);
  const requestId = React.useRef(0);
  const { podeSair, pergunta } = usePerguntaDeSaida(submitting);
  const actionFromLocation = () => {
    const params=read();
    const value=params.get("action");
    const action = (["desk","payment","profile","enrollment","document","grade","reenrollment"] as string[]).includes(value || "")
      ? value as BalcaoActionId : "desk";
    setCurrentAction(action);
    setStudentId(readBalcaoStudentId(params,action));
  };
  React.useEffect(() => {
    const params=read();
    if (!params.get("alunoId")) {
      const next=setBalcaoLocationContext(params,"student-a","desk");
      window.history.replaceState(window.history.state,"","?"+next);
    }
    actionFromLocation();
    window.addEventListener("popstate",actionFromLocation);
    return ()=>window.removeEventListener("popstate",actionFromLocation);
  },[]);
  const visit = (action: BalcaoActionId) => {
    const next=setBalcaoLocationContext(read(),studentId,action);
    window.history.pushState(window.history.state,"","?"+next);
    setCurrentAction(action);
  };
  const select = async (id:string, delayMs:number) => {
    if (submitting || (dirty && !await podeSair("Trocar sem guardar"))) return;
    const generation=++requestId.current;
    window.setTimeout(()=>{
      if(generation!==requestId.current)return;
      setStudentId(id);
      setStudentLabel(id==="student-b"?"Aluno B · fictício":"Aluno A · fictício");
      setCurrentAction("desk");
      const next=setBalcaoLocationContext(read(),id,"desk");
      window.history.replaceState(window.history.state,"","?"+next);
    },delayMs);
  };
  const keyboard=useBalcaoKeyboardShortcuts({
    onSearch:()=>setSearchOpened(x=>x+1),
    onSwitch:()=>select("student-b",15),
  });
  const pendingActions=Object.entries(statusByTab).filter(([,status])=>status?.dirty).map(([id])=>id as BalcaoActionId);
  return <main className="mx-auto max-w-3xl space-y-4 p-5" data-testid="balcao-route-fixture">
    <h1>Balcão / navegação autenticada em fixture (sem backend real)</h1>
    <p data-testid="route-actor">secretaria-fixture-role</p>
    <p data-testid="route-student">{studentId ?? "sem aluno"}</p>
    <p data-testid="route-action">{currentAction}</p>
    <p data-testid="route-dirty">{String(dirty)}</p>
    <p data-testid="route-search-opened">{searchOpened}</p>
    <button type="button" data-testid="route-toggle-shortcuts" onClick={()=>keyboard.setEnabled(!keyboard.enabled)}>
      {keyboard.enabled ? "Desativar atalhos" : "Ativar atalhos"}
    </button>
    <CommandCenterActionBar value={currentAction} hasStudent={Boolean(studentId)} onChange={visit} pendingActions={pendingActions} />
    <nav aria-label="Abas do atendimento" className="flex flex-wrap gap-2">
      {(["desk","payment","profile","enrollment","document","grade","reenrollment"] as const).map(tab=>
        <button type="button" data-testid={"route-go-"+tab} key={tab} onClick={()=>visit(tab)}>{tab}</button>
      )}
      <button type="button" data-testid="route-select-slow-a" onClick={()=>select("student-a",450)}>Selecionar A, atraso</button>
      <button type="button" data-testid="route-select-fast-b" onClick={()=>select("student-b",15)}>Selecionar B, rápido</button>
    </nav>
    {pergunta}
    <RetainedActionPanels key={"secretaria-fixture:escola-a:polo-a:"+studentId} podeSair={podeSair} activeAction={currentAction}
      contextSignature={"secretaria-fixture:escola-a:polo-a:"+studentId}
      onUnsavedChange={setDirty} onSubmittingChange={setSubmitting}
      onActionStatusesChange={setStatusByTab}
      renderAction={panel=> <SyntheticDraftFields action={panel} student={studentLabel}/>}
    />
  </main>;
}

// Fully synthetic and offline: browser contract for the REAL KLASSE IA widget.
// Never captures or requests information from the school database.
const fixtureScope = new URLSearchParams(window.location.search);
const fixtureRole = fixtureScope.get("role") || "admin";
const fixtureSchool = fixtureScope.get("school") === "B"
  ? "00000000-0000-4000-8000-0000000000b2"
  : "00000000-0000-4000-8000-0000000000a1";
const fixtureUser = fixtureScope.get("user") === "B"
  ? "00000000-0000-4000-8000-0000000000d2"
  : "00000000-0000-4000-8000-0000000000d1";
let activeFixtureSchool = fixtureSchool;
let activeFixtureUser: string | null = fixtureUser;
const fixtureCounters = { access: 0, assistant: 0, failed: 0 };
Object.assign(window, { __klasseFixtureCounters: fixtureCounters });
if (name === "school-intelligence") {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/api/admin/ai/access")) {
      fixtureCounters.access++;
      const allowed = Boolean(activeFixtureUser) && canUseOperationalCopilot(fixtureRole);
      return new Response(JSON.stringify({ ok: true, data: {
        allowed, role: fixtureRole, userId: activeFixtureUser, schoolId: activeFixtureSchool,
      } }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.includes("/api/admin/ai/assistant")) {
      fixtureCounters.assistant++;
      const body = JSON.parse(String(init?.body ?? "{}"));
      const question = String(body.message ?? "");
      if (/demora de teste/i.test(question)) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Abortado", "AbortError")), { once: true });
        });
      }
      if (/erro de teste/i.test(question) && fixtureCounters.failed++ === 0) {
        return new Response(JSON.stringify({ ok:false, error:"Falha sintética" }), { status:503, headers:{"Content-Type":"application/json"} });
      }
      const list = /quais|lista|mostra/i.test(question);
      const table = /tabela de teste/i.test(question);
      const schoolAllowed = body.schoolId === activeFixtureSchool;
      const denied = !schoolAllowed || fixtureRole === "secretaria";
      const diagnosis = denied
        ? "Não posso determinar este resultado com segurança. O polo não tem vínculo canónico comprovado."
        : table ? "43 cobranças de 80 estão pendentes.\n\n| Turma | Cobranças pendentes |\n| --- | ---: |\n| Turma A | 23 cobranças |\n| Turma B | 20 cobranças |"
        : list ? "2 de 8 docentes têm lançamentos pendentes.\n\n1. Professor Sintético 01 — 10.ª A · Matemática\n2. Professor Sintético 02 — 10.ª B · Física"
          : "2 de 8 docentes têm lançamentos com prazo vencido.";
      const source = "academic-grade-gaps · vw_professor_pendencias + periodos_letivos";
      return new Response(JSON.stringify({ ok: true, mode: "data_query", operatingMode: "data",
        answer: `**Diagnóstico**\n${diagnosis}\n\n**Impacto**\n1 lançamento pendente; 1 lançamento incompleto.\n\n**Próximo passo**\nConferir pautas na área de Notas.`,
        insight: { severity: "info", diagnosis, impact: "1 lançamento pendente; 1 incompleto.", recommendation: "Conferir pautas na área de Notas.",
          evidence: [{ label: "Docentes em atraso", value: denied ? "Indisponível" : "2/8" },
            { label: "Trimestre", value: "1" }, { label: "Prazo", value: "2026-09-30" }], actions: [],
          provenance: { source, consultedAt: "2026-10-21T09:00:00Z", scope: `Escola sintética ${fixtureSchool.endsWith("a1") ? "A" : "B"} · ano 2026 · 1.º trimestre`,
            freshness: denied ? "unknown" : "partial", limitation: "Dados exclusivamente sintéticos" },
        },
        conversation: denied ? undefined : { userId: activeFixtureUser, schoolId: activeFixtureSchool,
          poloId: null, intent: list ? "teacher_pending_details" : "teacher_grade_deadlines",
          filters: { academicYearId: body.context?.academicYearId, trimester: 1, classNumber: 10, page: 0 }, consultedAt: Date.now() },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return originalFetch(input, init);
  };
}
if (name === "professor-calendar-context") {
  const previous = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (!String(input).startsWith("/api/professor/calendario")) return previous(input, init);
    return Promise.resolve(new Response(JSON.stringify({ok:true,ano_letivo:null,periodos:[],items:[
      {id:"fixture-event",escola_id:"fixture",nome:"Reunião pedagógica",descricao:"Informações completas da reunião pedagógica sintética. Consulta sem abandonar o calendário.",data_inicio:"2099-11-26",data_fim:"2099-11-26",tipo:"REUNIAO",publico_alvo:null,cor_hex:null},
      {id:"fixture-past-assessment",escola_id:"fixture",nome:"Avaliação anterior sintética",descricao:"Evento oficial sintético.",data_inicio:"2000-11-20",data_fim:"2000-11-20",tipo:"AVALIACAO_ESCOLAR",publico_alvo:null,cor_hex:null}
    ]}),{headers:{"Content-Type":"application/json"}}));
  };
}
const Scene = stories[name]?.render;
const target = document.getElementById("root");
if (target && name === "school-intelligence") {
  function ChatFixture() {
    const [school, setSchool] = useState(fixtureSchool);
    const [userId, setUserId] = useState<string | null>(fixtureUser);
    const [, forceRouteUpdate] = useState(0);
    const nextYear = () => {
      const params = new URLSearchParams(window.location.search);
      params.set("ano_letivo_id", "00000000-0000-4000-8000-000000000405");
      history.pushState(null, "", `${location.pathname}?${params.toString()}`);
      forceRouteUpdate((previous) => previous + 1);
    };
    const nextPolo = () => {
      const params = new URLSearchParams(window.location.search);
      params.set("polo_id", "00000000-0000-4000-8000-000000000406");
      history.pushState(null, "", `${location.pathname}?${params.toString()}`);
      forceRouteUpdate((previous) => previous + 1);
    };
    const changeUser = () => {
      const next = userId === "00000000-0000-4000-8000-0000000000d2"
        ? "00000000-0000-4000-8000-0000000000d1"
        : "00000000-0000-4000-8000-0000000000d2";
      activeFixtureUser = next;
      setUserId(next);
      emitFixtureAuth("SIGNED_IN", next);
    };
    return <main style={{ minHeight: "100vh", padding: 24, background: "#f1f5f9", color: "#1e293b" }}>
      <p style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1, color: "#64748b" }}>AMBIENTE DE TESTE · SEM DADOS REAIS</p>
      <h1 style={{ fontSize: 25, fontWeight: 700 }}>KLASSE · Secretaria</h1>
      <p>Escola sintética {school.endsWith("a1") ? "A" : "B"} · Perfil: {fixtureRole} · Utilizador: {userId?.endsWith("d2") ? "B" : "A"}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" onClick={() => { const next = school.endsWith("a1") ? "00000000-0000-4000-8000-0000000000b2" : "00000000-0000-4000-8000-0000000000a1"; activeFixtureSchool = next; setSchool(next); }}>Trocar escola sintética</button>
        <button type="button" onClick={nextYear}>Trocar ano sintético</button>
        <button type="button" onClick={nextPolo}>Trocar polo sintético</button>
        <button type="button" onClick={changeUser}>Trocar utilizador sintético</button>
        <button type="button" onClick={() => { activeFixtureUser = null; setUserId(null); emitFixtureAuth("SIGNED_OUT", null); }}>Logout sintético</button>
      </div>
      <output id="fixture-request-counts" data-access={fixtureCounters.access} data-assistant={fixtureCounters.assistant}>{fixtureCounters.access} / {fixtureCounters.assistant}</output>
      <AiChatWidget schoolId={school} schoolParam={school.endsWith("a1") ? "escola-sintetica-a" : "escola-sintetica-b"} context={{ module: "secretaria", page: "balcao" }} />
    </main>;
  }
  createRoot(target).render(<ChatFixture />);
}
// N3: actual student dossier UI, 100% synthetic API and deterministic delayed
// refreshes. The third request intentionally fails for stale-data assertions.
if (name === "balcao-financial-refresh") {
  const originalFetch = window.fetch.bind(window);
  let calls=0;
  window.fetch = async (input, init) => {
    const url=String(input);
    if (!url.includes("/api/secretaria/alunos/") || !url.includes("/dossier")) return originalFetch(input,init);
    calls++;
    await new Promise(resolve=>setTimeout(resolve,calls===1?35:500));
    if(calls===3) return new Response(JSON.stringify({ok:false,error:"Falha sintética de leitura"}),{status:503,headers:{"Content-Type":"application/json"}});
    const aluno={
      id:"00000000-0000-4000-8000-000000000401",
      perfil:{nome:"Aluno fictício",foto_url:null,status:"ativo",numero_processo:"FIXTURE-0001",bi_numero:null,data_nascimento:null,responsavel_nome:null,responsavel_tel:null,endereco:null,endereco_bairro:null,provincia:null,escola_id:"00000000-0000-4000-8000-000000000402"},
      historico:[],
      financeiro:{total_em_atraso:calls===1?100:50,total_pago:calls===1?0:50,situacao:"inadimplente",mensalidades:[],mensalidades_pendentes:[],mensalidades_atrasadas:[]},
      matricula_atual:null,pendencias:[]
    };
    return new Response(JSON.stringify({ok:true,aluno,servicos:[]}),{status:200,headers:{"Content-Type":"application/json"}});
  };
}
function BalcaoFinancialRefreshFixture(){
  const [version,setVersion]=React.useState(0);
  return <main className="mx-auto max-w-2xl p-5">
    <button type="button" data-testid="refresh-dossier" onClick={()=>setVersion(v=>v+1)}>Revalidar dados canónicos</button>
    <CommandCenterStudentDossier escolaId="00000000-0000-4000-8000-000000000402"
      alunoId="00000000-0000-4000-8000-000000000401" refreshKey={version}/>
  </main>;
}

function DashboardDialogFixture() {
  const [open,setOpen]=useState<"compact"|"medium"|"expanded"|"modal"|"queue"|null>(null);
  return <main className="min-h-screen p-4" style={{transform:"translateX(40px)"}}>
    {(["compact","medium","expanded","modal","queue"] as const).map(mode=>
      <button key={mode} type="button" onClick={()=>setOpen(mode)}>Abrir {mode}</button>)}
    <PortalSheet open={open==="compact"||open==="medium"||open==="expanded"} onClose={()=>setOpen(null)}
      desktopPresentation="centered" size={open==="compact"||open==="medium"||open==="expanded"?open:"medium"}
      title="Consulta sintética" description="Geometria da dashboard" navigationKey="fixture">
      <div className="space-y-3">{Array.from({length:30},(_,i)=><p key={i}>Registo sintético {i+1}</p>)}</div>
    </PortalSheet>
    <ModalShell open={open==="modal"} title="Operação sintética" onClose={()=>setOpen(null)}><p>Conteúdo sintético</p></ModalShell>
    <FilaAtendimentoModal open={open==="queue"} onClose={()=>setOpen(null)}/>
  </main>;
}
function PortalPaymentSheetFixture() {
  const [open,setOpen]=useState(false);
  const [received,setReceived]=useState(false);
  return <main className="klasse-portal-theme klasse-academic-mobile min-h-screen p-4">
    <button type="button" onClick={()=>setOpen(true)} className="min-h-11 rounded-xl border border-border px-4">Pagar propinas</button>
    <output data-testid="receipt-status">{received?"Recebido":"Por enviar"}</output>
    <PaymentDrawer open={open} onClose={()=>setOpen(false)} onUploaded={()=>setReceived(true)}
      mensalidades={[{id:"00000000-0000-4000-8000-000000000401",competencia:"2026-11",valor:5000},{id:"00000000-0000-4000-8000-000000000403",competencia:"2026-12",valor:5000},{id:"00000000-0000-4000-8000-000000000404",competencia:"2027-01",valor:5000}]}
      dadosPagamento={null} studentId="00000000-0000-4000-8000-000000000402" />
  </main>;
}
const drawerScopes = [
  ["school-a","actor-a","turma-a","disc-a","year-a"],
  ["school-b","actor-a","turma-a","disc-a","year-a"],
  ["school-b","actor-b","turma-a","disc-a","year-a"],
  ["school-b","actor-b","turma-b","disc-a","year-a"],
  ["school-b","actor-b","turma-b","disc-b","year-a"],
  ["school-b","actor-b","turma-b","disc-b","year-b"],
];
function ScopedDrawerRead({ advance }: { advance: () => void }) {
  const read = usePortalDrawerNavigation()?.read;
  const [value, setValue] = useState("");
  React.useEffect(() => {
    const controller = new AbortController();
    if (read) void read("/api/fixture/scoped-read", { signal: controller.signal }).then(response => response.json()).then(body => {
      if (!controller.signal.aborted) setValue(body.value);
    }).catch(() => {});
    return () => controller.abort();
  }, [read]);
  return <><button type="button" onClick={advance}>Mudar contexto</button><p data-testid="scoped-value">{value || "A carregar contexto"}</p></>;
}
function DrawerScopeFixture() {
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(true);
  return <PortalDrawerNavigator open={open} root={{
    id: JSON.stringify(drawerScopes[index]), title: "Contexto sintético", description: "Isolamento de sessão",
    content: <ScopedDrawerRead advance={() => setIndex(current => Math.min(current + 1, drawerScopes.length - 1))} />,
  }} onClose={() => setOpen(false)} onReopen={() => setOpen(true)} />;
}
function DrawerDataFixture() {
  const [open, setOpen] = useState(false);
  const flow = new URLSearchParams(location.search).get("flow");
  const content = flow === "academic" ? <AcademicoWorkspace embedded />
    : flow === "exams" ? <ProfessorExamList school="fixture" yearId="year-a" editor="/professor/provas" />
    : flow === "enrollment" ? <RematriculaBanner embedded />
    : flow === "grade-entry" ? <ProfessorGradesWorkspace embedded requestedAnoLetivoId="year-a" requestedTurmaId="fixture-class" requestedDisciplinaId="disc" />
    : flow === "individual-grades" ? <ProfessorStudentGrades turmaId="fixture-class" academicYearId="year-a" studentId="fixture-student" matriculaId="fixture-enrollment" subjects={[{id:"disc",nome:"Matemática"},{id:"disc-2",nome:"Português"}]} />
    : flow === "appypay" ? <StudentAppyPayButton targetId="fixture-month" kind="monthly" studentId="fixture-student" descricao="Propina sintética" />
    : <ProfessorFrequenciasWorkspace embedded urlTurmaId="fixture-class" urlDisciplinaId="disc" />;
  return <FeedbackProvider>
    <button onClick={() => setOpen(true)}>Abrir portal</button>
    <PortalDrawerNavigator open={open} root={{ id: "fixture", title: "Portal", description: "Teste de navegação", content }}
      onClose={() => setOpen(false)} onReopen={() => setOpen(true)} />
  </FeedbackProvider>;
}
if (target && name === "student-sms-dialog") createRoot(target).render(<StudentSmsDialog school="fixture" student={{id:"00000000-0000-4000-8000-000000000402",label:"Aluno sintético"}}/>);
else if (target && name === "connect-super-admin") createRoot(target).render(<ConnectSuperPage/>);
else if (target && name === "connect-school") createRoot(target).render(<React.Suspense fallback={<p>A carregar...</p>}><ConnectSchoolPage params={Promise.resolve({id:"fixture"})}/></React.Suspense>);
else if (target && name === "sms-composer") createRoot(target).render(<ManualSmsComposer school="fixture" initialStudent={new URLSearchParams(window.location.search).get("student")==="1"?{id:"00000000-0000-4000-8000-000000000402",label:"Aluno sintético com nome de teste longo"}:null}/>);
else if (target && name === "pull-to-refresh") createRoot(target).render(<PullRefreshFixture />);
else if (target && name === "drawer-data") createRoot(target).render(<DrawerDataFixture />);
else if (target && name === "drawer-scope") createRoot(target).render(<DrawerScopeFixture />);
else if (target && name === "dashboard-dialog-geometry") createRoot(target).render(<DashboardDialogFixture />);
else if (target && name === "portal-finance-context") createRoot(target).render(<main className="klasse-portal-theme klasse-academic-mobile min-h-screen p-4"><TabFinanceiro /></main>);
else if (target && name === "portal-absence-context") createRoot(target).render(<main className="klasse-portal-theme klasse-academic-mobile min-h-screen p-4"><TabFaltas /></main>);
else if (target && name === "operations-academic-card") createRoot(target).render(<main className="mx-auto min-h-screen max-w-6xl p-4"><EstadoVitalBanner compact calendarHref="/escola/fixture/operacoes/calendario" estado={{escola_id:"fixture",session_id:null,ano_ativo:2026,periodo_id:null,periodo_tipo:"TRIMESTRE",periodo_numero:1,hoje_bloqueado_pedagogico:false,evento_hoje_nome:"Reunião pedagógica sintética",fase_operacional:"REGULAR"}} /></main>);
else if (target && name === "professor-calendar-context") createRoot(target).render(<main className="klasse-portal-theme klasse-academic-mobile min-h-screen"><ProfessorCalendarioPage /></main>);
else if (target && name === "portal-payment-sheet") createRoot(target).render(<PortalPaymentSheetFixture />);
else if (target && name === "roster-export") createRoot(target).render(<RosterExportVisualFixture />);
else if (target && name === "theme-switcher") createRoot(target).render(<ThemeSwitcherVisualFixture />);
else if (target && name === "balcao-financial-refresh") createRoot(target).render(<FeedbackProvider><BalcaoFinancialRefreshFixture /></FeedbackProvider>);
else if (target && name === "school-intelligence") { /* Mounted above with synthetic auth. */ }
else if (target && name === "command-center-explorer") createRoot(target).render(<CommandCenterVisualFixture />);
else if (target && name === "balcao-route") createRoot(target).render(<BalcaoRouteFixture />);
else if (target && name === "balcao-retention") createRoot(target).render(<BalcaoRetentionFixture />);
else if (target && name === "balcao-perf") {
  const metrics = { commits: 0, duration: 0 };
  Object.assign(window, { __balcaoPerf: metrics });
  const fixtureStudent = { id: "00000000-0000-4000-8000-000000000401", label: "Aluno sintético" };
  createRoot(target).render(
    <FeedbackProvider>
      <React.Profiler id="BalcaoWorkspace" onRender={(_id, _phase, duration) => {
        metrics.commits += 1;
        metrics.duration += duration;
      }}>
        <BalcaoWorkspace open userScope="fixture-actor-a" poloScope="fixture-polo-a" escolaId="00000000-0000-4000-8000-000000000401"
          aluno={fixtureStudent} onClose={() => {}} />
      </React.Profiler>
    </FeedbackProvider>
  );
} else if (target && name === "class-transfer") createRoot(target).render(<main style={{maxWidth:720,margin:"24px auto",padding:16}}><h1>Correção de turma · Matrícula sintética</h1><TransferForm matriculaId="00000000-0000-4000-8000-000000000021" currentTurmaId="00000000-0000-4000-8000-000000000011" anoLetivo={2026} anoLetivoId="00000000-0000-4000-8000-000000000006" onSuccess={()=>{}} /></main>);
else if (target && Scene) createRoot(target).render(<>{Scene()}</>);
else if (target) target.textContent = "Visual fixture not found";

function PullRefreshFixture() {
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState(false);
  const [completed, setCompleted] = useState(0);
  const [busy, setBusy] = useState(false);
  return <PortalPullToRefresh data-testid="pull-fixture" className="min-h-[1600px] p-4" disabled={dirty || open} onRefresh={async () => {
    const response = await fetch("/api/fixture/pull-refresh");
    if (response.ok) setCompleted(n => n + 1);
  }}>
    <h1 data-testid="pull-target">Dados da página</h1>
    <output data-testid="pull-completed">{completed}</output>
    <button type="button" onClick={() => setDirty(value => !value)}>Alternar edição</button>
    <button type="button" onClick={() => setOpen(true)}>Abrir drawer de teste</button>
    <button type="button" onClick={() => setBusy(value => !value)}>Alternar operação</button>
    <PortalDrawerNavigator open={open} root={{ id:"pull-drawer", title:"Drawer de teste", description:"Sem actualização", content:
      <PortalPullToRefresh onRefresh={() => fetch("/api/fixture/forbidden")}><p data-testid="drawer-pull-target">Dados do drawer</p></PortalPullToRefresh> }}
      onClose={() => { if (!busy) setOpen(false); }} onReopen={() => setOpen(true)} />
  </PortalPullToRefresh>;
}
