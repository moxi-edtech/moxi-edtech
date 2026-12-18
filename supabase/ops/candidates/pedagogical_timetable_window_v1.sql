-- Forward-only candidate: persisted timetable window per class subject offering.
-- A narrow timetable-owned configuration keyed by the canonical offering
-- (turma_disciplinas.id); it stores no subjects or teachers and avoids touching
-- curriculum/assignment tables. Shared by editor projection, item validation and
-- publication guard. Default preserves current behaviour.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $preflight$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.trg_horario_publication_guard()'::regprocedure) IS DISTINCT FROM '7678e991a755e1b94113349425f8b4ef' THEN RAISE EXCEPTION 'Subject window predecessor drift: trg_horario_publication_guard()'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='klasse_private.assert_pedagogical_timetable_items(uuid,uuid,jsonb)'::regprocedure) IS DISTINCT FROM '7b941442f2ea46e4dfa0d56e1af80e80' THEN RAISE EXCEPTION 'Subject window predecessor drift: assert_pedagogical_timetable_items'; END IF;
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.pedagogical_timetable_editor_v1(uuid,uuid,uuid)'::regprocedure) IS DISTINCT FROM '1c8ebd8618763a227676693e5ad57726' THEN RAISE EXCEPTION 'Subject window predecessor drift: pedagogical_timetable_editor_v1'; END IF;
END $preflight$;
CREATE TABLE IF NOT EXISTS public.turma_disciplina_janelas (
 turma_disciplina_id uuid PRIMARY KEY REFERENCES public.turma_disciplinas(id) ON DELETE CASCADE,
 janela_horario text NOT NULL DEFAULT 'turno_da_turma',
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT turma_disciplina_janelas_check CHECK (janela_horario IN ('turno_da_turma','turno_oposto','sabado'))
);
COMMENT ON TABLE public.turma_disciplina_janelas IS 'Timetable window per canonical class subject offering: own shift (default), opposite shift or Saturday. Stores no curriculum or teacher authority.';
ALTER TABLE public.turma_disciplina_janelas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.turma_disciplina_janelas FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION klasse_private.timetable_slot_matches_window(p_turno text,p_janela text,p_slot_turno text,p_dia integer)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path='' AS $window$
 SELECT CASE coalesce(p_janela,'turno_da_turma')
   WHEN 'turno_oposto' THEN p_dia BETWEEN 1 AND 5 AND p_slot_turno = CASE p_turno WHEN 'matinal' THEN 'tarde' WHEN 'tarde' THEN 'matinal' ELSE NULL END
   WHEN 'sabado' THEN p_dia = 6 AND p_slot_turno = p_turno
   ELSE p_slot_turno = p_turno
 END
