\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users VALUES('10000000-0000-4000-8000-000000000009');
INSERT INTO public.profiles(user_id,role) VALUES('10000000-0000-4000-8000-000000000009','diretor_pedagogico');
INSERT INTO public.escola_users VALUES('00000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000009','k12','diretor_pedagogico');
INSERT INTO auth.sessions VALUES('10000000-0000-4000-8000-000000000099','10000000-0000-4000-8000-000000000009');
INSERT INTO klasse_presence_private.institutional_staff_rollout(school_id,enabled) VALUES('00000000-0000-4000-8000-000000000001',true);
DO $$
DECLARE data jsonb; p uuid;
BEGIN
 data:='{"ano_letivo_id":"20000000-0000-4000-8000-000000000001","curso_matriz_id":"70000000-0000-4000-8000-000000000001","trimestre":1,"titulo":"Prova sintética","duracao":90,"serie":"A","conteudo":[{"tipo":"discursiva","texto":"Pergunta sintética","linhas":2,"cotacao_cent":2000}]}';
 SELECT prova_id INTO STRICT p FROM provas_private.provas_importar_sistema('00000000-0000-4000-8000-000000000001',jsonb_build_array(jsonb_build_object('chave','dp-review','dados',data)));
 PERFORM set_config('test.proof',p::text,true);
 PERFORM set_config('test.data',data::text,true);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true),set_config('test.sid','10000000-0000-4000-8000-000000000099',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.provas_pedagogicas) THEN RAISE EXCEPTION 'closed gate read'; END IF;
 IF provas_private.pedagogical_review_allowed('00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'closed gate grant'; END IF;
END $$;
RESET ROLE;
UPDATE klasse_presence_private.institutional_staff_rollout SET pedagogical_exams_enabled=true;
SET LOCAL ROLE authenticated;
DO $$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; b uuid:='00000000-0000-4000-8000-000000000002'; p uuid:=current_setting('test.proof')::uuid; x text;
BEGIN
 IF NOT provas_private.pedagogical_review_allowed(a) OR provas_private.pedagogical_review_allowed(b) THEN RAISE EXCEPTION 'incorrect scope'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.provas_pedagogicas WHERE id=p) THEN RAISE EXCEPTION 'read missing'; END IF;
 FOREACH x IN ARRAY ARRAY['criar','guardar','submeter','arquivar','duplicar','aprovar'] LOOP
  BEGIN PERFORM public.provas_mutar(a,p,1,x,current_setting('test.data')::jsonb); RAISE EXCEPTION 'unexpected mutation %',x;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 BEGIN PERFORM public.provas_destinatarios(a,p,1,'turmas',ARRAY[]::uuid[],NULL,0,40); RAISE EXCEPTION 'distribution authorized'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF jsonb_array_length(public.provas_contexto(a,NULL))=0 THEN RAISE EXCEPTION 'context unavailable'; END IF;
 IF NOT ('8ª'=ANY(public.provas_faceta(a,'classe','{}',false))) THEN RAISE EXCEPTION 'facet unavailable'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
SELECT (public.provas_mutar('00000000-0000-4000-8000-000000000001',current_setting('test.proof')::uuid,1,'submeter',NULL)).estado;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000009',true);
DO $$
DECLARE a uuid:='00000000-0000-4000-8000-000000000001'; b uuid:='00000000-0000-4000-8000-000000000002'; p uuid:=current_setting('test.proof')::uuid; r public.provas_pedagogicas;
BEGIN
 BEGIN PERFORM public.provas_mutar(b,p,2,'aprovar',NULL); RAISE EXCEPTION 'foreign mutation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.provas_mutar(a,p,1,'aprovar',NULL); RAISE EXCEPTION 'stale version'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 r:=public.provas_mutar(a,p,2,'aprovar',NULL);
 IF r.estado<>'aprovada' OR r.versao<>3 THEN RAISE EXCEPTION 'approval failed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.audit_logs WHERE entity_id=current_setting('test.proof') AND actor_id='10000000-0000-4000-8000-000000000009' AND acao='PROVA_APROVAR') THEN RAISE EXCEPTION 'audit missing'; END IF;
END $$;
DELETE FROM auth.sessions WHERE user_id='10000000-0000-4000-8000-000000000009';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.provas_pedagogicas) THEN RAISE EXCEPTION 'revoked session read'; END IF;
 IF provas_private.pedagogical_review_allowed('00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'revoked session authority'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS pedagogical review: gate, exact school, review only, canonical approval, optimistic concurrency, audit, revoked session';
