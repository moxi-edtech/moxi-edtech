import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import postgres from "postgres";
import { buildSaleRequest, emptySale, saleTotal } from "../../src/lib/financeiro/venda-item";
import { canReleaseRejectedCheckout } from "../../src/lib/financeiro/checkout-recovery";

// The real HTTP handlers write into a disposable PostgreSQL 17 (fiscal_module_pg17_run.sh
// --prepare-only) through the published payment functions. Only the session, the academic
// calendar, the audit log and the receipt decoration are replaced. Never a hosted database.
const url = process.env.FISCAL_MODULE_PG_URL;
const skip = url ? false : "FISCAL_MODULE_PG_URL not set (runs in the Fiscal Provider PG17 workflow)";
const id = (prefix: string, n: number) => `${prefix}000000-0000-4000-8000-${String(n).padStart(8, "0")}00e1`;
const school = id("10", 0), company = id("20", 0), student = id("30", 0), enrolment = id("40", 0), year = id("41", 0), staff = id("00", 0), teacher = id("00", 1);
const uniform = id("70", 1), transport = id("70", 2), confirmation = id("70", 3), shirt = id("73", 1);
const documents = ["DOC_BOLETIM_TRIMESTRAL", "DOC_CERTIFICADO_HABILITACOES", "DOC_DECLARACAO_NOTAS", "DOC_DECLARACAO_FREQUENCIA", "DOC_HISTORICO_ESCOLAR"];

type Handler = (request: Request) => Promise<Response>;
type Processor = (post: Handler, request: Request, key: string, payload: unknown) => Promise<{ kind: string }>;
let sql: postgres.Sql, session: postgres.Sql, folder = "";
let routes: { counter: Handler; payment: Handler; sale: Handler; reenrol: Processor };
const state = { user: staff, school, year, db: null as unknown, saleProbeUnavailable:false, saleRpcMissing:false, saleRpcCalls:0 };

/** The few PostgREST calls the handlers make, executed as the signed-in user. */
function client(db: postgres.Sql) {
  const run = async (text: string, params: unknown[]) => {
    try {
      await db`select set_config('request.jwt.claim.sub',${state.user},false)`;
      return { data: [...await db.unsafe(text, params as never[])], error: null };
    } catch (e) {
      const error = e as { message: string; code?: string };
      return { data: null, error: { message: error.message, code: error.code } };
    }
  };
  return {
    auth: { getUser: async () => ({ data: { user: state.user ? { id: state.user } : null } }) },
    async rpc(name: string, args: Record<string, unknown>) {
      if(name==="registrar_venda_avulsa") {
        state.saleRpcCalls++;
        if(state.saleRpcMissing) return {data:null,error:{code:"PGRST202",message:"function not in schema cache"}};
      }
      const entries = Object.entries(args).filter(([, value]) => value !== undefined);
      const list = entries.map(([key, value], i) => `${key}=>$${i + 1}${value !== null && typeof value === "object" ? "::text::jsonb" : ""}`);
      const result = await run(`select to_jsonb(r) as r from public.${name}(${list.join(",")}) r`,
        entries.map(([, value]) => value !== null && typeof value === "object" ? JSON.stringify(value) : value));
      return { data: (result.data?.[0] as { r: unknown } | undefined)?.r ?? null, error: result.error };
    },
    from(table: string) {
      const where: string[] = [], params: unknown[] = [];
      let saleProbe=false;
      const add = (test: (n: number) => string, value: unknown) => { params.push(value); where.push(test(params.length)); return query; };
      const rows = () => run(`select * from public.${table} where ${where.join(" and ")} limit 2`, params);
      const query = {
        select: (fields?:string, opts?:{head?:boolean}) => {
          saleProbe=table==="financeiro_lancamentos" && fields==="item_id,quantidade,idempotency_key" && opts?.head===true;
          return query;
        }, limit: () => query, order: () => query,
        // Simulate a real PostgREST HEAD on the installed schema; no financial rows returned.
        then: (resolveResult:(value:unknown)=>unknown, rejectResult:(error:unknown)=>unknown) => {
          const response = saleProbe
            ? state.saleProbeUnavailable
              ? Promise.resolve({ data:null, error:{code:"42703",message:"column item_id does not exist"} })
              : run("select item_id,quantidade,idempotency_key from public.financeiro_lancamentos where "+where.join(" and ")+" limit 0",params)
            : rows();
          return response.then(resolveResult,rejectResult);
        },
        eq: (key: string, value: unknown) => add(n => `${key}=$${n}`, value),
        neq: (key: string, value: unknown) => add(n => `${key}<>$${n}`, value),
        contains: (key: string, value: unknown) => add(n => `${key}@>$${n}::text::jsonb`, JSON.stringify(value)),
        maybeSingle: async () => { const r = await rows(); return { data: r.data?.[0] ?? null, error: r.error }; },
      };
      return query;
    },
  };
}

