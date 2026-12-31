-- Tests actual guarded confirmation. The private candidate may be installed
-- in the separate student job; that job additionally checks real receipt gating.
SET qa.pending='yes';
SELECT public.qa_direct_reserve('91111111-1111-4111-8111-111111111111','51111111-1111-4111-8111-111111111111','parcial',false);
SET ROLE authenticated;
SET qa.uid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'; SET qa.role='authenticated'; SET qa.live='yes'; SET qa.school='11111111-1111-4111-8111-111111111111';
DO $$ DECLARE d jsonb; BEGIN
 d:=public.qa_direct_confirm('91111111-1111-4111-8111-111111111111','51111111-1111-4111-8111-111111111111');
 IF d->>'status'<>'SUCCESS' OR d->>'partial'<>'true' OR d->>'publicado_para_alunos'<>'false' THEN RAISE EXCEPTION 'DIRECT_PARTIAL_NOT_CONFIRMED'; END IF;
 PERFORM set_config('qa.partial_initial',d::text,false);
END $$;
-- The actual download/verification is a subsequent request/transaction,
-- not the same statement whose stable snapshot precedes the issuance clock.
DO $$ DECLARE d jsonb; BEGIN
 IF public.pauta_direct_partial_read_v1(public.qa_direct_path('91111111-1111-4111-8111-111111111111','51111111-1111-4111-8111-111111111111')) IS DISTINCT FROM true THEN RAISE EXCEPTION 'STAFF_PARTIAL_DOWNLOAD_DENIED'; END IF;
 d:=public.qa_direct_confirm('91111111-1111-4111-8111-111111111111','51111111-1111-4111-8111-111111111111');
 IF d IS DISTINCT FROM current_setting('qa.partial_initial')::jsonb THEN RAISE EXCEPTION 'DIRECT_PARTIAL_RETRY_CHANGED'; END IF;
END $$;
RESET ROLE;
-- The first partial publication and its retry must emit exactly one audit
-- event with the same full reason/result evidence as the definitive path.
DO $$ DECLARE evidence jsonb; expected jsonb; BEGIN
 SELECT resultado INTO STRICT expected FROM public.balcao_academic_operacoes WHERE chave='91111111-1111-4111-8111-111111111111';
 SELECT details INTO STRICT evidence FROM public.audit_logs WHERE action='BALCAO_PAUTA_OFFICIAL_WITH_PENDING'
   AND details->>'chave'='91111111-1111-4111-8111-111111111111'
   AND escola_id='11111111-1111-4111-8111-111111111111'
   AND actor_id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' AND entity='pautas_oficiais'
   AND entity_id='66666666-6666-4666-8666-666666666668' AND portal='secretaria';
 IF evidence IS DISTINCT FROM jsonb_build_object('chave','91111111-1111-4111-8111-111111111111'::uuid,'publicado_para_alunos',false,'motivo','QA synthetic official edition','resultado',expected) THEN
   RAISE EXCEPTION 'PARTIAL_AUDIT_EVIDENCE_WRONG';
 END IF;
END $$;
DO $$ BEGIN
 IF (SELECT status FROM public.pautas_oficiais WHERE id='66666666-6666-4666-8666-666666666668')<>'PENDING'
 OR (SELECT pdf_path FROM public.pautas_oficiais WHERE id='66666666-6666-4666-8666-666666666668')<>'' THEN RAISE EXCEPTION 'PARTIAL_POISONED_CANONICAL'; END IF;
END $$;
SET ROLE anon;
DO $$ DECLARE d jsonb; BEGIN
 d:=public.pauta_validacao_publica_v1('parcial','91111111-1111-4111-8111-111111111111',public.qa_direct_proof('parcial','91111111-1111-4111-8111-111111111111','51111111-1111-4111-8111-111111111111'));
 IF d IS NULL OR d->>'publicado_para_alunos'<>'false' THEN RAISE EXCEPTION 'PARTIAL_VERIFY_FLAG'; END IF;
END $$;
RESET ROLE;

-- Explicit Balcão publication differs from regular generation. It still is
-- not final closure, and if private receipt capability is installed it must
-- reject confirmation before the exact renderer receipt is present.
SELECT public.qa_direct_reserve('91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112','parcial',true);
SET ROLE authenticated;
DO $$ BEGIN
 IF to_regprocedure('public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb)') IS NOT NULL THEN
   BEGIN PERFORM public.qa_direct_confirm('91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112');
     RAISE EXCEPTION 'PUBLISHED_WITHOUT_RECEIPT';
   EXCEPTION WHEN check_violation THEN IF SQLERRM<>'PAUTA_ALUNO_SNAPSHOT_PREPARATION_FAILED' THEN RAISE; END IF; END;
 END IF;
