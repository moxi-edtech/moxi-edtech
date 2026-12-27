import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";

const stub=s=>"data:text/javascript,"+encodeURIComponent(s);
const routeSource=readFileSync(new URL("../../src/app/api/director/whatsapp-preferences/route.ts",import.meta.url),"utf8");
const sources=new Map([
 ["next/server",stub("export const NextResponse={json:(v,i)=>Response.json(v,i)}")],
 ["@/lib/supabaseServer",stub("export const supabaseServerTyped=async()=>globalThis.__directorQA.client")],
 ["@/lib/tenant/resolveEscolaIdForUser",stub("export const resolveEscolaIdForUser=async(s,u,p)=>globalThis.__directorQA.resolve(s,u,p)")],
]);
const route=await import(stub(ts.transpileModule(routeSource,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},transformers:{before:[ctx=>file=>ts.visitNode(file,function visit(node){
 if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier)){
  if(node.importClause?.isTypeOnly)return undefined;
  const target=sources.get(node.moduleSpecifier.text);assert.ok(target);
  return ctx.factory.updateImportDeclaration(node,node.modifiers,node.importClause,ctx.factory.createStringLiteral(target),node.attributes);
 }
 return ts.visitEachChild(node,visit,ctx);
})]}}).outputText));
const school="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
function fixture({signedIn=true,role="diretor",code=null}={}){
 const calls=[];
 const client={auth:{getUser:async()=>({data:{user:signedIn?{id:"qa-user"}:null}})},rpc:async(name,args)=>{
  calls.push({name,args});
  if(code)return {error:{code}};
  if(role==="diretor_pedagogico"&&args.p_kind==="collections")return {data:{available:false,enabled:false,verified:false}};
  return {data:{available:true,enabled:args.p_enabled===true,verified:true}};
 }};
 globalThis.__directorQA={client,resolve:async(s,u,p)=>{assert.equal(s,client);assert.equal(u,"qa-user");return p===school?school:null;}};
 return calls;
}
function request(method,query,body){return new Request("https://qa.invalid/api/director/whatsapp-preferences?escola_id="+query,{method,...(body!==undefined?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});}
test("route requires own authenticated account and resolved school",async()=>{
 const a=fixture({signedIn:false});assert.equal((await route.GET(request("GET",school+"&kind=academic"))).status,401);assert.equal(a.length,0);
 const b=fixture();assert.equal((await route.GET(request("GET",other+"&kind=academic"))).status,403);assert.equal(b.length,0);
});
test("route permits only exact purpose and boolean, no arbitrary identity or school payload",async()=>{
 const calls=fixture();
 for(const body of [{kind:"bad",enabled:true},{kind:"academic",enabled:"true"},{kind:"academic",enabled:true,user_id:"another"},{kind:"collections",enabled:true,escola_id:other}])assert.equal((await route.POST(request("POST",school,body))).status,400);
 assert.equal((await route.GET(request("GET",school+"&kind=bad"))).status,400);assert.equal(calls.length,0);
});
test("purpose preferences and role restrictions relayed from SQL, private no-store",async()=>{
 const calls=fixture({role:"diretor_pedagogico"});
 const a=await route.POST(request("POST",school,{kind:"academic",enabled:true}));assert.equal(a.headers.get("cache-control"),"no-store");assert.equal((await a.json()).enabled,true);
 const b=await route.POST(request("POST",school,{kind:"collections",enabled:true}));assert.equal((await b.json()).enabled,false);
 assert.deepEqual(calls.map(x=>x.args),[{p_escola_id:school,p_kind:"academic",p_enabled:true},{p_escola_id:school,p_kind:"collections",p_enabled:true}]);
 const c=await route.POST(request("POST",school,{kind:"academic",enabled:false}));assert.equal((await c.json()).enabled,false);
});
test("SQL permission or outage never reports successful consent",async()=>{
 fixture({code:"42501"});assert.equal((await route.POST(request("POST",school,{kind:"academic",enabled:true}))).status,403);
 fixture({code:"XX000"});assert.equal((await route.GET(request("GET",school+"&kind=academic"))).status,503);
});
