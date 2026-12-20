import type { AnnualMedCourse, AnnualMedActivity } from "./annual-med-profile-reader";
import { schoolCalendarDate } from "../academico/grade-period-context";

/** Planned dates only. No permission, completion, deadline or grade decision. */
import { MED_ACTIVITIES, type MedActivity } from "./med-activity-contract";
export { MED_ACTIVITIES, type MedActivity } from "./med-activity-contract";
type Modality = "referencia_lectiva"|"prova_trimestral"|"ordinaria"|"exame"|"exame_especial"|"recurso"|"indeterminada"|"encerramento";
type Mapping = {activities:readonly MedActivity[]; modalidade:Modality; agregada?:boolean; classe?:string; examClass?:boolean; rever?:boolean};
export type MedPlannedWindow = {
  source_item_id:string; nome:string; numero:number|null; data_inicio:string; data_fim:string;
  modalidade:Modality; agregada:boolean; por_conciliar:boolean;
  estado:"prevista"|"janela_em_curso"|"data_decorrida";
};
export type MedActivityPlan = {
  profile_id:string; source_version:string; offering_id:string; curso_id:string; curso_nome:string|null;
  classe:string|null; turma_de_exame:boolean; data_referencia:string;
  fases:{atividade:MedActivity; janelas:MedPlannedWindow[]}[];
};

// Exact published legacy items inspected against the PDF and installed catalog.
// No fuzzy label matching or new dates. A version/date change invalidates the
// special semantic mapping and requires documentary reconciliation.
const legacy = {
  "3f1ebd19-8ea8-7cfa-d1d2-bd4008b162c4":{profile:"REGULAR_ADULTOS",tipo:"CONSELHO_CLASSE",start:"2027-07-12",end:"2027-07-15",map:{activities:["CLASSIFICACAO","CONSELHOS"],modalidade:"ordinaria",agregada:true}},
  "10c59289-1073-b60d-b3d0-b2e99e8c7de2":{profile:"REGULAR_ADULTOS",tipo:"PUBLICACAO_PAUTA",start:"2027-07-16",end:"2027-07-16",map:{activities:["PAUTAS"],modalidade:"ordinaria"}},
  "aabce82f-687c-a76f-87cd-97b9a145b606":{profile:"REGULAR_ADULTOS",tipo:"EVENTO_ESCOLA",start:"2027-07-21",end:"2027-07-23",map:{activities:["EXAMES_RECURSOS"],modalidade:"recurso",rever:true}},
  "1916e9aa-b7bf-78c8-dd76-f9c26f081474":{profile:"REGULAR_ADULTOS",tipo:"EXAME_ESCRITO",start:"2027-07-05",end:"2027-07-09",map:{activities:["EXAMES_RECURSOS"],modalidade:"exame",examClass:true,rever:true}},
  "5f864de0-980c-2c6d-42ba-dfa9ea85d92a":{profile:"TECNICO_PROFISSIONAL",tipo:"EXAME_ESCRITO",start:"2027-06-23",end:"2027-07-02",map:{activities:["EXAMES_RECURSOS"],modalidade:"exame",classe:"12"}},
  "0326dabe-d7bf-8ac6-621e-e194b2d1cdb8":{profile:"SECUNDARIO_PEDAGOGICO",tipo:"EXAME_ESCRITO",start:"2027-06-23",end:"2027-07-02",map:{activities:["EXAMES_RECURSOS"],modalidade:"exame",classe:"12"}},
  "9fae3d77-300d-714c-d78c-be6670ad2178":{profile:"TECNICO_PROFISSIONAL",tipo:"PUBLICACAO_PAUTA",start:"2027-08-26",end:"2027-08-27",map:{activities:["CLASSIFICACAO","CONSELHOS","PAUTAS"],modalidade:"exame_especial",agregada:true,examClass:true,rever:true}},
  "788ef058-5177-c095-b610-906e9bdaf4ba":{profile:"TECNICO_PROFISSIONAL",tipo:"EXAME_EXTRAORDINARIO",start:"2027-08-23",end:"2027-08-25",map:{activities:["EXAMES_RECURSOS"],modalidade:"exame_especial",examClass:true,rever:true}},
  "59ba63c4-0f76-082c-044e-7661cc0bdef7":{profile:"SECUNDARIO_PEDAGOGICO",tipo:"EXAME_EXTRAORDINARIO",start:"2027-08-23",end:"2027-08-25",map:{activities:["EXAMES_RECURSOS"],modalidade:"exame_especial",examClass:true,rever:true}},
} satisfies Record<string,{profile:string;tipo:string;start:string;end:string;map:Mapping}>;

