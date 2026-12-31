// Read-only hosted QA for the two pre-existing Estevão cancellation fixtures.
// No database credentials, downloads, application writes or screenshots.
import {pathToFileURL} from "node:url";
import path from "node:path";
import {APP,AUTH,DB,landingMatches,requestDecision,safeHeaders} from "./homologacao_qa.mjs";

export const SCHOOL=Object.freeze({school_id:"5c86b0dc-95d6-4fa7-a621-965c5728bb81",slug:"qa-estevao-aula-conjunta"});
export const YEAR="c73a8ee0-259d-485d-810a-000000000003";
export const JOBS=Object.freeze([
 Object.freeze({id:"0a7609ab-8fa2-4058-b997-f358b7a5be5f",total:2}),
 Object.freeze({id:"057cc6ec-62da-4e71-9ebe-e0e074d90012",total:1})
]);
export const PINS=Object.freeze({head:"599f61520f19fb4e0b15744804e7dec301560d69",
 app:"762a9e48-4d8e-4742-ac46-878f3cec5805",auth:"44fe61a1-0aaf-458d-81a8-6bbbb2bda999"});
const ROLE="diretor_pedagogico", EMAIL="qa.exportacao.dp@classe.invalid";
const LIST="/api/secretaria/documentos-oficiais/lote";
const PAGE="/escola/"+SCHOOL.slug+"/direccao?"+new URLSearchParams({area:"documentos",ano_letivo_id:YEAR});
class QaFailure extends Error {constructor(code){super(code);this.code=code;}}
const require=(ok,code)=>{if(!ok)throw new QaFailure(code);};

