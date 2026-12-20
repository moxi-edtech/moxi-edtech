-- Disposable fixture. Reproduce the production uniqueness/exclusion indexes
-- without replaying historical normalization or touching a school.
ALTER TABLE public.horario_slots ADD COLUMN ordem integer;
\ir ../candidates/horario_slots_reorder_interval_v1.sql
BEGIN;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE UNIQUE INDEX fixture_slots_ordem ON public.horario_slots(escola_id,turno_id,dia_semana,ordem);
-- Keep the pre-existing fixture's intentionally overlapping rows out of this constraint.
ALTER TABLE public.horario_slots ADD CONSTRAINT fixture_slots_no_overlap EXCLUDE USING gist(
 escola_id WITH =,turno_id WITH =,dia_semana WITH =,int4range(extract(epoch from inicio)::int,extract(epoch from fim)::int,'[)') WITH &&
) WHERE (NOT coalesce(is_intervalo,false) AND dia_semana=6);
GRANT SELECT ON public.profiles TO authenticated;
INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,inicio,fim,is_intervalo,ordem) VALUES
 (fixture_id(201),fixture_id(1),'matinal',6,'08:30','09:15',false,1),
 (fixture_id(202),fixture_id(1),'matinal',6,'09:15','10:00',false,2),
 (fixture_id(203),fixture_id(1),'matinal',6,'10:00','10:20',true,3),
 (fixture_id(204),fixture_id(1),'matinal',6,'10:20','11:05',false,4),
 (fixture_id(205),fixture_id(1),'matinal',3,'09:00','09:20',true,2);
\ir horarios_pg17_reorder_cases.sql
ROLLBACK;
