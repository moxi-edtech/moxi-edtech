import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CommandCenterShell } from "../../src/components/secretaria/command-center/CommandCenterShell";
import { canManageBolsa, BOLSA_GESTAO_PAPEIS } from "../../src/lib/aluno/bolsa-permissions";

// Next.js compiles these client JSX components with automatic JSX runtime.
// The standalone tsx/node test runner uses the classic runtime instead.
Object.assign(globalThis, { React });

const source = (path: string) => readFileSync("src/" + path, "utf8");
const modal = source("components/secretaria/BalcaoWorkspace.tsx");
const page = source("app/secretaria/balcao/BalcaoPageClient.tsx");
const panel = source("components/secretaria/command-center/CommandCenterPanel.tsx");
const picker = source("components/secretaria/command-center/CommandCenterStudentPicker.tsx");
const dossier = source("components/secretaria/command-center/CommandCenterStudentDossier.tsx");
const dossierRoute = source("app/api/secretaria/alunos/[id]/dossier/route.ts");
const dossierLoader = source("lib/aluno/load-dossier-data.ts");
const existingPage = source("components/aluno/AlunoPerfilPage.tsx");

test("Trocar aluno is present in every student-bound Command Center tab", () => {
  for (const activeAction of ["desk", "payment", "document", "reenrollment", "profile", "grade"] as const) {
    const markup = renderToStaticMarkup(
      <CommandCenterShell
        variant="modal"
        student={{ id: "synthetic-student", label: "Estudante de teste" }}
        activeAction={activeAction}
        onActionChange={() => {}}
        onSwitchStudent={() => {}}
        onClose={() => {}}
      >
        <div>Painel</div>
      </CommandCenterShell>,
    );
    assert.match(markup, /Trocar aluno/, activeAction);
  }
});

test("student switch is not offered when enrollment does not target the selected student", () => {
  const markup = renderToStaticMarkup(
    <CommandCenterShell
      variant="modal"
      student={{ id: "synthetic-student", label: "Estudante de teste" }}
      activeAction="enrollment"
      onActionChange={() => {}}
      onSwitchStudent={() => {}}
    >
      <div>Nova matrícula</div>
    </CommandCenterShell>,
  );
  assert.doesNotMatch(markup, /Trocar aluno/);
});

