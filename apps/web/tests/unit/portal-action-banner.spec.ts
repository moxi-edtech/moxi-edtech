import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { academicDecisionQuery, isActionCount } from "../../src/lib/portal-actions/academic";

const source = (path: string) => readFileSync(new URL("../../src/" + path, import.meta.url), "utf8");

test("only exact nonnegative safe counts represent available queue sizes", () => {
  for (const valid of [0, 1, 300, Number.MAX_SAFE_INTEGER]) assert.equal(isActionCount(valid), true);
  for (const invalid of [null, undefined, -1, 1.5, "1", NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(isActionCount(invalid), false);
  }
});

test("decision URLs carry explicit school and actor and preserve legacy callers", () => {
  assert.equal(academicDecisionQuery().toString(), "");
  const query = academicDecisionQuery("school+slug", "actor", true);
  assert.equal(query.get("school"), "school+slug");
  assert.equal(query.get("actor"), "actor");
  assert.equal(query.get("pending"), "1");
  assert.equal(academicDecisionQuery("school", "actor").has("pending"), false);
});

test("summary is read-only, checks current actor and school role and counts only actionable states", () => {
  const route = source("app/api/portal-actions/academic/route.ts");
  assert.match(route, /guard\.user\.id !== actor/);
  assert.match(route, /resolveEscolaIdForUser\(supabase, guard\.user\.id, school\)/);
  assert.match(route, /guard\.requireRoleInSchool/);
  assert.equal((route.match(/count: "exact", head: true/g) ?? []).length, 4);
  assert.equal((route.match(/\.eq\("escola_id", escolaId\)/g) ?? []).length, 5);
  assert.match(route, /\.eq\("status", "PENDENTE"\)/);
  assert.match(route, /\.eq\("status", "enviado"\)/);
  assert.doesNotMatch(route, /export async function (POST|PATCH|DELETE)|service_role/);
  assert.match(route, /private, no-store/);
});

test("one upper banner uses existing workspaces, no history or new Realtime channel", () => {
  const shell = source("components/layout/klasse/AppShell.tsx");
  const surface = source("components/layout/klasse/PortalActionBanner.tsx");
  const hook = source("components/layout/klasse/useAcademicActionSummary.ts");
  const hub = source("components/layout/operacoes/useOperacoesPendencias.ts");
  assert.equal((shell.match(/<PortalActionBanner /g) ?? []).length, 1);
  assert.match(surface, /if \(!hasActions\) return null/);
  assert.match(shell, /reopenCount > 0/);
  assert.match(shell, /plansCount > 0/);
  assert.match(shell, /<ReaberturaWorkspace[\s\S]*escolaId=\{academic.counts.escolaId\}/);
  assert.match(shell, /<PlanosWorkspace[\s\S]*pendingOnly/);
  assert.match(shell, /<AcademicActionContext.Provider value=\{academic\}/);
  assert.match(hub, /if \(managed && onlyReopen\) return/);
  assert.match(hub, /if \(managed\) \{\s*const aulas = await read/);
  assert.match(hook, /state\?\.scope === scope/);
  assert.match(hook, /controller\.abort\(\)/);
  assert.match(hook, /visibilityState/);
  assert.match(hook, /klasse:reabertura-atualizada/);
  assert.match(hook, /klasse:plano-aula-atualizado/);
  assert.doesNotMatch(hook, /\.channel\(/);
});

test("the scoped review does not include returned plans and guards concurrent approval", () => {
  const route = source("app/api/secretaria/planos-aula/route.ts");
  assert.match(route, /actor !== auth\.user\.id/);
  assert.match(route, /pending"\) === "1" \? \["enviado"\] : \["enviado", "devolvido"\]/);
  assert.match(route, /pendingOnly \? update\.eq\("status", "enviado"\) : update/);
  assert.match(route, /pendingOnly \? 409 : 404/);
  const reopen = source("app/api/secretaria/notas/reabertura/route.ts");
  assert.equal((reopen.match(/actor !== auth\.user\.id/g) ?? []).length, 2);
  assert.match(reopen, /\.eq\("status", parsed.data.status === "EXPIRADO" \? "APROVADO" : "PENDENTE"\)/);
});

test("document decisions reuse the canonical approval RPC and exclude paid workflows", () => {
  const route = source("app/api/portal-actions/academic/route.ts");
  assert.match(route, /portal === "secretaria"/);
  assert.match(route, /K12_DOCUMENTOS_ROLE_GROUP/);
  assert.match(route, /rpc\("documentos_aprovacoes_pagina"/);
  const shell = source("components/layout/klasse/AppShell.tsx");
  assert.match(shell, /\/secretaria\/documentos\?tab=solicitacoes/);
  const workspace = source("components/secretaria/SecretariaDocumentosWorkspace.tsx");
  assert.match(workspace, /search\?\.get\("tab"\)/);
  assert.equal((workspace.match(/<DocumentosAprovacoesQueue /g) ?? []).length, 1);
});

test("exams are restricted to review state and role; the existing modal opens prefiltered", () => {
  const route = source("app/api/portal-actions/academic/route.ts");
  assert.match(route, /PROVA_REVIEW_ROLES\.includes\(role\)/);
  assert.match(route, /\.eq\("estado", "em_revisao"\)/);
  const shell = source("components/layout/klasse/AppShell.tsx");
  assert.match(shell, /<ProvasReviewModal[^>]*initialReview/);
  const workspace = source("components/provas/ProvasWorkspace.tsx");
  assert.match(workspace, /initialReview \? \{ estado: "em_revisao" \}/);
});

test("cash count excludes own declarations and only includes declared fechos", () => {
  const route = source("app/api/portal-actions/academic/route.ts");
  assert.match(route, /APPROVE_ROLES\.includes\(role\)/);
  assert.match(route, /\.eq\("status", "declared"\)/);
  assert.match(route, /declared_by\.neq\.\$\{actor\},and\(declared_by\.is\.null,operador_id\.neq\.\$\{actor\}\)/);
  const shell = source("components/layout/klasse/AppShell.tsx");
  assert.match(shell, /\/operacoes\/fecho-diario\?view=pendencias/);
  assert.match(shell, /\/financeiro\/fecho-diario\?view=pendencias/);
  for (const path of ["components/secretaria/DocumentosAprovacoesQueue.tsx", "components/secretaria/ExpedienteWorkspace.tsx", "components/provas/ProvasWorkspace.tsx"]) {
    assert.match(source(path), /klasse:portal-decision-updated/);
  }
});
