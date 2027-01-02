// Synthetic HTTP mocks only. Run against the dedicated visual harness.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const base=process.env.SETTINGS_FIXTURE_URL;
assert.match(base,/^http:\/\/(localhost|127\.0\.0\.1):\d+\//);
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox"]});
try {
 const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:"block"});
 const calls=[];
 const screenshots=process.env.SETTINGS_SCREENSHOT_DIR;
 if(screenshots)await mkdir(screenshots,{recursive:true});
 const schools=[{id:"qa-alfa",nome:"Alfa"},{id:"qa-beta",nome:"Beta"}];
 const laterSchool={id:"qa-gamma",nome:"Gamma"};
 const schoolFlags={ "qa-alfa":{test:false,manual:false,finance:false,automation:false}, "qa-beta":{test:true,manual:false,finance:false,automation:false} };
 const emptyFiscal={empresa_id:null,shared:false,connections:[],counts:{},history:[],plugs:[]};
 const emptyModule={empresa_id:null,shared:false,fiscal_active:false,entitlement:null};
 const testCompany={...emptyFiscal,empresa_id:"empresa-beta",plugs:[{code:"mock",display_name:"Fornecedor de teste",state:"sandbox",installed:true,capabilities:["issue"]}],connections:[]};
 const profiles={"qa-alfa":[], "qa-beta":[]};
 const metaConfigurations={};
 const routes={};const route0=()=>({transport:"connect",modem_bound:true,revision:0,external:null,usage:{sent:0,delivered:0,failed:0,without_cost:0,costs:[]}});
 const transportState={activeTransport:null,uncertain:[],uncertainCount:0};
 let profileReadFails=false;
 const policyEvents={"qa-alfa":null,"qa-beta":null};
 const testModule={...emptyModule,empresa_id:"empresa-beta",rules:[],services:[],worker_enabled:false,report:{ledger:{count:0,total:"0"},buckets:{},exceptions:[]},documents:[],pending_credits:[],history:[]};
 await context.route("**/*",async route=>{
  const url=new URL(route.request().url());
  if(url.origin!==new URL(base).origin)return route.abort();
  if(!url.pathname.startsWith("/api/"))return route.continue();
  const method=route.request().method();const body=["POST","PUT","PATCH"].includes(method)?route.request().postDataJSON():null;
  calls.push({path:url.pathname,method,school:url.searchParams.get("school")||url.searchParams.get("escolaId"),schoolId:url.searchParams.get("schoolId"),q:url.searchParams.get("q"),offset:url.searchParams.get("offset"),body});
  let payload;
  if(url.pathname==="/api/super-admin/escolas/list"){
   assert.equal(url.searchParams.get("mode"),"settings-target");
   const id=url.searchParams.get("schoolId"),q=url.searchParams.get("q"),offset=url.searchParams.get("offset");
   if(id)payload={ok:true,item:[...schools,laterSchool].find(item=>item.id===id)};
   else if(q)payload={ok:true,items:[...schools,laterSchool].filter(item=>item.nome.toLowerCase().includes(q.toLowerCase())),nextOffset:null};
   else payload=offset==="25"?{ok:true,items:[laterSchool],nextOffset:null}:{ok:true,items:schools,nextOffset:25};
  }
  else if(url.pathname.endsWith("/mailer/settings"))payload={ok:true,data:{provider:"Resend",configured:true,from:"KLASSE <suporte@klasse.ao>"}};
  else if(url.pathname.endsWith("/update"))payload={ok:true};
  else if(url.pathname.endsWith("/providers"))payload={ok:true,revision:"2027-01-01T00:00:00Z"};
  else if(url.pathname.endsWith("/whatsapp-transport")){
   const target=url.pathname.split("/").at(-2);
   const meta=metaConfigurations[target];
   if(method==="POST"){
    assert.equal(target,"qa-alfa");
    assert.ok(body.reason.length>=10);
    if(body.action==="activate"){
     assert.equal(body.transport,"whatsapp_meta");
     assert.equal(body.expectedActive,transportState.activeTransport);
     assert.equal(body.revision,1);
     transportState.activeTransport="whatsapp_meta";
    }else if(body.action==="deactivate"){
     assert.equal(body.expectedActive,"whatsapp_meta");
     transportState.activeTransport=null;
    }else assert.fail("unexpected transport action "+body.action);
    payload={ok:true,data:{activeTransport:transportState.activeTransport}};
   }else payload={ok:true,data:{
    activeTransport:transportState.activeTransport,
    waha:{configured:true,status:"connected",active:transportState.activeTransport==="whatsapp_waha"},
    meta:meta?{configured:true,active:transportState.activeTransport==="whatsapp_meta",revision:meta.revision,webhookSecretConfigured:!!meta.webhookSecretConfigured,connection:meta.connection??{state:"unverified",approvedUtilityTemplates:[]}}:null,
    uncertain:[],uncertainCount:0}};
  }
  else if(url.pathname.endsWith("/whatsapp-meta")){
   const target=url.pathname.split("/").at(-2);
   if(method==="POST"){
    assert.equal(target,"qa-alfa");
    if(body.action==="test_saved"){
     assert.deepEqual(body,{action:"test_saved",revision:1});
     const connection={state:"verified",checkedAt:"2027-01-01T00:01:00Z",revision:1,displayPhoneNumber:"+244 900 000 000",verifiedName:"Alfa",messagingLimitTier:"TIER_250",approvedUtilityTemplates:[{name:"school_general_notice",language:"pt_PT",category:"UTILITY",status:"APPROVED"}]};
     metaConfigurations[target].connection=connection;
     payload={ok:true,connection};
    }else if(body.action==="test"){assert.equal(body.token,"synthetic_test_token_123456789");payload={ok:true};}
    else{
     assert.equal(body.token,"synthetic_test_token_123456789");
     assert.equal(body.appSecret,"synthetic_app_secret_123456");
     assert.equal(body.revision,0);
     const saved={accountId:body.accountId,phoneId:body.phoneId,revision:1,updatedAt:"2027-01-01T00:00:00Z",webhookSecretConfigured:true};
     metaConfigurations[target]=saved;
     payload={ok:true,data:saved};
    }
   }else payload={ok:true,data:{...(metaConfigurations[target]??{accountId:null,phoneId:null,revision:0,updatedAt:null}),keyReady:true}};
  }
  else if(url.pathname.endsWith("/klasse-connect/transport")){
   const target=body?.school||url.searchParams.get("school");const current=routes[target]??=route0();
   if(method==="POST"){
    assert.equal(target,"qa-beta");assert.equal(body.revision,current.revision);
    if(body.secret==="chave-recusada")return route.fulfill({status:422,json:{ok:false,error:"O fornecedor recusou esta conta ou chave."}});
    if(body.action==="configure")Object.assign(current,{revision:current.revision+1,external:{provider:body.provider,account:body.account,sender:body.sender,refused:false}});
    if(body.action==="select")Object.assign(current,{revision:current.revision+1,transport:body.transport,usage:{sent:3,delivered:2,failed:1,without_cost:1,costs:[{currency:"USD",total:0.15}]}});
   }
   payload=body?.action==="test"?{ok:true}:{ok:true,available:true,data:{school_id:target,...current},providers:[{code:"twilio",label:"Twilio",accountLabel:"Conta (Account SID)",secretLabel:"Chave (Auth Token)"}]};
  }
  else if(url.pathname.endsWith("/provisioning")){
   const school=body?.school||url.searchParams.get("school");if(method==="POST")schoolFlags[school]=body.flags;
   payload={ok:true,data:{school_id:school,modem_bound:true,flags:schoolFlags[school]}};
  }else if(url.pathname.endsWith("/policy")){
   const school=body?.school||url.searchParams.get("school");
   if(body?.action==="event")policyEvents[school]=body.value.enabled;
   payload={ok:true,data:{school_id:school,modem_bound:true,daily_limit:null,events:[{key:"academic_notice",category:"academico",label:"Aviso académico",implemented:true,default_enabled:false,override:policyEvents[school]??null,enabled:policyEvents[school]??false}]}};
  }
  else if(url.pathname.endsWith("/fiscal/central")){
   if(method==="POST"){
    assert.equal(body.escolaId,"qa-beta");
    if(body.action==="create")testCompany.connections.push({id:"mock-connection",provider_code:"mock",status:"disabled",tested:false});
    if(body.action==="test")testCompany.connections[0].tested=true;
    if(body.action==="activate")testCompany.connections[0].status="active";
    payload={ok:true,data:{connection_id:"mock-connection"}};
   }else payload={ok:true,data:url.searchParams.get("escolaId")==="qa-beta"?testCompany:emptyFiscal};
  }
  else if(url.pathname.endsWith("/fiscal/modulo"))payload={ok:true,data:url.searchParams.get("escolaId")==="qa-beta"?testModule:emptyModule};
  else if(url.pathname.endsWith("/operating-profile")){
   const school=url.pathname.split("/").at(-2);
   if(method==="PUT"){
    assert.equal(body.confirm,true);
    profiles[school]=[{status:"active",school_sector:body.schoolSector,finance_model:body.financeModel,assessment_policy:body.assessmentPolicy,regulatory_profile:body.regulatoryProfile,document_profile:body.documentProfile,effective_from:body.effectiveFrom}];
    payload={ok:true,profileId:"synthetic-profile"};
   }else if(profileReadFails)return route.fulfill({status:503,json:{ok:false}});
   else payload={ok:true,profiles:profiles[school]??[]};
  }
  else if(url.pathname.endsWith("/plans"))payload={ok:true,items:body?.items??[{plan:"essencial",price_mensal_kz:100,price_anual_kz:1000,trial_days:15,discount_percent:0,promo_label:null,promo_ends_at:null}],formacaoItems:body?.formacaoItems??[]};
  else if(url.pathname.endsWith("/subscricoes/config"))payload={ok:true,item:body?.item??{}};
  else return route.fulfill({status:404,json:{ok:false,error:"Fixture not configured"}});
  return route.fulfill({status:200,json:payload});
 });
 const page=await context.newPage();
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 let documentLoads=0;page.on("request",r=>{if(r.isNavigationRequest()&&r.resourceType()==="document")documentLoads++;});
 await page.goto(base);
 // One control finds and chooses the school; without a school in the link it opens by itself.
 const pickerOf=target=>{
  const trigger=target.locator("#settings-school"),search=target.getByRole("combobox",{name:"Pesquisar escola"});
  return {trigger,search,option:name=>target.getByRole("option",{name}),count:()=>trigger.count(),value:()=>trigger.getAttribute("data-value"),waitFor:()=>trigger.waitFor(),
   async pick(name){if(!await search.isVisible())await trigger.click();await search.fill(name);await target.getByRole("option",{name,exact:true}).click();}};
 };
 const school=pickerOf(page);
 await school.search.waitFor();
 assert.equal(await school.search.evaluate(el=>el===document.activeElement),true);
 // Further pages follow without a button.
 await school.option("Gamma").waitFor();
 assert.ok(calls.some(c=>c.offset==="25"));
 if(screenshots)await page.screenshot({path:screenshots+"/escolher.png"});
 await school.search.fill("nada");
 await page.getByText("Nenhuma escola encontrada.",{exact:true}).waitFor();
 await school.search.fill("alf");
 await school.option("Alfa").waitFor();
 assert.equal(await page.getByRole("option").count(),1);
 assert.equal(await school.count(),1);
 assert.equal(await page.locator("[data-settings-panel]").count(),0);
 assert.equal(calls.filter(c=>c.path.endsWith("/provisioning")).length,0);
 await school.search.press("Enter");
 assert.equal(await school.value(),"qa-alfa");
 assert.equal(await school.trigger.evaluate(el=>el===document.activeElement),true);
 assert.equal(calls.filter(c=>c.schoolId==="qa-alfa").length,0,"a picked school is already known");
 const panel=page.locator("[data-settings-panel]:not([hidden])");
 const portal=panel.getByLabel("Activar Portal do Aluno");
 await portal.waitFor();
 assert.equal(await portal.isChecked(),true);
 await portal.uncheck();
 await panel.getByText("Configuração guardada.",{exact:true}).waitFor();
 assert.deepEqual(calls.find(c=>c.path.endsWith("/qa-alfa/update"))?.body,{updates:{aluno_portal_enabled:false}});
 const originalPortal=await portal.elementHandle();
 const plan=panel.getByLabel("Plano",{exact:true});
 await plan.selectOption("profissional");
 const originalPlan=await plan.elementHandle();
 await page.getByRole("button",{name:"SMS",exact:true}).click();
 await panel.getByText("SMS · Activação",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Portal do aluno e plano",exact:true}).click();
 assert.equal(await plan.inputValue(),"profissional");
 assert.equal(await originalPlan.evaluate(el=>el.isConnected&&el===document.querySelector("#escola-plano")),true);
 assert.equal(await originalPortal.evaluate(el=>el.isConnected&&el===document.querySelector("#aluno_portal")),true);
 assert.equal(await portal.isChecked(),false);
 await school.pick("Beta");
 await page.getByText("Existem alterações por guardar.").waitFor();
 await page.getByRole("button",{name:"Descartar e continuar"}).click();
 await portal.waitFor();
 assert.equal(await portal.isChecked(),false);
 assert.equal(await originalPortal.evaluate(el=>el.isConnected),false);
 await page.getByRole("button",{name:"SMS",exact:true}).click();
 await panel.getByText("SMS · Activação",{exact:true}).waitFor();
 assert.equal(await school.count(),1);
 const manual=panel.getByLabel("Envio manual");const manualNode=await manual.elementHandle();
 const provisioningReads=()=>calls.filter(c=>c.path.endsWith("/provisioning")&&c.method==="GET"&&c.school==="qa-beta").length;
 const beforeProvision=provisioningReads();
 await manual.check();
 await panel.getByText("Configuração guardada.",{exact:true}).waitFor();
 assert.equal(schoolFlags["qa-beta"].manual,true);
 assert.equal(schoolFlags["qa-alfa"].manual,false);
 assert.equal(provisioningReads(),beforeProvision,"SMS save must not refetch");
 assert.equal(await manualNode.evaluate(el=>el.isConnected),true);
 const limitDraft=panel.getByLabel("Limite diário opcional",{exact:true});
 await limitDraft.fill("19");
 await panel.getByLabel("Aviso académico",{exact:true}).selectOption("on");
 await panel.getByText("Política guardada.",{exact:true}).waitFor();
 assert.equal(await limitDraft.inputValue(),"19","event mutation must not overwrite draft limit");
 // Clear the unsaved limit before school change, not before navigation.
 await page.getByRole("button",{name:"Fiscal",exact:true}).click();
 await page.getByRole("button",{name:"SMS",exact:true}).click();
 assert.equal(await limitDraft.inputValue(),"19");
 assert.equal(await manualNode.evaluate(el=>el.isConnected),true);
 assert.equal(provisioningReads(),beforeProvision,"return to visited tab must not read again");
 await limitDraft.fill("");
 // One route per school: configure, test and activate in the same place.
 await panel.getByText("Modem da escola em uso",{exact:true}).waitFor();
 const activate=panel.getByRole("button",{name:"Usar fornecedor externo",exact:true});
 assert.equal(await activate.count(),0);
 await panel.getByLabel("Fornecedor externo",{exact:false}).check();
 assert.equal(await activate.isDisabled(),true,"an unverified provider cannot be activated");
 await panel.getByLabel("Remetente").fill("KLASSE");
 const account=panel.getByLabel("Conta (Account SID)");const accountNode=await account.elementHandle();
 const secret=panel.getByLabel("Chave (Auth Token)");
 await account.fill("AC-ficticio");await secret.fill("chave-recusada");
 await panel.getByRole("button",{name:"Guardar ligação",exact:true}).click();
 await panel.getByText("O fornecedor recusou esta conta ou chave.",{exact:true}).waitFor();
 assert.equal(await account.inputValue(),"AC-ficticio","a refusal keeps the draft");
 await secret.fill("chave-ficticia");
 await panel.getByRole("button",{name:"Testar ligação",exact:true}).click();
 await panel.getByText("Ligação verificada. Nenhum SMS enviado.",{exact:true}).waitFor();
 assert.equal(routes["qa-beta"].external,null,"testing stores nothing");
 await panel.getByRole("button",{name:"Guardar ligação",exact:true}).click();
 await panel.getByText("Ligação verificada e guardada.",{exact:true}).waitFor();
 assert.equal(await secret.inputValue(),"","the key is write-only");
 await panel.getByText("Modem da escola em uso",{exact:true}).waitFor();
 if(screenshots)await page.screenshot({path:screenshots+"/sms-fornecedor.png",fullPage:true});
 await activate.click();
 await panel.getByText("Fornecedor externo em uso",{exact:true}).waitFor();
 assert.equal(await accountNode.evaluate(el=>el.isConnected),true,"no remount");
 await panel.getByText("2 entregues",{exact:false}).waitFor();
 await panel.getByLabel("Modem da escola",{exact:false}).check();
 await panel.getByRole("button",{name:"Usar modem da escola",exact:true}).click();
 await panel.getByText("Modem da escola em uso",{exact:true}).waitFor();
 assert.equal(routes["qa-alfa"]?.revision??0,0,"other school unchanged");

 if(screenshots)await page.screenshot({path:screenshots+"/sms-desktop.png",fullPage:true});
 await page.getByRole("button",{name:"Fiscal",exact:true}).click();
 await panel.getByRole("heading",{name:"Fornecedor fiscal",exact:true}).waitFor();
 await panel.getByRole("heading",{name:"Subscrição e impostos",exact:true}).waitFor();
 await panel.getByText("Sem subscrição",{exact:true}).waitFor();
 const fiscalNode=await panel.getByLabel("Fornecedor",{exact:true}).elementHandle();
 const moduleReads=()=>calls.filter(c=>c.path.endsWith("/fiscal/modulo")&&c.method==="GET"&&c.school==="qa-beta").length;
 const centralReads=()=>calls.filter(c=>c.path.endsWith("/fiscal/central")&&c.method==="GET"&&c.school==="qa-beta").length;
 const beforeModule=moduleReads(),beforeCentral=centralReads();
 await panel.getByRole("button",{name:"Adicionar ligação",exact:true}).click();
 await panel.getByLabel("Motivo",{exact:true}).fill("Ligação fictícia de teste");
 await panel.getByRole("button",{name:"Confirmar",exact:true}).click();
 await panel.getByText("Fornecedor de teste · Desactivada",{exact:true}).waitFor();
 assert.equal(centralReads(),beforeCentral+1,"only provider needs revalidation after create");
 assert.equal(moduleReads(),beforeModule,"module unrelated to adding a connection");
 assert.equal(await fiscalNode.evaluate(el=>el.isConnected),true);
 await panel.getByRole("button",{name:"Testar",exact:true}).click();
 await panel.getByLabel("Motivo",{exact:true}).fill("Teste fictício da ligação");
 await panel.getByRole("button",{name:"Confirmar",exact:true}).click();
 await panel.getByText("Ligação testada",{exact:true}).waitFor();
 assert.equal(moduleReads(),beforeModule,"test must not reload module");
 await panel.getByRole("button",{name:"Activar",exact:true}).click();
 await panel.getByLabel("Motivo",{exact:true}).fill("Activação fictícia de teste");
 await panel.getByRole("button",{name:"Confirmar",exact:true}).click();
 await panel.getByText("Fornecedor de teste · Activa",{exact:true}).waitFor();
 assert.equal(await fiscalNode.evaluate(el=>el.isConnected),true);
 await panel.getByText("Acompanhar pagamentos e documentos",{exact:true}).click();
 const from=panel.getByLabel("De",{exact:true});const fromNode=await from.elementHandle();
 await panel.getByRole("button",{name:"Actualizar período",exact:true}).evaluate(el=>new Promise(resolve=>{if(!el.disabled)return resolve(null);const watch=new MutationObserver(()=>{if(!el.disabled){watch.disconnect();resolve(null);}});watch.observe(el,{attributes:true});}));
 assert.equal(moduleReads(),beforeModule+1,"activation only revalidates the affected module");
 const priorRangeReads=moduleReads();
 const oldFrom=await from.inputValue();const newFrom=oldFrom==="2026-01-01"?"2025-01-01":"2026-01-01";
 await from.fill(newFrom);
 assert.equal(moduleReads(),priorRangeReads,"date draft must not trigger GET");
 await panel.getByRole("button",{name:"Actualizar período",exact:true}).click();
 await panel.getByRole("button",{name:"Actualizar período",exact:true}).waitFor();
 await panel.getByRole("button",{name:"Actualizar período",exact:true}).evaluate(el=>new Promise(resolve=>{if(!el.disabled)return resolve(null);const watch=new MutationObserver(()=>{if(!el.disabled){watch.disconnect();resolve(null);}});watch.observe(el,{attributes:true});}));
 assert.equal(moduleReads(),priorRangeReads+1,"one bounded read for applying dates");
 assert.equal(await fromNode.evaluate(el=>el.isConnected),true);

 assert.equal(await school.count(),1);
 await school.pick("Alfa");
 await panel.getByText("Escola sem vínculo fiscal primário.",{exact:false}).first().waitFor();
 await panel.getByRole("heading",{name:"Subscrição e impostos",exact:true}).waitFor({state:"hidden"});
 assert.equal(await panel.getByText("Escola sem vínculo fiscal primário.",{exact:false}).count(),1);
 for(const endpoint of ["/api/super-admin/fiscal/central","/api/super-admin/fiscal/modulo"]) {
  assert.ok(calls.some(c=>c.path===endpoint&&c.school==="qa-beta"));
  assert.ok(calls.some(c=>c.path===endpoint&&c.school==="qa-alfa"));
 }
 await page.getByRole("button",{name:"WhatsApp",exact:true}).click();
 await page.getByRole("heading",{name:"WhatsApp da escola"}).waitFor();
 await panel.getByLabel("Limite diário",{exact:true}).fill("25");
 await panel.getByRole("button",{name:"Guardar",exact:true}).click();
 await panel.getByText("Configuração guardada.",{exact:true}).waitFor();
 assert.equal(calls.find(c=>c.path.endsWith("/qa-alfa/providers"))?.body.dailyLimit,25);
 await panel.getByRole("button",{name:"WhatsApp Business",exact:true}).click();
 await panel.getByLabel("ID da conta WhatsApp").fill("123456789");
 await panel.getByLabel("ID do número").fill("987654321");
 await panel.getByLabel("Chave de acesso").fill("synthetic_test_token_123456789");
 await panel.getByLabel("Segredo da aplicação (webhook)").fill("synthetic_app_secret_123456");
 await panel.getByRole("button",{name:"Testar ligação",exact:true}).click();
 await panel.getByText("Dados verificados. Guarde a configuração para concluir.",{exact:true}).waitFor();
 await panel.getByLabel("Motivo da alteração").fill("Configuração fictícia de teste");
 const metaNode=await panel.getByLabel("ID do número").elementHandle();
 await panel.getByRole("button",{name:"Guardar configuração Meta",exact:true}).click();
 await panel.getByText("Configuração guardada. Teste a ligação e active quando estiver pronta.",{exact:true}).waitFor();
 assert.equal(await panel.getByLabel("Chave de acesso").inputValue(),"");
 assert.equal(await metaNode.evaluate(el=>el.isConnected),true);
 await panel.getByRole("button",{name:"Testar ligação",exact:true}).click();
 await panel.getByText("Ligação verificada. Nenhuma mensagem enviada.",{exact:true}).waitFor();
 await panel.getByText("Ligação verificada · Envio inactivo",{exact:true}).waitFor();
 assert.equal(await panel.getByLabel("Chave de acesso").inputValue(),"");
 assert.equal(await metaNode.evaluate(el=>el.isConnected),true);
 assert.ok(calls.some(c=>c.path.endsWith("/qa-alfa/whatsapp-meta")&&c.body?.action==="test_saved"&&!("token" in c.body)));
 await panel.getByLabel("Motivo da activação ou desactivação").fill("Activação fictícia de teste");
 await panel.getByRole("button",{name:"Activar WhatsApp Business",exact:true}).click();
 await panel.getByText("A enviar por WhatsApp Business",{exact:true}).waitFor();
 assert.ok(calls.some(c=>c.path.endsWith("/qa-alfa/whatsapp-transport")&&c.body?.action==="activate"&&c.body?.transport==="whatsapp_meta"));
 await panel.getByLabel("Motivo da activação ou desactivação").fill("Desactivação fictícia de teste");
 await panel.getByRole("button",{name:"Desactivar",exact:true}).click();
 await panel.getByText("Nenhum transporte activo",{exact:true}).waitFor();
 await page.getByRole("button",{name:"KLASSE AI",exact:true}).click();
 await panel.getByLabel("Limite diário",{exact:true}).fill("15");
 await panel.getByRole("button",{name:"Guardar limites",exact:true}).click();
 await panel.getByText("Configuração guardada.",{exact:true}).waitFor();
 const ai=await page.evaluate(()=>window.fixtureAiWrites);
 assert.equal(ai.length,1);
 assert.equal(ai[0].school_id,"qa-alfa");
 assert.deepEqual(ai[0].allowed_features,["fixture-feature"]);
 // The switch saves by itself and never carries a limit still being typed.
 await panel.getByLabel("Limite mensal",{exact:true}).fill("999");
 await panel.getByLabel("Activar assistente").check();
 await page.waitForFunction(()=>window.fixtureAiWrites.length===2);
 const aiSwitch=await page.evaluate(()=>window.fixtureAiWrites[1]);
 assert.deepEqual([aiSwitch.enabled,aiSwitch.daily_limit,aiSwitch.monthly_limit],[true,15,150]);
 assert.equal(await panel.getByLabel("Limite mensal",{exact:true}).inputValue(),"999");
 await panel.getByLabel("Limite mensal",{exact:true}).fill("150");
 profileReadFails=true;
 await page.getByRole("button",{name:"Perfil e ano lectivo",exact:true}).click();
 await panel.getByText("Não foi possível carregar o perfil. Tente novamente.",{exact:false}).waitFor();
 assert.equal(await panel.getByRole("button",{name:"Criar perfil"}).count(),0);
 profileReadFails=false;
 await panel.getByRole("button",{name:"Tentar novamente",exact:true}).click();
 await panel.getByText("Esta escola ainda não tem um perfil activo.",{exact:false}).waitFor();
 const createProfile=panel.getByRole("button",{name:"Criar perfil",exact:true});
 assert.equal(await createProfile.isDisabled(),true);
 const sector=panel.getByLabel("Setor",{exact:true});
 assert.equal(await sector.inputValue(),"");
 await sector.selectOption("private");
 await panel.getByLabel("Modelo financeiro",{exact:true}).selectOption("tuition");
 await panel.getByLabel("Política de avaliação",{exact:true}).selectOption("custom");
 await panel.getByLabel("Perfil regulatório",{exact:true}).fill("angola_private_default");
 await panel.getByLabel("Perfil documental",{exact:true}).fill("private_default");
 await panel.getByLabel("Data de vigência",{exact:true}).fill("2026-12-01");
 await panel.getByLabel("Motivo obrigatório",{exact:true}).fill("Perfil fictício de teste");
 const sectorNode=await sector.elementHandle();
 await page.getByRole("button",{name:"SMS",exact:true}).click();
 await page.getByRole("button",{name:"Perfil e ano lectivo",exact:true}).click();
 assert.equal(await sector.inputValue(),"private");
 assert.equal(await sectorNode.evaluate(el=>el.isConnected),true);
 assert.equal(await createProfile.isDisabled(),true);
 await panel.getByLabel("Confirmo a alteração institucional.").check();
 const profileReads=()=>calls.filter(c=>c.path.endsWith("/operating-profile")&&c.method==="GET").length;
 const beforeProfileReads=profileReads();
 await createProfile.click();
 await panel.getByText("Perfil criado.",{exact:true}).waitFor();
 assert.equal(profileReads(),beforeProfileReads,"profile creation must not remount or refetch");
 assert.equal(profiles["qa-alfa"][0].school_sector,"private");
 assert.equal(profiles["qa-beta"].length,0);
 assert.equal(await sectorNode.evaluate(el=>el.isConnected),true);
 await page.getByRole("heading",{name:"Ano lectivo",exact:true}).waitFor();
 await panel.getByLabel("Motivo da autorização").fill("Teste fictício");
 await panel.getByRole("button",{name:"Autorizar preparação e virada"}).click();
 await panel.getByText("Autorizado pelo KLASSE").waitFor();
 // Platform settings live behind the same control, with their own areas.
 assert.equal(await page.getByRole("button",{name:"Planos e preços",exact:true}).count(),0);
 await school.trigger.click();
 await school.option("Todo o KLASSE").click();
 assert.equal(await school.value(),"");
 assert.equal(await page.getByRole("button",{name:"Fiscal",exact:true}).count(),0);
 await page.getByRole("button",{name:"E-mail",exact:true}).click();
 await panel.getByRole("heading",{name:"E-mail institucional"}).waitFor();
 await panel.getByText("Configurado por padrão",{exact:true}).waitFor();
 assert.equal(await panel.getByText("Resend",{exact:true}).count(),1);
 await page.getByRole("button",{name:"Comunicação e dados comerciais",exact:true}).click();
 await panel.getByLabel("E-mail comercial",{exact:true}).fill("teste@example.invalid");
 await panel.getByRole("button",{name:"Guardar",exact:true}).click();
 assert.ok(calls.some(c=>c.path.endsWith("/subscricoes/config")&&c.method==="PUT"&&c.body.item.email_comercial==="teste@example.invalid"));
 await page.getByRole("button",{name:"Planos e preços",exact:true}).click();
 await panel.getByLabel("Preço Mensal (KZ)",{exact:true}).fill("120");
 await panel.getByRole("button",{name:"Guardar Alterações",exact:true}).click();
 await page.getByRole("button",{name:"Confirmar e publicar",exact:true}).click();
 await panel.getByText("Configurações sincronizadas",{exact:true}).waitFor();
 assert.ok(calls.some(c=>c.path.endsWith("/plans")&&c.method==="PUT"&&c.body.items[0].price_mensal_kz===120));
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
 if(screenshots)await page.screenshot({path:screenshots+"/planos-mobile.png",fullPage:true});
 await page.setViewportSize({width:1280,height:900});
 await school.pick("Alfa");
 await page.getByRole("button",{name:"Fiscal",exact:true}).click();
 await school.waitFor();
 assert.equal(await school.value(),"qa-alfa");
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
 if(screenshots)await page.screenshot({path:screenshots+"/fiscal-mobile.png",fullPage:true});
 assert.equal(documentLoads,1,"no full-page reload");
 // Looking through the list changes neither the school nor the open panel.
 await school.trigger.click();
 await school.search.fill("Gamma");
 await school.option("Gamma").waitFor();
 assert.ok(calls.some(c=>c.q==="Gamma"&&c.offset==="0"));
 await school.search.press("Escape");
 assert.equal(await school.search.count(),0);
 assert.equal(await school.value(),"qa-alfa");
 // Arriving from the menu continues with the same school.
 await page.goto(base);
 await panel.getByLabel("Activar Portal do Aluno").waitFor();
 assert.equal(await school.value(),"qa-alfa");
 assert.equal(await school.search.count(),0);
 // A direct link is resolved without reading the list.
 const deep=await context.newPage();
 const listReads=()=>calls.filter(c=>c.path.endsWith("/escolas/list")&&!c.schoolId).length;
 const beforeList=listReads();
 await deep.goto(base+"?section=fiscal&schoolId=qa-gamma");
 await deep.getByRole("heading",{name:"Fornecedor fiscal",exact:true}).waitFor();
 assert.equal(await pickerOf(deep).value(),"qa-gamma");
 assert.ok(calls.some(c=>c.schoolId==="qa-gamma"));
 assert.equal(listReads(),beforeList);
 await deep.close();
 assert.deepEqual(errors,[]);
 console.log("PASS · preserved DOM/drafts, zero document reload, no repeated reads on tabs, direct/paginated search, scoped fiscal reads, all settings and mobile");
 await context.close();
}finally{await browser.close();}
