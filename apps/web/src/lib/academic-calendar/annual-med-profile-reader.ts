import { CalendarEventScopeError, validateCalendarEventScope } from "../academico/calendar-events-read";
import { selectApplicableOfficialEvents, type SchoolCalendarTemplateItem, type SchoolCalendarEvent } from "./visible-official-events";

export type AnnualMedActivity = SchoolCalendarTemplateItem & {
  id:string; numero:number|null;
};
type Year = {ano_base:number;estado:string;versao_documento:string;data_inicio:string;data_fim:string};
type Profile = {
  id:string;ano_base:number;calendario_canonico_ano:number;subsistema:string;
  estado:string;is_oficial:boolean;versao_documento:string;data_inicio:string;data_fim:string;
  official:Year|null;items:AnnualMedActivity[];
};
type Offering = {
  id:string;course_id:string;education_subsystem:string;education_level:string;cycle:string|null;
  escola_id:string;course:{tipo:string|null;escola_id:string;nome?:string|null}|null;
};
export type AnnualMedCourse = {
  offering_id:string;calendar_profile_id:string;offering:Offering;profile:Profile;
  year:{ano:number;escola_id:string;data_inicio:string;data_fim:string};
};
function unavailable():never {
  throw new CalendarEventScopeError("CALENDAR_COURSE_NOT_MAPPED","O perfil oficial do curso não está conciliado para este ano lectivo.");
}

/** Pure validation of the selected year, not the mutable active-year pointer. */
export function validateAnnualMedProfiles(rows:AnnualMedCourse[],input:{escolaId:string;yearBase:number;cursoIds:string[]}){
  const ids=new Set(input.cursoIds);
  const byCourse=new Map<string,AnnualMedCourse>();
  for(const row of rows){
    const o=row.offering,p=row.profile,c=p?.official,y=row.year;
    if(!o||!p||!c||!y||y.escola_id!==input.escolaId||y.ano!==input.yearBase||y.data_inicio!==c.data_inicio||y.data_fim!==c.data_fim||!ids.has(o.course_id)||byCourse.has(o.course_id)
      ||o.escola_id!==input.escolaId||!o.course||o.course.escola_id!==input.escolaId||row.offering_id!==o.id
      ||row.calendar_profile_id!==p.id||p.ano_base!==input.yearBase||p.calendario_canonico_ano!==input.yearBase
      ||p.subsistema!==o.education_subsystem||p.estado!=="PUBLICADO"||p.is_oficial!==true
      ||c.ano_base!==input.yearBase||c.estado!=="PUBLICADO"||c.versao_documento!==p.versao_documento
      ||c.data_inicio!==p.data_inicio||c.data_fim!==p.data_fim||!Array.isArray(p.items)||p.items.length>=500)
      unavailable();
    byCourse.set(o.course_id,row);
  }
  if(byCourse.size!==ids.size)unavailable();
  return byCourse;
}

/** One bounded, RLS-scoped request for the already authorized courses.
 * No service role; no fallback to the active-year pointer. */
export async function readAnnualMedCalendarProfiles(db:any,input:{escolaId:string;anoLetivoId:string;yearBase:number;cursoIds:string[];includeActivities?:boolean}){
  validateCalendarEventScope({...input,offeringIds:[]});
  const cursoIds=[...new Set(input.cursoIds)];
  // IDs are established by the authorized turma reader, never query parameters.
  if(cursoIds.some(id=>!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))||cursoIds.length>500)unavailable();
  if(!cursoIds.length)return new Map<string,AnnualMedCourse>();
  const activities=input.includeActivities===false?"":",items:calendario_template_items(id,numero,nome,tipo,data_inicio,data_fim,applies_to_all_offerings,grade_codes,education_subsystems,education_levels,cycles,course_types)";
  let query=db.from("school_offering_med_year_profiles")
    .select(`offering_id,calendar_profile_id,year:anos_letivos!annual_med_school_year_fk!inner(ano,escola_id,data_inicio,data_fim),offering:school_education_offerings!annual_med_school_offering_fk!inner(id,course_id,escola_id,education_subsystem,education_level,cycle,course:cursos!school_education_offerings_course_id_fkey(tipo,escola_id,nome)),profile:calendario_templates!school_offering_med_year_profiles_calendar_profile_id_fkey!inner(id,ano_base,calendario_canonico_ano,subsistema,estado,is_oficial,versao_documento,data_inicio,data_fim,official:calendarios_oficiais_anos!calendario_templates_calendario_canonico_ano_fkey!inner(ano_base,estado,versao_documento,data_inicio,data_fim)${activities})`,{count:"exact"})
    .eq("escola_id",input.escolaId).eq("ano_letivo_id",input.anoLetivoId)
    .in("offering.course_id",cursoIds).limit(500);
  if(input.includeActivities!==false)query=query.limit(500,{referencedTable:"profile.items"});
  const {data,error,count}=await query;
  if(error)throw error;
  if(count!==(data??[]).length)unavailable();
  return validateAnnualMedProfiles((data??[]).map((row:AnnualMedCourse)=>input.includeActivities===false?{...row,profile:{...row.profile,items:[]}}:row),{...input,cursoIds});
}

export function offeringEventContext(row:AnnualMedCourse){
  return {...row.offering,course_type:row.offering.course?.tipo??null};
}

/** Shared visibility gate for instantiated official activities. A school-wide
 * event can come from a sibling profile, but only the exact applicable
 * activity in the selected annual profile may be shown. */
export function selectAnnualMedEvents<T extends SchoolCalendarEvent & {
  source_template_id:string|null;source_item_id:string|null;source_version:string|null;
}>(events:T[],row:AnnualMedCourse,gradeCode:string|null,isExamClass:boolean):T[]{
  return selectApplicableOfficialEvents(events.filter(event=>
    Boolean(event.source_template_id&&event.source_item_id)
    &&event.source_version===row.profile.versao_documento
    &&(event.offering_id===null||(
      event.source_template_id===row.profile.id&&row.profile.items.some(item=>
        item.id===event.source_item_id&&item.tipo===event.tipo&&item.nome===event.nome
        &&item.data_inicio===event.data_inicio&&item.data_fim===event.data_fim)
    ))),row.profile.items,[row.offering_id],gradeCode,isExamClass,offeringEventContext(row));
}
