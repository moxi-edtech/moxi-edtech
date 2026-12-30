-- Built-in class grade roster only. Order BEFORE slicing pages, preserving
-- recorded roll numbers, individual lookup, authorization and write contracts.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $delta$
DECLARE f regprocedure:='klasse_private.pedagogical_grade_entry_read(uuid,text,jsonb)'::regprocedure;
 d text:=pg_get_functiondef(f); previous text; replacement text;
BEGIN
 previous:=$text$SELECT m.id,m.aluno_id,al.nome,m.numero_chamada$text$;
 replacement:=$text$SELECT m.id,m.aluno_id,al.nome,m.numero_chamada,NULLIF(public.normalize_search_text(btrim(al.nome)),'') COLLATE "C" AS sort_name$text$;
 IF length(d)-length(replace(d,previous,''))<>length(previous) THEN RAISE EXCEPTION 'Pedagogical roster projection changed'; END IF;
 d:=replace(d,previous,replacement);
 previous:=$text$ORDER BY m.numero_chamada NULLS LAST,m.id LIMIT 51 OFFSET v_offset$text$;
 replacement:=$text$ORDER BY sort_name ASC NULLS LAST,m.id LIMIT 51 OFFSET v_offset$text$;
 IF length(d)-length(replace(d,previous,''))<>length(previous) THEN RAISE EXCEPTION 'Pedagogical roster range changed'; END IF;
 d:=replace(d,previous,replacement);
 previous:=$text$row_number() OVER(ORDER BY r.numero_chamada NULLS LAST,r.id)$text$;
 replacement:=$text$row_number() OVER(ORDER BY r.sort_name ASC NULLS LAST,r.id)$text$;
 IF length(d)-length(replace(d,previous,''))<>length(previous) THEN RAISE EXCEPTION 'Pedagogical roster output changed'; END IF;
 EXECUTE replace(d,previous,replacement);
END $delta$;
COMMIT;
