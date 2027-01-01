// Only the synthetic visual fixture imports this module. No network or credentials.
const rows: Record<string, Record<string, unknown>[]> = {
  escolas: [
    {id:"qa-alfa",aluno_portal_enabled:true,plano_atual:"essencial"},
    {id:"qa-beta",aluno_portal_enabled:false,plano_atual:"profissional"},
  ],
  school_notification_providers: [],
  ai_school_settings: [{school_id:"qa-alfa",enabled:false,daily_limit:12,monthly_limit:150,allowed_features:["fixture-feature"]}],
};
export const createClient=()=>({
  auth:{getSession:async()=>({data:{session:null}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},
  from(table:string){
    let filter:[string,unknown]|null=null;
    const matches=()=> (rows[table]||[]).filter(row=>!filter||row[filter[0]]===filter[1]);
    const chain={
      select(){return chain;},eq(key:string,value:unknown){filter=[key,value];return chain;},
      single:async()=>({data:matches()[0]??null,error:null}),
      maybeSingle:async()=>({data:matches()[0]??null,error:null}),
      then(resolve:(v:unknown)=>void){resolve({data:matches(),error:null});},
      upsert:async(row:Record<string,unknown>)=>{(window as unknown as {fixtureAiWrites:unknown[]}).fixtureAiWrites??=[];(window as unknown as {fixtureAiWrites:unknown[]}).fixtureAiWrites.push(row);return {error:null};},
    };
    return chain;
  },
  rpc:async(name:string)=>({data:name==="release_academic_year_transition"?{ok:true}:{active_year:2026,options:[{ano_base:2027,released:false}]},error:null}),
});
