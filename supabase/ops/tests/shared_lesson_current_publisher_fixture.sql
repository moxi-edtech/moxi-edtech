-- Disposable PG17 fixture only. Exact read-only stage/production definitions
-- captured 2026-12-22, preserve #831/#835 sibling-anchor and #838 stale-slot
-- safeguards. This is NOT a release candidate/migration. Existing ACLs of the
-- two replaced functions remain unchanged; helper has no web-role grants.
BEGIN;
ALTER TABLE public.classes ADD COLUMN IF NOT EXISTS numero integer;
-- Earlier class-authority test rolls back its synthetic course/class rows.
-- The old timetable fixtures only carry the foreign identifiers; seed the
-- verified catalogue for the exact synthetic course used in this PG17 test.
INSERT INTO public.cursos(id,escola_id,nome,course_code)
 VALUES('a7000000-0000-4000-8000-000000000010','a7000000-0000-4000-8000-000000000001','Curso conjunto sintético','QA789')
 ON CONFLICT(id) DO NOTHING;
INSERT INTO public.classes(id,escola_id,curso_id,nome,ano_letivo_id,numero)
 VALUES('a7000000-0000-4000-8000-000000000011','a7000000-0000-4000-8000-000000000001','a7000000-0000-4000-8000-000000000010','10.ª Classe','a7000000-0000-4000-8000-000000000003',10)
 ON CONFLICT(id) DO NOTHING;
UPDATE public.classes c SET numero=10 WHERE c.id='a7000000-0000-4000-8000-000000000011' AND c.numero IS NULL;
-- The live publication guard depends on the installed exceptional-slot
-- scope. Reproduce its canonical constraints and validator from the existing
-- exception candidate; no fixture bypass or unconditional boolean stub.
CREATE UNIQUE INDEX IF NOT EXISTS qa789_slots_school_key ON public.horario_slots(id,escola_id);
CREATE UNIQUE INDEX IF NOT EXISTS qa789_turmas_school_key ON public.turmas(id,escola_id);
CREATE UNIQUE INDEX IF NOT EXISTS qa789_disciplinas_school_key ON public.disciplinas_catalogo(id,escola_id);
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

