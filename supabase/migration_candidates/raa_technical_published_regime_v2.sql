-- Incremental candidate. Apply only after the read-only preflight and hosted
-- rehearsal. Do not replay raa_technical_regime_v1 or activate technical policy.
BEGIN;

CREATE OR REPLACE FUNCTION public.resolve_regime_academico(p_turma_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN (t.classe_id IS NOT NULL AND c.id IS NULL)
      OR (t.curso_id IS NOT NULL AND curso.id IS NULL)
      THEN NULL::jsonb
    WHEN lineage.technical_presets > 0
      AND lineage.presets = 1
      AND lineage.versions = 1
      AND lineage.unresolved = 0
      THEN public.resolve_regime_academico_atributos(
        t.nivel_ensino, coalesce(t.classe_num,c.numero), t.ano_numero,
        t.modulo_numero, t.nome, coalesce(c.nivel,curso.nivel), lineage.preset_key
      ) || jsonb_build_object('curso_curriculo_id',lineage.version_id)
    WHEN lineage.technical_presets > 0
      OR legacy.result->>'politica_academica' = 'pendente_homologacao_tecnica'
      THEN public.resolve_regime_academico_atributos(
        t.nivel_ensino, coalesce(t.classe_num,c.numero), t.ano_numero,
        t.modulo_numero, t.nome, coalesce(c.nivel,curso.nivel),
        'tec__legado_sem_preset'
      )
    WHEN curso.curriculum_key = 'pre_escolar'
      OR lower(btrim(coalesce(t.nivel_ensino,''))) = 'pre_escolar'
      THEN public.resolve_regime_academico_atributos(
        'pre_escolar', coalesce(t.classe_num,c.numero), t.ano_numero,
        t.modulo_numero, t.nome, coalesce(c.nivel,curso.nivel), curso.curriculum_key
      ) || jsonb_build_object(
        'nivel_ensino','pre_escolar','codigo_regime','pre_escolar',
        'eh_classe_exame',false,'escala','qualitativa','tipo_exame_nacional',NULL,
        'formula_mfd',jsonb_build_object('tipo','qualitativa','peso_percurso',1.0,'peso_exame',0.0),
        'exames_aplicaveis','[]'::jsonb
      )
    ELSE legacy.result
  END
  FROM public.turmas t
  LEFT JOIN public.classes c ON c.id=t.classe_id AND c.escola_id=t.escola_id
  LEFT JOIN public.cursos curso ON curso.id=t.curso_id AND curso.escola_id=t.escola_id
  CROSS JOIN LATERAL (
    SELECT public.resolve_regime_academico_atributos(
      t.nivel_ensino, coalesce(t.classe_num,c.numero), t.ano_numero,
      t.modulo_numero, t.nome, coalesce(c.nivel,curso.nivel),
      CASE WHEN lower(btrim(coalesce(curso.tipo,''))) IN ('tecnico','tecnico_ind','tecnico_saude')
        AND left(lower(btrim(coalesce(curso.curriculum_key,''))),4) <> 'tec_'
        THEN 'tec__legado_sem_preset' ELSE curso.curriculum_key END
    ) AS result
  ) legacy
  CROSS JOIN LATERAL (
    SELECT count(DISTINCT x.version_id) AS versions,
           count(*) FILTER (WHERE x.version_id IS NULL OR x.orphaned_preset) AS unresolved,
           count(DISTINCT x.preset_key) AS presets,
           count(DISTINCT x.preset_key) FILTER (WHERE x.is_technical) AS technical_presets,
           min(x.preset_key) AS preset_key,
           min(x.version_id::text) AS version_id
    FROM (
      SELECT cv.id AS version_id, ps.preset_id AS preset_key,
             cm.preset_subject_id IS NOT NULL AND ps.id IS NULL AS orphaned_preset,
             internal.raa_technical_preset_descriptor_v1(
               ps.preset_id,
               lower(btrim(coalesce(t.nivel_ensino,c.nivel,curso.nivel,''))),
               coalesce(t.classe_num,c.numero)
             )->>'subsistema' = 'tecnico_profissional' AS is_technical
      FROM public.turma_disciplinas td
      LEFT JOIN public.curso_matriz cm
        ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id
       AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
      LEFT JOIN public.curso_curriculos cv
        ON cv.id=cm.curso_curriculo_id AND cv.escola_id=t.escola_id
       AND cv.curso_id=t.curso_id AND cv.classe_id=t.classe_id
       AND cv.ano_letivo_id=t.ano_letivo_id AND cv.status='published'
      LEFT JOIN public.curriculum_preset_subjects ps ON ps.id=cm.preset_subject_id
      WHERE td.turma_id=t.id AND td.escola_id=t.escola_id
    ) x
  ) lineage
  WHERE t.id=p_turma_id;
$function$;

-- CREATE OR REPLACE retains the current owner and ACL. No RLS or flag changes.
COMMIT;
