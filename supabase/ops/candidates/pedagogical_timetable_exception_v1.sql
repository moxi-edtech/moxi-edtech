-- Incremental candidate. No schedule or time grid is changed by installation.
-- Exceptional times use a dedicated key in the existing slot table. The
-- published conflict guard still compares actual day and clock interval,
-- not this key. Normal shifts retain their existing exclusion constraint.
BEGIN;
CREATE TABLE IF NOT EXISTS internal.timetable_exception_scope_v1 (
 escola_id uuid NOT NULL,
 slot_id uuid NOT NULL,
 turma_id uuid NOT NULL,
 year_id uuid NOT NULL,
 disciplina_id uuid NOT NULL,
 turno_fisico text NOT NULL CHECK (turno_fisico IN ('matinal','tarde','noite')),
 PRIMARY KEY (escola_id,slot_id,turma_id),
 CONSTRAINT timetable_exception_slot_fk FOREIGN KEY (slot_id,escola_id) REFERENCES public.horario_slots(id,escola_id) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY (turma_id,escola_id) REFERENCES public.turmas(id,escola_id),
 FOREIGN KEY (disciplina_id,escola_id) REFERENCES public.disciplinas_catalogo(id,escola_id)
);
ALTER TABLE internal.timetable_exception_scope_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE internal.timetable_exception_scope_v1 FROM PUBLIC, anon, authenticated, service_role;

-- Regular slot writers cannot create or change a reserved exception. The
-- creator inserts the private scope first; its FK is checked at commit.
CREATE OR REPLACE FUNCTION internal.guard_timetable_exception_slot_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $guard$
BEGIN
 IF TG_OP <> 'INSERT' AND starts_with(OLD.turno_id,'special:') THEN
   RAISE EXCEPTION 'HORARIO_ESPECIAL_IMUTAVEL' USING ERRCODE='23514';
 END IF;
 IF TG_OP<>'DELETE' AND starts_with(NEW.turno_id,'special:') AND (
   TG_OP<>'INSERT' OR NEW.turno_id<>'special:'||NEW.id::text
   OR NOT EXISTS(SELECT 1 FROM internal.timetable_exception_scope_v1 x WHERE (x.escola_id,x.slot_id)=(NEW.escola_id,NEW.id))
 ) THEN RAISE EXCEPTION 'HORARIO_ESPECIAL_SEM_ESCOPO' USING ERRCODE='23514'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION internal.guard_timetable_exception_slot_v1() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS trg_guard_timetable_exception_slot_v1 ON public.horario_slots;
CREATE TRIGGER trg_guard_timetable_exception_slot_v1 BEFORE INSERT OR UPDATE OR DELETE ON public.horario_slots
FOR EACH ROW EXECUTE FUNCTION internal.guard_timetable_exception_slot_v1();

CREATE OR REPLACE FUNCTION internal.timetable_slot_allowed_for_offering_v1(
 p_school uuid,p_turma uuid,p_year uuid,p_discipline uuid,p_slot uuid,p_turn text,p_window text,p_slot_turn text,p_day integer
) RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $f$
 SELECT CASE WHEN starts_with(p_slot_turn,'special:') THEN EXISTS (
   SELECT 1 FROM internal.timetable_exception_scope_v1 x
   WHERE (x.escola_id,x.turma_id,x.year_id,x.disciplina_id,x.slot_id)=(p_school,p_turma,p_year,p_discipline,p_slot)
 )
 ELSE klasse_private.timetable_slot_matches_window(p_turn,p_window,p_slot_turn,p_day)
 END
