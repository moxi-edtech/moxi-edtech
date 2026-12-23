-- Aula conjunta antes de publicar. A ligação usa a coluna canónica do quadro
-- (aula_conjunta_turma_id) nos rascunhos; não há tabela nem estado paralelo.
-- Só a publicação produz efeitos: grupo, presenças e quadros oficiais.
-- Aditivo. Reversão: ver docs/qa/aula-conjunta-em-rascunho.md.
BEGIN;
SET LOCAL lock_timeout='5s';

-- 1. O gravador de rascunhos aceita uma ligação a outro rascunho. Publicar
--    continua a exigir a outra turma publicada e igual.
DO $patch$
DECLARE target regprocedure:='public.upsert_quadro_horarios_versao_atomic(uuid,uuid,uuid,jsonb,boolean)'::regprocedure;
 def text; previous_acl aclitem[];
 old constant text:='JOIN public.horario_versoes ov ON ov.escola_id=ot.escola_id AND ov.turma_id=ot.id AND ov.status=''publicada''';
 replacement constant text:='JOIN public.horario_versoes ov ON ov.escola_id=ot.escola_id AND ov.turma_id=ot.id AND (ov.status=''publicada'' OR (NOT p_publish AND ov.status=''draft''))';
BEGIN
 -- Corpo igual em produção, homologação e na CI depois do agendador (23/12/2026).
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=target AND p.prosecdef AND pg_get_userbyid(p.proowner)=current_user
   AND md5(p.prosrc)='31febec0a0ed5883fc3df23894c29007')
 THEN RAISE EXCEPTION 'SHARED_LESSON_DRAFT_PREDECESSOR_DRIFT'; END IF;
 SELECT pg_get_functiondef(oid),proacl INTO def,previous_acl FROM pg_proc WHERE oid=target;
 IF length(def)-length(replace(def,old,''))<>length(old)
 THEN RAISE EXCEPTION 'SHARED_LESSON_DRAFT_ANCHOR_DRIFT'; END IF;
 EXECUTE replace(def,old,replacement);
 IF (SELECT proacl FROM pg_proc WHERE oid=target) IS DISTINCT FROM previous_acl
 THEN RAISE EXCEPTION 'SHARED_LESSON_DRAFT_ACL_DRIFT'; END IF;
END $patch$;

-- 2. Versão de trabalho de cada turma do ano: rascunho com edição guardada,
--    senão a oficial. Mesma regra de pedagogical_timetable_snapshot.
CREATE FUNCTION internal.shared_lesson_working_items_v1(p_school uuid,p_year uuid)
RETURNS TABLE(turma_id uuid,versao_id uuid,em_rascunho boolean,slot_id uuid,disciplina_id uuid,
 professor_id uuid,sala_id uuid,ligada_a uuid,dia_semana integer,inicio time,fim time)
LANGUAGE sql STABLE SET search_path='' AS $fn$
 WITH trabalho AS (
   SELECT DISTINCT ON (v.turma_id) v.turma_id,v.id,v.status='draft' AS em_rascunho
   FROM public.horario_versoes v
   JOIN public.turmas t ON t.id=v.turma_id AND t.escola_id=v.escola_id AND t.ano_letivo_id=p_year AND t.session_id=p_year
     AND t.status_validacao='ativo' AND t.status_fecho='ABERTO'
   WHERE v.escola_id=p_school AND (v.status='publicada' OR v.status='draft' AND (
     EXISTS(SELECT 1 FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.id)
     OR EXISTS(SELECT 1 FROM public.horario_eventos e WHERE e.escola_id=p_school AND e.turma_id=v.turma_id AND e.versao_id=v.id AND e.tipo='DRAFT_SAVE')))
   ORDER BY v.turma_id,(v.status='draft') DESC,v.id)
 SELECT w.turma_id,w.id,w.em_rascunho,q.slot_id,q.disciplina_id,q.professor_id,q.sala_id,q.aula_conjunta_turma_id,
   s.dia_semana::integer,s.inicio::time,s.fim::time
 FROM trabalho w JOIN public.quadro_horarios q ON q.escola_id=p_school AND q.turma_id=w.turma_id AND q.versao_id=w.id
 JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=q.escola_id
$fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_working_items_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 3. O que sai ao publicar uma turma: o horário dela e, das turmas juntas,
--    só as disciplinas ligadas. O resto do rascunho delas fica por publicar.
--    Uma disciplina oficial só acompanha se o rascunho lhe tomou a hora.
CREATE FUNCTION internal.shared_lesson_publish_plan_v1(p_school uuid,p_year uuid,p_turma uuid)
RETURNS TABLE(turma_id uuid,disciplinas uuid[],items jsonb,completo boolean)
LANGUAGE plpgsql STABLE SET search_path='' AS $fn$
DECLARE v_scope jsonb; v_next jsonb; w jsonb;
BEGIN
 -- Uma leitura do ano; o resto resolve-se sobre ela.
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) INTO w FROM internal.shared_lesson_working_items_v1(p_school,p_year) x WHERE x.em_rascunho;
 SELECT jsonb_agg(DISTINCT jsonb_build_object('t',p_turma,'d',x->>'disciplina_id')) INTO v_scope FROM jsonb_array_elements(w) x WHERE x->>'turma_id'=p_turma::text;
 v_scope:=coalesce(v_scope,'[]'::jsonb);
 LOOP
   WITH i AS MATERIALIZED (SELECT x.* FROM jsonb_to_recordset(w) x(turma_id uuid,slot_id uuid,disciplina_id uuid,ligada_a uuid,dia_semana integer,inicio time,fim time)),
   e AS MATERIALIZED (SELECT x.t,x.d FROM jsonb_to_recordset(v_scope) x(t uuid,d uuid)),
   dentro AS (SELECT i.* FROM i JOIN e ON e.t=i.turma_id AND e.d=i.disciplina_id),
   mais AS (
     SELECT t,d FROM e
     UNION SELECT o.turma_id,o.disciplina_id FROM dentro a JOIN i o ON o.disciplina_id=a.disciplina_id AND o.turma_id<>a.turma_id
       AND (o.dia_semana,o.inicio,o.fim)=(a.dia_semana,a.inicio,a.fim)
       AND coalesce(o.ligada_a,o.turma_id)=coalesce(a.ligada_a,a.turma_id)
     UNION SELECT a.turma_id,q.disciplina_id FROM dentro a
       JOIN public.horario_versoes v ON v.escola_id=p_school AND v.turma_id=a.turma_id AND v.status='publicada'
       JOIN public.quadro_horarios q ON q.escola_id=p_school AND q.turma_id=v.turma_id AND q.versao_id=v.id AND q.disciplina_id<>a.disciplina_id
       JOIN public.horario_slots s ON s.id=q.slot_id AND s.escola_id=p_school AND s.dia_semana=a.dia_semana AND s.inicio<a.fim AND a.inicio<s.fim)
   SELECT jsonb_agg(jsonb_build_object('t',t,'d',d) ORDER BY t,d) INTO v_next FROM mais;
   v_next:=coalesce(v_next,'[]'::jsonb);
   EXIT WHEN jsonb_array_length(v_next)=jsonb_array_length(v_scope);
   v_scope:=v_next;
 END LOOP;
 RETURN QUERY
 WITH e AS (SELECT x.t,array_agg(x.d ORDER BY x.d) AS ds FROM jsonb_to_recordset(v_scope) x(t uuid,d uuid) GROUP BY x.t),
 b AS (SELECT e.t,e.ds,klasse_private.pedagogical_timetable_snapshot(p_school,e.t) AS snap FROM e),
 c AS (SELECT b.t,b.ds,b.snap,CASE WHEN b.t=p_turma THEN b.snap->'items' ELSE (
     SELECT jsonb_agg(z.item ORDER BY z.item->>'slot_id') FROM (
       SELECT x AS item FROM jsonb_array_elements(b.snap->'items') x WHERE (x->>'disciplina_id')::uuid=ANY(b.ds)
       UNION ALL
       SELECT jsonb_build_object('slot_id',q.slot_id,'disciplina_id',q.disciplina_id,'professor_id',q.professor_id,'sala_id',q.sala_id,'aula_conjunta_turma_id',q.aula_conjunta_turma_id)
       FROM public.quadro_horarios q WHERE q.escola_id=p_school AND q.turma_id=b.t AND q.versao_id=(b.snap->>'official_id')::uuid AND NOT q.disciplina_id=ANY(b.ds)) z) END AS its FROM b)
 SELECT c.t,c.ds,c.its,c.t=p_turma OR (
   SELECT jsonb_agg(x ORDER BY x->>'slot_id') FROM jsonb_array_elements(c.snap->'items') x)=c.its FROM c ORDER BY c.t;
