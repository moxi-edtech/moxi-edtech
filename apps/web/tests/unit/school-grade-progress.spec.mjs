import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=p=>readFileSync(new URL("../../src/"+p,import.meta.url),"utf8");
const sql=readFileSync(new URL("../../../../supabase/ops/candidates/school_grade_progress_read.sql",import.meta.url),"utf8");
test("progress is scoped to official academic year/term and is read only",()=>{
 const api=src("app/api/secretaria/notas/acompanhamento/route.ts");
 assert.match(api,/authorizePedagogicalOperation\(db,school,auth.user.id,"grades.read"/);
 assert.match(api,/resolveAcademicYearScope/);
 assert.match(api,/readVerifiedAcademicTrimesters/);
 assert.match(api,/private, no-store/);
 assert.match(api,/prazo_efectivo_em:period\.prazo_efectivo_em\?\?null/);
 assert.match(api,/periodos:periods\.map\(p=>\(\{id:p\.id,numero:p\.numero,prazo_efectivo_em:p\.prazo_efectivo_em\?\?null\}\)\)/);
 assert.match(sql,/klasse_auth_session_live/);
 assert.match(sql,/cc_security.allowed_turma/);
 assert.match(sql,/cc_security.allowed_aluno/);
 assert.match(sql,/internal.matricula_curricular_eligible_v1/);
 assert.match(sql,/ad7b3c46843a1bd7cbebfbdf39a3ee4c/);
 assert.match(sql,/public.pauta_conclusoes/);
 assert.match(sql,/n.valor IS NOT NULL/);
 assert.doesNotMatch(sql,/INSERT INTO|UPDATE public\.|DELETE FROM|mv_professor_pendencias/);
});
test("both director experiences reuse the on-demand component and distinct conclusion states",()=>{
 const panel=src("components/layout/operacoes/GradeProgressCard.tsx");
 assert.match(panel,/open&&<GradeProgressPanel/);
 assert.match(panel,/periodoId/);
 assert.match(panel,/Notas lançadas · por concluir/);
 assert.match(panel,/Notas por lançar/);
 assert.match(panel,/Pauta concluída/);
 assert.match(panel,/gradeLaunchDeadlineLabel\(result\.prazo_efectivo_em\)/);
 assert.match(panel,/gradeLaunchSummaryLabel\(result\.summary\)/);
 assert.doesNotMatch(panel,/não equivale a fecho oficial|Por reconciliar|elegibilidade curricular/);
 assert.match(panel,/page\*50>=result.total/);
 assert.doesNotMatch(panel,/\.channel\(|setInterval/);
 assert.match(src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx"),/gradeSchoolId&&<GradeProgressCard/);
 assert.match(src("components/institutional-access/DirectorAcademicDashboard.tsx"),/gradeSchoolId=\{canGrades\?schoolId:undefined\}/);
 assert.match(src("components/layout/escola-admin/EscolaAdminDashboardContent.tsx"),/<GradeProgressCard escolaId=\{escolaId\} portalBase="operacoes"/);
 assert.match(panel,/new URLSearchParams\(\{ano:String\(result.ano\),turma:row.turma_id,disciplina:row.disciplina_id,periodo:String\(result.trimestre\)\}\)/);
});

test("dashboard card shows canonical summary and deadline, never page aggregation",()=>{
 const panel=src("components/layout/operacoes/GradeProgressCard.tsx");
 assert.match(panel,/gradeLaunchDeadlineLabel\(data\.prazo_efectivo_em\)/);
 assert.match(panel,/gradeLaunchSummaryLabel\(data\.summary\)/);
 assert.match(panel,/row\.professor_nome/);
 // summary counts come from the reader; rows are never reduced into teacher totals
 assert.doesNotMatch(panel,/\.reduce\(|professor_id/);
 assert.doesNotMatch(panel,/setInterval|\.channel\(/);
});