$window$;
REVOKE ALL ON FUNCTION klasse_private.timetable_slot_matches_window(text,text,text,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION klasse_private.timetable_slot_matches_window(text,text,text,integer) TO authenticated;
CREATE OR REPLACE FUNCTION public.trg_horario_publication_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_year uuid;
  v_turno text;
  v_classe uuid;
  v_curso uuid;
BEGIN
  IF NEW.status <> 'publicada' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'publicada' THEN RETURN NEW; END IF;
  END IF;
  PERFORM public.horario_guard_row_lock(NEW.escola_id);
  SELECT t.ano_letivo_id, CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END,
         t.classe_id, t.curso_id
    INTO v_year, v_turno, v_classe, v_curso
    FROM public.turmas t JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id
   WHERE t.id=NEW.turma_id AND t.escola_id=NEW.escola_id AND a.ativo
     AND t.status_validacao='ativo';
  IF v_year IS NULL OR v_turno IS NULL THEN
    RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.quadro_horarios q WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id) THEN
    RAISE EXCEPTION 'HORARIO_EMPTY' USING ERRCODE='23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios q
    LEFT JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    LEFT JOIN LATERAL (
      SELECT coalesce(w.janela_horario,'turno_da_turma') AS janela_horario
      FROM public.turma_disciplinas td
      LEFT JOIN public.turma_disciplina_janelas w ON w.turma_disciplina_id=td.id
      JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
      JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=cm.escola_id
      WHERE td.escola_id=q.escola_id AND td.turma_id=q.turma_id
        AND cm.disciplina_id=q.disciplina_id AND cm.ativo AND cm.classe_id=v_classe AND cm.curso_id=v_curso
        AND cc.ano_letivo_id=v_year AND cc.curso_id=v_curso AND cc.status='published'
        AND (cc.classe_id IS NULL OR cc.classe_id=v_classe)
        AND COALESCE(td.entra_no_horario,cm.entra_no_horario,true)
      LIMIT 1
    ) offering ON true
    WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
      AND (s.id IS NULL OR COALESCE(s.is_intervalo,false) OR offering.janela_horario IS NULL
       OR NOT klasse_private.timetable_slot_matches_window(v_turno,offering.janela_horario,s.turno_id,s.dia_semana))
  ) THEN RAISE EXCEPTION 'HORARIO_INVALID_CURRICULUM_OR_SLOT' USING ERRCODE='23514'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios q JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
    WHERE q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id AND q.versao_id=NEW.id AND q.aula_conjunta_turma_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.quadro_horarios o JOIN public.horario_versoes ov ON ov.id=o.versao_id AND ov.escola_id=o.escola_id AND ov.turma_id=o.turma_id AND ov.status='publicada'
      JOIN public.turmas ot ON ot.id=o.turma_id AND ot.escola_id=o.escola_id AND ot.ano_letivo_id=v_year AND ot.session_id=v_year AND ot.status_validacao='ativo'
      JOIN public.horario_slots os ON os.id=o.slot_id AND os.escola_id=o.escola_id
      WHERE o.escola_id=q.escola_id AND o.turma_id=q.aula_conjunta_turma_id AND o.turma_id<>q.turma_id
        AND o.disciplina_id=q.disciplina_id AND o.professor_id=q.professor_id AND o.sala_id IS NOT DISTINCT FROM q.sala_id
        AND os.dia_semana=s.dia_semana AND os.inicio=s.inicio AND os.fim=s.fim
        AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
    )
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: aula conjunta alterada; reveja o vínculo' USING ERRCODE='23514'; END IF;
  IF EXISTS (
    SELECT 1
      FROM public.quadro_horarios q
      JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
      JOIN public.quadro_horarios other ON other.escola_id=q.escola_id AND other.id<>q.id
      JOIN public.horario_versoes hv ON hv.id=other.versao_id AND hv.escola_id=other.escola_id AND hv.turma_id=other.turma_id
      JOIN public.turmas t ON t.id=other.turma_id AND t.escola_id=other.escola_id AND t.ano_letivo_id=v_year
      JOIN public.horario_slots os ON os.id=other.slot_id AND os.escola_id=other.escola_id
     WHERE q.versao_id=NEW.id AND q.escola_id=NEW.escola_id AND q.turma_id=NEW.turma_id
       AND (other.versao_id=NEW.id OR (other.turma_id<>NEW.turma_id AND hv.status='publicada'))
       AND s.dia_semana=os.dia_semana AND s.inicio<os.fim AND os.inicio<s.fim
       AND (other.versao_id=NEW.id OR other.sala_id=q.sala_id OR other.professor_id=q.professor_id)
       AND NOT coalesce((q.turma_id<>other.turma_id AND (q.aula_conjunta_turma_id=other.turma_id OR other.aula_conjunta_turma_id=q.turma_id) AND q.disciplina_id=other.disciplina_id AND q.professor_id IS NOT NULL AND q.professor_id=other.professor_id AND q.sala_id IS NOT DISTINCT FROM other.sala_id AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim),false)
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: sobreposição de turma, sala ou professor' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION klasse_private.assert_pedagogical_timetable_items(p_school uuid,p_turma uuid,p_items jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $items$
BEGIN
 IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 500
 THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
 -- The canonical schedule allows an unassigned lesson and an unset room.
 -- Preserve that contract, but validate every explicit teacher and room.
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) i WHERE NOT EXISTS(
   SELECT 1 FROM public.turmas t
   JOIN public.turma_disciplinas td ON td.escola_id=t.escola_id AND td.turma_id=t.id
   JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=t.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
   JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=t.escola_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
   LEFT JOIN public.turma_disciplina_janelas w ON w.turma_disciplina_id=td.id
   JOIN public.horario_slots h ON h.escola_id=t.escola_id AND h.id=(i->>'slot_id')::uuid AND NOT coalesce(h.is_intervalo,false)
   AND klasse_private.timetable_slot_matches_window(CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END,coalesce(w.janela_horario,'turno_da_turma'),h.turno_id,h.dia_semana)
   WHERE t.id=p_turma AND t.escola_id=p_school AND cm.disciplina_id=(i->>'disciplina_id')::uuid
   AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
   AND (nullif(i->>'sala_id','') IS NULL OR EXISTS(SELECT 1 FROM public.salas s WHERE s.escola_id=p_school AND s.id=(i->>'sala_id')::uuid))
   AND (nullif(i->>'professor_id','') IS NULL OR EXISTS(
     SELECT 1 FROM public.turma_disciplinas_professores x
     JOIN public.professores p ON p.escola_id=t.escola_id AND p.id=x.professor_id
     JOIN public.teachers te ON te.escola_id=t.escola_id AND te.profile_id=p.profile_id
     JOIN public.profiles pf ON pf.user_id=p.profile_id AND pf.deleted_at IS NULL
     JOIN public.escola_users eu ON eu.escola_id=t.escola_id AND eu.user_id=p.profile_id AND eu.papel='professor' AND eu.tenant_type='k12'
     WHERE x.escola_id=t.escola_id AND x.turma_id=t.id AND x.disciplina_id=cm.disciplina_id AND x.professor_id=td.professor_id
       AND x.professor_id=(i->>'professor_id')::uuid
       AND NOT EXISTS(SELECT 1 FROM public.professor_disponibilidade av WHERE av.escola_id=p_school AND av.professor_id=p.id AND av.dia_semana=h.dia_semana
         AND av.tipo='indisponivel' AND av.periodo_inicio<h.fim AND av.periodo_fim>h.inicio)
       AND NOT EXISTS(SELECT 1 FROM klasse_presence_private.school_staff_suspensions z WHERE z.school_id=p_school AND z.user_id=p.profile_id)
   ))
 )) THEN RAISE EXCEPTION 'HORARIO_INVALID_CURRICULUM_OR_ASSIGNMENT' USING ERRCODE='23514'; END IF;