END $fn$;
REVOKE ALL ON FUNCTION internal.shared_lesson_publish_plan_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 4. Leitura: ligações desta turma ainda por publicar e o que sai com ela.
CREATE FUNCTION public.pedagogical_shared_lesson_draft_read_v1(p_school uuid,p_year uuid,p_turma uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_plan record; v_board jsonb; v_boards jsonb:='[]'; v_links jsonb; v_revisoes jsonb; v_turma uuid;
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 IF p_year IS NULL OR p_turma IS NULL THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM internal.assert_shared_lesson_school_scope(p_school);
 -- O leitor canónico decide se o utilizador alcança cada turma, ano e pólo.
 PERFORM public.pedagogical_timetable_editor_v1(p_school,p_turma,p_year);
 WITH itens AS MATERIALIZED (SELECT * FROM internal.shared_lesson_working_items_v1(p_school,p_year)),
 minhas AS (SELECT i.*,coalesce(i.ligada_a,i.turma_id) AS ancora FROM itens i WHERE i.turma_id=p_turma)
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot_id',m.slot_id,'disciplina_id',m.disciplina_id,'professor_id',m.professor_id,
     'sala_id',m.sala_id,'ancora_id',m.ancora,'turma_id',o.turma_id,
     -- Já registado: muda-se pelo escritor do grupo, não aqui.
     'grupo',EXISTS(SELECT 1 FROM internal.shared_lesson_members g WHERE g.school_id=p_school AND g.year_id=p_year
       AND g.subject_id=m.disciplina_id AND g.turma_id IN (m.turma_id,o.turma_id) AND g.left_applied_at IS NULL)) ORDER BY m.slot_id,o.turma_id),'[]'::jsonb) INTO v_links
 FROM minhas m JOIN itens o ON o.turma_id<>p_turma AND coalesce(o.ligada_a,o.turma_id)=m.ancora
   AND (m.ligada_a IS NOT NULL OR o.ligada_a IS NOT NULL) AND o.disciplina_id=m.disciplina_id
   AND (o.dia_semana,o.inicio,o.fim)=(m.dia_semana,m.inicio,m.fim)
 WHERE m.em_rascunho OR o.em_rascunho;
 FOR v_plan IN SELECT * FROM internal.shared_lesson_publish_plan_v1(p_school,p_year,p_turma) LOOP
   PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,v_plan.turma_id);
   v_board:=public.pedagogical_timetable_editor_v1(p_school,v_plan.turma_id,p_year);
   v_boards:=v_boards||jsonb_build_object('turma_id',v_plan.turma_id,'revision',v_board->>'revision',
     'completo',v_plan.completo,'disciplinas',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'nome',c.nome) ORDER BY c.nome,c.id),'[]'::jsonb)
       FROM public.disciplinas_catalogo c WHERE c.escola_id=p_school AND c.id=ANY(v_plan.disciplinas)));
 END LOOP;
 -- Revisões de quem já está junto, para as alterações exigirem o que foi visto.
 v_revisoes:=jsonb_build_object(p_turma,klasse_private.pedagogical_timetable_snapshot(p_school,p_turma)->>'revision');
 FOR v_turma IN SELECT DISTINCT (l->>'turma_id')::uuid FROM jsonb_array_elements(v_links) l LOOP
   PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,v_turma);
   v_revisoes:=v_revisoes||jsonb_build_object(v_turma,klasse_private.pedagogical_timetable_snapshot(p_school,v_turma)->>'revision');
 END LOOP;
 RETURN jsonb_build_object('links',v_links,'publicar',v_boards,'revisoes',v_revisoes);
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_draft_read_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_draft_read_v1(uuid,uuid,uuid) TO authenticated;

