import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {constants, createCipheriv, createDecipheriv, createHash, createHmac, generateKeyPairSync, publicEncrypt, randomBytes} from "node:crypto";
import ts from "typescript";
// Actual HTTP handlers + crypto/config/router/store wrappers. All external
// boundaries are stubs. No network request, real credential, account or phone.
const root=new URL("../../src/",import.meta.url);
const stub=s=>"data:text/javascript,"+encodeURIComponent(s);
const cache=new Map();
const boundary=new Map([
 ["next/server",stub("export const NextResponse={json:(v,init)=>Response.json(v,init)}")],
 ["server-only",stub("export{}")],
 ["@/lib/supabaseServerRole",stub("export const supabaseServerRole=()=>globalThis.__waHttp.admin")],
 ["@/lib/mailer",stub("export const buildKlasseEmailHtml=x=>x.bodyHtml;export const sendMail=x=>globalThis.__waHttp.mail(x)")],
]);
function compile(url){
 if(cache.has(url.href))return cache.get(url.href);
 const source=readFileSync(url,"utf8");
 const result=ts.transpileModule(source,{fileName:url.pathname,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},transformers:{before:[ctx=>file=>ts.visitNode(file,function visit(node){
 if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier)){
 if(node.importClause?.isTypeOnly)return undefined;
 const spec=node.moduleSpecifier.text;
 if(spec.startsWith("node:"))return node;
 let target=boundary.get(spec);
 if(!target&&spec.startsWith("@/lib/server/"))target=compile(new URL(spec.slice(2)+".ts",root));
 if(!target&&spec.startsWith("."))target=compile(new URL(spec.endsWith(".mjs")?spec.replace(/\.mjs$/,".mts"):spec+".ts",url));
 assert.ok(target,"unexpected import: "+spec);
 return ctx.factory.updateImportDeclaration(node,node.modifiers,node.importClause,ctx.factory.createStringLiteral(target),node.attributes);
 }
 return ts.visitEachChild(node,visit,ctx);
 })]}});
 const out=stub(result.outputText);cache.set(url.href,out);return out;
}
const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
const phone="244900000931", account="qa-account", email="qa@example.invalid";
const env={WHATSAPP_CLOUD_ENABLED:"true",WHATSAPP_CLOUD_TOKEN:"fixture-not-real",WHATSAPP_CLOUD_PHONE_NUMBER_ID:"100001",
 WHATSAPP_RESET_ENABLED:"true",WHATSAPP_RESET_FLOW_ID:"100002",NEXT_PUBLIC_APP_URL:"https://app.klasse.ao",
 WHATSAPP_META_APP_SECRET:"x".repeat(32),WHATSAPP_WEBHOOK_VERIFY_TOKEN:"y".repeat(32),
 WHATSAPP_FLOW_PRIVATE_KEY_PEM:privateKey.export({format:"pem",type:"pkcs8"}).toString(),
 WHATSAPP_CENTRAL_ENABLED:"true",WHATSAPP_CENTRAL_FLOW_ID:"100003",WHATSAPP_CENTRAL_SUPORTE_ENABLED:"true",WHATSAPP_CENTRAL_PLANOS_ENABLED:"true",WHATSAPP_CENTRAL_FORMACAO_ENABLED:"true",WHATSAPP_CENTRAL_HUMANO_ENABLED:"true",WHATSAPP_CENTRAL_NOTIFY_EMAIL:"internal@example.invalid",
 WHATSAPP_COBRANCA_ENABLED:"true",WHATSAPP_COBRANCA_FLOW_ID:"100004",WHATSAPP_COBRANCA_PROVIDER_ENABLED:"true",WHATSAPP_COBRANCA_PROVIDER_BASE_URL:"https://provider.invalid",
 WHATSAPP_COBRANCA_PROVIDER_API_KEY:"fixture-key-not-real-123456789",WHATSAPP_COBRANCA_ENTIDADE:"12345",WHATSAPP_COBRANCA_WEBHOOK_SECRET:"s".repeat(40)};
