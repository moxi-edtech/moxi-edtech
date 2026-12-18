import assert from "node:assert/strict";
import test from "node:test";
import { readK12SchoolAuthority } from "../../src/lib/auth/k12-school-authority";
import { requireRoleInSchool } from "../../src/lib/authz";
import { assertEscolaAccessAndPermissions } from "../../src/lib/api/assertEscolaAccessAndPermissions";
import { assertPortalAccess } from "../../src/lib/portalAccess";
import { register } from "node:module";

// Next enforces the server-only marker at build time. This Node-only test
// substitutes just that marker for this exact module; the real guard and RPC
// validation still execute. The production module and import remain unchanged.
register("data:text/javascript,"+encodeURIComponent(`
export async function resolve(specifier,context,nextResolve) {
 if(specifier==="server-only" && context.parentURL?.endsWith("/src/lib/institutional-access/authority.server.ts"))
   return {url:"data:text/javascript,export%20%7B%7D",shortCircuit:true};
 return nextResolve(specifier,context);
}
`),import.meta.url);
const {authorizeEscolaAction,authorizePedagogicalManage,authorizeTeacherManage}=await import("../../src/lib/escola/disciplinas");

const A="11111111-1111-4111-8111-111111111111", B="22222222-2222-4222-8222-222222222222", U="user-a";
const context=(papel:string|null="secretaria",roleAllowed:boolean|null=null)=>({user_id:U,school_id:A,membership_role:papel,global_actor:false,profile_role:null,role_allowed:roleAllowed});
function client(result:unknown,error:unknown=null){
  let calls=0, authCalls=0;
  const c={
    auth:{getUser:async()=>{authCalls++;return {data:{user:{id:U}},error:null};}},
    rpc:async (name:string,args?:Record<string,unknown>)=>{
      calls++;
      if (name === "klasse_institutional_membership_context") {
        assert.equal(args?.p_context_only,true);
        return {data:result,error};
      }
      if (name === "klasse_institutional_membership_authority") {
        const row=result as ReturnType<typeof context> | null;
        const role=row?.membership_role;
        // Current #665 projection: exact institutional staff roles; students
        // and teachers do not obtain generic school-administration authority.
        if (!row || !role || ["aluno","professor"].includes(role)) return {data:null,error};
        return {data:{user_id:row.user_id,school_id:row.school_id,membership_role:role,
          portal:role==="diretor_pedagogico"?"operacoes":role==="secretaria"?"secretaria":"admin",
          capabilities:["dashboard.read", ...(role==="diretor"||role==="diretor_pedagogico"?["academic.summary","curriculum.read","curriculum.manage"]:[])],
          approved_route_templates:[]},error};
      }
      if (name === "klasse_auth_session_live") return {data:false,error:null};
      throw new Error("Unexpected RPC: "+name);
    },
    from:()=>{throw new Error("legacy fallback invoked");},
  };
  return {c:c as any,get calls(){return calls;},get authCalls(){return authCalls;}};
}
test("authority binds RPC result to verified user and requested tenant",async()=>{
  assert.equal((await readK12SchoolAuthority(client(context()).c,U,A))?.papel,"secretaria");
  for(const invalid of [null,{}, {...context(),user_id:"different"}, {...context(),school_id:B},context("formacao_admin"),context(null),{...context(),global_actor:true,profile_role:"admin"}]){
    assert.equal(await readK12SchoolAuthority(client(invalid).c,U,A),null);
  }
});
test("K12 guards never override a false or unavailable SQL role decision",async()=>{
  for(const c of [client(context("admin_escola",false)),client(context("admin_escola",true),{message:"unavailable"}),client(null)]){
    const result=await requireRoleInSchool({supabase:c.c,escolaId:A,roles:["admin"],productContext:"k12"});
    assert.equal(result.error?.status,403);assert.equal(c.calls,1);assert.equal(c.authCalls,1);
  }
  const allowed=client(context("admin_escola",true));
  assert.equal((await requireRoleInSchool({supabase:allowed.c,escolaId:A,roles:["admin"]})).user?.id,U);
  assert.equal(allowed.calls,1);assert.equal(allowed.authCalls,1);
});
test("setup and portal guards authorize only the returned school and operation",async()=>{
  const secretary=client(context("secretaria"));
  assert.equal((await assertEscolaAccessAndPermissions({client:secretary.c,userId:U,requestedEscolaId:A,allowedPapels:["admin_escola"]})).ok,false);
  assert.equal((await assertPortalAccess(client(context("secretaria",true)).c,U,"secretaria",A)).ok,true);
  assert.equal((await assertPortalAccess(client(context("secretaria",true)).c,U,"secretaria",B)).ok,false);
  assert.equal((await assertPortalAccess(client(context("professor",false)).c,U,"secretaria",A)).ok,false);
});
// Setup operations consume the separate, scoped institutional projection.
// Do not replace its parser with the generic membership-context mock.
function projectionClient(papel:string) {
 let calls=0;
 const caps=papel==="diretor"||papel==="diretor_pedagogico"
   ? ["dashboard.read","academic.summary","curriculum.read","curriculum.manage"]
   : ["dashboard.read","operations.summary"];
 const projection={user_id:U,school_id:A,membership_role:papel,
   portal:papel==="diretor"||papel==="admin_escola"?"admin":"operacoes",
   capabilities:caps,approved_route_templates:[]};
 const c={
   auth:{getUser:async()=>({data:{user:{id:U}},error:null})},
   rpc:async(name:string,args:Record<string,unknown>)=>{
     if(name==="klasse_institutional_membership_authority"){calls++;assert.deepEqual(args,{p_school:A});return {data:projection,error:null};}
     if(name==="klasse_auth_session_live")return {data:false,error:null};
     throw new Error("unexpected authorization RPC: "+name);
   },
   from:()=>{throw new Error("legacy fallback invoked");},
 };
 return {c:c as any,get calls(){return calls;}};
}
test("staff grants are never cached and exact pedagogical director cannot inherit legacy grants",async()=>{
  const c=projectionClient("admin_escola");
  assert.equal((await authorizeEscolaAction(c.c,A,U,["configurar_escola"])).allowed,true);
  assert.equal((await authorizeEscolaAction(c.c,A,U,["configurar_escola"])).allowed,true);
  assert.equal(c.calls,2);
  for(const role of ["diretor_pedagogico","aluno","professor"]){
    assert.equal((await authorizeEscolaAction(projectionClient(role).c,A,U,[])).allowed,false);
    assert.equal((await authorizePedagogicalManage(projectionClient(role).c,A,U)).allowed,false);
  }
  // The installed main grants the exact diretor role pedagogical management.
  // No permission-map inheritance for explicit financial or admin mutations.
  assert.equal((await authorizePedagogicalManage(projectionClient("diretor").c,A,U)).allowed,true);
  assert.equal((await authorizeEscolaAction(projectionClient("diretor").c,A,U,["visualizar_financeiro"])).allowed,false);
  assert.equal((await authorizeTeacherManage(projectionClient("secretaria").c,A,U)).allowed,true);
  assert.equal((await authorizePedagogicalManage(projectionClient("secretaria").c,A,U)).allowed,false);
});
test("global actors require explicit verified profile returned by SQL",async()=>{
  const global={...context(null,true),global_actor:true,profile_role:"super_admin"};
  assert.equal((await assertPortalAccess(client(global).c,U,"secretaria",A)).ok,true);
  assert.equal((await assertPortalAccess(client(global).c,U,"aluno",A)).ok,false);
  assert.equal(await readK12SchoolAuthority(client({...global,profile_role:"admin"}).c,U,A,["admin"]),null);
});