-- 5. Juntar ou separar em rascunho. Cada quadro passa pelo gravador canónico,
--    na mesma transacção: ou ficam todos guardados, ou nenhum.
CREATE FUNCTION public.pedagogical_shared_lesson_draft_v1(
 p_school uuid,p_year uuid,p_turma uuid,p_subject uuid,p_slot uuid,p_action text,
 p_revisions jsonb,p_peers jsonb DEFAULT '[]'::jsonb,p_room uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_slot public.horario_slots%ROWTYPE; v_anchor uuid; v_new_anchor uuid; v_cluster uuid[]; v_affected uuid[]; v_peers uuid[];
 v_turma uuid; v_board jsonb; v_boards jsonb:='{}'; v_offer jsonb; v_teacher uuid; v_grade integer; v_dest uuid; v_from uuid;
 v_item jsonb; v_items jsonb; v_old jsonb; v_receipt jsonb; v_out jsonb:='[]'; v_link uuid;
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 IF p_year IS NULL OR p_turma IS NULL OR p_subject IS NULL OR p_slot IS NULL
 OR p_action IS NULL OR p_action NOT IN ('join','leave')
 OR jsonb_typeof(p_revisions) IS DISTINCT FROM 'object' OR jsonb_typeof(p_peers) IS DISTINCT FROM 'array'
 OR (p_action='leave' AND (p_room IS NOT NULL OR jsonb_array_length(p_peers)>0))
 OR (p_action='join' AND jsonb_array_length(p_peers)>39)
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 SELECT coalesce(array_agg(DISTINCT x.turma_id),'{}') INTO v_peers FROM jsonb_to_recordset(p_peers) x(turma_id uuid);
 IF array_position(v_peers,NULL) IS NOT NULL OR p_turma=ANY(v_peers) OR cardinality(v_peers)<>jsonb_array_length(p_peers)
 OR EXISTS(SELECT 1 FROM jsonb_each_text(p_revisions) r WHERE coalesce(r.value,'') !~ '^[a-f0-9]{32}$')
 OR (p_room IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.salas WHERE id=p_room AND escola_id=p_school))
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM internal.assert_shared_lesson_school_scope(p_school);
 IF current_setting('transaction_isolation')<>'read committed'
 OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 OR NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
 THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 SELECT * INTO v_slot FROM public.horario_slots WHERE id=p_slot AND escola_id=p_school AND retired_at IS NULL AND NOT coalesce(is_intervalo,false);
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_SLOT_STALE' USING ERRCODE='PT409'; END IF;

 SELECT coalesce(w.ligada_a,w.turma_id) INTO v_anchor FROM internal.shared_lesson_working_items_v1(p_school,p_year) w
  WHERE w.turma_id=p_turma AND w.slot_id=p_slot AND w.disciplina_id=p_subject;
 IF NOT FOUND THEN RAISE EXCEPTION 'SHARED_LESSON_ANCHOR_CHANGED' USING ERRCODE='PT409'; END IF;
 -- Quem já está junto neste tempo muda também: a sala é uma só.
 SELECT array_agg(DISTINCT w.turma_id) INTO v_cluster FROM internal.shared_lesson_working_items_v1(p_school,p_year) w
  WHERE w.disciplina_id=p_subject AND (w.dia_semana,w.inicio,w.fim)=(v_slot.dia_semana,v_slot.inicio::time,v_slot.fim::time)
    AND (w.turma_id=v_anchor OR w.ligada_a=v_anchor);
 -- Se o centro apagou ou moveu a aula, separar continua possível: ninguém
 -- fica preso a uma ligação solta.
 IF p_action='leave' AND v_anchor=ANY(v_cluster) AND cardinality(v_cluster)<2 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
 SELECT array_agg(DISTINCT x) INTO v_affected FROM unnest(v_cluster||v_peers) u(x);
 -- Sem turmas novas só muda a sala de quem já está junto.
 IF p_action='join' AND cardinality(v_affected)<2 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 IF cardinality(v_affected)>40 THEN RAISE EXCEPTION 'SHARED_LESSON_MEMBER_LIMIT' USING ERRCODE='PT409'; END IF;
 -- Um grupo já publicado tem o seu próprio escritor, com vigência e presenças.
 IF EXISTS(SELECT 1 FROM internal.shared_lesson_members m JOIN internal.shared_lesson_groups g ON g.id=m.group_id
   WHERE m.school_id=p_school AND m.year_id=p_year AND m.subject_id=p_subject AND m.turma_id=ANY(v_affected)
     AND m.left_applied_at IS NULL AND g.valid_until IS NULL)
 -- Um par que já é o centro de outra junção nesta hora deixaria ligações soltas.
 OR EXISTS(SELECT 1 FROM internal.shared_lesson_working_items_v1(p_school,p_year) w
   WHERE w.ligada_a=ANY(v_affected) AND NOT w.turma_id=ANY(v_affected) AND w.disciplina_id=p_subject
     AND (w.dia_semana,w.inicio,w.fim)=(v_slot.dia_semana,v_slot.inicio::time,v_slot.fim::time))
 THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_EXISTS' USING ERRCODE='PT409'; END IF;

 PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id=ANY(v_affected) ORDER BY id FOR UPDATE;
 v_grade:=internal.shared_lesson_grade_number_v1(p_school,p_year,p_turma);
 FOR v_turma IN SELECT x FROM unnest(v_affected) u(x) ORDER BY 1 LOOP
   PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,v_turma);
   IF v_grade IS NULL OR internal.shared_lesson_grade_number_v1(p_school,p_year,v_turma) IS DISTINCT FROM v_grade
   THEN RAISE EXCEPTION 'SHARED_LESSON_CLASS_MISMATCH' USING ERRCODE='PT409'; END IF;
   v_board:=public.pedagogical_timetable_editor_v1(p_school,v_turma,p_year);
   IF p_revisions->>v_turma::text IS DISTINCT FROM v_board->>'revision'
   THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='PT409'; END IF;
   SELECT e INTO v_offer FROM jsonb_array_elements(v_board->'subjects') e WHERE e->>'id'=p_subject::text;
   IF v_offer->>'professor_id' IS NULL OR (v_teacher IS NOT NULL AND v_offer->>'professor_id'<>v_teacher::text)
   THEN RAISE EXCEPTION 'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED' USING ERRCODE='PT409'; END IF;
   v_teacher:=(v_offer->>'professor_id')::uuid;
   v_boards:=v_boards||jsonb_build_object(v_turma::text,v_board);
 END LOOP;

 -- O centro é sempre a turma de menor id. As ligações ficam sem ciclos,
 -- qualquer que seja a turma de onde se junta, e há sempre uma ordem de publicação.
 SELECT min(x::text)::uuid INTO v_new_anchor FROM unnest(v_affected) u(x) WHERE p_action='join' OR x<>p_turma;
 -- Primeiro o centro: as ligações das outras são validadas contra ele.
 FOR v_turma IN SELECT x FROM unnest(v_affected) u(x) ORDER BY (x IS DISTINCT FROM v_new_anchor),x LOOP
   v_board:=v_boards->v_turma::text;
   SELECT (s->>'id')::uuid INTO v_dest FROM jsonb_array_elements(v_board->'slots') s
    WHERE ((s->>'dia_semana')::integer,(s->>'inicio')::time,(s->>'fim')::time)=(v_slot.dia_semana,v_slot.inicio::time,v_slot.fim::time)
      AND (s->>'disciplina_excepcional_id' IS NULL OR s->>'disciplina_excepcional_id'=p_subject::text)
    ORDER BY (s->>'id'=p_slot::text) DESC,s->>'id' LIMIT 1;
   IF v_dest IS NULL THEN RAISE EXCEPTION 'SHARED_LESSON_TIME_MISMATCH' USING ERRCODE='PT409'; END IF;
   SELECT x.from_slot_id INTO v_from FROM jsonb_to_recordset(p_peers) x(turma_id uuid,from_slot_id uuid) WHERE x.turma_id=v_turma;
   SELECT i INTO v_old FROM jsonb_array_elements(v_board->'items') i WHERE i->>'slot_id'=v_dest::text AND i->>'disciplina_id'=p_subject::text;
   -- Origem igual ao destino: a aula tem de lá estar. Nunca criar uma a mais.
   IF v_from=v_dest THEN
     IF v_old IS NULL THEN RAISE EXCEPTION 'SHARED_LESSON_SECONDARY_CHANGED' USING ERRCODE='PT409'; END IF;
     v_from:=NULL;
   END IF;
   IF v_turma=ANY(v_cluster) AND v_old IS NULL THEN RAISE EXCEPTION 'SHARED_LESSON_SECONDARY_CHANGED' USING ERRCODE='PT409'; END IF;
   IF NOT v_turma=ANY(v_cluster) AND v_old->>'aula_conjunta_turma_id' IS NOT NULL
   THEN RAISE EXCEPTION 'SHARED_LESSON_SECONDARY_CHANGED' USING ERRCODE='PT409'; END IF;
   IF v_from IS NOT NULL AND (v_old IS NOT NULL OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v_board->'items') i
     WHERE i->>'slot_id'=v_from::text AND i->>'disciplina_id'=p_subject::text AND i->>'aula_conjunta_turma_id' IS NULL)
     -- A aula a mover não pode ser o centro de outra junção.
     OR EXISTS(SELECT 1 FROM internal.shared_lesson_working_items_v1(p_school,p_year) w
       JOIN public.horario_slots f ON f.id=v_from AND f.escola_id=p_school
       WHERE w.ligada_a=v_turma AND w.disciplina_id=p_subject AND (w.dia_semana,w.inicio,w.fim)=(f.dia_semana,f.inicio::time,f.fim::time)))
   THEN RAISE EXCEPTION 'SHARED_LESSON_SECONDARY_CHANGED' USING ERRCODE='PT409'; END IF;
   -- A hora tem de estar livre no quadro da própria turma.
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_board->'items') i JOIN public.horario_slots s ON s.id=(i->>'slot_id')::uuid AND s.escola_id=p_school
     WHERE i->>'slot_id' IS DISTINCT FROM v_from::text AND NOT (i->>'slot_id'=v_dest::text AND i->>'disciplina_id'=p_subject::text)
       AND s.dia_semana=v_slot.dia_semana AND s.inicio<v_slot.fim AND v_slot.inicio<s.fim)
   THEN RAISE EXCEPTION 'SHARED_LESSON_DESTINATION_BUSY' USING ERRCODE='PT409'; END IF;
   v_link:=CASE WHEN v_turma=v_new_anchor OR (p_action='leave' AND v_turma=p_turma) THEN NULL ELSE v_new_anchor END;
   v_item:=jsonb_build_object('slot_id',v_dest,'disciplina_id',p_subject,'professor_id',v_teacher,
     'sala_id',CASE WHEN p_action='join' THEN to_jsonb(p_room) ELSE v_old->'sala_id' END,'aula_conjunta_turma_id',v_link);
   v_receipt:=v_board;
   IF v_old IS DISTINCT FROM v_item OR v_from IS NOT NULL THEN
     SELECT coalesce(jsonb_agg(i),'[]'::jsonb)||v_item INTO v_items FROM jsonb_array_elements(v_board->'items') i
      WHERE i->>'slot_id'<>v_dest::text AND i->>'slot_id' IS DISTINCT FROM v_from::text;
     v_receipt:=public.upsert_quadro_horarios_versao_atomic(p_school,v_turma,p_year,v_board->>'revision',v_items,false);
   END IF;
   v_out:=v_out||jsonb_build_object('turma_id',v_turma,'revision',v_receipt->>'revision','draft_id',v_receipt->>'draft_id','official_id',v_receipt->>'official_id');
 END LOOP;
 RETURN jsonb_build_object('action',p_action,'ancora_id',v_new_anchor,'turmas',v_out);
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_draft_v1(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_draft_v1(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,uuid) TO authenticated;

-- 6. Publicar a turma e, das turmas juntas, só as disciplinas ligadas. Exige
--    a revisão vista de cada uma. Uma recusa anula tudo.
CREATE FUNCTION public.pedagogical_shared_lesson_draft_publish_v1(p_school uuid,p_year uuid,p_turma uuid,p_revisions jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $fn$
DECLARE v_plan record; v_state jsonb:='{}'; v_set uuid[]; v_pending uuid[]; v_turma uuid; v_board jsonb; v_receipt jsonb; v_out jsonb:='[]';
 v_officials uuid[]:='{}'; v_progress boolean; v_link record; v_adopt jsonb; v_items jsonb; v_phase text;
BEGIN
 PERFORM internal.assert_shared_lesson_actor(p_school);
 IF p_year IS NULL OR p_turma IS NULL OR jsonb_typeof(p_revisions) IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'SHARED_LESSON_INVALID' USING ERRCODE='22023'; END IF;
 PERFORM internal.assert_shared_lesson_school_scope(p_school);
 IF current_setting('transaction_isolation')<>'read committed'
 OR NOT pg_try_advisory_xact_lock(hashtextextended('klasse:teacher-assign:'||p_school::text,0))
 OR NOT pg_try_advisory_xact_lock(hashtextextended('horarios:'||p_school::text,0))
 THEN RAISE EXCEPTION 'SHARED_LESSON_RETRY' USING ERRCODE='40001'; END IF;
 PERFORM public.horario_guard_row_lock(p_school);
 FOR v_plan IN SELECT * FROM internal.shared_lesson_publish_plan_v1(p_school,p_year,p_turma) LOOP
   PERFORM 1 FROM public.turmas WHERE escola_id=p_school AND id=v_plan.turma_id FOR UPDATE;
   PERFORM internal.assert_shared_lesson_turma_scope(p_school,p_year,v_plan.turma_id);
   v_board:=public.pedagogical_timetable_editor_v1(p_school,v_plan.turma_id,p_year);
   IF p_revisions->>v_plan.turma_id::text IS DISTINCT FROM v_board->>'revision'
   OR v_board->>'draft_id' IS NULL OR v_board->>'source_id' IS DISTINCT FROM v_board->>'draft_id'
   THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='PT409'; END IF;
   IF v_board->>'official_id' IS NOT NULL THEN v_officials:=v_officials||(v_board->>'official_id')::uuid; END IF;
   v_set:=v_set||v_plan.turma_id;
   v_state:=v_state||jsonb_build_object(v_plan.turma_id::text,jsonb_build_object('publicar',v_plan.items,'rascunho',v_board->'items','completo',v_plan.completo));
 END LOOP;
 -- O que se publica é exactamente o que foi mostrado.
 IF v_set IS NULL OR NOT p_turma=ANY(v_set) OR (SELECT count(*) FROM jsonb_object_keys(p_revisions))<>cardinality(v_set)
 THEN RAISE EXCEPTION 'SHARED_LESSON_STALE' USING ERRCODE='PT409'; END IF;
 SET CONSTRAINTS public.trg_guard_shared_lesson_official_versions,public.trg_guard_shared_lesson_official_items DEFERRED;
 -- O conjunto é validado contra si próprio, não contra as versões que substitui.
 UPDATE public.horario_versoes SET status='arquivada',updated_at=clock_timestamp()
  WHERE escola_id=p_school AND id=ANY(v_officials) AND status='publicada';
 -- Primeiro publica todas; depois repõe o que nas outras ficou por publicar.
 FOREACH v_phase IN ARRAY ARRAY['publicar','rascunho'] LOOP
   SELECT array_agg(x ORDER BY x) INTO v_pending FROM unnest(v_set) u(x) WHERE v_phase='publicar' OR NOT (v_state->x::text->>'completo')::boolean;
   WHILE cardinality(v_pending)>0 LOOP
     v_progress:=false;
     FOREACH v_turma IN ARRAY v_pending LOOP
       v_items:=v_state->v_turma::text->v_phase;
       CONTINUE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(v_items) i WHERE (i->>'aula_conjunta_turma_id')::uuid=ANY(v_pending));
       v_board:=klasse_private.pedagogical_timetable_snapshot(p_school,v_turma);
       v_receipt:=public.upsert_quadro_horarios_versao_atomic(p_school,v_turma,p_year,v_board->>'revision',v_items,v_phase='publicar');
       IF v_receipt->>'official_id' IS NULL OR (v_receipt->>'draft_id' IS NULL)<>(v_phase='publicar')
       THEN RAISE EXCEPTION 'SHARED_LESSON_UNCONFIRMED_PUBLISH' USING ERRCODE='PT409'; END IF;
       v_pending:=array_remove(v_pending,v_turma); v_progress:=true;
     END LOOP;
     IF NOT v_progress THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_STALE' USING ERRCODE='PT409'; END IF;
   END LOOP;
 END LOOP;
 -- Regista o grupo pelo mesmo caminho que já regista ligações oficiais. Uma
 -- ligação ambígua fica como estava; o guardião oficial recusa as inválidas.
 FOR v_link IN SELECT DISTINCT q.turma_id,q.aula_conjunta_turma_id AS ancora,q.disciplina_id
   FROM public.quadro_horarios q JOIN public.horario_versoes v ON (v.id,v.escola_id,v.turma_id)=(q.versao_id,q.escola_id,q.turma_id) AND v.status='publicada'
   WHERE q.escola_id=p_school AND q.turma_id=ANY(v_set) AND q.aula_conjunta_turma_id IS NOT NULL
   ORDER BY q.disciplina_id,q.aula_conjunta_turma_id,q.turma_id LOOP
   v_adopt:=public.pedagogical_shared_lesson_adopt_v1(p_school,p_year,v_link.turma_id,v_link.ancora,v_link.disciplina_id);
   IF v_adopt->>'status'='ready' AND public.pedagogical_shared_lesson_adopt_v1(p_school,p_year,v_link.turma_id,v_link.ancora,
      v_link.disciplina_id,v_adopt->>'confirmation')->>'status' IS DISTINCT FROM 'adopted'
   THEN RAISE EXCEPTION 'SHARED_LESSON_GROUP_REVIEW_REQUIRED' USING ERRCODE='PT409'; END IF;
 END LOOP;
 SET CONSTRAINTS public.trg_guard_shared_lesson_official_versions,public.trg_guard_shared_lesson_official_items IMMEDIATE;
 FOREACH v_turma IN ARRAY v_set LOOP
   v_board:=klasse_private.pedagogical_timetable_snapshot(p_school,v_turma);
   v_out:=v_out||jsonb_build_object('turma_id',v_turma,'revision',v_board->>'revision','official_id',v_board->>'official_id','draft_id',v_board->>'draft_id');
 END LOOP;
 RETURN jsonb_build_object('turmas',v_out);
END $fn$;
REVOKE ALL ON FUNCTION public.pedagogical_shared_lesson_draft_publish_v1(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.pedagogical_shared_lesson_draft_publish_v1(uuid,uuid,uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
