import test from "node:test";
import assert from "node:assert/strict";
import { validateAnnualMedProfiles, selectAnnualMedEvents, type AnnualMedCourse } from "../../src/lib/academic-calendar/annual-med-profile-reader";
const dates={data_inicio:"2026-09-01",data_fim:"2027-08-31"};
const row:AnnualMedCourse={
  offering_id:"offer",calendar_profile_id:"profile",
  year:{ano:2026,escola_id:"school",...dates},
  offering:{id:"offer",course_id:"course",escola_id:"school",education_subsystem:"TECNICO",education_level:"SECUNDARIO",cycle:null,course:{tipo:"SAUDE",escola_id:"school"}},
  profile:{id:"profile",ano_base:2026,calendario_canonico_ano:2026,subsistema:"TECNICO",estado:"PUBLICADO",is_oficial:true,versao_documento:"v1",...dates,
    official:{ano_base:2026,estado:"PUBLICADO",versao_documento:"v1",...dates},
    items:[{id:"item",numero:null,nome:"Exame Saúde",tipo:"EXAME_ESCRITO",data_inicio:"2027-06-23",data_fim:"2027-07-02",grade_codes:["12"],course_types:["SAUDE"]}]}
};
const input={escolaId:"school",yearBase:2026,cursoIds:["course"]};
test("only exact annual binding, not active year fallback",()=>{
  assert.equal(validateAnnualMedProfiles([row],input).get("course"),row);
  assert.throws(()=>validateAnnualMedProfiles([],input));
  assert.throws(()=>validateAnnualMedProfiles([row,row],input));
  assert.throws(()=>validateAnnualMedProfiles([row],{...input,yearBase:2027}));
  assert.throws(()=>validateAnnualMedProfiles([{...row,profile:{...row.profile,subsistema:"REGULAR"}}],input));
  assert.throws(()=>validateAnnualMedProfiles([{...row,profile:{...row.profile,versao_documento:"v2"}}],input));
});
const event={id:"event",nome:"Exame Saúde",tipo:"EXAME_ESCRITO",data_inicio:"2027-06-23",data_fim:"2027-07-02",offering_id:"offer",source_template_id:"profile",source_item_id:"item",source_version:"v1"};
test("activity provenance and precise course/grade filters",()=>{
  assert.deepEqual(selectAnnualMedEvents([event],row,"12",true),[event]);
  assert.deepEqual(selectAnnualMedEvents([event],row,"13",true),[]);
  assert.deepEqual(selectAnnualMedEvents([event],{...row,offering:{...row.offering,course:{tipo:"GESTAO",escola_id:"school"}}},"12",true),[]);
  for(const invalid of [{source_version:"v2"},{source_item_id:"wrong"},{offering_id:"wrong"},{source_template_id:"wrong"}])
    assert.deepEqual(selectAnnualMedEvents([{...event,...invalid}],row,"12",true),[]);
  const shared={...event,offering_id:null,source_template_id:"sibling",source_item_id:"sibling-item"};
  assert.deepEqual(selectAnnualMedEvents([shared],row,"12",true),[shared]);
});

test("all four published subsystems resolve independently in a mixed school",()=>{
  const subsystems=["PRE_ESCOLAR","REGULAR_ADULTOS","TECNICO_PROFISSIONAL","SECUNDARIO_PEDAGOGICO"];
  const rows=subsystems.map((subsystem,i):AnnualMedCourse=>{
    const suffix=String(i);
    return {...row,offering_id:"offer"+suffix,calendar_profile_id:"profile"+suffix,
      offering:{...row.offering,id:"offer"+suffix,course_id:"course"+suffix,education_subsystem:subsystem},
      profile:{...row.profile,id:"profile"+suffix,subsistema:subsystem,items:[{
        id:"item"+suffix,numero:null,nome:subsystem,tipo:"EVENTO_ESCOLA",data_inicio:"2027-06-01",data_fim:"2027-06-02"
      }]}};
  });
  const mixed=validateAnnualMedProfiles(rows,{...input,cursoIds:rows.map(r=>r.offering.course_id)});
  const events=rows.map(r=>({...r.profile.items[0],offering_id:r.offering_id,source_template_id:r.profile.id,source_item_id:r.profile.items[0].id,source_version:"v1"}));
  for(const r of rows){
    assert.equal(mixed.get(r.offering.course_id),r);
    assert.deepEqual(selectAnnualMedEvents(events,r,null,false).map(e=>e.nome),[r.profile.subsistema]);
  }
  assert.throws(()=>validateAnnualMedProfiles(rows.slice(0,3),{...input,cursoIds:rows.map(r=>r.offering.course_id)}));
});