END $items$;
;
CREATE OR REPLACE FUNCTION public.pedagogical_timetable_editor_v1(p_escola_id uuid, p_turma_id uuid, p_ano_letivo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_authority jsonb; v_snapshot jsonb; v_turn text; v_slots jsonb; v_subjects jsonb; v_rooms jsonb; v_joint jsonb;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
 IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
 OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_escola_id::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor','secretaria','admin_secretario','secretaria_financeiro'),false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_escola_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
    AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND y.id=p_ano_letivo_id
    AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
    AND cc_security.allowed_turma(p_escola_id,p_turma_id,t.ano_letivo))
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT CASE upper(turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END INTO v_turn FROM public.turmas WHERE escola_id=p_escola_id AND id=p_turma_id;
 IF v_turn IS NULL THEN RAISE EXCEPTION 'HORARIO_INVALID_YEAR_OR_SHIFT' USING ERRCODE='23514'; END IF;
 v_snapshot:=klasse_private.pedagogical_timetable_snapshot(p_escola_id,p_turma_id);
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.dia_semana,s.inicio,s.id),'[]'::jsonb) INTO v_slots FROM
 (SELECT id,dia_semana,inicio,fim,ordem,turno_id FROM public.horario_slots WHERE escola_id=p_escola_id AND turno_id=v_turn AND NOT coalesce(is_intervalo,false) ORDER BY dia_semana,inicio,id LIMIT 501) s;
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.nome,d.id),'[]'::jsonb) INTO v_subjects FROM (
 SELECT cm.disciplina_id id,dc.nome,td.curso_matriz_id,td.professor_id,te.nome_completo professor,
 coalesce(td.carga_horaria_semanal,cm.carga_horaria_semanal) carga,coalesce(w.janela_horario,'turno_da_turma') janela_horario
 FROM public.turma_disciplinas td LEFT JOIN public.turma_disciplina_janelas w ON w.turma_disciplina_id=td.id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=p_ano_letivo_id AND cc.status='published'
 JOIN public.disciplinas_catalogo dc ON dc.id=cm.disciplina_id AND dc.escola_id=td.escola_id
 LEFT JOIN public.professores pr ON pr.id=td.professor_id AND pr.escola_id=td.escola_id
 LEFT JOIN public.teachers te ON te.profile_id=pr.profile_id AND te.escola_id=pr.escola_id
 WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND coalesce(td.entra_no_horario,cm.entra_no_horario,true)
 ORDER BY dc.nome,cm.disciplina_id LIMIT 501) d;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.nome,r.id),'[]'::jsonb) INTO v_rooms FROM
 (SELECT id,nome FROM public.salas WHERE escola_id=p_escola_id ORDER BY nome,id LIMIT 501) r;
 IF greatest(jsonb_array_length(v_slots),jsonb_array_length(v_subjects),jsonb_array_length(v_rooms))>500
 OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(v_subjects) x)<>jsonb_array_length(v_subjects)
 THEN RAISE EXCEPTION 'HORARIO_EDITOR_INCOMPLETE' USING ERRCODE='PT409'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.slot_id,j.disciplina_id,j.turma_id),'[]'::jsonb) INTO v_joint FROM (
   SELECT DISTINCT s.id slot_id,o.disciplina_id,o.professor_id,o.sala_id,t.id turma_id,t.nome turma_nome
   FROM public.turmas t JOIN public.horario_versoes hv ON hv.escola_id=t.escola_id AND hv.turma_id=t.id AND hv.status='publicada'
   JOIN public.quadro_horarios o ON o.escola_id=t.escola_id AND o.turma_id=t.id AND o.versao_id=hv.id
   JOIN public.horario_slots os ON os.escola_id=o.escola_id AND os.id=o.slot_id AND NOT coalesce(os.is_intervalo,false)
   JOIN public.horario_slots s ON s.escola_id=o.escola_id AND s.turno_id=v_turn AND NOT coalesce(s.is_intervalo,false)
     AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim
   JOIN jsonb_array_elements(v_subjects) d ON (d->>'id')::uuid=o.disciplina_id AND (d->>'professor_id')::uuid=o.professor_id
   WHERE t.escola_id=p_escola_id AND t.id<>p_turma_id AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
     AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
     AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,t.id,p_ano_letivo_id))
   ORDER BY s.id,o.disciplina_id,t.id LIMIT 501
 ) j;
 IF jsonb_array_length(v_joint)>500 THEN v_joint:='[]'::jsonb; END IF;
 RETURN v_snapshot||jsonb_build_object('joint_candidates',v_joint,'slots',v_slots,'subjects',v_subjects,'rooms',v_rooms,'versions',
   (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id),'[]'::jsonb) FROM
    (SELECT id,status,created_at,publicado_em FROM public.horario_versoes WHERE escola_id=p_escola_id AND turma_id=p_turma_id ORDER BY created_at DESC,id LIMIT 101) v));
