/**
 * Local, isolated proof using the Miniflare version already installed by
 * @cloudflare/vite-plugin. Do not connect to Cloudflare or Supabase.
 * Run from repo root after pnpm install --frozen-lockfile.
 */
import assert from "node:assert/strict";
import {readFileSync,realpathSync} from "node:fs";
import {createRequire} from "node:module";
import ts from "typescript";

const requirePlugin = createRequire(realpathSync(new URL("../../apps/auth/node_modules/@cloudflare/vite-plugin/package.json",import.meta.url)));
const { Miniflare } = requirePlugin("miniflare");
const transpile = url => ts.transpileModule(readFileSync(url,"utf8"),{
  compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022},
}).outputText;
const source = transpile(new URL("../../apps/auth/lib/qaIdentifierTransport.ts",import.meta.url));
const guard = transpile(new URL("../../apps/web/src/lib/auth/qaIdentifierGuard.ts",import.meta.url));
const token = "a".repeat(64); // synthetic, not a service credential
const app = "https://klasse-app-homologacao.fornet069.workers.dev";
const auth = "https://klasse-auth-homologacao.fornet069.workers.dev";
const db = "https://hjmcxqchhqrjxdwrootk.supabase.co";
const key = "e30."+Buffer.from(JSON.stringify({ref:"hjmcxqchhqrjxdwrootk",role:"service_role",exp:Date.now()/1000+3600})).toString("base64url")+".fixture";
const settings = {authOrigin:auth,appOrigin:app,publicSupabaseUrl:db,serverSupabaseUrl:db,token};
const config = {appOrigin:app,publicSupabaseUrl:db,serverSupabaseUrl:db,serviceRoleKey:key,token};
const worker = (name, entry, auxiliaryName, auxiliary, env={}) => ({
  config:{
    name, compatibilityDate:"2026-11-23", compatibilityFlags:["nodejs_compat"], env,
    manifest:{mainModule:"index.js",modules:{
      "index.js":{type:"esm",contents:entry},[auxiliaryName]:{type:"esm",contents:auxiliary},
    }},
  },
});
const mf = new Miniflare({telemetry:{enabled:false},enableDevRegistry:false,workers:[
  worker("local-auth",`
import {resolveQaIdentifier} from "./transport.js";
export default {async fetch(req, runtimeEnv) {
  const {env}=await import("cloudflare:workers");
  if(env.KLASSE_QA_AUTH_RESOLVER!==runtimeEnv.KLASSE_QA_AUTH_RESOLVER) throw new Error("binding identity");
  globalThis.fetch=async()=>{throw new Error("unexpected public network fetch")};
  const email=await resolveQaIdentifier("QAABC00001",${JSON.stringify(settings)},env.KLASSE_QA_AUTH_RESOLVER);
  return Response.json({email});
}};
`, "transport.js",source,{KLASSE_QA_AUTH_RESOLVER:{type:"worker",worker:"local-app"}}),
  worker("local-app",`
import {isAuthorizedQaIdentifierRequest,qaProcessIdentifier,resolveQaProcessEmail} from "./guard.js";
export default {async fetch(request) {
  if(!isAuthorizedQaIdentifierRequest(request,${JSON.stringify(config)}))return new Response("deny",{status:401});
  const identifier=qaProcessIdentifier(await request.json());
  if(!identifier)return new Response("deny",{status:403});
  const email=await resolveQaProcessEmail(identifier,{
    async profilesByProcess(){return [{user_id:"synthetic"}];},
    async authEmailByUserId(){return "qa.pupil@classe.invalid";},
  });
  return Response.json({ok:true,data:{email}});
}};
`, "guard.js",guard),
]});
try {
  const result = await mf.dispatchFetch("http://localhost/");
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{email:"qa.pupil@classe.invalid"});
  const target = await mf.getWorker("local-app");
  const unauthorized = await target.fetch(app+"/api/jobs/auth-admin",{method:"POST"});
  assert.equal(unauthorized.status,401);
  const forbidden = await target.fetch(app+"/api/jobs/auth-admin",{
    method:"POST",headers:{"content-type":"application/json","x-klasse-qa-resolver-token":token},
    body:JSON.stringify({action:"deleteUser",payload:{identifier:"QAABC00001"}}),
  });
  assert.equal(forbidden.status,403);
  console.log("PASS workerd private service binding, dynamic runtime env, QA guard and restricted operation (synthetic reader)");
} finally {
  await mf.dispose();
}
