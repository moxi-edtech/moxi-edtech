import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

const page = readFileSync(new URL("../../src/app/escola/[id]/(portal)/professores/page.tsx", import.meta.url), "utf8")
const form = readFileSync(new URL("../../src/components/professores/TeacherRegistrationForm.tsx", import.meta.url), "utf8")

test("teacher registration passes the confirmed account identity independently of credentials and delivery", () => {
  assert.match(form, /if \(!res\.ok \|\| !json\?\.ok\) throw new Error/)
  assert.match(form, /await onCreated\(creds, json\?\.emailStatus\?\.ok === true, typeof json\.userId === "string" \? json\.userId : null\)/)
  assert.match(page, /onCreated=\{handleTeacherCreated\}/)
  assert.match(page, /setLastCredentials\(credentials \? \{ \.\.\.credentials, escolaId \} : null\)/)
  assert.match(page, /Professor registado\. Confirme a entrega do acesso/)
  assert.match(page, /Professor registado\. Não foi possível actualizar a lista/)
})

test("the scoped handoff preselects the newly registered teacher without performing an assignment", () => {
  assert.match(page, /lastCreatedTeacher\?\.escolaId === escolaId\s+\? professores\.find\(\(professor\) => professor\.user_id === lastCreatedTeacher\.userId\)/)
  assert.match(page, /tab === "gerenciar" && createdTeacher &&/)
  assert.match(page, /onClick=\{startNewTeacherAssignment\}[\s\S]*?>\s*Atribuir turma/)
  const handoff = page.slice(page.indexOf("const startNewTeacherAssignment ="), page.indexOf("const activeFilterCount ="))
  for (const expected of [
    "setAtribProfessorUserId(createdTeacher.user_id)", 'setAtribTurmaId("")',
    'setAtribDisciplinaId("")', "setReplaceAssignment(null)", 'setTab("atribuir")',
  ]) assert.ok(handoff.includes(expected), expected)
  assert.doesNotMatch(handoff, /fetch\(|handleSubmitAtribuir\(|assignTeacher\(/)
  assert.match(page, /ref=\{courseSelectRef\} aria-label="Curso"/)
  assert.match(page, /tab === "atribuir" && focusAssignmentRef\.current[\s\S]*?courseSelectRef\.current\?\.focus\(\)/)
})

test("temporary credentials remain available during the handoff only within the current school", () => {
  assert.match(page, /\(tab === "gerenciar" \|\| tab === "atribuir"\) && lastCredentials\?\.escolaId === escolaId/)
  assert.match(page, /if \(!lastCredentials \|\| lastCredentials\.escolaId !== escolaId\) return/)
  assert.match(page, /setTimeout\(\(\) => setLastCredentials\(null\), 300000\)/)
})

test("teacher workspace state is remounted on school change and ignores obsolete bootstrap reads", () => {
  assert.match(page, /<ProfessoresWorkspace key=\{escolaId\} escolaId=\{escolaId\}/)
  assert.match(page, /const epoch = \+\+bootstrapEpoch.current/)
  assert.match(page, /if \(epoch !== bootstrapEpoch.current\) return[\s\S]*?setProfessores\(profs\)/)
})

test("delivery receipt survives toast expiry without persisting passwords", () => {
  assert.match(page,/Envio de e-mail aceite\. Entrega não confirmada/);
  assert.match(page,/handleResetPassword\(createdTeacher\)/);
  assert.match(page,/setLastCreatedTeacher\(userId \? \{ escolaId, userId, accepted: delivered \}/);
  assert.match(form,/json\?\.code === "EMAIL_ALREADY_REGISTERED"/);
  assert.doesNotMatch(page,/localStorage\.setItem\([^)]*lastTeacherCredentials/);
})