const src = fileURLToPath(new URL("../../src/", import.meta.url));
const stubs: Record<string, string> = {
  "server-only": "",
  "next/server": "export const NextResponse={json:(b,i)=>Response.json(b,i)};",
  "@/lib/supabaseServer": "export const supabaseServerTyped=async()=>globalThis.__sources.db;",
  "@/lib/tenant/resolveEscolaIdForUser": "export const resolveEscolaIdForUser=async()=>globalThis.__sources.school;",
  "@/lib/authz": `export const requireRoleInSchool=async({supabase,escolaId,roles})=>{const r=await supabase.rpc('user_has_role_in_school',{p_escola:escolaId,p_roles:'{'+roles.join(',')+'}'});
    return r.data===true?{error:null}:{error:Response.json({ok:false,error:'Sem permissão'},{status:403})}};`,
  "@/lib/academic-year/context": "export class AcademicYearContextError extends Error{} export const resolveAcademicYearContext=async()=>({anoLetivoId:globalThis.__sources.year});",
  "@/lib/audit": "export const recordAuditServer=async()=>{};",
  "@/lib/financeiro/enrichOperationalReceiptSnapshot": "export const enrichOperationalReceiptSnapshot=async()=>{};",
};
async function bundle(file: string) {
  const local = createRequire(import.meta.url);
  const { build } = createRequire(local.resolve("tsx"))("esbuild");
  const outfile = join(folder, file.replace(/\W/g, "_") + ".mjs");
  await build({ entryPoints: [resolve(src, file)], outfile, bundle: true, platform: "node", format: "esm", logLevel: "silent",
    tsconfig: resolve(src, "../tsconfig.json"), plugins: [{ name: "boundaries", setup(b: any) {
      b.onResolve({ filter: /.*/ }, (a: { path: string }) => a.path in stubs ? { path: a.path, namespace: "stub" } : undefined);
      b.onLoad({ filter: /.*/, namespace: "stub" }, (a: { path: string }) => ({ contents: stubs[a.path] }));
    } }] });
  return import(pathToFileURL(outfile).href);
}

