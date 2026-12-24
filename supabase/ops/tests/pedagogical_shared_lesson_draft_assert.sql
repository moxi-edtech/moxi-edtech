-- Aula conjunta em rascunho: juntar turmas publicadas e nunca publicadas, de
-- cursos diferentes, guardar cada uma, separar e publicar todas ou nenhuma.
BEGIN;
\ir pedagogical_shared_lesson_setup.sql
-- Segunda disciplina, com outro professor, nas turmas B e C.
INSERT INTO public.disciplinas_catalogo SELECT (jsonb_populate_record(NULL::public.disciplinas_catalogo,to_jsonb(x)||'{"id":"a7000000-0000-4000-8000-000000000213","nome":"Física"}')).* FROM public.disciplinas_catalogo x WHERE x.id='a7000000-0000-4000-8000-000000000013';
INSERT INTO public.curso_matriz SELECT (jsonb_populate_record(NULL::public.curso_matriz,to_jsonb(x)||jsonb_build_object('id',v.novo,'disciplina_id','a7000000-0000-4000-8000-000000000213'))).*
FROM public.curso_matriz x JOIN (VALUES('a7000000-0000-4000-8000-000000000095'::uuid,'a7000000-0000-4000-8000-000000000295'::uuid),('a7000000-0000-4000-8000-000000000112','a7000000-0000-4000-8000-000000000312')) v(velho,novo) ON v.velho=x.id;
INSERT INTO public.turma_disciplinas SELECT (jsonb_populate_record(NULL::public.turma_disciplinas,to_jsonb(x)||jsonb_build_object('id',gen_random_uuid(),'professor_id',NULL,'curso_matriz_id',v.novo))).*
FROM public.turma_disciplinas x JOIN (VALUES('a7000000-0000-4000-8000-000000000095'::uuid,'a7000000-0000-4000-8000-000000000295'::uuid),('a7000000-0000-4000-8000-000000000112','a7000000-0000-4000-8000-000000000312')) v(velho,novo) ON v.velho=x.curso_matriz_id;
CREATE FUNCTION pg_temp.rev(VARIADIC p uuid[]) RETURNS jsonb LANGUAGE sql AS $f$
 SELECT jsonb_object_agg(x,public.pedagogical_timetable_editor_v1('a7000000-0000-4000-8000-000000000001',x,'a7000000-0000-4000-8000-000000000003')->>'revision') FROM unnest(p) u(x) $f$;
CREATE FUNCTION pg_temp.board(p uuid) RETURNS jsonb LANGUAGE sql AS $f$
 SELECT public.pedagogical_timetable_editor_v1('a7000000-0000-4000-8000-000000000001',p,'a7000000-0000-4000-8000-000000000003') $f$;
