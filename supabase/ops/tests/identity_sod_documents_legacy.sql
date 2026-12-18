\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('fixture.school','20000000-0000-0000-0000-000000000001',true);
SELECT set_config('fixture.live','yes',true),set_config('fixture.operator','yes',true);
SELECT set_config('fixture.actor','10000000-0000-0000-0000-000000000001',true);
SET ROLE authenticated;
INSERT INTO public.servico_pedidos(id,escola_id,aluno_id,servico_codigo,status,valor_cobrado,contexto,created_by)
VALUES('50000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','DOC_DECLARACAO_NOTAS','blocked',0,'{}','10000000-0000-0000-0000-000000000001');
UPDATE public.servico_pedidos SET status='granted' WHERE id='50000000-0000-0000-0000-000000000001';
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.servico_pedidos WHERE status='granted' AND approval_maker_ids IS NULL) THEN RAISE EXCEPTION 'LEGACY_DOC_REGRESSION'; END IF;
 IF (SELECT count(*) FROM public.test_document_decisions WHERE actor_id='10000000-0000-0000-0000-000000000001')<>1 THEN RAISE EXCEPTION 'LEGACY_DOC_AUDIT_MISSING'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS unactivated documents: original decision preserved with atomic audit' AS result;