before(async () => {
  if (!url) return;
  sql = postgres(url, { max: 1, onnotice: () => {} });
  session = postgres(url, { max: 1, onnotice: () => {}, connection: { role: "authenticated" } });
  state.db = client(session);
  (globalThis as { __sources?: unknown }).__sources = state;
  await sql`insert into public.escolas values(${school}::uuid)`;
  await sql`insert into public.test_roles values(${staff}::uuid,${school}::uuid,'secretaria',null),(${teacher}::uuid,${school}::uuid,'professor',null)`;
  await sql`insert into public.fiscal_empresas(id,nome,nif,status) values(${company}::uuid,'Empresa E','500000019','active')`;
  await sql`insert into public.fiscal_escola_bindings(escola_id,empresa_id,is_primary,effective_from) values(${school}::uuid,${company}::uuid,true,current_date-9)`;
  await sql`insert into public.fiscal_provider_connections(empresa_id,provider_code,environment,status) values(${company}::uuid,'mock','sandbox','active')`;
  // Subscribed, no tax rule: every payment is held with the service that was identified.
  await sql`insert into public.fiscal_school_entitlements_sandbox(escola_id,status,contract_reference,valid_from,updated_by) values(${school}::uuid,'active','CTR-E',current_date-1,${staff}::uuid)`;
  await sql`insert into public.alunos values(${student}::uuid,${school}::uuid,null,null)`;
  await sql`insert into public.matriculas(id,escola_id,aluno_id,ano_letivo,session_id) values(${enrolment}::uuid,${school}::uuid,${student}::uuid,2027,${year}::uuid)`;
  await sql`insert into public.anos_letivos values(${year}::uuid,${school}::uuid,2027,true,'2027-01-01')`;
  await sql`insert into public.mensalidades(id,escola_id,aluno_id,matricula_id,ano_letivo,ano_referencia,mes_referencia,data_vencimento,valor,valor_previsto)
    select ('600000'||lpad(i::text,2,'0')||'-0000-4000-8000-0000000000e1')::uuid,${school}::uuid,${student}::uuid,${enrolment}::uuid,'2027',2027,i,make_date(2027,i,5),15000,15000 from generate_series(1,2) i`;
  await sql`insert into public.servicos_escola(id,escola_id,codigo,nome,valor_base) values(${uniform}::uuid,${school}::uuid,'SERV_UNIFORME','Uniforme',8000),
    (${transport}::uuid,${school}::uuid,'SERV_TRANSPORTE_ESCOLAR','Transporte',4000),(${confirmation}::uuid,${school}::uuid,'SERV_REMATRICULA','Confirmação',3000)`;
  await sql`insert into public.financeiro_itens(id,escola_id,nome,categoria,preco,controla_estoque,estoque_atual) values(${shirt}::uuid,${school}::uuid,'Camisola','uniforme',57.5,true,9)`;
  folder = await mkdtemp(join(tmpdir(), "fiscal-sources-"));
  const [counter, payment, sale, reenrol] = await Promise.all(["app/api/secretaria/pagamentos/processar/route.ts", "app/api/secretaria/balcao/pagamentos/route.ts",
    "app/api/financeiro/itens/venda/route.ts", "lib/rematricula/process-payment.ts"].map(bundle));
  routes = { counter: counter.POST, payment: payment.POST, sale: sale.POST, reenrol: reenrol.processRematriculaPayment };
});
after(async () => { await Promise.all([sql?.end(), session?.end(), folder && rm(folder, { recursive: true, force: true })]); });

const post = (key: string, body: unknown) => new Request("https://app.example.invalid/api", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(body) });
/** What the fiscal module recorded for the payments of one checkout, in cart order. */
const identified = async (key: string) => (await sql<{ service: string }[]>`
  select coalesce(h.service_key,h.reason,'-') as service from public.pagamentos p left join public.fiscal_held_payments_sandbox h on h.payment_id=p.id and h.closed_at is null
  where p.escola_id=${school}::uuid and (p.meta->>'idempotency_key'=${key} or p.meta->>'batch_idempotency_key'=${key} or p.meta->>'idempotency_key'=${key + ":0"}) order by (p.meta->>'batch_index')::int nulls first`).map(r => r.service);
const cart = (itens: unknown[], extra = {}) => ({ escola_id: school, aluno_id: student, matricula_id: enrolment, ano_letivo_id: year, metodo_pagamento: "cash", detalhes: {}, itens, ...extra });
const service = (serviceId: string, preco: number, nome = "Texto do ecrã") => ({ id: serviceId, tipo: "servico", nome, preco });

test("counter: one service, then tuition and services in one cart", { skip }, async () => {
  const one = await routes.counter(post("counter-one", cart([service(uniform, 8000)])));
  assert.equal(one.status, 200, await one.clone().text());
  assert.deepEqual(await identified("counter-one"), ["servico:SERV_UNIFORME"]);
  const many = await routes.counter(post("counter-many", cart([service(transport, 4000), { id: "60000001-0000-4000-8000-0000000000e1", tipo: "mensalidade", nome: "Propina", preco: 15000 }, service(uniform, 8000)])));
  assert.equal(many.status, 200, await many.clone().text());
  assert.deepEqual((await identified("counter-many")).sort(), ["propina", "servico:SERV_TRANSPORTE_ESCOLAR", "servico:SERV_UNIFORME"]);
});

