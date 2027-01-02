import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import postgres from "postgres";
import { MockFiscalProvider } from "../../src/lib/fiscal/providers/mock.adapter";
import { createRpcFiscalWorkStore } from "../../src/lib/fiscal/providers/rpc-work-store";
import { postgresFiscalRpc } from "./support/postgres-fiscal-rpc";
import { createInstalledFiscalPlugs } from "../../src/lib/fiscal/providers/plugs";
import { FiscalProviderRegistry } from "../../src/lib/fiscal/providers/registry";
import { processFiscalSandboxBatch } from "../../src/lib/fiscal/providers/worker";
import { createExamplePlug } from "./support/example-fiscal-plug";

// Disposable PostgreSQL prepared by fiscal_module_pg17_run.sh --prepare-only. Never a hosted database.
const url = process.env.FISCAL_MODULE_PG_URL;
const skip = url ? false : "FISCAL_MODULE_PG_URL not set (runs in the Fiscal Provider PG17 workflow)";
const escola = "10000000-0000-4000-8000-0000000000f1", empresa = "20000000-0000-4000-8000-0000000000f1", aluno = "30000000-0000-4000-8000-0000000000f1", servico = "70000000-0000-4000-8000-0000000000f1";
let sql: postgres.Sql;
let worker: postgres.Sql;

before(async () => {
  if (!url) return;
  sql = postgres(url, { max: 1, onnotice: () => {} });
  worker = postgres(url, { max: 1, connection: { role: "service_role" } });
  await sql`insert into public.escolas values(${escola}::uuid)`;
  await sql`insert into public.test_roles values('00000000-0000-4000-8000-0000000000fa',null,'super_admin',null)`;
  await sql`insert into public.fiscal_empresas(id,nome,nif,status) values(${empresa}::uuid,'Empresa QA','500000009','active')`;
  await sql`insert into public.fiscal_escola_bindings(escola_id,empresa_id,is_primary,effective_from) values(${escola}::uuid,${empresa}::uuid,true,current_date-30)`;
  await sql`insert into public.alunos values(${aluno}::uuid,${escola}::uuid,null,null)`;
  await sql`insert into public.servicos_escola(id,escola_id,codigo,nome) values(${servico}::uuid,${escola}::uuid,'UNIFORME','Uniforme')`;
  await sql`insert into public.fiscal_provider_connections(empresa_id,provider_code,environment,status) values(${empresa}::uuid,'mock','sandbox','active')`;
  await sql`select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-0000000000fa',false)`;
  await sql`select public.fiscal_module_command_sandbox(${escola}::uuid,gen_random_uuid(),'entitlement_set',
    jsonb_build_object('status','active','contract_reference','CTR-QA','valid_from',current_date-1,'expected_revision',0),'Contrato de teste')`;
  await sql`select public.fiscal_module_command_sandbox(${escola}::uuid,gen_random_uuid(),'tax_rule_publish',
    jsonb_build_object('service_key','servico:UNIFORME','tax_rate','14','legal_basis','Fixture','evidence_reference','fixture://iva','effective_from',current_date-1),'Regra de teste')`;
});
after(async () => { await Promise.all([sql?.end(), worker?.end()]); });

async function pay(amount: number) {
  const [row] = await sql<{ id: string }[]>`
    insert into public.pagamentos(escola_id,aluno_id,valor_pago,status,data_pagamento,settled_at,meta)
    values(${escola}::uuid,${aluno}::uuid,${amount},'settled',current_date,now(),${sql.json({ itens: [{ id: servico, tipo: "servico" }] })}) returning id`;
  return row.id;
}
const documents = (payment: string) => sql<{ document_type: string; total: string; external_document_id: string; original: string | null }[]>`
  select d.document_type, d.total_amount::text as total, d.external_document_id, o.external_document_id as original
  from public.fiscal_external_documents_sandbox d
  left join public.fiscal_external_documents_sandbox o on o.operation_id=d.original_operation_id
  where d.payment_id=${payment}::uuid order by d.document_type`;
const batch = (provider = new MockFiscalProvider()) => processFiscalSandboxBatch({
  store: createRpcFiscalWorkStore(postgresFiscalRpc(worker), { creditNotes: true }), registry: new FiscalProviderRegistry([provider]), workerId: "module-it",
});