END $$;
RESET ROLE;
SET ROLE service_role;
SET qa.role='service_role';
DO $$ BEGIN
 IF to_regprocedure('public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb)') IS NOT NULL THEN
   EXECUTE 'SELECT public.pauta_aluno_snapshot_prepare_v1($1,$2,$3,$4,$5)' USING
    '66666666-6666-4666-8666-666666666668'::uuid,'51111111-1111-4111-8111-111111111112'::uuid,
    public.qa_direct_path('91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112'),repeat('d',64),
    '[{"aluno_id":"10000000-0000-4000-8000-000000000011","disciplinas":[{"nome":"Matemática","componentes":[{"codigo":"MAC","valor":0},{"codigo":"NPT","valor":null},{"codigo":"MT","valor":null}]}]},{"aluno_id":"10000000-0000-4000-8000-000000000012","disciplinas":[{"nome":"Física","componentes":[{"codigo":"MAC","valor":18},{"codigo":"NPT","valor":16},{"codigo":"MT","valor":17}]}]}]'::jsonb;
 END IF;
END $$;
RESET ROLE;
SET ROLE authenticated; SET qa.role='authenticated';
DO $$ DECLARE d jsonb; BEGIN
 d:=public.qa_direct_confirm('91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112');
 IF d->>'status'<>'SUCCESS' OR d->>'partial'<>'true' OR d->>'publicado_para_alunos'<>'true' THEN RAISE EXCEPTION 'EXPLICIT_PARTIAL_NOT_PUBLISHED'; END IF;
 PERFORM set_config('qa.explicit_initial',d::text,false);
END $$;
-- Confirm a second time while the publication still exists. Both responses
-- must be byte-for-byte equivalent as jsonb, with no new audit row.
DO $$ DECLARE d jsonb; BEGIN
 d:=public.qa_direct_confirm('91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112');
 IF d IS DISTINCT FROM current_setting('qa.explicit_initial')::jsonb THEN RAISE EXCEPTION 'EXPLICIT_PARTIAL_RETRY_CHANGED'; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE evidence jsonb; expected jsonb; BEGIN
 SELECT resultado INTO STRICT expected FROM public.balcao_academic_operacoes WHERE chave='91111111-1111-4111-8111-111111111112';
 SELECT details INTO STRICT evidence FROM public.audit_logs WHERE action='BALCAO_PAUTA_OFFICIAL_WITH_PENDING'
   AND details->>'chave'='91111111-1111-4111-8111-111111111112';
 IF evidence IS DISTINCT FROM jsonb_build_object('chave','91111111-1111-4111-8111-111111111112'::uuid,'publicado_para_alunos',true,'motivo','QA synthetic official edition','resultado',expected) THEN
   RAISE EXCEPTION 'EXPLICIT_PARTIAL_AUDIT_EVIDENCE_WRONG';
 END IF;
END $$;
SET ROLE anon;
DO $$ DECLARE d jsonb; BEGIN
 d:=public.pauta_validacao_publica_v1('parcial','91111111-1111-4111-8111-111111111112',public.qa_direct_proof('parcial','91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112'));
 IF d IS NULL OR d->>'publicado_para_alunos'<>'true' OR d::text LIKE '%Matemática%' THEN RAISE EXCEPTION 'EXPLICIT_PARTIAL_VERIFY_FLAG'; END IF;
END $$;
RESET ROLE;
SET ROLE authenticated;
SET qa.uid='20000000-0000-4000-8000-000000000011';
DO $$ DECLARE d jsonb; BEGIN
 IF public.pauta_direct_partial_read_v1(public.qa_direct_path('91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112')) THEN RAISE EXCEPTION 'PUPIL_FULL_PDF_ALLOWED'; END IF;
 IF to_regprocedure('public.pauta_aluno_consulta_v1(text,uuid,text)') IS NOT NULL THEN
   EXECUTE 'SELECT public.pauta_aluno_consulta_v1($1,$2,$3)' INTO d USING 'parcial','91111111-1111-4111-8111-111111111111'::uuid,public.qa_direct_proof('parcial','91111111-1111-4111-8111-111111111111','51111111-1111-4111-8111-111111111111');
   IF d->>'status'<>'unavailable' THEN RAISE EXCEPTION 'UNPUBLISHED_PARTIAL_GRADES'; END IF;
   EXECUTE 'SELECT public.pauta_aluno_consulta_v1($1,$2,$3)' INTO d USING 'parcial','91111111-1111-4111-8111-111111111112'::uuid,public.qa_direct_proof('parcial','91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112');
   IF d->>'status'<>'available' OR d::text LIKE '%Física%' OR d->'disciplinas'->0->'componentes'->0->>'valor'<>'0'
      OR d->'disciplinas'->0->'componentes'->1->'valor'<>'null'::jsonb OR d->'disciplinas'->0->'componentes'->2->'valor'<>'null'::jsonb
   THEN RAISE EXCEPTION 'PARTIAL_OWN_VALUES_WRONG'; END IF;
 END IF;
