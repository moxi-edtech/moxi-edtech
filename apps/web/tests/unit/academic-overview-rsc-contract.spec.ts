import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPortalHref } from "../../src/lib/navigation";

const src=(path:string)=>readFileSync(new URL("../../src/"+path,import.meta.url),"utf8");

test("academic overview passes only serializable school scope to the client card",()=>{
  const page=src("app/secretaria/(portal-secretaria)/operacoes-academicas/page.tsx");
  const card=src("components/secretaria/operacoes/NextYearFlowCard.tsx");
  assert.match(card,/^"use client"/);
  assert.match(page,/<NextYearFlowCard escolaParam=\{escolaParam\} \/>/);
  assert.doesNotMatch(page,/<NextYearFlowCard[^>]*href=/);
  assert.match(card,/escolaParam: string \| null/);
  assert.match(card,/href=\{buildPortalHref\(escolaParam, action.href\)\}/);
  assert.match(card,/\.catch\(\(\) => \{/);
});

test("overview aliases share the corrected page across school portals",()=>{
  assert.match(src("app/escola/[id]/(portal)/operacoes/academico/page.tsx"),/admin\/operacoes-academicas\/page/);
  assert.match(src("app/escola/[id]/(portal)/admin/operacoes-academicas/page.tsx"),/secretaria\/\(portal-secretaria\)\/operacoes-academicas\/page/);
  assert.equal(buildPortalHref("escola-klasse","/operacoes/academico/reclassificacao-finalistas"),"/escola/escola-klasse/operacoes/academico/reclassificacao-finalistas");
  assert.equal(buildPortalHref("escola-klasse","/escola/legacy/admin/operacoes-academicas/wizard"),"/escola/escola-klasse/admin/operacoes-academicas/wizard");
});