test("modal and standalone workspace wire a protected student-switch callback", () => {
  assert.match(modal, /onSwitchStudent=\{switchingStudent \? undefined : handleSwitchStudent\}/);
  assert.match(page, /onSwitchStudent=\{handleSwitchStudent\}/);
  assert.match(modal, /await podeSair\("Trocar sem guardar"\)/);
  assert.match(modal, /useCommandCenterStudent\(\s*selectedStudent\.id, academicYearId, selectedStudent\.label/);
  assert.match(modal, /currentStudent = studentContext\?\.id === selectedStudent\.id/);
  assert.match(modal, /setActiveAction\(accoes \? "payment" : "desk"\); \/\/ reset all student-bound panels/);
  assert.match(modal, /studentRequestRef\.current \+= 1/);
  // The scoped workspace rekeys on the student AND refresh revision so a
  // completed mutation invalidates stale read panels without leaking state.
  assert.match(modal, /props\.userScope.*props\.escolaId.*props\.poloScope.*props\.aluno\.id/s);
  assert.match(modal, /setRefreshRevision\(\(value\) => value \+ 1\)/);
  assert.match(modal, /key=\{`\$\{userScope\}:\$\{escolaId\}:\$\{poloScope\}:\$\{selectedStudent\.id\}`\}/);
  assert.match(modal, /onCancel=\{\(\) => setSwitchingStudent\(false\)\}/);
  assert.match(picker, /student\.id !== currentAlunoId/);
});

test("the full profile is not replaced by an edit-only form", () => {
  assert.match(panel, /CommandCenterStudentDossier/);
  assert.match(panel, /Perfil integral do aluno/);
  assert.match(panel, /Editar dados pessoais/);
  assert.match(panel, /profileRefreshKey/);
  for (const section of [
    "DossierPerfilSection",
    "DossierFinanceiroSection",
    "DossierHistoricoSection",
    "DossierHistoricoTransitadoSection",
    "DossierDocumentosSection",
  ]) assert.match(dossier, new RegExp(section));
  assert.match(dossier, /controller\.abort\(\)/);
  assert.match(dossier, /body\.aluno\.id !== alunoId/);
  assert.match(dossierRoute, /private, no-store/);
});

test("the existing full profile and the workspace use exactly the same dossier loader", () => {
  assert.match(existingPage, /loadAlunoDossierData\(/);
  assert.match(dossierRoute, /loadAlunoDossierData\(/);
  assert.match(dossierLoader, /get_aluno_dossier/);
  assert.match(dossierLoader, /normalizeDossier/);
  assert.match(dossierLoader, /loadIssuedMonthlyReceipts\(supabase,\s*\{\s*escolaId:\s*resolvedEscolaId,\s*alunoId,\s*mensalidadeIds\s*\}\)/);
  const receiptResolver = source("lib/financeiro/issued-monthly-receipts.ts");
  assert.match(receiptResolver, /\.from\("documentos_emitidos"\)/);
  assert.match(receiptResolver, /\.eq\("escola_id", escolaId\)\.eq\("aluno_id", alunoId\)/);
  assert.match(receiptResolver, /\.is\("revoked_at", null\)/);
  assert.match(receiptResolver, /\.eq\("status", "settled"\)/);
  assert.doesNotMatch(receiptResolver, /supabaseServerRole|\.insert\(|\.update\(|\.upsert\(|\.delete\(|\.rpc\(/);
  assert.match(dossierLoader, /extractServicosFromPagamentos/);
});

test("dossier API fails closed on cross-school students and requires operational role", () => {
  assert.match(dossierRoute, /requireRoleInSchool/);
  assert.match(dossierRoute, /K12_SECRETARIA_OPERACIONAL_ROLE_GROUP/);
  assert.match(dossierRoute, /resolveEscolaIdForUser\(supabase, user\.id, requestedEscolaId\)/);
  assert.match(dossierRoute, /\.eq\("escola_id", escolaId\)/);
  assert.match(dossierRoute, /z\.string\(\)\.uuid\(\)/);
  assert.match(dossierRoute, /Cache-Control": "private, no-store/);
});

test("grade panel allows authorized turma choice when the contextual lookup has no class", () => {
  assert.match(panel, /lockTurma=\{Boolean\(turmaId\)\}/);
  assert.match(modal, /turmaId=\{currentStudent\?\.turmaId \?\? null\}/);
});

test("bolsa integral is visible to admin, admin_financeiro and admin_secretaria in both dossier views", () => {
  for (const role of ["admin", "admin_financeiro", "admin_secretaria", "admin_secretario"]) {
    assert.equal(canManageBolsa(role), true, role);
  }
  for (const role of ["professor", "aluno", "encarregado", null, undefined, ""]) {
    assert.equal(canManageBolsa(role), false, String(role));
  }
  assert.equal(canManageBolsa(" ADMIN_FINANCEIRO "), true);
  assert.ok(BOLSA_GESTAO_PAPEIS.includes("admin_secretaria"));

  assert.match(existingPage, /canManageBolsa\(member\?\.papel\)/);
  assert.match(existingPage, /canManageBolsaForStudent && <BolsaIntegralCard/g);
  assert.match(dossierRoute, /canManageBolsa: canManageBolsaForStudent/);
  assert.match(dossierRoute, /result\.aluno\.perfil\.escola_id === escolaId/);
  assert.match(dossier, /body\.canManageBolsa === true/);
  assert.equal((dossier.match(/data\.canManageBolsa && <BolsaIntegralCard/g) ?? []).length, 2);

  const bolsaApi = source("app/api/secretaria/alunos/[id]/bolsa/route.ts");
  assert.match(bolsaApi, /roles: \[\.\.\.BOLSA_GESTAO_PAPEIS\]/);
  assert.match(bolsaApi, /requireRoleInSchool/);
  assert.match(bolsaApi, /\.eq\("escola_id", ctx\.escolaId\)/);
  assert.match(dossier, /new URLSearchParams\(\{escola_id:escolaId\}\)/);
  assert.match(dossierRoute, /requestedEscolaId && !z\.string\(\)\.uuid\(\)/);
  assert.match(dossierRoute, /Cache-Control": "private, no-store/);
});


test("both dossier surfaces reuse the same protected complementary record and read-only fields", () => {
  const sections = source("components/aluno/DossierSeccoes.tsx");
  const recordFields = source("components/secretaria/StudentRecordFields.tsx");
  assert.match(existingPage, /DossierPerfilSection aluno=\{aluno\}/);
  assert.match(dossier, /<DossierPerfilSection\s+aluno=\{aluno\}/);
  assert.match(dossierLoader, /aluno\.perfil\.escola_id === resolvedEscolaId/);
  assert.match(dossierLoader, /rpc\("student_year_intake_get"/);
  assert.match(dossierLoader, /selectedYear == null \|\| parsed\.data\.ano_letivo === selectedYear/);
  assert.match(dossierLoader, /studentIntakeProjectionSchema\.safeParse/);
  assert.doesNotMatch(dossierLoader, /\.select\([^\n]*campos_extras/);
  assert.match(sections, /aluno\.registo_complementar/);
  assert.match(dossier, /showComplementary=\{!notConfirmed\}/);
  assert.match(sections, /<StudentRecordFields value=\{complementary\.studentRecord\} \/>/);
  assert.match(sections, /complementary\.intake\.conflict \? /);
  assert.match(sections, /<IntakeContextFields value=\{complementary\.intake\.declaration\} \/>/);
  assert.match(recordFields, /if \(!onChange\) return/);
});

test("student edit and collections do not select or serialize arbitrary student extensions", () => {
  const detail = source("app/api/secretaria/alunos/[id]/route.ts");
  const profile = source("components/secretaria/AlunoProfilePanel.tsx");
  const editor = source("app/secretaria/(portal-secretaria)/alunos/[id]/editar/page.tsx");
  const collections = source("app/api/financeiro/cobrancas/alunos/route.ts");
  assert.doesNotMatch(detail, /\.select\([^\n]*campos_extras/);
  assert.doesNotMatch(detail, /campos_extras: \(aluno/);
  assert.match(detail, /studentIntakeProjectionSchema\.safeParse/);
  assert.match(detail, /student_record: projection\?\.student_record \?\? null/);
  assert.match(detail, /Cache-Control.*private, no-store/);
  assert.match(profile, /recordAvailable \? studentRecordPatch/);
  assert.match(editor, /student_record: null, intake_context: null/);
  assert.match(editor, /!offlineMeta\.fromCache && form\.student_record != null/);
  assert.match(editor, /!offlineMeta\.fromCache && form\?\.student_record != null/);
  assert.doesNotMatch(collections, /aluno:alunos\(\*/);
});

test("academic Balcão shell never mounts operational actions or the roster hub",()=>{
 const html=renderToStaticMarkup(<CommandCenterShell variant="modal" escolaId="school" student={{id:"student",label:"Aluno de teste"}} activeAction="profile" onActionChange={()=>{}} academicOnly onClose={()=>{}}><p>Perfil académico</p></CommandCenterShell>);
 assert.match(html,/Perfil académico/);
 assert.doesNotMatch(html,/Admissões|Pagar|Matrícula|Listas de turmas|Trocar aluno|Documento/);
 const branch=modal.slice(modal.indexOf("function AcademicBalcaoWorkspace"),modal.indexOf("export function BalcaoWorkspace"));
 assert.match(branch,/<CommandCenterStudentDossier[^>]*academicOnly/);
 assert.doesNotMatch(branch,/useCommandCenterStudent|RetainedActionPanels|CommandCenterPanel|CommandCenterStudentPicker/);
 assert.match(modal,/props.academicOnly \? <AcademicBalcaoWorkspace/);
});