$f$;
REVOKE ALL ON FUNCTION internal.timetable_slot_allowed_for_offering_v1(uuid,uuid,uuid,uuid,uuid,text,text,text,integer)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.pedagogical_timetable_exception_create_v1(
 p_school uuid,p_year uuid,p_turmas uuid[],p_discipline uuid,p_day integer,p_start time,p_end time,p_turno_fisico text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE v_authority jsonb; v_turma uuid; v_class uuid; v_slot uuid; v_scope_class uuid; v_grade integer; v_scope_grade integer;
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF p_day IS NULL OR p_day NOT BETWEEN 1 AND 6 OR p_start IS NULL OR p_end IS NULL
 OR p_end<=p_start OR p_end-p_start>interval '4 hours'
 OR p_turno_fisico IS NULL OR p_turno_fisico NOT IN ('matinal','tarde','noite')
 OR p_turmas IS NULL OR cardinality(p_turmas) NOT BETWEEN 1 AND 8
 OR (SELECT count(DISTINCT x) FROM unnest(p_turmas) x)<>cardinality(p_turmas)
 THEN RAISE EXCEPTION 'HORARIO_ESPECIAL_INVALIDO' USING ERRCODE='22023'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
 THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 PERFORM 1 FROM public.anos_letivos y WHERE y.id=p_year AND y.escola_id=p_school AND y.ativo AND y.arquivado_em IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 FOR v_turma IN SELECT unnest(p_turmas) ORDER BY 1 LOOP
 IF current_setting('role',true) IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
 OR NOT coalesce(public.klasse_auth_session_live(),false)
 OR public.current_tenant_escola_id() IS DISTINCT FROM p_school
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF klasse_private.pedagogical_domain_restricted(p_school) THEN
   IF NOT coalesce(klasse_private.pedagogical_assignment_allowed(p_school,v_turma,p_year),false)
   OR NOT coalesce((public.klasse_institutional_membership_authority(p_school)->'capabilities') ? 'schedules.manage',false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
 ELSE
   v_authority:=public.klasse_institutional_membership_authority(p_school);
   IF v_authority->>'user_id' IS DISTINCT FROM auth.uid()::text OR v_authority->>'school_id' IS DISTINCT FROM p_school::text
   OR NOT coalesce(v_authority->>'membership_role' IN ('admin','admin_escola','staff_admin','admin_financeiro','admin_secretaria','diretor','secretaria','admin_secretario','secretaria_financeiro'),false)
   THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;
   PERFORM public.horario_assert_writer(p_school);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.turmas t JOIN public.anos_letivos y ON y.id=t.ano_letivo_id AND y.id=t.session_id
    AND y.escola_id=t.escola_id AND y.ano=t.ano_letivo
    WHERE t.id=v_turma AND t.escola_id=p_school AND y.id=p_year
    AND y.ativo AND y.arquivado_em IS NULL AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
    AND cc_security.allowed_turma(p_school,v_turma,t.ano_letivo))
 THEN RAISE EXCEPTION 'HORARIO_UPSERT_FORBIDDEN' USING ERRCODE='42501'; END IF;

 SELECT t.classe_id,t.classe_num INTO STRICT v_class,v_grade FROM public.turmas t WHERE t.escola_id=p_school AND t.id=v_turma FOR SHARE;
 IF v_class IS NULL OR (v_scope_class IS NOT NULL AND NOT (v_scope_class=v_class OR (v_scope_grade IS NOT NULL AND v_grade IS NOT NULL AND v_scope_grade=v_grade)))
 THEN RAISE EXCEPTION 'HORARIO_ESPECIAL_CLASSES_DIFERENTES' USING ERRCODE='22023'; END IF;
 IF v_scope_class IS NULL THEN v_scope_class:=v_class; v_scope_grade:=v_grade; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM public.turmas t
   JOIN public.turma_disciplinas td ON (td.escola_id,td.turma_id)=(t.escola_id,t.id)
   JOIN public.curso_matriz m ON (m.escola_id,m.id)=(td.escola_id,td.curso_matriz_id)
     AND m.ativo AND (m.curso_id,m.classe_id,m.disciplina_id)=(t.curso_id,t.classe_id,p_discipline)
   JOIN public.curso_curriculos c ON (c.escola_id,c.id)=(m.escola_id,m.curso_curriculo_id) AND c.ano_letivo_id=p_year AND c.status='published'
   WHERE (t.escola_id,t.id)=(p_school,v_turma) AND coalesce(td.entra_no_horario,m.entra_no_horario,true)
 ) THEN RAISE EXCEPTION 'HORARIO_ESPECIAL_DISCIPLINA_INDISPONIVEL' USING ERRCODE='22023'; END IF;
 END LOOP;
 -- Repeat submissions with the same scope and time return the same slot.
 SELECT h.id INTO v_slot
 FROM public.horario_slots h
 JOIN internal.timetable_exception_scope_v1 x ON (x.escola_id,x.slot_id)=(h.escola_id,h.id)
 WHERE h.escola_id=p_school AND h.retired_at IS NULL AND (h.dia_semana,h.inicio,h.fim)=(p_day,p_start,p_end)
 GROUP BY h.id
 HAVING count(*)=cardinality(p_turmas) AND bool_and(x.turma_id=ANY(p_turmas)
   AND x.year_id=p_year AND x.disciplina_id=p_discipline AND x.turno_fisico=p_turno_fisico)
 ORDER BY h.id LIMIT 1;
 IF v_slot IS NULL THEN
 v_slot:=gen_random_uuid();
 SET CONSTRAINTS internal.timetable_exception_slot_fk DEFERRED;
 INSERT INTO internal.timetable_exception_scope_v1(escola_id,slot_id,turma_id,year_id,disciplina_id,turno_fisico)
 SELECT p_school,v_slot,x,p_year,p_discipline,p_turno_fisico FROM unnest(p_turmas) x;
 INSERT INTO public.horario_slots(id,escola_id,turno_id,dia_semana,ordem,inicio,fim,is_intervalo,updated_by)
 VALUES(v_slot,p_school,'special:'||v_slot::text,p_day,1,p_start,p_end,false,auth.uid());
 END IF;
 RETURN jsonb_build_object('slot_id',v_slot,'dia_semana',p_day,'inicio',p_start,'fim',p_end,'turno_id',p_turno_fisico,'disciplina_excepcional_id',p_discipline);