test("re-enrolment: items that share one request keep their own service", { skip }, async () => {
  await sql`insert into public.servico_pedidos(id,escola_id,aluno_id,matricula_id,servico_escola_id,status,servico_codigo,servico_nome,valor_cobrado)
    values(${id("71", 9)}::uuid,${school}::uuid,${student}::uuid,${enrolment}::uuid,${confirmation}::uuid,'pending_payment','SERV_REMATRICULA','Confirmação',3000)`;
  const result = await routes.reenrol(routes.counter, post("x", {}), "reenrol-key", cart([service(transport, 4000), service(confirmation, 3000)], { pedido_id: id("71", 9), origem: "rematricula_balcao" }));
  assert.equal(result.kind, "accepted");
  const rows = await sql<{ service: string }[]>`select h.service_key as service from public.pagamentos p join public.fiscal_held_payments_sandbox h on h.payment_id=p.id where p.meta->>'pedido_id'=${id("71", 9)} order by 1`;
  assert.deepEqual(rows.map(r => r.service), ["servico:SERV_REMATRICULA", "servico:SERV_TRANSPORTE_ESCOLAR"]);
});

test("paid documents at the counter: report card, certificate, statements, transcript", { skip }, async () => {
  for (const [i, code] of documents.entries()) {
    const [svc, request, intent] = [id("70", 10 + i), id("71", 10 + i), id("72", 10 + i)];
    await sql`insert into public.servicos_escola(id,escola_id,codigo,nome,valor_base) values(${svc}::uuid,${school}::uuid,${code},${code},1000)`;
    await sql`insert into public.servico_pedidos(id,escola_id,aluno_id,matricula_id,servico_escola_id,status,servico_codigo,servico_nome,valor_cobrado,contexto)
      values(${request}::uuid,${school}::uuid,${student}::uuid,${enrolment}::uuid,${svc}::uuid,'pending_payment',${code},${code},1000,'{"origem":"documentos_emissao_individual"}')`;
    await sql`insert into public.pagamento_intents(id,escola_id,aluno_id,servico_pedido_id,amount,method,status) values(${intent}::uuid,${school}::uuid,${student}::uuid,${request}::uuid,1000,'cash','draft')`;
    const response = await routes.payment(post(`document-${i}`, { aluno_id: student, ano_letivo_id: year, mensalidade_id: null, valor: 1000, metodo: "cash", reference: null, evidence_url: null, gateway_ref: null,
      meta: { origem: "documentos_emissao_individual", pedido_id: request, pagamento_intent_id: intent, servico_codigo: code } }));
    assert.equal(response.status, 200, await response.clone().text());
    const paid = await sql<{ service: string }[]>`select h.service_key as service from public.pagamentos p join public.fiscal_held_payments_sandbox h on h.payment_id=p.id where p.pagamento_intent_id=${intent}::uuid`;
    assert.deepEqual(paid.map(r => r.service), [`servico:${code}`], "one payment, one service");
  }
});

test("item sale: ordinary migrated schema cannot call either writer; stale schema cache is safe", { skip }, async () => {
  const body=buildSaleRequest(student,{id:shirt,preco:57.5},{...emptySale,item_id:shirt})!;
  const baseline=state.saleRpcCalls;
  const key="aaaa0000-0000-4000-8000-000000000001";
  try {
    state.saleProbeUnavailable=true;
    const old=await routes.sale(post(key,body));
    assert.equal(old.status,503);
    const oldBody=await old.json();
    assert.equal(oldBody.code,"SALE_CONTRACT_NOT_READY");
    assert.equal(canReleaseRejectedCheckout({key,attempts:1},503,oldBody),true);
    assert.equal(state.saleRpcCalls,baseline,"no sale RPC before migration");
    state.saleProbeUnavailable=false;state.saleRpcMissing=true;
    const stale=await routes.sale(post(key,body));
    assert.equal(stale.status,503);
    assert.equal((await stale.json()).code,"SALE_CONTRACT_NOT_READY");
    assert.equal(state.saleRpcCalls,baseline+1,"no legacy RPC fallback");
    assert.equal(Number((await sql`select estoque_atual from public.financeiro_itens where id=${shirt}::uuid`)[0].estoque_atual),9);
    assert.equal(Number((await sql`select count(*) as n from public.pagamentos where escola_id=${school}::uuid and meta->>'origem'='venda_avulsa'`)[0].n),0);
  } finally { state.saleProbeUnavailable=false;state.saleRpcMissing=false; }
});

