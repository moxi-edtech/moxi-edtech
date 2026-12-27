import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CENTRAL_COPY, CENTRAL_DATA_API_VERSION, CENTRAL_GRAPH_API_VERSION,
  centralIdempotencyKey, centralPublicPlanDetails, centralQuoteDetails, isCentralAgendaEnabled, centralAgendaOptions, parseCentralAgendaSlot, isCentralExtraEnabled, centralTicketStatus, centralOnboardingStatus, parseCentralReference, parseCentralTrackingCode, isCentralEntryIntent,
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

test("planos públicos: catálogo partilhado, três planos, anual e fiscal", () => {
  const details = centralPublicPlanDetails();
  assert.match(details.essencial, /80\.000 Kz\/mês · 800\.000 Kz\/ano/);
  assert.match(details.profissional, /140\.000 Kz\/mês · 1\.400\.000 Kz\/ano/);
  assert.match(details.premium, /90 Kz\/mês por aluno adicional/);
  assert.match(details.premium, /2\.000 alunos = 185\.000 Kz\/mês/);
  assert.match(details.fiscal, /\+10\.000 Kz\/mês em qualquer plano/);
  assert.match(details.fiscal, /A equipa confirma a activação/);
  assert.match(details.fiscal, /Essencial com fiscal: 90\.000 Kz\/mês/);
  assert.match(details.fiscal, /Profissional: 150\.000 Kz\/mês/);
  assert.doesNotMatch(JSON.stringify(details), /sob consulta/i);
  const flow = JSON.parse(readFileSync(new URL("../../src/lib/whatsapp/klasse-central.flow.json", import.meta.url), "utf8"));
  const examples = flow.screens.find((screen: any) => screen.id === "PLANOS").data;
  for (const [key, value] of Object.entries(details)) assert.equal(examples[key].__example__, value);

});

test("primeiros passos reutilizam formação e contacto, sem inserir escola", () => {
  assert.deepEqual(routeCentralPayload({version:"4.0",action:"data_exchange",screen:"HOME",data:{servico:"formacao"}}), {kind:"select_service",service:"formacao"});
  assert.deepEqual(routeCentralPayload({version:"4.0",action:"data_exchange",screen:"PRIMEIROS_PASSOS",data:{proximo:"formacao"}}), {kind:"primeiros_passos_next",service:"formacao"});
  assert.deepEqual(routeCentralPayload({version:"4.0",action:"data_exchange",screen:"PRIMEIROS_PASSOS",data:{proximo:"humano"}}), {kind:"primeiros_passos_next",service:"humano"});
  assert.deepEqual(routeCentralPayload({version:"4.0",action:"data_exchange",screen:"PRIMEIROS_PASSOS",data:{proximo:"criar_escola"}}), {kind:"reject"});
});

test("idempotencia estavel por sessao+servico, sem PII", () => {
  const a = centralIdempotencyKey("token-opaco-fixture", "suporte");
  assert.equal(a, centralIdempotencyKey("token-opaco-fixture", "suporte"));
  assert.notEqual(a, centralIdempotencyKey("token-opaco-fixture", "formacao"));
  assert.doesNotMatch(a, /token|933|@/);
});

test("copy honesta: sem humano imediato nem data confirmada", () => {
  assert.match(CENTRAL_COPY.humanoOk("HUM-000001"), /A equipa responde por aqui/);
  assert.match(CENTRAL_COPY.demoOk, /contactar-te para combinar a demonstração/);
  assert.match(CENTRAL_COPY.formacaoOk("FOR-000001"), /Vamos combinar a formação contigo/);
  assert.match(CENTRAL_COPY.suporteOk("KLS-000001"), /KLS-000001/);
});