test("a payment becomes one document and its reversal one credit note, through the real worker", { skip }, async () => {
  const payment = await pay(99.99);
  assert.equal((await batch()).outcomes.issued, 1);
  await sql`update public.pagamentos set status='voided', settled_at=null where id=${payment}::uuid`;
  assert.equal((await batch()).outcomes.issued, 1);
  assert.equal((await batch()).claimed, 0);
  const [invoice, note] = await documents(payment);
  assert.deepEqual([invoice.document_type, invoice.total, note.document_type, note.total, note.original],
    ["FR", "99.99", "NC", "99.99", invoice.external_document_id]);
});

test("a payment voided while the provider is unclear is credited once the document is confirmed", { skip }, async () => {
  const payment = await pay(50);
  const provider = new MockFiscalProvider();
  const issue = provider.issue.bind(provider);
  provider.issue = async (context, request) => { await issue(context, request); throw new Error("socket hang up"); };
  assert.equal((await batch(provider)).outcomes.unknown, 1);
  await sql`update public.pagamentos set status='voided', settled_at=null where id=${payment}::uuid`;
  assert.equal((await documents(payment)).length, 0);
  provider.issue = issue;
  await sql`update public.fiscal_operation_processing set next_attempt_at=now() where status='reconcile'`;
  assert.equal((await batch(provider)).outcomes.issued, 1);
  await batch(provider);
  assert.deepEqual((await documents(payment)).map(d => d.document_type), ["FR", "NC"]);
});

test("a provider that repeats a document number does not stop the batch", { skip }, async () => {
  const [first, second, third] = [await pay(10), await pay(20), await pay(30)];
  const provider = new MockFiscalProvider();
  const issue = provider.issue.bind(provider);
  provider.issue = async (context, request) => {
    const result = await issue(context, request);
    return result.status === "issued" && request.expectedTotal !== "30.00"
      ? { ...result, document: { ...result.document, documentNumber: "REPEATED/1" } } : result;
  };
  const summary = await batch(provider);
  assert.deepEqual([summary.claimed, summary.outcomes.issued, summary.outcomes.unknown], [3, 2, 1]);
  assert.equal((await documents(third)).length, 1);
  assert.equal((await documents(first)).length + (await documents(second)).length, 1);
  const [row] = await sql<{ code: string }[]>`select last_error_code as code from public.fiscal_operation_processing where status='reconcile'`;
  assert.equal(row.code, "PROVIDER_DOCUMENT_DUPLICATE");
});

test("installed adapters and the approved catalogue agree", { skip }, async () => {
  const rows = await sql<{ code: string; display_name: string; capabilities: string[] }[]>`
    select code, display_name, capabilities from public.fiscal_provider_plugs where state='sandbox' order by code`;
  const installed = createInstalledFiscalPlugs();
  assert.deepEqual(rows.map(r => r.code), installed.map(p => p.code).sort());
  for (const row of rows) {
    const plug = installed.find(p => p.code === row.code)!;
    assert.equal(row.display_name, plug.displayName);
    assert.deepEqual(row.capabilities.filter(c => !(plug.capabilities as readonly string[]).includes(c)), []);
  }
});

test("another provider works with one adapter and one catalogue row", { skip }, async () => {
  await sql`insert into public.fiscal_provider_plugs values('exemplo','Fornecedor Exemplo','sandbox','{issue,lookup,reconcile,pdf}')`;
  await sql`update public.fiscal_provider_connections set status='disabled' where empresa_id=${empresa}::uuid`;
  await sql`insert into public.fiscal_provider_connections(empresa_id,provider_code,environment,status) values(${empresa}::uuid,'exemplo','sandbox','active')`;
  const payment = await pay(75);
  const summary = await processFiscalSandboxBatch({
    store: createRpcFiscalWorkStore(postgresFiscalRpc(worker), { creditNotes: true }), workerId: "module-it",
    registry: new FiscalProviderRegistry([...createInstalledFiscalPlugs(), createExamplePlug()]),
  });
  assert.equal(summary.outcomes.issued, 1);
  const [row] = await sql<{ provider_name: string; simulated: boolean }[]>`
    select provider_name, simulated from public.fiscal_external_documents_sandbox where payment_id=${payment}::uuid`;
  assert.deepEqual({ ...row }, { provider_name: "Fornecedor Exemplo", simulated: true });
});
