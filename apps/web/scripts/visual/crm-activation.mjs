import assert from "node:assert/strict";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const browser=await chromium.launch({headless:true});
const origin=process.env.CRM_FIXTURE_ORIGIN||"http://127.0.0.1:6019";
const shots=process.env.CRM_SHOTS_DIR;
const leadId="10000000-0000-4000-8000-000000000001",requestId="20000000-0000-4000-8000-000000000001",schoolId="50000000-0000-4000-8000-000000000001",stamp="2026-12-04T10:00:00Z";
try{
for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
 const context=await browser.newContext({viewport,timezoneId:"Africa/Luanda"});
 const page=await context.newPage();
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const moves=[],stepCalls=[],created=[];let failStep=true,failFicheRead=false;
 const lead={id:leadId,nome_escola:"Escola QA",nome_contacto:"Director QA",telefone:"923 000 000",email:"",segmento:"privada",alunos_estimados:500,plano_estimado:"profissional",trial_days:0,taxa_ativacao:0,mensalidade_kz:45000,commercial_status:"aceite_comercial",etapa:"prospeccao",motivo_perda:null,curriculum_preset:null,niveis_ensino:[],proposal_file_name:null,onboarding_request_id:null,updated_at:stamp,archived_at:null,proxima_acao:null,proxima_acao_data:null,internal_owner_id:null,converted_at:null};
 const steps=["diagnostico","planilhas","validacao","config","treinamento","live"].map((step_code,i)=>({id:"s"+i,step_code,title:["Diagnóstico","Planilhas","Validação","Configuração","Treinamento","Go-live"][i],status:i<3?"concluido":"pendente"}));
 const request={id:requestId,status:"em_configuracao",crm_intake_only:false,updated_at:stamp,ano_letivo:"2026",estrutura_conferida_em:null,estrutura_revisao_obrigatoria:true,escola_id:null,escola_nome:"Escola QA",escola_nif:"500123456",escola_provincia:"Luanda",public_url:null,financeiro:{plano_interesse:"profissional"},condicoes_publicadas:null,cursos_curriculares:null,curso_personalizado:null,documents:[],contactos:[{nome:"Director QA",email:"director@fixture.invalid",telefone:"923000000",funcao:"direcao"}]};
 const json=(route,data,status=200)=>route.fulfill({status,json:data});
 await page.route("**/api/super-admin/**",route=>json(route,{}));
 await page.route("**/api/super-admin/crm/operations**",route=>{
  if(route.request().method()==="POST"){const b=route.request().postDataJSON();moves.push(b);lead.etapa=b.etapa;lead.motivo_perda=b.motivo_perda||null;lead.proxima_acao=b.proxima_acao||null;lead.internal_owner_id=b.internal_owner_id||null;return json(route,{ok:true});}
  return json(route,{leads:[lead],total:1,members:[{user_id:"qa-owner",nome:"Responsável QA",ativo:true,area:"comercial"}],access:{area:"admin",manageTeam:true,editLeads:true,userId:"fixture"}});
 });
 await page.route("**/api/super-admin/crm/leads/"+leadId,route=>{
  if(failFicheRead){failFicheRead=false;return json(route,{error:"Leitura indisponível."},503);}
  return json(route,{lead,history:[],payments:[],proposals:[],implementation:lead.onboarding_request_id?{...request,steps}:null});
 });
 await page.route("**/api/super-admin/onboarding/"+requestId+"/informacoes",route=>json(route,{request:{id:requestId,status:request.status,updated_at:stamp},entries:[]}));
 await page.route("**/api/super-admin/onboarding/"+requestId+"/etapas",route=>{
  const b=route.request().postDataJSON();stepCalls.push(b);
  if(failStep){failStep=false;return json(route,{error:"O pedido mudou."},409);}
  steps.find(s=>s.step_code===b.step_code).status=b.done?"concluido":"pendente";return json(route,{ok:true});
 });
 await page.route("**/api/super-admin/onboarding/"+requestId+"/estrutura",route=>{request.estrutura_conferida_em=stamp;failFicheRead=true;return json(route,{estrutura_conferida_em:stamp,updated_at:stamp});});
 await page.route("**/api/super-admin/escolas/list?**",route=>json(route,{ok:true,items:[]}));
 await page.route("**/api/super-admin/onboarding/"+requestId+"/create-and-provision",route=>{created.push(route.request().postDataJSON());request.status="activo";request.escola_id=schoolId;for(const s of steps)s.status="concluido";return json(route,{ok:true,adminProvisioned:true,welcomeEmailStatus:"queued"});});
 await page.goto(origin+"/crm.html");
 // Etapa num clique, sem abrir a ficha nem preencher condições.
 assert.match(await page.getByRole("link",{name:"WhatsApp"}).getAttribute("href"),/^https:\/\/wa\.me\/244923000000\?/);
 if(shots)await page.screenshot({path:`${shots}/quadro-${viewport.width}.png`});
 await page.getByRole("heading",{name:"Negociações comerciais"}).evaluate(el=>el.setAttribute("data-mounted-before","true"));
 await page.getByRole("button",{name:"Em contacto",exact:true}).click();
 await page.getByRole("button",{name:"Apresentação do sistema",exact:true}).waitFor();
 assert.equal(await page.getByRole("heading",{name:"Negociações comerciais"}).getAttribute("data-mounted-before"),"true");
 assert.equal(moves.length,1);assert.equal(moves[0].etapa,"contacto");assert.equal(moves[0].updated_at,stamp);
 // "Não avançou" pede o motivo antes de gravar.
 await page.getByLabel("Etapa de Escola QA").selectOption("perdido");
 let dialog=page.getByRole("dialog");
 await dialog.locator('textarea[name="motivo_perda"]').fill("Sem orçamento");
 await dialog.getByLabel("Próximo passo").fill("Rever proposta com a direcção");
 await dialog.getByLabel("Responsável",{exact:true}).selectOption("qa-owner");
 assert.equal(moves.length,1);
 await dialog.getByRole("button",{name:"Guardar",exact:true}).click();
 await dialog.waitFor({state:"hidden"});
 await page.getByText("Rever proposta com a direcção",{exact:true}).waitFor();
 await page.getByText("Responsável: Responsável QA",{exact:true}).waitFor();
 assert.equal(moves[1].etapa,"perdido");assert.equal(moves[1].motivo_perda,"Sem orçamento");
 // Activação completa na ficha.
 Object.assign(lead,{etapa:"ganho",motivo_perda:null,converted_at:stamp,onboarding_request_id:requestId});
 await page.getByRole("button",{name:"Abrir ficha",exact:true}).click();
 dialog=page.getByRole("dialog");
 await dialog.getByRole("button",{name:"Implementação",exact:true}).click();
 const prepare=dialog.getByRole("button",{name:"Preparar escola",exact:true});
 await prepare.waitFor();assert.equal(await prepare.isDisabled(),true);
 await dialog.getByRole("button",{name:"Implementação",exact:true}).evaluate(el=>el.setAttribute("data-mounted-before","true"));
 await prepare.evaluate(el=>el.setAttribute("data-mounted-before","true"));
 await dialog.locator("[data-modal-scroll]").evaluate(el=>el.setAttribute("data-mounted-before","true"));
 if(shots)await page.screenshot({path:`${shots}/etapas-${viewport.width}.png`});
 await dialog.getByRole("button",{name:"Concluir: Configuração"}).click();
 await dialog.getByText("O pedido mudou.",{exact:true}).waitFor();
 for(const title of ["Configuração","Treinamento","Go-live"]){await dialog.getByRole("button",{name:"Concluir: "+title}).click();await dialog.getByRole("button",{name:"Reabrir: "+title}).waitFor();}
 assert.equal(await dialog.getByRole("button",{name:"Implementação",exact:true}).getAttribute("data-mounted-before"),"true");
 assert.equal(await prepare.getAttribute("data-mounted-before"),"true");
 assert.equal(await dialog.locator("[data-modal-scroll]").getAttribute("data-mounted-before"),"true");
 assert.deepEqual(stepCalls.map(s=>s.step_code),["config","config","treinamento","live"]);
 assert.equal(await prepare.isDisabled(),true);
 await dialog.getByRole("button",{name:"Confirmar estrutura"}).click();
 await dialog.getByText("Operação guardada. Actualize a ficha para confirmar os dados antes de continuar.",{exact:true}).waitFor();
 assert.equal(await prepare.isDisabled(),true);
 assert.equal(await dialog.locator("[data-modal-scroll]").getAttribute("data-mounted-before"),"true");
 await dialog.getByRole("button",{name:"Actualizar ficha",exact:true}).click();
 await page.waitForFunction(()=>[...document.querySelectorAll("[role=dialog] button")].some(b=>b.textContent==="Preparar escola"&&!b.disabled));
 await prepare.click();
 assert.equal(await dialog.getByLabel("Email do Administrador").inputValue(),"director@fixture.invalid");
 if(shots)await page.screenshot({path:`${shots}/preparar-${viewport.width}.png`});
 await dialog.getByRole("button",{name:"Criar e preparar"}).click();
 const school=dialog.getByRole("link",{name:"Abrir escola"});await school.waitFor();
 assert.equal(await school.getAttribute("href"),"/super-admin/escolas/"+schoolId);
 assert.equal(created.length,1);assert.equal(created[0].plano,"profissional");assert.equal(created[0].admin.nome,"Director QA");
 if(shots)await page.screenshot({path:`${shots}/criada-${viewport.width}.png`});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),"horizontal overflow");
 assert.deepEqual(errors,[]);
 console.log("CRM activation workflow passed",viewport.width);
 await context.close();
}
}finally{await browser.close();}