test("Flow JSON 7.3/4.0 estrutural, sem precos hardcoded nem operacoes escolares", () => {
  const raw = readFileSync(
    new URL("../../src/lib/whatsapp/klasse-central.flow.json", import.meta.url), "utf8");
  const flow = JSON.parse(raw);
  assert.equal(flow.version, "7.3");
  assert.equal(flow.data_api_version, "4.0");
  const ids = flow.screens.map((s: any) => s.id);
  assert.deepEqual(ids, ["HOME", "SUPORTE", "PLANOS", "SIMULAR", "SIMULACAO", "PRIMEIROS_PASSOS", "DEMO", "FORMACAO", "HUMANO", "PEDIDO", "PEDIDO_ESTADO", "PEDIDO_AVALIAR", "ADESAO", "ADESAO_ESTADO", "DONE"]);
  for (const [from, tos] of Object.entries(flow.routing_model)) {
    assert.ok(ids.includes(from), from);
    for (const to of tos as string[]) assert.ok(ids.includes(to), to);
  }
  const home = JSON.stringify(flow.screens[0]);
  for (const label of ["Recuperar acesso", "Apoio ao cliente", "Primeiros passos",
    "Planos e informações", "Pedir demonstração", "Falar com a equipa"]) {
    assert.ok(home.includes(label), label);
  }
  // Guardas: sem campo de senha, sem precos, sem operacoes da escola.
  assert.doesNotMatch(raw, /password|TextInput[^}]*senha/i);
  // Preços no JSON apenas como amostras de pré-visualização, verificadas
  // contra a fonte partilhada. Em runtime o servidor preenche todos os campos.
  const plans=flow.screens.find((screen:any)=>screen.id==="PLANOS");
  const details=centralPublicPlanDetails();
  for (const [key,example] of Object.entries(details)) {
    assert.equal(plans.data[key].__example__,example,key);
    assert.ok(plans.layout.children.some((c:any)=>c.text==="$"+"{data."+key+"}"),key);
  }
  const withoutExamples=JSON.stringify(flow, (k,v)=>k==="__example__"?undefined:v);
  assert.doesNotMatch(withoutExamples, /\b\d{2,3}[.\s]\d{3}\b|\bKz\b|kwanza/i);
  const first=flow.screens.find((screen:any)=>screen.id==="PRIMEIROS_PASSOS");
  const urls=first.layout.children.filter((c:any)=>c.type==="EmbeddedLink").map((c:any)=>c["on-click-action"].url);
  assert.deepEqual(urls,["https://app.klasse.ao/onboarding","https://app.klasse.ao/login"]);
  assert.ok(!first.layout.children.some((c:any)=>["TextInput","TextArea","DocumentPicker"].includes(c.type)));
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

test("palavras do cliente abrem atendimento sem colidir com pagamento ou recuperação", () => {
  for (const term of ["Planos", "Preços", "Facturação electrónica", "Fiscal", "Primeiros passos", "Adesão", "Apoio ao cliente", "Formação", "Demonstração", "Falar com a equipa"]) assert.equal(isCentralEntryIntent(term), true, term);
  for (const term of ["senha", "recuperar acesso", "mensalidade", "pagar mensalidade", "propina"]) assert.equal(isCentralEntryIntent(term), false, term);
});

test("simulador público: preço do catálogo, capacidade e fiscal",()=>{
  assert.equal(centralQuoteDetails({plano:"essencial",alunos:"600",periodo:"mensal",fiscal:"sim"}).valor,"90.000 Kz/mês");
  assert.equal(centralQuoteDetails({plano:"essencial",alunos:"600",periodo:"anual",fiscal:"sim"}).valor,"920.000 Kz/ano");
  assert.match(centralQuoteDetails({plano:"essencial",alunos:"600",periodo:"mensal",fiscal:"sim"}).detalhes,/A equipa confirma a activação/);
  assert.doesNotMatch(centralQuoteDetails({plano:"essencial",alunos:"600",periodo:"mensal",fiscal:"nao"}).detalhes,/confirma a activação/);
  const upgrade=centralQuoteDetails({plano:"essencial",alunos:"601",periodo:"mensal",fiscal:"nao"});
  assert.equal(upgrade.titulo,"Plano recomendado: Profissional");
  assert.equal(upgrade.valor,"140.000 Kz/mês");
  assert.match(upgrade.detalhes,/não cobre/);
  assert.equal(centralQuoteDetails({plano:"premium",alunos:"2000",periodo:"anual",fiscal:"sim",amount_kz:1}).valor,"1.970.000 Kz/ano");
  assert.equal(centralQuoteDetails({plano:"premium",alunos:"-2",periodo:"mensal",fiscal:"sim"}).titulo,"Confirma os dados");
  for (const [screen,data,kind] of [["PLANOS",{proximo:"simular"},"quote_open"],["SIMULAR",{alunos:"500"},"quote_submit"],["SIMULACAO",{proximo:"simular"},"quote_open"]]) assert.equal(routeCentralPayload({version:"4.0",action:"data_exchange",screen,data}).kind,kind);
});
test("consulta e avaliação por serviço, entradas e estados fechados",()=>{
  const env={...READY,WHATSAPP_CENTRAL_SUPORTE_ENABLED:"true",WHATSAPP_CENTRAL_FORMACAO_ENABLED:"true"};
  assert.equal(isCentralExtraEnabled("tracking",env),false);
  assert.equal(isCentralExtraEnabled("feedback",{...env,WHATSAPP_CENTRAL_TRACKING_ENABLED:"true"}),false);
  assert.equal(isCentralExtraEnabled("onboarding_status",env),false);
  assert.equal(isCentralExtraEnabled("tracking",{...env,WHATSAPP_CENTRAL_TRACKING_ENABLED:"true"}),true);
  assert.equal(parseCentralReference(" kls-000001 "),"KLS-000001");
  assert.equal(parseCentralReference("KLS-1"),null);
  assert.equal(parseCentralTrackingCode("qa01-test-0001"),"QA01-TEST-0001");
  assert.equal(parseCentralTrackingCode("https://app.klasse.ao/onboarding/acompanhar/QA01-TEST-0001"),null);
  assert.equal(centralTicketStatus("resolvido"),"Resolvido");
  assert.equal(centralTicketStatus("__proto__"),null);
  const summary=centralOnboardingStatus("em_configuracao",[{step_code:"diagnostico",status:"concluido",owner_type:"escola"},{step_code:"planilhas",status:"pendente",owner_type:"escola",title:"internal"}]);
  assert.equal(summary?.progresso,"1 de 2 etapas concluídas");
  assert.equal(summary?.proxima,"Documentos da escola · A cargo da escola");
  assert.equal(centralOnboardingStatus("cancelado",[]),null);
  assert.equal(routeCentralPayload({version:"4.0",action:"data_exchange",screen:"HOME",data:{servico:"acompanhar_pedido"}}).kind,"tracking_open");
  assert.equal(routeCentralPayload({version:"4.0",action:"data_exchange",screen:"PRIMEIROS_PASSOS",data:{proximo:"acompanhar"}}).kind,"onboarding_open");
});
test("agenda pública mostra só horários publicados e opção de combinar, sem inventar",()=>{
 const valid="123e4567-e89b-12d3-a456-426614174000";
 assert.equal(isCentralAgendaEnabled("demonstracao",READY),false);
 assert.equal(isCentralAgendaEnabled("demonstracao",{...READY,WHATSAPP_CENTRAL_DEMONSTRACAO_ENABLED:"true",WHATSAPP_CENTRAL_AGENDA_ENABLED:"true"}),true);
 assert.equal(parseCentralAgendaSlot(valid),valid);
 assert.equal(parseCentralAgendaSlot("https://fake.invalid"),null);
 assert.deepEqual(centralAgendaOptions([]),[{id:"combinar",title:"Combinar com a equipa"}]);
 const opts=centralAgendaOptions([{id:valid,starts_at:"2026-12-28T13:00:00Z"},{id:"invalid",starts_at:"invalid"}]);
 assert.equal(opts.length,2);assert.equal(opts[1].id,valid);assert.match(opts[1].title,/14:00/);
});