test("item sale: the screen's request becomes one payment identified by the catalogue item", { skip }, async () => {
  const item = { id: shirt, preco: "57.50" };
  const body = buildSaleRequest(student, item, { ...emptySale, item_id: shirt, quantidade: "2", desconto: "5.5" });
  assert.equal(body?.total_esperado, 109.5);
  const first = await routes.sale(post("sale-key-1", body));
  const { result } = await first.json();
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "private, no-store");
  assert.deepEqual([result.pagamento_status, result.estoque_atual, result.total, result.replayed], ["settled", 7, "109.50", false]);
  const replay = await (await routes.sale(post("sale-key-1", body))).json();
  assert.deepEqual([replay.result.pagamento_id, replay.result.estoque_atual, replay.result.replayed], [result.pagamento_id, 7, true]);
  assert.deepEqual(await identified("venda:sale-key-1"), [`artigo:${shirt}`]);
});

test("item sale: refusals leave stock and money untouched", { skip }, async () => {
  const body = buildSaleRequest(student, { id: shirt, preco: 57.5 }, { ...emptySale, item_id: shirt })!;
  const status = async (key: string, value: unknown) => (await routes.sale(post(key, value))).status;
  assert.equal(await status("short", body), 400);
  assert.equal(await status("sale-key-2", { ...body, total_esperado: 1 }), 409);
  assert.equal(await status("sale-key-2", { ...body, quantidade: 99, total_esperado: 99 * 57.5 }), 409);
  assert.equal(await status("sale-key-2", { ...body, metodo: "tpa" }), 400);
  assert.equal(await status("sale-key-2", { ...body, valor_unitario: 1 }), 400);
  assert.equal(await status("sale-key-1", body), 409);
  state.user = teacher;
  assert.equal(await status("sale-key-2", body), 403);
  state.user = "";
  assert.equal(await status("sale-key-2", body), 401);
  state.user = staff;
  const [left] = await sql`select (select estoque_atual from public.financeiro_itens where id=${shirt}::uuid) as stock,(select count(*)::int from public.pagamentos where escola_id=${school}::uuid and meta->>'origem'='venda_avulsa') as payments`;
  assert.deepEqual({ ...left }, { stock: 7, payments: 1 });
});

test("sale total shown to the operator", () => {
  const item = { id: shirt, preco: 0.1 };
  assert.equal(saleTotal(item, { ...emptySale, quantidade: "3" }), 0.3);
  for (const bad of [{ quantidade: "0" }, { quantidade: "1.5" }, { quantidade: "" }, { desconto: "0.1" }, { desconto: "-1" }]) assert.equal(saleTotal(item, { ...emptySale, ...bad }), null);
  assert.equal(saleTotal(null, emptySale), null);
});

