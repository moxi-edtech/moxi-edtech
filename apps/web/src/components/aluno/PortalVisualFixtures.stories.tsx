"use client";

import type { Meta, StoryObj } from "@storybook/react";
import { Home, Clock, BookOpen, Wallet, ClipboardCheck, Pencil, FileText, CalendarDays, User } from "lucide-react";
import { PortalBottomNav } from "@/components/layout/klasse/PortalBottomNav";
import { ToastProvider } from "@/components/feedback/FeedbackSystem";
import { TabDocumentos } from "@/components/aluno/tabs/TabDocumentos";
import { AcademicoWorkspace } from "@/components/aluno/academico/AcademicoWorkspace";
import { TabNotas } from "@/components/aluno/tabs/TabNotas";
import ProfessorPage from "@/app/professor/page";
import DashboardLoader from "@/components/aluno/dashboard/DashboardLoader";
import { Notice } from "@/components/ui/alert";
import { FinanceAlertBanner } from "@/components/aluno/home/FinanceAlertBanner";
import { RematriculaBanner } from "@/components/aluno/home/RematriculaBanner";

// Storybook/CI only. These UUIDs and labels are synthetic; no Supabase credentials,
// production students, payment evidence, or network calls are used as fixture data.
const SCHOOL = "00000000-0000-4000-8000-000000000401";
const STUDENT = "00000000-0000-4000-8000-000000000402";
const INTENT = "00000000-0000-4000-8000-000000000403";
type FixtureMode = "academic-tabs" | "pending" | "rejected" | "paid" | "professor" | "dashboard-clean" | "dashboard-pending" | "dashboard-rejected" | "dashboard-rematricula" | "dashboard-overdue" | "dashboard-empty" | "dashboard-approved" | "grade-paid" | "grade-unpaid" | "grade-pending" | "grade-rejected" | "grade-empty" | "grade-no-fee" | "grade-awaiting-proof" | "notice-info" | "notice-attention" | "notice-critical" | "notice-success" | "notice-rematricula" | "notice-finance";
declare global {
  interface Window { __klasseVisualFixture?: FixtureMode; __klasseVisualFetchInstalled?: boolean }
}

