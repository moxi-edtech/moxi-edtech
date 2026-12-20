BEGIN;
DO $$ BEGIN
 IF current_database() <> 'setup_resolution_warp_concurrency_fixture' THEN RAISE EXCEPTION 'fixture database only'; END IF;
END $$;
-- Offline synthetic history seed only. Reset before any tested operation.
SET LOCAL session_replication_role=replica;
CREATE TEMP TABLE archive_version_map ON COMMIT DROP AS
SELECT v.id old_id, gen_random_uuid() new_id, i
FROM public.horario_versoes v CROSS JOIN generate_series(1,420) i
WHERE v.turma_id IN ('a7000000-0000-4000-8000-000000000096','a7000000-0000-4000-8000-000000000097','07830000-0000-4000-8000-000000000001')
AND v.status IN ('publicada','draft');
INSERT INTO public.horario_versoes
SELECT (jsonb_populate_record(NULL::public.horario_versoes,to_jsonb(v)||jsonb_build_object(
  'id',m.new_id,'status','arquivada','publicado_em',transaction_timestamp()-m.i*interval '1 day',
  'created_at',transaction_timestamp()-m.i*interval '1 day',
  'updated_at',transaction_timestamp()-m.i*interval '1 day'))).*
FROM public.horario_versoes v JOIN archive_version_map m ON m.old_id=v.id;
INSERT INTO public.quadro_horarios
SELECT (jsonb_populate_record(NULL::public.quadro_horarios,to_jsonb(q)||jsonb_build_object(
  'id',gen_random_uuid(),'versao_id',m.new_id))).*
FROM public.quadro_horarios q JOIN archive_version_map m ON m.old_id=q.versao_id;
RESET session_replication_role;
COMMIT;
ANALYZE public.quadro_horarios;
ANALYZE public.horario_versoes;
SELECT status,count(DISTINCT v.id),count(q.id)
FROM public.horario_versoes v LEFT JOIN public.quadro_horarios q ON q.versao_id=v.id GROUP BY 1 ORDER BY 1;