// The historical dedicated account was stored separately from the Alfa/Beta
// roster secret. Accept only explicit credential records with this fixed
// synthetic email; any optional institutional metadata must match exactly.
// Diagnostic codes contain only a known schema/key vocabulary, never values.
export const USER_ID="3b85b538-3224-434a-ab95-3800556c56ec";
const EMAIL_KEYS=["email","identifier","login","username"];
const PASS_KEYS=["password","senha"];
const SCOPE=Object.freeze({
 school_id:SCHOOL.school_id,schoolId:SCHOOL.school_id,escola_id:SCHOOL.school_id,escolaId:SCHOOL.school_id,
 slug:SCHOOL.slug,school_slug:SCHOOL.slug,escola_slug:SCHOOL.slug,
 role:ROLE,papel:ROLE,tenant_type:"k12",tenantType:"k12",user_id:USER_ID,userId:USER_ID,profile_id:USER_ID,profileId:USER_ID
});
const WRAPPERS=["account","accounts",ROLE];
const KEYS=new Set([...EMAIL_KEYS,...PASS_KEYS,...Object.keys(SCOPE),...WRAPPERS]);
const object=x=>x&&Object.getPrototypeOf(x)===Object.prototype;
function accountFailure(code,node,category){
 const keys=object(node)?Object.keys(node):[];
 const known=keys.filter(k=>KEYS.has(k)).sort().join("_")||"none";
 const unknown=keys.filter(k=>!KEYS.has(k)).length;
 throw new QaFailure("WRONG_QA_ACCOUNT_"+code+"_"+category+"_KEYS_"+known+"_UNKNOWN_"+unknown);
}
function validateScope(node,allowed,category,ignoreOneMetadata=false){
 if(!object(node))accountFailure("OBJECT",node,category);
 const unknown=Object.keys(node).filter(key=>!allowed.includes(key)&&!Object.hasOwn(SCOPE,key));
 if(unknown.length>(ignoreOneMetadata?1:0))accountFailure("SCHEMA",node,category);
 for(const key of Object.keys(node)){
  if(Object.hasOwn(SCOPE,key)&&node[key]!==SCOPE[key])accountFailure("SCOPE",node,category);
 }
}
export function parseExportAccount(raw){
 let root;try{root=JSON.parse(raw);}catch{throw new QaFailure("INVALID_ACCOUNT_JSON");}
 if(!object(root))accountFailure("OBJECT",root,"ROOT");
 const wrappers=WRAPPERS.filter(k=>Object.hasOwn(root,k));
 let node=root,category="DIRECT";
 if(wrappers.length){
  if(wrappers.length!==1)accountFailure("WRAPPER",root,"ROOT");
  const wrapper=wrappers[0];
  validateScope(root,[wrapper],"WRAPPER");
  if(wrapper==="accounts"){
   if(!object(root.accounts)||Object.keys(root.accounts).length!==1||!Object.hasOwn(root.accounts,ROLE))accountFailure("ROLE_KEY",root.accounts,"ACCOUNTS");
   node=root.accounts[ROLE];category="ACCOUNTS_DP";
  }else{node=root[wrapper];category=wrapper==="account"?"ACCOUNT":"ROLE_DP";}
 }
 // Only the known direct email/password shape may carry one opaque extra
 // metadata field. Never read, interpret, forward or log that field.
 const directExact=category==="DIRECT"&&Object.hasOwn(node,"email")&&Object.hasOwn(node,"password");
 validateScope(node,[...EMAIL_KEYS,...PASS_KEYS],category,directExact);
 const emailKeys=EMAIL_KEYS.filter(k=>Object.hasOwn(node,k)),passKeys=PASS_KEYS.filter(k=>Object.hasOwn(node,k));
 if(emailKeys.length!==1||passKeys.length!==1)accountFailure("CREDENTIAL_KEYS",node,category);
 const email=node[emailKeys[0]],password=node[passKeys[0]];
 if(typeof email!=="string"||email.trim().toLowerCase()!==EMAIL)accountFailure("IDENTITY",node,category);
 // Existing KLASSE Word@4Digits passwords can be eight characters. We
 // never reset, print, transform or substitute a password in this proof.
 if(typeof password!=="string"||password.length<8||password.length>128)accountFailure("PASSWORD_SIZE",node,category);
 return {email:EMAIL,password};
}
// Check the session issued by the real staging auth service, then require
// the actual authenticated school route and canonical protected list below.
// Cookie parsing itself does not establish authenticity; the real protected
// route/list validates the session server-side.
export function verifySession(cookies,now=Date.now()/1000){
 const name="sb-hjmcxqchhqrjxdwrootk-auth-token";
 const entries=cookies.filter(c=>c.name===name||c.name.startsWith(name+"."));
 require(entries.length>0&&entries.length<=10,"SESSION_COOKIE_MISSING");
 let value;
 if(entries.length===1&&entries[0].name===name)value=entries[0].value;
 else{
  require(entries.every(c=>/^\.\d+$/.test(c.name.slice(name.length))),"SESSION_COOKIE_CHUNKS");
  const sorted=entries.slice().sort((a,b)=>Number(a.name.slice(name.length+1))-Number(b.name.slice(name.length+1)));
  require(sorted.every((c,i)=>c.name===name+"."+i),"SESSION_COOKIE_CHUNKS");
  value=sorted.map(c=>c.value).join("");
 }
 let jwt;
 try{
  const encoded=decodeURIComponent(value);
  require(encoded.startsWith("base64-")&&encoded.length<40000,"SESSION_COOKIE_FORMAT");
  const session=JSON.parse(Buffer.from(encoded.slice(7),"base64url").toString());
  const parts=session.access_token.split(".");
  require(parts.length===3,"SESSION_COOKIE_FORMAT");
  jwt=JSON.parse(Buffer.from(parts[1],"base64url").toString());
 }catch{throw new QaFailure("SESSION_COOKIE_FORMAT");}
 require(jwt.iss===DB+"/auth/v1"&&jwt.role==="authenticated"&&jwt.sub===USER_ID&&jwt.email===EMAIL&&jwt.app_metadata?.role===ROLE&&jwt.exp>now&&typeof jwt.session_id==="string","SESSION_IDENTITY_MISMATCH");
}
export function validate(env){
 require(env.GITHUB_REPOSITORY==="moxi-edtech/moxi-edtech"&&env.GITHUB_REF==="refs/heads/main"&&
  env.GITHUB_EVENT_NAME==="workflow_dispatch"&&env.KLASSE_CF_TARGET==="homologacao"&&
  env.CONFIRM_READ_ONLY==="true"&&env.CONFIRM_ACTIVE_VERSIONS==="true","WRONG_CONTEXT");
 require(env.STAGE_HEAD===PINS.head&&env.STAGE_APP_VERSION===PINS.app&&env.STAGE_AUTH_VERSION===PINS.auth,"WRONG_CANDIDATE");
 require(!env.SUPABASE_SERVICE_ROLE_KEY&&!env.QA_REGISTRATION_SERVICE_KEY&&!env.KLASSE_QA_REGISTRATION_SERVICE_KEY&&!env.CLOUDFLARE_API_TOKEN&&!env.STAGE_CF_API_TOKEN&&!env.DEBUG&&!env.PWDEBUG,"UNEXPECTED_PRIVILEGED_OR_DEBUG_CONTEXT");
 require(env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID&&env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET,"ACCESS_MISSING");
 return parseExportAccount(env.KLASSE_QA_EXPORT_DP_ACCOUNT_JSON);
}

