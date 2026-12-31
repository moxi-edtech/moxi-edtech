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
 assert.match(panel,/Notas completas · confirmação anterior/);
 assert.match(panel,/Notas por lançar/);
 assert.match(panel,/Notas completas/);
 assert.match(panel,/gradeLaunchDeadlineLabel\(headline\.prazo_efectivo_em\)/);
 assert.match(panel,/gradeLaunchSummaryLabel\(headline\.summary\)/);
 assert.doesNotMatch(panel,/não equivale a fecho oficial|Por reconciliar|elegibilidade curricular/);
 assert.match(panel,/page\*50>=result.total/);
 assert.doesNotMatch(panel,/\.channel\(|setInterval/);
 assert.match(src("components/layout/escola-admin/PedagogicalDashboardPresentation.tsx"),/gradeSchoolId&&<GradeProgressCard/);
 assert.match(src("components/institutional-access/DirectorAcademicDashboard.tsx"),/gradeSchoolId=\{canGrades\?schoolId:undefined\}/);
 assert.match(src("components/layout/escola-admin/EscolaAdminDashboardContent.tsx"),/<GradeProgressCard escolaId=\{escolaId\} portalBase="operacoes"/);
 // Consultar notas abre no lugar, dentro do painel: sem navegação.
 assert.doesNotMatch(panel,/next\/link|href=|router\.|window\.location/);
 assert.match(panel,/onConsultar=\{\(pauta,professorNome,trigger\)=>openPauta/);
 assert.match(panel,/onClick=\{\(\)=>openPauta\(\{id:row\.id/);
 assert.match(panel,/PautaConsulta pauta=\{selectedPauta\} onBack=\{closePauta\}/);
 assert.match(panel,/selectedPauta\?"hidden":"space-y-4"/);
 assert.match(panel,/Voltar à lista/);
 assert.match(panel,/listScroll\.current=scrollParent\(\)\?\.scrollTop/);
 assert.match(panel,/el\.scrollTop=listScroll\.current/);
 // Mesmo leitor pauta-grid, validado contra a pauta seleccionada.
 assert.match(panel,/\/pauta-grid\?/);
 assert.match(panel,/data\.meta\?\.turma_disciplina_id!==pauta\.id/);
 const grid=src("app/api/secretaria/turmas/[id]/pauta-grid/route.ts");
 assert.match(grid,/authorizePedagogicalOperation\(supabase as any, escolaId, user\.id, 'grades\.read'/);
 assert.match(grid,/!gradesRead\.allowed/);
 // Abertura do consultar: sem metadados de documento e sem estágios
 // sequenciais desnecessários (auth+turma, contexto+atribuição,
 // modelo+regime+matrículas em paralelo; assert sem reler a turma).
 assert.match(panel,/documento:"0"/);
 assert.match(grid,/documento: z\.enum\(\['0', '1'\]\)/);
 assert.match(grid,/const turmaPromise = Promise\.resolve\(supabase/);
 assert.match(grid,/\[membership, canWriteAcademic, canWritePending, authz, gradesRead\] = await Promise\.all/);
 assert.match(grid,/const assignmentPromise = \(async/);
 assert.match(grid,/\[modelo, regime, matriculasResult\] = await Promise\.all/);
 assert.doesNotMatch(grid,/assertAcademicYearEntity/);
});

test("dashboard card shows canonical summary and deadline, never page aggregation",()=>{
 const panel=src("components/layout/operacoes/GradeProgressCard.tsx");
 assert.match(panel,/gradeLaunchDeadlineLabel\(data\.prazo_efectivo_em\)/);
 assert.match(panel,/gradeLaunchSummaryLabel\(data\.summary\)/);
 assert.match(panel,/row\.professor_nome/);
 // The client never aggregates rows into teacher totals: it asks the server
 // for the exact aggregate and renders the sections it receives.
 assert.doesNotMatch(panel,/\.reduce\(/);
 assert.match(panel,/aggregate:"professores"/);
 assert.match(panel,/Terminaram tudo/);
 assert.match(panel,/"Faltam"/);
 assert.match(panel,/Sem professor atribuído/);
 assert.match(panel,/Ver situação do professor/);
 assert.match(panel,/profileId=\{teacher\.profile_id\}/);
 assert.doesNotMatch(panel,/setInterval|\.channel\(/);
 // No teacher-reminder writer exists yet, so no such button is offered.
 assert.doesNotMatch(panel,/Lembrar professor|dispatchAssistNotificacao/);
});

test("per-teacher aggregate is exact server-side over the canonical reader",()=>{
 const api=src("app/api/secretaria/notas/acompanhamento/route.ts");
 assert.match(api,/aggregate:z\.enum\(\["professores"\]\)/);
 assert.match(api,/aggregateTeacherGradeProgress\(pages,\{trimestre:period\.numero,ano:year\.ano\}\)/);
 assert.match(api,/GRADE_PROGRESS_TEACHER_MAX_TOTAL/);
 assert.match(api,/GRADE_PROGRESS_TEACHER_AGGREGATE_TOO_LARGE/);
 assert.match(api,/GRADE_PROGRESS_TEACHER_AGGREGATE_INCONSISTENT/);
 assert.match(api,/p_q:args\.aggregate\?"":args\.q/);
 assert.match(api,/p_state:args\.aggregate\?"todos":args\.state/);
 // profile_id comes from the canonical professores mapping, gated by the
 // same capability the situation route requires; never professor_id itself.
 assert.match(api,/authorizePedagogicalOperation\(db,school,userId,"teachers\.read",roles\)/);
 assert.match(api,/\.from\("professores"\)\.select\("id,profile_id"\)\.eq\("escola_id",school\)/);
 assert.doesNotMatch(api,/service_role/);
 const situation=src("components/professores/TeacherOperationalSituation.tsx");
 assert.doesNotMatch(situation,/Por reconciliar/);
});

test("v2 reader keeps the contract without per-row function calls (timeout regression)",()=>{
 const v2=readFileSync(new URL("../../../../supabase/ops/candidates/school_grade_progress_read_v2.sql",import.meta.url),"utf8");
 // Predecessor is the installed production body, not the v1 candidate.
 assert.match(v2,/c2a7f623f089fc6c1e95a4064a63073b/);
 assert.match(v2,/SCHOOL_GRADE_PROGRESS_V2_BASELINE_CHANGED/);
 // Same authorisation and contract guard as installed v1.
 assert.match(v2,/klasse_auth_session_live/);
 assert.match(v2,/faec644fca446ffb7cd52edc49165304/);
 assert.match(v2,/pf\.nome AS professor_nome/);
 assert.match(v2,/raa_general_period_components_v1\(avaliacao_modelo_snapshot,term\)/);
 // Shortcuts proven equivalent from the installed function bodies:
 // polo visibility computed once, curricular function only for enrolments
 // with options, model resolved once per distinct key.
 assert.match(v2,/v_all_visible := NOT cc_security\.is_enforced\(p_school\) OR cc_security\.is_school_admin\(p_school\)/);
 assert.match(v2,/WHERE NOT v_all_visible/);
 assert.match(v2,/opcao_matriculas AS MATERIALIZED/);
 assert.match(v2,/model_keys AS MATERIALIZED/);
 assert.match(v2,/GROUP BY curso_id,classe_id,avaliacao_mode,avaliacao_modelo_id,avaliacao_disciplina_id,avaliacao_modelo_snapshot/);
 // Recorded components counted set-based, NPT/PT alias preserved.
 assert.match(v2,/recorded AS MATERIALIZED/);
 assert.match(v2,/WHEN upper\(trim\(av\.tipo\)\) IN \('NPT','PT'\) THEN 'NPT'/);
 assert.doesNotMatch(v2,/EXISTS\(SELECT 1 FROM public\.notas/);
 assert.doesNotMatch(v2,/INSERT INTO|UPDATE public\.|DELETE FROM/);
 const api=src("app/api/secretaria/notas/acompanhamento/route.ts");
 assert.match(api,/console\.error\("school_grade_progress_v1 failed",\{code:error\.code\?\?null,offset\}\)/);
});
test("consulta da pauta é legível: resumo, busca/filtro/ordenação, estados e download no lugar",()=>{
 const panel=src("components/layout/operacoes/GradeProgressCard.tsx");
 for(const rotulo of ["Alunos","Lançadas","Em branco","Média MT","Negativas"])assert.match(panel,new RegExp('"'+rotulo+'"'));
 assert.match(panel,/Pesquisar aluno/);
 assert.match(panel,/aria-pressed=\{filtro===valor\}/);
 for(const filtro of ["todos","em_branco","negativas"])assert.match(panel,new RegExp('"'+filtro+'"'));
 assert.match(panel,/Por número/);assert.match(panel,/Por nome/);
 assert.match(panel,/localeCompare\(b\.nome,"pt"\)/);
 assert.match(panel,/tabular-nums/);
 assert.match(panel,/border-klasse-green\/40 bg-klasse-green\/5/);
 assert.match(panel,/text-destructive/);
 assert.match(panel,/bg-amber\/10/);
 assert.match(panel,/>Isento<\/span>/);
 assert.doesNotMatch(panel,/>em branco<\/span>|>isento<\/span>/);
 assert.match(panel,/sticky left-0 top-0/);
 assert.match(panel,/sticky left-12 top-0/);
 assert.match(panel,/min-w-\[560px\]/);
 assert.match(panel,/indice%2\?"bg-muted\/40"/);
 assert.match(panel,/Baixar mini-pauta/);
 assert.match(panel,/buildMiniPautaPayload/);
 assert.match(panel,/gerarMiniPauta\(payload,miniPautaFilename/);
 assert.match(panel,/fetchPauta\(true\)/);
 assert.match(panel,/documento:"0"/);
 assert.match(panel,/<caption className="sr-only">/);
 assert.match(panel,/scope="col"/);assert.match(panel,/scope="row"/);
 assert.match(panel,/aria-sort=/);
 assert.match(panel,/min-h-11/);
 assert.doesNotMatch(panel,/next\/link|href=|router\.|window\.location/);
});
test("painel de conclusão é legível: resumo, tabs, busca, cartões e situação em grelha",()=>{
 const panel=src("components/layout/operacoes/GradeProgressCard.tsx");
 // Resumo da escola com prazo em destaque e progresso visual.
 assert.match(panel,/pautas com notas completas/);
 assert.match(panel,/professores terminaram/);
 assert.match(panel,/ainda faltam/);
 assert.match(panel,/CalendarClock/);
 assert.match(panel,/role="progressbar"/);
 assert.match(panel,/aria-valuenow=\{value\}/);
 // Tabs Faltam/Terminaram com contagem e busca local de professor.
 assert.match(panel,/role="tablist"/);
 assert.match(panel,/tabBtn\("faltam","Faltam",faltam\.length\)/);
 assert.match(panel,/tabBtn\("terminaram","Terminaram tudo",terminaram\.length\)/);
 assert.match(panel,/Pesquisar professor/);
 assert.match(panel,/teacherSearch/);
 assert.doesNotMatch(panel,/\.reduce\(/);
 // Cartão de professor: avatar de iniciais, chip de estado, barra x/y.
 assert.match(panel,/initials\(name\)/);
 assert.match(panel,/Faltam "\+pautasLabel\(faltaCount\)/);
 assert.match(panel,/notas por lançar/);
 assert.match(panel,/Ver o que falta \("/);
 // Pautas expandidas em tabela densa; estado uma vez por linha em chip,
 // nunca a frase repetida, e Consultar é botão a sério.
 assert.match(panel,/Pautas por terminar de/);
 assert.match(panel,/>Turma<\/th>/);
 assert.match(panel,/>Faltam<\/th>/);
 assert.doesNotMatch(panel,/— \{labels\[pauta\.estado\]\}/);
 assert.match(panel,/aria-label=\{"Consultar notas de "/);
 // Situação do professor: métricas em grelha, zeros agrupados numa
 // linha, sem texto de compliance/escopo.
 const situation=src("components/professores/TeacherOperationalSituation.tsx");
 assert.match(situation,/Situação do professor/);
 assert.match(situation,/grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4/);
 assert.match(situation,/Sem aulas nem chamadas registadas hoje\./);
 assert.match(situation,/Nada por rever nem pedidos de reabertura/);
 assert.match(situation,/Metrics items=\{hoje\}/);
 assert.doesNotMatch(situation,/escopo autorizado|fora das competências|rascunhos privados/);
 assert.doesNotMatch(panel,/escopo autorizado/);
});

test("desktop prioriza notas em falta e abre a única pauta sem expandir",()=>{
 const panel=src("components/layout/operacoes/GradeProgressCard.tsx");
 assert.match(panel,/\.sort\(byTeacherPriority\)/);
 assert.match(panel,/faltaCount===1&&<button type="button" data-desktop-grade-open/);
 assert.match(panel,/normalize\("NFD"\)/);
 assert.match(panel,/pautaTrigger\.current\.focus\(\{preventScroll:true\}\)/);
});


test("conclusão e situação não confundem pautas indisponíveis ou sem alunos com sucesso",()=>{
 const panel=src("components/layout/operacoes/GradeProgressCard.tsx");
 assert.match(panel,/teacher\.indisponivel>0[\s\S]*?Pautas por verificar[\s\S]*?teacher\.pautas_total>0[\s\S]*?Terminou tudo/);
 assert.match(panel,/teacher\.sem_alunos>0\?"Sem alunos elegíveis"/);
 assert.match(panel,/terminaram\.filter\(t=>t\.indisponivel===0\)/);
 assert.match(panel,/sem_pautas_accionaveis\]\s*\.filter\(t=>t\.indisponivel>0\)/);
 assert.match(panel,/terminaramConfirmados\.length/);
 assert.match(panel,/pauta\.missing\?\?/);
 assert.match(panel,/row\.missing\?\?/);
 const situation=src("components/professores/TeacherOperationalSituation.tsx");
 assert.match(situation,/items\.filter\(i=>i\.count==null\)/);
 assert.match(situation,/items\.filter\(i=>i\.count===0\)/);
 assert.match(situation,/!data\.daily\?vazio\("Dados de aulas e chamadas indisponíveis hoje\."\)/);
 assert.match(situation,/!data\.grades\?vazio\("Dados de notas indisponíveis neste trimestre\."\)/);
 assert.match(situation,/data\.grades\.summary\.sem_alunos/);
 assert.match(situation,/Dados dos planos de aula indisponíveis/);
 assert.match(situation,/Dados das reaberturas indisponíveis/);
 assert.match(situation,/g\.missing\?\?/);
});
