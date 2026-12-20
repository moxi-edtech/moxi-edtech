import test from "node:test";
import assert from "node:assert/strict";
import { MED_ACTIVITIES,projectMedActivityPlan,type MedActivity } from "../../src/lib/academic-calendar/med-activity-plan";
import type { AnnualMedCourse,AnnualMedActivity } from "../../src/lib/academic-calendar/annual-med-profile-reader";
import { summarizeRaaBalcaoTimeline } from "../../src/lib/rematricula/raa-balcao-timeline";
const year={data_inicio:"2026-09-01",data_fim:"2027-08-31"};
function row(subsystem:string,items:AnnualMedActivity[]):AnnualMedCourse{
  return {offering_id:"offer",calendar_profile_id:"profile",year:{ano:2026,escola_id:"school",...year},
    offering:{id:"offer",course_id:"course",escola_id:"school",education_subsystem:subsystem,education_level:"SECUNDARIO",cycle:null,course:{tipo:"tecnico",escola_id:"school"}},
    profile:{id:"profile",ano_base:2026,calendario_canonico_ano:2026,subsistema:subsystem,estado:"PUBLICADO",is_oficial:true,versao_documento:"FINAL-ACTUALIZADO",...year,
      official:{ano_base:2026,estado:"PUBLICADO",versao_documento:"FINAL-ACTUALIZADO",...year},items}};
}
function item(id:string,tipo:string,start:string,end:string,extra:Partial<AnnualMedActivity>={}):AnnualMedActivity{
  return {id,tipo,nome:tipo,numero:null,data_inicio:start,data_fim:end,...extra};
}
const grade12={gradeCode:"12",isExamClass:true};
const at=new Date("2027-07-12T00:00:00Z");
const lective=item("p3","PERIODO_LETIVO","2027-04-26","2027-06-18",{numero:3});
const tests=item("test","PROVA_TRIMESTRAL","2027-06-09","2027-06-18",{numero:3});
const council=item("3f1ebd19-8ea8-7cfa-d1d2-bd4008b162c4","CONSELHO_CLASSE","2027-07-12","2027-07-15");
const ordinaryPublication=item("10c59289-1073-b60d-b3d0-b2e99e8c7de2","PUBLICACAO_PAUTA","2027-07-16","2027-07-16");
const special=item("9fae3d77-300d-714c-d78c-be6670ad2178","PUBLICACAO_PAUTA","2027-08-26","2027-08-27");
const exam12=item("5f864de0-980c-2c6d-42ba-dfa9ea85d92a","EXAME_ESCRITO","2027-06-23","2027-07-02");
const windows=(plan:ReturnType<typeof projectMedActivityPlan>,activity:MedActivity)=>plan.fases.find(p=>p.atividade===activity)!.janelas;
test("all seven phases, independently planned and overlapping without merging",()=>{
  const plan=projectMedActivityPlan(row("REGULAR_ADULTOS",[lective,tests,council,ordinaryPublication,
    item("exam","EXAME_NACIONAL","2027-06-21","2027-07-02"),
    item("close","ENCERRAMENTO_ANO_LETIVO","2027-07-30","2027-07-30")]),grade12,at);
  assert.deepEqual(plan.fases.map(p=>p.atividade),MED_ACTIVITIES.map(([id])=>id));
  assert.equal(windows(plan,"LECTIVAS")[0].modalidade,"referencia_lectiva");
  assert.equal(windows(plan,"AVALIACOES")[0].estado,"data_decorrida");
  assert.deepEqual(windows(plan,"CLASSIFICACAO"),windows(plan,"CONSELHOS"));
  assert.equal(windows(plan,"CLASSIFICACAO")[0].agregada,true);
  assert.equal(windows(plan,"CLASSIFICACAO")[0].estado,"janela_em_curso");
  assert.equal(windows(plan,"PAUTAS")[0].modalidade,"ordinaria");
  assert.equal(windows(plan,"ENCERRAMENTO")[0].por_conciliar,true);
  assert.ok(!JSON.stringify(plan).includes("canWrite"));
});
test("technical special publication never becomes an ordinary deadline or final evidence",()=>{
  const plan=projectMedActivityPlan(row("TECNICO_PROFISSIONAL",[lective,special,exam12]),grade12,at);
  assert.equal(windows(plan,"AVALIACOES").length,0);
  for(const phase of ["CLASSIFICACAO","CONSELHOS","PAUTAS"] as const){
    assert.equal(windows(plan,phase)[0].modalidade,"exame_especial");
    assert.equal(windows(plan,phase)[0].por_conciliar,true);
  }
  assert.equal(windows(plan,"ENCERRAMENTO").length,0);
  const timeline=summarizeRaaBalcaoTimeline({hoje:"2027-07-12",planoActividades:plan,periodos:[],eventos:[special],sessoes:[],resultados:[],pautas:[]});
  assert.equal(timeline.publicacaoPautaPrevistaEm,null);
  assert.equal(timeline.pautaFinalPublicada,false);
  assert.equal(timeline.provas,"sem_calendario");
  assert.ok(!timeline.proximaEtapa.includes("Publicação"));
  const otherClass=projectMedActivityPlan(row("TECNICO_PROFISSIONAL",[special,exam12]),{gradeCode:"13",isExamClass:false},at);
  assert.equal(windows(otherClass,"EXAMES_RECURSOS").length,0);
  assert.equal(windows(otherClass,"PAUTAS").length,0);
});
test("unknown generic labels, missing scope, document drift and invalid dates do not create windows",()=>{
  const source=row("REGULAR_ADULTOS",[item("generic","EVENTO_ESCOLA","2027-07-21","2027-07-23",{nome:"Recursos"}),council,
    item("bad","PROVA_TRIMESTRAL","2027-02-30","2027-03-02"),
    item("foreign","PROVA_TRIMESTRAL","2027-05-01","2027-05-05",{education_subsystems:["TECNICO_PROFISSIONAL"]}),
    item("course","PROVA_TRIMESTRAL","2027-05-01","2027-05-05",{course_types:["saude"]})]);
  const plan=projectMedActivityPlan({...source,profile:{...source.profile,versao_documento:"v2"}},grade12,at);
  assert.ok(plan.fases.every(f=>f.janelas.length===0));
});
test("Luanda midnight changes the civil date; missing phases remain unknown for all four profiles",()=>{
  for(const profile of ["PRE_ESCOLAR","REGULAR_ADULTOS","TECNICO_PROFISSIONAL","SECUNDARIO_PEDAGOGICO"]){
    const source=row(profile,[tests]);
    const before=projectMedActivityPlan(source,grade12,new Date("2027-06-18T22:59:59Z"));
    const after=projectMedActivityPlan(source,grade12,new Date("2027-06-18T23:00:00Z"));
    assert.equal(windows(before,"AVALIACOES")[0].estado,"janela_em_curso");
    assert.equal(windows(after,"AVALIACOES")[0].estado,"data_decorrida");
    assert.equal(windows(after,"CLASSIFICACAO").length,0);
  }
});
