import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const src = new URL("../../src/", import.meta.url);
const read = (name) => readFileSync(new URL(name, src), "utf8");
const migration = readFileSync(new URL("../../../../supabase/migrations/20261029125633_aluno_faltas_justificacoes_20261029.sql", import.meta.url), "utf8");

test("aba Faltas preserva contexto e fica separada dos documentos pagos", () => {
  const workspace = read("components/aluno/academico/AcademicoWorkspace.tsx");
  assert.match(workspace, /id: "faltas"/);
  assert.match(workspace, /academic-panel-faltas/);
  assert.match(workspace, /<TabFaltas \/>/);
  assert.match(workspace, /visited\.includes\("faltas"\)/);
  const view = read("components/aluno/tabs/TabFaltas.tsx");
  assert.match(view, /params\.set\("studentId", studentId\)/);
  assert.match(view, /params\.set\("ano_letivo_id", yearId\)/);
  assert.match(view, /scope === query \? data : null/);
  assert.match(view, /setFeedback\(json\.message \|\| "Justificação enviada\. A aguardar análise\."\)/);
  assert.match(view, /status === "pending" \? "Em análise"/);
  assert.match(view, /selected\.justificacao\?\.status !== "pending" && selected\.justificacao\?\.status !== "approved"/);
  assert.match(view, /frequencia_id: item\.id/);
  assert.match(view, /usePortalDrawerGuard\(detailOpen && Boolean\(reason\.trim\(\)\), sending\)/);
});

test("GET preserva escola, matrícula, ano e visibilidade independente de pagamento", () => {
  const api = read("app/api/aluno/faltas/route.ts");
  for (const source of [
    /getAlunoContext\(\)/,
    /resolveSelectedStudentId\(/,
    /resolveBoletimMatricula\(/,
    /matriculaId: resolved\.matricula\.id/,
    /eq\("escola_id", scope\.escolaId\)/,
    /eq\("matricula_id", scope\.matriculaId\)/,
    /eq\("status", "falta"\)/,
  ]) assert.match(api, source);
  assert.doesNotMatch(api, /checkBoletimAccess|DOC_BOLETIM_TRIMESTRAL|\.from\("pagamentos"\)/);
});

test("requerimento exige encarregado ou aluno maior de idade e falta real", () => {
  const api = read("app/api/aluno/faltas/route.ts");
  assert.match(api, /canRequestJustification/);
  assert.match(api, /data_nascimento/);
  assert.match(api, /aluno_encarregados/);
  assert.match(api, /operation,/);
  assert.match(api, /eq\("status", "falta"\)/);
  assert.match(api, /idempotent: true/);
  assert.match(migration, /aluno_falta_justificacoes_submit/);
  assert.match(migration, /data_nascimento <=/);
  assert.match(migration, /aluno_encarregados/);
  assert.match(migration, /submitted_by = \(SELECT auth\.uid\(\)\)/);
});

test("aprovação exige papel escolar e nunca apaga a falta nem aprova pagamentos", () => {
  const staff = read("app/api/secretaria/faltas/justificacoes/route.ts");
  assert.match(staff, /requireRoleInSchool/);
  assert.match(staff, /\.eq\("status", "pending"\)/);
  assert.match(staff, /\.eq\("status", "falta"\)/);
  assert.match(staff, /recordAuditServer/);
  assert.doesNotMatch(staff, /from\("frequencias"\)\s*\.update|from\("pagamento_intents"\)|validar_pagamento/);
  assert.match(migration, /uq_falta_justificacao_open_or_approved/);
  assert.match(migration, /ROW LEVEL SECURITY/);
  assert.match(migration, /GRANT UPDATE \(status,reviewed_by,reviewed_at,decision_reason\)/);
});

test("fila de decisão é ligada à secretaria e requer motivo para rejeição", () => {
  const ws = read("components/secretaria/SecretariaDocumentosWorkspace.tsx");
  const q = read("components/secretaria/FaltasJustificacoesQueue.tsx");
  assert.match(ws, /<FaltasJustificacoesQueue key=\{escolaId\} \/>/);
  assert.match(ws, /<DocumentosAprovacoesQueue[^>]*escolaId=\{escolaId\}[^>]*onCountChange=\{setPendingCount\} \/>/);
  assert.match(ws, /id: "solicitacoes"/);
  assert.match(ws, /id: "faltas"/);
  assert.match(q, /DialogContent/);
  assert.match(q, /decision === "rejected" && reason\.trim\(\)\.length < 8/);
  assert.match(q, /A ausência original continuará no histórico/);
});


test("decisão é terminal, ator autêntico e frequência imutável inclusive via Data API", () => {
  assert.match(migration, /USING \(status = 'pending' AND escola_id/);
  assert.match(migration, /WITH CHECK \(status IN \('approved','rejected'\) AND reviewed_by = \(SELECT auth\.uid\(\)\)/);
  assert.match(migration, /NEW\.reviewed_by := \(SELECT auth\.uid\(\)\)/);
  assert.match(migration, /NEW\.reviewed_at := now\(\)/);
  assert.match(migration, /NEW\.frequencia_id IS DISTINCT FROM OLD\.frequencia_id/);
  assert.match(migration, /BEFORE UPDATE ON public\.aluno_falta_justificacoes/);
});