END $$;
SET qa.uid='20000000-0000-4000-8000-000000000013';
DO $$ DECLARE d jsonb; BEGIN
 IF to_regprocedure('public.pauta_aluno_consulta_v1(text,uuid,text)') IS NOT NULL THEN
 EXECUTE 'SELECT public.pauta_aluno_consulta_v1($1,$2,$3)' INTO d USING 'parcial','91111111-1111-4111-8111-111111111112'::uuid,public.qa_direct_proof('parcial','91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112');
 IF d->>'status'<>'absent' THEN RAISE EXCEPTION 'ABSENT_PARTIAL_LEAK'; END IF;
 END IF;
END $$;
RESET ROLE;
-- Completion creates the definitive canonical edition; previous partial QR
-- becomes unavailable even though old bytes and receipt are preserved.
SET qa.pending='no';
SELECT public.qa_direct_reserve('91111111-1111-4111-8111-111111111113','51111111-1111-4111-8111-111111111113','oficial',false);
SET ROLE service_role; SET qa.role='service_role';
DO $$ BEGIN
 IF to_regprocedure('public.pauta_aluno_snapshot_prepare_v1(uuid,uuid,text,text,jsonb)') IS NOT NULL THEN
   EXECUTE 'SELECT public.pauta_aluno_snapshot_prepare_v1($1,$2,$3,$4,$5)' USING
    '66666666-6666-4666-8666-666666666668'::uuid,'51111111-1111-4111-8111-111111111113'::uuid,
    public.qa_direct_path('91111111-1111-4111-8111-111111111113','51111111-1111-4111-8111-111111111113'),repeat('d',64),
    '[{"aluno_id":"10000000-0000-4000-8000-000000000011","disciplinas":[{"nome":"Matemática","componentes":[{"codigo":"MAC","valor":0},{"codigo":"NPT","valor":14},{"codigo":"MT","valor":7}]}]},{"aluno_id":"10000000-0000-4000-8000-000000000012","disciplinas":[{"nome":"Física","componentes":[{"codigo":"MAC","valor":18},{"codigo":"NPT","valor":16},{"codigo":"MT","valor":17}]}]}]'::jsonb;
 END IF;
END $$;
RESET ROLE;
SET ROLE authenticated; SET qa.role='authenticated'; SET qa.uid='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
DO $$ DECLARE d jsonb; BEGIN
 d:=public.qa_direct_confirm('91111111-1111-4111-8111-111111111113','51111111-1111-4111-8111-111111111113');
 IF d->>'status'<>'SUCCESS' OR d->>'partial'='true' THEN RAISE EXCEPTION 'COMPLETE_NOT_CONFIRMED'; END IF;
 IF public.qa_direct_confirm('91111111-1111-4111-8111-111111111113','51111111-1111-4111-8111-111111111113') IS DISTINCT FROM d THEN RAISE EXCEPTION 'COMPLETE_RETRY_CHANGED'; END IF;
END $$;
RESET ROLE;
DO $$ DECLARE evidence jsonb; expected jsonb; BEGIN
 SELECT resultado INTO STRICT expected FROM public.balcao_academic_operacoes WHERE chave='91111111-1111-4111-8111-111111111113';
 SELECT details INTO STRICT evidence FROM public.audit_logs WHERE action='BALCAO_PAUTA_SUCCESS' AND details->>'chave'='91111111-1111-4111-8111-111111111113';
 IF evidence IS DISTINCT FROM jsonb_build_object('chave','91111111-1111-4111-8111-111111111113'::uuid,'motivo','QA synthetic official edition','resultado',expected) THEN RAISE EXCEPTION 'DEFINITIVE_AUDIT_CHANGED'; END IF;
END $$;
SET ROLE anon;
DO $$ BEGIN
 IF public.pauta_validacao_publica_v1('parcial','91111111-1111-4111-8111-111111111112',public.qa_direct_proof('parcial','91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112')) IS NOT NULL THEN RAISE EXCEPTION 'OLD_PARTIAL_NOT_SUPERSEDED'; END IF;
 IF public.pauta_validacao_publica_v1('oficial','66666666-6666-4666-8666-666666666668',public.qa_direct_proof('oficial','66666666-6666-4666-8666-666666666668','51111111-1111-4111-8111-111111111113'))->>'publicado_para_alunos' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'NEW_COMPLETE_NOT_VALID'; END IF;
END $$;
RESET ROLE;
SET ROLE authenticated; SET qa.uid='20000000-0000-4000-8000-000000000011';
DO $$ DECLARE d jsonb; BEGIN
 IF to_regprocedure('public.pauta_aluno_consulta_v1(text,uuid,text)') IS NOT NULL THEN
 EXECUTE 'SELECT public.pauta_aluno_consulta_v1($1,$2,$3)' INTO d USING 'parcial','91111111-1111-4111-8111-111111111112'::uuid,public.qa_direct_proof('parcial','91111111-1111-4111-8111-111111111112','51111111-1111-4111-8111-111111111112');
 IF d->>'status'<>'unavailable' THEN RAISE EXCEPTION 'OLD_PARTIAL_GRADES_NOT_REVOKED'; END IF;
 END IF;
END $$;
RESET ROLE;