function mapping(row:AnnualMedCourse,item:AnnualMedActivity):Mapping|null{
  const known=(legacy as Record<string,{profile:string;tipo:string;start:string;end:string;map:Mapping}>)[item.id];
  if(known){
    if(row.profile.ano_base===2026&&row.profile.versao_documento==="FINAL-ACTUALIZADO"&&row.profile.subsistema===known.profile&&item.tipo===known.tipo&&item.data_inicio===known.start&&item.data_fim===known.end)return known.map;
    return null; // semantic drift is not a new authority
  }
  switch(item.tipo){
    case "PERIODO_LETIVO":return {activities:["LECTIVAS"],modalidade:"referencia_lectiva"};
    case "PROVA_TRIMESTRAL":return {activities:["AVALIACOES"],modalidade:"prova_trimestral"};
    case "CONSELHO_CLASSE":return {activities:["CONSELHOS"],modalidade:"indeterminada",rever:true};
    case "PUBLICACAO_PAUTA":return {activities:["PAUTAS"],modalidade:"indeterminada",rever:true};
    case "EXAME_NACIONAL":case "EXAME_ORAL":case "EXAME_ESCRITO":case "EXAME_EXTRAORDINARIO":
      return {activities:["EXAMES_RECURSOS"],modalidade:"exame",examClass:!item.grade_codes?.length,rever:!item.grade_codes?.length};
    case "ENCERRAMENTO_ANO_LETIVO":return {activities:["ENCERRAMENTO"],modalidade:"encerramento",rever:true};
    default:return null; // generic events, pauses and holidays do not define deadlines
  }
}
function isDate(value:string){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const date=new Date(value+"T00:00:00Z");
  return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
}
function matches(values:readonly string[]|null|undefined,value:string|null|undefined){
  return !values?.length || Boolean(value&&values.includes(value));
}
export function projectMedActivityPlan(row:AnnualMedCourse,scope:{gradeCode:string|null;isExamClass:boolean},now=new Date()):MedActivityPlan{
  const today=schoolCalendarDate(now);
  const groups=new Map<MedActivity,MedPlannedWindow[]>(MED_ACTIVITIES.map(([key])=>[key,[]]));
  for(const item of row.profile.items){
    if(!isDate(item.data_inicio)||!isDate(item.data_fim)||item.data_inicio>item.data_fim
      ||item.data_inicio<row.profile.data_inicio||item.data_fim>row.profile.data_fim
      ||!matches(item.grade_codes,scope.gradeCode)||!matches(item.education_subsystems,row.offering.education_subsystem)
      ||!matches(item.education_levels,row.offering.education_level)||!matches(item.cycles,row.offering.cycle)
      ||!matches(item.course_types,row.offering.course?.tipo))continue;
    const map=mapping(row,item);
    if(!map||(map.classe&&map.classe!==scope.gradeCode)||(map.examClass&&!scope.isExamClass))continue;
    const window:MedPlannedWindow={source_item_id:item.id,nome:item.nome,numero:item.numero??null,
      data_inicio:item.data_inicio,data_fim:item.data_fim,modalidade:map.modalidade,agregada:map.agregada===true,
      por_conciliar:map.rever===true,estado:today<item.data_inicio?"prevista":today>item.data_fim?"data_decorrida":"janela_em_curso"};
    for(const phase of map.activities)groups.get(phase)!.push(window);
  }
  return {profile_id:row.profile.id,source_version:row.profile.versao_documento,offering_id:row.offering_id,curso_id:row.offering.course_id,
    curso_nome:row.offering.course?.nome??null,classe:scope.gradeCode,turma_de_exame:scope.isExamClass,data_referencia:today,
    fases:MED_ACTIVITIES.map(([atividade])=>({atividade,janelas:groups.get(atividade)!.sort((a,b)=>a.data_inicio.localeCompare(b.data_inicio)||a.source_item_id.localeCompare(b.source_item_id))}))};
}