CREATE OR REPLACE FUNCTION internal.same_published_joint_anchor_v1(p_school uuid, p_year uuid, p_anchor uuid, p_subject uuid, p_professor uuid, p_room uuid, p_slot uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  SELECT count(*)=1
  FROM public.quadro_horarios q
  JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND v.status='publicada'
  JOIN public.turmas t ON (t.id,t.escola_id)=(q.turma_id,q.escola_id)
    AND t.ano_letivo_id=p_year AND t.session_id=p_year AND t.status_validacao='ativo'
  JOIN public.horario_slots a ON (a.id,a.escola_id)=(q.slot_id,q.escola_id)
  JOIN public.horario_slots b ON (b.id,b.escola_id)=(p_slot,p_school)
  WHERE (q.escola_id,q.turma_id,q.disciplina_id,q.professor_id)=(p_school,p_anchor,p_subject,p_professor)
   AND q.sala_id IS NOT DISTINCT FROM p_room AND q.aula_conjunta_turma_id IS NULL
   AND (a.dia_semana,a.inicio,a.fim)=(b.dia_semana,b.inicio,b.fim)
   AND a.retired_at IS NULL AND NOT coalesce(a.is_intervalo,false)
   AND b.retired_at IS NULL AND NOT coalesce(b.is_intervalo,false)
$function$;
REVOKE ALL ON FUNCTION internal.same_published_joint_anchor_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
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
$function$;
CREATE OR REPLACE FUNCTION public.upsert_quadro_horarios_versao_atomic(p_escola_id uuid, p_turma_id uuid, p_versao_id uuid, p_items jsonb, p_publish boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_status text; v_rows int; v_published_id uuid; v_manual boolean:=false;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    v_manual:=klasse_private.pedagogical_manual_timetable_context(p_escola_id,p_turma_id,p_versao_id,'write');
    IF NOT v_manual AND NOT klasse_private.pedagogical_sync_context(p_escola_id,p_turma_id,p_versao_id,'upsert',p_items)
    THEN PERFORM klasse_private.assert_pedagogical_timetable(p_escola_id,p_turma_id); END IF;
  ELSE
    PERFORM public.horario_assert_writer(p_escola_id);
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'HORARIO_RETRY' USING ERRCODE='40001'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('horarios:'||p_escola_id::text,0));
  SELECT hv.status INTO v_status FROM public.horario_versoes hv
    JOIN public.turmas t ON t.id=hv.turma_id AND t.escola_id=hv.escola_id
    JOIN public.anos_letivos a ON a.id=t.ano_letivo_id AND a.escola_id=t.escola_id AND a.ativo
   WHERE hv.id=p_versao_id AND hv.escola_id=p_escola_id AND hv.turma_id=p_turma_id
     AND t.status_validacao='ativo' FOR UPDATE OF hv;
  IF v_status IS DISTINCT FROM 'draft' THEN RAISE EXCEPTION 'HORARIO_STALE: recarregue o rascunho' USING ERRCODE='23514'; END IF;
  IF p_publish IS NULL OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF jsonb_array_length(p_items)>500 OR (p_publish AND jsonb_array_length(p_items)=0)
  THEN RAISE EXCEPTION 'HORARIO_INVALID_ITEMS' USING ERRCODE='23514'; END IF;
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND klasse_private.pedagogical_domain_restricted(p_escola_id) THEN
    -- First publication only: no overwrite of a previously edited draft.
    IF NOT v_manual AND (p_publish IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_escola_id AND q.turma_id=p_turma_id AND q.versao_id=p_versao_id))
      THEN RAISE EXCEPTION 'HORARIO_STALE: publicação inicial requer rascunho vazio' USING ERRCODE='PT409'; END IF;
    IF p_publish OR jsonb_array_length(p_items)>0 THEN PERFORM klasse_private.assert_pedagogical_timetable_items(p_escola_id,p_turma_id,p_items); END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) i WHERE nullif(i->>'aula_conjunta_turma_id','') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.turmas t JOIN public.turmas ot ON ot.escola_id=t.escola_id AND ot.ano_letivo_id=t.ano_letivo_id
        AND ot.session_id=t.session_id AND ot.id=(i->>'aula_conjunta_turma_id')::uuid AND ot.id<>t.id
      JOIN public.horario_versoes ov ON ov.escola_id=ot.escola_id AND ov.turma_id=ot.id AND ov.status='publicada'
      JOIN public.quadro_horarios o ON o.escola_id=ot.escola_id AND o.turma_id=ot.id AND o.versao_id=ov.id
      JOIN public.horario_slots os ON os.escola_id=o.escola_id AND os.id=o.slot_id
      JOIN public.horario_slots s ON s.escola_id=t.escola_id AND s.id=(i->>'slot_id')::uuid
      WHERE t.escola_id=p_escola_id AND t.id=p_turma_id AND t.ano_letivo_id=t.session_id
        AND ot.status_validacao='ativo' AND ot.status_fecho='ABERTO'
        AND cc_security.allowed_turma(ot.escola_id,ot.id,ot.ano_letivo)
        AND (NOT klasse_private.pedagogical_domain_restricted(p_escola_id) OR klasse_private.pedagogical_assignment_allowed(p_escola_id,ot.id,ot.ano_letivo_id))
        AND o.disciplina_id=(i->>'disciplina_id')::uuid AND o.professor_id=(i->>'professor_id')::uuid
        AND o.sala_id IS NOT DISTINCT FROM nullif(i->>'sala_id','')::uuid
        AND s.dia_semana=os.dia_semana AND s.inicio=os.inicio AND s.fim=os.fim
        AND NOT coalesce(s.is_intervalo,false) AND NOT coalesce(os.is_intervalo,false)
        AND EXISTS (SELECT 1 FROM public.turma_disciplinas td JOIN public.curso_matriz cm ON cm.id=td.curso_matriz_id AND cm.escola_id=td.escola_id
          JOIN public.curso_curriculos cc ON cc.id=cm.curso_curriculo_id AND cc.escola_id=td.escola_id
          WHERE td.escola_id=t.escola_id AND td.turma_id=t.id AND td.professor_id=o.professor_id AND cm.disciplina_id=o.disciplina_id
            AND cm.ativo AND cm.curso_id=t.curso_id AND cm.classe_id=t.classe_id AND cc.status='published' AND cc.ano_letivo_id=t.ano_letivo_id)
    )
  ) THEN RAISE EXCEPTION 'HORARIO_CONFLICT: a aula conjunta já não corresponde à outra turma' USING ERRCODE='PT409'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.quadro_horarios old
    JOIN public.horario_versoes ov ON ov.id=old.versao_id AND ov.escola_id=old.escola_id AND ov.turma_id=old.turma_id
    JOIN LATERAL jsonb_array_elements(p_items) i ON i->>'slot_id'=old.slot_id::text AND i->>'disciplina_id'=old.disciplina_id::text
    WHERE old.escola_id=p_escola_id AND old.turma_id=p_turma_id AND old.aula_conjunta_turma_id IS NOT NULL
      AND (ov.id=p_versao_id OR ov.status='publicada') AND NOT (i ? 'aula_conjunta_turma_id')
  ) THEN RAISE EXCEPTION 'HORARIO_STALE: volte a abrir o quadro para conservar a aula conjunta' USING ERRCODE='PT409'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) i WHERE NOT EXISTS(SELECT 1 FROM public.horario_slots s WHERE s.escola_id=p_escola_id AND s.id=nullif(i->>'slot_id','')::uuid AND s.retired_at IS NULL)) THEN
    RAISE EXCEPTION 'HORARIO_REVISION_STALE' USING ERRCODE='PT409', DETAIL=(SELECT jsonb_agg(i->>'slot_id')::text FROM jsonb_array_elements(p_items) i WHERE NOT EXISTS(SELECT 1 FROM public.horario_slots s WHERE s.escola_id=p_escola_id AND s.id=nullif(i->>'slot_id','')::uuid AND s.retired_at IS NULL));
  END IF;
  DELETE FROM public.quadro_horarios WHERE escola_id=p_escola_id AND turma_id=p_turma_id AND versao_id=p_versao_id;
  INSERT INTO public.quadro_horarios(escola_id,turma_id,disciplina_id,professor_id,sala_id,slot_id,versao_id,aula_conjunta_turma_id)
    SELECT p_escola_id,p_turma_id,(item->>'disciplina_id')::uuid,NULLIF(item->>'professor_id','')::uuid,
           NULLIF(item->>'sala_id','')::uuid,(item->>'slot_id')::uuid,p_versao_id,NULLIF(item->>'aula_conjunta_turma_id','')::uuid FROM jsonb_array_elements(p_items) item;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  PERFORM public.log_horario_event(p_escola_id,p_turma_id,p_versao_id,'DRAFT_SAVE',
    jsonb_build_object('items',v_rows,'payload_hash',md5(p_items::text),'publish',p_publish));
  IF p_publish THEN v_published_id:=public.publish_horario_versao(p_escola_id,p_turma_id,p_versao_id); END IF;
  RETURN jsonb_build_object('ok',true,'versao_id',p_versao_id,'inserted',v_rows,'published_id',v_published_id);
END;
$function$;
DO $$ BEGIN
 IF md5(pg_get_functiondef('public.trg_horario_publication_guard()'::regprocedure)) <> 'd79ac0cd835e43f04b81de2735a245f4'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)'::regprocedure) <> '84248326f9e105d25d0f17cb0f960c57'
 OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='internal.same_published_joint_anchor_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid)'::regprocedure) <> 'd3077f0bb4288ff01d598e6c85dc9ad5'
 THEN RAISE EXCEPTION 'Reviewed production predecessor fixture drift'; END IF;
END $$;
COMMIT;