END
$f$;
REVOKE ALL ON FUNCTION public.pedagogical_timetable_exception_create_v1(uuid,uuid,uuid[],uuid,integer,time,time,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_timetable_exception_create_v1(uuid,uuid,uuid[],uuid,integer,time,time,text) TO authenticated;

CREATE OR REPLACE FUNCTION klasse_private.assert_pedagogical_timetable_items(p_school uuid, p_turma uuid, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
   AND internal.timetable_slot_allowed_for_offering_v1(t.escola_id,t.id,t.ano_letivo_id,cm.disciplina_id,h.id,CASE upper(t.turno) WHEN 'M' THEN 'matinal' WHEN 'T' THEN 'tarde' WHEN 'N' THEN 'noite' END,coalesce(w.janela_horario,'turno_da_turma'),h.turno_id,h.dia_semana)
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
END $function$
;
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
      AND (s.id IS NULL OR s.retired_at IS NOT NULL OR COALESCE(s.is_intervalo,false) OR offering.janela_horario IS NULL
       OR NOT internal.timetable_slot_allowed_for_offering_v1(q.escola_id,q.turma_id,v_year,q.disciplina_id,s.id,v_turno,offering.janela_horario,s.turno_id,s.dia_semana))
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
       AND NOT coalesce((q.turma_id<>other.turma_id AND (q.aula_conjunta_turma_id=other.turma_id OR other.aula_conjunta_turma_id=q.turma_id
            OR (q.aula_conjunta_turma_id=other.aula_conjunta_turma_id
             AND q.aula_conjunta_turma_id NOT IN (q.turma_id,other.turma_id)
             AND internal.same_published_joint_anchor_v1(q.escola_id,v_year,q.aula_conjunta_turma_id,
                 q.disciplina_id,q.professor_id,q.sala_id,q.slot_id))) AND q.disciplina_id=other.disciplina_id AND q.professor_id IS NOT NULL AND q.professor_id=other.professor_id AND q.sala_id IS NOT DISTINCT FROM other.sala_id AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim),false)
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: sobreposição de turma, sala ou professor' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$function$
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
 -- Always show own-turn times; expose weekday opposite-turn times only
 -- for an actual published offering whose persisted window permits them.
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.dia_semana,s.inicio,s.id),'[]'::jsonb) INTO v_slots FROM (
  SELECT hs.id,hs.dia_semana,hs.inicio,hs.fim,hs.ordem,
    coalesce(ex.turno_fisico,hs.turno_id) AS turno_id,ex.disciplina_id AS disciplina_excepcional_id
  FROM public.horario_slots hs
  LEFT JOIN internal.timetable_exception_scope_v1 ex ON (ex.escola_id,ex.slot_id,ex.turma_id,ex.year_id)=(p_escola_id,hs.id,p_turma_id,p_ano_letivo_id)
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_subjects) e WHERE (e->>'id')::uuid=ex.disciplina_id)
  WHERE hs.escola_id=p_escola_id AND hs.retired_at IS NULL AND NOT coalesce(hs.is_intervalo,false)
    AND (ex.slot_id IS NOT NULL OR hs.turno_id=v_turn OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_subjects) e
      WHERE e->>'janela_horario'='turno_oposto'
        AND klasse_private.timetable_slot_matches_window(v_turn,e->>'janela_horario',hs.turno_id,hs.dia_semana)
    ))
  ORDER BY hs.dia_semana,hs.inicio,hs.id LIMIT 501
 ) s;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.nome,r.id),'[]'::jsonb) INTO v_rooms FROM
 (SELECT id,nome FROM public.salas WHERE escola_id=p_escola_id ORDER BY nome,id LIMIT 501) r;
 IF greatest(jsonb_array_length(v_slots),jsonb_array_length(v_subjects),jsonb_array_length(v_rooms))>500
 OR (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(v_subjects) x)<>jsonb_array_length(v_subjects)
 THEN RAISE EXCEPTION 'HORARIO_EDITOR_INCOMPLETE' USING ERRCODE='PT409'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(j) ORDER BY j.slot_id,j.disciplina_id,j.turma_id),'[]'::jsonb) INTO v_joint FROM (
   SELECT DISTINCT s.id slot_id,o.disciplina_id,o.professor_id,o.sala_id,t.id turma_id,t.nome turma_nome,coalesce(o.aula_conjunta_turma_id=p_turma_id,false) joint_with_current
   FROM public.turmas t JOIN public.horario_versoes hv ON hv.escola_id=t.escola_id AND hv.turma_id=t.id AND hv.status='publicada'
   JOIN public.quadro_horarios o ON o.escola_id=t.escola_id AND o.turma_id=t.id AND o.versao_id=hv.id
   JOIN public.horario_slots os ON os.escola_id=o.escola_id AND os.id=o.slot_id AND NOT coalesce(os.is_intervalo,false)
   JOIN public.horario_slots s ON s.escola_id=o.escola_id AND s.retired_at IS NULL AND NOT coalesce(s.is_intervalo,false)
     AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim
   JOIN jsonb_array_elements(v_slots) vs ON (vs->>'id')::uuid=s.id AND (vs->>'disciplina_excepcional_id' IS NULL OR (vs->>'disciplina_excepcional_id')::uuid=o.disciplina_id)
   JOIN jsonb_array_elements(v_subjects) d ON (d->>'id')::uuid=o.disciplina_id AND (d->>'professor_id')::uuid=o.professor_id
   WHERE t.escola_id=p_escola_id AND t.id<>p_turma_id AND t.ano_letivo_id=p_ano_letivo_id AND t.session_id=p_ano_letivo_id
     AND t.status_validacao='ativo' AND t.status_fecho='ABERTO' AND cc_security.allowed_turma(t.escola_id,t.id,t.ano_letivo)
     AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,t.id,p_ano_letivo_id))
   ORDER BY s.id,o.disciplina_id,t.id LIMIT 501
 ) j;
 IF jsonb_array_length(v_joint)>500 THEN v_joint:='[]'::jsonb; END IF;
 RETURN v_snapshot||jsonb_build_object('joint_candidates',v_joint,'slots',v_slots,'turno_turma',v_turn,'subjects',v_subjects,'rooms',v_rooms,'versions',
   (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.created_at DESC,v.id),'[]'::jsonb) FROM
    (SELECT id,status,created_at,publicado_em FROM public.horario_versoes WHERE escola_id=p_escola_id AND turma_id=p_turma_id ORDER BY created_at DESC,id LIMIT 101) v));
END $function$
;
COMMIT;

