-- One-off, explicitly scoped production maintenance. Execute only after the two
-- PR #588 candidates are installed and verified. Normal enrollment triggers
-- remain enabled; no new student identities and no billing date is inferred.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='180s';
DO $regularizacao$
DECLARE
 v_batch constant uuid := '0036c928-2c31-4252-bf56-e9be275a3477';
 v_school uuid; v_total integer; v_distinct integer; v_matched integer; v_new integer;
BEGIN
 IF position('IMPORT_FINANCIAL_START_PENDING' IN pg_get_functiondef('public.enforce_mensalidade_matricula_scope()'::regprocedure))=0
 OR position('NULL is an explicit deferred state' IN pg_get_functiondef('public.set_matricula_financial_start()'::regprocedure))=0
 OR position('NEW.import_id IS NOT NULL AND NEW.data_inicio_financeiro IS NULL' IN pg_get_functiondef('public.gerar_mensalidades_nova_matricula()'::regprocedure))=0
 OR position('m.import_id IS NULL OR m.data_inicio_financeiro IS NOT NULL' IN pg_get_functiondef('public.gerar_mensalidades_lote(uuid,integer,integer,integer,uuid)'::regprocedure))=0
 THEN RAISE EXCEPTION 'DEFERRED_FINANCE_GUARDS_REQUIRED'; END IF;
 SELECT s.id INTO STRICT v_school FROM public.escolas s JOIN public.import_migrations b ON b.escola_id=s.id
 WHERE s.slug='colegio-zinga' AND b.id=v_batch AND b.total_rows=836 AND b.imported_rows=827 AND b.error_rows=9 AND b.status='error'
 FOR UPDATE OF s,b;
 IF (SELECT count(*) FROM public.import_errors WHERE import_id=v_batch)<>9 THEN RAISE EXCEPTION 'REJECTED_ROWS_CHANGED'; END IF;
 IF (SELECT count(*) FROM public.staging_alunos WHERE escola_id=v_school AND import_id=v_batch AND resolved_aluno_id IS NULL)<>9 THEN RAISE EXCEPTION 'UNRESOLVED_ROWS_CHANGED'; END IF;
 CREATE TEMP TABLE zinga_enrollment_targets ON COMMIT DROP AS
 SELECT sa.resolved_aluno_id aluno_id,t.id turma_id,t.session_id,t.ano_letivo
 FROM public.staging_alunos sa
 JOIN public.alunos a ON a.id=sa.resolved_aluno_id AND a.escola_id=sa.escola_id AND a.import_id=sa.import_id AND a.deleted_at IS NULL
 JOIN public.turmas t ON t.escola_id=sa.escola_id AND t.ano_letivo=sa.ano_letivo
   AND t.turma_codigo=upper(regexp_replace(trim(sa.turma_codigo),'\s+','','g'))
 JOIN public.anos_letivos y ON y.id=t.session_id AND y.id=t.ano_letivo_id AND y.escola_id=t.escola_id AND y.ativo AND y.ano=t.ano_letivo
 WHERE sa.escola_id=v_school AND sa.import_id=v_batch AND sa.resolved_aluno_id IS NOT NULL
 AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND t.classe_num IS NOT NULL AND t.letra IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.curso_curriculos cc WHERE cc.escola_id=v_school AND cc.curso_id=t.curso_id AND cc.classe_id=t.classe_id AND cc.ano_letivo_id=y.id AND cc.status='published');
 SELECT count(*),count(DISTINCT aluno_id),count(DISTINCT turma_id) INTO v_total,v_distinct,v_matched FROM zinga_enrollment_targets;
 IF v_total<>827 OR v_distinct<>827 OR v_matched<>23 THEN RAISE EXCEPTION 'ACADEMIC_TARGET_CHANGED'; END IF;
 PERFORM 1 FROM public.turmas t WHERE t.escola_id=v_school AND t.id IN (SELECT turma_id FROM zinga_enrollment_targets) ORDER BY t.id FOR UPDATE NOWAIT;
 PERFORM 1 FROM public.alunos a WHERE a.escola_id=v_school AND a.id IN (SELECT aluno_id FROM zinga_enrollment_targets) ORDER BY a.id FOR UPDATE NOWAIT;
 IF EXISTS(SELECT 1 FROM zinga_enrollment_targets x JOIN public.matriculas m ON m.escola_id=v_school AND m.aluno_id=x.aluno_id AND m.ano_letivo=x.ano_letivo WHERE m.turma_id IS DISTINCT FROM x.turma_id OR m.session_id IS DISTINCT FROM x.session_id OR m.status<>'ativo' OR NOT m.ativo OR m.import_id IS DISTINCT FROM v_batch OR m.data_inicio_financeiro IS NOT NULL)
 THEN RAISE EXCEPTION 'EXISTING_ENROLLMENT_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM public.mensalidades b JOIN zinga_enrollment_targets x ON x.aluno_id=b.aluno_id WHERE b.escola_id=v_school)
 THEN RAISE EXCEPTION 'EXISTING_TUITION_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM public.turmas t JOIN (SELECT turma_id,count(*) n FROM zinga_enrollment_targets x WHERE NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=v_school AND m.aluno_id=x.aluno_id AND m.ano_letivo=x.ano_letivo) GROUP BY turma_id) p ON p.turma_id=t.id
 WHERE t.escola_id=v_school AND (t.capacidade_maxima IS NULL OR p.n+(SELECT count(*) FROM public.matriculas m WHERE m.escola_id=v_school AND m.turma_id=t.id AND m.ativo)>t.capacidade_maxima))
 THEN RAISE EXCEPTION 'CAPACITY_CHANGED'; END IF;
 -- Same insert contract as importar_alunos_v4; numbers, roll, lifecycle, RAA,
 -- curricular scope, audit and outbox are maintained by existing triggers.
 INSERT INTO public.matriculas(escola_id,aluno_id,turma_id,ano_letivo,session_id,status,ativo,data_matricula,data_inicio_financeiro,import_id)
 SELECT v_school,x.aluno_id,x.turma_id,x.ano_letivo,x.session_id,'ativo',true,current_date,NULL,v_batch
 FROM zinga_enrollment_targets x WHERE NOT EXISTS(SELECT 1 FROM public.matriculas m WHERE m.escola_id=v_school AND m.aluno_id=x.aluno_id AND m.ano_letivo=x.ano_letivo)
 ORDER BY x.turma_id,x.aluno_id ON CONFLICT(escola_id,aluno_id,ano_letivo) DO NOTHING;
 GET DIAGNOSTICS v_new=ROW_COUNT;
 IF (SELECT count(*) FROM zinga_enrollment_targets x JOIN public.matriculas m ON m.escola_id=v_school AND m.aluno_id=x.aluno_id AND m.ano_letivo=x.ano_letivo AND m.turma_id=x.turma_id AND m.session_id=x.session_id AND m.status='ativo' AND m.ativo AND m.import_id=v_batch AND m.data_inicio_financeiro IS NULL AND m.numero_matricula IS NOT NULL)<>827
 THEN RAISE EXCEPTION 'ENROLLMENT_RECONCILIATION_INCOMPLETE'; END IF;
 IF EXISTS(SELECT 1 FROM public.mensalidades b JOIN zinga_enrollment_targets x ON x.aluno_id=b.aluno_id WHERE b.escola_id=v_school)
 THEN RAISE EXCEPTION 'UNEXPECTED_TUITION_GENERATION'; END IF;
 IF (SELECT count(*) FROM public.alunos a WHERE a.escola_id=v_school AND a.import_id=v_batch AND a.deleted_at IS NULL)<>827 THEN RAISE EXCEPTION 'IDENTITIES_CHANGED'; END IF;
 RAISE NOTICE 'Created %; verified 827 active, no tuition and pending financial start',v_new;
END $regularizacao$;
COMMIT;
