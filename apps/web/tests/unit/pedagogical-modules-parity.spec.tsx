import * as React from "react";
import {test} from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
import {renderToStaticMarkup} from "react-dom/server";
import SecretaryCardView from "../../src/components/secretaria/TurmaDirectoryCards";
import {ProfCard} from "../../src/components/professores/TeacherDirectoryPresentation";
import {TurmaMetadataField} from "../../src/components/secretaria/TurmaMetadataFields";
import AttendancePeriodClosure from "../../src/components/secretaria/AttendancePeriodClosure";
import {canAccessDirectorArea,directorRouteAlias,pedagogicalNavigation} from "../../src/lib/institutional-access/director-routes";
import type {InstitutionalAuthority} from "../../src/lib/institutional-access/authority-contract";
const src=(p:string)=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
const authority=(caps:string[]):InstitutionalAuthority=>({userId:"u",schoolId:"s",membershipRole:"diretor_pedagogico",portal:"admin",approvedRouteTemplates:[],capabilities:caps as InstitutionalAuthority["capabilities"]});
Object.assign(globalThis,{React});
const noop=()=>{};
test("academic directory uses canonical card and omits private identity, credentials and financial employment data",()=>{
 const prof={user_id:"u",nome:"Ana",email:"PRIVATE-EMAIL",last_login:"2026-12-12T00:00:00Z",numero_bi:"PRIVATE-BI",carga_contratual_minutos:2400,area_formacao:"Matemática",habilitacoes:"Licenciatura",carga_horaria_maxima:20,turnos_disponiveis:["Manhã"] as ["Manhã"]};
 const academic=renderToStaticMarkup(<ProfCard prof={prof} academicOnly onView={noop} onEdit={noop} onResend={noop} onReset={noop}/>);
 const general=renderToStaticMarkup(<ProfCard prof={prof} onView={noop} onEdit={noop} onResend={noop} onReset={noop}/>);
 assert.match(academic,/Consultar professor Ana/);assert.match(academic,/Licenciatura/);
 assert.doesNotMatch(academic,/PRIVATE-|2400|Último acesso|Reenviar|Redefinir/);
 assert.match(general,/PRIVATE-EMAIL/);assert.match(general,/title="Editar"/);
 assert.doesNotMatch(academic,/group-hover:opacity/);
});
test("canonical metadata input preserves validation and does not require a room",()=>{
 const cap=renderToStaticMarkup(<TurmaMetadataField name="capacidade" label="Capacidade" value="35" type="number" max={200} onChange={noop}/>);
 assert.match(cap,/min="1"/);assert.match(cap,/max="200"/);assert.match(cap,/required/);
 const room=renderToStaticMarkup(<TurmaMetadataField name="sala" label="Sala" value="" onChange={noop}/>);
 assert.doesNotMatch(room,/required/);assert.match(room,/aria-label="Sala"/);
 assert.match(src("components/secretaria/TurmaForm.tsx"),/<TurmaMetadataField/);
 assert.match(src("components/institutional-access/DirectorClassManagement.tsx"),/<TurmaForm/);
 assert.match(src("components/secretaria/TurmaForm.tsx"),/<AcademicMetadataForm/);
});
test("attendance never invents an open period before authoritative status and read-only cannot close",()=>{
 const props={schoolId:"s",turmaId:"t",periodos:[],periodoId:"p",onPeriodChange:noop};
 const mutable=renderToStaticMarkup(<AttendancePeriodClosure {...props}/>);
 const readonly=renderToStaticMarkup(<AttendancePeriodClosure {...props} canClose={false}/>);
 assert.match(mutable,/Por confirmar/);assert.doesNotMatch(mutable,/>Aberto</);
 assert.match(mutable,/disabled=""[^>]*>Fechar período/);assert.doesNotMatch(readonly,/Fechar período/);
 assert.match(src("components/secretaria/TurmaDetailClient.tsx"),/<AttendancePeriodClosure/);
});
test("each newly composed area requires its own competence, and unknown routes fail closed",()=>{
 for(const [area,caps] of Object.entries({"preparar-turmas":["classes.read","classes.create","classes.edit","curriculum.manage"],"visao-academica":["academic.summary"],planos:["lessons.review"],frequencia:["students.read","attendance.read"],fechos:["grades.read","attendance.read","academic.close"],"fechos-cockpit":["grades.read","attendance.read","academic.close"],"fechos-sanidade":["grades.read","attendance.read","academic.close"],relatorios:["reports.academic"],documentos:["documents.academic.read"],avaliacao:["academic.settings.manage"],"calendario-avaliacoes":["calendar.read"]})){
  assert.equal(canAccessDirectorArea(authority(["dashboard.read",...caps]),area),true,area);
  for(const denied of caps)assert.equal(canAccessDirectorArea(authority(["dashboard.read",...caps.filter(c=>c!==denied)]),area),false,area+" without "+denied);
 }
 assert.equal(canAccessDirectorArea(authority(["dashboard.read"]),"financeiro"),false);
 assert.equal(directorRouteAlias("/operacoes/documentos-oficiais/qualquer","diretor_pedagogico"),null);
 assert.equal(directorRouteAlias("/operacoes/configuracoes/financeiro","diretor_pedagogico"),null);
});
test("canonical navigation includes complete academic areas and excludes mixed administrative siblings",()=>{
 const a=authority(["dashboard.read","academic.summary","curriculum.read","curriculum.manage","classes.read","teachers.read","teachers.assign","lessons.review","students.read","attendance.read","grades.read","academic.close","reports.academic","documents.academic.read","academic.settings.manage","calendar.read"]);
 const links=pedagogicalNavigation(a,"s","u",true).flatMap(i=>[i,...i.children??[]]);
 for(const label of ["Visão geral","Planos de aula","Frequência","Fechamento Trimestral","Cockpit de Prontidão","Mapa de Aproveitamento","Documentos Oficiais (MED)","Sistema de avaliação","Calendário de avaliações"])assert.ok(links.some(i=>i.label===label),label);
 assert.ok(links.every(i=>!/financeiro|propinas|assinatura|acessos|admissoes|funcionarios/.test(i.href)));
 assert.equal(pedagogicalNavigation(a,"other","u",true).length,0);
});
test("curriculum and closing entry routes delegate to exactly the same implementations",()=>{
 for(const [page,shared] of [["app/escola/[id]/(portal)/admin/configuracoes/turmas/page.tsx","CurriculumConfigurationWorkspace"],["app/secretaria/(portal-secretaria)/fechamento-academico/page.tsx","AcademicClosingWorkspace"],["app/secretaria/(portal-secretaria)/fechamento-academico/cockpit/page.tsx","AcademicClosingReadinessWorkspace"],["app/secretaria/(portal-secretaria)/fechamento-academico/sanidade/page.tsx","AcademicClosingChecksWorkspace"]]){
  const route=src(page);assert.match(route,new RegExp(shared));assert.doesNotMatch(route,/fetch\(|supabase/);
  assert.match(src("app/escola/[id]/direccao/page.tsx"),new RegExp("<"+shared));
 }
 const curriculum=src("components/escola/settings/CurriculumConfigurationWorkspace.tsx");
 for(const component of ["DisciplinaModal","CurricularChoiceEditor","CurriculumBatchEditor"])assert.match(curriculum,new RegExp("<"+component));
 assert.match(curriculum,/academicOnly \? Promise.resolve\(null\) : fetch/);
 assert.match(curriculum,/loadError\?<div role="alert"/);
});
test("teacher actions and calendar writes fail closed without the corresponding action competence",()=>{
 const modal=src("components/secretaria/TurmaAtribuirProfessoresModal.tsx");
 for(const permission of ["assign","replace","remove","regime"])assert.match(modal,new RegExp("permissions\\."+permission));
 assert.match(modal,/if \(!permissions.replace\) return/);assert.match(modal,/if \(!permissions.assign\) return/);
 assert.match(src("components/academico/CalendarioAvaliacoesClient.tsx"),/if\(readOnly\)return false/);
 const teacher=src("components/professores/TeacherDirectoryPresentation.tsx");
 assert.match(teacher,/!academicOnly && onEdit && <button/);assert.match(teacher,/onDirtyChange=\{setDirty\}/);
 assert.match(src("components/professores/TeacherWorkloadEditor.tsx"),/contratual: academicOnly \? "" : contract/);
});
test("official academic documents filter mixed types and unavailable reads never show successful emptiness",()=>{
 const docs=src("components/secretaria/DocumentosOficiaisBatchClient.tsx");
 assert.match(docs,/<option value="certificado">Certificado/);
 assert.match(docs,/\["trimestral","anual","boletim_trimestral","certificado"\]\.includes\(job.tipo\)/);
 assert.match(src("app/api/secretaria/documentos-oficiais/lote/route.ts"),/klasse_pedagogical_document_job_v1/);
 assert.match(docs,/pendenciasError \? \(/);
 assert.match(docs,/!jobsError && jobs.length === 0/);
 assert.match(docs,/!loading && !turmasError && filteredTurmas.length === 0/);
 assert.match(docs,/latestJob\?\.download_url\?/);
 assert.match(docs,/if \(!canIssue \|\| submitting/);
});

test("academic class cards reuse canonical actions without pretending unknown occupancy, health or waitlists",()=>{
 const props={items:[{id:"t",nome:"10.ª A",capacidade_maxima:35,sala:"Sala 1",turno:"M"}],detailHrefBase:"/turmas",secretariaBase:"/secretaria",onEdit:noop,onAssignProfessors:noop,canManagePedagogy:true,canPrint:false,nominalOrder:"nome_asc" as const,pedagogicoStats:{t:{turma_id:"t",media_presenca:100,media_notas:100,alunos_abaixo_presenca:0,alunos_abaixo_notas:0,is_desescoberta:false,decomposicao_saude:null,candidatos_espera:99}},selectedIds:new Set<string>(),onToggleSelect:noop};
 const academic=renderToStaticMarkup(<SecretaryCardView {...props} academicOnly/>);
 assert.match(academic,/Lotação por confirmar/);assert.match(academic,/Estado por confirmar/);
 assert.match(academic,/aria-label="Editar 10.ª A"/);assert.match(academic,/aria-label="Gerir docentes de 10.ª A"/);
 assert.doesNotMatch(academic,/0\/35 alunos|Saudável|admissoes|type="checkbox"|99 candidato/);
 const general=renderToStaticMarkup(<SecretaryCardView {...props}/>);
 assert.match(general,/type="checkbox"/);assert.match(general,/admissoes/);
 assert.match(src("components/secretaria/TurmasListClient.tsx"),/from ".\/TurmaDirectoryCards"/);
 assert.match(src("components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx"),/<SecretaryCardView academicOnly/);
});