test("fiscal checkout: rejected acquirer and invalid cart can be corrected without retaining the rejected key", { skip }, async () => {
  const old=process.env.FISCAL_ACQUIRER_SANDBOX;
  process.env.FISCAL_ACQUIRER_SANDBOX="1";
  const good={source:"manual",declaration:{kind:"person",role:"sponsor",name:"Adquirente QA",nif:"123456789LA123"},saveDefault:false};
  const bad={source:"existing",acquirerId:"33333333-0000-4000-8000-000000000099",role:"sponsor",saveDefault:false};
  const first="aaaa0000-0000-4000-8000-000000000011", fixed="aaaa0000-0000-4000-8000-000000000012";
  const batch="aaaa0000-0000-4000-8000-000000000013", fixedBatch="aaaa0000-0000-4000-8000-000000000014";
  const outside="aaaa0000-0000-4000-8000-000000000015";
  const withFiscal=(key:string,selection:unknown,itens:unknown[])=>cart(itens,{fiscal_checkout:{checkoutKey:key,selection}});
  const count=async(key:string)=>{
    const [r]=await sql`select (select count(*) from public.pagamentos where escola_id=${school}::uuid and (idempotency_key=${key+':0'} or idempotency_key=${key+':1'} or idempotency_key=${key})) as payments,
      (select count(*) from public.fiscal_acquirer_intents_sandbox where escola_id=${school}::uuid and checkout_key=${key}::uuid) as intents`;
    return [Number(r.payments),Number(r.intents)];
  };
  try {
    const rejected=await routes.counter(post(first,withFiscal(first,bad,[service(uniform,8000)])));
    const rejection=await rejected.json();
    assert.equal(rejected.status,403,JSON.stringify(rejection));
    assert.equal(canReleaseRejectedCheckout({key:first,attempts:1},403,rejection),true);
    assert.equal(canReleaseRejectedCheckout({key:first,attempts:2},403,rejection),false);
    assert.deepEqual(await count(first),[0,0]);
    const accepted=await routes.counter(post(fixed,withFiscal(fixed,good,[service(uniform,8000)])));
    assert.equal(accepted.status,200,await accepted.clone().text());
    assert.deepEqual(await count(fixed),[1,1]);
    const replay=await routes.counter(post(fixed,withFiscal(fixed,good,[service(uniform,8000)])));
    assert.equal(replay.status,200,await replay.clone().text());
    assert.deepEqual(await count(fixed),[1,1]);
    const wrong=await routes.counter(post(fixed,withFiscal(fixed,{...good,declaration:{...good.declaration,name:"Outro Adquirente"}},[service(uniform,8000)])));
    assert.equal(wrong.status,409);
    assert.equal(canReleaseRejectedCheckout({key:fixed,attempts:1},409,await wrong.json()),false);
    // Only the synthetic school/year is narrowed; the next month is explicitly rejected.
    await sql`update public.anos_letivos set data_fim='2027-01-31' where id=${year}::uuid`;
    try {
      const month=await routes.counter(post(outside,withFiscal(outside,good,[{id:"60000002-0000-4000-8000-0000000000e1",tipo:"mensalidade",preco:15000}])));
      const monthBody=await month.json();
      assert.equal(monthBody.code,"MONTH_OUTSIDE_ACADEMIC_YEAR",JSON.stringify(monthBody));
      assert.equal(canReleaseRejectedCheckout({key:outside,attempts:1},409,monthBody),true);
      assert.deepEqual(await count(outside),[0,0]);
    } finally { await sql`update public.anos_letivos set data_fim=null where id=${year}::uuid`; }
    const invalid=await routes.counter(post(batch,withFiscal(batch,good,[service(transport,4000),{id:"60000099-0000-4000-8000-0000000000e1",tipo:"mensalidade",preco:15000}])));
    const invalidBody=await invalid.json();
    assert.equal(invalidBody.code,"ACADEMIC_ENTITY_NOT_FOUND",JSON.stringify(invalidBody));
    assert.equal(canReleaseRejectedCheckout({key:batch,attempts:1},invalid.status,invalidBody),true);
    assert.deepEqual(await count(batch),[0,0]);
    const valid=await routes.counter(post(fixedBatch,withFiscal(fixedBatch,good,[service(transport,4000),service(uniform,8000)])));
    assert.equal(valid.status,200,await valid.clone().text());
    assert.deepEqual(await count(fixedBatch),[2,1]);
  } finally {
    if(old===undefined) delete process.env.FISCAL_ACQUIRER_SANDBOX;else process.env.FISCAL_ACQUIRER_SANDBOX=old;
  }
});
