-- Independent synthetic identities/scopes; real production roles and fixture
-- RLS remain in force. No model or writer is changed by this test.
BEGIN;
ALTER TABLE public.matriculas ADD COLUMN numero_chamada integer;
ALTER TABLE public.avaliacoes ADD COLUMN ano_letivo integer DEFAULT 2026, ADD COLUMN nome text, ADD COLUMN peso numeric;
CREATE TABLE IF NOT EXISTS internal.matricula_curricular_opcoes(matricula_id uuid);
INSERT INTO public.turmas VALUES
 (fid(701),fid(1),'QA partial',fid(3),'M',fid(5),fid(2),fid(2),2026,'ativo','ABERTO'),
 (fid(702),fid(1),'QA complete',fid(3),'M',fid(5),fid(2),fid(2),2026,'ativo','ABERTO'),
 (fid(703),fid(1),'QA zero',fid(3),'M',fid(5),fid(2),fid(2),2026,'ativo','ABERTO');
INSERT INTO public.turma_disciplinas(id,escola_id,turma_id,professor_id,curso_matriz_id,periodos_ativos) VALUES
 (fid(711),fid(1),fid(701),fid(9),fid(7),ARRAY[1,2]),
 (fid(712),fid(1),fid(702),fid(9),fid(7),ARRAY[1,2]),
 (fid(713),fid(1),fid(703),fid(9),fid(7),ARRAY[1,2]);
INSERT INTO public.alunos VALUES(fid(721),fid(1),'Aluno Parcial','Aluno Parcial',NULL),(fid(722),fid(1),'Aluno Completo','Aluno Completo',NULL);
INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,aluno_id,ativo,status,numero_chamada) VALUES
 (fid(731),fid(1),fid(701),fid(2),fid(721),true,'ativo',1),
 (fid(732),fid(1),fid(702),fid(2),fid(722),true,'ativo',1);
-- The fixture's canonical eligibility helper excludes fid(21203);
-- its active enrolment must not leak into this subject's roster.
UPDATE public.matriculas SET turma_id=fid(701) WHERE id=fid(21203);
INSERT INTO internal.matricula_curricular_opcoes(matricula_id) VALUES(fid(21203));
INSERT INTO public.avaliacoes(id,escola_id,turma_disciplina_id,periodo_letivo_id,trimestre,tipo,ano_letivo,nome,peso) VALUES
 (fid(741),fid(1),fid(711),fid(41),1,'MAC',2026,'MAC',50),
 (fid(742),fid(1),fid(712),fid(41),1,'MAC',2026,'MAC',33),
 (fid(743),fid(1),fid(712),fid(41),1,'NPP',2026,'NPP',33),
 (fid(744),fid(1),fid(712),fid(41),1,'NPT',2026,'NPT',34),
 (fid(745),fid(1),fid(711),fid(42),2,'NPT',2026,'NPT',50);
INSERT INTO public.notas VALUES
 (fid(751),fid(1),fid(731),fid(741),13,false),
 (fid(752),fid(1),fid(732),fid(742),12,false),
 (fid(753),fid(1),fid(732),fid(743),13,false),
 (fid(754),fid(1),fid(732),fid(744),14,false),
 (fid(755),fid(1),fid(731),fid(745),19,false),
 -- A mark from another pupil/offering cannot join even if corrupt.
 (fid(756),fid(1),fid(731),fid(742),20,false);
INSERT INTO public.pauta_conclusoes(escola_id,turma_disciplina_id,periodo_letivo_id,total_alunos,total_componentes,concluido_por)
VALUES(fid(1),fid(712),fid(41),1,3,fid(9));

SELECT public.assert_true(NOT has_function_privilege('anon','public.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean)','EXECUTE'),'anon denied');
SELECT public.assert_true(NOT has_function_privilege('service_role','public.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean)','EXECUTE'),'service role not granted');
SELECT public.assert_true(NOT has_function_privilege('anon','klasse_private.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean)','EXECUTE'),'private anon denied');
SELECT public.assert_true(NOT (SELECT prosecdef FROM pg_proc WHERE oid='public.school_grade_pauta_read_v1(uuid,uuid,uuid,uuid,uuid,integer,boolean)'::regprocedure),'public wrapper invoker');
SET ROLE authenticated;
SET test.uid='10000000-0000-4000-8000-000000000008';SET test.school='10000000-0000-4000-8000-000000000001';
SET test.live='yes';SET test.role='diretor_pedagogico';SET test.cap='yes';SET test.polo='yes';SET test.student_scope='yes';
SELECT public.assert_true((SELECT count(*) FROM public.matriculas)=0,'DP raw RLS still denies');
SELECT public.assert_true((public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)->'matriculas'->0->'alunos'->>'nome')='Aluno Parcial','DP real eligible roster');
SELECT public.assert_true(jsonb_array_length(public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)->'matriculas')=1,'active curricular non-eligible pupil excluded');
SELECT public.assert_true((public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)->'notas'->0->>'valor')::int=13,'DP partial MAC13');
SELECT public.assert_true(jsonb_array_length(public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)->'notas')=1,'exact selected term and offering only');
SELECT public.assert_true(jsonb_array_length(public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1,true)->'notas')=2,'document includes canonical other term, not other offerings');
SELECT public.assert_true(jsonb_array_length(public.school_grade_pauta_read_v1(fid(1),fid(2),fid(702),fid(8),fid(712),1)->'notas')=3,'technical three marks, cross-pupil mark excluded');
SELECT public.assert_true(EXISTS(SELECT 1 FROM jsonb_array_elements(public.school_grade_pauta_read_v1(fid(1),fid(2),fid(702),fid(8),fid(712),1)->'notas') mark WHERE mark->'avaliacoes'->>'tipo'='NPT' AND (mark->>'valor')::int=14),'technical NPT retained');
SELECT public.assert_true(public.school_grade_pauta_read_v1(fid(1),fid(2),fid(703),fid(8),fid(713),1)->>'roster_state'='sem_alunos','genuine zero explicitly distinct');
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(712),1)$$,'42501');
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(99),fid(711),1)$$,'42501');
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(91),fid(92),fid(94),fid(98),fid(100),1)$$,'42501');
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),3)$$,'23514');
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(4),fid(8),fid(10),1)$$,'54000');
SET test.student_scope='no';
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)$$,'42501');
SET test.student_scope='yes';SET test.polo='no';
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)$$,'42501');
SET test.polo='yes';SET test.cap='no';
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)$$,'42501');
SET test.cap='yes';SET test.role='professor';
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)$$,'42501');
SET test.uid='10000000-0000-4000-8000-000000000009';SET test.role='admin_financeiro';
SELECT public.assert_true((public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)->'notas'->0->>'valor')::int=13,'DG current institutional role parity');
SET test.live='no';
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)$$,'42501');
RESET ROLE;
-- A missing/deleted identity is an unavailable roster, not a false zero.
INSERT INTO public.alunos VALUES(fid(723),fid(1),'Aluno eliminado','Aluno eliminado',now());
INSERT INTO public.matriculas(id,escola_id,turma_id,session_id,aluno_id,ativo,status,numero_chamada) VALUES
 (fid(733),fid(1),fid(703),fid(2),fid(723),true,'ativo',1);
UPDATE public.avaliacoes SET ano_letivo=2025 WHERE id=fid(741);
SET ROLE authenticated;
SET test.live='yes';
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(703),fid(8),fid(713),1)$$,'42501');
SELECT public.reject($$SELECT public.school_grade_pauta_read_v1(fid(1),fid(2),fid(701),fid(8),fid(711),1)$$,'23514');
RESET ROLE;
ROLLBACK;
