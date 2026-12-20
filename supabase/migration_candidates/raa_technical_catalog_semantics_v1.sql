-- CANDIDATE: correct only two reviewed, explicit entries in the existing
-- technical preset catalog. Do not infer roles from names at runtime.
-- Preserve hours, assessment model, published school matrices, notes and IDs.
BEGIN;
UPDATE public.curriculum_preset_subjects ps
 SET subject_type=CASE ps.name WHEN 'Estágio Curricular' THEN 'estagio' ELSE 'projeto' END
 FROM public.curriculum_presets cp
 JOIN public.curriculum_preset_calendar_contract cc ON cc.preset_id=cp.id
 WHERE ps.preset_id=cp.id AND ps.is_active
  AND cp.category::text IN ('TECNICO','TECNICO_SAUDE')
  AND cp.class_min=10 AND cp.class_max=13
  AND cc.education_subsystem='TECNICO_PROFISSIONAL' AND cc.education_level='SECONDARY'
  AND ps.grade_level='13ª Classe' AND ps.component::text='TECNICA'
  AND ((ps.name='Estágio Curricular' AND ps.subject_type IN ('core','projeto'))
    OR (ps.name='Projecto Tecnológico' AND ps.subject_type='core'));

UPDATE public.curriculum_preset_subjects_expected ps
 SET subject_type=CASE ps.name WHEN 'Estágio Curricular' THEN 'estagio' ELSE 'projeto' END
 FROM public.curriculum_presets cp
 JOIN public.curriculum_preset_calendar_contract cc ON cc.preset_id=cp.id
 WHERE ps.preset_id=cp.id
  AND cp.category::text IN ('TECNICO','TECNICO_SAUDE')
  AND cp.class_min=10 AND cp.class_max=13
  AND cc.education_subsystem='TECNICO_PROFISSIONAL' AND cc.education_level='SECONDARY'
  AND ps.grade_level='13ª Classe' AND ps.component::text='TECNICA'
  AND ((ps.name='Estágio Curricular' AND ps.subject_type IN ('core','projeto'))
    OR (ps.name='Projecto Tecnológico' AND ps.subject_type='core'));
COMMIT;
