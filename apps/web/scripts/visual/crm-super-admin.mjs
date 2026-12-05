import assert from "node:assert/strict";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const browser=await chromium.launch({headless:true});
const origin=process.env.CRM_FIXTURE_ORIGIN||"http://127.0.0.1:6019";
const leadId="10000000-0000-4000-8000-000000000001";
const requestId="20000000-0000-4000-8000-000000000001";
const versionId="30000000-0000-4000-8000-000000000001";
const stamp="2026-12-04T10:00:00Z";
try{
for(const viewport of [{width:1280,height:900},{width:390,height:844}]){
 const context=await browser.newContext({viewport,timezoneId:"America/Sao_Paulo",permissions:["clipboard-read","clipboard-write"]});
 const page=await context.newPage();
 const errors=[];page.on("pageerror",e=>{errors.push(e.message);console.error("Browser error:",e.message);});
 let lead=null;let history=[];let replies=[];let commands=[];let payments=[];let entries=[];let reviewCalls=[];let docs=[];let docReviews=[];
 const json=(route,data,status=200)=>route.fulfill({status,json:data});
 await page.route("**/api/super-admin/crm/operations?**",async route=>{
   const archived=new URL(route.request().url()).searchParams.get("archived")==="true";
   const rows=lead&&!!lead.archived_at===archived?[{...lead,unread_messages:replies.filter(m=>m.unread).length,pending_documents:docs.filter(d=>d.status==="pendente").length,intake_summary:{pending:entries.filter(e=>e.status==="pendente").length,latestAt:stamp}}]:[];
   return json(route,{leads:rows,total:rows.length,members:[],access:{area:"admin",manageTeam:true,editLeads:true,userId:"fixture"}});
 });
 await page.route("**/api/super-admin/crm/operations",async route=>{
   const body=route.request().postDataJSON();commands.push(body.action);
   if(body.action==="create")lead={id:leadId,nome_escola:body.nome_escola,nome_contacto:body.nome_contacto,telefone:body.telefone,email:"",segmento:"privada",alunos_estimados:500,plano_estimado:"profissional",trial_days:15,taxa_ativacao:0,mensalidade_kz:45000,commercial_status:"rascunho",etapa:"prospeccao",motivo_perda:null,niveis_ensino:[],curriculum_preset:null,internal_owner_id:null,updated_at:stamp,archived_at:null,onboarding_request_id:null,proxima_acao:null,proxima_acao_data:null};
   if(body.action==="archive")lead.archived_at=body.archive?stamp:null;
   return json(route,{ok:true,id:leadId});
 });
 await page.route("**/api/super-admin/crm/leads/"+leadId,async route=>{
   if(route.request().method()==="POST"){
    const b=route.request().postDataJSON();commands.push(b.action);
    if(b.action==="save"||b.action==="follow_up")lead={...lead,...b.data};
    if(b.action==="convert")lead.onboarding_request_id=requestId;
    if(b.action==="record_payment")payments.push({id:"pay-qa",...b.data,confirmed_at:stamp,voided_at:null,void_reason:null});
    if(b.action==="void_payment"){const p=payments.find(v=>v.id===b.data.id);p.voided_at=stamp;p.void_reason=b.data.reason;}
    if(b.action==="note")history.push({id:1,created_at:stamp,acao:"CRM_INTERNAL_INTERACTION",actor:"Admin",notes:b.data.notes});
    return json(route,{ok:true,id:requestId});
   }
   return json(route,{lead,history,payments,proposals:[{id:versionId,source:"legacy",created_at:stamp,has_attachment:false,snapshot:{status:"proposta_enviada",plano_estimado:"profissional",mensalidade_kz:40000}}],implementation:lead.onboarding_request_id?{id:requestId,status:"pendente",updated_at:stamp,public_url:"https://app.klasse.ao/onboarding/acompanhar/AAAA-BBBB-CCCC",steps:[{id:"step2",step_code:"planilhas",title:"Documentos",status:"pendente"},{id:"step1",step_code:"diagnostico",title:"Diagnóstico",status:"concluido"}],documents:[],financeiro:{},condicoes_publicadas:null,cursos_curriculares:[]}:null});
 });
 await page.route("**/api/super-admin/crm/leads/"+leadId+"/documents?**",route=>json(route,{requestId,status:"pendente",archived:false,documents:docs,total:docs.length}));
 await page.route("**/api/super-admin/onboarding/uploads/*/preview?**",route=>json(route,{sheets:["Lista"],rows:[["Nome","Turma"],["Aluno QA","A"]],truncated:false}));
 await page.route("**/api/super-admin/onboarding/uploads/*/review",async route=>{
   const body=route.request().postDataJSON();const uploadId=new URL(route.request().url()).pathname.split("/").at(-2);
   const doc=docs.find(d=>d.id===uploadId);assert.ok(doc);assert.equal(body.onboarding_id,requestId);assert.equal(body.updated_at,doc.updated_at);
   docReviews.push(body);doc.status=body.status;doc.rejection_reason=body.rejection_reason??null;return json(route,{ok:true,status:doc.status});
 });
 await page.route("**/api/super-admin/onboarding/"+requestId+"/messages",async route=>{
   if(route.request().method()==="POST"){const b=route.request().postDataJSON();replies.push({id:"reply",sender_type:"klasse",sender_name:"Equipa KLASSE",message:b.message,created_at:stamp});return json(route,{message:replies[0]});}
   if(route.request().method()==="PATCH"){const b=route.request().postDataJSON();for(const msg of replies)if(msg.sender_type==="escola"&&b.ids.includes(msg.id))msg.unread=false;}
   return json(route,{status:"pendente",messages:replies,unread:replies.filter(m=>m.unread).length});
 });
 await page.route("**/api/super-admin/onboarding/"+requestId+"/informacoes",async route=>{
   if(route.request().method()==="PATCH"){const b=route.request().postDataJSON();reviewCalls.push(b);const entry=entries.find(e=>e.section===b.section&&e.revision===b.revision);assert.ok(entry);entry.status=b.decision;return json(route,{ok:true});}
   return json(route,{request:{id:requestId,status:"pendente",updated_at:stamp},entries});
 });
 await page.goto(origin+"/crm.html");
 await page.getByRole("button",{name:"Nova escola interessada"}).click();
 let dialog=page.getByRole("dialog");
 await dialog.locator('input[name="nome_escola"]').fill("Escola QA");
 await dialog.getByRole("button",{name:"Guardar",exact:true}).click();
 await dialog.getByRole("button",{name:"Dados e condições"}).waitFor();
 await dialog.locator('select[name="commercial_status"]').selectOption("aceite_comercial");
 await dialog.locator('select[name="etapa"]').selectOption("ganho");
 await dialog.getByRole("button",{name:"Guardar ficha"}).click();
 await dialog.getByRole("button",{name:"Pagamentos",exact:true}).click();
 await dialog.getByRole("button",{name:"Registar pagamento recebido"}).click();
 await dialog.getByLabel("Valor recebido (Kz)").fill("45000");
 await dialog.getByLabel("Data do pagamento (Angola)").fill("2026-01-01");
 await dialog.getByLabel("Referência do comprovativo").fill("QA-001");
 await dialog.getByRole("button",{name:"Confirmar recebimento"}).click();
 await dialog.getByText("01/01/2026 · QA-001",{exact:true}).waitFor();
 await dialog.getByRole("button",{name:"Dados e condições"}).click();
 await dialog.getByRole("button",{name:"Iniciar activação"}).click();
 await dialog.getByRole("link",{name:"Abrir portal da escola"}).waitFor();
 assert.equal(await dialog.getByRole("link",{name:"Abrir portal da escola"}).getAttribute("href"),"https://app.klasse.ao/onboarding/acompanhar/AAAA-BBBB-CCCC");
 assert.equal(await dialog.getByRole("link",{name:"Gerir implementação"}).getAttribute("href"),"/super-admin/onboarding?request="+requestId);
 await dialog.getByRole("button",{name:"Copiar link",exact:true}).click();
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),"https://app.klasse.ao/onboarding/acompanhar/AAAA-BBBB-CCCC");
 // School submitted while the CRM was already open; no approval is required to see it.
 await dialog.getByRole("button",{name:"Dados e condições"}).click();
 await dialog.getByText("Ainda não há informações enviadas.").waitFor();
 entries=[{section:"instituicao",revision:1,status:"pendente",data:{escola_nome:"Escola QA",escola_nif:"123456789",escola_morada:"Rua da Escola"},reason:null,updated_at:stamp}];
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await dialog.getByText("123456789",{exact:true}).waitFor();
 await dialog.getByText("Dados institucionais · Por validar",{exact:true}).waitFor();
 assert.equal(reviewCalls.length,0);
 assert.equal(await dialog.locator('input[name="nome_escola"]').inputValue(),"Escola QA");
 await page.keyboard.press("Escape");
 await page.getByText("Nova informação · Por validar",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Lista",exact:true}).click();
 await page.getByText("Nova informação · Por validar",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Abrir ficha",exact:true}).click();
 dialog=page.getByRole("dialog");
 await dialog.getByText("123456789",{exact:true}).waitFor();
 page.once("dialog",d=>d.accept());
 await dialog.getByRole("button",{name:"Validar e aplicar"}).click();
 await dialog.getByText("Dados institucionais · Validado",{exact:true}).waitFor();
 assert.equal(reviewCalls.length,1);
 assert.equal(reviewCalls[0].revision,1);
 await page.keyboard.press("Escape");
 await page.getByRole("button",{name:"Abrir ficha",exact:true}).waitFor();
 assert.equal(await page.getByText("Nova informação · Por validar",{exact:true}).count(),0);
 docs=[
  {id:"40000000-0000-4000-8000-000000000001",step_code:"planilhas",original_name:"Alunos QA.xlsx",intake_category:"alunos",status:"pendente",created_by:"escola",created_at:stamp,updated_at:stamp,preview:"sheet",rejection_reason:null},
  {id:"40000000-0000-4000-8000-000000000002",step_code:"planilhas",original_name:"Horários QA.pdf",intake_category:"horarios",status:"pendente",created_by:"escola",created_at:stamp,updated_at:stamp,preview:"media",rejection_reason:null}
 ];
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await page.getByRole("button",{name:"2 novos documentos · Por validar"}).click();
 dialog=page.getByRole("dialog");
 await dialog.getByRole("heading",{name:"Documentos recebidos"}).waitFor();
 const sheetDoc=dialog.locator("article").filter({hasText:"Alunos QA.xlsx"});
 const mediaDoc=dialog.locator("article").filter({hasText:"Horários QA.pdf"});
 await sheetDoc.getByRole("button",{name:"Visualizar",exact:true}).click();
 await sheetDoc.getByText("Aluno QA",{exact:true}).waitFor();
 assert.equal(await mediaDoc.getByRole("link",{name:"Visualizar",exact:true}).getAttribute("target"),"_blank");
 assert.match(await mediaDoc.getByRole("link",{name:"Descarregar",exact:true}).getAttribute("href"),/download$/);
 page.once("dialog",d=>d.accept());
 await sheetDoc.getByRole("button",{name:"Validar",exact:true}).click();
 await sheetDoc.getByText("Validado",{exact:true}).waitFor();
 await mediaDoc.getByRole("button",{name:"Pedir correcção",exact:true}).click();
 await mediaDoc.getByLabel("Motivo da correcção").fill("Actualize o horário");
 await mediaDoc.getByRole("button",{name:"Enviar pedido de correcção"}).click();
 await mediaDoc.getByText("Actualize o horário",{exact:true}).waitFor();
 await mediaDoc.getByText("A corrigir",{exact:true}).waitFor();
 assert.equal(docReviews.length,2);
 await page.keyboard.press("Escape");
 await page.getByRole("button",{name:"Abrir ficha",exact:true}).waitFor();

 await page.getByRole("button",{name:"Abrir ficha",exact:true}).click();
 dialog=page.getByRole("dialog");
 await dialog.getByRole("button",{name:"Dados e condições"}).waitFor();
 await dialog.getByRole("button",{name:"Editar próximo passo"}).click();
 await dialog.locator('textarea[name="proxima_acao"]').fill("Recolher dados");
 await dialog.locator('input[name="proxima_acao_data"]').fill("2026-12-09T19:27");
 await dialog.getByRole("button",{name:"Guardar próximo passo"}).click();
 await dialog.getByRole("button",{name:"Editar próximo passo"}).waitFor();
 assert.equal(lead.proxima_acao_data,"2026-12-09T18:27:00.000Z");
 await dialog.getByText("Recolher dados",{exact:true}).waitFor();
 await dialog.getByRole("button",{name:"Propostas",exact:true}).click();
 await dialog.getByText("Histórico de propostas").waitFor();
 await dialog.getByRole("button",{name:"Histórico",exact:true}).click();
 await dialog.locator("textarea").fill("Reunião confirmada");
 await dialog.getByRole("button",{name:"Registar",exact:true}).click();
 await dialog.getByText("Reunião confirmada",{exact:true}).waitFor();
 // Wait for the actual save completion, not just the history row. Escape is
 // intentionally ignored while saving; verify that the modal is really closed.
 await dialog.locator("textarea:not([disabled])").waitFor();
 await page.waitForFunction(()=>document.querySelector("[role=dialog] textarea")?.value==="");
 await page.keyboard.press("Escape");
 await dialog.waitFor({state:"hidden"});
 const operations=resp=>resp.url().includes("/api/super-admin/crm/operations?")&&resp.request().method()==="GET"&&resp.ok();
 // Establish a fresh zero-unread snapshot. Then simulate a message arriving
 // between two rapid focus events; the second must not be lost to throttling.
 const firstRefresh=page.waitForResponse(operations);
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await firstRefresh;
 replies.push({id:"90000000-0000-4000-8000-000000000002",sender_type:"escola",sender_name:"Director QA",message:"Mensagem nova da escola",created_at:stamp,unread:true});
 const unreadResponse=page.waitForResponse(async resp=>operations(resp)&&(await resp.json()).leads.some(l=>l.unread_messages===1),{timeout:5000});
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await unreadResponse;
 await page.getByRole("button",{name:"1 mensagem não lida",exact:true}).click({timeout:5000});
 dialog=page.getByRole("dialog");
 await dialog.getByText("Mensagem nova da escola",{exact:true}).waitFor();
 await dialog.getByRole("textbox",{name:"Responder"}).fill("Dados recebidos");
 await dialog.getByRole("button",{name:"Enviar resposta"}).click();
 await dialog.getByText("Dados recebidos",{exact:true}).waitFor();
 await dialog.getByRole("button",{name:"Marcar como lidas",exact:true}).waitFor();
 await dialog.getByRole("button",{name:"Marcar como lidas",exact:true}).click();
 await dialog.getByRole("button",{name:"Mensagens",exact:true}).waitFor();
 await page.keyboard.press("Escape");
 await page.getByRole("button",{name:"Apagar lead",exact:true}).click();
 await page.getByRole("dialog").getByRole("button",{name:"Apagar lead",exact:true}).click();
 await page.getByRole("button",{name:"Arquivados",exact:true}).click();
 await page.getByRole("button",{name:"Restaurar",exact:true}).click();
 await page.getByRole("dialog").getByRole("button",{name:"Restaurar",exact:true}).click();
 await page.getByRole("button",{name:"Ver activos",exact:true}).click();
 await page.getByRole("button",{name:"Abrir ficha",exact:true}).waitFor();
 assert.deepEqual(commands,["create","save","record_payment","convert","follow_up","note","archive","archive"]);
 assert.equal(errors.length,0,errors.join("\n"));
 console.log("CRM synthetic browser workflow passed",viewport.width);
 await context.close();
}
}finally{await browser.close();}
