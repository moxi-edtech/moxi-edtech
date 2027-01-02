import assert from "node:assert/strict";
import test from "node:test";
import { fiscalDirectorHref, parseFiscalSchoolProjection, withFiscalSchoolNavigation } from "../../src/lib/fiscal/school-portal";
import type { NavItem } from "../../src/lib/sidebarNav";
const schoolParam = "alfa";
const schoolId = "4089c237-b2f8-4317-b2d5-8a9db07284af";
const userId = "finance-actor";
const finance: NavItem[] = [
  { href: "/escola/alfa/financeiro", label: "Dashboard", icon: "LayoutDashboard" },
  { href: "/escola/alfa/financeiro/tabelas-mensalidade", label: "Tabelas", section: "Gestão financeira", icon: "FileText" },
  { href: "/escola/alfa/financeiro/turmas-alunos", label: "Turmas & Alunos", section: "Gestão escolar", icon: "FileText" },
];
const dg: NavItem[] = [{ href: "/escola/alfa/operacoes/financeiro", label: "Financeiro", icon: "Wallet", children: [{ href: "/escola/alfa/operacoes/financeiro", label: "Visão geral" }] }];
const enabled = { schoolId, schoolSlug: schoolParam, userId, role: "financeiro" as const };
test("finance sidebar exposes Fiscal only for its scoped authorized actor", () => {
  const visible = withFiscalSchoolNavigation(finance, "financeiro", schoolParam, userId, enabled);
  assert.equal(visible[2]?.href, "/escola/alfa/financeiro/documentos-fiscais");
  assert.equal(visible[2]?.label, "Fiscal");
  assert.equal(finance.length, 3);
  for (const [school, actor] of [["beta", userId], [schoolParam, "other"], [schoolParam,null]] as const)
    assert.equal(withFiscalSchoolNavigation(finance, "financeiro", school, actor, enabled), finance);
  assert.equal(withFiscalSchoolNavigation(finance, "financeiro", schoolParam, userId, null), finance);
  assert.equal(withFiscalSchoolNavigation(finance, "admin", schoolParam, userId, enabled), finance);
});
test("Director-General uses the same workspace in Operations, not a new menu for other roles", () => {
  const grant = { schoolId, schoolSlug: schoolParam,userId,role:"admin_financeiro" as const };
  const visible = withFiscalSchoolNavigation(dg,"operacoes",schoolParam,userId,grant);
  assert.equal(visible[0]?.children?.[1]?.href,"/escola/alfa/operacoes/financeiro/documentos-fiscais");
  assert.equal(dg[0]?.children?.length,1);
  assert.equal(withFiscalSchoolNavigation(dg,"operacoes",schoolParam,userId,enabled),dg);
  assert.equal(fiscalDirectorHref("alfa"),"/escola/alfa/direccao?area=fiscal");
});
test("unavailable, inactive, wrong role and malformed payload fail closed", () => {
  for (const v of [null, {}, {active:false}, {active:true,role:"diretor_pedagogico",documents:[],has_more:false},
    {active:true,role:"financeiro",documents:[],has_more:null}, {active:true,role:"financeiro",documents:Array(51).fill({}),has_more:true}])
    assert.equal(parseFiscalSchoolProjection(v),null);
  const doc = {id:"id",number:"FR 1",type:"FR",date:"2027-01-01",total:"100.00",customer_nif:"hidden"};
  const parsed = parseFiscalSchoolProjection({active:true,role:"financeiro",documents:[doc],has_more:false});
  assert.deepEqual(parsed?.documents,[{id:"id",number:"FR 1",type:"FR",date:"2027-01-01",total:"100.00"}]);
});


test("server UUID and canonical school slug share one navigation grant", () => {
  const byUuid = finance.map(item => ({ ...item, href: item.href.replace("/alfa/", "/" + schoolId + "/") }));
  assert.equal(withFiscalSchoolNavigation(byUuid, "financeiro", schoolId, userId, enabled)[2]?.href,
    "/escola/" + schoolId + "/financeiro/documentos-fiscais");
  const dgUuid = [{ ...dg[0], href: dg[0].href.replace("/alfa/", "/" + schoolId + "/") }];
  const dgGrant = { ...enabled, role: "admin_financeiro" as const };
  assert.equal(withFiscalSchoolNavigation(dgUuid, "operacoes", schoolId, userId, dgGrant)[0]?.children?.[1]?.href,
    "/escola/" + schoolId + "/operacoes/financeiro/documentos-fiscais");
  assert.equal(withFiscalSchoolNavigation(finance,"financeiro","bc4c3a28-d60d-43e7-b8f7-24604fe3dfce",userId,enabled),finance);
  assert.equal(withFiscalSchoolNavigation(finance,"financeiro","beta",userId,enabled),finance);
  assert.equal(withFiscalSchoolNavigation(finance,"financeiro","alfa",userId,{...enabled,schoolSlug:null}),finance);
});
