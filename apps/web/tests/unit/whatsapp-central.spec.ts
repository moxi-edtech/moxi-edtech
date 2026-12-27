import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CENTRAL_COPY, CENTRAL_DATA_API_VERSION, CENTRAL_GRAPH_API_VERSION,
  centralIdempotencyKey, formatCentralPlans, isCentralEntryIntent,
  isCentralServiceEnabled, isWhatsappCentralReady, parseDemoInput,
  parseSuporteInput, routeCentralPayload,
} from "../../src/lib/server/whatsapp-central";

const READY = {
  WHATSAPP_CENTRAL_ENABLED: "true", WHATSAPP_CLOUD_ENABLED: "true",
  WHATSAPP_CLOUD_TOKEN: "token-fixture", WHATSAPP_CLOUD_PHONE_NUMBER_ID: "123",
  WHATSAPP_CENTRAL_FLOW_ID: "456", WHATSAPP_META_APP_SECRET: "a".repeat(32),
  WHATSAPP_WEBHOOK_VERIFY_TOKEN: "b".repeat(32),
  WHATSAPP_FLOW_PRIVATE_KEY_PEM: "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----",
};

test("fail-closed: master e cada servico sao opt-in separados", () => {
  assert.equal(isWhatsappCentralReady(READY), true);
  for (const k of Object.keys(READY)) {
    assert.equal(isWhatsappCentralReady({ ...READY, [k]: "" }), false, k);
  }
  // Master ligado nao liga servicos.
  assert.equal(isCentralServiceEnabled("suporte", READY), false);
  assert.equal(isCentralServiceEnabled("suporte",
    { ...READY, WHATSAPP_CENTRAL_SUPORTE_ENABLED: "true" }), true);
  assert.equal(isCentralServiceEnabled("planos",
    { ...READY, WHATSAPP_CENTRAL_SUPORTE_ENABLED: "true" }), false);
  assert.equal(isCentralServiceEnabled("suporte",
    { ...READY, WHATSAPP_CENTRAL_ENABLED: "false", WHATSAPP_CENTRAL_SUPORTE_ENABLED: "true" }), false);
});

test("entrada Central nao rouba o reset nem texto livre", () => {
  for (const t of ["ajuda", "Atendimento", "menu", "olá", "Bom dia!"]) {
    assert.equal(isCentralEntryIntent(t), true, t);
  }
  for (const t of ["senha", "esqueci a senha", "quero falar", "", null]) {
    assert.equal(isCentralEntryIntent(t as any), false, String(t));
  }
});

test("router allowlist versionado: 4.0 central, resto recusado", () => {
  assert.deepEqual(routeCentralPayload({ version: "4.0", action: "ping" }), { kind: "ping" });
  assert.deepEqual(routeCentralPayload({ version: "4.0", action: "INIT" }), { kind: "home" });
  assert.deepEqual(
    routeCentralPayload({ version: "4.0", action: "data_exchange", screen: "HOME", data: { servico: "suporte" } }),
    { kind: "select_service", service: "suporte" });
  assert.deepEqual(
    routeCentralPayload({ version: "4.0", action: "data_exchange", screen: "SUPORTE", data: {} }),
    { kind: "submit", service: "suporte" });
  // Reset (3.0) nao entra no router Central; versoes/ecras/servicos inventados recusados.
  for (const p of [
    { version: "3.0", action: "INIT" },
    { version: "4.0", action: "data_exchange", screen: "HOME", data: { servico: "propinas" } },
    { version: "4.0", action: "data_exchange", screen: "ADMIN", data: {} },
    { version: "4.0", action: "apagar" },
    null,
  ]) assert.deepEqual(routeCentralPayload(p as any), { kind: "reject" });
  assert.equal(CENTRAL_DATA_API_VERSION, "4.0");
});

test("validacao de formularios: allowlists e minimos, sem credenciais", () => {
  assert.ok(parseSuporteInput({ categoria: "erro_plataforma", descricao: "x".repeat(20), nome: "Ana", escola: "Escola A" }));
  assert.equal(parseSuporteInput({ categoria: "pagamentos", descricao: "x".repeat(20), nome: "Ana", escola: "Escola A" }), null);
  assert.equal(parseSuporteInput({ categoria: "outro", descricao: "curta", nome: "Ana", escola: "Escola A" }), null);
  assert.ok(parseDemoInput({ nome: "Ana", escola: "Escola A", email: "ana@escola.ao", alunos_faixa: "301_600", horario: "manha" }));
  assert.equal(parseDemoInput({ nome: "Ana", escola: "Escola A", email: "sem-email", alunos_faixa: "301_600" }), null);
});