// Reuse the canonical allowlist, and additionally pin institutional URL scope.
// All non-auth mutations are denied even if a client effect attempts one.
export function decide(raw,method){
 const decision=requestDecision(raw,method);
 if(decision==="deny")return decision;
 const u=new URL(raw);
 if(u.origin===APP){
  const pathMatch=u.pathname.match(/^\/(?:api\/)?escolas?\/([^/]+)(?:\/|$)/);
  if(pathMatch&&![SCHOOL.school_id,SCHOOL.slug].includes(pathMatch[1]))return "deny";
  if(u.searchParams.has("escola_id")&&u.searchParams.get("escola_id")!==SCHOOL.school_id)return "deny";
  if(u.searchParams.has("school")&&u.searchParams.get("school")!==SCHOOL.school_id)return "deny";
  // The test never fetches a ZIP or an individual document.
  if(u.pathname.startsWith(LIST+"/download")||u.pathname.includes("/documentos/download")||/^\/api\/secretaria\/documentos-oficiais\/lote\/[^/]+\/download(?:\/|$)/.test(u.pathname))return "deny";
 }
 return decision;
}
export function verifyMetadata(data){
 require(data?.ok===true&&Array.isArray(data.items)&&data.items.length<=20,"INVALID_LIST");
 require(data.items[0]?.id===JOBS[0].id,"LATEST_FIXTURE_CHANGED");
 for(const expected of JOBS){
  const found=data.items.filter(row=>row.id===expected.id);
  require(found.length===1,"FIXTURE_MISSING");
  const j=found[0];
  require(j.ano_letivo_id===YEAR&&j.tipo==="trimestral"&&j.status==="FAILED"&&typeof j.cancel_requested_at==="string"&&Number.isFinite(Date.parse(j.cancel_requested_at))&&
    j.total_turmas===expected.total&&j.processed===expected.total&&j.success_count===0&&j.failed_count===expected.total&&j.download_url===null,"CANCELLED_METADATA_MISMATCH");
 }
}