const hash=t=>createHash("sha256").update(t).digest("hex");
const sign=(s,key=env.WHATSAPP_META_APP_SECRET)=>"sha256="+createHmac("sha256",key).update(s).digest("hex");
function req(path,body,sig,headers={}){
 return new Request("https://qa.invalid"+path,{method:"POST",body,headers:{"x-hub-signature-256":sig??sign(body),...headers}});
}
const token="x".repeat(43), cbToken="b".repeat(43);
function fixture(){
 const calls=[],out=[],mails=[],provider=[],auth=[],seen=new Set(),sessions=new Map([[hash(token),{phone,account_id:account,escola_id:"qa-school",kind:"central"}],[hash(cbToken),{phone,account_id:account,escola_id:"qa-school",kind:"cobranca"}]]),resetSessions=new Set(),resetTokens=new Map(),tickets=new Map();
 let reference=null,paid=false,failAuth=false,feedback=null,booked=false;
 const fixtures={
  "academic_whatsapp_revoke_phone_v1":a=>true,
  "academic_whatsapp_status_v1":a=>true,
  "klasse_whatsapp_claim_message_v1":a=>{if(seen.has(a.p_message_id))return false;seen.add(a.p_message_id);return true;},
  "klasse_whatsapp_reset_resolve_v1":a=>({account_id:a.p_phone===phone?account:null,rate_limited:false}),
  "klasse_whatsapp_flow_session_issue_v1":a=>{resetSessions.add(a.p_token_hash);return true;},
  "klasse_whatsapp_reset_issue_v1":a=>{if(!resetSessions.delete(a.p_flow_token_hash))return {issued:false};resetTokens.set(a.p_token_hash,false);return {issued:true,phone,email};},
  "klasse_whatsapp_reset_claim_v1":a=>{if(resetTokens.get(a.p_token_hash)!==false)return {account_id:null};resetTokens.set(a.p_token_hash,true);return {account_id:account,email};},
  "klasse_whatsapp_reset_complete_v1":a=>true,
  "klasse_central_session_issue_v1":a=>{sessions.set(a.p_token_hash,{phone:a.p_phone,account_id:account,escola_id:"qa-school",kind:"central"});return true;},
  "klasse_cobranca_session_issue_v1":a=>{sessions.set(a.p_token_hash,{phone:a.p_phone,account_id:account,escola_id:"qa-school",kind:"cobranca"});return true;},
  "klasse_central_session_touch_v1":a=>sessions.get(a.p_token_hash)??null,
  "klasse_central_ticket_create_v1":a=>{const old=tickets.has(a.p_idempotency_key);tickets.set(a.p_idempotency_key,true);return {created:!old,referencia:"QA-0001"};},
  "klasse_central_hint_claim_v1":a=>true,
  "klasse_central_agenda_available_v1":a=>[{id:"123e4567-e89b-12d3-a456-426614174000",starts_at:"2026-12-28T13:00:00Z"}],
  "klasse_central_agenda_book_v1":a=>{if(a.p_session_hash!==hash(token)||a.p_slot!=="123e4567-e89b-12d3-a456-426614174000")return {confirmed:false};const created=!booked;booked=true;return {confirmed:true,created,starts_at:"2026-12-28T13:00:00Z"};},
  "klasse_central_ticket_status_v1":a=>a.p_session_hash===hash(token)&&a.p_reference==="KLS-000001"?{status:"resolvido",rated:feedback!==null}:null,
  "klasse_central_ticket_rate_v1":a=>{if(a.p_session_hash!==hash(token)||a.p_reference!=="KLS-000001"||a.p_rating<1||a.p_rating>5)return false;if(feedback===null)feedback=a.p_rating;return feedback===a.p_rating;},
  "klasse_central_onboarding_status_v1":a=>a.p_session_hash===hash(token)&&a.p_code==="QA01-TEST-0001"?{status:"em_configuracao",steps:[{step_code:"diagnostico",status:"concluido",owner_type:"escola"},{step_code:"planilhas",status:"pendente",owner_type:"escola"}]}:null,
  "klasse_cobranca_identity_v1":a=>({account_id:account,escola_id:"123e4567-e89b-12d3-a456-426614174000",escola_nome:"Escola QA",rate_limited:false}),
  "klasse_cobranca_charge_v1":a=>({found:true,escola_nome:"Escola QA",due_on:"2027-01-05",period_end:"2027-01-31",amount_kz:80000,estado:"aberta"}),
  "klasse_cobranca_reference_claim_v1":a=>reference?{outcome:"existing",...reference}:{outcome:"claimed",claim_id:"qa-claim",amount_kz:80000},
  "klasse_cobranca_reference_attach_v1":a=>{reference={entidade:a.p_entidade,referencia:a.p_referencia,amount_kz:80000,expires_at:a.p_expires_at};return true;},
  "klasse_cobranca_reference_fail_v1":a=>true,
  "klasse_cobranca_webhook_confirm_v1":a=>{if(a.p_amount_kz!==80000)return {outcome:"rejected",reason:"amount_mismatch"};const already=paid;paid=true;return {outcome:already?"already_paid":"paid"};}
 };
 return {calls,out,mails,provider,auth,resetSessions,resetTokens,
  admin:{rpc:async(name,args)=>{calls.push({name,args});assert.ok(fixtures[name],"unexpected RPC "+name);return {data:fixtures[name](args),error:null};},auth:{admin:{updateUserById:async(id,payload)=>{auth.push({id,payload});return {error:failAuth?Error("synthetic auth reject"):null};}}}},
  set failAuth(v){failAuth=v;},
  mail:async m=>{mails.push(m);return {ok:true};},
  fetch:async(url,init)=>{const body=JSON.parse(init.body);if(url==="https://graph.facebook.com/v25.0/100001/messages"){assert.equal(init.headers.Authorization,"Bearer fixture-not-real");out.push(body);return Response.json({messages:[{id:"wamid.qa"}]});}if(url==="https://provider.invalid/references"){provider.push({body,headers:init.headers});return Response.json({entidade:"12345",referencia:"123456789",expires_at:new Date(Date.now()+86400000).toISOString(),provider_ref:"qa-ref"});}throw Error("network denied: "+url);}
 };
}
const webhook=await import(compile(new URL("app/api/whatsapp/webhook/route.ts",root)));
const flow=await import(compile(new URL("app/api/whatsapp/flow/route.ts",root)));
const reset=await import(compile(new URL("app/api/auth/whatsapp-reset/route.ts",root)));
const payment=await import(compile(new URL("app/api/whatsapp/cobranca/webhook/route.ts",root)));
function scope(t){const old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);const f=globalThis.__waHttp=fixture();const prev=globalThis.fetch;globalThis.fetch=f.fetch;
 t.after(()=>{globalThis.fetch=prev;delete globalThis.__waHttp;for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});return f;}