test("planos vem do SSOT em runtime; sem dados validos, fallback generico", () => {
  const txt = formatCentralPlans([
    { plan: "essencial", price_mensal_kz: 80000, max_alunos: 600, trial_days: 7 },
    { plan: "premium", price_mensal_kz: 0, max_alunos: null, trial_days: 14 },
  ]);
  assert.match(txt ?? "", /Essencial: 80\.000 Kz\/mês · até 600 alunos · 7 dias de teste/);
  assert.match(txt ?? "", /Premium: preço sob consulta/);
  assert.equal(formatCentralPlans([]), null);
  assert.equal(formatCentralPlans(null), null);
  assert.equal(formatCentralPlans([{ plan: "inventado", price_mensal_kz: 1 }]), null);
});

test("idempotencia estavel por sessao+servico, sem PII", () => {
  const a = centralIdempotencyKey("token-opaco-fixture", "suporte");
  assert.equal(a, centralIdempotencyKey("token-opaco-fixture", "suporte"));
  assert.notEqual(a, centralIdempotencyKey("token-opaco-fixture", "formacao"));
  assert.doesNotMatch(a, /token|933|@/);
});

test("copy honesta: sem humano imediato nem data confirmada", () => {
  assert.match(CENTRAL_COPY.humanoOk("HUM-000001"), /não é uma conversa imediata/);
  assert.match(CENTRAL_COPY.demoOk, /só fica confirmada depois/);
  assert.match(CENTRAL_COPY.formacaoOk("FOR-000001"), /nenhuma data fica confirmada automaticamente/);
  assert.match(CENTRAL_COPY.suporteOk("KLS-000001"), /KLS-000001/);
});

test("Flow JSON 7.3/4.0 estrutural, sem precos hardcoded nem operacoes escolares", () => {
  const raw = readFileSync(
    new URL("../../src/lib/whatsapp/klasse-central.flow.json", import.meta.url), "utf8");
  const flow = JSON.parse(raw);
  assert.equal(flow.version, "7.3");
  assert.equal(flow.data_api_version, "4.0");
  const ids = flow.screens.map((s: any) => s.id);
  assert.deepEqual(ids, ["HOME", "SUPORTE", "PLANOS", "DEMO", "FORMACAO", "HUMANO", "DONE"]);
  for (const [from, tos] of Object.entries(flow.routing_model)) {
    assert.ok(ids.includes(from), from);
    for (const to of tos as string[]) assert.ok(ids.includes(to), to);
  }
  const home = JSON.stringify(flow.screens[0]);
  for (const label of ["Recuperar acesso", "Suporte técnico", "Formação e onboarding",
    "Planos e subscrições", "Solicitar demonstração", "Falar com a nossa equipa"]) {
    assert.ok(home.includes(label), label);
  }
  // Guardas: sem campo de senha, sem precos, sem operacoes da escola.
  assert.doesNotMatch(raw, /password|TextInput[^}]*senha/i);
  assert.doesNotMatch(raw, /\b\d{2,3}[.\s]\d{3}\b|\bKz\b|kwanza/i);
  assert.doesNotMatch(raw, /propina|pauta|matr[ií]cula|assiduidade|\bnotas\b/i);
  // Planos sao dinamicos (${data.planos}), nunca texto fixo de catalogo.
  assert.match(raw, /\$\{data\.planos\}/);
});

test("Graph API da Central e corrente, nao a v21 da #920", () => {
  assert.notEqual(CENTRAL_GRAPH_API_VERSION, "v21.0");
  assert.match(CENTRAL_GRAPH_API_VERSION, /^v2[5-9]\.0$/);
});


test("rótulos de campos da Central cabem no telemóvel (Meta, máximo 20 caracteres)", () => {
 const flow=JSON.parse(readFileSync(new URL("../../src/lib/whatsapp/klasse-central.flow.json",import.meta.url),"utf8"));
 const walk=(node: any)=>{ if(!node||typeof node!=="object")return;
   if(["TextInput","TextArea","Dropdown"].includes(node.type)) assert.ok(typeof node.label==="string"&&node.label.length<=20,
     `${node.name}: ${node.label}`);
   Object.values(node).forEach(walk);
 }; walk(flow);
 assert.equal(flow.screens[0].layout.children.find((c:any)=>c.name==="servico")["data-source"].find((s:any)=>s.id==="planos").title,"Planos e informações");
});