-- A recusa tem de ser a esperada, não uma qualquer.
CREATE FUNCTION pg_temp.refuse(p_sql text,p_code text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE m text;
BEGIN
 BEGIN EXECUTE p_sql; m:='ACEITE'; EXCEPTION WHEN OTHERS THEN m:=SQLERRM; END;
 IF position(p_code IN m)=0 THEN RAISE EXCEPTION 'esperava %, obteve % em %',p_code,m,p_sql; END IF;
END $f$;
CREATE FUNCTION pg_temp.estado() RETURNS text LANGUAGE sql SECURITY DEFINER AS $f$
 SELECT md5(coalesce((SELECT string_agg(v.id||v.status::text,',' ORDER BY v.id) FROM public.horario_versoes v),'')||
  coalesce((SELECT string_agg(to_jsonb(q)::text,',' ORDER BY q.versao_id,q.slot_id) FROM public.quadro_horarios q),'')||
  (SELECT count(*) FROM internal.shared_lesson_groups)) $f$;
CREATE FUNCTION pg_temp.oficial(p uuid) RETURNS uuid[] LANGUAGE sql SECURITY DEFINER AS $f$
 SELECT array_agg(q.disciplina_id ORDER BY q.disciplina_id) FROM public.quadro_horarios q JOIN public.horario_versoes v ON v.id=q.versao_id AND v.status='publicada' WHERE q.turma_id=p $f$;
CREATE FUNCTION pg_temp.papel(p text) RETURNS void LANGUAGE sql SECURITY DEFINER AS $f$
 SELECT set_config('fixture.role',p,true);
 UPDATE public.escola_users SET papel=p WHERE escola_id='a7000000-0000-4000-8000-000000000001' AND user_id='a7000000-0000-4000-8000-000000000022' $f$;
-- Classe da terceira turma, para provar que outra classe não se junta.
CREATE FUNCTION pg_temp.classe(n integer) RETURNS void LANGUAGE sql SECURITY DEFINER AS $f$
 UPDATE public.classes SET numero=n,nome=n||'.ª Classe' WHERE id=(SELECT classe_id FROM public.turmas WHERE id='a7000000-0000-4000-8000-000000000113') $f$;
CREATE FUNCTION pg_temp.grupos() RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $f$
 SELECT count(*) FROM internal.shared_lesson_members WHERE left_applied_at IS NULL $f$;
SET LOCAL ROLE authenticated;
DO $assert$
DECLARE
 s uuid:='a7000000-0000-4000-8000-000000000001'; y uuid:='a7000000-0000-4000-8000-000000000003';
 a uuid:='a7000000-0000-4000-8000-000000000005'; b uuid:='a7000000-0000-4000-8000-000000000096'; c uuid:='a7000000-0000-4000-8000-000000000113';
 outra uuid:='a7000000-0000-4000-8000-000000000004';
 d uuid:='a7000000-0000-4000-8000-000000000013'; p uuid:='a7000000-0000-4000-8000-000000000100'; p2 uuid:='a7000000-0000-4000-8000-000000000118';
 room uuid:='a7000000-0000-4000-8000-000000000091'; room2 uuid:='a7000000-0000-4000-8000-000000000114';
 t0 uuid:='a7000000-0000-4000-8000-000000000030'; t1 uuid:='a7000000-0000-4000-8000-000000000092';
 old uuid; o record; f uuid:='a7000000-0000-4000-8000-000000000213'; t2 uuid:='a7000000-0000-4000-8000-000000000031'; sete uuid:='a7000000-0000-4000-8000-000000000007'; ba jsonb; bb jsonb; bc jsonb; r jsonb; leitura jsonb; antes text; base bigint; pares jsonb; q text; claims text; revs jsonb;
BEGIN
 FOR o IN SELECT * FROM (VALUES(a,'a7000000-0000-4000-8000-000000000014'::uuid),(b,'a7000000-0000-4000-8000-000000000095'),(c,'a7000000-0000-4000-8000-000000000112')) v(t,m) LOOP
   SELECT professor_id INTO old FROM public.turma_disciplinas WHERE escola_id=s AND turma_id=o.t AND curso_matriz_id=o.m;
   IF old IS NOT NULL THEN PERFORM public.remove_teacher_assignment_atomic(s,o.t,d,old); SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED; END IF;
   PERFORM public.assign_professor_turma_disciplina_atomic(s,o.t,o.m,p,NULL,NULL);
 END LOOP;
 PERFORM public.assign_professor_turma_disciplina_atomic(s,b,'a7000000-0000-4000-8000-000000000295',p2,NULL,NULL);
 PERFORM public.assign_professor_turma_disciplina_atomic(s,c,'a7000000-0000-4000-8000-000000000312',p2,NULL,NULL);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 -- A sala 2 está ocupada às 08:45 por outra turma já publicada.
 r:=pg_temp.board(sete);
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,sete,y,r->>'revision',(SELECT jsonb_agg(i||jsonb_build_object('sala_id',room2)) FROM jsonb_array_elements(r->'items') i),true);
 -- A publicada; B publicada, com Matemática noutra hora e Física nesta; C só em
 -- rascunho, e com Física numa sala que está ocupada.
 ba:=public.upsert_quadro_horarios_versao_atomic(s,a,y,pg_temp.board(a)->>'revision',jsonb_build_array(jsonb_build_object('slot_id',t0,'disciplina_id',d,'professor_id',p,'sala_id',room,'aula_conjunta_turma_id',NULL)),true);
 bb:=public.upsert_quadro_horarios_versao_atomic(s,b,y,pg_temp.board(b)->>'revision',jsonb_build_array(jsonb_build_object('slot_id',t1,'disciplina_id',d,'professor_id',p,'sala_id',room,'aula_conjunta_turma_id',NULL),jsonb_build_object('slot_id',t0,'disciplina_id',f,'professor_id',p2,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),true);
 bc:=public.upsert_quadro_horarios_versao_atomic(s,c,y,pg_temp.board(c)->>'revision',jsonb_build_array(jsonb_build_object('slot_id',t0,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL),jsonb_build_object('slot_id',t2,'disciplina_id',f,'professor_id',p2,'sala_id',room2,'aula_conjunta_turma_id',NULL)),false);
 base:=pg_temp.grupos();
 pares:=jsonb_build_array(jsonb_build_object('turma_id',b,'from_slot_id',t1),jsonb_build_object('turma_id',c,'from_slot_id',NULL));
 q:='SELECT public.pedagogical_shared_lesson_draft_v1(%L,%L,%L,%L,%L,%L,%L,%L,%L)';

 -- Física ocupa a hora em B: primeiro sai de lá, no rascunho.
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',pg_temp.rev(a,b,c),pares,room2),'SHARED_LESSON_DESTINATION_BUSY');
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,bb->>'revision',(SELECT jsonb_agg(CASE WHEN i->>'disciplina_id'=f::text THEN i||jsonb_build_object('slot_id',t2) ELSE i END) FROM jsonb_array_elements(bb->'items') i),false);
 -- Recusas: nada muda.
 antes:=pg_temp.estado(); revs:=pg_temp.rev(a,b,c);
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',pg_temp.rev(a,b,c)||jsonb_build_object(c,repeat('0',32)),pares,room2),'SHARED_LESSON_STALE');
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',pg_temp.rev(a,b),pares,room2),'SHARED_LESSON_STALE');
 PERFORM pg_temp.refuse(format(q,'a7000000-0000-4000-8000-000000000002',y,a,d,t0,'join',pg_temp.rev(a,b,c),pares,room2),'SHARED_LESSON_FORBIDDEN');
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',pg_temp.rev(a,b,c),pares,gen_random_uuid()),'SHARED_LESSON_INVALID');
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',pg_temp.rev(a,b,c),jsonb_build_array(jsonb_build_object('turma_id',b,'from_slot_id',t0)),room2),'SHARED_LESSON_SECONDARY_CHANGED');
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'leave',pg_temp.rev(a),'[]',NULL),'SHARED_LESSON_GROUP_STALE');
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',pg_temp.rev(a),'[]',room2),'SHARED_LESSON_INVALID');
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',pg_temp.rev(a,outra),jsonb_build_array(jsonb_build_object('turma_id',outra)),room2),'SHARED_LESSON_OFFERING_OR_TEACHER_CHANGED');
 PERFORM pg_temp.classe(11);
 PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',pg_temp.rev(a,b,c),pares,room2),'SHARED_LESSON_CLASS_MISMATCH');
 PERFORM pg_temp.classe(10);
 -- Sem utilizador, com sessão que não existe, e um professor da própria escola.
 claims:=current_setting('request.jwt.claims');
 FOR o IN SELECT * FROM (VALUES('sem utilizador'),('sessão inexistente'),('professor')) v(caso) LOOP
   IF o.caso='sem utilizador' THEN PERFORM set_config('fixture.actor','',true);
   ELSIF o.caso='sessão inexistente' THEN PERFORM set_config('request.jwt.claims',jsonb_set(claims::jsonb,'{session_id}',to_jsonb(gen_random_uuid()))::text,true);
   ELSE PERFORM pg_temp.papel('professor'); END IF;
   PERFORM pg_temp.refuse(format(q,s,y,a,d,t0,'join',revs,pares,room2),'SHARED_LESSON_FORBIDDEN');
   PERFORM pg_temp.refuse(format('SELECT public.pedagogical_shared_lesson_draft_read_v1(%L,%L,%L)',s,y,a),'SHARED_LESSON_FORBIDDEN');
   PERFORM pg_temp.refuse(format('SELECT public.pedagogical_shared_lesson_draft_publish_v1(%L,%L,%L,%L)',s,y,a,revs),'SHARED_LESSON_FORBIDDEN');
   PERFORM set_config('fixture.actor','a7000000-0000-4000-8000-000000000022',true),set_config('request.jwt.claims',claims,true),pg_temp.papel('admin_escola');
 END LOOP;
 IF pg_temp.estado()<>antes THEN RAISE EXCEPTION 'uma recusa alterou o quadro'; END IF;

 -- Juntar as três, com a sala nova.
 r:=public.pedagogical_shared_lesson_draft_v1(s,y,a,d,t0,'join',pg_temp.rev(a,b,c),pares,room2);
 IF jsonb_array_length(r->'turmas')<>3 OR r->>'ancora_id'<>a::text THEN RAISE EXCEPTION 'recibo %',r; END IF;
 IF pg_temp.board(a)->>'official_id' IS DISTINCT FROM ba->>'official_id' OR pg_temp.board(b)->>'official_id' IS DISTINCT FROM bb->>'official_id'
 OR pg_temp.board(c)->>'official_id' IS NOT NULL OR pg_temp.grupos()<>base THEN RAISE EXCEPTION 'juntar em rascunho teve efeito oficial'; END IF;
 IF (SELECT count(*) FROM unnest(ARRAY[a,b,c]) u(x),jsonb_array_elements(pg_temp.board(x)->'items') i
   WHERE i->>'slot_id'=t0::text AND i->>'sala_id'=room2::text AND i->>'professor_id'=p::text
     AND i->>'aula_conjunta_turma_id' IS NOT DISTINCT FROM CASE WHEN x=a THEN NULL ELSE a::text END)<>3
 OR jsonb_array_length(pg_temp.board(b)->'items')<>2 THEN RAISE EXCEPTION 'as turmas não ficaram na mesma hora e sala'; END IF;

 -- Qualquer turma do conjunto mostra as outras.
 FOREACH old IN ARRAY ARRAY[a,b,c] LOOP
   leitura:=public.pedagogical_shared_lesson_draft_read_v1(s,y,old);
   IF jsonb_array_length(leitura->'links')<>2 OR jsonb_array_length(leitura->'publicar')<>3 THEN RAISE EXCEPTION 'leitura % %',old,leitura; END IF;
 END LOOP;

 -- Secretaria: aliases já autorizados pelo escritor normal também lêem e
 -- gravam a aula conjunta, sem substituir o guarda de escola/perfil/sessão.
 -- A prova anterior de escritas proibidas para professor mantém-se.
 FOR o IN SELECT * FROM (VALUES('secretaria'),('admin_secretario'),('secretaria_financeiro')) v(papel) LOOP
   PERFORM pg_temp.papel(o.papel);
   leitura:=public.pedagogical_shared_lesson_draft_read_v1(s,y,a);
   IF jsonb_array_length(leitura->'links')<>2 THEN RAISE EXCEPTION 'SECRETARIA_LEITURA_INCOMPLETA'; END IF;
   r:=pg_temp.board(b);
   PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,r->>'revision',r->'items',false);
   PERFORM public.pedagogical_shared_lesson_draft_v1(s,y,a,d,t0,'join',pg_temp.rev(a,b,c),'[]',room2);
   IF jsonb_array_length(public.pedagogical_shared_lesson_draft_read_v1(s,y,b)->'links')<>2
     OR pg_temp.board(a)->>'official_id' IS DISTINCT FROM ba->>'official_id'
     OR pg_temp.board(c)->>'official_id' IS NOT NULL
   THEN RAISE EXCEPTION 'SECRETARIA_ESCRITA_ALTEROU_OFICIAL'; END IF;
 END LOOP;
 PERFORM pg_temp.papel('admin_escola');

 -- O autosave de uma turma ligada continua a funcionar.
 r:=pg_temp.board(b);
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,b,y,r->>'revision',r->'items',false);
 -- Mas não aceita ligar a uma turma que não tem esta aula.
 r:=pg_temp.board(b);
 PERFORM pg_temp.refuse(format('SELECT public.upsert_quadro_horarios_versao_atomic(%L,%L,%L,%L,%L::jsonb,false)',s,b,y,r->>'revision',jsonb_set(r->'items','{0,aula_conjunta_turma_id}',to_jsonb(outra))),'HORARIO_CONFLICT');
 -- Publicar só uma continua recusado: a outra não está publicada assim.
 PERFORM pg_temp.refuse(format('SELECT public.upsert_quadro_horarios_versao_atomic(%L,%L,%L,%L,%L::jsonb,true)',s,b,y,r->>'revision',r->'items'),'HORARIO_CONFLICT');

 -- Mudar só a sala, para todas, a partir de qualquer uma.
 PERFORM public.pedagogical_shared_lesson_draft_v1(s,y,c,d,t0,'join',pg_temp.rev(a,b,c),'[]',NULL);
 IF (SELECT count(*) FROM unnest(ARRAY[a,b,c]) u(x),jsonb_array_elements(pg_temp.board(x)->'items') i WHERE i->>'disciplina_id'=d::text AND i->>'sala_id' IS NULL)<>3 THEN RAISE EXCEPTION 'mudar só a sala'; END IF;
 PERFORM public.pedagogical_shared_lesson_draft_v1(s,y,a,d,t0,'join',pg_temp.rev(a,b,c),'[]',room2);

 -- Separar uma, depois o centro; as restantes continuam juntas.
 r:=public.pedagogical_shared_lesson_draft_v1(s,y,c,d,t0,'leave',pg_temp.rev(a,b,c));
 leitura:=public.pedagogical_shared_lesson_draft_read_v1(s,y,a);
 IF jsonb_array_length(leitura->'publicar')<>2 OR jsonb_array_length(public.pedagogical_shared_lesson_draft_read_v1(s,y,c)->'links')<>0 THEN RAISE EXCEPTION 'separar uma: %',leitura; END IF;
 -- Nova sala para quem já está junto e nova turma, num só pedido.
 r:=public.pedagogical_shared_lesson_draft_v1(s,y,b,d,t0,'join',pg_temp.rev(a,b,c),jsonb_build_array(jsonb_build_object('turma_id',c)),room);
 IF r->>'ancora_id'<>a::text OR (SELECT count(*) FROM unnest(ARRAY[a,b,c]) u(x),jsonb_array_elements(pg_temp.board(x)->'items') i WHERE i->>'disciplina_id'=d::text AND i->>'sala_id'=room::text)<>3 THEN RAISE EXCEPTION 'sala comum: %',r; END IF;
 r:=public.pedagogical_shared_lesson_draft_v1(s,y,a,d,t0,'leave',pg_temp.rev(a,b,c));
 IF r->>'ancora_id'<>b::text OR jsonb_array_length(public.pedagogical_shared_lesson_draft_read_v1(s,y,a)->'links')<>0
 OR jsonb_array_length(public.pedagogical_shared_lesson_draft_read_v1(s,y,c)->'links')<>1 THEN RAISE EXCEPTION 'separar o centro: %',r; END IF;
 r:=public.pedagogical_shared_lesson_draft_v1(s,y,b,d,t0,'join',pg_temp.rev(a,b,c),jsonb_build_array(jsonb_build_object('turma_id',a)),room2);

 IF r->>'ancora_id'<>a::text THEN RAISE EXCEPTION 'o centro depende de quem juntou: %',r; END IF;
 -- O centro move a aula: as outras continuam a poder separar-se e juntar-se.
 r:=pg_temp.board(a);
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,a,y,r->>'revision',jsonb_build_array(jsonb_build_object('slot_id',t1,'disciplina_id',d,'professor_id',p,'sala_id',NULL,'aula_conjunta_turma_id',NULL)),false);
 r:=public.pedagogical_shared_lesson_draft_v1(s,y,b,d,t0,'leave',pg_temp.rev(b,c));
 IF r->>'ancora_id'<>c::text OR jsonb_array_length(r->'turmas')<>2 THEN RAISE EXCEPTION 'ligação solta: %',r; END IF;
 PERFORM pg_temp.refuse(format(q,s,y,c,d,t0,'leave',pg_temp.rev(c),'[]',NULL),'SHARED_LESSON_GROUP_STALE');
 PERFORM public.pedagogical_shared_lesson_draft_v1(s,y,b,d,t0,'join',pg_temp.rev(a,b,c),jsonb_build_array(jsonb_build_object('turma_id',a,'from_slot_id',t1),jsonb_build_object('turma_id',c)),room2);
 -- Publicação falhada: a sala já está ocupada por outra turma publicada.
 ba:=pg_temp.board(outra);
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,outra,y,ba->>'revision',(SELECT jsonb_agg(i||jsonb_build_object('sala_id',room2)) FROM jsonb_array_elements(ba->'items') i),true);
 antes:=pg_temp.estado();
 PERFORM pg_temp.refuse(format('SELECT public.pedagogical_shared_lesson_draft_publish_v1(%L,%L,%L,%L)',s,y,a,pg_temp.rev(a,b,c)),'HORARIO_CONFLICT');
 PERFORM pg_temp.refuse(format('SELECT public.pedagogical_shared_lesson_draft_publish_v1(%L,%L,%L,%L)',s,y,a,pg_temp.rev(a,b)),'SHARED_LESSON_STALE');
 PERFORM pg_temp.refuse(format('SELECT public.pedagogical_shared_lesson_draft_publish_v1(%L,%L,%L,%L)',s,y,a,pg_temp.rev(a,b,c)||jsonb_build_object(b,repeat('0',32))),'SHARED_LESSON_STALE');
 IF pg_temp.estado()<>antes THEN RAISE EXCEPTION 'publicação falhada deixou restos'; END IF;

 -- O plano: de C só Matemática. De B também Física, porque a hora oficial dela
 -- passa a ser a da aula conjunta.
 leitura:=public.pedagogical_shared_lesson_draft_read_v1(s,y,a);
 IF (SELECT jsonb_object_agg(x->>'turma_id',jsonb_build_array(x->'completo',jsonb_array_length(x->'disciplinas'))) FROM jsonb_array_elements(leitura->'publicar') x)
   <>jsonb_build_object(a,'[true,1]'::jsonb,b,'[true,2]'::jsonb,c,'[false,1]'::jsonb) THEN RAISE EXCEPTION 'plano %',leitura; END IF;
 bc:=pg_temp.board(c);
 -- O horário inteiro de C não pode ser publicado: Física tem a sala ocupada.
 PERFORM pg_temp.refuse(format('SELECT public.pedagogical_shared_lesson_draft_publish_v1(%L,%L,%L,%L)',s,y,c,(SELECT jsonb_object_agg(x->>'turma_id',x->>'revision') FROM jsonb_array_elements(public.pedagogical_shared_lesson_draft_read_v1(s,y,c)->'publicar') x)),'HORARIO_CONFLICT');
 -- Mas isso não atrapalha quem está junto com ela.
 PERFORM public.pedagogical_shared_lesson_draft_v1(s,y,b,d,t0,'join',pg_temp.rev(a,b,c),jsonb_build_array(jsonb_build_object('turma_id',c)),room);
 r:=public.pedagogical_shared_lesson_draft_publish_v1(s,y,a,pg_temp.rev(a,b,c));
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF jsonb_array_length(r->'turmas')<>3 OR pg_temp.grupos()<>base+3
 OR (SELECT count(*) FROM unnest(ARRAY[a,b,c]) u(x) WHERE pg_temp.board(x)->>'official_id' IS NOT NULL AND (pg_temp.board(x)->>'draft_id' IS NULL)=(x<>c))<>3
 OR jsonb_array_length(public.pedagogical_shared_lesson_read_v1(s,y,a,c,d)->'group'->'members')<>3
 THEN RAISE EXCEPTION 'publicação conjunta: %',r; END IF;
 IF pg_temp.oficial(c)<>ARRAY[d] OR (SELECT count(*) FROM unnest(pg_temp.oficial(b)))<>2 OR (SELECT jsonb_agg(i-'sala_id' ORDER BY i->>'slot_id') FROM jsonb_array_elements(pg_temp.board(c)->'items') i)
   IS DISTINCT FROM (SELECT jsonb_agg(i-'sala_id' ORDER BY i->>'slot_id') FROM jsonb_array_elements(bc->'items') i)
 THEN RAISE EXCEPTION 'o resto de C foi publicado ou perdido: % %',pg_temp.oficial(c),pg_temp.board(c)->'items'; END IF;
 -- C resolve a sala e publica o resto pelo caminho normal; o grupo mantém-se.
 r:=pg_temp.board(c);
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,c,y,r->>'revision',(SELECT jsonb_agg(CASE WHEN i->>'disciplina_id'=f::text THEN i||'{"sala_id":null}' ELSE i END) FROM jsonb_array_elements(r->'items') i),false);
 r:=pg_temp.board(c);
 leitura:=public.pedagogical_shared_lesson_draft_read_v1(s,y,c);
 IF jsonb_array_length(leitura->'publicar')<>1 THEN RAISE EXCEPTION 'C já não depende das outras: %',leitura; END IF;
 -- Física de C e de B têm o mesmo professor às 08:45: esse conflito é só de C.
 PERFORM pg_temp.refuse(format('SELECT public.upsert_quadro_horarios_versao_atomic(%L,%L,%L,%L,%L::jsonb,true)',s,c,y,r->>'revision',r->'items'),'HORARIO_CONFLICT');
 PERFORM public.upsert_quadro_horarios_versao_atomic(s,c,y,r->>'revision',(SELECT jsonb_agg(CASE WHEN i->>'disciplina_id'=f::text THEN i||jsonb_build_object('slot_id',t1) ELSE i END) FROM jsonb_array_elements(r->'items') i),true);
 SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 IF pg_temp.grupos()<>base+3 OR cardinality(pg_temp.oficial(c))<>2 THEN RAISE EXCEPTION 'publicar o resto de C'; END IF;
 leitura:=public.pedagogical_shared_lesson_draft_read_v1(s,y,a);
 IF leitura->'links'<>'[]'::jsonb THEN RAISE EXCEPTION 'ligação publicada mostrada como pendente'; END IF;
 -- Depois de publicado, o grupo muda só pelo escritor próprio.
 PERFORM pg_temp.refuse(format(q,s,y,c,d,t0,'leave',pg_temp.rev(a,b,c),'[]',NULL),'SHARED_LESSON_GROUP_EXISTS');
END $assert$;
RESET ROLE;
DO $acl$
DECLARE f text;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.pedagogical_shared_lesson_draft_read_v1(uuid,uuid,uuid)','public.pedagogical_shared_lesson_draft_v1(uuid,uuid,uuid,uuid,uuid,text,jsonb,jsonb,uuid)','public.pedagogical_shared_lesson_draft_publish_v1(uuid,uuid,uuid,jsonb)'] LOOP
   IF has_function_privilege('anon',f,'EXECUTE') OR has_function_privilege('service_role',f,'EXECUTE') OR NOT has_function_privilege('authenticated',f,'EXECUTE') THEN RAISE EXCEPTION 'ACL %',f; END IF;
 END LOOP;
 FOREACH f IN ARRAY ARRAY['internal.shared_lesson_working_items_v1(uuid,uuid)','internal.shared_lesson_publish_plan_v1(uuid,uuid,uuid)'] LOOP
   IF has_function_privilege('authenticated',f,'EXECUTE') THEN RAISE EXCEPTION 'ACL %',f; END IF;
 END LOOP;
END $acl$;
ROLLBACK;
SELECT 'PASS: aula conjunta em rascunho, separação e publicação em bloco';