END $function$
;
CREATE FUNCTION public.set_turma_disciplina_janela_horario_v1(p_escola_id uuid,p_turma_id uuid,p_ano_letivo_id uuid,p_curso_matriz_id uuid,p_janela_horario text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $setter$
DECLARE v_authority jsonb; v_turn text; v_old text; v_td_id uuid; v_disciplina_id uuid;
BEGIN
 IF p_janela_horario IS NULL OR p_janela_horario NOT IN ('turno_da_turma','turno_oposto','sabado') THEN
   RAISE EXCEPTION 'HORARIO_JANELA_INVALIDA' USING ERRCODE='23514'; END IF;
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_escola_id
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
   IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_escola_id,p_turma_id,p_ano_letivo_id),false)
   OR NOT coalesce((public.klasse_institutional_membership_authority(p_escola_id)->'capabilities') ? 'schedules.manage',false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   v_authority:=public.klasse_institutional_membership_authority(p_escola_id);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_escola_id::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor','secretaria','admin_secretario','secretaria_financeiro'),false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_escola_id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
    AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.id=p_turma_id AND t.escola_id=p_escola_id AND y.id=p_ano_letivo_id
    AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
    AND cc_security.allowed_turma(p_escola_id,p_turma_id,t.ano_letivo))
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 SELECT CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END,coalesce(w.janela_horario,'turno_da_turma'),td.id,cm.disciplina_id
   INTO v_turn,v_old,v_td_id,v_disciplina_id
 FROM public.turma_disciplinas td
 LEFT JOIN public.turma_disciplina_janelas w ON w.turma_disciplina_id=td.id
 JOIN public.turmas t ON t.id=td.turma_id AND t.escola_id=td.escola_id
 JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id
 JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id AND cc.ano_letivo_id=t.ano_letivo_id AND cc.status='published'
 WHERE td.escola_id=p_escola_id AND td.turma_id=p_turma_id AND td.curso_matriz_id=p_curso_matriz_id
   AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
   AND coalesce(td.entra_no_horario,cm.entra_no_horario,true);
 IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_JANELA_DISCIPLINA_NAO_ENCONTRADA' USING ERRCODE='PT409'; END IF;
 IF p_janela_horario='turno_oposto' AND v_turn NOT IN ('matinal','tarde') THEN
   RAISE EXCEPTION 'HORARIO_JANELA_INVALIDA' USING ERRCODE='23514'; END IF;
 IF p_janela_horario IS DISTINCT FROM coalesce(v_old,'turno_da_turma') AND EXISTS(
   SELECT 1 FROM public.quadro_horarios q
   JOIN public.horario_versoes hv ON hv.id=q.versao_id AND hv.escola_id=q.escola_id AND hv.turma_id=q.turma_id AND hv.status IN ('draft','publicada')
   JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
   WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.disciplina_id=v_disciplina_id
     AND NOT klasse_private.timetable_slot_matches_window(v_turn,p_janela_horario,s.turno_id,s.dia_semana)
 ) THEN RAISE EXCEPTION 'HORARIO_JANELA_COM_AULAS' USING ERRCODE='PT409'; END IF;
 INSERT INTO public.turma_disciplina_janelas(turma_disciplina_id,janela_horario)
 VALUES(v_td_id,p_janela_horario)
 ON CONFLICT (turma_disciplina_id) DO UPDATE SET janela_horario=EXCLUDED.janela_horario,updated_at=now();
 RETURN jsonb_build_object('ok',true,'curso_matriz_id',p_curso_matriz_id,'janela_horario',p_janela_horario,'previous',coalesce(v_old,'turno_da_turma'));
END $setter$;
REVOKE ALL ON FUNCTION public.set_turma_disciplina_janela_horario_v1(uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.set_turma_disciplina_janela_horario_v1(uuid,uuid,uuid,uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
