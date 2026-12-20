import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {fetchCurriculumRows,saveDraftMatrixFields} from "../../src/lib/academico/curriculum-class-client";

test("contextual curriculum read targets one school, class and year and follows pagination",async t=>{
  const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});
  const seen:URL[]=[];
  globalThis.fetch=(async (url:RequestInfo|URL)=>{
    seen.push(new URL(String(url),"https://app.example"));
    return new Response(JSON.stringify({ok:true,data:[{id:String(seen.length)}],next_cursor:seen.length===1?"class,id":null}));
  }) as typeof fetch;
  assert.deepEqual(await fetchCurriculumRows("school","course","year","class"),[{id:"1"},{id:"2"}]);
  assert.equal(seen.length,2);
  for(const url of seen){assert.equal(url.pathname,"/api/escolas/school/disciplinas");assert.equal(url.searchParams.get("curso_id"),"course");assert.equal(url.searchParams.get("classe_id"),"class");assert.equal(url.searchParams.get("curriculum_year_id"),"year");}
  assert.equal(seen[1].searchParams.get("cursor"),"class,id");
});
test("matrix writer sends version context without shared catalog changes",async t=>{
  const old=globalThis.fetch;t.after(()=>{globalThis.fetch=old;});
  let body:any;let url="";
  globalThis.fetch=(async (u:RequestInfo|URL,init?:RequestInit)=>{url=String(u);body=JSON.parse(String(init?.body));return new Response(JSON.stringify({ok:true}));}) as typeof fetch;
  await saveDraftMatrixFields("school","matrix","year","draft",{carga_horaria_semanal:4,carga_horaria:4,classificacao:"core",periodos_ativos:[1,2,3],entra_no_horario:true,conta_para_media_med:true,avaliacao_mode:"inherit_school",avaliacao_disciplina_id:null,avaliacao_modelo_id:null,modelo_excecao_id:null});
  assert.equal(url,"/api/escolas/school/disciplinas/matrix");
  assert.equal(body.expected_ano_letivo_id,"year");assert.equal(body.expected_curriculo_id,"draft");
  for(const key of ["nome","sigla","area","is_avaliavel"])assert.equal(key in body,false);
});

test("contextual preparation and self-service share the institutional draft authority",()=>{
  const resolver=readFileSync("src/components/escola/settings/PendingCurriculumResolution.tsx","utf8");
  const route=readFileSync("src/app/api/escolas/[id]/disciplinas/self-service/route.ts","utf8");
  assert.match(resolver,/disciplinas\/self-service/);
  assert.match(resolver,/action:"prepare"/);
  assert.doesNotMatch(resolver,/curriculo\/install-preset|preset_key/);
  assert.match(route,/const auth = await access\(id\)/);
  assert.match(route,/rpc\("curriculo_ensure_editable_class"/);
  assert.match(route,/curriculo_self_service_allowed_v1/);
  assert.match(resolver,/rebuildTurmas:false/);
});
