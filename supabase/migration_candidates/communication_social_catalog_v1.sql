-- Incremental catalogue seed. CRM approved structure, not a national curriculum.
-- Provisional hours and formation components; no invented 10th/11th subjects.
-- PAP remains an act of professional completion, not a subject offering.
BEGIN;
INSERT INTO public.curriculum_presets
  (id,name,category,description,course_code,badge,recommended,class_min,class_max)
VALUES ('tec_comunicacao_social','Médio Técnico de Comunicação Social','TECNICO','Modelo provisório: 12ª e 13ª classes declaradas; cargas e componentes de formação por confirmar. 10ª e 11ª ainda sem matriz.','COMS','Provisório',false,10,13)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.curriculum_preset_calendar_contract
  (preset_id,education_subsystem,education_level)
VALUES ('tec_comunicacao_social','TECNICO_PROFISSIONAL','SECONDARY')
ON CONFLICT (preset_id) DO NOTHING;

INSERT INTO public.curriculum_preset_subjects
  (preset_id,name,grade_level,component,weekly_hours,subject_type,conta_para_media_med)
VALUES
  ('tec_comunicacao_social','Geografia','12ª Classe','CIENTIFICA',2,'core',true),
  ('tec_comunicacao_social','Legislação, Ética e Deontologia Profissional','12ª Classe','TECNICA',3,'core',true),
  ('tec_comunicacao_social','Teoria e Prática de Jornalismo','12ª Classe','TECNICA',4,'core',true),
  ('tec_comunicacao_social','Laboratório Multimédia','12ª Classe','TECNICA',4,'core',true),
  ('tec_comunicacao_social','Design e Comunicação Visual','12ª Classe','TECNICA',3,'core',true),
  ('tec_comunicacao_social','Teoria e Técnicas de Comunicação','12ª Classe','TECNICA',3,'core',true),
  ('tec_comunicacao_social','Assessoria de Comunicação e Imagem','12ª Classe','TECNICA',3,'core',true),
  ('tec_comunicacao_social','Arte e Literatura Angolana','12ª Classe','SOCIO_CULTURAL',2,'core',true),
  ('tec_comunicacao_social','Atelier de Jornalismo','12ª Classe','TECNICA',2,'eletivo',false),
  ('tec_comunicacao_social','Projecto Tecnológico','13ª Classe','TECNICA',8,'projeto',true),
  ('tec_comunicacao_social','Estágio Curricular','13ª Classe','TECNICA',20,'estagio',true)
ON CONFLICT (preset_id,name,grade_level) DO NOTHING;

DO $$
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM public.curriculum_presets p
   JOIN public.curriculum_preset_calendar_contract c ON c.preset_id=p.id
   WHERE p.id='tec_comunicacao_social' AND p.category::text='TECNICO'
     AND p.class_min=10 AND p.class_max=13 AND p.course_code='COMS'
     AND c.education_subsystem='TECNICO_PROFISSIONAL' AND c.education_level='SECONDARY'
 ) THEN RAISE EXCEPTION 'COMMUNICATION_SOCIAL_CATALOG_CONFLICT'; END IF;
END $$;
COMMIT;
