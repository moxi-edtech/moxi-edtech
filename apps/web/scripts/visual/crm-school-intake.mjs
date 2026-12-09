import assert from "node:assert/strict";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||"playwright");
const browser=await chromium.launch({headless:true});
const origin=process.env.CRM_FIXTURE_ORIGIN||"http://127.0.0.1:62343";
const a="AAAA-BBBB-CCCC", b="DDDD-EEEE-FFFF", cancelled="GGGG-HHHH-IIII", id="20000000-0000-4000-8000-000000000001";
const stamp="2026-12-04T12:00:00Z";
try{
for(const viewport of [{width:390,height:844},{width:1280,height:900}]){
 const page=await browser.newPage({viewport});
 const errors=[];page.on("pageerror",e=>{errors.push(e.message);console.error("Browser error:",e.message);});page.on("dialog",d=>d.accept());
 let entries=[],uploads=[],messages=[];
 const logoBuffer=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ioAAAAASUVORK5CYII=","base64");
 const preview="data:image/png;base64,"+logoBuffer.toString("base64");
 const json=(r,data,status=200)=>r.fulfill({status,json:data});
 await page.route("**/api/onboarding/**",async r=>{
  const u=new URL(r.request().url()),parts=u.pathname.split("/"),last=parts.at(-1);
  if(last==="cursos"){return json(r,{cursos:[]});}
  if(last==="informacoes"){
    const token=parts.at(-2);
    if(r.request().method()==="GET")return json(r,{entries:token===a?entries:[],can_upload_logo:true});
    assert.equal(token,a);
    const ct=r.request().headers()["content-type"];let body,action="keep";
    if(ct.startsWith("multipart/form-data")){
      const form=await new Response(r.request().postDataBuffer(),{headers:{"Content-Type":ct}}).formData();
      body=JSON.parse(form.get("command"));action=form.get("logo_action");
      if(action==="replace"){assert.equal(form.get("logo").name,"logo.png");assert.equal(form.get("logo").type,"image/png");}
    }else body=r.request().postDataJSON();
    const old=entries.find(v=>v.section===body.section);
    assert.equal(body.revision,old?.revision??0);
    const has_logo=action==="replace"||(action==="keep"&&!!old?.has_logo);
    const e={...body,revision:body.revision+1,status:"pendente",reason:null,updated_at:stamp,has_logo,logo_preview:has_logo?preview:null};
    entries=[...entries.filter(v=>v.section!==body.section),e];return json(r,{revision:e.revision,status:e.status});
  }
  if(last==="upload"){assert.equal(parts.at(-2),a);const ct=r.request().headers()["content-type"];const form=await new Response(r.request().postDataBuffer(),{headers:{"Content-Type":ct}}).formData();uploads.push({id:"doc-"+String(uploads.length+1),step_code:"planilhas",status:"pendente",created_by:"escola",intake_category:"alunos",original_name:form.get("file").name,created_at:new Date(Date.parse(stamp)+uploads.length*1000).toISOString()});return json(r,{ok:true});}
  if(last==="messages"){
   const token=parts.at(-2);const visible=token===a?messages:[];
   if(r.request().method()==="PATCH"){assert.equal(token,a);const body=r.request().postDataJSON();for(const msg of visible)if(msg.sender_type!=="escola"&&body.ids.includes(msg.id))msg.unread=false;}
   return json(r,{status:"pendente",messages:visible,unread:visible.filter(m=>m.unread).length});
  }
  if(last==="help"){assert.equal(parts.at(-2),a);const m=r.request().postDataJSON(),doubt={id:"message",sender_type:"escola",sender_name:m.sender_name,message:m.message,created_at:stamp};messages.push(doubt);return json(r,{ok:true,doubt});}
  const token=last;
  return json(r,{ok:true,request:{id,escola_nome:token===a?"Escola QA A":token===b?"Escola QA B":"Pedido encerrado",status:token===cancelled?"cancelado":"pendente",tracking_token:token},steps:token===cancelled?[]:[{id:"1",step_code:"diagnostico",title:"Informações iniciais",status:"concluido",owner_type:"escola"},{id:"2",step_code:"planilhas",title:"Documentos",status:"pendente",owner_type:"escola"}],uploads:token===a?uploads:[],messages:token===a?messages:[],condicoes:null});
 });
 await page.route("**/api/super-admin/onboarding/"+id+"/informacoes",async r=>{
  if(r.request().method()==="PATCH"){const v=r.request().postDataJSON();const e=entries.find(i=>i.section===v.section);assert.equal(e.revision,v.revision);e.status=v.decision;e.reason=v.reason;return json(r,{ok:true});}
  return json(r,{request:{id,status:"pendente",updated_at:stamp},entries});
 });
 const open=()=>page.goto(origin+"/school-intake.html?token="+a);
 const select=(name,action)=>page.locator("div.border-b").filter({has:page.getByText(name,{exact:true})}).getByRole("button",{name:action,exact:true});
 await open();
 assert.equal(await page.getByText("Pagamentos e dívidas",{exact:true}).count(),0);
 await select("Dados institucionais","Preencher").click();
 const institutional=page.locator("div.border-b").filter({has:page.getByText("Dados institucionais",{exact:true})});
 await institutional.locator("form#intake-instituicao").waitFor();
 assert.equal(await select("Dados institucionais","Fechar").getAttribute("aria-expanded"),"true");
 assert.equal(await page.locator("form").filter({has:page.locator('input[name="escola_nif"]')}).count(),1);
 await institutional.locator('input[type="file"]').setInputFiles({name:"logo.png",mimeType:"image/png",buffer:logoBuffer});
 await institutional.getByAltText("Logótipo da escola",{exact:true}).waitFor();
 const data={escola_nif:"123456789",escola_provincia:"Benguela",escola_municipio:"Benguela",escola_morada:"Rua QA",escola_email:"escola@test.invalid",escola_tel:"923000000",director_nome:"Director QA",director_tel:"923000001"};
 for(const [k,v] of Object.entries(data))await page.locator('input[name="'+k+'"]').fill(v);
 await select("Contactos dos responsáveis","Preencher").click();
 const contactDraft=page.locator("#intake-contactos");
 await contactDraft.getByRole("button",{name:"Adicionar responsável"}).click();
 await contactDraft.getByLabel("Nome completo").fill("Rascunho preservado");
 await select("Estrutura académica","Preencher").click();
 const structureDraft=page.locator("#intake-estrutura");
 await structureDraft.getByLabel("Ano lectivo").fill("2026");
 await institutional.getByRole("button",{name:"Guardar e enviar"}).click();
 await select("Dados institucionais","Rever").waitFor();
 assert.equal(await contactDraft.getByLabel("Nome completo").inputValue(),"Rascunho preservado");
 assert.equal(await structureDraft.getByLabel("Ano lectivo").inputValue(),"2026");
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 assert.equal(await contactDraft.getByLabel("Nome completo").inputValue(),"Rascunho preservado");
 await contactDraft.getByRole("button",{name:"Cancelar",exact:true}).click();
 assert.equal(await structureDraft.getByLabel("Ano lectivo").inputValue(),"2026");
 await structureDraft.getByRole("button",{name:"Cancelar",exact:true}).click();
 await select("Dados institucionais","Rever").waitFor();
 assert.equal(entries.find(e=>e.section==="instituicao").has_logo,true);
 await select("Dados institucionais","Rever").click();
 await institutional.getByAltText("Logótipo da escola",{exact:true}).waitFor();
 await institutional.getByRole("button",{name:"Remover",exact:true}).click();
 assert.equal(await institutional.getByAltText("Logótipo da escola",{exact:true}).count(),0);
 // Cancel restores the saved logo, not the unsaved removal.
 await institutional.getByRole("button",{name:"Cancelar",exact:true}).click();
 await select("Dados institucionais","Rever").click();
 await institutional.getByAltText("Logótipo da escola",{exact:true}).waitFor();
 await select("Dados institucionais","Fechar").click();
 await select("Contactos dos responsáveis","Preencher").click();
 await page.locator("div.border-b").filter({has:page.getByText("Contactos dos responsáveis",{exact:true})}).locator("form#intake-contactos").waitFor();
 await page.getByRole("button",{name:"Adicionar responsável"}).click();
 await page.getByLabel("Nome completo").fill("Secretária QA");
 await page.getByLabel("Cargo institucional").fill("Chefe da Secretaria Geral");
 await page.getByLabel("Departamento / órgão").fill("Direcção do Colégio");
 await page.getByLabel("Perfil de acesso pretendido").selectOption("secretaria");
 await page.getByLabel("E-mail",{exact:true}).fill("qa@test.invalid");
 await page.getByLabel("Telefone",{exact:true}).fill("923000002");
 await page.getByRole("button",{name:"Guardar e enviar"}).click();
 await select("Contactos dos responsáveis","Rever").waitFor();
 await select("Estrutura académica","Preencher").click();
 await page.locator("div.border-b").filter({has:page.getByText("Estrutura académica",{exact:true})}).locator("form#intake-estrutura").waitFor();
 await page.getByLabel("Ano lectivo").fill("2026");
 await page.getByRole("button",{name:"O meu curso não aparece"}).click();
 await page.getByLabel("Nome do curso").fill("Ensino Primário");
 await page.getByLabel("Classe",{exact:true}).fill("1.ª Classe");
 await page.getByLabel("Disciplinas, uma por linha").fill("Matemática");
 await page.getByRole("button",{name:"Adicionar turma"}).click();
 await page.getByLabel("Turma ou código").fill("A");
 await page.locator("select").filter({has:page.locator('option[value="M"]')}).selectOption("M");
 await page.getByLabel("Sala",{exact:true}).fill("1");
 await page.getByRole("button",{name:"Guardar e enviar"}).click();
 await select("Estrutura académica","Rever").waitFor();
 assert.equal(entries.length,3);
 await page.goto(origin+"/school-intake.html?admin=1");
 const section=page.locator("details").filter({hasText:"Dados institucionais"});
 await section.locator("summary").click();
 await section.getByText("123456789",{exact:true}).waitFor();
 await section.getByAltText("Logótipo enviado pela escola").waitFor();
 await section.getByRole("button",{name:"Validar e aplicar"}).click();
 await section.getByText("Dados institucionais · Validado",{exact:true}).waitFor();
 const contacts=page.locator("details").filter({hasText:"Contactos dos responsáveis"});
 await contacts.locator("summary").click();
 await contacts.getByRole("button",{name:"Preparar correcção"}).click();
 await contacts.getByLabel("Motivo da correcção").fill("Confirme o telefone");
 await contacts.getByLabel("Telefone",{exact:true}).check();
 await contacts.getByRole("button",{name:"Pedir correcção"}).click();
 await contacts.getByText("Contactos dos responsáveis · A corrigir",{exact:true}).waitFor();
 await contacts.getByText(/Chefe da Secretaria Geral/).waitFor();
 await contacts.getByText("Perfil pretendido: Secretaria",{exact:true}).waitFor();
 await open();
 await page.getByText("Tem 1 informação por corrigir",{exact:true}).waitFor();
 await page.getByText(/Campos a corrigir: Telefone/).waitFor();
 await page.getByRole("button",{name:"Ver correcções"}).click();
 await select("Contactos dos responsáveis","Corrigir").click();
 assert.equal(await page.getByLabel("E-mail",{exact:true}).inputValue(),"qa@test.invalid");
 assert.equal(await page.getByLabel("Cargo institucional").inputValue(),"Chefe da Secretaria Geral");
 assert.equal(await page.getByLabel("Departamento / órgão").inputValue(),"Direcção do Colégio");
 assert.equal(await page.getByLabel("Perfil de acesso pretendido").inputValue(),"secretaria");
 await page.getByLabel("Telefone",{exact:true}).fill("923000003");
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 assert.equal(await page.getByLabel("Telefone",{exact:true}).inputValue(),"923000003");
 await page.getByRole("button",{name:"Reenviar correcção"}).click();
 await select("Contactos dos responsáveis","Rever").waitFor();
 assert.equal(entries.find(v=>v.section==="contactos").revision,2);
 assert.equal(await page.getByText("Tem 1 informação por corrigir",{exact:true}).count(),0);
 // A new review arrives while the portal is already open.
 const institutionEntry=entries.find(v=>v.section==="instituicao");
 institutionEntry.status="corrigir";institutionEntry.reason="Campos a corrigir: NIF\nConfirme o NIF";
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await page.getByText("Tem 1 informação por corrigir",{exact:true}).waitFor();
 await select("Dados institucionais","Corrigir").click();
 assert.equal(await institutional.locator('input[name="escola_nif"]').getAttribute("aria-invalid"),"true");
 assert.equal(await institutional.locator('input[name="escola_nif"]').inputValue(),"123456789");
 assert.equal(await institutional.locator('input[name="escola_provincia"]').getAttribute("aria-invalid"),null);
 await institutional.getByRole("button",{name:"Fechar",exact:true}).click();

 await page.getByText("Lista de alunos e turmas",{exact:true}).locator("..").getByRole("button",{name:"Enviar",exact:true}).click();
 await page.getByLabel("Escolher ficheiro").setInputFiles({name:"alunos-qa.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4 synthetic fixture")});
 await page.getByRole("button",{name:"Enviar ficheiro"}).click();
 await page.getByText("alunos-qa.pdf",{exact:true}).first().waitFor();
 // The upload response renders the filename before handleUpload's finally clears
 // uploading. Focus refresh deliberately ignores busy uploads; wait for the
 // actual idle control, not just the filename, before simulating an external review.
 await page.locator('button[aria-label="Actualizar acompanhamento"]:not(:disabled)').waitFor({state:"visible"});
 assert.equal(uploads.length,1);
 uploads[0].status="rejeitado";uploads[0].rejection_reason="Envie a lista actualizada";
 await Promise.all([
   page.waitForResponse(response=>new URL(response.url()).pathname==="/api/onboarding/acompanhar/"+a && response.request().method()==="GET" && response.ok()),
   page.evaluate(()=>window.dispatchEvent(new Event("focus"))),
 ]);
 await page.getByText("Tem 1 documento por corrigir",{exact:true}).waitFor();
 const docsPanel=page.locator("#documentos-implementacao");
 await docsPanel.getByText("Envie a lista actualizada",{exact:true}).waitFor();
 await docsPanel.getByRole("button",{name:"Corrigir",exact:true}).click();
 await page.getByLabel("Escolher ficheiro").setInputFiles({name:"alunos-qa-corrigido.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.4 corrected fixture")});
 await page.getByRole("button",{name:"Enviar ficheiro"}).click();
 await docsPanel.getByText("alunos-qa-corrigido.pdf",{exact:true}).waitFor();
 assert.equal(await page.getByText("Tem 1 documento por corrigir",{exact:true}).count(),0);

 await page.getByRole("button",{name:"Ajuda",exact:true}).click();
 await page.getByLabel("Nome e cargo").fill("Director QA");
 await page.getByLabel("Mensagem",{exact:true}).fill("Dados para validação");
 await page.getByRole("button",{name:"Enviar mensagem"}).click();
 await page.getByText("Dados para validação",{exact:true}).waitFor();
 // The inbox coalesces focus events within 750ms. The previous upload/focus
 // and the send-triggered refresh must finish before simulating a new arrival.
 await page.waitForTimeout(800);
 messages.push({id:"90000000-0000-4000-8000-000000000001",sender_type:"klasse",sender_name:"Equipa KLASSE",message:"Resposta nova da equipa",created_at:stamp,unread:true});
 await Promise.all([
   page.waitForResponse(response=>new URL(response.url()).pathname==="/api/onboarding/acompanhar/"+a+"/messages"&&response.request().method()==="GET"&&response.ok()),
   page.evaluate(()=>window.dispatchEvent(new Event("focus"))),
 ]);
 await page.getByRole("button",{name:"Ler mensagens",exact:true}).waitFor();
 await open();
 await page.getByRole("button",{name:"Ler mensagens",exact:true}).click();
 await page.getByText("Resposta nova da equipa",{exact:true}).waitFor();
 await page.getByRole("button",{name:"Marcar como lidas",exact:true}).click();
 await page.getByRole("button",{name:"Ler mensagens",exact:true}).waitFor({state:"detached"});
 await open();
 assert.equal(await page.getByRole("button",{name:"Ler mensagens",exact:true}).count(),0);
 await page.goto(origin+"/school-intake.html?token="+b);
 await select("Dados institucionais","Preencher").waitFor();
 assert.equal(await page.getByText("alunos-qa.pdf",{exact:true}).count(),0);
 assert.equal(await page.getByText("Dados para validação",{exact:true}).count(),0);
 await page.goto(origin+"/school-intake.html?token="+cancelled);
 await page.getByRole("heading",{name:"Pedido encerrado",exact:true}).first().waitFor();
 assert.equal(await page.getByRole("button",{name:"Preencher"}).count(),0);
 assert.equal(errors.length,0,errors.join("\n"));
 console.log("School intake and admin review synthetic browser PASS",viewport.width);
 await page.close();
}
}finally{await browser.close();}
