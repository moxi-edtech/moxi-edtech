-- After the existing assignment tests, on disposable PG17 only.
ALTER TABLE public.horario_versoes ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE public.quadro_horarios ADD COLUMN id uuid DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX fixture_one_official_version ON public.horario_versoes(escola_id,turma_id) WHERE status='publicada';
CREATE UNIQUE INDEX fixture_one_slot_per_version ON public.quadro_horarios(turma_id,slot_id,versao_id);
CREATE TABLE public.horario_eventos(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),escola_id uuid,turma_id uuid,versao_id uuid,tipo text,payload jsonb,created_by uuid);
DO $$ DECLARE rel text; BEGIN
 FOREACH rel IN ARRAY ARRAY['horario_versoes','quadro_horarios','horario_slots','salas','horario_eventos'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',rel);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO authenticated',rel);
  EXECUTE format('CREATE POLICY fixture_timetable_tenant ON public.%I FOR ALL TO authenticated USING(escola_id=public.current_tenant_escola_id()) WITH CHECK(escola_id=public.current_tenant_escola_id())',rel);
 END LOOP;
END $$;