// The drawer data scenario controls request timing and responses in Playwright.
if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("story") !== "drawer-data" && !window.__klasseVisualFetchInstalled) {
  window.__klasseVisualFetchInstalled = true;
  const liveFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const target = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = target.startsWith("/") ? target.split("?")[0] : new URL(target).pathname;
    const mode = window.__klasseVisualFixture ?? "pending";
    // The attendance list fixture is read-only and belongs to academic-tabs.
    // Stateful absence scenarios own their GET/POST responses through page.route().
    if (path === "/api/aluno/faltas") {
      if (mode !== "academic-tabs") return liveFetch(input, init);
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      if (method !== "GET") return Promise.resolve(new Response(JSON.stringify({
        ok: false, error: "Read-only attendance fixture; use portal-absence-context for mutations.",
      }), { status: 405, headers: { "Content-Type": "application/json" } }));
    }
    const doc = {
      id: "fixture-service", codigo: "DOC_BOLETIM_TRIMESTRAL",
      nome: "Boletim de notas trimestral", descricao: "Notas efetivamente lançadas.",
      valor: mode === "grade-no-fee" ? 0 : 1500, status: ["paid", "grade-paid", "grade-empty"].includes(mode) ? "granted" : ["rejected", "grade-rejected"].includes(mode) ? "rejected" : ["grade-unpaid","grade-no-fee"].includes(mode) ? "available" : mode === "grade-awaiting-proof" ? "pending_payment" : "pending",
      pagamento_estado: ["paid","grade-paid","grade-empty"].includes(mode) ? "confirmed" : mode==="grade-awaiting-proof" ? "awaiting" : ["grade-unpaid","grade-no-fee"].includes(mode) ? "none" : ["rejected","grade-rejected"].includes(mode)?"rejected":"proof_review",
      pedido_id: "fixture-order", pagamento_intent_id: INTENT,
      exige_pagamento_antes_de_liberar: true, pagamento_configurado: mode !== "grade-no-fee",
      reject_reason: ["rejected", "grade-rejected"].includes(mode) ? "O ficheiro enviado não estava legível." : null,
    };
    const dashboardMode = mode.startsWith("dashboard-");
    const docsStatus = mode === "dashboard-rejected" ? "rejected" : mode === "dashboard-pending" ? "pending" : "granted";
    const documents = dashboardMode && (mode === "dashboard-clean" || mode === "dashboard-rematricula" || mode === "dashboard-overdue" || mode === "dashboard-empty" || mode === "dashboard-approved") ? [] : [{ ...doc, status: dashboardMode ? docsStatus : doc.status, reject_reason: mode === "dashboard-rejected" ? "O comprovativo não está legível." : doc.reject_reason }];
    const professorContext = { escolaId: SCHOOL, anoLetivoId: "00000000-0000-4000-8000-000000000404", mode: "CURRENT", anoLetivoLabel: "2026/2027", status: "ACTIVE", timezone: "Africa/Luanda", resolvedFrom: "ACTIVE_DEFAULT" };
    const professorAssignments = [
      { id: "td-mat", turma_disciplina_id: "td-mat", curso_matriz_id: "matrix-mat", turma: { id: "turma-fixture", nome: "7ª Classe A", status_fecho: null }, disciplina: { id: "disc-mat", nome: "Matemática" } },
      { id: "td-por", turma_disciplina_id: "td-por", curso_matriz_id: "matrix-por", turma: { id: "turma-fixture", nome: "7ª Classe A", status_fecho: null }, disciplina: { id: "disc-por", nome: "Língua Portuguesa" } },
      { id: "td-bio", turma_disciplina_id: "td-bio", curso_matriz_id: "matrix-bio", turma: { id: "turma-manha", nome: "8ª Classe Manhã", status_fecho: null }, disciplina: { id: "disc-bio", nome: "Biologia" } },
    ];
    const includeAssignments = new URL(target, window.location.origin).searchParams.get("include_assignments") === "1";
    const replies: Record<string, object> = {
      "/api/aluno/dashboard": { ok: true, ano_letivo: mode === "dashboard-empty" ? null : 2026, turma_nome: mode === "dashboard-empty" ? null : "7.ª Classe A",
        proxima_aula: mode === "dashboard-empty" ? null : { weekday: 3, inicio: "08:00", fim: "09:00", sala: "04", slot_id: "slot-fixture" },
        status_financeiro: { pendentes: mode === "dashboard-overdue" ? 1 : 0 },
        avisos_recentes: mode === "dashboard-empty" ? [] : [{ id: "synthetic-notice", titulo: "Reunião de encarregados", resumo: "Comunicado de testes.", origem: "Secretaria", data: "2026-10-13T12:00:00Z" }] },
      "/api/aluno/home/raa-status": { ok: true, result: null },
      "/api/aluno/rematricula/status": { ok: true, eligible: ["dashboard-rematricula", "notice-rematricula"].includes(mode), alreadyDone: false, nextAno: 2027, hasDebt: false, rematricula: { service: { id: "fixture-enrol", nome: "Rematrícula", valor: 2500 }, services: [] } },

      "/api/aluno/documentos/catalogo": { ok: true, documentos: documents, dados_pagamento: { banco: "Banco de Teste", iban: "AO00 0000 0000 0000 0000 0000 0" }, boletim_pago: ["paid", "grade-paid", "grade-empty"].includes(mode) },
      "/api/aluno/boletim": { ok: true, matricula_encontrada: true, is_liberado: ["paid", "grade-paid", "grade-empty"].includes(mode), nome_aluno: mode === "dashboard-empty" ? null : "Aluno de Teste", disciplinas: mode === "grade-empty" ? [] : ["paid", "grade-paid"].includes(mode) ? [
        { id: "disc-1", nome: "Matemática",
          classificacoes: [{ trimestre: 1, nota: 16, status: "disponivel" }, { trimestre: 2, nota: 15, status: "disponivel" }],
          avaliacoes: [{ nome: "Prova trimestral", tipo: "prova", trimestre: 1, nota: 16 }, { nome: "Exame do período", tipo: "exame", trimestre: 2, nota: 15 }] },
        { id: "disc-2", nome: "Língua Portuguesa",
          classificacoes: [{ trimestre: 1, nota: 17, status: "disponivel" }],
          avaliacoes: [{ nome: "Trabalho prático", tipo: "trabalho", trimestre: 1, nota: 17 }] },
      ] : [] },
      "/api/aluno/minhas-notas": { ok: true, matricula_encontrada: true, is_liberado: ["paid", "grade-paid", "grade-empty"].includes(mode), nome_aluno: mode === "dashboard-empty" ? null : "Aluno de Teste", disciplinas: mode === "grade-empty" ? [] : ["paid", "grade-paid"].includes(mode) ? [
        { id: "disc-1", nome: "Matemática",
          classificacoes: [{ trimestre: 1, nota: 16, status: "disponivel" }, { trimestre: 2, nota: 15, status: "disponivel" }],
          avaliacoes: [{ nome: "Prova trimestral", tipo: "prova", trimestre: 1, nota: 16 }, { nome: "Exame do período", tipo: "exame", trimestre: 2, nota: 15 }] },
        { id: "disc-2", nome: "Língua Portuguesa",
          classificacoes: [{ trimestre: 1, nota: 17, status: "disponivel" }],
          avaliacoes: [{ nome: "Trabalho prático", tipo: "trabalho", trimestre: 1, nota: 17 }] },
      ] : [] },
      "/api/aluno/faltas": {ok:true,can_submit:true,resumo:{faltas:3,presencas:96,atrasos:2},items:[
        {id:"f1",data:"2026-12-03",disciplina_nome:"Matemática",periodo_letivo_id:null,justificacao:null},
        {id:"f2",data:"2026-11-28",disciplina_nome:"Física",periodo_letivo_id:null,justificacao:{id:"p2",motivo:"Consulta médica",status:"pending",decision_reason:null,created_at:"2026-11-28"}},
        {id:"f3",data:"2026-11-25",disciplina_nome:"História",periodo_letivo_id:null,justificacao:{id:"p3",motivo:"Consulta médica",status:"approved",decision_reason:null,created_at:"2026-11-25"}}
      ],has_more:false,taxa:null,context:{anoLetivoLabel:"2026",mode:"CURRENT"}},
      "/api/aluno/raa/melhoria": { ok: true, sessoes: [] },
      "/api/aluno/raa/dependencias": { ok: true, summary: { total: 0, abertas: 0, resolvidas: 0 }, items: [] },
      "/api/aluno/disciplinas": { ok: true, disciplinas: [{ id: "disc-1", nome: "Matemática", periodos_ativos: [1,2,3] }, { id: "disc-2", nome: "Língua Portuguesa", periodos_ativos: [1,2,3] }, { id: "disc-3", nome: "Biologia", periodos_ativos: [1] }, { id: "disc-4", nome: "História", periodos_ativos: [2,3] }], context: { anoLetivoLabel: "2026" } },
      "/api/professor/atribuicoes": { ok: true, escola_id: SCHOOL, context: professorContext, items: professorAssignments },
      "/api/professor/agenda": { ok: true, context: professorContext, ...(includeAssignments ? { assignments: professorAssignments } : {}), items: [{
        slot_id: "slot-professor-mat", turma_id: "turma-fixture", disciplina_id: "disc-mat", turma_nome: "7ª Classe A", disciplina_nome: "Matemática",
        sala_nome: "Sala sintética", dia_semana: ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].indexOf(new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Luanda", weekday: "short" }).format(new Date())) || 7, inicio: "08:00:00", fim: "08:45:00",
      }] },
      "/api/professor/turmas/turma-manha/alunos": { ok: true, turmaId: "turma-manha", items: [{ matricula_id: "mat-manha", id: "aluno-manha", nome: "Aluno da manhã" }] },
      "/api/professor/turmas/turma-fixture/alunos": { ok: true, turmaId: "turma-fixture", items: [{ matricula_id: "fixture-enrollment", id: "fixture-student", nome: "Aluno sintético" }] },
      "/api/aluno/horario": { ok: true, version: "fixture-version", slots: [{ id: "fixture-slot", dia_semana: 1, ordem: 1, inicio: "08:00", fim: "08:45", is_intervalo: false }], assignments: [{ slot_id: "fixture-slot", disciplina_id: "disc-1", disciplina: "Matemática sintética", professor: "Professor sintético", sala: "Sala sintética" }] },
      "/api/professor/aulas": { ok: true, items: [] },
      "/api/professor/dashboard/pendencias": { ok: true, avaliacoes_pendentes: 2, faltas_a_lancar: 0 },
      "/api/professor/dashboard/overview": { ok: true, escola_nome: "Escola Fictícia de Testes", primeiro_nome: "Professor" },
    };
    const responseKey = Object.keys(replies).find(key => path === key);
    if (responseKey) {
      return Promise.resolve(new Response(JSON.stringify(replies[responseKey]), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    // Allow Storybook's internal requests. Never redirect fixtures to production APIs.
    return liveFetch(input, init);
  };
}

const Surface = ({ children, mode }: { mode: FixtureMode; children: React.ReactNode }) => {
  const teacher = mode === "professor";
  const hasNav = teacher || mode.startsWith("dashboard-");
  const mainItems = teacher ? [
    { href: "/professor", label: "Início", icon: Home },
    { href: "/professor/frequencias", label: "Chamada", icon: ClipboardCheck },
    { href: "/professor/notas", label: "Notas", icon: Pencil },
    { href: "/professor/provas", label: "Provas", icon: FileText },
  ] : [
    { href: "/aluno/dashboard", label: "Início", icon: Home },
    { href: "/aluno/horario", label: "Horário", icon: Clock },
    { href: "/aluno/academico", label: "Académico", icon: BookOpen },
    { href: "/aluno/financeiro", label: "Financeiro", icon: Wallet },
  ];
  const drawerItems = teacher ? [
    { href: "/professor/calendario", label: "Calendário", icon: CalendarDays },
    { href: "/professor/perfil", label: "Perfil", icon: User },
  ] : [
    { href: "/aluno/avisos", label: "Avisos", icon: FileText },
    { href: "/aluno/perfil", label: "Perfil", icon: User },
  ];
  return <ToastProvider><div className="klasse-portal-theme klasse-academic-mobile min-h-screen bg-muted/25 text-foreground"><main className={"mx-auto min-w-0 max-w-[1200px] p-4"+(hasNav?" md:p-6 pb-[calc(88px+env(safe-area-inset-bottom))] md:pb-6":" sm:p-6")}>{children}</main>{hasNav && <div className="md:hidden"><PortalBottomNav mainItems={mainItems} drawerItems={drawerItems} activeHref={mainItems[0].href} navigationLabel="Navegação do portal" moreLabel="Mais áreas" hideOnDesktop /></div>}</div></ToastProvider>;
};

const meta: Meta = { title: "KLASSE/Portal Visual Fixtures", parameters: { nextjs: { appDirectory: true }, layout: "fullscreen" } };
export default meta;
type Story = StoryObj;

export const AcademicoAcessivel: Story = { render: () => <Surface mode="academic-tabs"><AcademicoWorkspace /></Surface> };
export const DocumentosPendentes: Story = { render: () => <Surface mode="pending"><TabDocumentos /></Surface> };
export const DocumentosRejeitados: Story = { render: () => <Surface mode="rejected"><TabDocumentos /></Surface> };
export const NotasPagas: Story = { render: () => <Surface mode="paid"><TabNotas /></Surface> };
export const ProfessorComTurmas: Story = { render: () => <Surface mode="professor"><ProfessorPage /></Surface> };

export const DashboardClean: Story = { render: () => <Surface mode="dashboard-clean"><DashboardLoader /></Surface> };
export const DashboardPending: Story = { render: () => <Surface mode="dashboard-pending"><DashboardLoader /></Surface> };
export const DashboardRejected: Story = { render: () => <Surface mode="dashboard-rejected"><DashboardLoader /></Surface> };
export const DashboardRematricula: Story = { render: () => <Surface mode="dashboard-rematricula"><DashboardLoader /></Surface> };
export const DashboardOverdue: Story = { render: () => <Surface mode="dashboard-overdue"><DashboardLoader /></Surface> };
export const DashboardEmpty: Story = { render: () => <Surface mode="dashboard-empty"><DashboardLoader /></Surface> };
export const DashboardApproved: Story = { render: () => <Surface mode="dashboard-approved"><DashboardLoader /></Surface> };

export const GradePaid: Story = { render: () => <Surface mode="grade-paid"><TabNotas /></Surface> };
export const GradeUnpaid: Story = { render: () => <Surface mode="grade-unpaid"><TabNotas /></Surface> };
export const GradePending: Story = { render: () => <Surface mode="grade-pending"><TabNotas /></Surface> };
export const GradeRejected: Story = { render: () => <Surface mode="grade-rejected"><TabNotas /></Surface> };
export const GradeEmpty: Story = { render: () => <Surface mode="grade-empty"><TabNotas /></Surface> };
export const GradeNoFee: Story = { render: () => <Surface mode="grade-no-fee"><TabNotas /></Surface> };
export const GradeAwaitingProof: Story = { render: () => <Surface mode="grade-awaiting-proof"><TabNotas /></Surface> };

// All examples are synthetic. The same component powers the live portal consumers.
export const NoticeInformativo: Story = { render: () => <Surface mode="notice-info"><Notice title="Informação escolar" eyebrow="Secretaria" description="Comunicado fictício para validação visual." tone="neutral" action={<button type="button" className="rounded-xl bg-[#2B6044] px-4 py-3 text-white">Consultar</button>} /></Surface> };
export const NoticeAtencao: Story = { render: () => <Surface mode="notice-attention"><Notice title="Atenção ao prazo" eyebrow="Secretaria" description="Verifica os documentos pendentes." tone="attention" action={<button type="button" className="rounded-xl bg-[#2B6044] px-4 py-3 text-white">Ver documentos</button>} /></Surface> };
export const NoticeCritico: Story = { render: () => <Surface mode="notice-critical"><Notice title="Pedido rejeitado" eyebrow="Documentos" description="O comprovativo não está legível. Reenvia no mesmo pedido." tone="critical" role="alert" /></Surface> };
export const NoticeSucesso: Story = { render: () => <Surface mode="notice-success"><Notice title="Pedido concluído" eyebrow="Secretaria" description="O teu pedido fictício foi concluído." tone="success" role="status" /></Surface> };
export const NoticeRematricula: Story = { render: () => <Surface mode="notice-rematricula"><RematriculaBanner /></Surface> };
export const NoticeFinanceiro: Story = { render: () => <Surface mode="notice-finance"><FinanceAlertBanner loading={false} alert={{ id: "fixture-payment", valor: 2500, mes: "Outubro" }} /></Surface> };
