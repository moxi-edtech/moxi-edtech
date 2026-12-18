-- Access to the persisted subject window: diretor, diretor pedagogico and admin.
BEGIN;
INSERT INTO public.profiles(user_id,role) VALUES
 ('a7000000-0000-4000-8000-000000000031','diretor'),
 ('a7000000-0000-4000-8000-000000000032','admin'),
 ('a7000000-0000-4000-8000-000000000033','diretor_pedagogico')
ON CONFLICT DO NOTHING;
INSERT INTO public.escola_users(escola_id,user_id,papel) VALUES
 ('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000031','diretor'),
 ('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000032','admin'),
 ('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000033','diretor_pedagogico')
ON CONFLICT DO NOTHING;
UPDATE klasse_presence_private.institutional_staff_rollout SET enabled=true,pedagogical_assignments_enabled=true,pedagogical_assignment_changes_enabled=true,pedagogical_timetables_enabled=true,pedagogical_timetable_sync_enabled=true,pedagogical_timetable_editor_enabled=true WHERE school_id='a7000000-0000-4000-8000-000000000001';
INSERT INTO public.escola_turma_polos(escola_id,turma_id,ano_letivo,polo_id)
SELECT 'a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000005',2026,polo_id
FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000006' ON CONFLICT DO NOTHING;
INSERT INTO public.escola_user_polos(escola_id,user_id,polo_id)
SELECT 'a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000033',polo_id
FROM public.escola_turma_polos WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND turma_id='a7000000-0000-4000-8000-000000000005' ON CONFLICT DO NOTHING;
SELECT set_config('fixture.tenant','a7000000-0000-4000-8000-000000000001',true),set_config('fixture.live','true',true);
SET LOCAL ROLE authenticated;

-- Diretor
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000031',true),set_config('fixture.role','diretor',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000031',true);
DO $$ DECLARE r jsonb; BEGIN
 r:=public.set_turma_disciplina_janela_horario_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000014','turno_oposto');
 IF r->>'janela_horario' IS DISTINCT FROM 'turno_oposto' THEN RAISE EXCEPTION 'DIRETOR_WINDOW_DENIED %',r; END IF;
END $$;
RESET ROLE; SET LOCAL ROLE authenticated;
-- Admin
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000032',true),set_config('fixture.role','admin',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000032',true);
DO $$ DECLARE r jsonb; BEGIN
 r:=public.set_turma_disciplina_janela_horario_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000014','turno_da_turma');
 IF r->>'janela_horario' IS DISTINCT FROM 'turno_da_turma' THEN RAISE EXCEPTION 'ADMIN_WINDOW_DENIED %',r; END IF;
END $$;
RESET ROLE; SET LOCAL ROLE authenticated;
-- Diretor Pedagógico (capability + polo + rollout scope)
SELECT set_config('fixture.actor','a7000000-0000-4000-8000-000000000033',true),set_config('fixture.role','diretor_pedagogico',true),set_config('request.jwt.claim.sub','a7000000-0000-4000-8000-000000000033',true);
DO $$ DECLARE r jsonb; BEGIN
 r:=public.set_turma_disciplina_janela_horario_v1('a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000005','a7000000-0000-4000-8000-000000000003','a7000000-0000-4000-8000-000000000014','turno_oposto');
 IF r->>'janela_horario' IS DISTINCT FROM 'turno_oposto' THEN RAISE EXCEPTION 'DP_WINDOW_DENIED %',r; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS subject window access: diretor, admin and diretor_pedagogico can configure the offering window';