// The only permitted business mutation in this proof is the explicitly
// authorized password renewal of the existing synthetic DP. This function
// runs in a separate step; its temporary admin key never reaches Chromium.
export function renewalClaims(jwt,role,now=Date.now()/1000){
 let c;
 try{
  const parts=jwt.split(".");
  require(parts.length===3,"INVALID_RENEWAL_KEY");
  c=JSON.parse(Buffer.from(parts[1],"base64url").toString());
 }catch{throw new QaFailure("INVALID_RENEWAL_KEY");}
 require(c.role===role&&c.ref==="hjmcxqchhqrjxdwrootk"&&c.exp>now,"WRONG_RENEWAL_KEY_SCOPE");
}
export function validateRenewal(env){
 require(env.GITHUB_REPOSITORY==="moxi-edtech/moxi-edtech"&&env.GITHUB_REF==="refs/heads/main"&&
  env.GITHUB_EVENT_NAME==="workflow_dispatch"&&env.GITHUB_RUN_ATTEMPT==="1"&&env.KLASSE_CF_TARGET==="homologacao"&&
  env.CONFIRM_READ_ONLY==="true"&&env.CONFIRM_ACTIVE_VERSIONS==="true"&&env.CONFIRM_DP_RENEWAL==="true","RENEWAL_CONTEXT");
 require(env.STAGE_HEAD===PINS.head&&env.STAGE_APP_VERSION===PINS.app&&env.STAGE_AUTH_VERSION===PINS.auth&&DB==="https://hjmcxqchhqrjxdwrootk.supabase.co","RENEWAL_CANDIDATE");
 require(!env.SUPABASE_SERVICE_ROLE_KEY&&!env.CLOUDFLARE_API_TOKEN&&!env.DEBUG&&!env.PWDEBUG,"RENEWAL_PRIVILEGE_CONTEXT");
 const account=parseExportAccount(env.KLASSE_QA_EXPORT_DP_ACCOUNT_JSON);
 require(account.password.length>=16,"RENEWAL_PASSWORD_TOO_SHORT");
 renewalClaims(env.KLASSE_QA_REGISTRATION_SERVICE_KEY,"service_role");
 renewalClaims(env.QA_PUBLIC_SUPABASE_KEY,"anon");
 return account;
}
export function verifyRenewalUser(user,now=Date.now()){
 require(user?.id===USER_ID&&user.email===EMAIL&&user.app_metadata?.role===ROLE&&
  typeof user.email_confirmed_at==="string"&&Number.isFinite(Date.parse(user.email_confirmed_at))&&
  (!user.banned_until||(Number.isFinite(Date.parse(user.banned_until))&&Date.parse(user.banned_until)<=now))&&
  user.is_anonymous!==true&&[undefined,false].includes(user.user_metadata?.must_change_password),"RENEWAL_USER_SCOPE");
}
export async function renewDP(env,fetcher=fetch){
 const account=validateRenewal(env),admin=env.KLASSE_QA_REGISTRATION_SERVICE_KEY,anon=env.QA_PUBLIC_SUPABASE_KEY;
 // No configurable URLs, retries, list/create endpoints, or service key used
 // for password-grant/user verification. Responses never leave process memory.
 const adminPath="/auth/v1/admin/users/"+USER_ID;
 async function request(method,path,key,bearer,body,code,parse=true){
  let response;
  try{
   response=await fetcher(DB+path,{method,headers:{apikey:key,Authorization:"Bearer "+bearer,...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(45000)});
  }catch{throw new QaFailure(code+"_TRANSPORT");}
  require(response.ok,code+"_HTTP_"+response.status);
  if(!parse)return null;
  try{return await response.json();}catch{throw new QaFailure(code+"_INVALID_RESPONSE");}
 }
 const before=await request("GET",adminPath,admin,admin,null,"RENEWAL_READ");
 verifyRenewalUser(before);
 // No password, email, properties or metadata are logged. The dispatch gate
 // forbids all retries even if a response is lost after this single PUT.
 console.log("QA_RENEWAL_EXACT_USER_VERIFIED");
 const updated=await request("PUT",adminPath,admin,admin,{password:account.password},"RENEWAL_UPDATE");
 verifyRenewalUser(updated);
 console.log("QA_RENEWAL_PASSWORD_UPDATED_ONCE");
 const signed=await request("POST","/auth/v1/token?grant_type=password",anon,anon,{email:EMAIL,password:account.password},"RENEWAL_LOGIN");
 const token=signed?.access_token;
 let claims;
 try{const parts=token.split(".");require(parts.length===3,"RENEWAL_SESSION_FORMAT");claims=JSON.parse(Buffer.from(parts[1],"base64url").toString());}catch{throw new QaFailure("RENEWAL_SESSION_FORMAT");}
 require(claims.iss===DB+"/auth/v1"&&claims.role==="authenticated"&&claims.sub===USER_ID&&claims.email===EMAIL&&claims.app_metadata?.role===ROLE&&claims.exp>Date.now()/1000,"RENEWAL_SESSION_SCOPE");
 try{
  verifyRenewalUser(signed.user);
  verifyRenewalUser(await request("GET","/auth/v1/user",anon,token,null,"RENEWAL_AUTH_USER"));
 }finally{
  await request("POST","/auth/v1/logout?scope=local",anon,token,null,"RENEWAL_LOGOUT",false);
 }
 console.log("QA_RENEWAL_DIRECT_AUTH_VERIFIED_AND_LOGGED_OUT");
}

async function prove(){
 const account=validate(process.env);
 const access={"cf-access-client-id":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID,
               "cf-access-client-secret":process.env.KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET};
 for(const k of ["KLASSE_QA_EXPORT_DP_ACCOUNT_JSON","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_ID","KLASSE_HOMOLOGACAO_ACCESS_CLIENT_SECRET"])delete process.env[k];
 const browserEnv=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(?:TOKEN|SECRET|PASSWORD|CREDENTIAL|KEY|ACCOUNT_JSON)$/i.test(k)));
 const module=pathToFileURL(path.join(process.env.RUNNER_TEMP,"klasse-qa/node_modules/playwright/index.mjs"));
 const {chromium}=await import(module.href);
 const browser=await chromium.launch({headless:true,env:browserEnv});
 try{
  const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:"block",acceptDownloads:false});
  try{
   await context.route("**/*",async route=>{
    const req=route.request(),decision=decide(req.url(),req.method());
    return decision==="deny"?route.abort("blockedbyclient"):route.continue({headers:safeHeaders(req.headers(),decision,access)});
   });
   await context.routeWebSocket("**/*",ws=>ws.close());
   const page=await context.newPage();
   let phase="login";
   try{
    let res=await page.goto(AUTH+"/login?redirect="+encodeURIComponent(APP+"/redirect"),{waitUntil:"domcontentloaded",timeout:60000});
    require(res?.status()===200,"AUTH_PAGE_UNAVAILABLE");
    await page.locator('input[name="identifier"]').fill(account.email,{timeout:15000});
    await page.locator('input[name="password"]').fill(account.password,{timeout:15000});
    await Promise.all([page.waitForURL(u=>landingMatches(u.href,SCHOOL,ROLE),{timeout:90000}),page.getByRole("button",{name:"Entrar no portal",exact:true}).click({timeout:15000})]);
    require(landingMatches(page.url(),SCHOOL,ROLE),"WRONG_ROLE_OR_SCHOOL");
    verifySession(await context.cookies([APP]));
    console.log("PASS synthetic DP authenticated in the fixed school");
    phase="metadata";
    // Observe the canonical list response that the actual documents page reads.
    const observed=page.waitForResponse(r=>{
      const u=new URL(r.url());return u.origin===APP&&u.pathname===LIST&&u.searchParams.get("escola_id")===SCHOOL.school_id&&r.request().method()==="GET";
    },{timeout:120000});
    // Prevent an unhandled rejection if the navigation fails before this is awaited.
    observed.catch(()=>{});
    res=await page.goto(APP+PAGE,{waitUntil:"domcontentloaded",timeout:120000});
    require(res?.status()===200&&new URL(page.url()).origin===APP&&new URL(page.url()).pathname===new URL(APP+PAGE).pathname,"DOCUMENT_PAGE_UNAVAILABLE");
    const list=await observed;
    require(list.status()===200,"LIST_HTTP_NOT_OK");
    verifyMetadata(await list.json());
    console.log("PASS authenticated DP list carries authoritative cancellation metadata and no download URL for both existing fixtures");
    phase="ui";
    await page.getByRole("heading",{name:"Lote cancelado.",exact:true}).waitFor({state:"visible",timeout:60000});
    await page.getByText("A geração foi interrompida. Pode emitir um novo lote quando precisar.",{exact:true}).waitFor({state:"visible"});
    for(const job of JOBS){
     const row=page.locator('[data-batch-job-id="'+job.id+'"]');
     await row.waitFor({state:"visible",timeout:60000});
     require(await row.count()===1,"DUPLICATE_HISTORY_ROW");
     const badge=row.getByText("Cancelado",{exact:true});
     await badge.waitFor({state:"visible"});
     const classes=await badge.getAttribute("class");
     require(classes?.includes("bg-muted")&&!classes.includes("rose"),"NOT_NEUTRAL_BADGE");
     require((await row.innerText()).includes("Não concluídas"),"MISSING_NEUTRAL_COUNTS");
     require(await row.getByText("Falhou",{exact:true}).count()===0&&await row.getByText("Falha",{exact:true}).count()===0,"FALSE_FAILURE_LABEL");
     for(const caption of ["Reprocessar","Retomar geração","Cancelar lote"])require(await row.getByRole("button",{name:caption,exact:true}).count()===0,"CANCELLED_ACTION_STILL_VISIBLE");
     require(await row.getByRole("link",{name:"ZIP",exact:true}).count()===0&&await row.getByText("Imprimir pautas",{exact:true}).count()===0,"CANCELLED_ARTIFACT_STILL_VISIBLE");
    }
    require(await page.getByRole("heading",{name:"Não foi possível concluir o lote.",exact:true}).count()===0&&
      await page.getByText("Reprocesse o lote para tentar novamente.",{exact:true}).count()===0,"FALSE_FAILURE_BANNER");
    require(await page.getByRole("button",{name:"Retomar geração",exact:true}).count()===0,"CANCELLED_RESUME_VISIBLE");
    console.log("PASS real signed DP browser: both Cancelado rows and neutral banner; no false failure, retry, resume, ZIP or print");
   }catch(error){if(error instanceof QaFailure)throw error;throw new QaFailure("BROWSER_"+phase.toUpperCase()+"_FAILED");}
   finally{
    // End only this browser session. No logout-all, no business writes.
    try{const logout=await context.request.get(AUTH+"/logout",{headers:access,maxRedirects:0,timeout:15000,failOnStatusCode:false});await logout.dispose();}
    finally{await page.close();}
   }
  }finally{await context.close();}
 }finally{await browser.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 (process.argv[2]==="--renew" ? renewDP(process.env) : prove()).catch(error=>{console.error("Pauta cancel QA stopped: "+(error instanceof QaFailure?error.code:"UNEXPECTED_QA_FAILURE"));process.exitCode=1;});
}


