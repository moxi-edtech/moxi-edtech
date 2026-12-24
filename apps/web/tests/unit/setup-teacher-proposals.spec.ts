import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(p:string)=>readFileSync(new URL("../../"+p,import.meta.url),"utf8");
test("teacher assignment is manual only: no generated proposals or automatic assignment in the Assist",()=>{
 const resolver=read("src/components/professores/PendingTeacherResolution.tsx");
 const preview=read("src/app/api/escola/[id]/admin/setup/teacher-proposals/route.ts");
 const writer=read("src/lib/professores/atribuir-professor.server.ts");
 const quick=read("src/lib/professores/quick-assignment.ts");
 // O Assist oferece só a atribuição manual, no lugar, pelo componente canónico.
 assert.match(resolver,/<TurmaAtribuirProfessoresModal embedded/);
 assert.match(resolver,/Atribuir professores/);
 assert.doesNotMatch(resolver,/TeacherAssignmentProposals|Gerar propostas|auto-resolve|auto_assign/);
 // O leitor de candidatos continua a servir a escolha manual contextual
 // (horários), com autorização e sem escrita própria.
 assert.match(preview,/authorizeTeacherManage/);
 assert.match(preview,/school_teacher_proposals_v1/);
 assert.doesNotMatch(preview,/service[_]role|\.insert\(|\.update\(/);
 assert.match(quick,/replace_existing:false,proposal_year_id:scope.yearId/);
 assert.match(writer,/body.proposal_year_id \? 'school_teacher_confirm_proposal_v1' : 'assign_professor_turma_disciplina_atomic'/);
 assert.match(preview,/PT409/);
 assert.match(writer,/PT409/);
});

test("automatic teacher assignment is not offered or callable from any setup surface",()=>{
 const curriculum=read("src/components/escola/settings/CurriculumConfigurationWorkspace.tsx");
 const client=read("src/lib/setupStateClient.ts");
 const autoResolve=read("src/app/api/escola/[id]/admin/setup/auto-resolve/route.ts");
 for(const source of [curriculum,client,autoResolve])
  assert.doesNotMatch(source,/auto_assign_school_teachers_by_specialty|Atribuir automaticamente|Auto-atribuir professores|Tentar atribuição automática/);
 assert.doesNotMatch(autoResolve,/action: z\.enum\(\['teachers'/);
 assert.match(autoResolve,/action: z\.enum\(\['horarios'\]\)/);
 // Pendências docentes apontam para a gestão manual, nunca para uma acção automática.
 assert.match(client,/TEAM_TEACHER_CONSISTENCY[\s\S]{0,300}label: "Gerir professores"/);
});

test("DP manual assignment and proposal confirmation use narrow canonical routes",()=>{
 const preview=read("src/app/api/escola/[id]/admin/setup/teacher-proposals/route.ts");
 const writer=read("src/lib/professores/atribuir-professor.server.ts");
 const shell=read("src/app/escola/[id]/direccao/page.tsx");
 const host=read("src/components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
 assert.match(preview,/hasPedagogicalCapability\(supabase as any,escolaId,"teachers.assign",auth.user.id\)/);
 assert.match(preview,/resolveEscolaIdForUser\(supabase as any,auth.user.id,id,id\)/);
 assert.match(writer,/const pedagogicalEligible = ctx\.escolaId === escolaId &&/);
 assert.match(writer,/if \(!authz\.allowed && !pedagogicalAssignment\)/);
 assert.match(writer,/body.proposal_year_id \? 'school_teacher_confirm_proposal_v1' : 'assign_professor_turma_disciplina_atomic'/);
 assert.match(writer,/!body.replace_existing && body.horarios == null && body.planejamento == null/);
 assert.match(writer,/hasPedagogicalCapability\(supabase as any,escolaId,"teachers.assign",user.id\)/);
 assert.match(shell,/if\(showAssignments&&!showClasses&&!canAssign\)notFound\(\)/);
 assert.match(host,/const canAssign=assignmentPermissions\?\.assign===true/);
 assert.match(host,/const assignClass=canAssign\?/);
 assert.match(host,/<TurmaAtribuirProfessoresModal/);
 assert.match(host,/permissions=\{assignmentPermissions\}/);
 assert.doesNotMatch(host,/service[_]role|staff_lifecycle|reset-password/);
});

test("selected pedagogical class shares the timetable state without mounting the administrative editor",()=>{
 const shell=read("src/app/escola/[id]/direccao/page.tsx");
 const host=read("src/components/institutional-access/DirectorTeacherAssignmentWorkspace.tsx");
 const reader=read("src/app/api/escolas/[id]/horarios/quadro/route.ts");
 assert.match(shell,/canAssign&&authority.capabilities.includes\("schedules.read"\)/);
 assert.match(shell,/assignmentClasses\?\.data\?\.some\(t=>t.id===query.turma\)/);
 assert.match(shell,/timetablePublicationState\(versions.data\)/);
 assert.match(host,/timetableStateLabels\[timetable.state\]/);
 assert.match(host,/<TurmaAtribuirProfessoresModal/);
 assert.match(host,/permissions=\{assignmentPermissions\}/);
 assert.doesNotMatch(host,/<TimetableWorkspace|\/api\/secretaria\/professores/);
 assert.match(reader,/escolaIdResolved===escolaId && await hasPedagogicalCapability\(supabase,escolaIdResolved,'schedules.read'\)/);
 const post=reader.slice(reader.indexOf("export async function POST"),reader.indexOf("export async function DELETE"));
 assert.match(post,/hasPedagogicalCapability\(supabase,escolaIdResolved,'schedules.publish_initial',user.id\)/);
 assert.match(post,/parsed.data.mode !== 'publish' \|\| parsed.data.only_unpublished !== true \|\| parsed.data.sync_missing_teachers/);
 assert.doesNotMatch(reader.slice(reader.indexOf("export async function DELETE")),/hasPedagogicalCapability/);
 assert.match(post,/upsertError.code === 'PT409'/);
});

test("DP specialist changes reuse the existing CAS routes, never the administrative titular fallback",()=>{
 const swap=read("src/app/api/escolas/[id]/professores/trocar-atribuicao/route.ts");
 const remove=read("src/app/api/secretaria/turmas/[id]/disciplinas/[disciplinaId]/route.ts");
 const ui=read("src/components/secretaria/TurmaAtribuirProfessoresModal.tsx");
 const quick=read("src/lib/professores/quick-assignment.ts");
 assert.match(swap,/hasPedagogicalCapability\(supabase, escolaId, "teachers.replace"\)/);
 assert.match(swap,/!pedagogical && error\?\.message\?\.includes\('TEACHER_REGIME_TITULAR_LAST_SUBJECT'\)/);
 assert.match(remove,/requestedEscolaId === escolaId && parsed.data.scope === 'subject'/);
 assert.match(remove,/hasPedagogicalCapability\(supabase, escolaId, "teachers.remove"\)/);
 assert.match(quick,/Array.isArray\(data.assignedItems\)/);
 assert.match(ui,/professor_anterior_id:removal.professor.id,scope:"subject"/);
 assert.match(ui,/professor_anterior_id: previousId/);
 assert.match(ui,/\/professores\/trocar-atribuicao/);
});

test("official synchronization reuses the existing assignment confirmation UI and preserves conflict feedback",()=>{
 const ui=read("src/components/professores/TeacherAssignmentQuickPicker.tsx");
 for(const route of ["src/app/api/escolas/[id]/professores/trocar-atribuicao/route.ts","src/lib/professores/atribuir-professor.server.ts","src/app/api/secretaria/turmas/[id]/disciplinas/[disciplinaId]/route.ts"])assert.match(read(route),/HORARIO_SYNC_CONFLICT\|HORARIO_SYNC_STALE\|HORARIO_RETRY/);
 assert.doesNotMatch(ui,/row.synchronizesOfficial|mantendo os tempos e salas/);
 assert.match(ui,/if\(committed\)onSaved\(\)/);
 assert.match(ui,/teacherConflictLabel\(selected\)/);
});

test("pedagogical class organization uses the existing curricular generator and CAS metadata route",()=>{
 const create=read("src/app/api/escola/[id]/admin/turmas/generate/route.ts");
 const edit=read("src/app/api/escolas/[id]/turmas/[turmaId]/route.ts");
 const ui=read("src/components/institutional-access/DirectorClassManagement.tsx");
 const subjects=read("src/app/api/escolas/[id]/disciplinas/route.ts");
 assert.match(create,/hasPedagogicalCapability\(supabase,userEscolaId,"classes.create"\)/);
 assert.match(create,/rpc\('gerar_turmas_from_curriculo'/);
 assert.match(edit,/hasPedagogicalCapability\(supabase as any,userEscolaId,"classes.edit"\)/);
 assert.match(edit,/mutation.eq\("updated_at",parsed.data.expected_updated_at\)/);
 assert.match(subjects,/userEscolaId===escolaId && !!publishedYear && !!cursoId/);
 const form=read("src/components/secretaria/TurmaForm.tsx");
 const curriculum=read("src/components/escola/settings/CurriculumConfigurationWorkspace.tsx");
 assert.match(ui,/criarTurmas: course/);
 assert.match(curriculum,/query.get\("criarTurmas"\)/);
 assert.match(curriculum,/loadPublishedCohortGroups/);
 assert.match(curriculum,/"Idempotency-Key": generationRetry.current.key/);
 assert.match(ui,/<TurmaForm/);
 assert.match(ui,/academicMetadata=\{selected\}/);
 assert.match(form,/expected_updated_at: data.updatedAt/);
 assert.match(form,/loadPublishedCohortGroups/);
});

test("pedagogical timetable editor reuses atomic RPC with mandatory CAS, no raw draft writes",()=>{
 const route=read("src/app/api/escolas/[id]/horarios/quadro/route.ts");
 const ui=read("src/components/institutional-access/DirectorTimetableEditor.tsx");
 assert.match(route,/pedagogical_timetable_editor_v1/);
 assert.match(route,/p_expected_revision:parsed.data.expected_revision/);
 assert.match(route,/canUseAtomicTimetableEditor\(supabase,escolaIdResolved,user.id\)/);
 assert.match(route,/readInstitutionalAuthority\(supabase,\s*schoolId,\s*actor\)/);
 assert.match(route,/authority.capabilities.includes\('schedules.manage'\)/);
 assert.match(ui,/saveTimetableRevision\(\{\.\.\.scope,schoolId:snapshot.school_id\},snapshot.revision,items/);
 assert.match(read("src/lib/horarios/timetable-editor-contract.ts"),/expected_revision:revision/);
 assert.match(ui,/setStale\(true\)/);
 assert.match(ui,/Republicar horário/);
});


test("candidate preview retains tenant and year boundaries and mirrors the transactional overlap guard",()=>{
 const sql=readFileSync(new URL("../../../../supabase/ops/candidates/teacher_proposals_timetable_conflicts_v1.sql",import.meta.url),"utf8");
 for(const fragment of ["auth.uid() IS NULL","p_escola_id IS DISTINCT FROM public.current_tenant_escola_id()","pedagogical_assignment_allowed(p_escola_id,p_turma,p_year)","other.escola_id=q.escola_id","ot.session_id=p_year AND ot.ano_letivo_id=p_year","qs.dia_semana=os.dia_semana AND qs.inicio<os.fim AND os.inicio<qs.fim","'timetableConflict',r.timetable_conflict"])assert.ok(sql.includes(fragment),fragment);
 assert.doesNotMatch(sql,/GRANT\s|ALTER FUNCTION|service_role/i);
});