function inbound(id,text,number="100001",from=phone){return JSON.stringify({entry:[{changes:[{value:{metadata:{phone_number_id:number},messages:[{id,from,type:"text",text:{body:text}}]}}]}]});}
async function exchange(payload,{badSig=false,badCipher=false}={}){
 const aesKey=randomBytes(16),iv=randomBytes(16);
 const cipher=createCipheriv("aes-128-gcm",aesKey,iv);
 const data=Buffer.concat([cipher.update(JSON.stringify(payload)),cipher.final(),cipher.getAuthTag()]);
 if(badCipher)data[0]^=1;
 const body=JSON.stringify({encrypted_flow_data:data.toString("base64"),encrypted_aes_key:publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256"},aesKey).toString("base64"),initial_vector:iv.toString("base64")});
 const res=await flow.POST(req("/api/whatsapp/flow",body,badSig?"sha256=00":sign(body)));
 if(res.status!==200)return {status:res.status,body:await res.text()};
 const encrypted=Buffer.from(await res.text(),"base64");
 const dec=createDecipheriv("aes-128-gcm",aesKey,Buffer.from(iv.map(b=>b^255)));dec.setAuthTag(encrypted.subarray(-16));
 return {status:res.status,body:JSON.parse(Buffer.concat([dec.update(encrypted.subarray(0,-16)),dec.final()]).toString("utf8")),cache:res.headers.get("cache-control")};
}
test("webhook real: challenge, assinatura, número wrong, gates, routing, replay",async t=>{
 const f=scope(t);
 const good=await webhook.GET(new Request("https://qa.invalid/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token="+env.WHATSAPP_WEBHOOK_VERIFY_TOKEN+"&hub.challenge=qa"));assert.equal(await good.text(),"qa");
 assert.equal((await webhook.GET(new Request("https://qa.invalid/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong"))).status,403);
 assert.equal((await webhook.POST(req("/api/whatsapp/webhook",inbound("1","senha"),"sha256=bad"))).status,401);
 await webhook.POST(req("/api/whatsapp/webhook",inbound("2","senha","999")));assert.equal(f.calls.length,0);
 process.env.WHATSAPP_CLOUD_ENABLED="false";await webhook.POST(req("/api/whatsapp/webhook",inbound("3","senha")));assert.equal(f.calls.length,0);process.env.WHATSAPP_CLOUD_ENABLED="true";
 for(const [id,word,flowId] of [["a","senha","100002"],["b","ajuda","100003"],["c","mensalidade","100004"],["d","Recuperar acesso","100002"],["e","Facturação electrónica","100003"],["f","Mensalidade KLASSE","100004"]]){
  const body=inbound(id,word);assert.equal((await webhook.POST(req("/api/whatsapp/webhook",body))).status,200);assert.equal(f.out.at(-1).interactive.action.parameters.flow_id,flowId);
  const n=f.out.length;await webhook.POST(req("/api/whatsapp/webhook",body));assert.equal(f.out.length,n);
 }
 assert.equal(f.out.length,6);assert.equal(f.provider.length,0);
});
test("Flow real: RSA/AES ping, assinatura e GCM inválidos sem efeitos",async t=>{
 const f=scope(t);process.env.WHATSAPP_CLOUD_ENABLED="false";
 const good=await exchange({version:"4.0",action:"ping"});assert.deepEqual(good.body,{data:{status:"active"}});assert.equal(good.cache,"no-store");
 assert.equal((await exchange({action:"ping"},{badSig:true})).status,432);
 assert.equal((await exchange({action:"ping"},{badCipher:true})).status,421);
 assert.equal(f.calls.length,0);assert.equal(f.out.length,0);
});
test("reset real: token de uso único, fragmento, Origin, replay e Auth Admin fictício",async t=>{
 const f=scope(t);await webhook.POST(req("/api/whatsapp/webhook",inbound("reset","senha")));const ft=f.out[0].interactive.action.parameters.flow_token;
 const init=await exchange({version:"3.0",action:"INIT",flow_token:ft});assert.equal(init.body.screen,"CONFIRM");
 const submit={version:"3.0",action:"data_exchange",screen:"CONFIRM",flow_token:ft,data:{confirm:true}};await exchange({...submit,data:{confirm:false}});assert.equal(f.out.length,1);assert.equal((await exchange(submit)).body.screen,"DONE");assert.equal(f.out.length,2);
 const link=f.out[1].text.body.match(/#t=([\w-]+)/)[1];assert.ok(link);assert.equal(f.resetTokens.get(hash(link)),false);
 await exchange(submit);assert.equal(f.out.length,2);
 const data=JSON.stringify({token:link,password:"fixture-password-not-real"});
 assert.equal((await reset.POST(req("/api/auth/whatsapp-reset",data,undefined,{origin:"https://evil.invalid"}))).status,403);
 assert.equal(f.auth.length,0);assert.equal((await reset.POST(req("/api/auth/whatsapp-reset",data,undefined,{origin:env.NEXT_PUBLIC_APP_URL}))).status,200);
 assert.equal((await reset.POST(req("/api/auth/whatsapp-reset",data,undefined,{origin:env.NEXT_PUBLIC_APP_URL}))).status,400);assert.equal(f.auth.length,1);assert.equal(f.mails.length,2);
});
test("Central real: sessão, menu, gate do serviço, suporte e replay sem segunda notificação",async t=>{
 const f=scope(t);assert.equal((await exchange({version:"4.0",action:"INIT",flow_token:token})).body.screen,"HOME");
 const select={version:"4.0",action:"data_exchange",screen:"HOME",flow_token:token,data:{servico:"suporte"}};
 process.env.WHATSAPP_CENTRAL_SUPORTE_ENABLED="false";assert.equal((await exchange(select)).body.screen,"DONE");process.env.WHATSAPP_CENTRAL_SUPORTE_ENABLED="true";assert.equal((await exchange(select)).body.screen,"SUPORTE");
 const submit={version:"4.0",action:"data_exchange",screen:"SUPORTE",flow_token:token,data:{categoria:"erro_plataforma",descricao:"Descrição fictícia suficiente",nome:"QA",escola:"Escola fictícia",phone:"999999999"}};
 const r=await exchange(submit);assert.match(r.body.data.message,/QA-0001/);await exchange(submit);assert.equal(f.mails.length,1);
 assert.ok(f.calls.filter(c=>c.name==="klasse_central_ticket_create_v1").every(c=>c.args.p_phone===phone));assert.equal(f.provider.length,0);
});
test("Cobrança real: roteamento sessão, valor servidor, sem fornecedor, referência persistida e replay",async t=>{
 const f=scope(t);const init=await exchange({version:"4.0",action:"INIT",flow_token:cbToken,data:{escola_id:"evil",portal_url:"https://evil.invalid"}});assert.equal(init.body.screen,"INICIO");assert.equal(init.body.data.portal_url,"https://app.klasse.ao/escola/123e4567-e89b-12d3-a456-426614174000/operacoes/configuracoes/assinatura");assert.equal(f.provider.length,0);
 const charge={version:"4.0",action:"data_exchange",screen:"INICIO",flow_token:cbToken,data:{acao:"ver_mensalidade",amount_kz:1}};
 assert.equal((await exchange(charge)).body.data.valor,"80.000 Kz");
 const pay={version:"4.0",action:"data_exchange",screen:"MENSALIDADE",flow_token:cbToken,data:{acao:"pagar",amount_kz:1}};
 process.env.WHATSAPP_COBRANCA_PROVIDER_ENABLED="false";assert.equal((await exchange(pay)).body.screen,"DONE");assert.equal(f.calls.filter(c=>c.name==="klasse_cobranca_reference_claim_v1").length,0);process.env.WHATSAPP_COBRANCA_PROVIDER_ENABLED="true";
 const r=await exchange(pay);assert.equal(r.body.screen,"REFERENCIA");assert.equal(f.provider[0].body.amount_kz,80000);assert.equal(f.provider[0].headers["Idempotency-Key"],"qa-claim");
 assert.equal((await exchange(pay)).body.screen,"REFERENCIA");assert.equal(f.provider.length,1);
 const wrong={...pay,flow_token:token};assert.equal((await exchange(wrong)).body.screen,"DONE");assert.equal(f.provider.length,1);
});
test("Webhook pagamento real: assinatura inválida, valor rejeitado, confirmação e replay",async t=>{
 const f=scope(t);const post=(amount,valid=true)=>{const body=JSON.stringify({event_id:"qa-event",status:"paid",entidade:"12345",referencia:"123456789",amount_kz:amount,paid_on:"2026-12-27"});return payment.POST(req("/api/whatsapp/cobranca/webhook",body,undefined,{"x-klasse-payment-signature":valid?sign(body,env.WHATSAPP_COBRANCA_WEBHOOK_SECRET):"bad"}));};
 assert.equal((await post(80000,false)).status,401);assert.equal(f.calls.length,0);
 assert.equal((await post(1)).status,422);assert.deepEqual(await(await post(80000)).json(),{ok:true,already_paid:false});assert.deepEqual(await(await post(80000)).json(),{ok:true,already_paid:true});
});
test("defesa: protocolo não reconhecido não inicia reset",async t=>{
 const f=scope(t);const r=await exchange({version:"99.0",action:"INIT",flow_token:token});assert.notEqual(r.body?.screen,"CONFIRM");assert.equal(f.calls.length,0);
});
test("defesa: sessão inválida toca armazenamento uma única vez",async t=>{
 const f=scope(t);const r=await exchange({version:"4.0",action:"INIT",flow_token:"z".repeat(43)});assert.equal(r.body.screen,"DONE");assert.equal(f.calls.filter(c=>c.name==="klasse_central_session_touch_v1").length,1);
});
test("reconciliação: desligar novas referências não pode recusar confirmação assinada já existente",async t=>{
 const f=scope(t);process.env.WHATSAPP_COBRANCA_PROVIDER_ENABLED="false";process.env.WHATSAPP_COBRANCA_ENABLED="false";process.env.WHATSAPP_CLOUD_ENABLED="false";const body=JSON.stringify({event_id:"qa-existing",status:"paid",entidade:"12345",referencia:"123456789",amount_kz:80000,paid_on:"2026-12-27"});
 const r=await payment.POST(req("/api/whatsapp/cobranca/webhook",body,undefined,{"x-klasse-payment-signature":sign(body,env.WHATSAPP_COBRANCA_WEBHOOK_SECRET)}));assert.equal(r.status,200);assert.equal(f.calls.filter(c=>c.name==="klasse_cobranca_webhook_confirm_v1").length,1);
});

test("gates todos desligados: exchanges sem efeito; webhook sem segredo não confirma",async t=>{
const f=scope(t);process.env.WHATSAPP_CLOUD_ENABLED="false";process.env.WHATSAPP_CENTRAL_ENABLED="false";process.env.WHATSAPP_COBRANCA_ENABLED="false";
assert.equal((await exchange({version:"4.0",action:"INIT",flow_token:token})).body.screen,"DONE");assert.equal(f.calls.length,0);
process.env.WHATSAPP_COBRANCA_WEBHOOK_SECRET="";const body=JSON.stringify({event_id:"qa-existing",status:"paid",entidade:"12345",referencia:"123456789",amount_kz:80000,paid_on:"2026-12-27"});
assert.equal((await payment.POST(req("/api/whatsapp/cobranca/webhook",body,undefined,{"x-klasse-payment-signature":sign(body,env.WHATSAPP_COBRANCA_WEBHOOK_SECRET)}))).status,503);assert.equal(f.calls.length,0);
});

test("Central: informações de planos, Fiscal e primeiros passos sem ler dados privados",async t=>{
 const f=scope(t);
 const p=await exchange({version:"4.0",action:"data_exchange",screen:"HOME",flow_token:token,data:{servico:"planos",amount_kz:1}});
 assert.equal(p.body.screen,"PLANOS");assert.match(p.body.data.essencial,/80\.000 Kz/);assert.match(p.body.data.profissional,/140\.000 Kz/);assert.match(p.body.data.premium,/185\.000 Kz/);assert.match(p.body.data.fiscal,/10\.000 Kz/);
 assert.ok(f.calls.every(c=>c.name==="klasse_central_session_touch_v1"));
 const start=await exchange({version:"4.0",action:"data_exchange",screen:"HOME",flow_token:token,data:{servico:"formacao"}});
 assert.equal(start.body.screen,"PRIMEIROS_PASSOS");
 const form=await exchange({version:"4.0",action:"data_exchange",screen:"PRIMEIROS_PASSOS",flow_token:token,data:{proximo:"formacao"}});
 assert.equal(form.body.screen,"FORMACAO");
 process.env.WHATSAPP_CENTRAL_FORMACAO_ENABLED="false";
 assert.equal((await exchange({version:"4.0",action:"data_exchange",screen:"PRIMEIROS_PASSOS",flow_token:token,data:{proximo:"humano"}})).body.screen,"DONE");
 assert.ok(f.calls.every(c=>c.name==="klasse_central_session_touch_v1"));assert.equal(f.out.length,0);assert.equal(f.provider.length,0);
});

test("simulador WhatsApp: preço final sem criar lead, pagamento ou consultar dados privados",async t=>{
 const f=scope(t);
 const send=(screen,data)=>exchange({version:"4.0",action:"data_exchange",screen,flow_token:token,data});
 assert.equal((await send("PLANOS",{proximo:"simular"})).body.screen,"SIMULAR");
 const quote=await send("SIMULAR",{alunos:"2000",plano:"premium",periodo:"anual",fiscal:"sim",valor:1});
 assert.equal(quote.body.screen,"SIMULACAO");
 assert.equal(quote.body.data.valor,"1.970.000 Kz/ano");
 assert.match(quote.body.data.titulo,/Premium/);
 assert.equal((await send("SIMULACAO",{proximo:"simular"})).body.screen,"SIMULAR");
 process.env.WHATSAPP_CENTRAL_PLANOS_ENABLED="false";
 assert.equal((await send("SIMULAR",{alunos:"10",plano:"essencial",periodo:"mensal",fiscal:"nao"})).body.screen,"DONE");
 assert.ok(f.calls.every(c=>c.name==="klasse_central_session_touch_v1"));assert.equal(f.out.length,0);assert.equal(f.provider.length,0);
});
test("acompanhamento: sessão, serviço, referência e avaliação; não aceita telefone do cliente",async t=>{
 const f=scope(t);
 const send=(screen,data)=>exchange({version:"4.0",action:"data_exchange",screen,flow_token:token,data});
 assert.equal((await send("HOME",{servico:"acompanhar_pedido"})).body.screen,"DONE");
 process.env.WHATSAPP_CENTRAL_TRACKING_ENABLED="true";
 process.env.WHATSAPP_CENTRAL_FEEDBACK_ENABLED="true";
 t.after(()=>{delete process.env.WHATSAPP_CENTRAL_TRACKING_ENABLED;delete process.env.WHATSAPP_CENTRAL_FEEDBACK_ENABLED;});
 assert.equal((await send("HOME",{servico:"acompanhar_pedido"})).body.screen,"PEDIDO");
 assert.equal((await send("PEDIDO",{referencia:"KLS-000002",phone:"244999999999"})).body.screen,"DONE");
 const status=await send("PEDIDO",{referencia:"KLS-000001",phone:"244999999999"});
 assert.equal(status.body.screen,"PEDIDO_AVALIAR");
 assert.deepEqual(status.body.data,{referencia:"KLS-000001",estado:"Resolvido"});
 assert.equal((await send("PEDIDO_AVALIAR",{referencia:"KLS-000001",nota:"5"})).body.screen,"DONE");
 assert.equal((await send("PEDIDO",{referencia:"KLS-000001"})).body.screen,"PEDIDO_ESTADO");
 assert.ok(f.calls.filter(c=>c.name==="klasse_central_ticket_status_v1").every(c=>c.args.p_session_hash===hash(token)&&!("p_phone" in c.args)));
 assert.equal(f.out.length,0);
});
test("adesão: código fechado, retorno sanitizado, sem ficheiros nem envio",async t=>{
 const f=scope(t);
 const send=(screen,data)=>exchange({version:"4.0",action:"data_exchange",screen,flow_token:token,data});
 process.env.WHATSAPP_CENTRAL_ONBOARDING_STATUS_ENABLED="true";
 t.after(()=>delete process.env.WHATSAPP_CENTRAL_ONBOARDING_STATUS_ENABLED);
 assert.equal((await send("PRIMEIROS_PASSOS",{proximo:"acompanhar"})).body.screen,"ADESAO");
 assert.equal((await send("ADESAO",{codigo:"QA01-TEST-0002",phone:"244999999999"})).body.screen,"DONE");
 const status=await send("ADESAO",{codigo:"QA01-TEST-0001"});
 assert.equal(status.body.screen,"ADESAO_ESTADO");
 assert.equal(status.body.data.progresso,"1 de 2 etapas concluídas");
 assert.equal(status.body.data.proxima,"Documentos da escola · A cargo da escola");
 assert.doesNotMatch(JSON.stringify(status.body.data),/QA01|file_path|escola_id/);
 assert.ok(f.calls.filter(c=>c.name==="klasse_central_onboarding_status_v1").every(c=>c.args.p_session_hash===hash(token)&&!("p_phone" in c.args)));
 assert.equal(f.out.length,0);
});
test("agenda: opções reais, reserva exacta e replay sem duplicar aviso",async t=>{
 const f=scope(t);
 const send=(screen,data)=>exchange({version:"4.0",action:"data_exchange",screen,flow_token:token,data});
 process.env.WHATSAPP_CENTRAL_DEMONSTRACAO_ENABLED="true";process.env.WHATSAPP_CENTRAL_AGENDA_ENABLED="true";
 t.after(()=>{delete process.env.WHATSAPP_CENTRAL_DEMONSTRACAO_ENABLED;delete process.env.WHATSAPP_CENTRAL_AGENDA_ENABLED;});
 const entry=await send("HOME",{servico:"demonstracao"});assert.equal(entry.body.screen,"DEMO");
 assert.equal(entry.body.data.agenda_options.length,2);assert.match(entry.body.data.agenda_options[1].title,/14:00/);
 const payload={nome:"QA Pessoa",escola:"QA Escola",email:"qa@example.invalid",alunos_faixa:"301_600",horario:"qualquer",agenda:entry.body.data.agenda_options[1].id,phone:"244999999999"};
 const first=await send("DEMO",payload);assert.match(first.body.data.message,/confirmada.*14:00/);
 const count=f.mails.length;await send("DEMO",payload);assert.equal(f.mails.length,count);
 assert.ok(f.calls.filter(c=>c.name==="klasse_central_agenda_book_v1").every(c=>c.args.p_session_hash===hash(token)&&c.args.p_slot===payload.agenda&&!("p_phone" in c.args)));
 process.env.WHATSAPP_CENTRAL_AGENDA_ENABLED="false";
 assert.equal((await send("HOME",{servico:"demonstracao"})).body.data.agenda_options.length,1);
 const before=f.calls.filter(c=>c.name==="klasse_central_agenda_book_v1").length;
 assert.match((await send("DEMO",payload)).body.data.message,/indisponível|disponível/);
 assert.equal(f.calls.filter(c=>c.name==="klasse_central_agenda_book_v1").length,before);
 assert.equal(f.provider.length,0);
});
test("piloto académico: STOP e estado assinado no número oficial; sem resposta",async t=>{const f=scope(t);const old=process.env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID;process.env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID="00000000-0000-4000-8000-000000000001";t.after(()=>{if(old===undefined)delete process.env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID;else process.env.WHATSAPP_ACADEMIC_PILOT_SCHOOL_ID=old});const stop=inbound("stop-qa","PARAR");assert.equal((await webhook.POST(req("/api/whatsapp/webhook",stop,"sha256=bad"))).status,401);await webhook.POST(req("/api/whatsapp/webhook",inbound("stop-other","PARAR","999")));assert.equal(f.calls.length,0);assert.equal((await webhook.POST(req("/api/whatsapp/webhook",stop))).status,200);assert.deepEqual(f.calls.map(x=>x.name),["academic_whatsapp_revoke_phone_v1"]);assert.equal(f.out.length,0);const status=JSON.stringify({entry:[{changes:[{value:{metadata:{phone_number_id:"100001"},statuses:[{id:"wamid.qa",status:"read"}]}}]}]});assert.equal((await webhook.POST(req("/api/whatsapp/webhook",status))).status,200);assert.deepEqual(f.calls.at(-1),{name:"academic_whatsapp_status_v1",args:{p_provider_id:"wamid.qa",p_status:"read"}});assert.equal(f.out.length,0)});
