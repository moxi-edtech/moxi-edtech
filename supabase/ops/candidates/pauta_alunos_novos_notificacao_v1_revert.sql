-- Undo only the notification trigger installed by the paired candidate.
-- Existing events are immutable; no historical replay or notification deletion.
BEGIN;
SET LOCAL lock_timeout='2s';
DO $pre$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='klasse_private' AND p.proname='notify_pauta_alunos_novos'
   AND p.pronargs=0 AND md5(btrim(p.prosrc))='db22aae699be319c934d60b3043be0c1')
 OR NOT EXISTS(SELECT 1 FROM pg_trigger t
  WHERE t.tgrelid='public.matriculas'::regclass AND t.tgname='trg_pauta_alunos_novos'
   AND t.tgfoid=to_regprocedure('klasse_private.notify_pauta_alunos_novos()') AND t.tgdeferrable AND t.tginitdeferred)
 THEN RAISE EXCEPTION 'PAUTA_NOTIFICATION_REVERT_PREDECESSOR_CHANGED'; END IF;
END $pre$;
DROP TRIGGER trg_pauta_alunos_novos ON public.matriculas;
DROP FUNCTION klasse_private.notify_pauta_alunos_novos();
COMMIT;
